import { randomUUID } from 'node:crypto';
import { getDb, transaction } from '../driver.ts';
import { preparedStatement } from '../prepared-statement.ts';
import { MonsterContentError } from '../../domain/monster-content.ts';
import type { MonsterContentDraft, MonsterContentEntry, MonsterContentSnapshot } from '../../domain/monster-content.ts';

export interface MonsterContentRelease { revision: number; createdAt: number; kind: string; targetRevision: number | null; entries: MonsterContentSnapshot; }
/** Authoring is separate from worlds, players, memories and AI settings. */
export class MonsterContentRepository {
  latest(): MonsterContentRelease {
    const row = preparedStatement(getDb(), 'SELECT revision,created_at,kind,target_revision,body FROM content_monster_releases ORDER BY revision DESC LIMIT 1').get();
    return row ? this.decodeRelease(row) : { revision: 0, createdAt: 0, kind: 'baseline', targetRevision: null, entries: {} };
  }
  release(revision: number): MonsterContentRelease | undefined {
    if (revision === 0) return { revision: 0, createdAt: 0, kind: 'baseline', targetRevision: null, entries: {} };
    const row = preparedStatement(getDb(), 'SELECT revision,created_at,kind,target_revision,body FROM content_monster_releases WHERE revision=?').get(revision);
    return row ? this.decodeRelease(row) : undefined;
  }
  history() {
    return preparedStatement(getDb(), 'SELECT revision,created_at,kind,target_revision FROM content_monster_releases ORDER BY revision DESC LIMIT 30').all().map(r => ({ revision: Number(r.revision), createdAt: Number(r.created_at), kind: String(r.kind), targetRevision: r.target_revision === null ? null : Number(r.target_revision) }));
  }
  drafts(): MonsterContentDraft[] {
    return preparedStatement(getDb(), 'SELECT id,version,base_revision,original_key,body,updated_at FROM content_monster_drafts ORDER BY updated_at DESC').all().map(r => this.decodeDraft(r));
  }
  draft(id: string): MonsterContentDraft | undefined {
    const row = preparedStatement(getDb(), 'SELECT id,version,base_revision,original_key,body,updated_at FROM content_monster_drafts WHERE id=?').get(id);
    return row ? this.decodeDraft(row) : undefined;
  }
  saveDraft(id: string | null, expectedVersion: number, baseRevision: number, originalKey: string | null, entry: MonsterContentEntry): MonsterContentDraft {
    return transaction(() => {
      if (this.latest().revision !== baseRevision) throw new MonsterContentError('release_conflict', 409, ['发布版本已变化，请重新载入并校验。']);
      const prior = id ? this.draft(id) : undefined;
      if (id && !prior || (prior?.version ?? 0) !== expectedVersion) throw new MonsterContentError('draft_conflict', 409, ['草稿已变化，请重新载入。']);
      if (!id && this.drafts().length >= 100) throw new MonsterContentError('draft_limit', 409, ['草稿上限100条，请先整理草稿。']);
      const draft: MonsterContentDraft = { id: id ?? randomUUID(), version: expectedVersion + 1, baseRevision, originalKey, entry, updatedAt: Date.now() };
      if (prior) preparedStatement(getDb(), 'UPDATE content_monster_drafts SET version=?,base_revision=?,original_key=?,body=?,updated_at=? WHERE id=?').run(draft.version, baseRevision, originalKey, JSON.stringify(entry), draft.updatedAt, draft.id);
      else preparedStatement(getDb(), 'INSERT INTO content_monster_drafts(id,version,base_revision,original_key,body,updated_at) VALUES(?,?,?,?,?,?)').run(draft.id, draft.version, baseRevision, originalKey, JSON.stringify(entry), draft.updatedAt);
      return draft;
    }, true);
  }
  discard(id: string, expectedVersion: number): void {
    transaction(() => {
      if (this.draft(id)?.version !== expectedVersion) throw new MonsterContentError('draft_conflict', 409);
      preparedStatement(getDb(), 'DELETE FROM content_monster_drafts WHERE id=?').run(id);
    }, true);
  }
  /** Re-read, validate and compare versions inside the same write transaction. */
  publish(expectedRevision: number, build: (latest: MonsterContentRelease) => { entries: MonsterContentSnapshot; draft?: MonsterContentDraft }, targetRevision: number | null = null): MonsterContentRelease {
    return transaction(() => {
      const latest = this.latest();
      if (latest.revision !== expectedRevision) throw new MonsterContentError('release_conflict', 409, ['另一位编辑已发布，请重新载入。']);
      const next = build(latest), now = Date.now();
      const result = preparedStatement(getDb(), 'INSERT INTO content_monster_releases(created_at,kind,target_revision,body) VALUES(?,?,?,?)').run(now, targetRevision === null ? 'publish' : 'rollback', targetRevision, JSON.stringify(next.entries));
      if (next.draft) preparedStatement(getDb(), 'DELETE FROM content_monster_drafts WHERE id=? AND version=?').run(next.draft.id, next.draft.version);
      return { revision: Number(result.lastInsertRowid), createdAt: now, kind: targetRevision === null ? 'publish' : 'rollback', targetRevision, entries: next.entries };
    }, true);
  }
  private decodeDraft(row: Record<string, unknown>): MonsterContentDraft {
    return { id: String(row.id), version: Number(row.version), baseRevision: Number(row.base_revision), originalKey: row.original_key === null ? null : String(row.original_key), entry: JSON.parse(String(row.body)), updatedAt: Number(row.updated_at) };
  }
  private decodeRelease(row: Record<string, unknown>): MonsterContentRelease {
    return { revision: Number(row.revision), createdAt: Number(row.created_at), kind: String(row.kind), targetRevision: row.target_revision === null ? null : Number(row.target_revision), entries: JSON.parse(String(row.body)) };
  }
}
