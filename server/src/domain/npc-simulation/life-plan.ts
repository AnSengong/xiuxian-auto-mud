import {record,text,id,uint,positive,frozen} from './shape.ts';
import type {CompiledConfiguration} from './validation.ts';
import type {RuleCandidate,PerceptionSnapshot} from './contracts.ts';
import type {SimulationLedger} from './lifecycle.ts';
import {LIFE_AI_FORBIDDEN_TERMS} from '../data/npc-life-ai-forbidden.ts';

export const LIFE_PRIMITIVES=['tidy','practice','pause','inspect'] as const;
export type LifePrimitive=typeof LIFE_PRIMITIVES[number];
export interface LifePlanDraft {title:string; motive:'work'|'habit'|'rest'; steps:readonly {action:LifePrimitive;text:string}[]}
export interface LifePlanRecord {
  id:string; npcId:string; fingerprint:string; grantId:string; rootEventId:number; rootAuditId:number; rootActivityId:string;
  at:string; createdTick:number; expiresTick:number; cursor:number;
  status:'pending'|'ready'|'completed'|'rejected'|'cancelled'; reason:string;
  draft:LifePlanDraft|null;
}
export interface LifePlanGrant {npcId:string;professionId:string;fingerprint:string;grantId:string;primitives:readonly LifePrimitive[]}
export interface LifePlanAuthority {enabled:()=>boolean; grants:readonly LifePlanGrant[]}
// Match ordinary equivalent expressions, not a particular author's preferred wording.
const verbs:Record<LifePrimitive,RegExp>={
  tidy:/擦|扫|整理|摆|拂|收拾|拭|归拢|抹|理顺|掸|抖落|抚平|归位|归置|理好|捋|扶正|清扫|拢齐/,
  practice:/练|伸|舒展|活动|转动|蹲|站|步|扭动|抻|舒筋|揉肩|揉颈/,
  pause:/歇|休息|坐|靠|缓|放松|呼吸|停留|垂落|停歇|静立|静坐|闭目|倚|出神/,
  inspect:/看|检查|察看|查验|端详|巡视|打量|凝视|审视|检视|目光|张望|细瞧|查探/,
};
// Reuse the life-content ban list, with stricter single-actor/no-outcome boundaries.
const forbidden=/[0-9０-９<>\[\]{}\r\n]|灵石|银两|铜钱|价格|买卖|出售|卖出|买入|赚|奖励|获得|得到|增加|减少|提升|学会|传授|教会|功法|丹药|宝剑|打造|炼制|受伤|杀|战斗|攻击|任务|委托|玩家|客人|众人|有人|他人|她|他们|你|招呼|交给|赠|送给|递给|新来|名叫|原来|发现|听说|得知|秘密|宗门|境界|突破/;
const professionObjects:Readonly<Record<string,RegExp>>={smith:/茶壶|茶具|账簿|货摊|酒肆/,innkeeper:/铁砧|铁锤|炉火|锻炉|佩刀|剑柄|货摊/,
  grocer:/铁砧|铁锤|炉火|锻炉|佩刀|剑柄|茶壶|酒肆/,villager:/铁砧|铁锤|炉火|锻炉|佩刀|剑柄|账簿|货摊|酒肆/,
  patrol:/铁砧|铁锤|炉火|锻炉|账簿|货摊|茶壶|茶具|酒肆/};
export function professionAllowsPlan(draft:LifePlanDraft,professionId:string):boolean{
  const denied=professionObjects[professionId];return !!denied&&!denied.test(JSON.stringify(draft));
}
export function parseLifePlanDraft(raw:unknown,primitives:readonly LifePrimitive[]):LifePlanDraft|null {
  if(!record(raw,['title','motive','steps'])||!text(raw.title,16)||!['work','habit','rest'].includes(String(raw.motive))
    ||!Array.isArray(raw.steps)||raw.steps.length<1||raw.steps.length>3)return null;
  const all=[raw.title];
  for(const step of raw.steps){
    if(!record(step,['action','text'])||!primitives.includes(step.action as LifePrimitive)||!text(step.text,64)
      ||!verbs[step.action as LifePrimitive]?.test(step.text))return null;
    all.push(step.text);
  }
  if(all.some(s=>forbidden.test(s)||LIFE_AI_FORBIDDEN_TERMS.some(w=>s.includes(w))))return null;
  return frozen(raw as unknown as LifePlanDraft);
}
export function validLifePlans(raw:unknown):raw is readonly LifePlanRecord[]{
  if(!Array.isArray(raw)||raw.length>5)return false;
  const ids=new Set<string>();
  return raw.every(p=>{
    if(!record(p,['id','npcId','fingerprint','grantId','rootEventId','rootAuditId','rootActivityId','at','createdTick','expiresTick','cursor','status','reason','draft'])
      ||!id(p.id)||!id(p.npcId)||ids.has(p.npcId)||!text(p.fingerprint,100000)||!id(p.grantId)||!positive(p.rootEventId)
      ||!positive(p.rootAuditId)||!id(p.rootActivityId)||!id(p.at)||!uint(p.createdTick)||!uint(p.expiresTick)||p.expiresTick<p.createdTick||p.expiresTick>p.createdTick+8
      ||!uint(p.cursor,3)||!['pending','ready','completed','rejected','cancelled'].includes(String(p.status))||typeof p.reason!=='string'||p.reason.length>160)return false;
    ids.add(p.npcId);
    if(p.draft===null)return p.cursor===0&&p.status!=='ready'&&p.status!=='completed';
    const d=parseLifePlanDraft(p.draft,LIFE_PRIMITIVES);
    return !!d&&p.cursor<=d.steps.length&&(p.status!=='ready'||p.cursor<d.steps.length)&&(p.status!=='completed'||p.cursor===d.steps.length);
  });
}
export function lifeGrant(authority:LifePlanAuthority|undefined,c:CompiledConfiguration):LifePlanGrant|null{
  if(!authority?.enabled())return null;
  return authority.grants.find(g=>g.npcId===c.binding.id&&g.professionId===c.profession.id&&g.fingerprint===c.fingerprint)??null;
}
export function checkedLifeStep(authority:LifePlanAuthority|undefined,c:CompiledConfiguration,candidate:RuleCandidate,
  ledger:SimulationLedger|undefined,snapshot:PerceptionSnapshot){
  const grant=lifeGrant(authority,c),cmd=candidate.command;
  if(!grant||!ledger||cmd.action!=='perform_plan_step')return null;
  const p=ledger.lifePlans?.find(x=>x.id===cmd.planId&&x.npcId===c.binding.id);
  if(!p||p.status!=='ready'||p.grantId!==grant.grantId||p.fingerprint!==c.fingerprint||p.cursor!==cmd.stepIndex
    ||!p.draft||!parseLifePlanDraft(p.draft,grant.primitives)||!professionAllowsPlan(p.draft,c.profession.id)||p.at!==snapshot.actorAt||snapshot.worldTick>p.expiresTick
    ||snapshot.worldTick<p.createdTick||snapshot.hour<3||snapshot.hour>9)return null;
  const schedule=c.profession.schedule.find(x=>x.hours.includes(snapshot.hour));
  if(!schedule||schedule.activity==='rest'||c.binding.places[schedule.place]!==snapshot.actorAt)return null;
  return p.draft.steps[p.cursor]??null;
}
