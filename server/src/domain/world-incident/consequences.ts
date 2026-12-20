/** WORLD-01-F. Closed settlement policy and consumers; no IO or AI. */
import {PGX_WORLD_EVENTS} from '../data/post-golden/world-events.ts';
import type { GameEvent, WorldState, WorldVarKey } from '../types.ts';
import type { IncidentOutcome } from './contracts.ts';
import type { IncidentRecord } from './rules.ts';
import { settlementShares } from './rules.ts';
import type { Contribution } from './contracts.ts';
import type { IncidentTemplate } from '../data/world-incidents.ts';
import { evaluateFact, setStoredFact } from '../facts.ts';
import { clampVar } from '../data/world-vars.ts';
import { markVarChanged } from '../persistence-change.ts';
import type { RouteBlockadeRelationChange } from '../situation-rules.ts';

export const AFTERMATH_FACTS = Object.freeze({success:'heishui_surge_repelled',partial:'heishui_surge_contained',failure:'heishui_surge_overrun'});
export const RECOVERY_FACT = 'heishui_surge_recovering';
/** One merit = one low stone. Existing merit caps bound this to 12/person and 60/incident. */
export const INCIDENT_STONES_PER_MERIT = 1;
export interface IncidentEntitlement { readonly key:string;readonly merit:number;readonly stones:number;readonly sectId?:string;readonly sectContribution?:number }
export type IncidentContributionStatus = 'granted' | 'sect_changed' | 'feature_off' | 'below_threshold' | 'no_sect' | 'sect_closed';
export interface IncidentRewardClaim { readonly requestId:string;readonly at:number;readonly eventId:number;readonly stones:number;readonly sectContribution?:number;readonly contributionStatus?:IncidentContributionStatus }
export type IncidentWitness = { readonly status: 'pending'; readonly sectId: string }
  | { readonly status: 'witnessed'; readonly sectId: string; readonly npcId: string };
/** E75 deterministic rate; the original stone entitlement is unchanged. */
export function incidentContributionAmount(merit:number):number { return Number.isSafeInteger(merit)&&merit>=0?Math.min(10,Math.floor(merit/10)):0; }
export const INCIDENT_CONTRIBUTION_NOTES: Readonly<Record<IncidentContributionStatus,string>> = Object.freeze({granted:'本宗贡献已入账',sect_changed:'宗门已变化，本次不发贡献',feature_off:'贡献奖励暂未开放，本次不发贡献',below_threshold:'未满10功勋，本次无贡献',no_sect:'没有结算时的本宗资格，本次无贡献',sect_closed:'本宗办理未开放，本次不发贡献'});
export interface IncidentSettlement {
  readonly v:1; readonly at:number; readonly eventId:number;
  readonly vars:Readonly<Partial<Record<WorldVarKey,{readonly before:number;readonly after:number}>>>;
  readonly rewards:Readonly<Record<string,IncidentEntitlement>>;
  readonly claims:Readonly<Record<string,IncidentRewardClaim>>;
  /** Present only on the versioned route-blockade template. Null records closure with SITUATION off. */
  readonly routeRelation?: RouteBlockadeRelationChange | null;
  readonly sectChanges?: Readonly<Record<string, {readonly before:number;readonly after:number}>> | null;
  readonly witness?: IncidentWitness;
}
export function settlementEntitlements(t:IncidentTemplate,r:IncidentRecord,contributions:readonly Contribution[]) {
  const result=settlementShares(t,r,contributions);if(!result.ok)throw new Error('world_incident_settlement_invalid');
  return Object.fromEntries(result.shares.map(s=>[s.actorId,{key:s.rewardKey,merit:s.merit,stones:s.merit*INCIDENT_STONES_PER_MERIT,...(s.sectId?{sectId:s.sectId}:{})}])) as Record<string,IncidentEntitlement>;
}
export function aftermathOf(w:WorldState): {outcome:IncidentOutcome;recovering:boolean} | undefined {
  const active=(Object.keys(AFTERMATH_FACTS) as IncidentOutcome[]).filter(o=>evaluateFact(w,AFTERMATH_FACTS[o]).truth===true);
  return active.length===1 ? {outcome:active[0]!,recovering:evaluateFact(w,RECOVERY_FACT).truth===true} : undefined;
}
export function aftermathText(w:WorldState): string | undefined {
  const a=aftermathOf(w);if(!a)return;
  if(a.recovering)return '上回妖潮留下的损伤已有人送来修复物资，泽岸正在恢复；原来记下的功劳仍可领取。';
  if(a.outcome==='success')return '上回妖潮已被击退，官道与泽岸采集有所好转；渡口继续收集设防物料。';
  if(a.outcome==='partial')return '上回妖潮勉强挡住，泽岸尚有损伤；渡口收集药材善后，可交付物资协助恢复。';
  return '上回妖潮冲破泽岸，官道受损、采集更难；渡口急收修复药材，交付物资可协助恢复。';
}
/** Outcome affects actual loot probability, never travel permissions or quest admission. */
export function incidentExploreChance(w:WorldState,loc:string,deep:boolean): number {
  const base=deep ? .35 : .25;
  const pgx=PGX_WORLD_EVENTS.find(packet=>packet.objectives.some(o=>o.locationId===loc));if(pgx){const facts=w.storedFacts??{},outcome=(['success','partial','failure']as const).find(key=>pgx.template.consequences[key].facts.some(id=>facts[id]?.truth));return !outcome||outcome==='partial'||facts[pgx.template.id+'_recovering']?.truth?base:outcome==='success'?base+.05:base-.10;}
  if(!['hs_ludang','hs_waiyan','hs_wulin','hs_chenchuan'].includes(loc))return base;
  const a=aftermathOf(w);return !a||a.recovering||a.outcome==='partial'?base:a.outcome==='success'?base+.05:base-.10;
}
/** Closed material requests reuse the board's original price/reward formula and submission transaction. */
export function incidentBoardSupply(w:WorldState,boardId:string): {item:string;need:number;tag:string;where:string} | undefined {
  const a=boardId==='marsh'?aftermathOf(w):undefined;if(!a)return;
  if(a.outcome==='success'||a.recovering)return {item:'灵矿砂',need:2,tag:a.recovering?'妖潮修复':'妖潮设防',where:'旧矿坑'};
  return {item:'泽灵苔',need:a.outcome==='failure'?4:2,tag:a.outcome==='failure'?'妖潮急援':'妖潮善后',where:'黑水泽'};
}
/** First real material delivery after a damaged outcome starts recovery; repeating cannot stack the bonus. */
export function recoverIncidentAftermath(w:WorldState,boardId:string,loc:string,events:GameEvent[]): boolean {
  const a=boardId==='marsh'?aftermathOf(w):undefined;
  if(!a||a.recovering||a.outcome==='success')return false;
  const causeIndex=events.length-1;
  setStoredFact(w,RECOVERY_FACT,true,w.tick);
  for(const [key,delta] of [['route_safety',5],['zhen_prosperity',2]] as const){w.vars[key]=clampVar(w.vars[key]+delta);markVarChanged(w,key);}
  events.push({t:'sys',text:'渡口收到了第一批善后物资，泽岸开始修复，商路与街市稍有起色。',audience:'scene',loc,causeIndex});
  return true;
}
