import type {Player,PlayerQuest,WorldState} from '../types.ts';
import {parseQuestLog} from '../quest-proposal.ts';
import {choiceOf} from '../task-interaction.ts';
import {DEFAULT_TASK_FEEDBACK,NPC_TASK_PROFILES} from '../data/task-interactions.ts';
const QUESTIONS=new Set(['上回那件事你还记得吗','还记得我办过的事吗','我们上回的约定怎么样了']);
export function causalQueryOf(text:string):boolean {
 return typeof text==='string'&&text.length<=64&&QUESTIONS.has(text.replace(/[\s？?。！!]/g,''));
}
function recordTick(q:PlayerQuest):number{return Math.max(q.createdAtTick,q.acceptedTick??0,q.settledTick??0,q.expiredTick??0,q.closedTick??0);}
function validTimeline(q:PlayerQuest,tick:number):boolean {
 const marks=[q.createdAtTick,q.acceptedTick,q.settledTick,q.expiredTick,q.closedTick].filter((v):v is number=>v!==undefined);
 if(marks.some(v=>!Number.isSafeInteger(v)||v<q.createdAtTick||v>tick))return false;
 if(q.acceptedTick!==undefined&&q.expiresAt!==undefined&&q.expiresAt<q.acceptedTick)return false;
 if(q.settledTick!==undefined&&(q.acceptedTick===undefined||q.settledTick<q.acceptedTick))return false;
 if(q.expiredTick!==undefined&&q.acceptedTick!==undefined&&q.expiredTick<q.acceptedTick)return false;
 if(q.closedTick!==undefined&&q.acceptedTick!==undefined&&q.closedTick<q.acceptedTick)return false;
 return true;
}
/** Read this player's committed task history; never infer a promise from prose or Knowledge. */
export function causalReplyFor(world:WorldState,npcId:string,player:Player,text:string):string|null {
 if(!causalQueryOf(text))return null;
 const records=Number.isSafeInteger(world.tick)&&world.tick>=0?parseQuestLog(player.flags.questLog)
  .filter(q=>q.issuerNpcId===npcId&&validTimeline(q,world.tick)).sort((a,b)=>recordTick(b)-recordTick(a)||b.createdAtTick-a.createdAtTick||a.id.localeCompare(b.id)):[];
 const q=records[0];if(!q)return '“我们之间还没有可确认的托付记录，我不敢乱说。”';
 const profile=NPC_TASK_PROFILES[npcId];
 if(q.settledTick!==undefined)return '你把那件托付办妥了。'+(choiceOf(q)?.completed??profile?.thanks??DEFAULT_TASK_FEEDBACK.thanks);
 if(q.terminalReason==='declined')return '“上回你婉拒了那件托付，没应下就不算失约。往后有合适的事再说。”';
 if(q.terminalReason==='abandoned')return '“你后来放下了那件托付；眼下它已经结束，不会再拿它催你。”';
 if(q.closedTick!==undefined||q.closedReason!==undefined)return '“那件事后来已经了结，不算你失约。”';
 if(q.expiredTick!==undefined){
  if(q.acceptedTick!==undefined&&q.expiresAt!==undefined&&q.expiresAt<=q.expiredTick)return profile?.lapsed??DEFAULT_TASK_FEEDBACK.lapsed;
  return q.acceptedTick===undefined?'“那次邀约已经过去，你没有应下，不算失约。”':'“那件事后来做不成了，不算你失约。”';
 }
 return q.acceptedTick===undefined?'“那件托付你还没应下，我们之间还不算有这项约定。”':'“你应下的那件托付尚未办妥；眼下还没有已结算的结果，按原来的约定去办便是。”';
}
