import { ITEMS } from '../domain/world-data.ts';
import { authoredNpcDef } from '../domain/npc-registry.ts';
import { SHOPS } from '../domain/data/shops.ts';
import { SECTS } from '../domain/data/sects.ts';
import { ItemContentRepository } from '../db/repositories/item-content-repo.ts';
import type { ItemDef } from '../domain/types.ts';
import { ItemContentError, contentObject, contentVersion, exactContentKeys, itemContentPreview, ordinaryItem, validateItemContent } from '../domain/item-content.ts';
import type { ItemContentSnapshot } from '../domain/item-content.ts';

type ShopRegistry = Record<string, { goods: readonly string[] }>;
export class ItemContentService {
  private baseItems: Record<string, ItemDef>;
  private baseShops: ShopRegistry;
  private applied: ItemContentSnapshot = {};
  private revision = -1;
  private repo: ItemContentRepository;
  private items: Record<string, ItemDef>;
  private shops: ShopRegistry;
  private merchants: { id: string; name: string }[];
  constructor(repo = new ItemContentRepository(), items = ITEMS, shops: ShopRegistry = SHOPS) {
    this.repo = repo; this.items = items; this.shops = shops;
    this.baseItems = {}; this.baseShops = {}; this.merchants = [];
  }
  initialize(): void {
    // bootstrap may register code-owned expansion content after this module imports.
    // Capture once, immediately before installing the first durable overlay.
    if (this.revision === -1) {
      this.baseItems = structuredClone(this.items); this.baseShops = structuredClone(this.shops);
      const sectNpcs = new Set(Object.values(SECTS).flatMap(s => Object.values(s.roles)));
      // Shop ownership comes from the existing catalog. The original buy rule
      // still checks the current NPC tier, presence and player eligibility.
      this.merchants = Object.keys(this.shops).filter(id => !sectNpcs.has(id)).flatMap(id => {
        const def = authoredNpcDef(id);
        return def ? [{ id, name: def.name }] : [];
      });
    }
    const latest = this.repo.latest();
    if (latest.revision !== this.revision) this.apply(latest.entries, latest.revision);
  }
  private context() { return { items: this.items, baseItems: this.baseItems, shopIds: this.merchants.map(m => m.id), originalShopGoods: Object.values(this.baseShops).flatMap(s => [...s.goods]) }; }
  private envelope(raw: unknown, fields: string[]): Record<string, unknown> {
    if (!contentObject(raw) || !exactContentKeys(raw, fields)) throw new ItemContentError('invalid_request');
    return raw;
  }
  private checkRevision(raw: unknown): asserts raw is number { if (!contentVersion(raw)) throw new ItemContentError('invalid_revision'); }
  list() {
    this.initialize();
    return { revision: this.revision, items: Object.values(this.items).map(item => ({ item, editable: ordinaryItem(item), builtin: Object.hasOwn(this.baseItems, item.key), entry: this.applied[item.key] ?? { item, shops: [], enabled: true } })), drafts: this.repo.drafts(), history: this.repo.history(), shops: this.merchants };
  }
  validate(raw: unknown) {
    const body = this.envelope(raw, ['entry', 'originalKey', 'baseRevision']);
    this.checkRevision(body.baseRevision); this.initialize();
    if (body.baseRevision !== this.revision) throw new ItemContentError('release_conflict', 409, ['发布版本已变化，请重新载入。']);
    const entry = validateItemContent(body.entry, body.originalKey, this.context());
    return { entry, ...itemContentPreview(entry, body.originalKey === null ? undefined : this.items[entry.item.key]) };
  }
  save(raw: unknown) {
    const body = this.envelope(raw, ['id', 'expectedVersion', 'baseRevision', 'originalKey', 'entry']);
    this.checkRevision(body.expectedVersion);
    if (body.id !== null && (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/.test(body.id))) throw new ItemContentError('invalid_draft_id');
    const preview = this.validate({ entry: body.entry, originalKey: body.originalKey, baseRevision: body.baseRevision });
    return this.repo.saveDraft(body.id as string | null, body.expectedVersion, body.baseRevision as number, body.originalKey as string | null, preview.entry);
  }
  publish(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion', 'expectedRevision']);
    this.checkRevision(body.expectedRevision); this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new ItemContentError('invalid_draft_id');
    this.initialize();
    const release = this.repo.publish(body.expectedRevision, latest => {
      const draft = this.repo.draft(body.draftId as string);
      if (!draft || draft.version !== body.expectedVersion) throw new ItemContentError('draft_conflict', 409, ['草稿不存在或已被修改。']);
      if (draft.baseRevision !== latest.revision) throw new ItemContentError('release_conflict', 409, ['草稿基于旧版，请打开草稿后重新校验保存。']);
      const entry = validateItemContent(draft.entry, draft.originalKey, this.context());
      if (Object.keys(latest.entries).length >= 1000 && !Object.hasOwn(latest.entries, entry.item.key)) throw new ItemContentError('content_limit', 409);
      const entries = structuredClone(latest.entries);
      Object.defineProperty(entries, entry.item.key, { value: entry, enumerable: true, configurable: true, writable: true });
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
      if (!target) throw new ItemContentError('release_not_found', 404);
      const entries = structuredClone(target.entries);
      for (const [key, entry] of Object.entries(latest.entries)) if (!Object.hasOwn(entries, key) && !Object.hasOwn(this.baseItems, key)) entries[key] = { ...entry, enabled: false, shops: [] };
      this.checkedSnapshot(entries);
      return { entries };
    }, body.targetRevision);
    this.apply(release.entries, release.revision);
    return { revision: release.revision };
  }
  discard(raw: unknown) {
    const body = this.envelope(raw, ['draftId', 'expectedVersion']);
    this.checkRevision(body.expectedVersion);
    if (typeof body.draftId !== 'string') throw new ItemContentError('invalid_draft_id');
    this.repo.discard(body.draftId, body.expectedVersion);
    return {};
  }
  private checkedSnapshot(entries: ItemContentSnapshot): ItemContentSnapshot {
    if (!contentObject(entries) || Object.keys(entries).length > 1000) throw new ItemContentError('corrupt_content_release', 500);
    const checked: ItemContentSnapshot = {};
    for (const [key, raw] of Object.entries(entries)) {
      if (!contentObject(raw) || !contentObject(raw.item) || key !== raw.item.key) throw new ItemContentError('corrupt_content_release', 500);
      checked[key] = validateItemContent(raw, Object.hasOwn(this.baseItems, key) ? key : null, { ...this.context(), items: this.baseItems });
    }
    return checked;
  }
  private apply(entries: ItemContentSnapshot, revision: number) {
    const checked = this.checkedSnapshot(entries);
    for (const key of Object.keys(this.applied)) if (Object.hasOwn(this.baseItems, key)) this.items[key] = structuredClone(this.baseItems[key]!);
    for (const [key, entry] of Object.entries(checked)) Object.defineProperty(this.items, key, { value: structuredClone(entry.item), writable: true, configurable: true, enumerable: true });
    for (const [id, base] of Object.entries(this.baseShops)) {
      const extra = Object.values(checked).filter(e => e.enabled && e.shops.includes(id)).map(e => e.item.key);
      this.shops[id] = { goods: [...new Set([...base.goods, ...extra])] };
    }
    this.applied = checked; this.revision = revision;
  }
}
export const itemContentService = new ItemContentService();
