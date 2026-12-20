/** Ordinary item authoring. No IO and no player reward settlement. */
import type { ItemDef } from './types.ts';
export interface ItemContentEntry { item: ItemDef; shops: string[]; enabled: boolean; }
export interface ItemContentDraft { id: string; version: number; baseRevision: number; originalKey: string | null; entry: ItemContentEntry; updatedAt: number; }
export type ItemContentSnapshot = Record<string, ItemContentEntry>;
export interface ItemContentContext {
  items: Readonly<Record<string, ItemDef>>;
  baseItems: Readonly<Record<string, ItemDef>>;
  shopIds: readonly string[];
  originalShopGoods: readonly string[];
}
export class ItemContentError extends Error {
  code: string;
  status: number;
  details: string[];
  constructor(code: string, status = 400, details: string[] = []) { super(code); this.code = code; this.status = status; this.details = details; }
}
export const ITEM_CONTENT_FIELDS = ['key', 'type', 'desc', 'grade', 'slot', 'atk', 'def', 'res', 'mpBonus', 'heal', 'mp', 'food', 'price'] as const;
const numeric = ['atk', 'def', 'res', 'mpBonus', 'heal', 'mp', 'food', 'price'] as const;
export function contentObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
export function exactContentKeys(value: Record<string, unknown>, keys: readonly string[]): boolean { return Object.keys(value).every(k => keys.includes(k)); }
export function contentVersion(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
export function ordinaryItem(def: ItemDef): boolean {
  return Object.keys(def).every(k => (ITEM_CONTENT_FIELDS as readonly string[]).includes(k)) && !(def.def && def.slot !== 'armor');
}

export function validateItemContent(raw: unknown, originalKey: unknown, ctx: ItemContentContext): ItemContentEntry {
  const errors: string[] = [];
  if (!contentObject(raw) || !exactContentKeys(raw, ['item', 'shops', 'enabled']) || !contentObject(raw.item)) throw new ItemContentError('invalid_content', 400, ['物品结构不正确或含未知字段。']);
  const it = raw.item, key = it.key;
  if (!exactContentKeys(it, ITEM_CONTENT_FIELDS)) errors.push('此物含专用规则或未知字段，本批仅支持普通物品。');
  if (typeof key !== 'string' || key.length < 1 || key.length > 40 || key.trim() !== key || !/^[\p{L}\p{N}·（）() _-]+$/u.test(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) errors.push('物品名须为1–40字的中文、字母、数字或常用名称符号。');
  if (typeof it.type !== 'string' || !['weapon', 'use', 'mat'].includes(it.type)) errors.push('物品类型无效。');
  if (typeof it.desc !== 'string' || !it.desc.trim() || it.desc.length > 2000 || /[\u0000-\u0008\u000b-\u001f]/.test(it.desc)) errors.push('说明须为1–2000字，不能含控制字符。');
  if (it.grade !== undefined && (typeof it.grade !== 'string' || !['mortal', 'low', 'mid'].includes(it.grade))) errors.push('品阶无效。');
  if (it.slot !== undefined && (typeof it.slot !== 'string' || !['weapon', 'armor', 'accessory', 'treasure'].includes(it.slot))) errors.push('装备槽无效。');
  for (const field of numeric) { const v = it[field]; if (v !== undefined && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > 1_000_000)) errors.push(field + '须为0–1000000的整数。'); }
  const positive = (field: string) => typeof it[field] === 'number' && Number(it[field]) > 0;
  if (it.type === 'use') {
    if (it.slot !== undefined || ['atk', 'def', 'res', 'mpBonus'].some(positive)) errors.push('恢复品不能同时作为装备。');
    if (!['heal', 'mp', 'food'].some(positive)) errors.push('普通恢复品至少填写一种恢复值。');
  } else {
    if (['heal', 'mp', 'food'].some(positive)) errors.push('材料和装备不能填写恢复值。');
    if (it.type === 'weapon' && it.slot !== undefined && it.slot !== 'weapon') errors.push('兵器只能放入兵器槽。');
    if (it.type === 'mat' && it.slot === 'weapon') errors.push('兵器请使用兵器类型。');
    if (it.type === 'mat' && it.slot === undefined && ['atk', 'def', 'res', 'mpBonus'].some(positive)) errors.push('装备加值需要指定装备槽。');
    if (positive('def') && it.slot !== 'armor') errors.push('本批防御加值只支持护具槽；饰品防御使用专用规则。');
    if (positive('mpBonus') && it.slot === undefined) errors.push('战斗灵力加值需要显式指定装备槽。');
  }
  const exists = typeof key === 'string' && Object.hasOwn(ctx.items, key);
  if (originalKey === null) { if (exists) errors.push('物品名已存在；复制时请使用新名字。'); }
  else if (typeof originalKey !== 'string' || originalKey !== key || !exists) errors.push('编辑已有物品时不能改名。');
  if (exists && originalKey === key) {
    const old = ctx.items[key as string]!;
    if (!ordinaryItem(old)) errors.push('专用规则物品暂为只读。');
    if (old.type !== it.type || old.slot !== it.slot) errors.push('已有物品的类型和装备槽不能改变，以保护旧存档。');
  }
  if (typeof raw.enabled !== 'boolean') errors.push('上架状态无效。');
  if (typeof key === 'string' && Object.hasOwn(ctx.baseItems, key) && raw.enabled !== true) errors.push('内置物品本批不支持下架。');
  if (!Array.isArray(raw.shops) || raw.shops.length > 20 || raw.shops.some(s => typeof s !== 'string' || !ctx.shopIds.includes(s)) || new Set(raw.shops).size !== raw.shops.length) errors.push('请选择有效的普通商店，不可重复。');
  if ((Array.isArray(raw.shops) && raw.shops.length > 0 || typeof key === 'string' && ctx.originalShopGoods.includes(key)) && !positive('price')) errors.push('在售物品必须有大于0的价格。');
  if (errors.length) throw new ItemContentError('invalid_content', 400, errors);
  return structuredClone(raw) as unknown as ItemContentEntry;
}
export function itemContentPreview(entry: ItemContentEntry, before?: ItemDef) {
  const changes = ITEM_CONTENT_FIELDS.filter(k => before?.[k] !== entry.item[k]).map(field => ({ field, before: before?.[field] ?? null, after: entry.item[field] ?? null }));
  const labels: Record<string, string> = { atk: '攻击', def: '防御', res: '法抗', mpBonus: '战斗灵力', heal: '恢复气血', mp: '恢复灵力', food: '食物恢复' };
  const values = entry.item as unknown as Record<string, unknown>;
  return { changes, effect: Object.entries(labels).filter(([k]) => Number(values[k] ?? 0) > 0).map(([k, label]) => label + ' ' + values[k]).join('；') || '材料，无直接使用效果', notices: ['物品名是存档标识，发布后不能改名。', '恢复数值为标称值，实际收益由现有服务端规则结算。', '下架或回退不删除玩家已持有的物品。'] };
}
