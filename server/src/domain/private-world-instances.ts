/** LW-7 pure control planner. No IO, credentials, game settlement or host execution.
 * Context is assembled only after original account authentication and repository reads.
 * A success is a PLAN: issue a receipt only after host confirmation and repository CAS.
 */
export type InstanceState = 'provisioning' | 'ready' | 'stopped' | 'failed';
export type PrivateWorldControlKind = 'create' | 'start' | 'enter' | 'stop';
export interface InstanceManifest {
  schemaVersion: 1; instanceId: string; ownerId: string; templateRevision: string;
  createdAt: number; state: InstanceState; generation: number;
}
export interface ControlInput {
  requestId: string; instanceId?: string; expectedGeneration?: number; templateRevision?: string;
}
export interface ControlReceipt {
  instanceId: string; state: InstanceState; generation: number; requestId: string; replayed: boolean;
}
export type PrivateWorldError = 'disabled' | 'unauthorized' | 'not_found' | 'bad_request'
  | 'request_conflict' | 'owner_limit' | 'instance_limit' | 'stale_generation'
  | 'instance_not_ready' | 'host_failed' | 'path_invalid';
export interface PriorControlOperation {
  ownerId: string; kind: PrivateWorldControlKind; requestId: string;
  /** Canonical plaintext from controlFingerprint; the repository may separately SHA it. */
  fingerprint: string; receipt: ControlReceipt;
}
export interface PrivateWorldControlContext {
  trustedOwnerId: string | null;
  /** Undefined is disabled, including accidentally omitted configuration. */
  enabled?: boolean;
  manifest?: InstanceManifest | null; priorOperation?: PriorControlOperation | null;
  ownerCount: number; instanceCount: number;
  newInstanceId?: string; now: number; allowedTemplateRevisions: readonly string[];
}
export type ControlMutation =
  | { kind: 'reserve'; manifest: InstanceManifest; fingerprint: string }
  | { kind: 'transition'; instanceId: string; expectedGeneration: number;
      previousState: InstanceState; targetState: 'provisioning' | 'stopped'; generation: number;
      /** Stop must close HTTP/timers/database/process BEFORE committing the target. */
      requiresHostConfirmation: true; fingerprint: string };
export type ControlPlan = { ok: true; receipt: ControlReceipt; mutation?: ControlMutation }
  | { ok: false; error: PrivateWorldError };
export type ControlParse = { ok: true; input: ControlInput } | { ok: false; error: 'bad_request' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9_-]{8,96}$/;
const REVISION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const states: readonly string[] = ['provisioning', 'ready', 'stopped', 'failed'];
const integer = (v: unknown, minimum: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= minimum;
const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128;
const fail = (error: PrivateWorldError): ControlPlan => ({ ok: false, error });

/** Reject unknown, inherited, symbolic, accessor and optional-but-irrelevant fields. */
export function parsePrivateWorldControl(kind: unknown, raw: unknown): ControlParse {
  const bad: ControlParse = { ok: false, error: 'bad_request' };
  if (!['create', 'start', 'enter', 'stop'].includes(kind as string) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return bad;
  const proto = Object.getPrototypeOf(raw);
  if (proto !== Object.prototype && proto !== null) return bad;
  const keys = Reflect.ownKeys(raw);
  const allowed = kind === 'create' ? ['requestId', 'templateRevision'] : ['requestId', 'instanceId', 'expectedGeneration'];
  if (keys.length !== allowed.length || keys.some(k => typeof k !== 'string' || !allowed.includes(k))) return bad;
  for (const k of keys) {
    const d = Object.getOwnPropertyDescriptor(raw, k);
    if (!d || !d.enumerable || !('value' in d)) return bad;
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.requestId !== 'string' || !KEY.test(r.requestId)) return bad;
  if (kind === 'create') {
    if (typeof r.templateRevision !== 'string' || !REVISION.test(r.templateRevision)) return bad;
    return { ok: true, input: { requestId: r.requestId, templateRevision: r.templateRevision } };
  }
  if (!uuid(r.instanceId) || !integer(r.expectedGeneration, 1)) return bad;
  return { ok: true, input: { requestId: r.requestId, instanceId: r.instanceId, expectedGeneration: r.expectedGeneration } };
}

/** Stable normalized payload; never hashes player-supplied owner/path/host information. */
export function controlFingerprint(kind: PrivateWorldControlKind, input: ControlInput): string {
  const parsed = parsePrivateWorldControl(kind, input);
  if (!parsed.ok) throw new TypeError('private-world bad_request fingerprint');
  const p = parsed.input;
  return kind === 'create'
    ? JSON.stringify([1, kind, p.templateRevision])
    : JSON.stringify([1, kind, p.instanceId, p.expectedGeneration]);
}

function validManifest(m: InstanceManifest): boolean {
  return m.schemaVersion === 1 && uuid(m.instanceId) && text(m.ownerId)
    && typeof m.templateRevision === 'string' && REVISION.test(m.templateRevision)
    && integer(m.createdAt, 0) && integer(m.generation, 1) && states.includes(m.state);
}
function receipt(m: InstanceManifest, requestId: string): ControlReceipt {
  return { instanceId: m.instanceId, state: m.state, generation: m.generation, requestId, replayed: false };
}

export function planPrivateWorldControl(kind: PrivateWorldControlKind, raw: ControlInput, ctx: PrivateWorldControlContext): ControlPlan {
  const parsed = parsePrivateWorldControl(kind, raw);
  if (!parsed.ok) return fail('bad_request');
  const input = parsed.input;
  if (!text(ctx.trustedOwnerId)) return fail('unauthorized');
  const fingerprint = controlFingerprint(kind, input);
  const m = ctx.manifest;
  // Owner-bound read precedes replay. Cross-owner existence is never exposed.
  if (kind !== 'create' && (!m || !validManifest(m) || m.ownerId !== ctx.trustedOwnerId || m.instanceId !== input.instanceId)) return fail('not_found');
  const prior = ctx.priorOperation;
  if (prior) {
    if (prior.ownerId !== ctx.trustedOwnerId || prior.kind !== kind || prior.requestId !== input.requestId || prior.fingerprint !== fingerprint) return fail('request_conflict');
    const r = prior.receipt;
    if (!uuid(r.instanceId) || !states.includes(r.state) || !integer(r.generation, 1) || r.requestId !== input.requestId
      || (kind !== 'create' && r.instanceId !== input.instanceId)) return fail('request_conflict');
    // Enter replay cannot mint access to an old generation or bypass the off switch.
    if (kind === 'enter') {
      if (ctx.enabled !== true) return fail('disabled');
      if (m!.generation !== input.expectedGeneration || r.generation !== m!.generation) return fail('stale_generation');
      if (m!.state !== 'ready') return fail('instance_not_ready');
    }
    return { ok: true, receipt: { instanceId: r.instanceId, state: r.state, generation: r.generation, requestId: r.requestId, replayed: true } };
  }
  if (kind !== 'stop' && ctx.enabled !== true) return fail('disabled');
  if (kind === 'create') {
    if (!integer(ctx.ownerCount, 0) || !integer(ctx.instanceCount, 0) || !integer(ctx.now, 0)
      || !uuid(ctx.newInstanceId) || !ctx.allowedTemplateRevisions.includes(input.templateRevision!)) return fail('bad_request');
    if (ctx.ownerCount >= 1) return fail('owner_limit');
    if (ctx.instanceCount >= 2) return fail('instance_limit');
    const created: InstanceManifest = { schemaVersion: 1, instanceId: ctx.newInstanceId, ownerId: ctx.trustedOwnerId,
      templateRevision: input.templateRevision!, createdAt: ctx.now, state: 'provisioning', generation: 1 };
    return { ok: true, receipt: receipt(created, input.requestId), mutation: { kind: 'reserve', manifest: created, fingerprint } };
  }
  if (m!.generation !== input.expectedGeneration) return fail('stale_generation');
  if (kind === 'enter') return m!.state === 'ready' ? { ok: true, receipt: receipt(m!, input.requestId) } : fail('instance_not_ready');
  if (kind === 'stop' && m!.state === 'stopped') return { ok: true, receipt: receipt(m!, input.requestId) };
  if (kind === 'start' && m!.state !== 'stopped' && m!.state !== 'failed') return fail('instance_not_ready');
  if (m!.generation === Number.MAX_SAFE_INTEGER) return fail('bad_request');
  const generation = m!.generation + 1;
  const targetState = kind === 'start' ? 'provisioning' : 'stopped';
  return { ok: true, receipt: receipt({ ...m!, generation, state: targetState }, input.requestId),
    mutation: { kind: 'transition', instanceId: m!.instanceId, expectedGeneration: m!.generation,
      previousState: m!.state, targetState, generation, requiresHostConfirmation: true, fingerprint } };
}
