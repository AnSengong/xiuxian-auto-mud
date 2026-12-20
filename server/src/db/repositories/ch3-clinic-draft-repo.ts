import {preparedStatement} from '../prepared-statement.ts';
/** G5 Repository module. Database injection and explicit draft install; never opens the live DB. */
import fs from 'node:fs';
import {CausalRepository} from './ch3-causal-repo.ts';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { GameEvent } from '../../domain/types.ts';
import type { PublicClinicConfig } from '../../domain/data/ch3-danxia-visitor.ts';
import { clinicCanonical, clinicConfigRef, openingBundle, parseBundle, applyWork, expireBundle, type Bundle, type WorkReceipt,
  type ActorContext, type Outcome } from '../../domain/ch3-clinic.ts';
import { clinicOpeningPlan, captureClinicSource, parseClinicSource, originalClinicEvent, eventMatchesClinic,
  clinicReceiptEvent, clinicExpiryEvent, type ClinicHostContext, type ClinicSourceRecord } from '../../domain/ch3-clinic-sources.ts';

export interface ClinicAtomicHost {
  enabled: boolean;
  /** Delegate to the original Runtime snapshot/restore in integration. */
  snapshot(): unknown;
  restore(snapshot: unknown): void;
  /** The original Event Repository must write to this same injected database. */
  append(event: Readonly<GameEvent>): number;
  /** Original Observation/World Repository, in the same transaction, never async. */
  onOpening?(source: ClinicSourceRecord, event: Readonly<GameEvent>): void;
  onOutcome?(outcome: Outcome, event: Readonly<GameEvent> | undefined, eventId: number | undefined): void;
}
export function installClinicDraft(db: DatabaseSync): void {
  db.exec(fs.readFileSync(new URL('../ch3-clinic-draft.sql', import.meta.url), 'utf8'));
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const synchronous = (fn: Function) => { if (['AsyncFunction', 'AsyncGeneratorFunction'].includes(fn.constructor.name)) throw Error('async_clinic_host'); };
function syncResult<T>(result: T): T {
  if (result && typeof (result as { then?: unknown }).then === 'function') throw Error('async_clinic_host');
  return result;
}
export class ClinicDraftRepository {
  private serial = 0;
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }
  private atomic<T>(worldId: string, clinicId: string, host: ClinicAtomicHost, run: () => T): T {
    for (const fn of [host.snapshot, host.restore, host.append, host.onOpening, host.onOutcome]) if (fn) synchronous(fn);
    const snapshot = syncResult(host.snapshot()), name = 'clinic_write_' + ++this.serial;
    this.db.exec('SAVEPOINT ' + name);
    try {
      // Acquire the SQLite writer lock before reading a potentially empty day row.
      preparedStatement(this.db,'UPDATE ch3_clinic_batches_draft SET revision=revision WHERE world_id=? AND clinic_id=?').run(worldId, clinicId);
      const result = syncResult(run()); this.db.exec('RELEASE ' + name); return result;
    } catch (e) {
      const errors: unknown[] = [e];
      try { this.db.exec('ROLLBACK TO ' + name); this.db.exec('RELEASE ' + name); } catch (rollback) { errors.push(rollback); }
      try { syncResult(host.restore(snapshot)); } catch (restore) { errors.push(restore); }
      if (errors.length > 1) throw new AggregateError(errors, 'clinic_rollback_failed');
      throw e;
    }
  }
  private decode(row: Record<string, unknown>): unknown {
    if (typeof row.body !== 'string' || row.body.length > 32768 || digest(row.body) !== row.digest) throw Error('corrupt_clinic_row');
    try { return JSON.parse(row.body); } catch { throw Error('corrupt_clinic_json'); }
  }
  private event(id: number,worldId?:string): Record<string, unknown> {
    const row = preparedStatement(this.db,'SELECT * FROM world_events WHERE id=?').get(id) ?? (worldId?new CausalRepository(this.db).nativeOrRetained(worldId,id):undefined);
    if (!row) throw Error('missing_clinic_event'); return row;
  }
  private newEvent(event: Readonly<GameEvent>, tick: number, host: ClinicAtomicHost): Record<string, unknown> {
    const before = Number(preparedStatement(this.db,'SELECT COALESCE(MAX(id),0) AS n FROM world_events').get()!.n);
    const id = syncResult(host.append(structuredClone(event)));
    if (!Number.isSafeInteger(id) || id <= before) throw Error('uncommitted_clinic_event');
    const row = this.event(id);
    if (!eventMatchesClinic(row, event, tick)) throw Error('mismatched_clinic_event');
    return row;
  }
  source(c: PublicClinicConfig, worldId: string, eventId: number): ClinicSourceRecord | undefined {
    const row = preparedStatement(this.db,'SELECT * FROM ch3_clinic_sources_draft WHERE world_id=? AND event_id=?').get(worldId, eventId);
    if (!row) return;
    if (row.clinic_id !== c.id) return;
    const s = parseClinicSource(c, this.decode(row));
    if (!s || s.notice.worldId !== worldId || s.notice.clinicId !== row.clinic_id || s.notice.day !== row.world_day
      || s.notice.eventId !== row.event_id || s.configRef !== row.config_ref
      || clinicCanonical(s.original) !== clinicCanonical(originalClinicEvent(this.event(eventId,worldId)))) throw Error('corrupt_clinic_source');
    return s;
  }
  private read(c: PublicClinicConfig, worldId: string, day: number): { bundle: Bundle; revision: number } | undefined {
    const row = preparedStatement(this.db,'SELECT * FROM ch3_clinic_batches_draft WHERE world_id=? AND clinic_id=? AND world_day=?').get(worldId, c.id, day);
    if (!row) return;
    const b = parseBundle(c, this.decode(row));
    if (!b || b.worldId !== worldId || b.worldDay !== day || b.sourceEventId !== row.source_event_id || !this.source(c, worldId, b.sourceEventId)
      || !Number.isSafeInteger(row.revision) || Number(row.revision) < 0) throw Error('corrupt_clinic_batch');
    const operations = preparedStatement(this.db,'SELECT * FROM ch3_clinic_operations_draft WHERE world_id=? AND clinic_id=? AND world_day=?').all(worldId, c.id, day);
    if (operations.length !== b.receipts.length) throw Error('missing_clinic_operation');
    for (const r of b.receipts) {
      const op = operations.find(o => o.actor_id === r.actorId && o.request_id === r.requestId);
      if (!op || clinicCanonical(this.decode(op)) !== clinicCanonical(r)
        || !eventMatchesClinic(this.event(Number(op.event_id),worldId), clinicReceiptEvent(c, r.actorId, r.sourceEventId, r.work, r.state), r.tick)) throw Error('corrupt_clinic_operation');
    }
    const expired = Object.values(b.orders).some(w => w.state === 'expired');
    if (expired !== (row.expiry_event_id !== null)) throw Error('missing_clinic_expiry_event');
    if (expired) {
      const native = this.event(Number(row.expiry_event_id),worldId);
      if (!Number.isSafeInteger(native.tick) || Number(native.tick) < b.expiresAt
        || !eventMatchesClinic(native, clinicExpiryEvent(c, b.sourceEventId), Number(native.tick))) throw Error('corrupt_clinic_expiry_event');
    }
    return { bundle: b, revision: Number(row.revision) };
  }
  load(c: PublicClinicConfig, worldId: string, day: number): Bundle | undefined { return this.read(c, worldId, day)?.bundle; }
  dayForSource(c: PublicClinicConfig, worldId: string, eventId: number): number | undefined {
    return this.source(c,worldId,eventId)?.notice.day;
  }
  history(c: PublicClinicConfig, worldId: string, actorId: string): {receipt: WorkReceipt; eventId:number}[] {
    const rows=preparedStatement(this.db,'SELECT DISTINCT world_day FROM ch3_clinic_operations_draft WHERE world_id=? AND clinic_id=? AND actor_id=? ORDER BY world_day DESC LIMIT 30').all(worldId,c.id,actorId);
    return rows.flatMap(r=>this.receiptsForOwner(c,worldId,Number(r.world_day),actorId));
  }
  /** Lifetime fact lookup, not the UI's last-30-days window. Validates original bundle and native/retained events. */
  completedForOwner(c:PublicClinicConfig,worldId:string,actorId:string,day:number,tick:number):{receipt:WorkReceipt;eventId:number}|undefined {
    const rows=preparedStatement(this.db,"SELECT DISTINCT world_day FROM ch3_clinic_operations_draft WHERE world_id=? AND clinic_id=? AND actor_id=? AND world_day<=? AND json_extract(body,'$.op')='report' AND json_extract(body,'$.state')='completed' ORDER BY world_day").all(worldId,c.id,actorId,day);
    for(const row of rows){const result=this.receiptsForOwner(c,worldId,Number(row.world_day),actorId)
      .find(r=>r.receipt.op==='report'&&r.receipt.state==='completed'&&r.receipt.tick<=tick);
      if(result)return result;
    }
  }
  /** Clock lifecycle, never a fabricated player intent. */
  expire(c: PublicClinicConfig, worldId: string, now: number, host: ClinicAtomicHost): void {
    const days=preparedStatement(this.db,'SELECT world_day FROM ch3_clinic_batches_draft WHERE world_id=? AND clinic_id=? AND expiry_event_id IS NULL').all(worldId,c.id);
    for(const row of days) {
      // A read-only no-op must not clone the whole world. Actual expiry is still
      // checked again after taking the original savepoint/writer lock below.
      for(const fn of [host.snapshot,host.restore,host.append,host.onOpening,host.onOutcome]) if(fn) synchronous(fn);
      const observed=this.read(c,worldId,Number(row.world_day));
      if(!observed||now<observed.bundle.expiresAt)continue;
      if(clinicCanonical(expireBundle(observed.bundle,now))===clinicCanonical(observed.bundle))continue;
      this.atomic(worldId,c.id,host,()=>{
      const current=this.read(c,worldId,Number(row.world_day));
      if(!current||now<current.bundle.expiresAt)return;
      const next=expireBundle(current.bundle,now),body=clinicCanonical(next);
      if(body===clinicCanonical(current.bundle))return;
      const event=clinicExpiryEvent(c,next.sourceEventId),native=this.newEvent(event,now,host);
      const updated=preparedStatement(this.db,'UPDATE ch3_clinic_batches_draft SET body=?,digest=?,expiry_event_id=?,revision=revision+1 WHERE world_id=? AND clinic_id=? AND world_day=? AND revision=?').run(body,digest(body),Number(native.id),worldId,c.id,row.world_day,current.revision);
      if(updated.changes!==1)throw Error('clinic_revision_conflict');
      host.onOutcome?.({bundle:next},event,Number(native.id));
      });
    }
  }
  open(c: PublicClinicConfig, context: ClinicHostContext, host: ClinicAtomicHost): Bundle | undefined {
    if (host.enabled !== true) return;
    const plan = clinicOpeningPlan(c, context); if (!plan) return;
    return this.atomic(context.worldId, c.id, host, () => {
      const old = this.read(c, context.worldId, context.day); if (old) return old.bundle;
      const native = this.newEvent(plan.event, plan.clock.tick, host), source = captureClinicSource(c, plan, native);
      const body = clinicCanonical(source);
      preparedStatement(this.db,'INSERT INTO ch3_clinic_sources_draft (world_id,clinic_id,world_day,event_id,config_ref,body,digest) VALUES(?,?,?,?,?,?,?)').run(context.worldId, c.id, context.day,
        source.notice.eventId, clinicConfigRef(c), body, digest(body));
      const bundle = openingBundle(c, source.notice), payload = clinicCanonical(bundle);
      preparedStatement(this.db,'INSERT INTO ch3_clinic_batches_draft VALUES(?,?,?,?,?,?,?,?)').run(context.worldId, c.id, context.day, 0,
        bundle.sourceEventId, null, payload, digest(payload));
      if (host.onOpening) syncResult(host.onOpening(structuredClone(source), structuredClone(plan.event)));
      return bundle;
    });
  }
  perform(c: PublicClinicConfig, worldId: string, day: number, request: unknown, actor: ActorContext, host: ClinicAtomicHost): Outcome {
    return this.atomic<Outcome>(worldId, c.id, host, () => {
      const current = this.read(c, worldId, day); if (!current) throw Error('missing_clinic_batch');
      if (host.enabled !== true) return { bundle: current.bundle, rejected: 'disabled' };
      const outcome = applyWork(c, current.bundle, request, actor), body = clinicCanonical(outcome.bundle);
      let event: GameEvent | undefined;
      let eventId: number | undefined;
      let expiryEventId: number | null = null;
      if (!Object.values(current.bundle.orders).some(w => w.state === 'expired') && Object.values(outcome.bundle.orders).some(w => w.state === 'expired')) {
        event = clinicExpiryEvent(c, current.bundle.sourceEventId);
        expiryEventId = Number(this.newEvent(event, actor.now, host).id);
        eventId = expiryEventId;
      }
      if (clinicCanonical(current.bundle) !== body) {
        const updated = preparedStatement(this.db,'UPDATE ch3_clinic_batches_draft SET body=?,digest=?,expiry_event_id=COALESCE(?,expiry_event_id),revision=revision+1 WHERE world_id=? AND clinic_id=? AND world_day=? AND revision=?')
          .run(body, digest(body), expiryEventId, worldId, c.id, day, current.revision);
        if (Number(updated.changes) !== 1) throw Error('clinic_compare_and_swap_failed');
      }
      if (outcome.receipt && !outcome.replay && !outcome.rejected) {
        const r = outcome.receipt;
        event = clinicReceiptEvent(c, r.actorId, r.sourceEventId, r.work, r.state);
        // Inspection fact must name the location where the server performed the check.
        if (r.op === 'inspect') event.loc = actor.locationId;
        const native = this.newEvent(event, r.tick, host), receipt = clinicCanonical(r);
        eventId = Number(native.id);
        preparedStatement(this.db,'INSERT INTO ch3_clinic_operations_draft VALUES(?,?,?,?,?,?,?,?)').run(worldId, c.id, day, r.actorId, r.requestId, Number(native.id), receipt, digest(receipt));
      }
      if (host.onOutcome && (event || clinicCanonical(current.bundle) !== body)) syncResult(host.onOutcome(structuredClone(outcome), event && structuredClone(event), eventId));
      return outcome;
    });
  }
  receiptsForOwner(c: PublicClinicConfig, worldId: string, day: number, actorId: string): { receipt: WorkReceipt; eventId: number }[] {
    const b = this.load(c, worldId, day); if (!b) return [];
    return b.receipts.filter(r => r.actorId === actorId).map(r => {
      const row = preparedStatement(this.db,'SELECT event_id FROM ch3_clinic_operations_draft WHERE world_id=? AND clinic_id=? AND world_day=? AND actor_id=? AND request_id=?').get(worldId, c.id, day, actorId, r.requestId)!;
      return { receipt: structuredClone(r), eventId: Number(row.event_id) };
    });
  }
}
