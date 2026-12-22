import type { ItemDef } from '../types.ts';

/**
 * Personal alchemy catalogue. Fixed recipes, no AI, no new currency, no second `use` rule.
 *
 * ALC-02-A: eight recipes (two B01 entry recipes + six new ones) in four uses. The two B01 entry recipes are kept
 * byte-for-byte (ids, materials, free teaching) so old saves and receipts stay valid. Every product is consumed by an
 * existing rule:
 *   heal / qi        -> `use` with `ItemDef.heal` / `ItemDef.mp` (recovery-view.ts, actions/use.ts)
 *   breakthrough     -> the `gate:'qi'` mortal pill (use.ts)
 *   cultivate        -> the realm-pill cultivation effect (breakthrough.ts)
 *
 * Deliberately NOT produced here: the ten contribution-limited realm pills (data/sect-shop-limits.ts) and golden
 * pills. Materials-for-pill must not open a side door around the C2-36 limit (world-data.ts validates the same rule
 * for the sect exchange). ALC-02-C kept that door shut: the sect pill rooms below fire only plain recovery pills, and the
 * catalogue self-check refuses any recipe whose product is a limited SKU.
 *
 * ALC-02-B: success rate, mastery, fine quality, total loss on failure and the per-day cap of the mid-grade recipe.
 * The first batch of ANY recipe (entry recipes included) is a coin flip and never fine; success rates are not shown to the player.
 * Fine quality exists only where the product is a plain recovery pill: it is a separate item whose `heal` / `mp`
 * is 1.5x the base, so the effect still goes through recoveryOf / use. Realm pills are looked up by name in
 * REALM_PILLS and never come out fine.
 */
export type AlchemyUse = 'heal' | 'qi' | 'cultivate' | 'breakthrough';
export const ALCHEMY_USE_LABEL: Readonly<Record<AlchemyUse, string>> = Object.freeze({
  heal: '疗伤', qi: '回气', cultivate: '修炼', breakthrough: '突破'
});

export interface AlchemyRecipeDef {
  readonly id: string;
  /** Product item name; must be an ITEMS key. */
  readonly name: string;
  readonly use: AlchemyUse;
  readonly materials: readonly { readonly name: string; readonly n: number }[];
  /** Where each material really comes from (shown to the player). */
  readonly sources: readonly string[];
  /** Teaching conditions. Absent = free entry recipe (B01). `minRealm` is a Qi layer, 0 = mortals may learn. */
  readonly learn?: { readonly minRealm: number; readonly requires: string };
  /** Furnace fee per craft in lower-grade spirit stones. Absent = free (B01). */
  readonly fee?: number;
  /** Base success percent from the second batch on. Absent = never fails after the first batch (the B01 entry recipes). */
  readonly rate?: number;
  /** Successful batches per real day. Absent = unlimited. Failures do not use it up (they already cost materials and fee). */
  readonly dailyCap?: number;
}

/** Mastery = batches fired (success or failure) of one recipe. Tiers only ever add to the base rate. */
export interface AlchemyMasteryTier { readonly name: string; readonly from: number; readonly rateBonus: number; readonly fineChance: number }
export const ALCHEMY_MASTERY = Object.freeze({
  max: 9999,
  tiers: Object.freeze([
    { name: '生疏', from: 0, rateBonus: 0, fineChance: 0 },
    { name: '熟练', from: 5, rateBonus: 8, fineChance: 10 },
    { name: '精通', from: 15, rateBonus: 15, fineChance: 25 }
  ] as readonly AlchemyMasteryTier[]),
  /** Success percent of the first batch of any recipe (never higher than this, whatever the recipe's own rate). A failed batch burns every material and the furnace fee. */
  firstBatchRate: 50,
  finePrefix: '精炼'
});

/** New pills with a recovery effect. Effects are plain `heal` / `mp` fields; no new rule is introduced. */
export const ALCHEMY_ITEMS: Record<string, ItemDef> = {
  '金疮散': { key: '金疮散', type: 'use', heal: 70, price: 45, desc: '药粉敷服皆可，血止得快。' },
  '回春丹': { key: '回春丹', type: 'use', heal: 130, price: 85, desc: '回春药铺的看家丹，皮肉筋骨都顾得上。' },
  '凝神散': { key: '凝神散', type: 'use', mp: 50, price: 70, desc: '清苦入喉，散乱的气一点点收拢。' },
  '回灵丹': { key: '回灵丹', type: 'use', mp: 90, price: 140, desc: '丹田里像添了一捧温火。' },
  /* Fine quality (ALC-02-B): 1.5x the base heal / mp and price, rounded. The numbers are pinned against the base items by tests. */
  '精炼疗伤丹': { key: '精炼疗伤丹', type: 'use', heal: 60, price: 45, desc: '火候稳，药力足，比寻常疗伤丹多撑一口气。' },
  '精炼聚气散': { key: '精炼聚气散', type: 'use', mp: 45, price: 75, desc: '研得细，涩味淡了些，入腹暖得更久。' },
  '精炼金疮散': { key: '精炼金疮散', type: 'use', heal: 105, price: 68, desc: '药粉匀净，敷上去几乎不疼。' },
  '精炼回春丹': { key: '精炼回春丹', type: 'use', heal: 195, price: 128, desc: '丹面温润如玉，回春药铺也难得一见。' },
  '精炼凝神散': { key: '精炼凝神散', type: 'use', mp: 75, price: 105, desc: '入喉一线清凉，散乱的气很快归了位。' },
  '精炼回灵丹': { key: '精炼回灵丹', type: 'use', mp: 135, price: 210, desc: '丹田里的那捧火烧得又稳又旺。' }
};

/**
 * ALC-02-C: the pills the sect pill rooms fire. A separate table from ALCHEMY_ITEMS on purpose: the town alchemist's catalogue (ALCHEMY.recipes
 * and ALCHEMY_ITEMS) stays exactly what ALC-02-A/B pinned, and world-data merges both. One higher-grade pill per sect plus its fine quality
 * (1.5x, pinned by the catalogue check). Plain `heal` / `mp` effects only; none of them is a contribution-limited realm pill.
 */
export const ALCHEMY_SECT_ITEMS: Record<string, ItemDef> = {
  '养元丹': { key: '养元丹', type: 'use', heal: 180, price: 85, desc: '青云丹房的看家丹，药园的灵草配药谷的雾隐草，火候压得很稳。' },
  '淬锋散': { key: '淬锋散', type: 'use', mp: 150, price: 140, desc: '苍灵剑宗丹房的方子，灵矿砂淬过一遍，入喉像剑锋划过，灵力随之一清。' },
  '九转回元丹': { key: '九转回元丹', type: 'use', heal: 260, price: 130, desc: '丹霞谷丹房的压箱底，药气九转，伤得再重也能吊回一口元气。' },
  '精炼养元丹': { key: '精炼养元丹', type: 'use', heal: 270, price: 128, desc: '丹色沉如凝脂，比寻常养元丹多出整整一截药力。' },
  '精炼淬锋散': { key: '精炼淬锋散', type: 'use', mp: 225, price: 210, desc: '粉末细得近乎无声，入喉之后灵力一路清到底。' },
  '精炼九转回元丹': { key: '精炼九转回元丹', type: 'use', heal: 390, price: 195, desc: '九转火候一丝不差，丹成时满室药香三日不散。' }
};

const RECIPES: readonly AlchemyRecipeDef[] = [
  /* ---- B01 entry recipes: unchanged ---- */
  { id: 'healing', name: '疗伤丹', use: 'heal',
    materials: [{ name: '灵芝草', n: 2 }],
    sources: ['灵芝草：望云坡探索；青云竹林、青云松林细搜也能找到。'] },
  { id: 'breath', name: '聚气散', use: 'qi',
    materials: [{ name: '灵芝草', n: 3 }, { name: '蛇胆', n: 1 }],
    sources: ['灵芝草：望云坡探索或柳溪田埂探索。', '蛇胆：战胜石阶青蛇后取得。'] },

  /* ---- ALC-02-A ---- */
  { id: 'wound', name: '金疮散', use: 'heal',
    materials: [{ name: '灵芝草', n: 2 }, { name: '蛇胆', n: 2 }],
    sources: ['灵芝草：望云坡探索；青云竹林、青云松林细搜也能找到。', '蛇胆：战胜石阶青蛇、竹林青蛇或旧渡水蛇后取得。'],
    learn: { minRealm: 2, requires: 'healing' }, fee: 3, rate: 90 },
  { id: 'rebirth', name: '回春丹', use: 'heal',
    materials: [{ name: '灵芝草', n: 3 }, { name: '熊胆', n: 1 }],
    sources: ['灵芝草：望云坡探索或柳溪田埂探索。', '熊胆：战胜苍岭岩熊，或在黑水泽深处探索时翻到。'],
    learn: { minRealm: 5, requires: 'wound' }, fee: 6, rate: 85 },
  { id: 'focus', name: '凝神散', use: 'qi',
    materials: [{ name: '灵芝草', n: 3 }, { name: '磷火珠', n: 1 }],
    sources: ['灵芝草：望云坡探索或柳溪田埂探索。', '磷火珠：黑水泽击散雾中鬼火后取得，或在泽边林间探索时拾到。'],
    learn: { minRealm: 3, requires: 'breath' }, fee: 4, rate: 90 },
  { id: 'spirit', name: '回灵丹', use: 'qi',
    materials: [{ name: '泽灵苔', n: 2 }, { name: '熊胆', n: 1 }, { name: '灵芝草', n: 2 }],
    sources: ['泽灵苔：黑水泽击败泽地水蛭、毒瘴蟾后取得，或在芦苇丛探索时撕得。', '熊胆：战胜苍岭岩熊，或在黑水泽深处探索时翻到。', '灵芝草：望云坡探索或柳溪田埂探索。'],
    learn: { minRealm: 6, requires: 'focus' }, fee: 8, rate: 80 },
  { id: 'guide', name: '引气丹', use: 'breakthrough',
    materials: [{ name: '灵芝草', n: 3 }, { name: '蛇胆', n: 3 }],
    sources: ['灵芝草：望云坡探索；青云竹林、青云松林细搜也能找到。', '蛇胆：战胜石阶青蛇、竹林青蛇或旧渡水蛇后取得。'],
    learn: { minRealm: 0, requires: 'healing' }, fee: 10, rate: 85 },
  /* The mid-grade insight / clear pills were dropped (2026-10-22, evidence ALC-02-PACING): they only work at Qi 9, where nothing
     reads ganwu or the inner demon any more, so a recipe for them would charge materials for no effect. */
  { id: 'gather_mid', name: '中品聚灵丹', use: 'cultivate',
    materials: [{ name: '泽灵苔', n: 2 }, { name: '熊胆', n: 1 }, { name: '灵芝草', n: 2 }],
    sources: ['泽灵苔：黑水泽击败泽地水蛭、毒瘴蟾后取得，或在芦苇丛探索时撕得。', '熊胆：战胜苍岭岩熊，或在黑水泽深处探索时翻到。', '灵芝草：望云坡探索或柳溪田埂探索。'],
    learn: { minRealm: 8, requires: 'focus' }, fee: 12, rate: 75, dailyCap: 1 },
  /* E68: alternate inputs, existing products and existing LGE_ALCHEMY gate. */
  { id: 'orchid_breath', name: '聚气散', use: 'qi', materials: [{ name: '紫玉兰', n: 1 }],
    sources: ['紫玉兰：山林奇遇「瘴气毒雾」，冒险采花可能取得。'],
    learn: { minRealm: 0, requires: 'breath' }, fee: 3, rate: 85 },
  { id: 'snake_healing', name: '疗伤丹', use: 'heal', materials: [{ name: '蛇卵', n: 1 }],
    sources: ['蛇卵：山下奇遇「蛇窟」，火攻取卵可能取得。'],
    learn: { minRealm: 0, requires: 'healing' }, fee: 3, rate: 85 },
  { id: 'blood_wound', name: '金疮散', use: 'heal', materials: [{ name: '血参', n: 1 }],
    sources: ['血参：望云坡奇遇「药圃人家」可能取得。'],
    learn: { minRealm: 2, requires: 'wound' }, fee: 3, rate: 85 },
  /* E69: no earlier access to the existing recovery effect. */
  { id: 'ape_rebirth', name: '回春丹', use: 'heal', materials: [{ name: '石猿心', n: 1 }, { name: '灵芝草', n: 2 }],
    sources: ['石猿心：青云山门战胜守山石猿取得。', '灵芝草：望云坡探索取得。'],
    learn: { minRealm: 5, requires: 'rebirth' }, fee: 6, rate: 85 }
];

/**
 * ALC-02-C: recipes the sect pill rooms teach and fire. Which sect offers which is configuration (`SectConfig.alchemy.recipes` in the sect
 * files), not a branch in the rules, and the town alchemist never sees these. Each asks for a town recipe first, so a disciple has to learn
 * the basics from 陈药师 before the sect room teaches the better pill. `基础灵草` is the sect garden duty's own herb and has no listed price: the cost check counts it as free, so these recipes must pay for themselves in the other materials and the furnace fee.
 */
export const ALCHEMY_SECT_RECIPES: readonly AlchemyRecipeDef[] = [
  { id: 'yangyuan', name: '养元丹', use: 'heal',
    materials: [{ name: '基础灵草', n: 4 }, { name: '雾隐草', n: 1 }],
    sources: ['基础灵草：在本宗药园做药园照料，或在药谷幻境采集、击败药童残傀取得。', '雾隐草：药谷幻境采集，或击败雾生藤妖取得。'],
    learn: { minRealm: 6, requires: 'rebirth' }, fee: 32, rate: 80, dailyCap: 2 },
  { id: 'cuifeng', name: '淬锋散', use: 'qi',
    materials: [{ name: '灵矿砂', n: 2 }, { name: '山魈骨', n: 1 }, { name: '基础灵草', n: 2 }],
    sources: ['灵矿砂：在云集的废货栈细搜时翻到，或在旧矿坑击败穿岩铁甲兽、岩缝毒蜈取得。', '山魈骨：击败试炼台的云雾山魈，或在试炼台边探索时拾到。', '基础灵草：在本宗药园做药园照料，或在药谷幻境采集取得。'],
    learn: { minRealm: 6, requires: 'spirit' }, fee: 14, rate: 75, dailyCap: 2 },
  { id: 'huiyuan', name: '九转回元丹', use: 'heal',
    materials: [{ name: '雾隐草', n: 1 }, { name: '泽灵苔', n: 1 }, { name: '基础灵草', n: 3 }],
    sources: ['雾隐草：药谷幻境采集，或击败雾生藤妖取得。', '泽灵苔：黑水泽击败泽地水蛭、毒瘴蟾后取得，或在芦苇丛探索时撕得。', '基础灵草：在本宗药园做药园照料，或在药谷幻境采集取得。'],
    learn: { minRealm: 7, requires: 'rebirth' }, fee: 26, rate: 70, dailyCap: 1 }
];

/** `revision` stays 'basic-1': request proofs and stored receipts of the two entry recipes remain valid across the upgrade. */
export const ALCHEMY = {
  revision: 'basic-1', npcId: 'chenyaoshi', loc: 'yaopu', receiptLimit: 32,
  recipes: RECIPES
} as const;
