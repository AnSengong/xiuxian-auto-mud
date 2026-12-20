/** Durable publication references and historical receipts. Never charges players. */
import { getDb } from '../driver.ts';
import * as PrivateCreations from './private-creation-repo.ts';
import { validateSceneText } from '../../domain/private-creations.ts';
import { PUBLICATION_LOCATION_IDS } from '../../domain/public-creations.ts';
import type { PublishPlan, WithdrawPlan, PublicationReceipt } from '../../domain/public-creations.ts';

export type OwnedPublication = {
  publicationId: string; creationId: string; creationRevision: number;
  locationId: string; publicationRevision: 1 | 2; state: 'active' | 'withdrawn';
  publishedAt: number; withdrawnAt: number | null; chargedStones: 1;
};
export type PublicCreation = {
  publicationId: string; creationRevision: number; title: string; body: string;
  locationId: string; authorDisplayName: string; publicationRevision: 1;
  publishedAt: number; label: '玩家创作';
};
type Row = {
  id: string; owner_id: string; creation_id: string; creation_revision: number;
  location_id: string; author_name_at_publish: string; state: 'active' | 'withdrawn';
  publication_revision: 1 | 2; created_at: number; withdrawn_at: number | null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const fields = 'id,owner_id,creation_id,creation_revision,location_id,author_name_at_publish,state,publication_revision,created_at,withdrawn_at';
function fail(code: string): never { throw new Error(code); }
function owned(row: Row): OwnedPublication {
  return { publicationId: row.id, creationId: row.creation_id, creationRevision: row.creation_revision,
    locationId: row.location_id, publicationRevision: row.publication_revision, state: row.state,
    publishedAt: row.created_at, withdrawnAt: row.withdrawn_at, chargedStones: 1 };
}
export function loadOwned(ownerId: string, publicationId: string): OwnedPublication | null {
  const row = getDb().prepare(`SELECT ${fields} FROM shared_creation_publications WHERE owner_id=? AND id=?`).get(ownerId, publicationId) as Row | undefined;
  return row ? owned(row) : null;
}
export function listOwned(ownerId: string): OwnedPublication[] {
  return (getDb().prepare(`SELECT ${fields} FROM shared_creation_publications WHERE owner_id=? ORDER BY created_at DESC,id LIMIT 20`).all(ownerId) as Row[]).map(owned);
}
export function countPublished(ownerId: string): number {
  return (getDb().prepare('SELECT COUNT(*) AS n FROM shared_creation_publications WHERE owner_id=?').get(ownerId) as {n: number}).n;
}
export function countActiveAt(locationId: string): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM shared_creation_publications WHERE location_id=? AND state='active'").get(locationId) as {n: number}).n;
}
export function hasActiveOwned(ownerId: string): boolean {
  return !!getDb().prepare("SELECT id FROM shared_creation_publications WHERE owner_id=? AND state='active'").get(ownerId);
}
/** Route must authenticate viewer, derive their current location and enforce flag. */
export function listActiveAt(locationId: string): PublicCreation[] {
  const rows = getDb().prepare(`SELECT ${fields} FROM shared_creation_publications WHERE location_id=? AND state='active' ORDER BY created_at,id LIMIT 8`).all(locationId) as Row[];
  return rows.map(row => {
    // Private immutable version reads stay within the original repository.
    const version = PrivateCreations.loadVersion(row.owner_id, row.creation_id, row.creation_revision);
    if (!version || version.content.locationId !== row.location_id) fail('invalid_reference');
    return { publicationId: row.id, creationRevision: row.creation_revision,
      title: version.content.title, body: version.content.body, locationId: row.location_id,
      authorDisplayName: row.author_name_at_publish, publicationRevision: 1,
      publishedAt: row.created_at, label: '玩家创作' as const };
  });
}
export function findOperation(ownerId: string, requestId: string): {requestFingerprint: string; receipt: PublicationReceipt} | null {
  const row = getDb().prepare('SELECT fingerprint,receipt_json,kind,publication_id FROM shared_creation_operations WHERE owner_id=? AND request_id=?').get(ownerId, requestId) as {fingerprint: string; receipt_json: string; kind: 'publish' | 'withdraw'; publication_id: string} | undefined;
  if (!row) return null;
  let receipt: PublicationReceipt;
  try { receipt = JSON.parse(row.receipt_json) as PublicationReceipt; }
  catch { fail('invalid_state'); }
  const keys = ['requestId','publicationId','creationId','creationRevision','publicationRevision','state','chargedStones','replayed'];
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || Object.keys(receipt).length !== keys.length
      || Object.keys(receipt).some(k => !keys.includes(k)) || !SHA.test(row.fingerprint)
      || receipt.requestId !== requestId || !UUID.test(receipt.requestId) || receipt.publicationId !== row.publication_id
      || !UUID.test(receipt.publicationId) || !UUID.test(receipt.creationId)
      || !Number.isSafeInteger(receipt.creationRevision) || receipt.creationRevision < 1 || receipt.creationRevision > 20
      || receipt.replayed !== false
      || (row.kind === 'publish' ? receipt.state !== 'active' || receipt.publicationRevision !== 1 || receipt.chargedStones !== 1
        : row.kind !== 'withdraw' || receipt.state !== 'withdrawn' || receipt.publicationRevision !== 2 || receipt.chargedStones !== 0)) fail('invalid_state');
  return { requestFingerprint: row.fingerprint, receipt };
}

/** Node 22.12 has no DatabaseSync.isTransaction. Never open/commit our own write transaction. */
function requireOuterTransaction(): void {
  const db = getDb();
  try { db.exec('BEGIN'); }
  catch (error) {
    if (error instanceof Error && error.message === 'cannot start a transaction within a transaction') return;
    throw error;
  }
  db.exec('ROLLBACK');
  fail('invalid_state');
}
/** Call BEFORE reloading player/identity/versions/planning and BEFORE savePlayer. */
export function acquireWriteLock(): void {
  requireOuterTransaction();
  // An empty write obtains SQLite's writer reservation without mutating rows or triggers.
  getDb().prepare('UPDATE shared_creation_publications SET publication_revision=publication_revision WHERE 0').run();
}
function checkPlan(plan: PublishPlan | WithdrawPlan): void {
  if (!plan || !plan.ownerId || typeof plan.ownerId !== 'string' || !UUID.test(plan.publicationId)
      || !UUID.test(plan.creationId) || !UUID.test(plan.requestId) || !SHA.test(plan.requestFingerprint)
      || !Number.isSafeInteger(plan.creationRevision) || plan.creationRevision < 1 || plan.creationRevision > 20
      || !Number.isSafeInteger(plan.createdAt) || plan.createdAt < 0 || typeof plan.locationId !== 'string' || !plan.locationId
      || (plan.kind === 'publish' ? plan.chargedStones !== 1 || typeof plan.authorDisplayName !== 'string' : plan.kind !== 'withdraw' || plan.chargedStones !== 0 || plan.expectedPublicationRevision !== 1)) fail('bad_publication');
}
function replay(plan: PublishPlan | WithdrawPlan): PublicationReceipt | null {
  const prior = findOperation(plan.ownerId, plan.requestId);
  if (!prior) return null;
  if (prior.requestFingerprint !== plan.requestFingerprint
      || (plan.kind === 'publish' ? prior.receipt.state !== 'active' : prior.receipt.state !== 'withdrawn')) fail('request_id_reused');
  return { ...prior.receipt, replayed: true };
}
function record(plan: PublishPlan | WithdrawPlan, receipt: PublicationReceipt): void {
  getDb().prepare('INSERT INTO shared_creation_operations(owner_id,request_id,fingerprint,kind,publication_id,receipt_json,created_at) VALUES(?,?,?,?,?,?,?)').run(plan.ownerId, plan.requestId, plan.requestFingerprint, plan.kind, plan.publicationId, JSON.stringify(receipt), plan.createdAt);
}
function write<T>(fn: () => T): T {
  acquireWriteLock();
  const db = getDb();
  db.exec('SAVEPOINT lw6_public_creation_write');
  try { const result = fn(); db.exec('RELEASE SAVEPOINT lw6_public_creation_write'); return result; }
  catch (error) { db.exec('ROLLBACK TO SAVEPOINT lw6_public_creation_write'); db.exec('RELEASE SAVEPOINT lw6_public_creation_write'); throw error; }
}
/** Root must have replanned under acquireWriteLock and charged/saved its cloned player in SAME transaction. */
export function commitPublish(plan: PublishPlan): PublicationReceipt {
  checkPlan(plan);
  return write(() => {
    const prior = replay(plan); if (prior) return prior;
    if (!getDb().prepare('SELECT id FROM players WHERE id=?').get(plan.ownerId)) fail('not_found');
    const version = PrivateCreations.loadVersion(plan.ownerId, plan.creationId, plan.creationRevision);
    if (!version) fail('not_found');
    if (!PUBLICATION_LOCATION_IDS.includes(plan.locationId) || version.content.locationId !== plan.locationId) fail('invalid_reference');
    if (!version.content.body.trim() || validateSceneText(version.content, [plan.locationId]).status !== 'complete') fail('incomplete_creation');
    if (hasActiveOwned(plan.ownerId)) fail('owner_limit');
    if (countPublished(plan.ownerId) >= 20) fail('publication_limit');
    if (countActiveAt(plan.locationId) >= 8) fail('location_full');
    if (getDb().prepare('SELECT id FROM shared_creation_publications WHERE id=?').get(plan.publicationId)) fail('revision_conflict');
    getDb().prepare("INSERT INTO shared_creation_publications(id,owner_id,creation_id,creation_revision,location_id,author_name_at_publish,state,publication_revision,created_at,withdrawn_at) VALUES(?,?,?,?,?,?,'active',1,?,NULL)").run(plan.publicationId, plan.ownerId, plan.creationId, plan.creationRevision, plan.locationId, plan.authorDisplayName, plan.createdAt);
    const receipt: PublicationReceipt = { requestId: plan.requestId, publicationId: plan.publicationId,
      creationId: plan.creationId, creationRevision: plan.creationRevision, publicationRevision: 1,
      state: 'active', chargedStones: 1, replayed: false };
    record(plan, receipt); return receipt;
  });
}
export function commitWithdraw(plan: WithdrawPlan): PublicationReceipt {
  checkPlan(plan);
  return write(() => {
    const prior = replay(plan); if (prior) return prior;
    const publication = loadOwned(plan.ownerId, plan.publicationId);
    if (!publication) fail('not_found');
    if (publication.state !== 'active' || publication.publicationRevision !== plan.expectedPublicationRevision) fail('revision_conflict');
    if (publication.creationId !== plan.creationId || publication.creationRevision !== plan.creationRevision || publication.locationId !== plan.locationId || plan.createdAt < publication.publishedAt) fail('bad_publication');
    const updated = getDb().prepare("UPDATE shared_creation_publications SET state='withdrawn',publication_revision=2,withdrawn_at=? WHERE owner_id=? AND id=? AND state='active' AND publication_revision=1").run(plan.createdAt, plan.ownerId, plan.publicationId);
    if (Number(updated.changes) !== 1) fail('revision_conflict');
    const receipt: PublicationReceipt = { requestId: plan.requestId, publicationId: plan.publicationId,
      creationId: plan.creationId, creationRevision: plan.creationRevision, publicationRevision: 2,
      state: 'withdrawn', chargedStones: 0, replayed: false };
    record(plan, receipt); return receipt;
  });
}
