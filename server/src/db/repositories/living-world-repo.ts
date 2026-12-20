/** Candidate for server/src/db/repositories/living-world-repo.ts.
 * Root alone installs this Repository. No schema changes or parallel budget ledger.
 * claim/recover own transactions; mark participates in the caller's world transaction.
 */
import { createHash, randomUUID } from 'node:crypto';
import { getDb } from '../driver.ts';
import { ruleEventRow,publicFactRow } from './event-repo.ts';
import { LW_PROFILE_VERSION } from '../../domain/living-world/contracts.ts';
import type { LwError, LwResult, LwTraceRecord, LwTraceStage, PlanningRequest } from '../../domain/living-world/contracts.ts';
import { LW_PROFILES } from '../../domain/living-world/profiles.ts';
import {SECTS} from '../../domain/data/sects.ts';
import {staticNpcDef} from '../../domain/npc-registry.ts';
import { sanitizeTrace } from '../../domain/living-world/trace-contract.ts';

const IDENTITY_KEY = 'lw:identity:v1';
const PREFIX = 'lw:attempt:v1:';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const VERSION = /^lw-profile-v[1-9][0-9]{0,8}$/;
const STAGES: readonly LwTraceStage[] = ['filtered', 'rule_planned', 'reserved', 'dispatched',
  'model_returned', 'proposal_rejected', 'prepared', 'committed', 'rolled_back', 'abandoned'];
const TERMINAL: readonly LwTraceStage[] = ['committed', 'abandoned', 'rolled_back', 'proposal_rejected'];
const REQUEST_KEYS = ['rootId', 'worldIdentity', 'requestId', 'npcId', 'triggerEventId',
  'profileVersion', 'basedOnWorldTick', 'relevantStateHash', 'actorAt', 'knownFacts',
  'allowedMoves', 'scope', 'validUntilTick'];

export class LivingWorldAttemptPersistenceError extends Error {
  readonly reason: LwError;
  constructor(reason: LwError = 'persistence_failed') {
    super(`living-world attempt: ${reason}`);
    this.name = 'LivingWorldAttemptPersistenceError'; this.reason = reason;
  }
}
export interface LivingWorldPendingAttempt {
  requestId: string; rootEventId: number; npcId: string; stateHash: string;
  profileVersion: string; stage: LwTraceStage;
}
/** Historical versions remain safe/readable; the permanent water is version independent. */
export type LivingWorldAttemptTrace = Omit<LwTraceRecord, 'profileVersion'> & { profileVersion: string };
export interface LivingWorldAttemptSnapshot {
  version: 1; npcId: string; highWaterEventId: number;
  pending?: LivingWorldPendingAttempt; trace: LivingWorldAttemptTrace[];
}
function bad(reason: LwError = 'persistence_failed'): never { throw new LivingWorldAttemptPersistenceError(reason); }
function uint(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function object(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === Object.prototype || proto === null) && Reflect.ownKeys(value).every(k =>
    typeof k === 'string' && Object.getOwnPropertyDescriptor(value, k)?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, k)!, 'value'));
}
function shape(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  return object(value) && required.every(k => Object.hasOwn(value, k))
    && Object.keys(value).every(k => required.includes(k) || optional.includes(k));
}
function dense(value: unknown, max: number): value is unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > max
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !Object.hasOwn(d, 'value') || d.enumerable !== true) return false;
  }
  return true;
}
function safeId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value)
    && !['__proto__', 'constructor', 'prototype'].includes(value);
}
function registered(npcId: unknown): npcId is string {
 return LW_PROFILES.some(p=>p.npcId===npcId)||typeof npcId==='string'&&staticNpcDef(npcId)?.tier===2&&Object.values(SECTS).some(c=>c.mentors?.members.some(b=>b.npcId===npcId));
}
function valueAt(key: string): string | undefined {
  const row = getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get(key) as { value?: unknown } | undefined;
  if (row === undefined) return undefined;
  if (typeof row.value !== 'string' || row.value.length > 32768) bad();
  return row.value;
}
function write(key: string, value: unknown): void {
  getDb().prepare('INSERT INTO world_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, JSON.stringify(value));
}
function readIdentity(): string | undefined {
  const identity = valueAt(IDENTITY_KEY);
  if (identity !== undefined && !UUID.test(identity)) bad();
  return identity;
}
function identityInsideTransaction(): string {
  const existing = readIdentity();
  if (existing !== undefined) return existing;
  // Missing identity beside existing attempt data is corruption, never a fresh world.
  if (getDb().prepare('SELECT 1 FROM world_meta WHERE key LIKE ? LIMIT 1').get(`${PREFIX}%`)) bad();
  const identity = randomUUID();
  getDb().prepare('INSERT INTO world_meta (key,value) VALUES (?,?)').run(IDENTITY_KEY, identity);
  return identity;
}
function transaction<T>(body: () => T): T {
  const db = getDb(); let started = false;
  try { db.exec('BEGIN IMMEDIATE'); started = true; const result = body(); db.exec('COMMIT'); started = false; return result; }
  catch (error) { if (started) { try { db.exec('ROLLBACK'); } catch { /* never roll back a caller-owned transaction */ } } throw error; }
}
export function livingWorldIdentity(): string {
  const identity = readIdentity();
  return identity === undefined ? transaction(identityInsideTransaction) : identity;
}
function canonicalId(id: unknown, npcId: string, eventId: number, profileVersion: string, worldIdentity?: string): boolean {
  if (typeof id !== 'string' || id.length > 512) return false;
  try {
    const tuple: unknown = JSON.parse(id);
    return dense(tuple, 4) && tuple.length === 4 && typeof tuple[0] === 'string' && UUID.test(tuple[0])
      && (worldIdentity === undefined || tuple[0] === worldIdentity) && tuple[1] === npcId
      && tuple[2] === eventId && tuple[3] === profileVersion && JSON.stringify(tuple) === id;
  } catch { return false; }
}
function traceChecked(input: unknown, npcId: string, highWater: number): LivingWorldAttemptTrace {
  if (!object(input) || typeof input.profileVersion !== 'string' || !VERSION.test(input.profileVersion)
    || input.npcId !== npcId || !uint(input.rootEventId) || input.rootEventId > highWater) bad();
  // Pure sanitizer owns closed stages/reasons/fields. Normalize only the historical version for validation.
  const checked = sanitizeTrace({ ...input, profileVersion: LW_PROFILE_VERSION });
  if (!checked.ok) bad();
  return { ...checked.value, profileVersion: input.profileVersion };
}
function read(npcId: string): LivingWorldAttemptSnapshot {
  if (!registered(npcId)) bad('unregistered_npc');
  const raw = valueAt(PREFIX + npcId);
  if (raw === undefined) return { version: 1, npcId, highWaterEventId: 0, trace: [] };
  let input: unknown;
  try { input = JSON.parse(raw); } catch { bad(); }
  if (!shape(input, ['version', 'npcId', 'highWaterEventId', 'trace'], ['pending'])
    || input.version !== 1 || input.npcId !== npcId || !uint(input.highWaterEventId)
    || !dense(input.trace, 8)) bad();
  const identity = readIdentity(); if (identity === undefined) bad();
  const state: LivingWorldAttemptSnapshot = { version: 1, npcId, highWaterEventId: input.highWaterEventId,
    trace: input.trace.map(r => traceChecked(r, npcId, input.highWaterEventId as number)) };
  if (Object.hasOwn(input, 'pending')) {
    const p = input.pending;
    if (!shape(p, ['requestId', 'rootEventId', 'npcId', 'stateHash', 'profileVersion', 'stage'])
      || p.npcId !== npcId || !uint(p.rootEventId) || p.rootEventId <= 0 || p.rootEventId > state.highWaterEventId
      || typeof p.stateHash !== 'string' || !HASH.test(p.stateHash)
      || typeof p.profileVersion !== 'string' || !VERSION.test(p.profileVersion)
      || !STAGES.includes(p.stage as LwTraceStage) || TERMINAL.includes(p.stage as LwTraceStage)
      || !canonicalId(p.requestId, npcId, p.rootEventId, p.profileVersion, identity)) bad();
    state.pending = { requestId: p.requestId as string, rootEventId: p.rootEventId, npcId,
      stateHash: p.stateHash, profileVersion: p.profileVersion, stage: p.stage as LwTraceStage };
  }
  return state;
}
function addTrace(state: LivingWorldAttemptSnapshot, pending: LivingWorldPendingAttempt,
  stage: LwTraceStage, reason?: LwError, eventIds?: readonly number[]): void {
  const record = traceChecked({ rootEventId: pending.rootEventId,
    attemptId: 'lw:' + createHash('sha256').update(pending.requestId).digest('hex'),
    npcId: state.npcId, scope: { kind: 'shared' }, profileVersion: pending.profileVersion,
    stateHash: pending.stateHash, stage, ...(reason === undefined ? {} : { reason }),
    ...(['prepared', 'committed'].includes(stage) ? { proposalId: 'lw:p:' + createHash('sha256').update(pending.requestId).digest('hex') } : {}),
    ...(stage === 'committed' ? { committedActionId: 'lw:' + createHash('sha256').update(pending.requestId).digest('hex') } : {}),
    ...(eventIds === undefined ? {} : { resultingEventIds: [...eventIds] }) }, state.npcId, state.highWaterEventId);
  state.trace = [...state.trace, record].slice(-8);
}
function requestChecked(request: PlanningRequest): void {
  if (!shape(request, REQUEST_KEYS) || !registered(request.npcId)) bad('unregistered_npc');
  if (request.profileVersion !== LW_PROFILE_VERSION) bad('profile_invalid');
  if (!shape(request.scope, ['kind']) || request.scope.kind !== 'shared') bad('scope_denied');
  if (typeof request.worldIdentity !== 'string' || !UUID.test(request.worldIdentity)
    || !uint(request.triggerEventId) || request.triggerEventId <= 0
    || request.rootId !== `${request.worldIdentity}:${request.triggerEventId}`
    || !canonicalId(request.requestId, request.npcId, request.triggerEventId, request.profileVersion, request.worldIdentity)
    || !uint(request.basedOnWorldTick) || !uint(request.validUntilTick)
    || request.validUntilTick !== request.basedOnWorldTick + 6
    || typeof request.relevantStateHash !== 'string' || !HASH.test(request.relevantStateHash)
    || !safeId(request.actorAt) || !dense(request.knownFacts, 8) || !dense(request.allowedMoves, 32)) bad('invalid_output');
  // Runtime owns visibility/truth/source metadata; do not store any fact text.
  const rootFact = request.knownFacts.some(f => object(f) && object(f.ref) && object(f.origin)
    && f.ref.kind === 'event' && f.ref.id === request.triggerEventId && f.sourceEventId === request.triggerEventId
    && f.origin.source === 'world_daily' && !Object.hasOwn(f.origin, 'aboutPlayer'));
  if (!rootFact) bad('knowledge_unavailable');
}
export function claimLivingWorldAttempt(request: PlanningRequest): LwResult<true> {
  try {
    requestChecked(request);
    return transaction(() => {
      const identity = identityInsideTransaction();
      if (identity !== request.worldIdentity) bad('scope_denied');
      const row = ruleEventRow(request.triggerEventId);
      if (!row) bad('event_uncommitted');
      if (row.kind !== 'sys' || !publicFactRow(row) || row.actor !== null || row.speaker !== null) bad('trigger_not_allowed');
      if (!uint(row.tick) || row.tick > request.basedOnWorldTick || request.basedOnWorldTick - row.tick > 3) bad('stale_state');
      const state = read(request.npcId);
      if (request.triggerEventId <= state.highWaterEventId) return { ok: false, reason: 'duplicate_event' };
      state.highWaterEventId = request.triggerEventId;
      const next: LivingWorldPendingAttempt = { requestId: request.requestId, rootEventId: request.triggerEventId,
        npcId: request.npcId, stateHash: request.relevantStateHash, profileVersion: request.profileVersion, stage: 'filtered' };
      if (state.pending) {
        // Consume a newer root even when busy; never turn it into a fresh retry opportunity.
        addTrace(state, next, 'filtered', 'planner_busy'); write(PREFIX + request.npcId, state);
        return { ok: false, reason: 'planner_busy' };
      }
      state.pending = next; addTrace(state, next, 'filtered'); write(PREFIX + request.npcId, state);
      return { ok: true, value: true };
    });
  } catch (error) {
    return { ok: false, reason: error instanceof LivingWorldAttemptPersistenceError ? error.reason : 'persistence_failed' };
  }
}
/** MUST be called in the existing world/event transaction for committed. No BEGIN/COMMIT here.
 * Node 22.12 does not expose DatabaseSync.isTransaction; the Runtime owns this boundary. */
export function markLivingWorldAttempt(request: PlanningRequest, stage: LwTraceStage,
  reason?: LwError, eventIds?: readonly number[]): void {
  requestChecked(request);
  if (!STAGES.includes(stage)) bad('invalid_output');
  const state = read(request.npcId), pending = state.pending;
  if (!pending || pending.requestId !== request.requestId || pending.stateHash !== request.relevantStateHash
    || pending.rootEventId !== request.triggerEventId || pending.profileVersion !== request.profileVersion
    || request.worldIdentity !== readIdentity()) bad('duplicate_event');
  if (eventIds !== undefined && (!dense(eventIds, 1) || eventIds.some(id => !uint(id) || id <= 0)
    || stage !== 'committed')) bad('invalid_output');
  if (stage === 'committed') {
    // LW-1 has one move action, with exactly one formal event. Stay is a rejection/no-action.
    if (reason !== undefined || eventIds === undefined || eventIds.length !== 1
      || pending.stage !== 'prepared') bad('invalid_output');
    const db = getDb();
    if (typeof db.isTransaction === 'boolean' && !db.isTransaction) bad();
    for (const id of eventIds) {
      const row = ruleEventRow(id);
      if (!row || row.id <= pending.rootEventId || row.kind !== 'sys' || row.audience !== 'scene'
        || row.actor !== null || row.speaker !== null || !uint(row.tick)
        || row.tick < request.basedOnWorldTick || row.tick > request.validUntilTick) bad('event_uncommitted');
    }
  }
  addTrace(state, pending, stage, reason, eventIds);
  if (TERMINAL.includes(stage)) delete state.pending;
  else state.pending = { ...pending, stage };
  write(PREFIX + request.npcId, state);
}
/** Startup only: forget in-flight work, keep its water and budget reservation. Never call the model. */
export function recoverLivingWorldAttempts(extraNpcIds:readonly string[]=[]): void {
  transaction(() => {
    for (const npcId of new Set([...LW_PROFILES.map(p=>p.npcId),...extraNpcIds])) {
      const state = read(npcId);
      if (!state.pending) continue;
      addTrace(state, state.pending, 'abandoned', 'abandoned'); delete state.pending;
      write(PREFIX + npcId, state);
    }
  });
}
/** Parsed/projected copies; mutating a snapshot cannot alter the persisted state. */
export function snapshotLivingWorldAttempt(npcId: string): LivingWorldAttemptSnapshot { return read(npcId); }
