/** 法术/功法内容服务：把内容工坊维护的法术数据合并进战斗与功法规则表，并提供查询入口。 */
import { ITEMS, ROOTS } from '../domain/world-data.ts';
import { GONGFA } from '../domain/data/gongfa.ts';
import type { GongfaDef } from '../domain/data/gongfa.ts';
import { battleContent, ABILITY_DEFS } from '../domain/battle/content.ts';
import type { AbilityDef } from '../domain/battle/types.ts';
import { DISABLED_CONTENT_SPELLS } from '../domain/data/content-spell-access.ts';
import { SpellContentRepository } from '../db/repositories/spell-content-repo.ts';
import { contentObject, contentVersion, exactContentKeys } from '../domain/item-content.ts';
import { SpellContentError, editableSpell, validateSpellContent, spellContentPreview } from '../domain/spell-content.ts';
import type { SpellContentSnapshot, SpellContentEntry } from '../domain/spell-content.ts';

export class SpellContentService {
  private baseArts: Record<string, GongfaDef> = {};
  private baseAbilities = new Map<string, AbilityDef>();
  private applied: SpellContentSnapshot = {};
  private revision = -1;
  private repo: SpellContentRepository;
  private arts = GONGFA;
  constructor(repo = new SpellContentRepository()) { this.repo = repo; }
  initialize(): void {
    if (this.revision === -1) {
      this.baseArts = structuredClone(this.arts);
      this.baseAbilities = structuredClone(new Map(battleContent().abilities));
    }
    const latest = this.repo.latest();
    if (latest.revision !== this.revision) this.apply(latest.entries, latest.revision);
  }
  private context() { return { arts: this.arts, baseArts: this.baseArts, items: ITEMS, content: battleContent(), roots: ROOTS.map(r => r.key) }; }
  private currentEntry(key: string): SpellContentEntry | undefined {
    const art = this.arts[key], ability = battleContent().abilities.get(art?.unlocks?.[0] ?? '');
    return art && ability ? { art, ability, enabled: !DISABLED_CONTENT_SPELLS.has(key) } : undefined;
  }
  list() {
    this.initialize();
    return { revision: this.revision, spells: Object.values(this.arts).filter(a => a.spell).map(art => {
      const entry = this.currentEntry(art.key);
      return { art, entry, editable: editableSpell(art, entry?.ability) && (!art.realmReq || ['qi', 'foundation', 'golden'].includes(art.realmReq.realm)), builtin: Object.hasOwn(this.baseArts, art.key) };
    }), books: Object.values(ITEMS).filter(it => it.type === 'mat' && !it.slot).map(it => ({ key: it.key, desc: it.desc, bound: Object.values(this.arts).find(a => a.book === it.key)?.key ?? null })), roots: ROOTS.map(r => ({ key: r.key, name: r.name })), statuses: [...battleContent().statuses.values()].map(s => ({ id: s.id, name: s.name })), drafts: this.repo.drafts(), history: this.repo.history() };
  }
  private envelope(raw: unknown, fields: string[]): Record<string, unknown> {
    if (!contentObject(raw) || !exactContentKeys(raw, fields)) throw new SpellContentError('invalid_request');
    return raw;
  }
  private checkRevision(raw: unknown): asserts raw is number { if (!contentVersion(raw)) throw new SpellContentError('invalid_revision'); }
  validate(raw: unknown) {
    const body = this.envelope(raw, ['entry', 'originalKey', 'baseRevision']);
    this.checkRevision(body.baseRevision); this.initialize();
    if (body.baseRevision !== this.revision) throw new SpellContentError('release_conflict', 409, ['发布版本已变化，请重新载入。']);
    const entry = validateSpellContent(body.entry, body.originalKey, this.context());
    return { entry, ...spellContentPreview(entry, body.originalKey === null ? undefined : this.currentEntry(entry.art.key)) };
  }
  save(raw: unknown) {
    const body = this.envelope(raw, ['id', 'expectedVersion', 'baseRevision', 'originalKey', 'entry']);
    this.checkRevision(body.expectedVersion);
    if (body.id !== null && (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id))) throw new SpellContentError('invalid_draft_id');
    const preview = this.validate({ entry: body.entry, originalKey: body.originalKey, baseRevision: body.baseRevision });
    return this.repo.saveDraft(body.id as string | null, body.expectedVersion, body.baseRevision as number, body.originalKey as string | null, preview.entry);
  }
  publish(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion', 'expectedRevision']);
    this.checkRevision(body.expectedRevision); this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new SpellContentError('invalid_draft_id');
    this.initialize();
    const release = this.repo.publish(body.expectedRevision, latest => {
      const draft = this.repo.draft(body.draftId as string);
      if (!draft || draft.version !== body.expectedVersion) throw new SpellContentError('draft_conflict', 409, ['草稿不存在或已被修改。']);
      if (draft.baseRevision !== latest.revision) throw new SpellContentError('release_conflict', 409, ['草稿基于旧版，请打开草稿后重新校验保存。']);
      const entry = validateSpellContent(draft.entry, draft.originalKey, this.context());
      if (Object.keys(latest.entries).length >= 1000 && !Object.hasOwn(latest.entries, entry.art.key)) throw new SpellContentError('content_limit', 409);
      const entries = structuredClone(latest.entries);
      Object.defineProperty(entries, entry.art.key, { value: entry, enumerable: true, configurable: true, writable: true });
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
      if (!target) throw new SpellContentError('release_not_found', 404);
      const entries = structuredClone(target.entries);
      for (const [key, entry] of Object.entries(latest.entries)) if (!Object.hasOwn(entries, key) && !Object.hasOwn(this.baseArts, key)) entries[key] = { ...entry, enabled: false };
      this.checkedSnapshot(entries);
      return { entries };
    }, body.targetRevision);
    this.apply(release.entries, release.revision);
    return { revision: release.revision };
  }
  discard(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion']);
    this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new SpellContentError('invalid_draft_id');
    this.repo.discard(body.draftId, body.expectedVersion);
    return {};
  }
  private checkedSnapshot(entries: SpellContentSnapshot): SpellContentSnapshot {
    if (!contentObject(entries) || Object.keys(entries).length > 1000) throw new SpellContentError('corrupt_content_release', 500);
    const checked: SpellContentSnapshot = {};
    // Validate references against the complete proposed catalog, not a partial install.
    const proposed = { ...this.baseArts };
    for (const [key, raw] of Object.entries(entries)) {
      if (!contentObject(raw) || !contentObject(raw.art) || key !== raw.art.key) throw new SpellContentError('corrupt_content_release', 500);
      proposed[key] = raw.art as unknown as GongfaDef;
    }
    const abilities = new Map(this.baseAbilities);
    for (const [key, raw] of Object.entries(entries)) {
      const context = { ...this.context(), arts: { ...proposed }, content: { ...battleContent(), abilities } };
      if (!Object.hasOwn(this.baseArts, key)) delete context.arts[key];
      checked[key] = validateSpellContent(raw, Object.hasOwn(this.baseArts, key) ? key : null, context);
      abilities.set(checked[key]!.ability.id, checked[key]!.ability);
    }
    return checked;
  }
  private installAbility(ability: AbilityDef) {
    const list = ABILITY_DEFS as AbilityDef[];
    const index = list.findIndex(a => a.id === ability.id);
    if (index < 0) list.push(ability); else list[index] = ability;
    (battleContent().abilities as Map<string, AbilityDef>).set(ability.id, ability);
  }
  private apply(entries: SpellContentSnapshot, revision: number) {
    const checked = this.checkedSnapshot(entries);
    for (const key of Object.keys(this.applied)) {
      if (this.baseArts[key]) {
        this.arts[key] = structuredClone(this.baseArts[key]!);
        const id = this.baseArts[key]!.unlocks?.[0];
        if (id && this.baseAbilities.has(id)) this.installAbility(structuredClone(this.baseAbilities.get(id)!));
      }
      DISABLED_CONTENT_SPELLS.delete(key);
    }
    for (const [key, entry] of Object.entries(checked)) {
      this.arts[key] = structuredClone(entry.art);
      this.installAbility(structuredClone(entry.ability));
      if (!entry.enabled) DISABLED_CONTENT_SPELLS.add(key);
    }
    this.applied = checked; this.revision = revision;
  }
}
export const spellContentService = new SpellContentService();