/** C2-47a pure accounts/clock/threshold plan. No DB, Gateway, RNG or shared-state writer. */
import { CHAPTER2_VAR_KEYS, CHAPTER2_DAILY, SEAL_PHASES, type Chapter2Clock, type Chapter2VarKey, type SealPhase } from './data/chapter2-world.ts';
import { clampVar } from './data/world-vars.ts';
import type { ScopeValues, ScopeThreshold, WorldScopeKey, WorldScopeDefinitions, WorldScopeDefinition } from './data/sect-world-scopes.ts';

export interface ScopedWorldClock {
  throughDay: number; values: ScopeValues; thresholdValues: ScopeValues;
  /** Only sect scopes own a seal; regions refer to a configured sect. */
  sealPhase?: SealPhase;
  /** Optional REAL committed threshold-event id; legacy clock has no such cursor. */
  lastThresholdEventId?: number;
}
export interface ScopedWorldAccounts { version: 1; scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>> }
export interface LegacyWorldScopeInput { vars: ScopeValues; clock?: unknown }
export interface ScopedThresholdDraft extends ScopeThreshold {
  scopeKey: WorldScopeKey; scope: string; from: number; to: number; pass: 'player' | 'day';
}
export interface ScopedDayChange { scopeKey: WorldScopeKey; key: Chapter2VarKey; from: number; to: number; fromDay: number; throughDay: number }
export interface ScopedWorldPlan {
  before: string; next: ScopedWorldAccounts;
  thresholds: readonly ScopedThresholdDraft[]; dailyChanges: readonly ScopedDayChange[];
  reanchored: readonly WorldScopeKey[];
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const positiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const valueOk = (v: unknown): v is number => Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 100;
const own = (v: object, key: string) => Object.hasOwn(v, key);
function dayOk(day: number): void { if (!positiveInt(day)) throw Error('scope_day_invalid'); }
function copyValues(raw: unknown, keys: readonly Chapter2VarKey[]): ScopeValues {
  if (!record(raw) || Object.keys(raw).length !== keys.length || keys.some(k => !own(raw, k) || !valueOk(raw[k]))) throw Error('scope_values_invalid');
  return Object.fromEntries(keys.map(k => [k, raw[k]])) as ScopeValues;
}
function freezeAccounts(scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>>): ScopedWorldAccounts {
  for (const state of Object.values(scopes)) if (state) {
    Object.freeze(state.values); Object.freeze(state.thresholdValues); Object.freeze(state);
  }
  return Object.freeze({ version: 1 as const, scopes: Object.freeze(scopes) });
}
function cloneState(state: ScopedWorldClock): ScopedWorldClock {
  return { ...state, values: { ...state.values }, thresholdValues: { ...state.thresholdValues } };
}
function legacyClock(raw: unknown): Chapter2Clock | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!record(raw) || !positiveInt(raw.throughDay) || !SEAL_PHASES.includes(raw.sealPhase as SealPhase)) return;
  try { return { throughDay: raw.throughDay, sealPhase: raw.sealPhase as SealPhase,
    values: copyValues(raw.values, CHAPTER2_VAR_KEYS) as Chapter2Clock['values'] }; } catch { return; }
}

/** Invalid scoped storage is rejected, never silently replaced from a stale legacy alias. */
export function parseScopedWorldAccounts(raw: unknown, defs: WorldScopeDefinitions): ScopedWorldAccounts | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!record(raw) || raw.version !== 1 || !record(raw.scopes) || Object.keys(raw).some(k => !['version', 'scopes'].includes(k))) return;
  const scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>> = Object.create(null);
  try {
    for (const [key, value] of Object.entries(raw.scopes)) {
      if (!own(defs, key)) return; // Removed/unknown configuration requires an explicit migration decision.
      const def = defs[key as WorldScopeKey]!;
      if (!record(value) || !positiveInt(value.throughDay) || Object.keys(value).some(k =>
        !['throughDay', 'values', 'thresholdValues', 'sealPhase', 'lastThresholdEventId'].includes(k))) return;
      if (def.kind === 'sect' ? !SEAL_PHASES.includes(value.sealPhase as SealPhase) : own(value, 'sealPhase')) return;
      if (own(value, 'lastThresholdEventId') && !positiveInt(value.lastThresholdEventId)) return;
      scopes[def.key] = { throughDay: value.throughDay,
        values: copyValues(value.values, def.variableKeys), thresholdValues: copyValues(value.thresholdValues, def.variableKeys),
        ...(def.kind === 'sect' ? { sealPhase: value.sealPhase as SealPhase } : {}),
        ...(own(value, 'lastThresholdEventId') ? { lastThresholdEventId: value.lastThresholdEventId as number } : {}) };
    }
    return freezeAccounts(scopes);
  } catch { return; }
}

/** Storage can retain inactive configurations. This validates their closed v1 shape;
 * it does not register them, authorize access, or enable settlement. */
export function parseStoredScopedWorldAccounts(raw: unknown, defs: WorldScopeDefinitions): ScopedWorldAccounts | undefined {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { return; } }
  if (!record(raw) || !record(raw.scopes)) return;
  const validationDefs = { ...defs };
  for (const key of Object.keys(raw.scopes)) {
    if (own(defs, key)) continue;
    const match = /^(sect|region):([a-z][a-z0-9_-]{0,79})$/i.exec(key);
    if (!match) return;
    const kind = match[1] as 'sect' | 'region';
    const template = Object.values(defs).find(d => d.kind === kind);
    if (!template) return;
    const scopeKey = key as WorldScopeKey;
    validationDefs[scopeKey] = { ...template, key: scopeKey, id: match[2]! };
  }
  return parseScopedWorldAccounts(raw, validationDefs);
}

/** Legacy data belongs only to its configured original owners; new scopes start at table initial values. */
export function initializeScopedWorldAccounts(defs: WorldScopeDefinitions, day: number,
  input: { stored?: unknown; legacy?: LegacyWorldScopeInput } = {}): ScopedWorldAccounts {
  dayOk(day);
  const stored = input.stored === undefined ? undefined : parseScopedWorldAccounts(input.stored, defs);
  if (input.stored !== undefined && !stored) throw Error('scope_storage_invalid');
  const clock = legacyClock(input.legacy?.clock);
  const scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>> = Object.create(null);
  for (const def of Object.values(defs)) {
    if (stored?.scopes[def.key]) { scopes[def.key] = cloneState(stored.scopes[def.key]!); continue; }
    const importing = def.legacyOwner && input.legacy !== undefined;
    const values = Object.fromEntries(def.variableKeys.map(k => [k, importing && input.legacy!.vars[k] !== undefined ? input.legacy!.vars[k] : def.initial[k]]));
    const current = copyValues(values, def.variableKeys);
    const validClock = importing && clock !== undefined && clock.throughDay <= day;
    scopes[def.key] = { throughDay: validClock ? clock!.throughDay : day, values: current,
      thresholdValues: validClock ? Object.fromEntries(def.variableKeys.map(k => [k, clock!.values[k]])) : { ...current },
      ...(def.kind === 'sect' ? { sealPhase: validClock ? clock!.sealPhase : 'dormant' as SealPhase } : {}) };
    // No legacy event-id field exists: neither throughDay nor tick is used to invent one.
  }
  return freezeAccounts(scopes);
}

function captureThresholds(def: WorldScopeDefinition, state: ScopedWorldClock, pass: 'player' | 'day', out: ScopedThresholdDraft[]): void {
  for (const threshold of def.thresholds) {
    const from = state.thresholdValues[threshold.key]!, to = state.values[threshold.key]!;
    const crossed = threshold.side === 'below' ? from >= threshold.at && to < threshold.at : from <= threshold.at && to > threshold.at;
    if (crossed) out.push(Object.freeze({ ...threshold, scopeKey: def.key, scope: def.id, from, to, pass }));
  }
  state.thresholdValues = { ...state.values };
}

/** Exactly the legacy ordering: player thresholds -> daily settlement -> daily thresholds.
 * Price deterioration uses the existing min(days,100) per-day clamp-then-return loop.
 * Faction return counts crossed six-world-day boundaries, never elapsed real time.
 */
export function prepareScopedWorldDay(accounts: ScopedWorldAccounts, defs: WorldScopeDefinitions, day: number,
  observed: Partial<Record<WorldScopeKey, ScopeValues>> = {}, phases: Partial<Record<WorldScopeKey, SealPhase>> = {}): ScopedWorldPlan {
  dayOk(day);
  const parsed = parseScopedWorldAccounts(accounts, defs);
  if (!parsed || Object.keys(parsed.scopes).length !== Object.keys(defs).length) throw Error('scope_accounts_incomplete');
  if (Object.keys(observed).some(k => !own(defs, k)) || Object.keys(phases).some(k => !own(defs, k) || defs[k as WorldScopeKey]!.kind !== 'sect' || !SEAL_PHASES.includes(phases[k as WorldScopeKey]!))) throw Error('scope_observation_invalid');
  const scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>> = Object.create(null), thresholds: ScopedThresholdDraft[] = [], dailyChanges: ScopedDayChange[] = [], reanchored: WorldScopeKey[] = [];
  for (const def of Object.values(defs)) {
    const state = cloneState(parsed.scopes[def.key]!);
    if (observed[def.key] !== undefined) state.values = copyValues(observed[def.key], def.variableKeys);
    if (phases[def.key] !== undefined) state.sealPhase = phases[def.key];
    if (state.throughDay > day) {
      state.throughDay = day; state.thresholdValues = { ...state.values };
      if (def.kind === 'sect') state.sealPhase = 'dormant';
      reanchored.push(def.key); // Preserve a REAL committed event cursor even if the world clock rolls back.
    }
    scopes[def.key] = state;
    captureThresholds(def, state, 'player', thresholds);
  }
  for (const def of Object.values(defs)) {
    const state = scopes[def.key]!, days = day - state.throughDay;
    if (days <= 0) continue;
    const phase = def.kind === 'sect' ? state.sealPhase! : scopes[def.sealSource!]?.sealPhase;
    if (!phase) throw Error('scope_seal_source_missing');
    for (const key of def.variableKeys) {
      const before = state.values[key]!; let after = before;
      if (key === 'qingyun_spirit') after += phase === 'resolved' ? days * CHAPTER2_DAILY.spiritRecovery
        /* C2-62：损耗只在跨过 N 的整数倍世界日时扣（由已持久化的 throughDay 推出，重启不重算） */
        : -CHAPTER2_DAILY.spiritLoss[phase] * (Math.floor(day / CHAPTER2_DAILY.spiritLossEveryDays) - Math.floor(state.throughDay / CHAPTER2_DAILY.spiritLossEveryDays));
      else if (key === 'market_material_price' && ['loosening', 'worsening', 'critical'].includes(phase)) {
        for (let i = 0; i < Math.min(days, 100); i++) {
          after = clampVar(after + CHAPTER2_DAILY.marketBuying);
          after += Math.sign(CHAPTER2_DAILY.neutral - after) * CHAPTER2_DAILY.returnStep;
        }
      } else {
        const every = CHAPTER2_DAILY.factionReturnEveryDays;
        const steps = key === 'sect_faction_balance' ? Math.floor(day / every) - Math.floor(state.throughDay / every) : days;
        after += Math.sign(CHAPTER2_DAILY.neutral - before) * Math.min(Math.abs(CHAPTER2_DAILY.neutral - before), steps * CHAPTER2_DAILY.returnStep);
      }
      after = clampVar(after); state.values[key] = after;
      if (before !== after) dailyChanges.push(Object.freeze({ scopeKey: def.key, key, from: before, to: after, fromDay: state.throughDay + 1, throughDay: day }));
    }
    state.throughDay = day; captureThresholds(def, state, 'day', thresholds);
  }
  thresholds.sort((a, b) => (a.pass === 'player' ? 0 : 1) - (b.pass === 'player' ? 0 : 1) || a.sourceIndex - b.sourceIndex || a.scopeKey.localeCompare(b.scopeKey));
  return Object.freeze({ before: JSON.stringify(accounts), next: freezeAccounts(scopes), thresholds: Object.freeze(thresholds), dailyChanges: Object.freeze(dailyChanges), reanchored: Object.freeze(reanchored) });
}

/** Call only with ids returned for these drafts by appendEventsWithIds/persistBatch.
 * Pure validation checks id shape/order, not database existence. Commit and event append MUST share a transaction.
 */
export function commitScopedWorldPlan(previous: ScopedWorldAccounts, plan: ScopedWorldPlan, eventIds: readonly number[]): ScopedWorldAccounts {
  if (JSON.stringify(previous) !== plan.before) throw Error('scope_plan_stale');
  if (eventIds.length !== plan.thresholds.length || eventIds.some((id, i) => !positiveInt(id) || (i > 0 && id <= eventIds[i - 1]!))) throw Error('scope_event_ids_invalid');
  const scopes: Partial<Record<WorldScopeKey, ScopedWorldClock>> = Object.create(null);
  for (const [key, value] of Object.entries(plan.next.scopes)) scopes[key as WorldScopeKey] = cloneState(value!);
  for (let i = 0; i < plan.thresholds.length; i++) {
    const key = plan.thresholds[i]!.scopeKey, state = scopes[key], id = eventIds[i]!;
    if (!state || (state.lastThresholdEventId !== undefined && id <= state.lastThresholdEventId)) throw Error('scope_event_cursor_regressed');
    state.lastThresholdEventId = id;
  }
  return freezeAccounts(scopes);
}

/** Default flat aliases only. Consumers must merge these three vars, not overwrite the other world vars. */
export function legacyScopeProjection(accounts: ScopedWorldAccounts, defs: WorldScopeDefinitions): { vars: ScopeValues; clock: Chapter2Clock } {
  const owners = Object.values(defs).filter(d => d.legacyOwner), values: ScopeValues = {}, baseline: ScopeValues = {};
  let throughDay: number | undefined, sealPhase: SealPhase | undefined;
  for (const def of owners) {
    const state = accounts.scopes[def.key]; if (!state) throw Error('scope_legacy_owner_missing');
    if (throughDay !== undefined && state.throughDay !== throughDay) throw Error('scope_legacy_days_differ');
    throughDay = state.throughDay; if (def.kind === 'sect') sealPhase = state.sealPhase;
    Object.assign(values, state.values); Object.assign(baseline, state.thresholdValues);
  }
  if (!throughDay || !sealPhase || CHAPTER2_VAR_KEYS.some(k => values[k] === undefined || baseline[k] === undefined)) throw Error('scope_legacy_projection_incomplete');
  return { vars: values, clock: { throughDay, sealPhase, values: baseline as Chapter2Clock['values'] } };
}
