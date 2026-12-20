/** Server-private history. Malformed persisted history is retained and blocks new settlement. */
import { parseNascentReceipt, type NascentReceipt } from './nascent.ts';
import { parseSpiritReceipt, type SpiritReceipt } from './deity.ts';
import type { CultivationStage } from './stage.ts';

export interface ExpandedRecord {
  v: 1;
  ownerId: string;
  nascent?: { attemptSeq: number; receipt: Readonly<NascentReceipt> };
  spirit?: { attemptSeq: number; receipt: Readonly<SpiritReceipt> };
  layer?: { realmId: 'nascent' | 'spirit'; fromLayer: number; text: string };
}
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
  Reflect.ownKeys(v).every(k => typeof k === 'string') && Object.values(Object.getOwnPropertyDescriptors(v)).every(d => 'value' in d);
const keys = (v: Record<string, unknown>, allowed: string[]) => Object.keys(v).every(k => allowed.includes(k));
export function parseExpandedRecord(raw: unknown, ownerId: string): ExpandedRecord | undefined {
  if (!object(raw) || !keys(raw, ['v', 'ownerId', 'nascent', 'spirit', 'layer']) || raw.v !== 1 || raw.ownerId !== ownerId) return;
  const out: ExpandedRecord = { v: 1, ownerId };
  for (const kind of ['nascent', 'spirit'] as const) {
    if (!Object.hasOwn(raw, kind)) continue;
    const slot = raw[kind];
    if (!object(slot) || Object.keys(slot).length !== 2 || !keys(slot, ['attemptSeq', 'receipt'])) return;
    const receipt = kind === 'nascent' ? parseNascentReceipt(slot.receipt) : parseSpiritReceipt(slot.receipt);
    if (!receipt || receipt.ownerId !== ownerId || !Number.isSafeInteger(slot.attemptSeq) || slot.attemptSeq !== receipt.seq + 1) return;
    if (kind === 'nascent') out.nascent = { attemptSeq: slot.attemptSeq as number, receipt: receipt as NascentReceipt };
    else out.spirit = { attemptSeq: slot.attemptSeq as number, receipt: receipt as SpiritReceipt };
  }
  if (out.spirit && (!out.nascent?.receipt.success || out.spirit.receipt.day < out.nascent.receipt.day)) return;
  if (Object.hasOwn(raw, 'layer')) {
    const l = raw.layer;
    if (!object(l) || Object.keys(l).length !== 3 || !keys(l, ['realmId', 'fromLayer', 'text']) ||
      (l.realmId !== 'nascent' && l.realmId !== 'spirit') || !Number.isInteger(l.fromLayer) ||
      Number(l.fromLayer) < 1 || Number(l.fromLayer) > 8 || typeof l.text !== 'string' || !l.text.length || l.text.length > 1000 ||
      !(l.realmId === 'nascent' ? out.nascent : out.spirit)?.receipt.success) return;
    out.layer = { realmId: l.realmId, fromLayer: Number(l.fromLayer), text: l.text };
  }
  return out;
}
/** A successful entry receipt never permits skipping the persisted layer chain. */
export function expandedRecordMatches(r: ExpandedRecord, stage: CultivationStage, day: number): boolean {
  if ([r.nascent?.receipt, r.spirit?.receipt].some(x => x && x.day > day)) return false;
  const realmId = r.spirit?.receipt.success ? 'spirit' : r.nascent?.receipt.success ? 'nascent' : 'golden';
  const layer = realmId === 'golden' ? 9 : r.layer?.realmId === realmId ? r.layer.fromLayer + 1 : 1;
  return stage.realmId === realmId && stage.layer === layer && (!r.spirit || realmId === 'spirit' || layer === 9);
}
