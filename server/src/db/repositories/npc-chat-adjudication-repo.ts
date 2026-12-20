/** D-NPC-LIFE-09: separate durable consultation-only AI budget.
 * Reservation runs inside reserveAiBudget's existing BEGIN IMMEDIATE; never starts a nested transaction.
 * No world/player foreign key, player text, model text or gameplay mutation is stored here. */
import { getDb } from '../driver.ts';
import { createHash } from 'node:crypto';
import { AI_SHARED_DAY_LIMIT, CHAT_ADJUDICATION_LIMITS as LIMITS } from '../../game/ai-budget.ts';
import type { AiBudgetReservation, ChatAdjudicationBudgetInput } from '../../game/ai-budget.ts';
import { CHAT_ADJUDICATION_RECOVERY_MODEL_20261107 } from '../../shared/npc-chat-adjudication-config.ts';

interface BudgetDay {
  calls: number;
  tokens: number;
  microYuan: number;
  sealed: boolean;
  players: Record<string, number>;
}
interface BudgetAttempt extends ChatAdjudicationBudgetInput {
  day: number;
  state: 'reserved' | 'settled' | 'unknown';
  inputTokens: number | null;
  outputTokens: number | null;
}
export interface ChatAdjudicationBudgetLedger {
  version: 2;
  latestDay: number;
  days: Record<string, BudgetDay>;
  attempts: Record<string, BudgetAttempt>;
}
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,160}$/;
const PROCESS_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ATTEMPT_ID = /^chat-adjudication:(0|[1-9][0-9]*):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function uint(v: unknown, max = Number.MAX_SAFE_INTEGER): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
}
function safeId(v: unknown): v is string {
  return typeof v === 'string' && SAFE_ID.test(v) && !['__proto__', 'prototype', 'constructor'].includes(v);
}
function record(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(v))) return false;
  return Reflect.ownKeys(v).every(k => typeof k === 'string' &&
    Object.getOwnPropertyDescriptor(v, k)?.enumerable === true &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(v, k)!, 'value'));
}
function exact(v: unknown, keys: readonly string[]): v is Record<string, unknown> {
  return record(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
}
function validAttemptId(id: unknown, day: number): id is string {
  return typeof id === 'string' && id.length <= 160 && ATTEMPT_ID.test(id) && Number(id.split(':')[1]) === day;
}
function ownCount(counts: Record<string, number>, id: string): number {
  return Object.hasOwn(counts, id) ? counts[id] : 0;
}
/** 2026-11-07: the per-day cap counts one player's attempts with ONE NPC (was: per player across all NPCs). */
export function playerNpcKey(playerId: string, npcId: string): string { return playerId + ':' + npcId; }
/** Ledgers written before 2026-11-07 key the day's players map by playerId only. When a day's stored counters are exactly the legacy
 * per-player tally of its retained attempts, rewrite them to the per-(player, NPC) tally; anything else is left for
 * validLedger to reject as corrupt (the tamper check is unchanged). */
function upgradeLegacyPlayerCounts(v: unknown): void {
  if (!record(v) || !record(v.days) || !record(v.attempts)) return;
  for (const [key, d] of Object.entries(v.days)) {
    if (!record(d) || !record(d.players)) continue;
    // Cheap exit for current-format days (every key is player:npc), so the normal read path stays O(days).
    if (Object.keys(d.players).every(k => k.includes(':'))) continue;
    const legacy: Record<string, number> = {}, current: Record<string, number> = {};
    for (const a of Object.values(v.attempts) as Array<Record<string, unknown> | null>) {
      if (!a || typeof a !== 'object' || String(a.day) !== key || typeof a.playerId !== 'string' || typeof a.npcId !== 'string') continue;
      legacy[a.playerId] = ownCount(legacy, a.playerId) + 1;
      const k = playerNpcKey(a.playerId, a.npcId);
      current[k] = ownCount(current, k) + 1;
    }
    const stored = Object.entries(d.players), same = (m: Record<string, number>) =>
      stored.length === Object.keys(m).length && stored.every(([id, n]) => Object.hasOwn(m, id) && m[id] === n);
    if (!same(current) && same(legacy)) d.players = current;
  }
}
function charge(a: BudgetAttempt): { tokens: number; microYuan: number } {
  return a.state === 'settled'
    ? { tokens: a.inputTokens! + a.outputTokens!, microYuan: a.inputTokens! * LIMITS.inputMicroYuanPerToken + a.outputTokens! * LIMITS.outputMicroYuanPerToken }
    : { tokens: LIMITS.reservedTokens, microYuan: LIMITS.reservedMicroYuan };
}
function emptyDay(): BudgetDay { return { calls: 0, tokens: 0, microYuan: 0, sealed: false, players: {} }; }

/** Reconcile every retained attempt, rather than trusting summary counters in damaged JSON. */
function validLedger(v: unknown): v is ChatAdjudicationBudgetLedger {
  if (!exact(v, ['version', 'latestDay', 'days', 'attempts']) || v.version !== 2 || !uint(v.latestDay) ||
    !record(v.days) || !record(v.attempts)) return false;
  const dayKeys = Object.keys(v.days);
  if (dayKeys.length < 1 || dayKeys.length > 2 || !Object.hasOwn(v.days, String(v.latestDay)) ||
    Object.keys(v.attempts).length > LIMITS.dailyAttempts * 2) return false;
  const computed: Record<string, BudgetDay> = {};
  for (const [id, a] of Object.entries(v.attempts)) {
    if (!exact(a, ['id', 'playerId', 'npcId', 'processId', 'day', 'state', 'inputTokens', 'outputTokens']) ||
      !uint(a.day) || !validAttemptId(id, a.day) || a.id !== id || !safeId(a.playerId) || !safeId(a.npcId) ||
      typeof a.processId !== 'string' || !PROCESS_ID.test(a.processId) ||
      !Object.hasOwn(v.days, String(a.day)) || !['reserved', 'settled', 'unknown'].includes(a.state as string)) return false;
    if (a.state === 'settled') {
      if (!uint(a.inputTokens, LIMITS.inputTokens) || !uint(a.outputTokens, LIMITS.outputTokens)) return false;
    } else if (a.inputTokens !== null || a.outputTokens !== null) return false;
    const item = a as unknown as BudgetAttempt, day = computed[String(item.day)] ??= emptyDay(), cost = charge(item);
    day.calls++;
    day.tokens += cost.tokens;
    day.microYuan += cost.microYuan;
    const pk = playerNpcKey(item.playerId, item.npcId);
    day.players[pk] = ownCount(day.players, pk) + 1;
    day.sealed ||= item.state === 'unknown';
  }
  for (const key of dayKeys) {
    const d = v.days[key], expected = computed[key] ?? emptyDay();
    if (!/^(0|[1-9][0-9]*)$/.test(key) || !uint(Number(key)) || Number(key) < v.latestDay - 1 || Number(key) > v.latestDay ||
      !exact(d, ['calls', 'tokens', 'microYuan', 'sealed', 'players']) || !uint(d.calls, LIMITS.dailyAttempts) ||
      !uint(d.tokens, LIMITS.dailyTokens) || !uint(d.microYuan, LIMITS.dailyMicroYuan) || !record(d.players) ||
      d.sealed !== expected.sealed || d.calls !== expected.calls || d.tokens !== expected.tokens || d.microYuan !== expected.microYuan ||
      Object.keys(d.players).length !== Object.keys(expected.players).length ||
      Object.entries(d.players).some(([id, n]) => !safeId(id) || !uint(n, LIMITS.playerDailyAttempts) || n === 0 || expected.players[id] !== n)) return false;
  }
  return true;
}
function readLedger(): ChatAdjudicationBudgetLedger | undefined {
  const rows = getDb().prepare('SELECT id, value FROM npc_chat_adjudication_budget').all() as Array<{ id: string; value: string }>;
  if (!rows.length) return;
  if (rows.length !== 1 || rows[0].id !== 'global') throw Error('npc_chat_adjudication_budget_corrupt');
  let parsed: unknown;
  try { parsed = JSON.parse(rows[0].value); } catch { throw Error('npc_chat_adjudication_budget_corrupt'); }
  upgradeLegacyPlayerCounts(parsed);
  if (!validLedger(parsed)) throw Error('npc_chat_adjudication_budget_corrupt');
  return parsed;
}
function writeLedger(ledger: ChatAdjudicationBudgetLedger): void {
  if (!validLedger(ledger)) throw Error('npc_chat_adjudication_budget_corrupt');
  getDb().prepare('INSERT INTO npc_chat_adjudication_budget(id,value) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
    .run('global', JSON.stringify(ledger));
}

/** Caller owns the existing shared-budget BEGIN IMMEDIATE and rollback/commit. */
export function reserveChatAdjudicationWithinTransaction(r: AiBudgetReservation): { admitted: boolean; commitRecovery: boolean } {
  const denied = { admitted: false, commitRecovery: false };
  const input = r.chatAdjudication;
  if (r.kind !== 'npc_chat_adjudication' || r.owner !== 'shared' || r.scope !== 'shared' ||
    r.limit !== LIMITS.dailyAttempts || r.totalLimit !== AI_SHARED_DAY_LIMIT || !uint(r.day) ||
    !exact(input, ['id', 'playerId', 'npcId', 'processId']) || !validAttemptId(input.id, r.day) ||
    !safeId(input.playerId) || !safeId(input.npcId) || (r.npcId !== undefined && r.npcId !== input.npcId) ||
    typeof input.processId !== 'string' || !PROCESS_ID.test(input.processId) ||
    r.livingWorld !== undefined || r.subtemplate !== undefined || r.instanceId !== undefined ||
    r.templateLimit !== undefined || r.lifetime !== undefined || r.perInstance !== undefined || r.oncePerInstance !== undefined ||
    r.npcLimit !== undefined) return denied;
  const ledger = readLedger() ?? { version: 2, latestDay: r.day, days: {}, attempts: {} };
  if (r.day < ledger.latestDay) return denied;
  let recovered = false;
  for (const a of Object.values(ledger.attempts)) {
    if (a.state !== 'reserved' || a.processId === input.processId) continue;
    // An earlier server boot cannot still settle safely after this boot takes over.
    // Same-boot concurrent requests keep their pending reservations unchanged.
    a.state = 'unknown'; ledger.days[String(a.day)].sealed = true; recovered = true;
  }
  const reject = () => {
    if (recovered) writeLedger(ledger);
    return { admitted: false, commitRecovery: recovered };
  };
  if (Object.hasOwn(ledger.attempts, input.id)) return reject();
  for (const key of Object.keys(ledger.days)) if (Number(key) < r.day - 1) delete ledger.days[key];
  for (const [id, attempt] of Object.entries(ledger.attempts)) if (attempt.day < r.day - 1) delete ledger.attempts[id];
  const day = ledger.days[String(r.day)] ??= emptyDay();
  if (day.sealed || day.calls >= LIMITS.dailyAttempts || ownCount(day.players, playerNpcKey(input.playerId, input.npcId)) >= LIMITS.playerDailyAttempts ||
    day.tokens + LIMITS.reservedTokens > LIMITS.dailyTokens || day.microYuan + LIMITS.reservedMicroYuan > LIMITS.dailyMicroYuan) return reject();
  day.calls++;
  day.tokens += LIMITS.reservedTokens;
  day.microYuan += LIMITS.reservedMicroYuan;
  const pairKey = playerNpcKey(input.playerId, input.npcId);
  day.players[pairKey] = ownCount(day.players, pairKey) + 1;
  ledger.attempts[input.id] = { ...input, day: r.day, state: 'reserved', inputTokens: null, outputTokens: null };
  ledger.latestDay = r.day;
  writeLedger(ledger);
  return { admitted: true, commitRecovery: false };
}

/** Unknown or malformed Usage keeps the worst reservation and closes that real day's new admission.
 * Counts never refund. Exactly matching duplicate settlement is harmless; a conflicting report is unknown. */
export function settleChatAdjudicationAiBudget(id: string, input: number | null, output: number | null): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const ledger = readLedger(), a = ledger && Object.hasOwn(ledger.attempts, id) ? ledger.attempts[id] : undefined;
    if (!ledger || !a) throw Error('npc_chat_adjudication_budget_unavailable');
    if (a.state === 'unknown' || a.state === 'settled' && a.inputTokens === input && a.outputTokens === output) {
      db.exec('COMMIT'); return;
    }
    const day = ledger.days[String(a.day)], prior = charge(a);
    if (a.state === 'reserved' && uint(input, LIMITS.inputTokens) && uint(output, LIMITS.outputTokens)) {
      a.state = 'settled'; a.inputTokens = input; a.outputTokens = output;
    } else {
      a.state = 'unknown'; a.inputTokens = null; a.outputTokens = null; day.sealed = true;
    }
    const next = charge(a);
    day.tokens += next.tokens - prior.tokens;
    day.microYuan += next.microYuan - prior.microYuan;
    writeLedger(ledger);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Detached, validated diagnostic state; opening this view cannot reserve or release quota. */
export function chatAdjudicationBudgetSnapshot(): ChatAdjudicationBudgetLedger | undefined { return readLedger(); }

/** AnSen's explicit 2026-11-07 approval of ONE failed DMX bill (Usage 644).
 * Operator-only, no runtime caller or HTTP route. Never refunds attempts, rewrites Usage,
 * or recovers any other unknown bill. Ordinary settlement remains fail-closed. */
export function reconcileApprovedDmxUsage20261107(): { applied: boolean; day: number; tokens: number; microYuan: number } {
  const db = getDb(), id = 'chat-adjudication:20764:e347477a-6ef3-4099-ad46-0bd5fc10a7eb';
  const player = '81a4a85c-5623-4bcc-a25b-2f2397d402e9', dayId = 20764;
  db.exec('BEGIN IMMEDIATE');
  try {
    const ledger = readLedger(), a = ledger?.attempts[id], day = ledger?.days[String(dayId)];
    const row = db.prepare(`SELECT at, kind, source, player_id, npc_id, provider, model, ok,
      input_tokens, output_tokens, note FROM ai_usage WHERE id = ?`).get(644);
    const reject = (): never => { throw Error('approved_dmx_reconciliation_state_mismatch'); };
    if (!ledger || !a || !day || !row || ledger.latestDay !== dayId || a.day !== dayId ||
      a.playerId !== player || a.npcId !== 'wangzhanggui' || a.processId !== '6caab25e-5ae5-46b0-986a-ac82dbce6b99' ||
      day.calls !== 1 || day.players[playerNpcKey(player, 'wangzhanggui')] !== 1 || Object.keys(day.players).length !== 1 ||
      Object.values(ledger.attempts).some(other => other.id !== id && other.day === dayId) ||
      Object.values(ledger.attempts).some(other => other.state === 'reserved')) return reject();
    if (row.at !== 1793990379477 || row.kind !== 'npc_chat_adjudication' || row.source !== 'remote' ||
      row.player_id !== player || row.npc_id !== 'wangzhanggui' || row.provider !== 'external' ||
      row.model !== CHAT_ADJUDICATION_RECOVERY_MODEL_20261107 || row.ok !== 0 || row.input_tokens !== 214 || row.output_tokens !== 10 ||
      typeof row.note !== 'string') return reject();
    const note: unknown = JSON.parse(row.note);
    if (!record(note) || note.attemptId !== id || note.realDay !== dayId || note.code !== 'chat_adjudication_billing_anomaly' ||
      note.billingVerified !== false || note.dispatched !== true || note.billingSource !== 'dmx_usage' ||
      note.inputTokenEstimate !== 212 || note.inputTokenTolerance !== 8 || note.inputTokenDelta !== 2 ||
      note.reservedTokens !== 1064 || note.reservedMicroYuan !== 2512) return reject();
    const tokens = 224, microYuan = 214 * LIMITS.inputMicroYuanPerToken + 10 * LIMITS.outputMicroYuanPerToken;
    if (microYuan !== 508) return reject();
    if (a.state === 'settled' && a.inputTokens === 214 && a.outputTokens === 10 &&
      !day.sealed && day.tokens === tokens && day.microYuan === microYuan) {
      db.exec('COMMIT'); return { applied: false, day: dayId, tokens, microYuan };
    }
    if (a.state !== 'unknown' || !day.sealed || day.tokens !== 1064 || day.microYuan !== 2512) return reject();
    a.state = 'settled'; a.inputTokens = 214; a.outputTokens = 10;
    day.tokens = tokens; day.microYuan = microYuan; day.sealed = false;
    writeLedger(ledger); // Validates all retained attempts and both days before writing.
    db.exec('COMMIT');
    return { applied: true, day: dayId, tokens, microYuan };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Explicit operator restoration for AnSen's approved model enablement task. No automatic/runtime caller.
 * The operator must pin a previously inspected ledger and a specific failed DMX Usage row.
 * Retains Usage and every attempt count; refuses concurrent work, other unknown bills and drift. */
export function restoreDmxAdjudicationForEnablement(input: { usageId: number; attemptId: string; ledgerSha256: string }) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const reject = (): never => { throw Error('dmx_enablement_recovery_state_mismatch'); };
    if (!exact(input, ['usageId', 'attemptId', 'ledgerSha256']) || !uint(input.usageId) || input.usageId < 1 ||
      typeof input.ledgerSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.ledgerSha256)) return reject();
    const ledger = readLedger(), a = ledger?.attempts[input.attemptId];
    if (!ledger || !a || !validAttemptId(input.attemptId, ledger.latestDay) || a.state !== 'unknown' ||
      createHash('sha256').update(JSON.stringify(ledger)).digest('hex') !== input.ledgerSha256 ||
      Object.values(ledger.attempts).some(other => other.state === 'reserved' ||
        other.id !== a.id && other.day === a.day && other.state === 'unknown')) return reject();
    const row = db.prepare(`SELECT at,kind,source,player_id,npc_id,provider,model,ok,input_tokens,output_tokens,note
      FROM ai_usage WHERE id = ?`).get(input.usageId);
    if (!row || row.kind !== 'npc_chat_adjudication' || row.source !== 'remote' || row.ok !== 0 ||
      row.player_id !== a.playerId || row.npc_id !== a.npcId || row.provider !== 'external' || row.model !== CHAT_ADJUDICATION_RECOVERY_MODEL_20261107 ||
      !uint(row.at) || Math.floor((row.at + 8 * 3600000) / 86400000) !== a.day ||
      !uint(row.input_tokens, LIMITS.inputTokens) || !uint(row.output_tokens, LIMITS.outputTokens) || typeof row.note !== 'string') return reject();
    const note: unknown = JSON.parse(row.note);
    if (!record(note) || note.attemptId !== a.id || note.realDay !== a.day || note.billingSource !== 'dmx_usage' ||
      note.code !== 'chat_adjudication_billing_anomaly' || note.billingVerified !== false || note.dispatched !== true ||
      !record(note.responseAudit) || note.responseAudit.anomaly !== 'usage_mismatch' ||
      note.responseAudit.returnedModel !== row.model || note.responseAudit.reasoningPresent !== false ||
      note.responseAudit.reasoningTokens !== 0 || !uint(note.inputTokenEstimate, 992) || note.inputTokenTolerance !== 8 ||
      Math.abs(row.input_tokens - note.inputTokenEstimate) > 8 || note.inputTokenDelta !== row.input_tokens - note.inputTokenEstimate) return reject();
    const day = ledger.days[String(a.day)], prior = charge(a);
    a.state = 'settled'; a.inputTokens = row.input_tokens; a.outputTokens = row.output_tokens;
    const next = charge(a);
    day.tokens += next.tokens - prior.tokens; day.microYuan += next.microYuan - prior.microYuan; day.sealed = false;
    writeLedger(ledger);
    db.exec('COMMIT');
    return { usageId: input.usageId, attemptId: a.id, day: a.day, inputTokens: a.inputTokens, outputTokens: a.outputTokens,
      calls: day.calls, playerCalls: day.players[playerNpcKey(a.playerId, a.npcId)], dayTokens: day.tokens, dayMicroYuan: day.microYuan, sealed: day.sealed };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
