/** Pure LW subledger transitions. The Repository owner must run these inside the
 * SAME transaction as the existing shared AI counts; this module performs no IO. */
import { lifeDayOf, LIFE_DAY_OFFSET_MS } from '../npc-life.ts';
import type {
  LwBudgetAdmission, LwBudgetDay, LwBudgetInput, LwBudgetState, LwBudgetUpdate,
  LwError, LwResult,
} from './contracts.ts';

const HOUR_MS = 3_600_000;
const RESERVED_TOKEN = 2500 as const;
const MAX_DAY_CALLS = 12;
const MAX_NPC_CALLS = 4;
const MAX_DAY_TOKENS = 30_000;
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,160}$/;
const STATE_KEYS = ['version', 'latestDay', 'lastNowMs', 'days', 'admissions'];
const INPUT_KEYS = ['reservationId', 'npcId', 'day', 'nowMs', 'inputTokens', 'outputLimit'];
const ADMISSION_KEYS = ['id', 'npcId', 'atMs', 'day', 'reservedToken', 'settled', 'actualToken'];
const DAY_KEYS = ['calls', 'tokens', 'npcs'];

function fail<T>(reason: LwError): LwResult<T> { return { ok: false, reason }; }
function uint(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function id(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID.test(value)
    && value !== '__proto__' && value !== 'constructor' && value !== 'prototype';
}
/** Reject getters, symbols, hidden keys and inherited data rather than coercing it. */
function record(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Reflect.ownKeys(value).every(key => typeof key === 'string'
    && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value'));
}
function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}
function validClock(value: unknown): value is number {
  // lifeDayOf adds the Beijing offset, so the addition must also be exact.
  return uint(value, Number.MAX_SAFE_INTEGER - LIFE_DAY_OFFSET_MS);
}
function dayKey(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(value) && uint(Number(value));
}
function charge(admission: LwBudgetAdmission): number {
  return admission.actualToken === null ? RESERVED_TOKEN : admission.actualToken;
}
function npcCount(counts: Record<string, number>, npcId: string): number {
  return Object.hasOwn(counts, npcId) ? counts[npcId] : 0;
}

/** Reconcile every retained charge. A damaged ledger cannot grant new capacity. */
function validState(value: unknown): value is LwBudgetState {
  if (!exact(value, STATE_KEYS) || value.version !== 1 || !uint(value.latestDay)
    || !validClock(value.lastNowMs) || lifeDayOf(value.lastNowMs) !== value.latestDay
    || !record(value.days) || !record(value.admissions)) return false;
  const latestDay = value.latestDay;
  const days = value.days;
  const dayKeys = Object.keys(days);
  if (dayKeys.length < 1 || dayKeys.length > 2 || !Object.hasOwn(days, String(latestDay))) return false;
  for (const key of dayKeys) {
    const day = days[key];
    if (!dayKey(key) || Number(key) < latestDay - 1 || Number(key) > latestDay
      || !exact(day, DAY_KEYS) || !uint(day.calls, MAX_DAY_CALLS)
      || !uint(day.tokens, MAX_DAY_TOKENS) || !record(day.npcs)) return false;
    const counts = Object.entries(day.npcs);
    if (counts.length > MAX_DAY_CALLS || counts.some(([npc, n]) => !id(npc) || !uint(n, MAX_NPC_CALLS) || n === 0)
      || counts.reduce((sum, [, n]) => sum + Number(n), 0) !== day.calls) return false;
  }
  const admissions = Object.entries(value.admissions);
  if (admissions.length > 2 * MAX_DAY_CALLS) return false;
  const totals: Record<string, LwBudgetDay> = {};
  const ordered: LwBudgetAdmission[] = [];
  for (const [key, item] of admissions) {
    if (!id(key) || !exact(item, ADMISSION_KEYS) || item.id !== key || !id(item.npcId)
      || !validClock(item.atMs) || item.atMs > value.lastNowMs || !uint(item.day)
      || lifeDayOf(item.atMs) !== item.day || !Object.hasOwn(days, String(item.day))
      || item.reservedToken !== RESERVED_TOKEN || typeof item.settled !== 'boolean'
      || !(item.actualToken === null || uint(item.actualToken, RESERVED_TOKEN))
      || (!item.settled && item.actualToken !== null)) return false;
    const admission = item as unknown as LwBudgetAdmission;
    ordered.push(admission);
    const total = totals[String(admission.day)] ??= { calls: 0, tokens: 0, npcs: {} };
    total.calls++;
    total.tokens += charge(admission);
    total.npcs[admission.npcId] = npcCount(total.npcs, admission.npcId) + 1;
  }
  for (const key of dayKeys) {
    const day = days[key] as unknown as LwBudgetDay;
    const total = totals[key] ?? { calls: 0, tokens: 0, npcs: {} };
    if (total.calls !== day.calls || total.tokens !== day.tokens
      || Object.keys(total.npcs).length !== Object.keys(day.npcs).length
      || Object.entries(day.npcs).some(([npc, count]) => total.npcs[npc] !== count)) return false;
  }
  ordered.sort((a, b) => a.atMs - b.atMs);
  const lastByNpc = new Map<string, number>();
  let start = 0;
  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    const last = lastByNpc.get(item.npcId);
    if (last !== undefined && item.atMs - last < HOUR_MS) return false;
    lastByNpc.set(item.npcId, item.atMs);
    while (item.atMs - ordered[start].atMs >= HOUR_MS) start++;
    if (i - start + 1 > 4) return false;
  }
  return true;
}

function cloneState(state: LwBudgetState): LwBudgetState {
  return {
    version: 1, latestDay: state.latestDay, lastNowMs: state.lastNowMs,
    days: Object.fromEntries(Object.entries(state.days).map(([key, day]) => [key,
      { calls: day.calls, tokens: day.tokens, npcs: { ...day.npcs } }])),
    admissions: Object.fromEntries(Object.entries(state.admissions).map(([key, item]) => [key, { ...item }])),
  };
}

/** Input token counts must come from a trusted tokenizer, never character counts.
 * The Provider owner must independently enforce outputLimit=500 and retries=0. */
export function reserveLwBudget(state: LwBudgetState | undefined, input: LwBudgetInput): LwResult<LwBudgetUpdate> {
  try {
    if (!exact(input, INPUT_KEYS) || !id(input.reservationId) || !id(input.npcId)
      || !validClock(input.nowMs) || !uint(input.day) || lifeDayOf(input.nowMs) !== input.day) {
      return fail('budget_unavailable');
    }
    if (input.inputTokens === null) return fail('token_measurement_unavailable');
    if (!uint(input.inputTokens)) return fail('token_measurement_unavailable');
    if (input.inputTokens > 2000) return fail('input_token_limit');
    if (input.outputLimit !== 500) return fail('output_token_limit');
    if (state !== undefined && !validState(state)) return fail('budget_unavailable');
    if (state !== undefined && (input.nowMs < state.lastNowMs || input.day < state.latestDay)) return fail('clock_rollback');
    if (state !== undefined && Object.hasOwn(state.admissions, input.reservationId)) return fail('duplicate_event');
    const next = state === undefined
      ? { version: 1 as const, latestDay: input.day, lastNowMs: input.nowMs,
          days: {} as Record<string, LwBudgetDay>, admissions: {} as Record<string, LwBudgetAdmission> }
      : cloneState(state);
    // Keep the preceding calendar day even after midnight: last-hour and cooldown
    // evidence survives day rollover. Root deduplication has separate durable watermarks.
    for (const key of Object.keys(next.days)) if (Number(key) < input.day - 1) delete next.days[key];
    for (const [key, admission] of Object.entries(next.admissions)) {
      if (admission.day < input.day - 1) delete next.admissions[key];
    }
    const day = next.days[String(input.day)] ??= { calls: 0, tokens: 0, npcs: {} };
    if (npcCount(day.npcs, input.npcId) >= MAX_NPC_CALLS) return fail('npc_daily_limit');
    if (day.calls >= MAX_DAY_CALLS) return fail('global_daily_limit');
    if (day.tokens + RESERVED_TOKEN > MAX_DAY_TOKENS) return fail('daily_token_limit');
    const recent = Object.values(next.admissions);
    if (recent.filter(item => input.nowMs - item.atMs < HOUR_MS).length >= 4) return fail('hourly_limit');
    if (recent.some(item => item.npcId === input.npcId && input.nowMs - item.atMs < HOUR_MS)) return fail('cooldown');
    day.calls++;
    day.tokens += RESERVED_TOKEN;
    day.npcs[input.npcId] = npcCount(day.npcs, input.npcId) + 1;
    next.admissions[input.reservationId] = {
      id: input.reservationId, npcId: input.npcId, atMs: input.nowMs, day: input.day,
      reservedToken: RESERVED_TOKEN, settled: false, actualToken: null,
    };
    next.latestDay = input.day;
    next.lastNowMs = input.nowMs;
    return { ok: true, value: { state: next, reservation: { id: input.reservationId, reservedToken: RESERVED_TOKEN } } };
  } catch {
    return fail('budget_unavailable');
  }
}

/** Exactly one settlement. Unknown Usage completes conservatively; subsequent
 * duplicate or conflicting reports never refund it. Late settlements only alter
 * their retained original day, never the new day's capacity. */
export function settleLwBudget(state: LwBudgetState, reservationId: string,
  inputTokens: number | null, outputTokens: number | null): LwResult<LwBudgetState> {
  try {
    if (!validState(state) || !id(reservationId) || !Object.hasOwn(state.admissions, reservationId)) {
      return fail('budget_unavailable');
    }
    const admission = state.admissions[reservationId];
    if (admission.settled) return { ok: true, value: cloneState(state) };
    if (!(inputTokens === null || uint(inputTokens, 2000))) return fail('input_token_limit');
    if (!(outputTokens === null || uint(outputTokens, 500))) return fail('output_token_limit');
    const next = cloneState(state);
    const settled = next.admissions[reservationId];
    settled.settled = true;
    settled.actualToken = inputTokens === null || outputTokens === null ? null : inputTokens + outputTokens;
    next.days[String(settled.day)].tokens -= RESERVED_TOKEN - charge(settled);
    return { ok: true, value: next };
  } catch {
    return fail('budget_unavailable');
  }
}
