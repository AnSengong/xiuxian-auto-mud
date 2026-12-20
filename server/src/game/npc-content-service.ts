import type { NpcDef, WorldState } from '../domain/types.ts';
import { NPCS, LOCATIONS } from '../domain/world-data.ts';
import { authoredNpcDef, registerAuthoredNpc, unregisterAuthoredNpc } from '../domain/npc-registry.ts';
import { DISABLED_CONTENT_NPCS } from '../domain/data/content-npc-access.ts';
import { markNpcChanged } from '../domain/persistence-change.ts';
import { NpcContentRepository } from '../db/repositories/npc-content-repo.ts';
import { contentObject, contentVersion, exactContentKeys } from '../domain/item-content.ts';
import { NpcContentError, validateNpcContent, npcContentPreview, NPC_CONTENT_LOCATIONS, NPC_CONTENT_PERSONAS } from '../domain/npc-content.ts';
import type { NpcContentEntry, NpcContentSnapshot } from '../domain/npc-content.ts';

export interface NpcContentHost { commit<T>(operation: (world: WorldState) => T): T; }
/** Runtime supplies its original atomic world transaction; this service never owns WORLD or SQL. */
export class NpcContentService {
  private applied: NpcContentSnapshot = {};
  private revision = -1;
  private host: NpcContentHost | null = null;
  private ready = false;
  private repo: NpcContentRepository;
  constructor(repo = new NpcContentRepository()) { this.repo = repo; }
  /** Before loadWorld, restore the author namespace used to recognize durable identities. */
  prepare(host: NpcContentHost): void {
    this.host = host; this.ready = false;
    const latest = this.repo.latest();
    this.install(this.checkedSnapshot(latest.entries), latest.revision);
  }
  attachWorld(world: WorldState): void {
    for (const [key, entry] of Object.entries(this.applied)) {
      if (world.npc[key] || !entry.enabled) continue;
      world.npc[key] = { loc: entry.npc.loc, mood: 50, last: -1, moved: 0 };
      markNpcChanged(world, key);
    }
  }
  worldReady(): void { this.ready = true; }
  initialize(): void {
    if (!this.ready || !this.host) throw new NpcContentError('world_not_ready', 503);
    const latest = this.repo.latest();
    if (latest.revision !== this.revision) this.atomic(world => {
      const current = this.repo.latest();
      this.install(this.checkedSnapshot(current.entries), current.revision); this.attachWorld(world);
    });
  }
  private definitions(): NpcDef[] { return Object.keys(NPCS).map(id => authoredNpcDef(id)!).filter(Boolean); }
  private context() { const npcs = this.definitions(); return { npcs, builtinKeys: npcs.filter(n => !Object.hasOwn(this.applied, n.key)).map(n => n.key), locationIds: NPC_CONTENT_LOCATIONS.filter(id => !!LOCATIONS[id]) }; }
  list() {
    this.initialize();
    return { revision: this.revision, npcs: this.definitions().map(npc => ({ entry: this.applied[npc.key] ?? { npc, enabled: true }, builtin: !Object.hasOwn(this.applied, npc.key), editable: Object.hasOwn(this.applied, npc.key) })), locations: this.context().locationIds.map(id => ({ id, name: LOCATIONS[id]!.name })), personas: NPC_CONTENT_PERSONAS, drafts: this.repo.drafts(), history: this.repo.history() };
  }
  private envelope(raw: unknown, fields: string[]): Record<string, unknown> {
    if (!contentObject(raw) || !exactContentKeys(raw, fields)) throw new NpcContentError('invalid_request');
    return raw;
  }
  private version(v: unknown): asserts v is number { if (!contentVersion(v)) throw new NpcContentError('invalid_revision'); }
  validate(raw: unknown) {
    const body = this.envelope(raw, ['entry', 'originalKey', 'baseRevision']); this.version(body.baseRevision); this.initialize();
    if (body.baseRevision !== this.revision) throw new NpcContentError('release_conflict', 409, ['发布版本已变化，请重新载入。']);
    const prior = typeof body.originalKey === 'string' ? this.applied[body.originalKey] : undefined;
    const entry = validateNpcContent(body.entry, body.originalKey, this.context(), prior);
    const preview = npcContentPreview(entry, prior);
    for (const c of preview.changes) if (['loc', 'home'].includes(c.field)) { c.before = LOCATIONS[c.before]?.name ?? c.before; c.after = LOCATIONS[c.after]?.name ?? c.after; }
    return { entry, ...preview };
  }
  save(raw: unknown) {
    const b = this.envelope(raw, ['id', 'expectedVersion', 'baseRevision', 'originalKey', 'entry']); this.version(b.expectedVersion);
    if (b.id !== null && (typeof b.id !== 'string' || !/^[a-f0-9-]{36}$/.test(b.id))) throw new NpcContentError('invalid_draft_id');
    const p = this.validate({ entry: b.entry, originalKey: b.originalKey, baseRevision: b.baseRevision });
    return this.repo.saveDraft(b.id as string | null, b.expectedVersion, b.baseRevision as number, b.originalKey as string | null, p.entry);
  }
  publish(raw: unknown) {
    const b = this.envelope(raw, ['draftId', 'expectedVersion', 'expectedRevision']); this.version(b.expectedVersion); this.version(b.expectedRevision);
    if (typeof b.draftId !== 'string') throw new NpcContentError('invalid_draft_id'); this.initialize();
    return this.atomic(world => {
      const release = this.repo.publish(b.expectedRevision as number, latest => {
        const draft = this.repo.draft(b.draftId as string);
        if (!draft || draft.version !== b.expectedVersion) throw new NpcContentError('draft_conflict', 409);
        if (draft.baseRevision !== latest.revision) throw new NpcContentError('release_conflict', 409, ['草稿基于旧版，请重新校验保存。']);
        const entry = validateNpcContent(draft.entry, draft.originalKey, this.context(), latest.entries[draft.entry.npc.key]);
        const entries = structuredClone(latest.entries);
        if (Object.keys(entries).length >= 1000 && !Object.hasOwn(entries, entry.npc.key)) throw new NpcContentError('content_limit', 409);
        entries[entry.npc.key] = entry;
        return { entries: this.checkedSnapshot(entries), draft };
      });
      this.install(release.entries, release.revision); this.attachWorld(world);
      return { revision: release.revision };
    });
  }
  rollback(raw: unknown) {
    const b = this.envelope(raw, ['targetRevision', 'expectedRevision']); this.version(b.targetRevision); this.version(b.expectedRevision); this.initialize();
    return this.atomic(world => {
      const release = this.repo.publish(b.expectedRevision as number, latest => {
        const target = this.repo.release(b.targetRevision as number);
        if (!target) throw new NpcContentError('release_not_found', 404);
        const entries = structuredClone(target.entries);
        for (const [key, entry] of Object.entries(latest.entries)) if (!Object.hasOwn(entries, key)) entries[key] = { ...entry, enabled: false };
        for (const [key, entry] of Object.entries(entries)) validateNpcContent(entry, key, this.context(), latest.entries[key]);
        return { entries: this.checkedSnapshot(entries) };
      }, b.targetRevision as number);
      this.install(release.entries, release.revision); this.attachWorld(world); return { revision: release.revision };
    });
  }
  discard(raw: unknown) {
    const b = this.envelope(raw, ['draftId', 'expectedVersion']); this.version(b.expectedVersion);
    if (typeof b.draftId !== 'string') throw new NpcContentError('invalid_draft_id');
    this.repo.discard(b.draftId, b.expectedVersion); return {};
  }
  private atomic<T>(fn: (world: WorldState) => T): T {
    if (!this.host || !this.ready) throw new NpcContentError('world_not_ready', 503);
    const old = structuredClone(this.applied), rev = this.revision;
    try { return this.host.commit(fn); }
    catch (error) { this.install(old, rev); throw error; }
  }
  private checkedSnapshot(entries: NpcContentSnapshot): NpcContentSnapshot {
    if (!contentObject(entries) || Object.keys(entries).length > 1000) throw new NpcContentError('corrupt_content_release', 500);
    const all = this.definitions().filter(n => !Object.hasOwn(this.applied, n.key));
    const proposed: NpcDef[] = [];
    for (const [key, entry] of Object.entries(entries)) {
      if (!contentObject(entry) || !contentObject(entry.npc) || key !== entry.npc.key) throw new NpcContentError('corrupt_content_release', 500);
      proposed.push(entry.npc as unknown as NpcDef);
    }
    const checked: NpcContentSnapshot = {};
    for (const [key, entry] of Object.entries(entries)) checked[key] = validateNpcContent(entry, null, { npcs: [...all, ...proposed.filter(n => n.key !== key)], builtinKeys: all.map(n => n.key), locationIds: NPC_CONTENT_LOCATIONS.filter(id => !!LOCATIONS[id]) });
    return checked;
  }
  private install(entries: NpcContentSnapshot, revision: number): void {
    // Only unchanged definitions owned by this service can be replaced. Never remove world rows.
    for (const entry of Object.values(this.applied)) unregisterAuthoredNpc(entry.npc);
    try {
      for (const entry of Object.values(entries)) registerAuthoredNpc(structuredClone(entry.npc));
    } catch (error) {
      for (const entry of Object.values(entries)) if (JSON.stringify(authoredNpcDef(entry.npc.key)) === JSON.stringify(entry.npc)) unregisterAuthoredNpc(entry.npc);
      for (const entry of Object.values(this.applied)) registerAuthoredNpc(structuredClone(entry.npc));
      throw error;
    }
    for (const key of Object.keys(this.applied)) DISABLED_CONTENT_NPCS.delete(key);
    for (const [key, entry] of Object.entries(entries)) if (!entry.enabled) DISABLED_CONTENT_NPCS.add(key);
    this.applied = structuredClone(entries); this.revision = revision;
  }
}
export const npcContentService = new NpcContentService();
