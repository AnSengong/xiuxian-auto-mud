/**
 * EXP-REALM-03: unconnected rule plans, using the authoritative canonical stage reader.
 * Both context.enabled and the existing canonical expansion switch must be open for a NEW plan.
 * Never toggles global switches, reads IO, mutates a Player, or commits a transaction.
 * REALM-04 must fresh-load these private fields, preserve the original nascent receipt separately,
 * and atomically commit wallet/inventory/stage + this realm's counter and latest receipt.
 */
import { SPIRIT, SPIRIT_REFUSAL_TEXT, type SpiritRefusal } from '../data/deity.ts';
import { explainCanonicalStage, type CanonicalStage } from './stage.ts';
import { realmExpansionOpen } from '../data/realm-expansion.ts';
import { isGoldenGrade, type GoldenGrade } from '../data/ch3-golden.ts';
import { parseNascentReceipt } from './nascent.ts';
import { ruleSeed } from '../realm-records.ts';

export interface SpiritSnapshot {
  readonly ownerId: string;
  /** Separate from the previous nascent and generic breakthrough counters. */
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
  /** Fresh-loaded private, successful nascent-v1 entry receipt; never an action payload. */
  readonly nascentReceipt: unknown;
  readonly receipt?: unknown;
}
export interface SpiritRequest { readonly ownerId: string; readonly seq: number }
export interface SpiritContext { readonly enabled: boolean; readonly worldDay: number }
export interface SpiritReceipt {
  readonly v: 1; readonly policy: typeof SPIRIT.version;
  readonly ownerId: string; readonly seq: number; readonly day: number;
  readonly success: boolean; readonly roll: number; readonly text: string;
}
export interface SpiritPlan {
  readonly ownerId: string; readonly expectedSeq: number; readonly nextSeq: number;
  readonly receipt: Readonly<SpiritReceipt>;
  readonly spendMid: number; readonly consume: typeof SPIRIT.materials;
  readonly stageAfter: CanonicalStage; readonly realmAfter: 9;
  readonly cultAfter: number; readonly cultNeedAfter: number; readonly recoveryUntilDay: number;
  readonly goldenGrade: GoldenGrade;
}
export type SpiritAttempt = { kind: 'refused'; code: SpiritRefusal; text: string }
  | { kind: 'replay'; receipt: Readonly<SpiritReceipt> }
  | { kind: 'plan'; plan: Readonly<SpiritPlan> };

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
const refused = (code: SpiritRefusal): SpiritAttempt => ({ kind: 'refused', code, text: SPIRIT_REFUSAL_TEXT[code] });
function validContext(raw: unknown): raw is SpiritContext {
  return data(raw) && typeof raw.enabled === 'boolean' && count(raw.worldDay) &&
    raw.worldDay <= Number.MAX_SAFE_INTEGER - SPIRIT.recoveryDays;
}

/** Existing ruleSeed + first-sample convention, with a distinct realm/version namespace. */
export function spiritRollOf(ownerId: string, seq: number): number {
  if (!id(ownerId) || !count(seq)) throw new Error('invalid_spirit_seed');
  let x = ruleSeed(`${ownerId}:spirit:${seq}:${SPIRIT.version}`) | 0;
  x = x + 0x6D2B79F5 | 0;
  let t = Math.imul(x ^ x >>> 15, 1 | x);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
function receiptText(success: boolean): string {
  const spent = `${SPIRIT.midStones} 块中品灵石及${SPIRIT.materials.map(m => `${m.itemId} ${m.quantity} 份`).join('、')}`;
  return success ? `本次耗用${spent}，元神凝定，化神一层的气机已成。` :
    `本次耗用${spent}，化神未成，散去 ${Math.round(SPIRIT.failureLossRate * 100)}% 修为。${SPIRIT.recoveryHint}`;
}
/** Strict serialization check, not an authentication mechanism; receipts are server-owned. */
export function parseSpiritReceipt(raw: unknown): Readonly<SpiritReceipt> | undefined {
  if (!data(raw) || !exact(raw, ['v', 'policy', 'ownerId', 'seq', 'day', 'success', 'roll', 'text'])) return;
  if (raw.v !== 1 || raw.policy !== SPIRIT.version || !id(raw.ownerId) || !count(raw.seq) ||
    raw.seq === Number.MAX_SAFE_INTEGER || !count(raw.day) || raw.day > Number.MAX_SAFE_INTEGER - SPIRIT.recoveryDays ||
    typeof raw.success !== 'boolean' || typeof raw.roll !== 'number' || raw.roll !== spiritRollOf(raw.ownerId, raw.seq) ||
    raw.success !== (raw.roll < SPIRIT.successRate) || raw.text !== receiptText(raw.success)) return;
  return Object.freeze({ v: 1, policy: SPIRIT.version, ownerId: raw.ownerId, seq: raw.seq, day: raw.day,
    success: raw.success, roll: raw.roll, text: raw.text as string });
}
function snapshotValid(raw: unknown): raw is SpiritSnapshot {
  if (!data(raw) || !id(raw.ownerId) || !count(raw.attemptSeq)) return false;
  if (!count(raw.realm) || raw.realm > 9 || !count(raw.cult) || !count(raw.cultNeed) || raw.cultNeed === 0 ||
    raw.cult > raw.cultNeed || !count(raw.midStones) || typeof raw.alive !== 'boolean' || typeof raw.busy !== 'boolean' || !data(raw.inventory)) return false;
  if (!Object.entries(raw.inventory).every(([key, n]) => key.length > 0 && key.length <= 80 &&
    !['__proto__', 'prototype', 'constructor'].includes(key) && count(n))) return false;
  return (raw.weakUntilDay === undefined || count(raw.weakUntilDay)) &&
    (raw.recoveryUntilDay === undefined || count(raw.recoveryUntilDay));
}
/** Missing latest receipt after a committed attempt is corruption, never permission to reroll. */
function storedReceipt(s: Pick<SpiritSnapshot, 'receipt' | 'ownerId' | 'attemptSeq'>, day: number): Readonly<SpiritReceipt> | undefined | false {
  if (s.receipt === undefined) return s.attemptSeq === 0 ? undefined : false;
  const r = parseSpiritReceipt(s.receipt);
  return r && r.ownerId === s.ownerId && r.seq === s.attemptSeq - 1 && r.day <= day ? r : false;
}

export function spiritReadiness(s: SpiritSnapshot, context: SpiritContext): readonly SpiritRefusal[] {
  if (!snapshotValid(s)) return Object.freeze(['invalid_snapshot']);
  if (!validContext(context)) return Object.freeze(['invalid_context']);
  const out: SpiritRefusal[] = [];
  const receipt = storedReceipt(s, context.worldDay);
  if (receipt === false) out.push('invalid_receipt');
  else if (receipt?.success) out.push('already_completed');
  if (s.attemptSeq === Number.MAX_SAFE_INTEGER) out.push('sequence_exhausted');
  if (!context.enabled || !realmExpansionOpen()) out.push('expansion_off');
  const stage = explainCanonicalStage(s.stage);
  if (s.realm !== 9 || (stage.ok ? stage.stage.realmId !== SPIRIT.from.realmId || stage.stage.layer !== SPIRIT.from.layer : stage.reason !== 'expansion_off')) out.push('wrong_stage');
  if (!isGoldenGrade(s.goldenGrade)) out.push('invalid_grade');
  if (!s.alive) out.push('not_alive');
  if (s.busy) out.push('busy');
  if ((s.weakUntilDay ?? 0) > context.worldDay) out.push('weak');
  const minimumRecovery = receipt && !receipt.success ? receipt.day + SPIRIT.recoveryDays : 0;
  if (Math.max(s.recoveryUntilDay ?? 0, minimumRecovery) > context.worldDay) out.push('recovering');
  if (s.cultNeed !== SPIRIT.cultRequired || s.cult !== SPIRIT.cultRequired) out.push('cultivation_not_full');
  const parent = parseNascentReceipt(s.nascentReceipt);
  if (!parent || !parent.success || parent.ownerId !== s.ownerId || parent.day > context.worldDay) out.push('nascent_receipt_required');
  else if (receipt && receipt.day < parent.day) out.push('invalid_receipt');
  if (s.midStones < SPIRIT.midStones) out.push('stones_required');
  if (SPIRIT.materials.some(m => (s.inventory[m.itemId] ?? 0) < m.quantity)) out.push('materials_required');
  return Object.freeze(out);
}

/** Replay is available while OFF; a new plan is a proposal, never an atomic commit. */
export function planSpiritBreakthrough(s: SpiritSnapshot, request: SpiritRequest, context: SpiritContext): SpiritAttempt {
  if (!data(s) || !id(s.ownerId) || !count(s.attemptSeq)) return refused('invalid_snapshot');
  if (!data(request) || !exact(request, ['ownerId', 'seq']) || !id(request.ownerId) || !count(request.seq)) return refused('invalid_request');
  if (request.ownerId !== s.ownerId) return refused('wrong_owner');
  if (!validContext(context)) return refused('invalid_context');
  const receipt = storedReceipt(s, context.worldDay);
  if (receipt === false) return refused('invalid_receipt');
  if (receipt && request.seq === receipt.seq) return Object.freeze({ kind: 'replay', receipt });
  if (request.seq < s.attemptSeq) return refused('stale_request');
  if (request.seq > s.attemptSeq) return refused('future_request');
  const missing = spiritReadiness(s, context);
  if (missing.length) return refused(missing[0]!);
  const roll = spiritRollOf(s.ownerId, request.seq), success = roll < SPIRIT.successRate;
  const nextReceipt = Object.freeze({ v: 1 as const, policy: SPIRIT.version, ownerId: s.ownerId,
    seq: request.seq, day: context.worldDay, success, roll, text: receiptText(success) });
  return Object.freeze({ kind: 'plan', plan: Object.freeze({ ownerId: s.ownerId, expectedSeq: request.seq, nextSeq: request.seq + 1,
    receipt: nextReceipt, spendMid: SPIRIT.midStones, consume: SPIRIT.materials,
    stageAfter: success ? SPIRIT.to : SPIRIT.from, realmAfter: 9 as const,
    cultAfter: success ? 0 : SPIRIT.cultRequired - Math.ceil(SPIRIT.cultRequired * SPIRIT.failureLossRate),
    cultNeedAfter: success ? SPIRIT.cultNeedAfter : SPIRIT.cultRequired,
    recoveryUntilDay: success ? 0 : context.worldDay + SPIRIT.recoveryDays,
    goldenGrade: s.goldenGrade as GoldenGrade }) });
}
