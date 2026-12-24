/** One rule projection facade; no remote calls or new intent permissions. */
import type {Player,WorldState} from './types.ts';
import {townDailyActivity,townDailyQuestion,townDailyReply,guardTownDailyReply} from './npc-daily-town.ts';
import {sectDailyActivity,sectDailyQuestion,sectDailyReply,sectDailyProfile} from './npc-daily-sect.ts';
import {randomLifeReplyFor} from './npc-random-life.ts';
export function dailyActivityText(w:WorldState,p:Player,id:string,owners:ReadonlySet<string>=new Set()):string|undefined {
  return townDailyActivity(w,p,id,owners)??sectDailyActivity(w,p,id,owners);
}
export function dailyQuestionFor(w:WorldState,p:Player,id:string,raw:string):'current'|'recent'|undefined {
  return townDailyQuestion(w,p,id,raw)??sectDailyQuestion(w,p,id,raw);
}
export function dailyReplyFor(w:WorldState,p:Player,id:string,raw:string):string|undefined {
  return townDailyReply(w,p,id,raw)??sectDailyReply(w,p,id,raw)??randomLifeReplyFor(w,p,id,raw);
}
export function guardDailyReply(w:WorldState,p:Player|undefined,id:string,question:string,text:string):string {
  if(!p||!sectDailyProfile(w,id))return guardTownDailyReply(w,p,id,question,text);
  const direct=sectDailyReply(w,p,id,question);if(direct)return direct;
  if(!/(?:我|咱|老夫|小的)(?:现在|眼下|这会儿|正在)|刚才(?:我|和|跟)|(?:我|咱)正(?:在|要)/.test(text))return text;
  const a=sectDailyActivity(w,p,id);return a?'（'+a+'）':'“眼下的事，等见面时再说吧。”';
}
