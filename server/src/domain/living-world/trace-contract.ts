/** Safe correlation data only. Trace is not a budget or event source of truth. */
import { LW_PROFILE_VERSION } from './contracts.ts';
import type { LwError, LwResult, LwTraceRecord, LwTraceStage } from './contracts.ts';

const REQUIRED = ['rootEventId', 'attemptId', 'npcId', 'scope', 'profileVersion', 'stateHash', 'stage'];
const OPTIONAL = ['reason', 'proposalId', 'committedActionId', 'resultingEventIds', 'realDay',
  'provider', 'model', 'requestCount', 'inputToken', 'outputToken', 'reservedToken', 'latencyMs', 'queueMs'];
const STAGES: readonly LwTraceStage[] = ['filtered', 'rule_planned', 'reserved', 'dispatched',
  'model_returned', 'proposal_rejected', 'prepared', 'committed', 'rolled_back', 'abandoned'];
const REASONS: readonly LwError[] = [
  'disabled', 'unregistered_npc', 'unknown_npc', 'profile_invalid', 'capability_unreviewed',
  'trigger_not_allowed', 'event_uncommitted', 'duplicate_event', 'unknown_fact', 'fact_invalid',
  'knowledge_unavailable', 'scope_denied', 'stale_state', 'expired', 'actor_busy', 'no_legal_action',
  'invalid_output', 'action_not_allowed', 'target_not_allowed', 'planner_busy', 'gateway_busy',
  'ai_disabled', 'provider_failed', 'provider_timeout', 'budget_unavailable', 'budget_exceeded',
  'npc_daily_limit', 'global_daily_limit', 'hourly_limit', 'cooldown', 'token_measurement_unavailable',
  'input_token_limit', 'output_token_limit', 'daily_token_limit', 'clock_rollback', 'persistence_failed',
  'abandoned', 'model_stay', 'action_rejected',
];
function record(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Reflect.ownKeys(value).every(key => typeof key === 'string'
    && Object.getOwnPropertyDescriptor(value, key)?.enumerable === true
    && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value'));
}
function uint(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function safeId(value: unknown, model = false): value is string {
  return typeof value === 'string' && (model ? /^[A-Za-z0-9_.:/-]{1,160}$/ : /^[A-Za-z0-9_.:-]{1,160}$/).test(value)
    && !['__proto__', 'constructor', 'prototype'].includes(value);
}
function duration(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value)
    && value >= 0 && value <= Number.MAX_SAFE_INTEGER);
}
function eventIds(value: unknown): value is number[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length > 1
    || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable
      || !uint(descriptor.value) || descriptor.value === 0) return false;
  }
  return true;
}

/** Reject unexpected fields rather than silently copying a player's text, prompt,
 * key or model response. Registry/Runtime remain responsible for NPC eligibility. */
export function sanitizeTrace(recordInput: unknown): LwResult<LwTraceRecord> {
  try {
    const r = recordInput;
    if (!record(r) || REQUIRED.some(key => !Object.hasOwn(r, key))
      || Object.keys(r).some(key => !REQUIRED.includes(key) && !OPTIONAL.includes(key))
      || !uint(r.rootEventId) || r.rootEventId === 0 || !safeId(r.attemptId) || !safeId(r.npcId)
      || !record(r.scope) || Reflect.ownKeys(r.scope).length !== 1 || r.scope.kind !== 'shared'
      || r.profileVersion !== LW_PROFILE_VERSION || typeof r.stateHash !== 'string'
      || !/^[a-f0-9]{64}$/.test(r.stateHash) || !STAGES.includes(r.stage as LwTraceStage)) {
      return { ok: false, reason: 'invalid_output' };
    }
    for (const key of OPTIONAL) {
      if (!Object.hasOwn(r, key)) continue;
      const value = r[key];
      if (key === 'reason' && !REASONS.includes(value as LwError)) return { ok: false, reason: 'invalid_output' };
      if (['proposalId', 'committedActionId'].includes(key) && !safeId(value)) return { ok: false, reason: 'invalid_output' };
      if (['provider', 'model'].includes(key) && !safeId(value, true)) return { ok: false, reason: 'invalid_output' };
      if (key === 'realDay' && !uint(value)) return { ok: false, reason: 'invalid_output' };
      if (key === 'requestCount' && !uint(value, 1)) return { ok: false, reason: 'invalid_output' };
      if (key === 'inputToken' && !(value === null || uint(value, 2000))) return { ok: false, reason: 'invalid_output' };
      if (key === 'outputToken' && !(value === null || uint(value, 500))) return { ok: false, reason: 'invalid_output' };
      if (key === 'reservedToken' && value !== 2500) return { ok: false, reason: 'invalid_output' };
      if (['latencyMs', 'queueMs'].includes(key) && !duration(value)) return { ok: false, reason: 'invalid_output' };
      if (key === 'resultingEventIds' && !eventIds(value)) return { ok: false, reason: 'invalid_output' };
    }
    const output = { ...r, scope: { kind: 'shared' } } as unknown as LwTraceRecord;
    if (r.resultingEventIds !== undefined) output.resultingEventIds = [...r.resultingEventIds as number[]];
    return { ok: true, value: output };
  } catch {
    return { ok: false, reason: 'invalid_output' };
  }
}
