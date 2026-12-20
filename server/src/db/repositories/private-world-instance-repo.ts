import { randomUUID } from 'node:crypto';
import { getDb } from '../driver.ts';
import type { InstanceManifest, InstanceState, ControlReceipt } from '../../domain/private-world-instances.ts';

export type PrivateWorldState = InstanceState;
export type PrivateWorldManifest = InstanceManifest;
export type PrivateWorldReceipt = ControlReceipt;
export interface PrivateWorldOperation { fingerprint: string; receipt: PrivateWorldReceipt }
export interface PrivateWorldControlIntent { requestId: string; fingerprint: string; kind: 'start' | 'stop' | 'enter'; instanceId: string; expectedGeneration: number; targetGeneration: number; status?: 'pending' | 'failed'; error?: string | null }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const key = /^[A-Za-z0-9_-]{8,96}$/;
function validate(owner: string, id?: string): void {
  if (typeof owner !== 'string' || !owner || owner.length > 128 || (id !== undefined && !uuid.test(id))) throw Error('bad_request');
}
function validateRequest(owner: string, requestId: string): void { validate(owner); if (!key.test(requestId)) throw Error('bad_request'); }
function manifest(row: any): PrivateWorldManifest {
  return { schemaVersion: 1, instanceId: row.instance_id, ownerId: row.owner_id,
    templateRevision: row.template_revision, createdAt: Number(row.created_at), state: row.state, generation: Number(row.generation) };
}
/** All operations use the original singleton driver; no migration side effect on import. */
export class PrivateWorldInstanceRepository {
  listPendingOwned(ownerId:string):PrivateWorldControlIntent[] {
    validate(ownerId);
    const rows=getDb().prepare("SELECT request_id FROM private_world_control_intents WHERE owner_id=? AND status='pending'").all(ownerId) as {request_id:string}[];
    return rows.map(row=>this.pendingOwned(ownerId,row.request_id)!);
  }
  private write<T>(fn: () => T): T {
    const db = getDb(), savepoint = 'lw7_' + randomUUID().replaceAll('-', '');
    db.exec('SAVEPOINT ' + savepoint);
    try {
      // Acquire SQLite's write reservation before any limits/CAS read. Works inside Runtime's transaction.
      db.prepare('UPDATE private_world_instances SET generation=generation WHERE 0').run();
      const value = fn(); db.exec('RELEASE ' + savepoint); return value;
    } catch (error) { db.exec('ROLLBACK TO ' + savepoint); db.exec('RELEASE ' + savepoint); throw error; }
  }
  findOwned(ownerId: string, instanceId: string): PrivateWorldManifest | null {
    validate(ownerId, instanceId);
    const row = getDb().prepare('SELECT * FROM private_world_instances WHERE owner_id=? AND instance_id=?').get(ownerId, instanceId);
    return row ? manifest(row) : null;
  }
  requireOwned(ownerId: string, instanceId: string): PrivateWorldManifest {
    const row = this.findOwned(ownerId, instanceId); if (!row) throw Error('not_found'); return row;
  }
  listOwned(ownerId: string): PrivateWorldManifest[] {
    validate(ownerId); return getDb().prepare('SELECT * FROM private_world_instances WHERE owner_id=? ORDER BY created_at').all(ownerId).map(manifest);
  }
  counts(ownerId: string): { ownerCount: number; instanceCount: number } {
    validate(ownerId); const rows = getDb().prepare('SELECT COUNT(*) AS total, SUM(owner_id=?) AS owned FROM private_world_instances').get(ownerId) as any;
    return { ownerCount: Number(rows.owned || 0), instanceCount: Number(rows.total) };
  }
  priorOwned(ownerId: string, requestId: string): PrivateWorldOperation | null {
    validateRequest(ownerId, requestId); const row = getDb().prepare('SELECT fingerprint,receipt FROM private_world_operations WHERE owner_id=? AND request_id=?').get(ownerId, requestId) as any;
    return row ? { fingerprint: row.fingerprint, receipt: { ...JSON.parse(row.receipt), replayed: true } } : null;
  }
  reserveOwned(ownerId: string, requestId: string, fingerprint: string, templateRevision: string): PrivateWorldReceipt {
    return this.commitReserveOwned(ownerId,requestId,fingerprint,{schemaVersion:1,instanceId:randomUUID(),ownerId,templateRevision,createdAt:Date.now(),state:'provisioning',generation:1});
  }
  /** Root passes A's trusted server-generated manifest; never use a browser-supplied manifest. */
  commitReserveOwned(ownerId:string,requestId:string,fingerprint:string,reservation:PrivateWorldManifest):PrivateWorldReceipt {
    validateRequest(ownerId, requestId);
    if (!reservation || Object.keys(reservation).length!==7 || Object.keys(reservation).some(k=>!['schemaVersion','instanceId','ownerId','templateRevision','createdAt','state','generation'].includes(k)) ||
      reservation.schemaVersion!==1 || reservation.ownerId!==ownerId || !uuid.test(reservation.instanceId) || reservation.state!=='provisioning' || reservation.generation!==1 ||
      !Number.isSafeInteger(reservation.createdAt) || reservation.createdAt<1 || !/^[a-f0-9]{64}$/.test(fingerprint) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(reservation.templateRevision)) throw Error('bad_request');
    return this.write(() => {
      const prior = this.priorOwned(ownerId, requestId);
      if (prior) { if (prior.fingerprint !== fingerprint) throw Error('request_conflict'); return prior.receipt; }
      if (this.pendingOwned(ownerId,requestId)) throw Error('request_conflict');
      const { ownerCount, instanceCount } = this.counts(ownerId);
      if (ownerCount >= 1) throw Error('owner_limit'); if (instanceCount >= 2) throw Error('instance_limit');
      const id = reservation.instanceId; getDb().prepare('INSERT INTO private_world_instances VALUES(?,?,1,?,?,?,1)').run(id, ownerId, reservation.templateRevision, reservation.createdAt, 'provisioning');
      return this.recordOwned(ownerId, requestId, fingerprint, { instanceId: id, state: 'provisioning', generation: 1, requestId, replayed: false });
    });
  }
  recordOwned(ownerId: string, requestId: string, fingerprint: string, receipt: PrivateWorldReceipt): PrivateWorldReceipt {
    validateRequest(ownerId, requestId);
    if (!receipt || Object.keys(receipt).length !== 5 || Object.keys(receipt).some(k => !['instanceId','state','generation','requestId','replayed'].includes(k)) ||
      !uuid.test(receipt.instanceId) || !['provisioning','ready','stopped','failed'].includes(receipt.state) || !Number.isSafeInteger(receipt.generation) || receipt.generation < 1 ||
      receipt.replayed !== false || !/^[a-f0-9]{64}$/.test(fingerprint) || receipt.requestId !== requestId) throw Error('bad_request');
    return this.write(() => {
      const prior = this.priorOwned(ownerId, requestId);
      if (prior) { if (prior.fingerprint !== fingerprint) throw Error('request_conflict'); return prior.receipt; }
      const row = this.requireOwned(ownerId, receipt.instanceId);
      const pending=this.pendingOwned(ownerId,requestId);if(pending){if(pending.fingerprint!==fingerprint)throw Error('request_conflict');if(pending.status==='failed')throw Error('host_failed');}
      if (row.generation !== receipt.generation || row.state !== receipt.state) throw Error('stale_generation');
      getDb().prepare('INSERT INTO private_world_operations VALUES(?,?,?,?,?)').run(ownerId, requestId, fingerprint, receipt.instanceId, JSON.stringify(receipt)); return receipt;
    });
  }
  transitionOwned(ownerId: string, instanceId: string, expectedGeneration: number, next: PrivateWorldState, advance = false): PrivateWorldManifest {
    return this.write(() => {
      const row = this.requireOwned(ownerId, instanceId);
      if (!Number.isSafeInteger(expectedGeneration) || expectedGeneration < 1 || (advance && expectedGeneration === Number.MAX_SAFE_INTEGER)) throw Error('bad_request');
      if (row.generation !== expectedGeneration) throw Error('stale_generation');
      const allowed: Record<PrivateWorldState, PrivateWorldState[]> = { provisioning: ['ready', 'failed', 'stopped'], ready: ['stopped', 'failed'], stopped: ['provisioning'], failed: ['provisioning', 'stopped'] };
      if (!allowed[row.state].includes(next) || advance !== (next === 'provisioning' || next === 'stopped')) throw Error('instance_not_ready');
      getDb().prepare('UPDATE private_world_instances SET state=?,generation=? WHERE owner_id=? AND instance_id=? AND generation=?').run(next, expectedGeneration + Number(advance), ownerId, instanceId, expectedGeneration);
      return this.requireOwned(ownerId, instanceId);
    });
  }
  /** Atomically CAS a terminal control result plus its durable request receipt; failures leave neither. */
  transitionAndRecordOwned(ownerId: string, instanceId: string, expectedGeneration: number, next: PrivateWorldState, advance: boolean, requestId: string, fingerprint: string): PrivateWorldReceipt {
    return this.write(() => {
      const prior = this.priorOwned(ownerId, requestId); if (prior) { if (prior.fingerprint !== fingerprint) throw Error('request_conflict'); return prior.receipt; }
      const row = this.transitionOwned(ownerId, instanceId, expectedGeneration, next, advance);
      return this.recordOwned(ownerId, requestId, fingerprint, { instanceId, state: row.state, generation: row.generation, requestId, replayed: false });
    });
  }
  pendingOwned(ownerId: string, requestId: string): PrivateWorldControlIntent | null {
    validateRequest(ownerId, requestId); const r = getDb().prepare('SELECT * FROM private_world_control_intents WHERE owner_id=? AND request_id=?').get(ownerId, requestId) as any;
    return r ? { requestId: r.request_id, fingerprint: r.fingerprint, kind: r.kind, instanceId: r.instance_id, expectedGeneration: Number(r.expected_generation), targetGeneration: Number(r.target_generation), status:r.status,error:r.error } : null;
  }
  /** Call only after the pure planner accepts, before starting/stopping a process. No success receipt yet. */
  beginControlOwned(ownerId: string, intent: PrivateWorldControlIntent): PrivateWorldControlIntent | PrivateWorldOperation {
    validateRequest(ownerId, intent.requestId);
    if (!['start','stop','enter'].includes(intent.kind) || !uuid.test(intent.instanceId) || !/^[a-f0-9]{64}$/.test(intent.fingerprint) ||
      !Number.isSafeInteger(intent.expectedGeneration) || intent.expectedGeneration < 1 || !Number.isSafeInteger(intent.targetGeneration) ||
      intent.targetGeneration !== intent.expectedGeneration + Number(intent.kind !== 'enter')) throw Error('bad_request');
    return this.write(() => {
      const prior = this.priorOwned(ownerId, intent.requestId); if (prior) { if (prior.fingerprint !== intent.fingerprint) throw Error('request_conflict'); return prior; }
      const pending = this.pendingOwned(ownerId, intent.requestId); if (pending) { if ((['requestId','fingerprint','kind','instanceId','expectedGeneration','targetGeneration'] as const).some(k => pending[k] !== intent[k])) throw Error('request_conflict'); if(pending.status==='failed')throw Error('host_failed');return pending; }
      const row = this.requireOwned(ownerId, intent.instanceId); if (row.generation !== intent.expectedGeneration) throw Error('stale_generation');
      if (intent.kind === 'start' && !['stopped','failed'].includes(row.state)) throw Error('instance_not_ready');
      if (intent.kind === 'enter' && row.state !== 'ready') throw Error('instance_not_ready');
      if (intent.kind === 'stop' && row.state === 'stopped') throw Error('instance_not_ready');
      getDb().prepare('INSERT INTO private_world_control_intents(owner_id,request_id,fingerprint,kind,instance_id,expected_generation,target_generation) VALUES(?,?,?,?,?,?,?)').run(ownerId,intent.requestId,intent.fingerprint,intent.kind,intent.instanceId,intent.expectedGeneration,intent.targetGeneration); return intent;
    });
  }
  /** Complete/resume the durable saga after host confirmation; a pending failure stays inspectable and never becomes success. */
  completeControlOwned(ownerId: string, requestId: string, fingerprint: string): PrivateWorldReceipt {
    return this.write(() => {
      const prior = this.priorOwned(ownerId,requestId); if (prior) { if (prior.fingerprint !== fingerprint) throw Error('request_conflict'); return prior.receipt; }
      const intent = this.pendingOwned(ownerId,requestId); if (!intent || intent.fingerprint !== fingerprint) throw Error('request_conflict');
      if(intent.status==='failed')throw Error('host_failed');
      const row = this.requireOwned(ownerId,intent.instanceId);
      if (row.generation !== intent.targetGeneration || row.state !== (intent.kind === 'stop' ? 'stopped' : 'ready')) throw Error('instance_not_ready');
      const receipt = this.recordOwned(ownerId,requestId,fingerprint,{instanceId:row.instanceId,state:row.state,generation:row.generation,requestId,replayed:false});
      getDb().prepare('DELETE FROM private_world_control_intents WHERE owner_id=? AND request_id=?').run(ownerId,requestId); return receipt;
    });
  }
  /** Terminal failure preserves durable audit but releases the pending-control slot for a NEW request. */
  failControlOwned(ownerId:string,requestId:string,fingerprint:string): void {
    this.write(()=>{
      const intent=this.pendingOwned(ownerId,requestId);if(!intent||intent.fingerprint!==fingerprint)throw Error('request_conflict');
      const row=this.requireOwned(ownerId,intent.instanceId);
      if(row.state!=='failed'||row.generation!==(intent.kind==='start'?intent.targetGeneration:intent.expectedGeneration))throw Error('instance_not_ready');
      getDb().prepare("UPDATE private_world_control_intents SET status='failed',error='host_failed' WHERE owner_id=? AND request_id=? AND status='pending'").run(ownerId,requestId);
    });
  }
}
