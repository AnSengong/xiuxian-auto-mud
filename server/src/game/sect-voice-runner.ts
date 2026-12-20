/** COMMIT-after expression adapter. Rules own content; this module only replaces text. */
import type {GameEvent,Player,WorldState} from '../domain/types.ts';
import {sectVoiceStillCurrent,type SectVoicePending} from '../domain/sect-voice-context.ts';
import {guardSectVoice} from '../domain/sect-voice-policy.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {ruleEventRow,applyRuleEventPresentation} from '../db/repositories/event-repo.ts';
import {presentationItemOf,applyPresentationText} from './presentation.ts';
import {requestAi,aiBudget,type AiRequest} from './ai-gateway.ts';
import type {SectVoiceUpdate} from '../shared/sect-voice-view.ts';
import {hashSeed,worldSeedOf} from '../domain/store.ts';

export interface SectVoiceDeps {world:()=>WorldState;playerOf:(id:string)=>Player|null|undefined;request?:typeof requestAi;onEventApplied?:(id:number,text:string)=>void}
type Anchor={world:WorldState;marker:SectVoicePending;update:SectVoiceUpdate};
const updates=new Map<string,Anchor>();
const inFlight=new Set<string>();
function current(deps:SectVoiceDeps,w:WorldState,m:SectVoicePending):boolean {
 const p=deps.playerOf(m.playerId);return deps.world()===w&&!!p&&sectVoiceStillCurrent(w,p,m);
}
function matches(e:GameEvent,m:SectVoicePending,w:WorldState):boolean {
 return e.t==='say'&&e.actor===m.playerId&&e.audience==='self'&&e.npcId===m.npcId&&e.loc===m.loc
  &&e.speaker===npcDefOf(w,m.npcId)?.name&&e.text===m.fallback;
}
/** Owned replacements keyed by player/channel/row, bounded across disconnected players.
 * It never inserts a log line or advances a cursor. Restart loses transient anchors only. */
export function sectVoiceUpdatesOf(w:WorldState,p:Player):SectVoiceUpdate[] {
 const out:SectVoiceUpdate[]=[];
 for(const [key,a]of updates){
  if(a.marker.playerId!==p.id)continue;
  const channel=a.update.channel;
  if(a.world!==w||!sectVoiceStillCurrent(w,p,a.marker)){updates.delete(key);continue;}
  const row=channel==='event'?ruleEventRow(a.update.id):presentationItemOf(a.update.id);
  const text=channel==='event'?(row as ReturnType<typeof ruleEventRow>)?.polishText:row?.text;
  if(text===a.update.text&&row?.actor===p.id&&row.loc===p.loc&&row.audience==='self')out.push(a.update);
 }
 return out;
}
export function createSectVoiceDispatcher(deps:SectVoiceDeps){
 const ask=deps.request??requestAi;
 return async(events:readonly GameEvent[],ids:readonly number[],presentation:readonly {event:GameEvent;pid:number;loc:string}[]=[]):Promise<void>=>{
  const targets=[...events.map((event,i)=>({event,id:ids[i],channel:'event' as const})),
   ...presentation.map(x=>({event:x.event,id:x.pid,channel:'presentation' as const}))];
  for(const {event:e,id,channel}of targets){
   if(!e.sectVoice||!Number.isSafeInteger(id)||(id??0)<=0)continue;
   const m=structuredClone(e.sectVoice),w=deps.world(),key=m.playerId+':'+channel+':'+id;
   if(inFlight.has(key))continue;
   inFlight.add(key);
   try{
    if(!matches(e,m,w)||!current(deps,w,m))continue;
    const row=channel==='event'?ruleEventRow(id!):presentationItemOf(id!);
    if(!row||row.actor!==m.playerId||row.loc!==m.loc||row.audience!=='self'||row.speaker!==e.speaker
      ||row.text!==m.fallback||(channel==='event'&&(row as NonNullable<ReturnType<typeof ruleEventRow>>).kind!=='say')
      ||(channel==='presentation'&&(row as NonNullable<ReturnType<typeof presentationItemOf>>).t!=='say'))continue;
    if(channel==='event'&&(row as ReturnType<typeof ruleEventRow>)!.polishText!==null)continue;
    if(channel==='presentation'&&(row as NonNullable<ReturnType<typeof presentationItemOf>>).polished)continue;
    const def=npcDefOf(w,m.npcId);if(!def)continue;
    const kind=m.scene==='facility'?'sect_facility_voice':m.scene==='deed_retell'?'sect_deed_retell_voice':'sect_proactive_voice';
    const req:AiRequest={kind,view:Object.freeze({kind,ruleText:JSON.stringify({text:m.fallback,candidates:m.candidates}),
     npc:Object.freeze({id:def.id,name:def.name,tier:def.tier}),loc:m.loc,...(kind!=='sect_proactive_voice'?{sectId:m.sectId}:{})}) as AiRequest['view'],
     accounting:{...(kind==='sect_deed_retell_voice'?{scope:'shared' as const}:{scope:'personal' as const,playerId:m.playerId}),npcId:m.npcId,
      subtemplate:kind==='sect_facility_voice'?'sect_facility':kind==='sect_deed_retell_voice'?'deed_retell':'sect_proactive_opening',
      instanceId:channel==='event'?'voice:e:'+id:'voice:p:'+id+':'+hashSeed(worldSeedOf(w),m.playerId,m.sourceVersion)},
     budget:aiBudget('light',4000,'off')};
    let timer:ReturnType<typeof setTimeout>|undefined;
    const pending=ask(req);
    const result=await Promise.race([pending,new Promise<Awaited<ReturnType<typeof requestAi>>>(resolve=>{
     timer=setTimeout(()=>resolve({ok:false,provider:'none',model:'',latencyMs:req.budget.timeoutMs,error:'timeout'}),req.budget.timeoutMs+100);
    })]).finally(()=>{if(timer)clearTimeout(timer);});
    const safe=result.ok?guardSectVoice(m,result.text):null;
    if(!safe||!current(deps,w,m)||!matches(e,m,w))continue;
    const latest=channel==='event'?ruleEventRow(id!):presentationItemOf(id!);
    if(!latest||latest.actor!==m.playerId||latest.loc!==m.loc||latest.text!==m.fallback
      ||latest.audience!=='self'||latest.speaker!==e.speaker)continue;
    const applied=channel==='event'?applyRuleEventPresentation(row as NonNullable<ReturnType<typeof ruleEventRow>>,safe):applyPresentationText(id!,safe);
    if(applied){if(channel==='event')try{deps.onEventApplied?.(id!,safe);}catch{/* Display update already committed. */}
     const anchorKey=m.playerId+':'+channel+':'+id;updates.delete(anchorKey);
     updates.set(anchorKey,{world:w,marker:m,update:{channel,id:id!,text:safe}});
     while(updates.size>256)updates.delete(updates.keys().next().value!);
    }
   }catch{/* Rule reply and gameplay have already committed. */}finally{inFlight.delete(key);}
  }
 };
}
