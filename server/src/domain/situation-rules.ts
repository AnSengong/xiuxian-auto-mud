/**
 * 地区型世界事件的通用规则（读模板的 `regional` 配置，不按模板 id 写死）。
 * 商路封锁只有开局条件 `routeBlockadeReady` 是它自己的；其余都是所有地区型事件共用。
 * 旧的 `routeBlockade*` 名字保留为薄包装，供已有测试与调用方使用。
 */
import { announcementRegionLocations } from './event-delivery.ts';
import { pairKey, relationBandOf, RELATION_MAX, RELATION_MIN, SEED_BY_KEY, type RelationBand } from './data/faction-relations.ts';
import {
  ROUTE_BLOCKADE, ROUTE_BLOCKADE_RELATION, WORLD_INCIDENT_TEMPLATES,
  type IncidentTemplate, type RegionalIncidentPolicy
} from './data/world-incidents.ts';
import type { ContributionKind, IncidentOutcome } from './world-incident/contracts.ts';
import { MAX_OFFSET, relationBand } from './situation.ts';
import type { GameEvent, WorldState } from './types.ts';
import { sectConfig } from './data/sects.ts';
import { worldScopeDefinitions } from './data/sect-world-scopes.ts';

/* ───────────── 通用：任何带 regional 的模板 ───────────── */

/** 登记过的地区型模板（排序稳定，确定性） */
export function regionalTemplates(): IncidentTemplate[] {
  return Object.values(WORLD_INCIDENT_TEMPLATES).filter(t => !!t.regional).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 需要查势力关系表的那部分配置检查（rules.ts 只依赖契约与模板数据，查不到关系表）：
 * 结算要改的关系必须是可变对（固定的上下级、没登记的对都不行）。返回问题清单，空 = 合法。
 */
export function regionalTemplateIssues(t: IncidentTemplate): string[] {
  const issues: string[] = [];
  const rel = t.regional?.relation;
  if (rel) {
    const key = pairKey(rel.a, rel.b), seed = SEED_BY_KEY.get(key);
    if (!seed) issues.push('relation_not_registered:' + key);
    else if (seed.fixed) issues.push('relation_fixed:' + key);
  }
  const access = t.regional?.participants;
  if (access) {
    const defs = access.scopedVar ? worldScopeDefinitions() : undefined;
    for (const id of access.sects) {
      const sect = sectConfig(id);
      if (!sect || !sect.npcs[sect.roles[access.supportRole]]) issues.push('participant_role_invalid:' + id);
      if (access.scopedVar && !defs?.[`sect:${id}`]?.variableKeys.includes(access.scopedVar.key)) issues.push('participant_scope_invalid:' + id);
    }
    if (access.witness) {
      const sect = sectConfig(access.witness.sectId);
      if (!sect || !sect.npcs[sect.roles[access.witness.role]]) issues.push('witness_role_invalid:' + access.witness.sectId);
    }
  }
  return issues;
}

/** 这个地点是不是在本事件的地区里 */
export function regionalLocal(policy: RegionalIncidentPolicy, location: string): boolean {
  return announcementRegionLocations(policy.region).includes(location);
}

export function regionalAccepts(policy: RegionalIncidentPolicy, kind: ContributionKind): boolean {
  return policy.acceptedKinds.includes(kind);
}

/** 一条世界演化回执是不是本事件的开局源：指定变量在指定地区跨入指定档位、且数值达标 */
export function isRegionalSource(policy: RegionalIncidentPolicy, trace: GameEvent['worldEvolution']): boolean {
  const s = policy.source;
  return trace?.ruleId === 'world.threshold' && trace.region === s.region
    && trace.transition?.key === s.key && trace.transition.toBand === s.toBand
    && trace.transition.fromBand !== s.toBand && trace.transition.to >= s.minTo;
}

export function regionalRootCause(policy: RegionalIncidentPolicy, sourceEventId: number): string {
  return policy.source.rootPrefix + ':' + sourceEventId;
}

export interface RouteBlockadeRelationChange {
  readonly before: number;
  readonly beforeBand: RelationBand;
  readonly after: number;
  readonly afterBand: RelationBand;
}
/** 名称沿用 v1：结算账里字段叫 `routeRelation`，适用于任何地区型事件的关系变动 */
export type RegionalRelationChange = RouteBlockadeRelationChange;

/** 结算后的关系：按结局加减，并夹在「基准 ± MAX_OFFSET」与全局上下限之内 */
export function regionalRelationChange(policy: RegionalIncidentPolicy, before: number, beforeBand: RelationBand, outcome: IncidentOutcome): RegionalRelationChange {
  const rel = policy.relation!;
  const base = SEED_BY_KEY.get(pairKey(rel.a, rel.b))?.value ?? 0;
  const after = Math.min(Math.min(RELATION_MAX, base + MAX_OFFSET),
    Math.max(Math.max(RELATION_MIN, base - MAX_OFFSET), before + rel.deltas[outcome]));
  return { before, beforeBand, after, afterBand: relationBandOf(after, beforeBand) };
}

/* ───────────── 商路封锁：只有开局条件是它自己的 ───────────── */

const BLOCKADE = ROUTE_BLOCKADE.regional!;
export const ROUTE_BLOCKADE_SOURCE_AGE_DAYS = BLOCKADE.source.maxAgeDays;
export const ROUTE_BLOCKADE_REGION = BLOCKADE.region;
export const ROUTE_BLOCKADE_RELATION_KEY = pairKey(ROUTE_BLOCKADE_RELATION.a, ROUTE_BLOCKADE_RELATION.b);

/** 商路封锁的开局条件（派生事实 `route_blockade_ready`）：商会与官府不再亲近、黑风寨与坊市敌对、官道不靖、粮价高 */
export function routeBlockadeReady(w: WorldState): boolean {
  if (!w.situationOn || !w.worldEvolution || !w.situation) return false;
  const merchant = relationBand(w, ROUTE_BLOCKADE_RELATION.a, ROUTE_BLOCKADE_RELATION.b);
  return (merchant === 'neutral' || merchant === 'wary') && relationBand(w, 'blackwind', 'yunji_market') === 'hostile'
    && w.vars.route_safety <= 30 && w.vars.zhen_food_pressure >= 70;
}

export const isRouteBlockadeSource = (trace: GameEvent['worldEvolution']): boolean => isRegionalSource(BLOCKADE, trace);
export const routeBlockadeLocal = (location: string): boolean => regionalLocal(BLOCKADE, location);
export const routeBlockadeAccepts = (kind: ContributionKind): boolean => regionalAccepts(BLOCKADE, kind);
export function routeBlockadeRelationChange(before: number, beforeBand: RelationBand, outcome: IncidentOutcome): RouteBlockadeRelationChange {
  return regionalRelationChange(BLOCKADE, before, beforeBand, outcome);
}
