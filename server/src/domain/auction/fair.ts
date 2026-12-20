/** FAIR v0.1. Pure rules; world.hour is a shichen index (辰=4, 申=8). */
import { npcHash, NPC_PERSONAS, type NpcBidder } from './npc-bidders.ts';
import { SECTS } from '../data/sects.ts';
import { FAIR_ACTIONS } from '../../shared/auction-fair-contract.ts';
import type { FairActionType,FairPlan } from '../../shared/auction-fair-contract.ts';
export { FAIR_ACTIONS } from '../../shared/auction-fair-contract.ts';
export type { FairActionType,FairPhase,FairPlan } from '../../shared/auction-fair-contract.ts';
export const FAIR_RULES = Object.freeze({
  venue: 'yj_jie', maxLots: 10, lotMs: 240_000, noticeSlots: 36,
  depositBp: 2000, feeBp: 200, llmLimit: 500,
  npcBidCap: 12, namedDecisions: 3, namedBids: 2, randomDecisions: 1, randomBids: 1,
});
export function isFairAction(type: string): type is FairActionType { return (FAIR_ACTIONS as readonly string[]).includes(type); }
export const fairSlot = (w: {day:number;hour:number}): number => w.day * 12 + w.hour;
export const fairDaytime = (hour:number): boolean => hour >= 4 && hour <= 8;
export function fairErrorText(code:string):string {
  const messages:Record<string,string>={
    fair_disabled:'拍卖会尚未开放。',fair_not_open:'拍卖会尚未开场，请到云集大街查看预告。',fair_not_entered:'请先到云集大街入场，再举牌出价。',
    fair_closed:'这场拍卖会已经收场。',fair_consign_closed:'送拍已封榜，或你尚未到云集大街。',fair_full:'本场十件拍品已满。',
    fair_cannot_withdraw:'只能在封榜前撤回自己的送拍。',fair_item_untradeable:'物品不足、已穿戴或绑定，无法送拍。',fair_insufficient_funds:'灵石不足，无法完成押金或出价托管。',
    fair_ceiling_too_low:'委托上限低于当前最低报价。',fair_proxy_exists:'这件拍品已经有你的委托。',fair_proxy_active:'已有委托代你出价，不能重复举牌。',
    fair_proxy_closed:'这件拍品现在不能提交委托。',bid_too_low:'报价过低，请按最新最低报价举牌。',stale_revision:'已有新报价，请刷新后再举牌。',
    bid_own_listing:'不能竞拍自己的送拍。',bid_closed:'本件已经封盘。',bid_insufficient_funds:'灵石不足，无法托管这次报价。',
  };
  return messages[code]??'拍卖会状态已变化，请刷新后重新核对。';
}
export function fairSchedule(cycle:number, currentSlot:number, previousStartSlot?:number): number {
  const day = Math.floor(currentSlot / 12);
  const id = 'fair-' + cycle;
  // Existing worlds receive a full notice period; never backdate a first fair.
  const startDay = previousStartSlot === undefined
    ? Math.min(day + 7 + npcHash(id,'first') % 9, Math.max(30, day + 3))
    : Math.floor(previousStartSlot / 12) + 30 + npcHash(id,'interval') % 61;
  let slot=startDay * 12 + 4 + npcHash(id,'hour') % 5;
  if(previousStartSlot===undefined&&slot<currentSlot+FAIR_RULES.noticeSlots)slot+=12;
  return slot;
}
export function fairDeposit(ceiling:number):number { return Math.ceil(ceiling * FAIR_RULES.depositBp / 10_000); }
export function fairFee(amount:number):number { return Math.floor(amount * FAIR_RULES.feeBp / 10_000); }
export function fairRoster(id:string):NpcBidder[] {
  const pool = NPC_PERSONAS.map(n => ({id:n.id,name:n.name,multiplier:n.multiplierBp}));
  // Roles are resolved from sect registrations; adding a sect requires no auction rule changes.
  for (const sect of Object.values(SECTS)) for (const role of ['pillVendor','forger','officer'] as const) {
    const npcId = sect.roles[role];
    const npc = sect.npcs[npcId];
    if (npc && !pool.some(p=>p.id===npcId)) pool.push({id:npcId,name:npc.name,multiplier:125});
  }
  pool.sort((a,b)=>npcHash(id,a.id)-npcHash(id,b.id)||a.id.localeCompare(b.id));
  const out:NpcBidder[] = pool.slice(0,npcHash(id,'named')%5).map(n=>({
    npcKey:'named:'+n.id,displayName:n.name,persona:'受邀修士',multiplierBp:n.multiplier,isNamed:true,
  }));
  const count=npcHash(id,'random')%11;
  for(let i=0;i<count;i++) out.push({npcKey:'fair:'+id+':'+i,displayName:['青衫','白衣','斗笠','灰袍','佩剑'][npcHash(id,i)%5]+'散修·'+(i+1),persona:'游方散修',multiplierBp:110+npcHash(id,i,'price')%41,isNamed:false});
  return out;
}
export function parseFairPlan(actor:string,type:string,text:unknown):{ok:true;plan:FairPlan}|{ok:false;error:string} {
  if(!isFairAction(type)||typeof text!=='string'||text.length>1024)return {ok:false,error:'fair_invalid_request'};
  let v:Record<string,unknown>;
  try { v=JSON.parse(text); } catch { return {ok:false,error:'fair_invalid_request'}; }
  if(!v||typeof v!=='object'||Array.isArray(v)||v.owner!==actor)return {ok:false,error:'fair_not_owner'};
  const extra=type==='fair_consign'?['itemKey','count','price','currency']:type==='fair_withdraw'?['seq']:type==='fair_proxy'?['seq','price']:type==='fair_bid'?['seq','price','revision']:[];
  if(Object.keys(v).sort().join()!==['owner','requestId','fairId',...extra].sort().join())return {ok:false,error:'fair_invalid_request'};
  if(![v.requestId,v.fairId].every(x=>typeof x==='string'&&/^[a-zA-Z0-9:_-]{1,64}$/.test(x)))return {ok:false,error:'fair_invalid_request'};
  for(const k of ['seq','count','price','revision']) if(extra.includes(k)&&(!Number.isSafeInteger(v[k])||Number(v[k])<1||Number(v[k])>(k==='price'?1_000_000_000:k==='count'?999:k==='seq'?10:1_000_000)))return {ok:false,error:'fair_invalid_request'};
  if(type==='fair_consign'&&(typeof v.itemKey!=='string'||v.itemKey.length<1||v.itemKey.length>64||!['low','mid','high'].includes(String(v.currency))))return {ok:false,error:'fair_invalid_request'};
  const canonical:Record<string,unknown>={type,owner:actor,requestId:v.requestId,fairId:v.fairId};
  for(const key of extra)canonical[key]=v[key];
  return {ok:true,plan:canonical as unknown as FairPlan};
}
