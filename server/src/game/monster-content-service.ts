/** 怪物内容服务：把内容工坊新增/修改的怪物数据合并进规则表，为战斗层提供查询入口。 */
import { BEASTS, ITEMS, LOCATIONS } from '../domain/world-data.ts';
import { ENEMY_BATTLE } from '../domain/data/enemy-battle.ts';
import type { EnemyTemplate } from '../domain/data/enemy-battle.ts';
import { templateOf } from '../domain/battle/enemy.ts';
import { pgxRegisteredEnemy } from '../domain/post-golden-content.ts';
import { DISABLED_CONTENT_MONSTERS } from '../domain/data/content-monster-access.ts';
import { MonsterContentRepository } from '../db/repositories/monster-content-repo.ts';
import { contentObject, contentVersion, exactContentKeys } from '../domain/item-content.ts';
import { MonsterContentError, validateMonsterContent, monsterContentPreview } from '../domain/monster-content.ts';
import type { ContentMonster, MonsterContentSnapshot, MonsterContentEntry } from '../domain/monster-content.ts';

export class MonsterContentService {
  private baseMonsters: ContentMonster[] = [];
  private locations: { id: string; name: string }[] = [];
  private reservedKeys: string[] = [];
  private applied: MonsterContentSnapshot = {};
  private revision = -1;
  private repo: MonsterContentRepository;
  constructor(repo = new MonsterContentRepository()) { this.repo = repo; }
  initialize(): void {
    if (this.revision === -1) {
      this.baseMonsters = structuredClone(BEASTS);
      this.reservedKeys = [...new Set([...BEASTS.map(b => b.key), ...Object.keys(ENEMY_BATTLE)])];
      const locs = new Set(BEASTS.filter(b => !pgxRegisteredEnemy(b.key)).flatMap(b => b.locs));
      this.locations = [...locs].filter(id => ['野', '山'].includes(LOCATIONS[id]?.tag ?? '')).map(id => ({ id, name: LOCATIONS[id]!.name }));
    }
    const latest = this.repo.latest();
    if (latest.revision !== this.revision) this.apply(latest.entries, latest.revision);
  }
  private context() { return { monsters: BEASTS, builtinKeys: this.baseMonsters.map(b => b.key), items: ITEMS, locationIds: this.locations.map(l => l.id), reservedKeys: this.reservedKeys }; }
  private currentEntry(key: string): MonsterContentEntry | undefined {
    const own = this.applied[key]; if (own) return own;
    const beast = BEASTS.find(b => b.key === key);
    return beast ? { monster: { ...beast, tier: beast.tier ?? 'normal', guard: beast.guard ?? false }, template: templateOf(key) ?? { def: 0, res: 0, element: 'earth', styles: [] }, description: '内置定义；可复制成独立自建怪物。', enabled: true } : undefined;
  }
  list() {
    this.initialize();
    return { revision: this.revision, monsters: BEASTS.map(b => ({ entry: this.currentEntry(b.key), builtin: this.baseMonsters.some(x => x.key === b.key), editable: !this.baseMonsters.some(x => x.key === b.key) })), locations: this.locations, items: Object.keys(ITEMS), drafts: this.repo.drafts(), history: this.repo.history() };
  }
  private envelope(raw: unknown, fields: string[]): Record<string, unknown> {
    if (!contentObject(raw) || !exactContentKeys(raw, fields)) throw new MonsterContentError('invalid_request');
    return raw;
  }
  private checkRevision(raw: unknown): asserts raw is number { if (!contentVersion(raw)) throw new MonsterContentError('invalid_revision'); }
  validate(raw: unknown) {
    const body = this.envelope(raw, ['entry', 'originalKey', 'baseRevision']);
    this.checkRevision(body.baseRevision); this.initialize();
    if (body.baseRevision !== this.revision) throw new MonsterContentError('release_conflict', 409, ['发布版本已变化，请重新载入。']);
    const entry = validateMonsterContent(body.entry, body.originalKey, this.context());
    return { entry, ...monsterContentPreview(entry, body.originalKey === null ? undefined : this.currentEntry(entry.monster.key)) };
  }
  save(raw: unknown) {
    const body = this.envelope(raw, ['id', 'expectedVersion', 'baseRevision', 'originalKey', 'entry']);
    this.checkRevision(body.expectedVersion);
    if (body.id !== null && (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id))) throw new MonsterContentError('invalid_draft_id');
    const preview = this.validate({ entry: body.entry, originalKey: body.originalKey, baseRevision: body.baseRevision });
    return this.repo.saveDraft(body.id as string | null, body.expectedVersion, body.baseRevision as number, body.originalKey as string | null, preview.entry);
  }
  publish(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion', 'expectedRevision']);
    this.checkRevision(body.expectedRevision); this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new MonsterContentError('invalid_draft_id');
    this.initialize();
    const release = this.repo.publish(body.expectedRevision, latest => {
      const draft = this.repo.draft(body.draftId as string);
      if (!draft || draft.version !== body.expectedVersion) throw new MonsterContentError('draft_conflict', 409, ['草稿不存在或已被修改。']);
      if (draft.baseRevision !== latest.revision) throw new MonsterContentError('release_conflict', 409, ['草稿基于旧版，请打开草稿后重新校验保存。']);
      const entry = validateMonsterContent(draft.entry, draft.originalKey, this.context());
      if (Object.keys(latest.entries).length >= 1000 && !Object.hasOwn(latest.entries, entry.monster.key)) throw new MonsterContentError('content_limit', 409);
      const entries = structuredClone(latest.entries);
      Object.defineProperty(entries, entry.monster.key, { value: entry, enumerable: true, configurable: true, writable: true });
      this.checkedSnapshot(entries);
      return { entries, draft };
    });
    this.apply(release.entries, release.revision);
    return { revision: release.revision };
  }
  rollback(raw: unknown) {
    const body = this.envelope(raw, ['targetRevision', 'expectedRevision']);
    this.checkRevision(body.targetRevision); this.checkRevision(body.expectedRevision); this.initialize();
    const release = this.repo.publish(body.expectedRevision, latest => {
      const target = this.repo.release(body.targetRevision as number);
      if (!target) throw new MonsterContentError('release_not_found', 404);
      const entries = structuredClone(target.entries);
      for (const [key, entry] of Object.entries(latest.entries)) if (!Object.hasOwn(entries, key) && !this.baseMonsters.some(b => b.key === key)) entries[key] = { ...entry, enabled: false };
      this.checkedSnapshot(entries);
      return { entries };
    }, body.targetRevision);
    this.apply(release.entries, release.revision);
    return { revision: release.revision };
  }
  discard(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion']);
    this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new MonsterContentError('invalid_draft_id');
    this.repo.discard(body.draftId, body.expectedVersion);
    return {};
  }
  private checkedSnapshot(entries: MonsterContentSnapshot): MonsterContentSnapshot {
    if (!contentObject(entries) || Object.keys(entries).length > 1000) throw new MonsterContentError('corrupt_content_release', 500);
    const proposed = [...this.baseMonsters];
    for (const [key, raw] of Object.entries(entries)) {
      if (!contentObject(raw) || !contentObject(raw.monster) || key !== raw.monster.key) throw new MonsterContentError('corrupt_content_release', 500);
      proposed.push(raw.monster as unknown as ContentMonster);
    }
    const checked: MonsterContentSnapshot = {};
    for (const [key, raw] of Object.entries(entries)) checked[key] = validateMonsterContent(raw, null, { ...this.context(), monsters: proposed.filter(b => b.key !== key) });
    return checked;
  }
  private apply(entries: MonsterContentSnapshot, revision: number) {
    const checked = this.checkedSnapshot(entries);
    for (const [key, entry] of Object.entries(checked)) {
      const beast = structuredClone(entry.monster); if (!entry.enabled) beast.locs = [];
      const index = BEASTS.findIndex(b => b.key === key);
      if (index < 0) BEASTS.push(beast); else BEASTS[index] = beast;
      (ENEMY_BATTLE as Record<string, EnemyTemplate>)[key] = structuredClone(entry.template);
      if (entry.enabled) DISABLED_CONTENT_MONSTERS.delete(key); else DISABLED_CONTENT_MONSTERS.add(key);
    }
    this.applied = checked; this.revision = revision;
  }
}
export const monsterContentService = new MonsterContentService();