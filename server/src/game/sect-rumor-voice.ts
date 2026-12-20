/** C2-45. Committed public event presentation only; no NPC or gameplay write authority. */
import type {GameEvent,WorldState} from '../domain/types.ts';
import {sectRumorEventMatches,sectRumorReasonCandidates,sectRumorMarkerOf} from '../domain/sect-rumor.ts';
import {ruleEventRow,applyRuleEventPresentation} from '../db/repositories/event-repo.ts';
import {requestAi,type AiRequest,type AiResult} from './ai-gateway.ts';

const attempted=new WeakMap<WorldState,Set<string>>();
export function createSectRumorVoiceDispatcher(deps:{world:()=>WorldState;request?:(req:AiRequest)=>Promise<AiResult>;timeoutMs?:number}) {
 return async(events:readonly GameEvent[],ids:readonly number[]):Promise<void>=>{
  if(events.length!==ids.length)return;
  for(let i=0;i<events.length;i++){
   if(!sectRumorMarkerOf(events[i]!))continue;
   const event=structuredClone(events[i]!),w=deps.world(),match=sectRumorEventMatches(w,event),id=ids[i]!;
   if(!match||match.effect.eventId!==id)continue;
   const row=ruleEventRow(id);
   if(!row||row.polishText!==null||row.text!==event.text||row.kind!=='sys'||row.audience!=='scene'
     ||row.actor!==null||row.speaker!==null||row.loc!==event.loc||row.tick!==match.effect.createdTick)continue;
   const candidates=sectRumorReasonCandidates(match.effect);if(candidates.length!==3)continue;
   const done=attempted.get(w)??new Set<string>();attempted.set(w,done);
   if(done.has(match.effect.id))continue;done.add(match.effect.id);
   const timeoutMs=deps.timeoutMs??4000;
   const request:AiRequest={kind:'sect_rumor_reason',
    view:{kind:'sect_rumor_reason',sectId:match.sect.id,instanceId:match.effect.id,eventId:id,loc:event.loc!,
      ruleText:JSON.stringify({text:match.effect.reason,candidates})},
    accounting:{scope:'shared',subtemplate:'sect_rumor_reason',instanceId:match.effect.id},
    budget:{maxModelCalls:1,timeoutMs,profile:'light',reasoning:'off'}};
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
    const result=await Promise.race([(deps.request??requestAi)(request),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);})]);
    const text=result?.ok?result.text?.trim():undefined;
    if(!text||Array.from(text).length>30||!candidates.includes(text)||deps.world()!==w)continue;
    const live=sectRumorEventMatches(w,event);
    if(!live||live.effect.eventId!==id||JSON.stringify(live.effect)!==JSON.stringify(match.effect))continue;
    applyRuleEventPresentation(row,match.sect.name+'传来风声：'+text);
   }catch{ /* Gateway and unexpected presentation failures retain the committed rule text. */ }
   finally{if(timer!==undefined)clearTimeout(timer);}
  }
 };
}
