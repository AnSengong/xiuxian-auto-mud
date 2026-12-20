/** D-263③: COMMIT-after, dedicated protected caller. Only the existing row's polish_text changes. */
import type {GameEvent,Player,WorldState} from '../domain/types.ts';
import type {SectPeerOpening,PeerOpeningUpdate} from '../shared/sect-peer-view.ts';
import {SECT_VOICE} from '../domain/data/sect-voice.ts';
import {peerWordingCandidates} from '../domain/data/sect-peer-voice.ts';
import {peerOpeningStillCurrent,parsePeerInteraction} from '../domain/sect-peer-interaction.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {socialSessionOf} from '../domain/social.ts';
import {peerOpeningEventRow,applyPeerOpeningPresentation,type PeerOpeningEventRow} from '../db/repositories/event-repo.ts';
import {annotatePeerVoiceUsage} from '../db/repositories/ai-usage-repo.ts';
import {requestAi,aiBudget,type AiRequest,type AiResult} from './ai-gateway.ts';

export function peerOpeningCandidates(marker:SectPeerOpening):readonly string[] {
 return peerWordingCandidates(marker.ruleText);
}
/** Exact set membership protects unknown names/Chinese numerals/promises/secrets, not only digits. */
export function guardPeerOpening(marker:SectPeerOpening,output:unknown):string|null {
 if(typeof output!=='string'||!marker.protectedFacts.every(f=>marker.ruleText.includes(f)))return null;
 return peerOpeningCandidates(marker).includes(output)?output:null;
}
export interface PeerVoiceDeps {
 world:()=>WorldState;
 playerOf:(id:string)=>Player|null|undefined;
 request?: (req:AiRequest)=>Promise<AiResult>;
 timeoutMs?:number;
 onEventApplied?:(id:number,text:string)=>void;
}
function voiceContextCurrent(w:WorldState,p:Player,m:SectPeerOpening):boolean {
 if(!peerOpeningStillCurrent(w,p,m)||w.day!==m.needDay||m.phase!==(w.hour<9?'duty':'closing'))return false;
 for(const id of Object.keys(w.npc)){
  const session=socialSessionOf(w,p.id,id);
  if(session&&session.loc===p.loc&&(!session.ended||id===m.npcId))return false;
 }
 return true;
}
function rowMatches(row:PeerOpeningEventRow|null,e:GameEvent,m:SectPeerOpening,w:WorldState):row is PeerOpeningEventRow {
 return !!row&&row.polishText===null&&e.presentation!==true&&e.t==='say'&&e.actor===m.playerId&&e.audience==='self'
  &&e.npcId===m.npcId&&e.loc===m.loc&&e.text===m.ruleText&&e.speaker===npcDefOf(w,m.npcId)?.name
  &&row.kind==='say'&&row.actor===e.actor&&row.audience==='self'&&row.speaker===e.speaker&&row.loc===e.loc&&row.text===e.text
  &&row.tick>=m.tick&&row.tick<=w.tick
  &&(m.eventId===undefined||(m.eventId===row.id&&m.eventTick===row.tick));
}
/** Inside the existing action transaction after append: anchor only a genuine owned active rule row. */
export function linkPeerOpeningEvents(w:WorldState,p:Player,events:readonly GameEvent[],ids:readonly number[]):boolean {
 let changed=false;
 for(let i=0;i<events.length;i++){
  const e=events[i]!,m=e.sectPeerOpening,id=ids[i],active=p.flags.peerInteraction?.active;
  if(!m||!active||m.playerId!==p.id||active.instanceId!==m.instanceId||active.version!==m.version
    ||!voiceContextCurrent(w,p,m)||!Number.isSafeInteger(id)||(id??0)<=0)continue;
  const row=peerOpeningEventRow(id!);if(!rowMatches(row,e,m,w))continue;
  // tick comes from the actual persisted row, not the invitation clock or an assumed +1.
  m.eventId=row.id;m.eventTick=row.tick;active.eventId=row.id;active.eventTick=row.tick;changed=true;
 }
 return changed;
}
/** Only the current private invitation's anchored row is exposed as an existing-log text replacement.
 * No event cursor/page manipulation, no rule mutation, no card creation. */
export function peerOpeningUpdateOf(w:WorldState,p:Player):PeerOpeningUpdate|undefined {
 const m=parsePeerInteraction(p.flags.peerInteraction,p.id)?.active;
 if(!m||m.eventId===undefined||m.eventTick===undefined||!voiceContextCurrent(w,p,m))return undefined;
 const row=peerOpeningEventRow(m.eventId),name=npcDefOf(w,m.npcId)?.name;
 if(!row||!row.polishText||row.id!==m.eventId||row.tick!==m.eventTick||row.tick<m.tick||row.tick>w.tick||row.kind!=='say'
   ||row.actor!==p.id||row.audience!=='self'||row.speaker!==name||row.loc!==m.loc||row.text!==m.ruleText
   ||!guardPeerOpening(m,row.polishText))return undefined;
 return {eventId:row.id,text:row.polishText};
}
/** Invoked with batch.authoritative + batch.ids, never the unsplit Action result events.
 * The gateway reserves once/instance + per-NPC/day + kind/day + personal/day durably before calling.
 * OFF returns without a reservation; gameplay already committed the same 30-pool rule sentence. */
export function createPeerVoiceDispatcher(deps:PeerVoiceDeps) {
 const ask=deps.request??requestAi;
 return async(events:readonly GameEvent[],ids:readonly number[]):Promise<void>=>{
  for(let i=0;i<events.length;i++){
   const e=events[i]!,id=ids[i],source=e.sectPeerOpening;
   if(!source||!Number.isSafeInteger(id)||(id??0)<=0)continue;
   try {
    // Own immutable snapshot: an event caller cannot mutate the marker while a request is pending.
    const m:SectPeerOpening=structuredClone(source),w=deps.world(),p=deps.playerOf(m.playerId);
    if(!Object.hasOwn(SECT_VOICE,m.npcId)||!SECT_VOICE[m.npcId]!.includes('proactive_opening')||!p
      ||!voiceContextCurrent(w,p,m))continue;
    const row=peerOpeningEventRow(id!);if(!rowMatches(row,e,m,w))continue;
    const def=npcDefOf(w,m.npcId)!;
    const req:AiRequest={kind:'sect_proactive_voice',view:Object.freeze({kind:'sect_proactive_voice',
      npc:Object.freeze({id:def.id,name:def.name,tier:def.tier}),loc:m.loc,
      ruleText:JSON.stringify({text:m.ruleText,candidates:peerOpeningCandidates(m)})}),
      accounting:{scope:'personal',playerId:m.playerId,npcId:m.npcId,subtemplate:'sect_proactive_opening',instanceId:m.instanceId+':'+m.version},
      budget:aiBudget('light',deps.timeoutMs??4000,'off')};
    let timer:ReturnType<typeof setTimeout>|undefined;
    let r:AiResult;
    const pending=ask(req);
    const deadline:AiResult={ok:false,provider:'none',model:'',latencyMs:req.budget.timeoutMs,error:'timeout'};
    try {
     r=await Promise.race([pending,new Promise<AiResult>(resolve=>{timer=setTimeout(()=>resolve(deadline),req.budget.timeoutMs+100);})]);
    } finally {if(timer)clearTimeout(timer);}
    if(r===deadline){
     // Gateway retries can outlive the display deadline. Its same Promise settles only after Usage
     // is written: annotate that call then, without another request, late polish or a second Usage row.
     const recordTimeout=()=>annotatePeerVoiceUsage(m.playerId,m.npcId,req.accounting!.instanceId!,id!,'timeout');
     void pending.then(recordTimeout,recordTimeout).catch(()=>undefined);
     continue;
    }
    let reason=r.ok?'unsafe_wording':r.error??'provider_failed';
    const safe=r.ok?guardPeerOpening(m,r.text):null;
    if(safe){
     const currentWorld=deps.world(),currentPlayer=deps.playerOf(m.playerId),currentRow=peerOpeningEventRow(id!);
     if(!currentPlayer||!voiceContextCurrent(currentWorld,currentPlayer,m)||!rowMatches(currentRow,e,m,currentWorld))reason='stale_context';
     else {
      const applied=applyPeerOpeningPresentation(currentRow,safe);
      reason=applied?'applied':'stale_row';
      if(applied)try{deps.onEventApplied?.(id!,safe);}catch{/* Presentation already committed. */}
     }
    }
    // Annotate the same Gateway Usage row; no AI prose enters this ownership/reason audit.
    if(r.error!=='ai_disabled')annotatePeerVoiceUsage(m.playerId,m.npcId,req.accounting!.instanceId!,id!,reason);
   } catch {
    // Failure is display-only; original authoritative rule sentence remains visible.
   }
  }
 };
}
