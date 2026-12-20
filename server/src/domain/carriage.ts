import {chapter5Fare} from './chapter5-state.ts';
/**
 * C2-24 车马（D-297）—— 在「走熟的路」赶路上加一个付费选项：外部区域之间花下品灵石，赶路时间与精力都减半。
 *
 * 规矩（开发计划 C2-24）：
 *   · 只在**外部区域之间**用：起点与终点在不同区域、且都不在宗门内部（宗门内部不用车马）；
 *   · 仍是逐段走（每段照常经 doMove：危险度提示 / 门禁 / 主线推进都不跳过），世界时间照常按车程推进；
 *   · 前提同赶路：只走去过的地方之间（visitedRoute）。
 * 价格与提速集中在 CARRIAGE 一处（候选，下品灵石整数，D-270）；报价与提交共用 carriageQuoteOf。
 */
import type { Player, WorldState } from './types.ts';
import { visitedRoute } from './travel.ts';
import { BASE_MAP_PLACEMENTS } from './data/map-groups.ts';
import { JOURNEY_STEP_MS, staminaOf } from './stamina.ts';
import { stoneBalance } from './stone-wallet.ts';
import { sectAtLocation } from './data/sects.ts';

export const CARRIAGE = {
  /** 起步价 + 每段（下品灵石） */
  base: 3,
  perStep: 1,
  /** 每段用时 / 精力都乘这个 */
  speed: 0.5
} as const;

function placementOf(loc: string) {
  return BASE_MAP_PLACEMENTS.find((x) => x.locationId === loc);
}

/**
 * 车马与御剑共用的「地点是否适用」判据（FLYING-SWORD-01 抽出，车马行为不变）：
 * 宗门内部 = 宗门配置里的堂口（sectAtLocation），或区域表里标了宗门、又不是对外入口（山门 entry 算在外面：车马 / 飞剑可送到门口）。
 */
export function zoneGate(fromLoc: string, toLoc: string): 'inside' | 'unplaced' | 'same_zone' | 'ok' {
  const from = placementOf(fromLoc), dest = placementOf(toLoc);
  const inside = (loc: string, x: typeof from) => !!sectAtLocation(loc) || (!!x?.sectId && !x.entry);
  if (inside(fromLoc, from) || inside(toLoc, dest)) return 'inside';
  if (!from || !dest) return 'unplaced';
  return from.zone === dest.zone ? 'same_zone' : 'ok';
}

export interface CarriageQuote {
  /** 这条路适不适合坐车（跨区域、不在宗门内部）—— false 时前端不显示车马 */
  applicable: boolean;
  ok: boolean;
  /** 不能坐的原因（服务端下发，前端原样显示） */
  reason?: string;
  steps: number;
  cost: number;
  seconds: number;
  stamina: number;
  stepMs: number;
}

export function carriageQuoteOf(p: Player, to: string, now?: number, world?: WorldState): CarriageQuote | null {
  const route = visitedRoute(p, to);
  if (!route || route.length < 2) return null;
  const steps = route.length;
  const stepMs = Math.round(JOURNEY_STEP_MS * CARRIAGE.speed);
  const q: CarriageQuote = {
    applicable: true, ok: true, steps, cost: chapter5Fare(p,to,CARRIAGE.base + CARRIAGE.perStep * steps,world),
    seconds: Math.round((steps * stepMs) / 1000), stamina: Math.ceil(steps * CARRIAGE.speed), stepMs
  };
  const no = (reason: string): CarriageQuote => ({ ...q, ok: false, reason });
  const gate = zoneGate(p.loc, to);
  if (gate === 'inside') return { ...no('宗门之内不走车马。'), applicable: false };
  if (gate === 'unplaced') return { ...no('这里叫不到车。'), applicable: false };
  if (gate === 'same_zone') return { ...no('同一片地方，走着去就行。'), applicable: false };
  if (stoneBalance(p, 'low') < q.cost) return no('车资要 ' + q.cost + ' 块下品灵石。');
  if (now !== undefined && staminaOf(p, now) < q.stamina) return no('坐车也要 ' + q.stamina + ' 点精力。');
  return q;
}
