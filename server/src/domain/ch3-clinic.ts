/** G5 pure rules. No Action/Runtime entry, SQL, model calls or player mutation. */
import { validatePublicClinic, type PublicClinicConfig, type ClinicWork } from './data/ch3-danxia-visitor.ts';
import { createHash } from 'node:crypto';
export interface Evidence {
  material: string; npcId: string; eventId: number; eventTick: number; learnedAt: number;
  sourceMatched: boolean; sourceVisible: boolean; scope: 'public' | 'owner' | 'secret'; ownerId?: string;
  state: 'known' | 'doubted'; expiresAt: number;
}
export type HerbAnswer = { state: 'unknown' | 'stale' } | { state: 'known'; material: string; eventId: number; age: number };
const tickOK = (n: number) => Number.isSafeInteger(n) && n >= 0;
/** Evidence must be made by a host join of NPC visible Knowledge and actual Repository event. */
export function herbAnswer(c: PublicClinicConfig, npcId: string, viewerId: string, material: string, now: number, evidence: readonly Evidence[]): HerbAnswer {
  if (!tickOK(now) || npcId !== c.staff.herbs.id || !viewerId || !c.materials.includes(material)) return { state: 'unknown' };
  const visible = evidence.filter(e => e.material === material && e.npcId === npcId && e.sourceMatched === true && e.sourceVisible === true
    && Number.isSafeInteger(e.eventId) && e.eventId > 0 && tickOK(e.eventTick) && tickOK(e.learnedAt) && tickOK(e.expiresAt)
    && e.eventTick <= e.learnedAt && e.learnedAt <= now && e.expiresAt > e.eventTick && e.state === 'known'
    && (e.scope === 'public' ? e.ownerId === undefined : e.scope === 'owner' && e.ownerId === viewerId));
  const fresh = visible.filter(e => now < e.expiresAt).sort((a, b) => b.eventTick - a.eventTick || b.eventId - a.eventId)[0];
  return fresh ? { state: 'known', material, eventId: fresh.eventId, age: now - fresh.eventTick }
    : { state: visible.length ? 'stale' : 'unknown' };
}
export interface OpeningNotice {
  eventId: number; worldId: string; clinicId: string; hostSectId: string; issuerId: string;
  locationId: string; tick: number; day: number; hour: number; kind: 'clinic_open';
}
export type WorkState = 'available' | 'accepted' | 'inspected' | 'completed' | 'withdrawn' | 'expired';
export interface WorkOrder { kind: ClinicWork; state: WorkState; ownerId?: string; inspectedAt?: number; revision: number }
export interface WorkReceipt {
  actorId: string; requestId: string; work: ClinicWork; op: 'accept' | 'inspect' | 'report' | 'withdraw';
  state: WorkState; tick: number; revision: number; sourceEventId: number;
}
export interface Bundle {
  version: 1; clinicId: string; hostSectId: string; worldId: string; sourceEventId: number;
  configRef: string;
  createdAt: number; worldDay: number; openedHour: number; expiresAt: number;
  orders: Record<ClinicWork, WorkOrder>; receipts: WorkReceipt[];
}
/** Pin the actual author recipe, including provider/location/work bindings, across cold reads. */
export function clinicCanonical(value: unknown): string {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, canonical(v)])) : value;
  return JSON.stringify(canonical(value));
}
export function clinicConfigRef(c: PublicClinicConfig): string {
  return createHash('sha256').update(clinicCanonical(c)).digest('hex');
}
/** The notice represents real opening preparation, never an invented patient or treatment. */
export function validClinicClock(n: { worldId: string; tick: number; day: number; hour: number }): boolean {
  return tickOK(n.tick) && Number.isSafeInteger(n.day) && n.day >= 1 && Number.isSafeInteger(n.hour) && n.hour >= 3 && n.hour <= 11
    && typeof n.worldId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(n.worldId) && tickOK(n.tick + 12 - n.hour);
}
export function openingBundle(c: PublicClinicConfig, n: OpeningNotice): Bundle {
  validatePublicClinic(c);
  if (!Number.isSafeInteger(n.eventId) || n.eventId <= 0 || !validClinicClock(n)
    || n.kind !== 'clinic_open' || n.clinicId !== c.id || n.hostSectId !== c.hostSectId
    || n.issuerId !== c.staff.medical.id || n.locationId !== c.service.id) throw Error('invalid_clinic_notice');
  return { version: 1, clinicId: c.id, hostSectId: c.hostSectId, worldId: n.worldId, sourceEventId: n.eventId, configRef: clinicConfigRef(c),
    createdAt: n.tick, worldDay: n.day, openedHour: n.hour, expiresAt: n.tick + 12 - n.hour,
    orders: { check_register: { kind: 'check_register', state: 'available', revision: 0 },
      check_sign: { kind: 'check_sign', state: 'available', revision: 0 } }, receipts: [] };
}
export interface WorkRequest {
  requestId: string; clinicId: string; sourceEventId: number; work: ClinicWork;
  op: WorkReceipt['op']; expectedRevision: number;
}
export interface ActorContext { actorId: string; worldId: string; locationId: string; providerId: string; now: number; busy: boolean }
export type RejectReason = 'invalid_request' | 'wrong_context' | 'expired' | 'busy' | 'disabled' | 'wrong_place' | 'wrong_provider'
  | 'request_conflict' | 'stale_revision' | 'claimed' | 'one_pending' | 'not_owner' | 'invalid_state';
export interface Outcome { bundle: Bundle; receipt?: WorkReceipt; replay?: true; rejected?: RejectReason }
const terminal = (s: WorkState) => ['completed', 'withdrawn', 'expired'].includes(s);
const nonce = /^[a-zA-Z0-9_-]{1,64}$/;
export function parseWorkRequest(raw: unknown): WorkRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as WorkRequest;
  if (Object.keys(r).length !== 6 || Object.keys(r).some(k => !['requestId', 'clinicId', 'sourceEventId', 'work', 'op', 'expectedRevision'].includes(k))
    || typeof r.requestId !== 'string' || !nonce.test(r.requestId) || typeof r.clinicId !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(r.clinicId)
    || !Number.isSafeInteger(r.sourceEventId) || r.sourceEventId < 1 || !tickOK(r.expectedRevision)
    || !['check_register', 'check_sign'].includes(r.work) || !['accept', 'inspect', 'report', 'withdraw'].includes(r.op)) return null;
  return { requestId: r.requestId, clinicId: r.clinicId, sourceEventId: r.sourceEventId, work: r.work, op: r.op, expectedRevision: r.expectedRevision };
}
/** Host expiry runs under the same future world transaction; caller commits the returned copy. */
export function expireBundle(b: Bundle, now: number): Bundle {
  if (!tickOK(now) || now < b.createdAt) throw Error('invalid_clinic_clock');
  const next = structuredClone(b);
  if (now >= next.expiresAt) for (const w of Object.values(next.orders)) if (!terminal(w.state)) { w.state = 'expired'; w.revision++; }
  return next;
}
export function applyWork(c: PublicClinicConfig, input: Bundle, raw: unknown, actor: ActorContext): Outcome {
  const refuse = (rejected: RejectReason): Outcome => ({ bundle: input, rejected });
  const r = parseWorkRequest(raw);
  if (!r) return refuse('invalid_request');
  if (!tickOK(actor.now) || actor.now < input.createdAt || actor.now < (input.receipts.at(-1)?.tick ?? input.createdAt)
    || typeof actor.actorId !== 'string' || !nonce.test(actor.actorId) || typeof r.requestId !== 'string' || !nonce.test(r.requestId)
    || Object.keys(r).some(k => !['requestId', 'clinicId', 'sourceEventId', 'work', 'op', 'expectedRevision'].includes(k))
    || !['check_register', 'check_sign'].includes(r.work) || !['accept', 'inspect', 'report', 'withdraw'].includes(r.op)
    || !tickOK(r.expectedRevision)) return refuse('invalid_request');
  if (input.version !== 1 || input.clinicId !== c.id || r.clinicId !== c.id || input.hostSectId !== c.hostSectId
    || input.configRef !== clinicConfigRef(c) || r.sourceEventId !== input.sourceEventId || actor.worldId !== input.worldId) return refuse('wrong_context');
  const prior = input.receipts.find(x => x.actorId === actor.actorId && x.requestId === r.requestId);
  if (prior) {
    // Expected revision is part of the original intent, not the new ledger revision.
    if (prior.work !== r.work || prior.op !== r.op || prior.revision - 1 !== r.expectedRevision) return refuse('request_conflict');
    return { bundle: expireBundle(input, actor.now), receipt: structuredClone(prior), replay: true };
  }
  if (actor.now >= input.expiresAt) return { bundle: expireBundle(input, actor.now), rejected: 'expired' };
  if (actor.busy) return refuse('busy');
  const work = input.orders[r.work];
  const requiredLocation = r.op === 'inspect' ? c[c.work[r.work].inspectAt].id : c.service.id;
  const requiredProvider = r.op === 'inspect' && r.work === 'check_sign' ? c.staff.reception.id : c.staff.medical.id;
  if (actor.locationId !== requiredLocation) return refuse('wrong_place');
  if (actor.providerId !== requiredProvider) return refuse('wrong_provider');
  if (work.revision !== r.expectedRevision) return refuse('stale_revision');
  if (r.op === 'accept') {
    if (work.state !== 'available') return refuse('claimed');
    if (Object.values(input.orders).some(w => w.ownerId === actor.actorId && ['accepted', 'inspected'].includes(w.state))) return refuse('one_pending');
  } else {
    if (work.ownerId !== actor.actorId) return refuse('not_owner');
    if ((r.op === 'inspect' && work.state !== 'accepted') || (r.op === 'report' && work.state !== 'inspected')
      || (r.op === 'withdraw' && !['accepted', 'inspected'].includes(work.state))) return refuse('invalid_state');
  }
  const bundle = structuredClone(input), next = bundle.orders[r.work];
  next.revision++;
  if (r.op === 'accept') { next.state = 'accepted'; next.ownerId = actor.actorId; }
  if (r.op === 'inspect') { next.state = 'inspected'; next.inspectedAt = actor.now; }
  if (r.op === 'report') next.state = 'completed';
  if (r.op === 'withdraw') next.state = 'withdrawn';
  const receipt: WorkReceipt = { actorId: actor.actorId, requestId: r.requestId, work: r.work, op: r.op,
    state: next.state, tick: actor.now, revision: next.revision, sourceEventId: bundle.sourceEventId };
  bundle.receipts.push(receipt);
  return { bundle, receipt };
}
/** Only a person's own receipts leave the shared ledger; no other owner or actor IDs. */
export function ownReceipts(b: Bundle, actorId: string): WorkReceipt[] {
  return structuredClone(b.receipts.filter(r => r.actorId === actorId));
}

/** Public board and a caller's own state; never includes another person's identity. */
export function clinicBoard(b: Bundle, actorId: string, now: number) {
  const current = expireBundle(b, now);
  const hasPending = Object.values(current.orders).some(w => w.ownerId === actorId && ['accepted', 'inspected'].includes(w.state));
  return { clinicId: b.clinicId, sourceEventId: b.sourceEventId, expiresAt: b.expiresAt,
    orders: Object.values(current.orders).map(w => ({ kind: w.kind, state: w.state, revision: w.revision,
      mine: w.ownerId === actorId, canAccept: w.state === 'available' && !hasPending && now < b.expiresAt })),
    receipts: ownReceipts(current, actorId) };
}

/** Cold-read validation for the simulator; validates transitions instead of trusting terminal labels. */
export function parseBundle(c: PublicClinicConfig, raw: unknown): Bundle | null {
  try {
    if (!raw || typeof raw !== 'object') return null;
    const b = raw as Bundle;
    if (Object.keys(b).some(k => !['version', 'clinicId', 'hostSectId', 'worldId', 'sourceEventId', 'configRef', 'createdAt',
      'worldDay', 'openedHour', 'expiresAt', 'orders', 'receipts'].includes(k))) return null;
    if (b.version !== 1 || b.clinicId !== c.id || b.hostSectId !== c.hostSectId || b.configRef !== clinicConfigRef(c) || !Array.isArray(b.receipts)
      || b.receipts.length > 6 || !b.orders || !b.orders.check_register || !b.orders.check_sign) return null;
    let rebuilt = openingBundle(c, { eventId: b.sourceEventId, worldId: b.worldId, clinicId: b.clinicId,
      hostSectId: b.hostSectId, issuerId: c.staff.medical.id, locationId: c.service.id,
      tick: b.createdAt, day: b.worldDay, hour: b.openedHour, kind: 'clinic_open' });
    if (b.expiresAt !== rebuilt.expiresAt || Object.keys(b.orders).length !== 2) return null;
    for (const r of b.receipts) {
      if (!r || Object.keys(r).length !== 8 || !tickOK(r.revision) || r.revision < 1 || r.sourceEventId !== b.sourceEventId) return null;
      const loc = r.op === 'inspect' ? c[c.work[r.work].inspectAt].id : c.service.id;
      const result = applyWork(c, rebuilt, { requestId: r.requestId, clinicId: c.id, sourceEventId: b.sourceEventId,
        work: r.work, op: r.op, expectedRevision: r.revision - 1 },
        { actorId: r.actorId, worldId: b.worldId, locationId: loc, providerId: r.op === 'inspect' && r.work === 'check_sign'
          ? c.staff.reception.id : c.staff.medical.id, now: r.tick, busy: false });
      if (result.rejected || result.replay || !result.receipt || result.receipt.state !== r.state) return null;
      rebuilt = result.bundle;
    }
    if (Object.values(b.orders).some(w => w.state === 'expired')) rebuilt = expireBundle(rebuilt, rebuilt.expiresAt);
    for (const key of ['check_register', 'check_sign'] as const) {
      const actual = b.orders[key], expected = rebuilt.orders[key];
      if (actual.kind !== expected.kind || actual.state !== expected.state || actual.ownerId !== expected.ownerId
        || actual.revision !== expected.revision || actual.inspectedAt !== expected.inspectedAt
        || Object.keys(actual).some(k => !['kind', 'state', 'ownerId', 'revision', 'inspectedAt'].includes(k))) return null;
    }
    return rebuilt;
  } catch { return null; }
}
