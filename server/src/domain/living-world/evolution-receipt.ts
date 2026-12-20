/** LW-4: strict internal evidence for the existing rule engine; never a client view. */
import type {WorldEvolutionTrace, WorldVarKey} from '../types.ts';
import {RULES_VERSION} from '../lod.ts';
import {bandOf, EVOLUTION_PERIOD, MAX_CYCLE_DELTA} from '../world-evolution.ts';

export interface EvolutionReceiptV1 {
  version: 1;
  rulesVersion: number;
  eventTick: number;
  trace: WorldEvolutionTrace;
}
export const EVOLUTION_RECEIPT_MAX_BYTES = 4096;
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const keys = (v: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(v).length === expected.length && expected.every(k => Object.hasOwn(v, k));
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const rules: Record<string, {region: string; reasons: readonly string[]; vars: readonly string[]}> = {
  'blackwind.supply': {region:'blackwind', reasons:['cycle_trade','cycle_plunder','cycle_consume','cycle_mountain_supply'], vars:['bandit_supply']},
  'blackwind.morale': {region:'blackwind', reasons:['morale_shortage','morale_supplied','morale_regress'], vars:['bandit_morale']},
  'blackwind.strength': {region:'blackwind', reasons:['recruit_open','disband','power_approach'], vars:['bandit_men','bandit_supply','bandit_power','route_safety','zhen_prosperity']},
  'blackwind.routeRecovery': {region:'blackwind', reasons:['route_calm'], vars:['route_safety']},
  'zhen.supplyDemand': {region:'zhen', reasons:['pressure_rise','pressure_ease'], vars:['zhen_food_pressure']}
};
const regions: Partial<Record<WorldVarKey, string>> = {
  bandit_supply:'blackwind', bandit_morale:'blackwind', bandit_men:'blackwind', bandit_power:'blackwind',
  route_safety:'blackwind', zhen_prosperity:'zhen', zhen_food_pressure:'zhen'
};

/** Unsupported historical rule versions return null; never reinterpret using current rules. */
export function parseEvolutionReceipt(raw: unknown): EvolutionReceiptV1 | null {
  try {
    const json = typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (typeof json !== 'string' || new TextEncoder().encode(json).length > EVOLUTION_RECEIPT_MAX_BYTES) return null;
    const r: unknown = typeof raw === 'string' ? JSON.parse(json) : raw;
    if (!record(r) || !keys(r,['version','rulesVersion','eventTick','trace']) || r.version !== 1
      || r.rulesVersion !== RULES_VERSION || !integer(r.eventTick) || !record(r.trace)) return null;
    const t = r.trace;
    const threshold = t.ruleId === 'world.threshold';
    if (!keys(t,threshold ? ['ruleId','cycle','region','reason','delta','transition'] : ['ruleId','cycle','region','reason','delta'])
      || !integer(t.cycle,threshold ? 0 : 1,Math.floor(r.eventTick / EVOLUTION_PERIOD)) || !record(t.delta)) return null;
    if (threshold) {
      if (t.reason !== 'band_crossed' || Object.keys(t.delta).length || t.cycle !== Math.floor(r.eventTick / EVOLUTION_PERIOD)
        || !record(t.transition) || !keys(t.transition,['key','from','to','fromBand','toBand'])) return null;
      const a=t.transition, key=a.key as WorldVarKey;
      if (typeof a.key !== 'string' || !Object.hasOwn(regions,a.key) || t.region !== regions[key]
        || !integer(a.from,0,100) || !integer(a.to,0,100) || a.from === a.to
        || typeof a.fromBand !== 'string' || typeof a.toBand !== 'string' || a.fromBand === a.toBand) return null;
      const bands=new Set(Array.from({length:101},(_,v)=>bandOf(key,v,undefined)));
      if (!bands.has(a.fromBand) || !bands.has(a.toBand) || bandOf(key,a.from,a.fromBand) !== a.fromBand
        || bandOf(key,a.to,a.fromBand) !== a.toBand) return null;
    } else {
      if (typeof t.ruleId !== 'string' || !Object.hasOwn(rules,t.ruleId)) return null;
      const spec=rules[t.ruleId]!;
      if (t.region !== spec.region || typeof t.reason !== 'string' || !spec.reasons.includes(t.reason)
        || Object.keys(t.delta).length === 0) return null;
      for (const [key,d] of Object.entries(t.delta)) if (!spec.vars.includes(key)
        || !integer(d,-MAX_CYCLE_DELTA,MAX_CYCLE_DELTA) || d === 0) return null;
    }
    return JSON.parse(json) as EvolutionReceiptV1;
  } catch { return null; }
}

/** Invalid authoritative traces abort the owning world transaction, rather than dropping evidence. */
export function serializeEvolutionReceipt(eventTick: number, trace: WorldEvolutionTrace): string {
  const receipt=parseEvolutionReceipt({version:1,rulesVersion:RULES_VERSION,eventTick,trace});
  if (!receipt) throw new Error('LW-4 invalid authoritative evolution receipt');
  return JSON.stringify(receipt);
}
