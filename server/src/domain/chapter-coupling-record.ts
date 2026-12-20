/** Finite private receipts. Missing saves are empty; malformed/future saves remain raw.
 * No IO, rewards, AI, world facts or client-provided provenance.
 */
import type { Player, WorldState, GameEvent, Action, PendingEncounter } from './types.ts';
import { COUPLING_WORLD_ID, MATERIAL_RECEIPT } from './data/chapter-coupling.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import {parseReputationClaims,parseGuiyuanClaims,type ReputationClaims} from './sect-reputation-record.ts';
import type {SectShopLimitRecord} from './sect-shop-limit.ts';
import {parseChapterReturns,type ChapterReturns} from './chapter-return-record.ts';

export interface ReceiptEvidence {
  sourceEventId: number; item: typeof MATERIAL_RECEIPT; count: 1;
  actorId: string; sectId: string; committedTick: number;
}
interface ArchiveReceipt { seq: number; sourceEventId: number; count: number }
export interface CaravanAidEvidence {
  sourceEventId:number;sourceKey:string;encounterId:'enc_road_caravan';locationId:string;originTick:number;committedTick:number;choice:0|1;sectId?:string;
}
export interface ChapterCouplingRecord {
  version: 1; ownerId: string; worldId: typeof COUPLING_WORLD_ID; revision: number;
  facts: { receipt_checked?: Record<string, ReceiptEvidence>; caravan_aid?:CaravanAidEvidence };
  claims: { receipt_archive?: Record<string, ArchiveReceipt>; reputation?:ReputationClaims; guiyuan_exchange?:Record<string,SectShopLimitRecord>; chapter_returns?:ChapterReturns };
}
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  && [Object.prototype, null].includes(Object.getPrototypeOf(v))
  && Reflect.ownKeys(v).every(k=>typeof k==='string'&&Object.getOwnPropertyDescriptor(v,k)?.enumerable
    &&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)!,'value'));
const keys = (v: Record<string, unknown>, allowed: readonly string[]) => Object.keys(v).every(k => allowed.includes(k));
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(v)
  && !['__proto__', 'constructor', 'prototype'].includes(v);
const int = (v: unknown, min = 0): v is number => Number.isSafeInteger(v) && Number(v) >= min;
export function receiptEvidenceValid(v: unknown, sectId?: string): v is ReceiptEvidence {
  return obj(v) && keys(v, ['sourceEventId', 'item', 'count', 'actorId', 'sectId', 'committedTick'])
    && int(v.sourceEventId, 1) && v.item === MATERIAL_RECEIPT && v.count === 1
    && id(v.actorId) && id(v.sectId) && (sectId === undefined || v.sectId === sectId) && int(v.committedTick);
}
/** undefined = missing OR invalid. Callers must distinguish with hasOwn; never reset invalid data. */
export function parseChapterCoupling(raw: unknown): ChapterCouplingRecord | undefined {
  if (!obj(raw) || !keys(raw, ['version', 'ownerId', 'worldId', 'revision', 'facts', 'claims'])
    || raw.version !== 1 || !id(raw.ownerId) || raw.worldId !== COUPLING_WORLD_ID || !int(raw.revision)
    || !obj(raw.facts) || !keys(raw.facts, ['receipt_checked','caravan_aid']) || !obj(raw.claims) || !keys(raw.claims, ['receipt_archive','reputation','guiyuan_exchange','chapter_returns'])) return;
  const facts = raw.facts.receipt_checked, claims = raw.claims.receipt_archive,caravan=raw.facts.caravan_aid;
  if(raw.claims.reputation!==undefined&&!parseReputationClaims(raw.claims.reputation,raw.ownerId))return;
  if(raw.claims.guiyuan_exchange!==undefined&&!parseGuiyuanClaims(raw.claims.guiyuan_exchange,raw.ownerId))return;
  if(raw.claims.chapter_returns!==undefined&&!parseChapterReturns(raw.claims.chapter_returns,raw.ownerId))return;
  if(facts===undefined&&caravan===undefined&&raw.claims.reputation===undefined&&raw.claims.guiyuan_exchange===undefined&&raw.claims.chapter_returns===undefined)return;
  if (facts!==undefined&&(!obj(facts) || Object.keys(facts).length < 1 || Object.keys(facts).length > 32
    || Object.entries(facts).some(([sid, e]) => !id(sid) || !receiptEvidenceValid(e, sid)))) return;
  if(caravan!==undefined&&(!obj(caravan)||!keys(caravan,['sourceEventId','sourceKey','encounterId','locationId','originTick','committedTick','choice','sectId'])
    ||!int(caravan.sourceEventId,1)||caravan.encounterId!=='enc_road_caravan'||!id(caravan.locationId)||!int(caravan.originTick)||!int(caravan.committedTick)||caravan.committedTick<caravan.originTick
    ||![0,1].includes(Number(caravan.choice))||typeof caravan.choice!=='number'||caravan.sectId!==undefined&&!id(caravan.sectId)
    ||caravan.sourceKey!==JSON.stringify([COUPLING_WORLD_ID,raw.ownerId,'enc_road_caravan',caravan.locationId,caravan.originTick])))return;
  if (claims !== undefined && (!obj(claims) || Object.keys(claims).length > 32 || Object.entries(claims).some(([sid, c]) =>
    !obj(facts)||!Object.hasOwn(facts, sid) || !obj(c) || !keys(c, ['seq', 'sourceEventId', 'count'])
      || !int(c.seq, 1) || !int(c.sourceEventId, 1) || !int(c.count, 1) || c.sourceEventId <= (facts[sid] as ReceiptEvidence).sourceEventId))) return;
  const expectedRevision = Object.keys(facts??{}).length+(caravan?1:0) + Object.values(claims ?? {}).reduce<number>((n, c) => n + (c as ArchiveReceipt).seq, 0);
  if (raw.revision !== expectedRevision) return;
  return structuredClone(raw) as unknown as ChapterCouplingRecord;
}
export function couplingRecordFor(p: Player): ChapterCouplingRecord | undefined {
  const r = parseChapterCoupling(p.flags.chapterCoupling);
  return r?.ownerId === p.id ? r : undefined;
}
export function couplingWritable(p: Player): boolean {
  return !Object.hasOwn(p.flags, 'chapterCoupling') || !!couplingRecordFor(p);
}
export function receiptEvidenceFor(p: Player, sectId: string): ReceiptEvidence | undefined {
  return couplingRecordFor(p)?.facts.receipt_checked?.[sectId];
}
type Pending = { world: WorldState; ownerId: string; sectId: string; actorId: string; revision: number; count: number; archive: boolean; choice: string; quote: string; tick: number };
const prepared = new WeakMap<Player, Pending>();
const provenance = new WeakMap<GameEvent, { plan: Pending; signature: string }>();
const signature = (e: GameEvent) => JSON.stringify([e.t, e.text, e.actor, e.loc, e.audience, e.memo]);
export function receiptPending(p: Player): boolean { return prepared.has(p); }
/** Called only after all story/item/quote checks, immediately before the original action emits its event. */
export function prepareReceiptSource(w: WorldState, p: Player, plan: Omit<Pending, 'world' | 'ownerId' | 'tick'>): void {
  prepared.set(p, { ...plan, world: w, ownerId: p.id, tick: w.tick });
}
export function rememberReceiptSource(p: Player, event: GameEvent): void {
  const plan = prepared.get(p); if (!plan) return;
  prepared.delete(p); provenance.set(event, { plan, signature: signature(event) });
}
/** Runtime calls after appendEventsWithIds, inside the same original transaction. */
export function materializeCouplingReceipts(w: WorldState, p: Player, action: Action, events: readonly GameEvent[], ids: readonly number[]): boolean {
  if (events.length !== ids.length) throw Error('chapter_coupling_event_ids_mismatch');
  let changed = false;
  events.forEach((event, i) => {
    const source = provenance.get(event); if (!source) return;
    const q = source.plan, eventId = ids[i];
    if (q.world !== w || q.ownerId !== p.id || event.actor !== p.id || event.audience !== 'self' || event.presentation
      || source.signature !== signature(event) || !int(eventId, 1) || action.type !== 'story_choose'
      || action.id !== 'mixed_cargo' || action.name !== q.choice || action.text!==q.quote
      || selectedSectId(p)!==q.sectId || !couplingWritable(p)) throw Error('chapter_coupling_invalid_source');
    const r = couplingRecordFor(p) ?? { version: 1, ownerId: p.id, worldId: COUPLING_WORLD_ID, revision: 0, facts: {}, claims: {} } as ChapterCouplingRecord;
    if (r.revision !== q.revision) throw Error('chapter_coupling_stale_receipt');
    const account = p.flags.chapter2?.story?.accounts[q.sectId];
    if (!account || !account.history.mixed_cargo) throw Error('chapter_coupling_story_missing');
    if (q.archive) {
      if (!r.facts.receipt_checked?.[q.sectId]) throw Error('chapter_coupling_first_receipt_missing');
      const previous = r.claims.receipt_archive?.[q.sectId];
      r.claims.receipt_archive = { ...r.claims.receipt_archive, [q.sectId]: { seq: (previous?.seq ?? 0) + 1, sourceEventId: eventId, count: q.count } };
    } else {
      if (r.facts.receipt_checked?.[q.sectId] || account.receiptEvidence) throw Error('chapter_coupling_receipt_replayed');
      const evidence: ReceiptEvidence = { sourceEventId: eventId, item: MATERIAL_RECEIPT, count: 1, actorId: q.actorId, sectId: q.sectId, committedTick: q.tick };
      r.facts.receipt_checked = { ...r.facts.receipt_checked, [q.sectId]: evidence };
      account.receiptEvidence = structuredClone(evidence);
    }
    r.revision++;
    const checked = parseChapterCoupling(r); if (!checked) throw Error('chapter_coupling_receipt_invalid');
    p.flags.chapterCoupling = checked; changed = true;
    provenance.delete(event);
  });
  return changed;
}
type CaravanSource={world:WorldState;ownerId:string;revision:number;pending:PendingEncounter;choice:0|1;sectId?:string;signature:string};
const caravanSources=new WeakMap<GameEvent,CaravanSource>();
/** Only the explicit, successfully resolved choice calls this; ignore has no write hook. */
export function rememberCaravanAid(w:WorldState,p:Player,pending:PendingEncounter,choice:number,event:GameEvent):void {
 if(pending.id!=='enc_road_caravan'||choice!==0&&choice!==1||!int(pending.tick)||pending.tick>w.tick||pending.loc!==p.loc
  ||!couplingWritable(p)||couplingRecordFor(p)?.facts.caravan_aid)return;
 caravanSources.set(event,{world:w,ownerId:p.id,revision:couplingRecordFor(p)?.revision??0,pending:structuredClone(pending),choice,
  ...(isSectMember(p)?{sectId:selectedSectId(p)}:{}),signature:signature(event)});
}
export function materializeCaravanAid(w:WorldState,p:Player,a:Action,events:readonly GameEvent[],ids:readonly number[]):boolean {
 if(events.length!==ids.length)throw Error('chapter_coupling_event_ids_mismatch');let changed=false;
 events.forEach((event,i)=>{
  const q=caravanSources.get(event);if(!q)return;
  if(q.world!==w||q.ownerId!==p.id||q.signature!==signature(event)||event.actor!==p.id||event.audience!=='self'||event.presentation
   ||a.type!=='encounter'||Number(a.id)!==q.choice||!int(ids[i],1)||!int(w.tick)||!couplingWritable(p))throw Error('caravan_aid_invalid_source');
  const r=couplingRecordFor(p)??{version:1,ownerId:p.id,worldId:COUPLING_WORLD_ID,revision:0,facts:{},claims:{}} as ChapterCouplingRecord;
  if(r.revision!==q.revision||r.facts.caravan_aid)throw Error('caravan_aid_stale_source');
  r.facts.caravan_aid={sourceEventId:ids[i]!,sourceKey:JSON.stringify([COUPLING_WORLD_ID,p.id,q.pending.id,q.pending.loc,q.pending.tick]),
   encounterId:'enc_road_caravan',locationId:q.pending.loc,originTick:q.pending.tick,committedTick:w.tick,choice:q.choice,...(q.sectId?{sectId:q.sectId}:{})};
  r.revision++;const checked=parseChapterCoupling(r);if(!checked)throw Error('caravan_aid_invalid_record');
  p.flags.chapterCoupling=checked;caravanSources.delete(event);changed=true;
 });return changed;
}
