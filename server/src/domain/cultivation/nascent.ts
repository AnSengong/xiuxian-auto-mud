/**
 * EXP-REALM-02: deterministic, non-mutating breakthrough plans. No Runtime caller yet.
 * REALM-04 must build the snapshot from its own fresh Player inside the original transaction,
 * apply costs through the existing wallet/inventory helpers and save stage + seq + receipt atomically.
 * A plan is not a commit. Competing plans for one sequence cannot both be committed.
 */
import { NASCENT, NASCENT_REFUSAL_TEXT, type NascentRefusal } from '../data/nascent.ts';
import { parseCultivationStage, type CanonicalStage } from './stage.ts';
import { isGoldenGrade } from '../data/ch3-golden.ts';
import { parseRealmRecords, ruleSeed } from '../realm-records.ts';

export interface NascentSnapshot {
  readonly ownerId: string;
  readonly attemptSeq: number;
  readonly realm: number;
  readonly stage: unknown;
  readonly goldenGrade: unknown;
  readonly cult: number;
  readonly cultNeed: number;
  readonly midStones: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly alive: boolean;
  readonly busy: boolean;
  readonly weakUntilDay?: number;
  readonly recoveryUntilDay?: number;
  /** Both fields come from the current player's private RealmRecords, never the client. */
  readonly experienceOwnerId?: string;
  readonly experience?: unknown;
  /** Fresh own flags.board.plateau.done, not an action payload or an event text. */
  readonly commission?: { readonly ownerId: string; readonly boardId: string; readonly completed: number };
  readonly receipt?: unknown;
}
export interface NascentRequest { readonly ownerId: string; readonly seq: number }
export interface NascentContext { readonly enabled: boolean; readonly worldDay: number }
export interface NascentReceipt {
  readonly v: 1; readonly policy: typeof NASCENT.version;
  readonly ownerId: string; readonly seq: number; readonly day: number;
  readonly success: boolean; readonly roll: number; readonly text: string;
}
export interface NascentPlan {
  readonly ownerId: string; readonly expectedSeq: number; readonly nextSeq: number;
  readonly receipt: Readonly<NascentReceipt>;
  readonly spendMid: number;
  readonly consume: typeof NASCENT.materials;
  readonly stageAfter: CanonicalStage;
  readonly realmAfter: 9;
  readonly cultAfter: number; readonly cultNeedAfter: number; readonly recoveryUntilDay: number;
  readonly goldenGrade: 'low' | 'mid' | 'high';
}
export type NascentAttempt = { kind: 'refused'; code: NascentRefusal; text: string }
  | { kind: 'replay'; receipt: Readonly<NascentReceipt> }
  | { kind: 'plan'; plan: Readonly<NascentPlan> };

type Data = Record<string, unknown>;
function data(raw: unknown): raw is Data {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const proto = Object.getPrototypeOf(raw);
  return (proto === Object.prototype || proto === null) &&
    Reflect.ownKeys(raw).every(k => typeof k === 'string') &&
    Object.values(Object.getOwnPropertyDescriptors(raw)).every(d => 'value' in d);
}
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9:_-]{1,120}$/.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s);
const exact = (r: Data, keys: readonly string[]): boolean => Reflect.ownKeys(r).length === keys.length && keys.every(k => Object.hasOwn(r, k));
const refused = (code: NascentRefusal): NascentAttempt => ({ kind: 'refused', code, text: NASCENT_REFUSAL_TEXT[code] });

/** Same ruleSeed + first deterministic sample convention as the existing golden attempt. */
export function nascentRollOf(ownerId: string, seq: number): number {
  if (!id(ownerId) || !count(seq)) throw new Error('invalid_nascent_seed');
  let x = ruleSeed(`${ownerId}:nascent:${seq}:${NASCENT.version}`) | 0;
  x = x + 0x6D2B79F5 | 0;
  let t = Math.imul(x ^ x >>> 15, 1 | x);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}

function receiptText(success: boolean): string {
  const spent = `${NASCENT.midStones} 块中品灵石及${NASCENT.materials.map(m => `${m.itemId} ${m.quantity} 份`).join('、')}`;
  return success ? `本次耗用${spent}，金丹化婴，元婴一层的气机已成。` :
    `本次耗用${spent}，凝婴未成，散去 ${Math.round(NASCENT.failureLossRate * 100)}% 修为。${NASCENT.recoveryHint}`;
}

/** A present corrupt receipt is never treated as a new attempt. */
export function parseNascentReceipt(raw: unknown): Readonly<NascentReceipt> | undefined {
  if (!data(raw) || !exact(raw, ['v', 'policy', 'ownerId', 'seq', 'day', 'success', 'roll', 'text'])) return;
  if (raw.v !== 1 || raw.policy !== NASCENT.version || !id(raw.ownerId) || !count(raw.seq) || !count(raw.day) ||
    raw.day > Number.MAX_SAFE_INTEGER - NASCENT.recoveryDays || typeof raw.success !== 'boolean' ||
    typeof raw.roll !== 'number' || raw.roll !== nascentRollOf(raw.ownerId, raw.seq) || raw.success !== (raw.roll < NASCENT.successRate) ||
    raw.text !== receiptText(raw.success)) return;
  return Object.freeze({ v: 1, policy: NASCENT.version, ownerId: raw.ownerId, seq: raw.seq, day: raw.day,
    success: raw.success, roll: raw.roll as number, text: raw.text as string });
}

function snapshotValid(s: unknown): s is NascentSnapshot {
  if (!data(s) || !id(s.ownerId) || !count(s.attemptSeq)) return false;
  if (!count(s.realm) || s.realm > 9 || !count(s.cult) || !count(s.cultNeed) || s.cultNeed === 0 || s.cult > s.cultNeed ||
    !count(s.midStones) || typeof s.alive !== 'boolean' || typeof s.busy !== 'boolean' || !data(s.inventory)) return false;
  if (!Object.entries(s.inventory).every(([key, n]) => key.length > 0 && key.length <= 80 && !['__proto__', 'prototype', 'constructor'].includes(key) && count(n))) return false;
  return (s.weakUntilDay === undefined || count(s.weakUntilDay)) &&
    (s.recoveryUntilDay === undefined || count(s.recoveryUntilDay));
}

function experienceComplete(s: NascentSnapshot): boolean {
  if (s.experienceOwnerId !== s.ownerId || !data(s.experience)) return false;
  const e = parseRealmRecords({ experiences: [s.experience] })?.experiences[0];
  return !!e && e.gate === NASCENT.experience.gate && e.instanceId === NASCENT.experience.instanceId &&
    e.step === NASCENT.experience.step && e.completed;
}

function commissionComplete(s: NascentSnapshot): boolean {
  const c = s.commission;
  return data(c) && exact(c, ['ownerId', 'boardId', 'completed']) && c.ownerId === s.ownerId &&
    c.boardId === NASCENT.qualifyingBoard && count(c.completed) && c.completed > 0;
}

/** Ordered deficiencies for a future server-rendered preparation panel; never grants eligibility. */
export function nascentReadiness(s: NascentSnapshot, context: NascentContext): readonly NascentRefusal[] {
  if (!snapshotValid(s)) return Object.freeze(['invalid_snapshot']);
  if (!data(context) || typeof context.enabled !== 'boolean' || !count(context.worldDay) ||
    context.worldDay > Number.MAX_SAFE_INTEGER - NASCENT.recoveryDays) return Object.freeze(['invalid_context']);
  const out: NascentRefusal[] = [];
  let recoveryUntilDay = s.recoveryUntilDay ?? 0;
  if (s.receipt !== undefined) {
    const receipt = parseNascentReceipt(s.receipt);
    if (!receipt || receipt.ownerId !== s.ownerId || receipt.seq >= s.attemptSeq || receipt.day > context.worldDay) out.push('invalid_receipt');
    else if (!receipt.success) recoveryUntilDay = Math.max(recoveryUntilDay, receipt.day + NASCENT.recoveryDays);
  }
  if (!context.enabled) out.push('expansion_off');
  const stage = parseCultivationStage(s.stage);
  if (stage?.realmId !== NASCENT.from.realmId || stage.layer !== NASCENT.from.layer || s.realm !== 9) out.push('wrong_stage');
  if (!isGoldenGrade(s.goldenGrade)) out.push('invalid_grade');
  if (!s.alive) out.push('not_alive');
  if (s.busy) out.push('busy');
  if ((s.weakUntilDay ?? 0) > context.worldDay) out.push('weak');
  if (recoveryUntilDay > context.worldDay) out.push('recovering');
  if (s.cultNeed !== NASCENT.cultRequired || s.cult !== NASCENT.cultRequired) out.push('cultivation_not_full');
  if (!experienceComplete(s) && !commissionComplete(s)) out.push('task_required');
  if (s.midStones < NASCENT.midStones) out.push('stones_required');
  if (NASCENT.materials.some(m => (s.inventory[m.itemId] ?? 0) < m.quantity)) out.push('materials_required');
  return Object.freeze(out);
}

/**
 * Fresh snapshot -> frozen plan, or committed receipt -> replay without costs/next-state.
 * The caller must persist nextSeq and receipt together with the original wallet/inventory/stage.
 * Lost receipts cannot turn a stale sequence into another attempt, even after a policy update.
 */
export function planNascentBreakthrough(s: NascentSnapshot, request: NascentRequest, context: NascentContext): NascentAttempt {
  if (!data(s) || !id(s.ownerId) || !count(s.attemptSeq)) return refused('invalid_snapshot');
  if (!data(request) || !exact(request, ['ownerId', 'seq']) || !id(request.ownerId) || !count(request.seq)) return refused('invalid_request');
  if (request.ownerId !== s.ownerId) return refused('wrong_owner');
  if (!data(context) || typeof context.enabled !== 'boolean' || !count(context.worldDay) ||
    context.worldDay > Number.MAX_SAFE_INTEGER - NASCENT.recoveryDays) return refused('invalid_context');
  if (s.receipt !== undefined) {
    const receipt = parseNascentReceipt(s.receipt);
    if (!receipt || receipt.ownerId !== s.ownerId || receipt.seq >= s.attemptSeq || receipt.day > context.worldDay) return refused('invalid_receipt');
    if (request.seq === receipt.seq) return Object.freeze({ kind: 'replay', receipt });
  }
  if (request.seq < s.attemptSeq) return refused('stale_request');
  if (request.seq > s.attemptSeq) return refused('future_request');
  if (s.attemptSeq === Number.MAX_SAFE_INTEGER) return refused('sequence_exhausted');
  const missing = nascentReadiness(s, context);
  if (missing.length) return refused(missing[0]!);
  const roll = nascentRollOf(s.ownerId, request.seq), success = roll < NASCENT.successRate;
  const receipt: Readonly<NascentReceipt> = Object.freeze({ v: 1, policy: NASCENT.version, ownerId: s.ownerId,
    seq: request.seq, day: context.worldDay, success, roll, text: receiptText(success) });
  return Object.freeze({ kind: 'plan', plan: Object.freeze({ ownerId: s.ownerId, expectedSeq: request.seq, nextSeq: request.seq + 1,
    receipt, spendMid: NASCENT.midStones, consume: NASCENT.materials,
    stageAfter: success ? NASCENT.to : NASCENT.from, realmAfter: 9,
    cultAfter: success ? 0 : NASCENT.cultRequired - Math.ceil(NASCENT.cultRequired * NASCENT.failureLossRate),
    cultNeedAfter: success ? NASCENT.cultNeedAfter : NASCENT.cultRequired,
    recoveryUntilDay: success ? 0 : context.worldDay + NASCENT.recoveryDays,
    goldenGrade: s.goldenGrade as 'low' | 'mid' | 'high' }) });
}
