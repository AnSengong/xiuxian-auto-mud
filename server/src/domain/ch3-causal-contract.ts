/** G7-C: isolated proposal contract. Validation never grants an execution permit. */
export const CAUSAL_CONTRACT_VERSION = 'ch3-causal-v1' as const;
/** Serialization safety bounds, not measured world queue/throughput capacities. */
export const MAX_CAUSAL_CANDIDATES = 32;
export const MAX_CAUSAL_SOURCE_REFS = 8;

export type CausalAction =
  | Readonly<{ type: 'relay_message'; recipientId: string; destinationId: string; purposeId: string }>
  | Readonly<{ type: 'ask_help'; helperId: string; taskEventId: number; obligationTemplateId: string }>
  | Readonly<{ type: 'investigate_lead'; leadId: string; locationId: string; evidenceTemplateId: string }>;

/** These references must be projected by the server, never supplied by a choice. */
export interface CausalSourceRef {
  readonly worldInstanceId: string;
  readonly eventId: number;
  readonly projectionVersion: string;
  readonly grantId: string;
}
export type CausalAudience = Readonly<{ kind: 'public' }>
  | Readonly<{ kind: 'private'; subjectIds: readonly string[] }>;
export interface CausalCandidate {
  readonly candidateId: string;
  readonly action: CausalAction;
  readonly sourceRefs: readonly CausalSourceRef[];
  readonly parentEventId: number;
  readonly audience: CausalAudience;
  /** Rules own the entire effect template; callers cannot pass arbitrary deltas. */
  readonly effectTemplateId: string;
}
export interface CausalBinding {
  readonly worldInstanceId: string;
  readonly actorId: string;
  readonly policyVersion: string;
  readonly relevantStateHash: string;
}
export interface CausalChoiceRequest extends CausalBinding {
  readonly version: typeof CAUSAL_CONTRACT_VERSION;
  readonly requestId: string;
  readonly rootEventId: number;
  readonly createdAtTick: number;
  /** Exclusive endpoint: nowTick >= expiresAtTick is expired. */
  readonly expiresAtTick: number;
  readonly candidates: readonly CausalCandidate[];
}
export interface ValidatedCausalChoice extends CausalBinding {
  readonly stage: 'validated';
  readonly executionAuthority: false;
  readonly version: typeof CAUSAL_CONTRACT_VERSION;
  readonly requestId: string;
  readonly rootEventId: number;
  readonly createdAtTick: number;
  readonly expiresAtTick: number;
  readonly selected: CausalCandidate;
}
export type CausalChoiceError = 'invalid_request' | 'invalid_choice' | 'unknown_candidate'
  | 'scope_mismatch' | 'stale_state' | 'clock_rollback' | 'expired';
export type CausalChoiceResult = Readonly<{ ok: true; value: ValidatedCausalChoice }>
  | Readonly<{ ok: false; reason: CausalChoiceError }>;

const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0
  && v.length <= 128 && v.trim() === v && !/[\u0000-\u001f\u007f]/u.test(v);
const tick = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const eventId = (v: unknown): v is number => tick(v) && v > 0;

/** Strict plain-data objects: reject inherited fields, symbols and accessors without reading them. */
function fields(v: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(v))) return null;
  const own = Reflect.ownKeys(v);
  if (own.length !== keys.length || own.some(k => typeof k !== 'string' || !keys.includes(k))) return null;
  const descriptors = Object.getOwnPropertyDescriptors(v);
  if (keys.some(k => !descriptors[k] || !('value' in descriptors[k]!))) return null;
  return Object.fromEntries(keys.map(k => [k, descriptors[k]!.value as unknown]));
}

function validAction(value: unknown): boolean {
  // Try each closed shape without evaluating a user-defined type getter.
  const relay = fields(value, ['type', 'recipientId', 'destinationId', 'purposeId']);
  if (relay?.type === 'relay_message') return id(relay.recipientId) && id(relay.destinationId) && id(relay.purposeId);
  const help = fields(value, ['type', 'helperId', 'taskEventId', 'obligationTemplateId']);
  if (help?.type === 'ask_help') return id(help.helperId) && eventId(help.taskEventId) && id(help.obligationTemplateId);
  const lead = fields(value, ['type', 'leadId', 'locationId', 'evidenceTemplateId']);
  return lead?.type === 'investigate_lead' && id(lead.leadId) && id(lead.locationId) && id(lead.evidenceTemplateId);
}

function validCandidate(c: CausalCandidate, worldId: string): boolean {
  const f = fields(c, ['candidateId', 'action', 'sourceRefs', 'parentEventId', 'audience', 'effectTemplateId']);
  if (!f || !id(f.candidateId) || !validAction(f.action) || !eventId(f.parentEventId) || !id(f.effectTemplateId)
    || !Array.isArray(f.sourceRefs) || f.sourceRefs.length < 1 || f.sourceRefs.length > MAX_CAUSAL_SOURCE_REFS) return false;
  const refs = new Set<number>();
  for (const raw of f.sourceRefs) {
    const s = fields(raw, ['worldInstanceId', 'eventId', 'projectionVersion', 'grantId']);
    if (!s || s.worldInstanceId !== worldId || !eventId(s.eventId) || !id(s.projectionVersion) || !id(s.grantId)
      || refs.has(s.eventId)) return false;
    refs.add(s.eventId);
  }
  if (!refs.has(f.parentEventId)) return false;
  if (c.action.type === 'ask_help' && !refs.has(c.action.taskEventId)) return false;
  const publicAudience = fields(f.audience, ['kind']);
  if (publicAudience?.kind === 'public') return true;
  const privateAudience = fields(f.audience, ['kind', 'subjectIds']);
  if (privateAudience?.kind !== 'private' || !Array.isArray(privateAudience.subjectIds)) return false;
  const subjects: unknown[] = privateAudience.subjectIds;
  return subjects.length > 0 && subjects.length <= MAX_CAUSAL_CANDIDATES
    && subjects.every(id) && new Set(subjects).size === subjects.length
    && (c.action.type !== 'relay_message' || subjects.includes(c.action.recipientId));
}

/** Freeze only a detached clone, never the caller's request or mutable world state. */
function freezeClone<T>(v: T): T {
  const clone = structuredClone(v);
  const freeze = (x: unknown): void => {
    if (!x || typeof x !== 'object' || Object.isFrozen(x)) return;
    for (const child of Object.values(x)) freeze(child);
    Object.freeze(x);
  };
  freeze(clone);
  return clone;
}

/**
 * Choose from a server-owned request. This does NOT check live grants, source truth,
 * actor duties, resources or actual execution. Runtime must revalidate them under its
 * original transaction and issue its own opaque capability. No production caller exists yet.
 * Raw input is a decoded object with exactly {candidateId}; text/JSON parsing is upstream.
 */
export function validateCausalChoice(raw: unknown, request: CausalChoiceRequest,
  current: CausalBinding, nowTick: number): CausalChoiceResult {
  const fail = (reason: CausalChoiceError): CausalChoiceResult => ({ ok: false, reason });
  try {
    if (request.version !== CAUSAL_CONTRACT_VERSION || !id(request.requestId) || !eventId(request.rootEventId)
      || !id(request.worldInstanceId) || !id(request.actorId) || !id(request.policyVersion) || !id(request.relevantStateHash)
      || !tick(request.createdAtTick) || !tick(request.expiresAtTick) || request.expiresAtTick <= request.createdAtTick
      || !tick(nowTick) || !Array.isArray(request.candidates) || request.candidates.length < 1
      || request.candidates.length > MAX_CAUSAL_CANDIDATES
      || !request.candidates.every(c => validCandidate(c, request.worldInstanceId))
      || new Set(request.candidates.map(c => c.candidateId)).size !== request.candidates.length) return fail('invalid_request');
    if (request.worldInstanceId !== current.worldInstanceId || request.actorId !== current.actorId) return fail('scope_mismatch');
    if (request.policyVersion !== current.policyVersion || request.relevantStateHash !== current.relevantStateHash) return fail('stale_state');
    if (nowTick < request.createdAtTick) return fail('clock_rollback');
    if (nowTick >= request.expiresAtTick) return fail('expired');
    const choice = fields(raw, ['candidateId']);
    if (!choice || !id(choice.candidateId)) return fail('invalid_choice');
    const selected = request.candidates.find(c => c.candidateId === choice.candidateId);
    if (!selected) return fail('unknown_candidate');
    return { ok: true, value: freezeClone({ stage: 'validated', executionAuthority: false,
      version: request.version, requestId: request.requestId, rootEventId: request.rootEventId,
      worldInstanceId: request.worldInstanceId, actorId: request.actorId,
      policyVersion: request.policyVersion, relevantStateHash: request.relevantStateHash,
      createdAtTick: request.createdAtTick, expiresAtTick: request.expiresAtTick, selected }) };
  } catch { return fail('invalid_request'); }
}
