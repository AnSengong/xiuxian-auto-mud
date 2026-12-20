/** Owner-scoped, append-only private drafts. No public event/log projection. */
import { getDb } from '../driver.ts';
import type { CreationPlan } from '../../domain/private-creations.ts';
import { parseCreationSave } from '../../domain/private-creations.ts';

type Content = CreationPlan['content'];
export type CreationHead = { id: string; revision: number; createdAt: number; updatedAt: number };
export type CreationVersion = { id: string; revision: number; content: Content; createdAt: number };
export type CreationReceipt = { id: string; revision: number; headRevision: number; requestId: string; replayed: boolean };
type HeadRow = { id: string; head_revision: number; created_at: number; updated_at: number };
type VersionRow = { creation_id: string; revision: number; kind: 'scene_text'; location_id: string; title: string; body: string; created_at: number };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fail(code: string): never { throw new Error(code); }

export function loadHead(ownerId: string, id: string): CreationHead | null {
  const row = getDb().prepare('SELECT id,head_revision,created_at,updated_at FROM player_creations WHERE owner_id=? AND id=?').get(ownerId, id) as HeadRow | undefined;
  return row ? { id: row.id, revision: row.head_revision, createdAt: row.created_at, updatedAt: row.updated_at } : null;
}

export function loadVersion(ownerId: string, id: string, revision?: number): CreationVersion | null {
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1)) return null;
  const selected = revision ?? loadHead(ownerId, id)?.revision;
  if (selected === undefined) return null;
  const row = getDb().prepare('SELECT creation_id,revision,kind,location_id,title,body,created_at FROM player_creation_versions WHERE owner_id=? AND creation_id=? AND revision=?').get(ownerId, id, selected) as VersionRow | undefined;
  return row ? { id: row.creation_id, revision: row.revision, content: { kind: row.kind, locationId: row.location_id, title: row.title, body: row.body }, createdAt: row.created_at } : null;
}

export function listHeads(ownerId: string): CreationHead[] {
  const rows = getDb().prepare('SELECT id,head_revision,created_at,updated_at FROM player_creations WHERE owner_id=? ORDER BY updated_at DESC,id LIMIT 10').all(ownerId) as HeadRow[];
  return rows.map(row => ({ id: row.id, revision: row.head_revision, createdAt: row.created_at, updatedAt: row.updated_at }));
}

export function listVersions(ownerId: string, id: string): Array<{ id: string; revision: number; createdAt: number }> {
  const rows = getDb().prepare('SELECT creation_id,revision,created_at FROM player_creation_versions WHERE owner_id=? AND creation_id=? ORDER BY revision DESC LIMIT 20').all(ownerId, id) as Array<Pick<VersionRow, 'creation_id' | 'revision' | 'created_at'>>;
  return rows.map(row => ({ id: row.creation_id, revision: row.revision, createdAt: row.created_at }));
}

export function findRequest(ownerId: string, requestId: string): { requestFingerprint: string; creationId: string; revision: number } | null {
  const row = getDb().prepare('SELECT request_fingerprint,creation_id,revision FROM player_creation_versions WHERE owner_id=? AND request_id=?').get(ownerId, requestId) as { request_fingerprint: string; creation_id: string; revision: number } | undefined;
  return row ? { requestFingerprint: row.request_fingerprint, creationId: row.creation_id, revision: row.revision } : null;
}

/** Defence against corrupted internal plans; canonical normalization belongs to A. */
function checkPlan(plan: CreationPlan): void {
  if (!plan || typeof plan.ownerId !== 'string' || !plan.ownerId || !UUID.test(plan.creationId) || !UUID.test(plan.requestId)
      || !Number.isSafeInteger(plan.expectedRevision) || plan.expectedRevision < 0 || plan.expectedRevision > 20
      || !Number.isSafeInteger(plan.createdAt) || plan.createdAt < 0 || !/^[0-9a-f]{64}$/.test(plan.requestFingerprint)) fail('bad_creation');
  const save = { requestId: plan.requestId, ...(plan.expectedRevision > 0 ? { creationId: plan.creationId } : {}), expectedRevision: plan.expectedRevision, content: plan.content };
  const parsed = parseCreationSave(save);
  if (!parsed.ok || parsed.value.requestId !== plan.requestId
      || parsed.value.content.title !== plan.content.title || parsed.value.content.body !== plan.content.body
      || plan.creationId !== plan.creationId.toLowerCase()) fail('bad_creation');
}

/** Nested SAVEPOINT preserves Runtime's original transaction and rollback scope. */
export function commitSave(plan: CreationPlan, authorizedLocationIds: readonly string[]): CreationReceipt {
  checkPlan(plan);
  const db = getDb();
  db.exec('SAVEPOINT lw5_private_creation_save');
  try {
    // Acquire the SQLite write lock before reading CAS/quota state, so two
    // processes cannot both authorize against a stale deferred read snapshot.
    db.prepare('UPDATE player_creations SET head_revision=head_revision WHERE 0').run();
    if (!db.prepare('SELECT id FROM players WHERE id=?').get(plan.ownerId)) fail('not_found');
    const existing = findRequest(plan.ownerId, plan.requestId);
    if (existing) {
      if (existing.requestFingerprint !== plan.requestFingerprint) fail('request_id_reused');
      const head = loadHead(plan.ownerId, existing.creationId);
      if (!head) fail('not_found');
      db.exec('RELEASE SAVEPOINT lw5_private_creation_save');
      return { id: existing.creationId, revision: existing.revision, headRevision: head.revision, requestId: plan.requestId, replayed: true };
    }
    if (!authorizedLocationIds.includes(plan.content.locationId)) fail('invalid_reference');
    const head = loadHead(plan.ownerId, plan.creationId);
    let revision: number;
    if (plan.expectedRevision === 0) {
      if (head) fail('revision_conflict');
      // Foreign-owner/missing identity deliberately share not_found.
      if (db.prepare('SELECT id FROM player_creations WHERE id=?').get(plan.creationId)) fail('not_found');
      const count = db.prepare('SELECT COUNT(*) AS n FROM player_creations WHERE owner_id=?').get(plan.ownerId) as { n: number };
      if (count.n >= 10) fail('creation_limit');
      revision = 1;
      db.prepare('INSERT INTO player_creations(owner_id,id,head_revision,created_at,updated_at) VALUES(?,?,1,?,?)').run(plan.ownerId, plan.creationId, plan.createdAt, plan.createdAt);
    } else {
      if (!head) fail('not_found');
      if (head.revision !== plan.expectedRevision) fail('revision_conflict');
      if (head.revision >= 20) fail('version_limit');
      revision = head.revision + 1;
      const updated = db.prepare('UPDATE player_creations SET head_revision=?,updated_at=? WHERE owner_id=? AND id=? AND head_revision=?').run(revision, plan.createdAt, plan.ownerId, plan.creationId, plan.expectedRevision);
      if (Number(updated.changes) !== 1) fail('revision_conflict');
    }
    db.prepare('INSERT INTO player_creation_versions(owner_id,creation_id,revision,kind,location_id,title,body,created_at,request_id,request_fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?)').run(plan.ownerId, plan.creationId, revision, plan.content.kind, plan.content.locationId, plan.content.title, plan.content.body, plan.createdAt, plan.requestId, plan.requestFingerprint);
    db.exec('RELEASE SAVEPOINT lw5_private_creation_save');
    return { id: plan.creationId, revision, headRevision: revision, requestId: plan.requestId, replayed: false };
  } catch (error) {
    db.exec('ROLLBACK TO SAVEPOINT lw5_private_creation_save');
    db.exec('RELEASE SAVEPOINT lw5_private_creation_save');
    // Never forward SQLite errors containing statement/value details or draft text.
    const code = error instanceof Error ? error.message : '';
    if (['not_found', 'revision_conflict', 'request_id_reused', 'creation_limit', 'version_limit', 'invalid_reference', 'bad_creation'].includes(code)) throw new Error(code);
    throw new Error('bad_creation');
  }
}
