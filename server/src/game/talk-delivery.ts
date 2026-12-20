/** Short-lived trace receipts for already committed replies; no text, authority or NPC memory. */
import type { GameEvent } from '../domain/types.ts';
const CAP=1024, TTL=120000;
type Receipt={actor:string;npcId:string;talkTurnId:string;replySource:GameEvent['replySource'];at:number;t:string;speaker?:string;loc?:string;tick?:number};
const receipts=new Map<number,Receipt>();
export function recordTalkDelivery(id:number,event:GameEvent,now=Date.now(),committedTick?:number):void {
  if(!Number.isSafeInteger(id)||id<=0||!event.actor||!event.npcId||!event.talkTurnId)return;
  receipts.delete(id);receipts.set(id,{actor:event.actor,npcId:event.npcId,talkTurnId:event.talkTurnId,replySource:event.replySource,at:now,t:event.t,speaker:event.speaker,loc:event.loc,tick:committedTick});
  while(receipts.size>CAP)receipts.delete(receipts.keys().next().value!);
}
/** Existing permission filtering happens first; metadata is attached only to the same reader/NPC. */
export function traceTalkEvents<T extends {id:number;actor?:string|null;npcId?:string|null;t?:string;speaker?:string|null;loc?:string|null;tick?:number}>(events:readonly T[],reader:string,now=Date.now()):Array<T&{talkTurnId?:string;replySource?:GameEvent['replySource'];talkReply?:true}>{
  return events.map(event=>{
    const r=receipts.get(event.id);
    if(!r)return event;
    if(now-r.at>TTL||now<r.at){receipts.delete(event.id);return event;}
    return r.actor===reader&&event.actor===reader&&(event.npcId==null||r.npcId===event.npcId)
      &&event.t===r.t&&event.speaker===r.speaker&&event.loc===r.loc&&event.tick===r.tick
      ?{...event,npcId:r.npcId,talkTurnId:r.talkTurnId,replySource:r.replySource,talkReply:true as const}:event;
  });
}
