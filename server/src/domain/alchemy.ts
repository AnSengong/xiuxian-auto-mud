import type { Action, GameEvent, GameState, Player } from './types.ts';
import type { AlchemyView } from '../shared/alchemy-view.ts';
import { ALCHEMY, ALCHEMY_ITEMS, ALCHEMY_MASTERY, ALCHEMY_SECT_ITEMS, ALCHEMY_SECT_RECIPES, ALCHEMY_USE_LABEL, type AlchemyMasteryTier, type AlchemyRecipeDef, type AlchemyUse } from './data/alchemy.ts';
import { ITEMS } from './world-data.ts';
import { limitedPillSku } from './data/sect-shop-limits.ts';
import { sellPriceOf } from './data/item-slots.ts';
import { SECTS, type SectConfig } from './data/sects.ts';
import { addItem, itemCount, removeItem } from './store.ts';
import { npcPresent, realDayOf } from './sect-economy.ts';
import { selectedSectId } from './sect-account.ts';
import { sectClosedRefusal, sectRankOf } from './sect-membership.ts';
import { npcDefOf } from './npc-registry.ts';
import { hiddenAsleep } from './npc-schedule.ts';
import { recoveryOf } from './recovery-view.ts';
import { meetsQiRequirement } from './cultivation/stage-access.ts';
import { ruleSeed } from './realm-records.ts';

interface Receipt { seq: number; type: 'alchemy_learn' | 'alchemy_craft'; recipe: string; text: string }
export interface AlchemyRecord {
  v: 1; seq: number; learned: string[]; receipts: Receipt[];
  /** ALC-02-B, optional so B01 / ALC-02-A records stay valid: batches fired per recipe (success or failure). */
  mastery?: Record<string, number>;
  /** ALC-02-B: successful batches of day-capped recipes on one real day. */
  daily?: { day: number; made: Record<string, number> };
}
/** Town recipes first, then the sect-room recipes (ALC-02-C); the order is the teaching order the catalogue check relies on. */
const allRecipes = (): AlchemyRecipeDef[] => [...ALCHEMY.recipes, ...ALCHEMY_SECT_RECIPES];
const ALL_ITEMS = { ...ALCHEMY_ITEMS, ...ALCHEMY_SECT_ITEMS };
const recipeOf = (id: string): AlchemyRecipeDef | undefined => ALCHEMY.recipes.find(r => r.id === id) ?? ALCHEMY_SECT_RECIPES.find(r => r.id === id);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const LAYER = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** Invalid old saves fail closed and are preserved. No implicit migration grants recipes. */
export function alchemyRecord(p: Player): AlchemyRecord | null {
  const r = p.flags.alchemy;
  if (r === undefined) return { v: 1, seq: 0, learned: [], receipts: [] };
  if (!isObject(r) || r.v !== 1 || !Number.isSafeInteger(r.seq) || (r.seq as number) < 0
      || !Array.isArray(r.learned) || r.learned.length > ALCHEMY.recipes.length + ALCHEMY_SECT_RECIPES.length
      || r.learned.some(x => typeof x !== 'string' || !recipeOf(x)) || new Set(r.learned).size !== r.learned.length
      || !Array.isArray(r.receipts) || r.receipts.length !== Math.min(r.seq as number, ALCHEMY.receiptLimit)) return null;
  for (let i = 0; i < r.receipts.length; i++) {
    const x = r.receipts[i];
    if (!isObject(x) || x.seq !== (r.seq as number) - r.receipts.length + i
        || !['alchemy_learn', 'alchemy_craft'].includes(String(x.type))
        || typeof x.recipe !== 'string' || !recipeOf(x.recipe) || typeof x.text !== 'string' || x.text.length > 240) return null;
  }
  if (r.mastery !== undefined) {
    if (!isObject(r.mastery)) return null;
    for (const [id, n] of Object.entries(r.mastery)) {
      if (!recipeOf(id) || !Number.isSafeInteger(n) || (n as number) < 1 || (n as number) > ALCHEMY_MASTERY.max) return null;
    }
  }
  if (r.daily !== undefined) {
    const d = r.daily;
    if (!isObject(d) || !Number.isSafeInteger(d.day) || (d.day as number) < 0 || !isObject(d.made)) return null;
    for (const [id, n] of Object.entries(d.made)) {
      const cap = recipeOf(id)?.dailyCap;
      if (!cap || !Number.isSafeInteger(n) || (n as number) < 1 || (n as number) > cap) return null;
    }
  }
  return r as unknown as AlchemyRecord;
}

/* ---- mastery, success and quality: rules only, no AI ---- */
const masteryOf = (record: AlchemyRecord, id: string): number => record.mastery?.[id] ?? 0;
function tierOf(batches: number): AlchemyMasteryTier {
  let tier = ALCHEMY_MASTERY.tiers[0]!;
  for (const t of ALCHEMY_MASTERY.tiers) if (batches >= t.from) tier = t;
  return tier;
}
/**
 * The first batch of ANY recipe is capped at ALCHEMY_MASTERY.firstBatchRate. From the second batch the recipe's own rate plus
 * the mastery bonus applies; entry recipes (no rate) never fail after their first batch.
 */
export function alchemySuccessRate(recipe: AlchemyRecipeDef, batches: number): number {
  const rate = recipe.rate === undefined ? 100 : Math.min(100, recipe.rate + tierOf(batches).rateBonus);
  return batches === 0 ? Math.min(ALCHEMY_MASTERY.firstBatchRate, rate) : rate;
}
const fineNameOf = (recipe: AlchemyRecipeDef): string | null => {
  const name = ALCHEMY_MASTERY.finePrefix + recipe.name;
  return Object.hasOwn(ALL_ITEMS, name) ? name : null;
};
const fineChanceOf = (recipe: AlchemyRecipeDef, batches: number): number => fineNameOf(recipe) ? tierOf(batches).fineChance : 0;
/**
 * One draw pair per committed batch, derived only from persisted owner, recipe and sequence number (the convention of
 * breakthrough.ts `attemptRoll`). A replayed or restarted request has the same sequence number and a stored receipt, so
 * it never reaches this function twice; a refused request consumes no sequence number and shows no outcome.
 */
export function alchemyDraws(owner: string, recipeId: string, seq: number): [number, number] {
  let a = ruleSeed(`${owner}:alchemy:${recipeId}:${seq}:${ALCHEMY.revision}`);
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return [next(), next()];
}
function dailyMade(record: AlchemyRecord, recipe: AlchemyRecipeDef, day: number): number {
  return record.daily && record.daily.day === day ? record.daily.made[recipe.id] ?? 0 : 0;
}

/**
 * ALC-02-C: who teaches and fires a recipe. The town alchemist keeps exactly the ALC-02-A/B recipes (so his list, texts and
 * credentials stay as they were); a sect pill room offers exactly the sect-room recipes its `SectConfig.alchemy` lists, on
 * the sect's own pill location and pill-vendor role. Read from `SECTS` on every call, so a sect registered later is picked up
 * and nothing here names a sect.
 */
export interface AlchemyProvider { kind: 'town' | 'sect'; npcId: string; loc: string; recipes: readonly AlchemyRecipeDef[]; sect?: SectConfig }
export function alchemyProviders(): AlchemyProvider[] {
  const sects = Object.values(SECTS).filter(c => c.alchemy);
  return [
    { kind: 'town', npcId: ALCHEMY.npcId, loc: ALCHEMY.loc, recipes: ALCHEMY.recipes },
    ...sects.map((c): AlchemyProvider => ({ kind: 'sect', npcId: c.roles.pillVendor, loc: c.departments.pills, recipes: c.alchemy!.recipes.flatMap(id => ALCHEMY_SECT_RECIPES.find(r => r.id === id) ?? []), sect: c }))
  ];
}
const providerOf = (npcId: string): AlchemyProvider | undefined => alchemyProviders().find(x => x.npcId === npcId);
const providerAt = (loc: string): AlchemyProvider | undefined => alchemyProviders().find(x => x.loc === loc);
const teacherName = (s: GameState, prov: AlchemyProvider): string => prov.kind === 'town' ? '陈药师' : npcDefOf(s.world, prov.npcId)?.name ?? '丹房管事';

function venueRefusal(s: GameState, prov: AlchemyProvider): string {
  if (!s.alchemyEnabled) return '个人炼丹尚未开放。';
  const p = s.player, name = teacherName(s, prov);
  if (prov.kind === 'town') {
    if (p.loc !== ALCHEMY.loc) return '请先到回春药铺借炉。';
    if (!npcPresent(s, ALCHEMY.npcId) || s.world.npc[ALCHEMY.npcId]?.departed) return '陈药师不在铺中，回来后再借炉。';
    if (hiddenAsleep(s.world, p, ALCHEMY.npcId)) return '陈药师睡下了，请先敲门，或白天再来借炉。';
    return '';
  }
  const sect = prov.sect!;
  if (p.loc !== prov.loc) return '请先到' + sect.name + '丹房借炉。';
  const closed = sectClosedRefusal(sect);
  if (closed) return closed;
  // The furnace is lent to the sect's own disciples only: the same membership test as the pill exchange, no implicit second sect.
  if (selectedSectId(p) !== sect.id || !sectRankOf(p)) return '丹房的炉只借给' + sect.name + '弟子。';
  if (!npcPresent(s, prov.npcId) || s.world.npc[prov.npcId]?.departed) return name + '不在丹房，回来后再借炉。';
  if (hiddenAsleep(s.world, p, prov.npcId)) return name + '睡下了，请先敲门，或白天再来借炉。';
  return '';
}
/** Teaching conditions of the expansion recipes; the two B01 entry recipes carry none. Checked only when learning. */
function learnRefusal(p: Player, recipe: AlchemyRecipeDef, record: AlchemyRecord): string {
  const need = recipe.learn;
  if (!need) return '';
  if (!meetsQiRequirement(p, need.minRealm)) return '修为未到，须炼气' + LAYER[need.minRealm] + '层以上才能请教这张丹方。';
  if (!record.learned.includes(need.requires)) return '先学会《' + recipeOf(need.requires)!.name + '》丹方。';
  return '';
}
function craftRefusal(s: GameState, prov: AlchemyProvider, recipe: AlchemyRecipeDef, record: AlchemyRecord): string {
  const p = s.player;
  if (!record.learned.includes(recipe.id)) return '先向' + teacherName(s, prov) + '学会这张丹方。';
  if (recipe.dailyCap) {
    const day = realDayOf(s);
    if (day === undefined) return '服务端时间暂不可用，稍后再来。';
    if (dailyMade(record, recipe, day) >= recipe.dailyCap) return '今天' + recipe.name + '已经炼成' + recipe.dailyCap + '炉了，明天再来。';
  }
  const missing = recipe.materials.filter(m => itemCount(p, m.name) < m.n);
  if (missing.length) return '材料不足：' + missing.map(m => m.name + '还差' + (m.n - itemCount(p, m.name))).join('、') + '。';
  const fee = recipe.fee ?? 0;
  if (!Number.isSafeInteger(p.stones) || p.stones < fee) return '灵石不足：借炉要' + fee + '灵石。';
  return '';
}
function proof(p: Player, seq: number): string { return JSON.stringify({ owner: p.id, seq, revision: ALCHEMY.revision }); }
function consumeText(recipe: AlchemyRecipeDef): string {
  return [...recipe.materials.map(m => m.name + '×' + m.n), ...(recipe.fee ? ['灵石×' + recipe.fee] : [])].join('、');
}
function learnHint(recipe: AlchemyRecipeDef): string {
  const need = recipe.learn;
  if (!need) return '';
  return '传授条件：' + (need.minRealm > 0 ? '炼气' + LAYER[need.minRealm] + '层以上，' : '') + '须先学会《' + recipeOf(need.requires)!.name + '》。';
}
function effectText(p: Player, recipe: AlchemyRecipeDef, record: AlchemyRecord | null): string {
  const tag = '【' + ALCHEMY_USE_LABEL[recipe.use] + '】';
  const recovery = recoveryOf(p, recipe.name);
  let text: string;
  if (recovery) text = tag + '服用恢复：' + recovery.effect + '（不超过上限）。';
  else {
    const def = ITEMS[recipe.name];
    const gate = def?.realmPill ? '炼气' + LAYER[def.realmPill.minRealm] + '层以上、筑基之前才能服用。' : '';
    text = tag + (def?.desc ?? '服用药效以物品说明为准。') + gate;
  }
  const batches = record ? masteryOf(record, recipe.id) : 0, tier = tierOf(batches);
  const next = ALCHEMY_MASTERY.tiers.find(t => t.from > batches);
  // The success rate is deliberately not shown; the confirmation box only warns that a batch can fail.
  const parts: string[] = [];
  if (fineNameOf(recipe)) parts.push('精炼率 ' + fineChanceOf(recipe, batches) + '%');
  parts.push('熟练：' + tier.name + '（已炼' + batches + '炉' + (next ? '，再炼' + (next.from - batches) + '炉升' + next.name : '') + '）');
  if (recipe.dailyCap) parts.push('每日限成' + recipe.dailyCap + '炉');
  return text + parts.join('；') + '。';
}

const TOWN_NOTICE = '陈药师免费传授疗伤丹、聚气散两张入门丹方，其余丹方要看修为和已学的前置丹方。开炉有失手的可能，失手则材料与借炉灵石都烧废；每张丹方的头一炉最难。炼得越多火候越熟，回复类丹药还有机会炼出精炼品。';
const sectNotice = (sect: SectConfig): string => sect.name + '丹房只把炉借给本宗弟子，传授的是本宗的丹方；这些丹方都要先向回春药铺的陈药师学会前置丹方。'
  + '开炉有失手的可能，失手则材料与借炉灵石都烧废；每张丹方的头一炉最难，每日也只能成炉有限。丹房的贡献兑换另算，炼丹不占也不抵贡献。';

export function alchemyView(s: GameState): AlchemyView | null {
  const prov = providerAt(s.player.loc);
  if (!s.alchemyEnabled || !prov) return null;
  const record = alchemyRecord(s.player);
  const unavailable = venueRefusal(s, prov) || (!record ? '丹方记录异常，请联系管理员检查存档。' : '')
    || (record!.seq >= Number.MAX_SAFE_INTEGER ? '炼丹记录已达上限。' : '')
    || (s.player.hp <= 0 ? '伤重未愈，先养伤。' : '')
    || (s.player.flags.journey || s.player.flags.battle || s.player.flags.secretRealm?.run ? '先结束当前行动，再来借炉。' : '');
  return {
    npcId: prov.npcId, title: prov.kind === 'town' ? '借炉炼丹' : '丹房借炉',
    notice: prov.kind === 'town' ? TOWN_NOTICE : sectNotice(prov.sect!),
    recipes: prov.recipes.map(r => {
      const learned = record?.learned.includes(r.id) ?? false;
      const reason = unavailable || (learned ? craftRefusal(s, prov, r, record!) : learnRefusal(s.player, r, record!));
      return { id: r.id, name: r.name, effect: effectText(s.player, r, record), learned,
        cost: r.materials.map(m => m.name + '×' + m.n + '（持有' + itemCount(s.player, m.name) + '）').join('、')
          + (r.fee ? '、灵石×' + r.fee + '（持有' + s.player.stones + '）' : ''),
        sources: [...r.sources, ...(learned || !r.learn ? [] : [learnHint(r)])], reason,
        action: reason ? null : { type: learned ? 'alchemy_craft' : 'alchemy_learn', id: prov.npcId, name: r.id, text: proof(s.player, record!.seq) },
      };
    }),
    lastReceipt: record?.receipts.at(-1)?.text ?? null,
  };
}

export function doAlchemy(s: GameState, events: GameEvent[], a: Action): void {
  const p = s.player;
  const say = (text: string, replay = false) => events.push({ t: 'sys', text, actor: p.id, loc: p.loc, audience: 'self', ...(replay ? { presentation: true } : {}) } as GameEvent);
  if (!s.alchemyEnabled) { say('个人炼丹尚未开放。'); return; }
  let request: unknown;
  try { request = JSON.parse(a.text ?? ''); } catch { say('丹方凭据无效，请刷新后重试。'); return; }
  const r = alchemyRecord(p), recipe = recipeOf(a.name ?? ''), prov = providerOf(a.id ?? '');
  // A recipe is only ever taught and fired by the provider that offers it: a sect recipe asked of the town alchemist (or another sect) is an invalid credential.
  if (!r || !recipe || !prov || !prov.recipes.includes(recipe) || !isObject(request) || request.owner !== p.id
      || request.revision !== ALCHEMY.revision || !Number.isSafeInteger(request.seq) || (request.seq as number) < 0) {
    say('丹方凭据或记录无效，请刷新后重试。'); return;
  }
  const old = r.receipts.find(x => x.seq === request.seq);
  if (old) {
    say(old.type === a.type && old.recipe === recipe.id ? old.text : '这份凭据已用于另一项操作，请刷新丹方。', true); return;
  }
  // Monotonic sequence survives receipt eviction: an old request can never become a new craft.
  if (request.seq !== r.seq || r.seq >= Number.MAX_SAFE_INTEGER) { say('这份丹方凭据已过期，请刷新；本次未扣材料。'); return; }
  const refusal = venueRefusal(s, prov);
  if (refusal) { say(refusal); return; }
  const kind = a.type === 'alchemy_learn' ? 'alchemy_learn' : 'alchemy_craft';
  let text: string;
  let mastery = r.mastery, daily = r.daily;
  if (kind === 'alchemy_learn') {
    if (r.learned.includes(recipe.id)) { say('你已经学会这张丹方。'); return; }
    const notYet = learnRefusal(p, recipe, r);
    if (notYet) { say(notYet); return; }
    text = teacherName(s, prov) + '传授了' + recipe.name + '丹方，你记下药材与火候。';
  } else {
    const refusal = craftRefusal(s, prov, recipe, r);
    if (refusal) { say(refusal); return; }
    // The only draw of this batch. Outcome and mastery are decided from it before anything is written.
    const batches = masteryOf(r, recipe.id), before = tierOf(batches);
    const [successDraw, fineDraw] = alchemyDraws(p.id, recipe.id, r.seq);
    const ok = successDraw * 100 < alchemySuccessRate(recipe, batches);
    const fine = ok && fineDraw * 100 < fineChanceOf(recipe, batches) ? fineNameOf(recipe) : null;
    for (const m of recipe.materials) {
      if (!removeItem(p, m.name, m.n)) throw new Error('alchemy_inventory_changed');
    }
    if (recipe.fee) p.stones -= recipe.fee;
    // A failed batch gives nothing back: materials and furnace fee are both gone.
    if (ok) addItem(p, fine ?? recipe.name);
    const after = Math.min(ALCHEMY_MASTERY.max, batches + 1), now = tierOf(after);
    mastery = { ...(r.mastery ?? {}), [recipe.id]: after };
    if (ok && recipe.dailyCap) {
      const day = realDayOf(s)!;   // craftRefusal already refused a capped recipe when the clock is unavailable
      daily = { day, made: { ...(r.daily?.day === day ? r.daily.made : {}), [recipe.id]: dailyMade(r, recipe, day) + 1 } };
    }
    const tierUp = now.name !== before.name ? '火候更熟了：' + before.name + '→' + now.name + '。' : '';
    text = ok
      ? '你借炉炼成' + (fine ?? recipe.name) + '×1（' + (fine ? '精炼' : '普通') + '）。消耗：' + consumeText(recipe) + '。'
        + (fine ? '火候正好，药力比寻常足了一截。' : '') + tierUp
      : '这一炉没有成丹：火候失了手，' + recipe.name + '未成，投入的' + consumeText(recipe) + '都烧废了。' + tierUp;
  }
  const receipt: Receipt = { seq: r.seq, type: kind, recipe: recipe.id, text };
  p.flags.alchemy = { v: 1, seq: r.seq + 1, learned: kind === 'alchemy_learn' ? [...r.learned, recipe.id] : [...r.learned],
    receipts: [...r.receipts, receipt].slice(-ALCHEMY.receiptLimit),
    ...(mastery ? { mastery } : {}), ...(daily ? { daily } : {}) };
  say(text); s.acted = true;
}

/**
 * ALC-02-C: what one batch costs and what it is expected to sell for, at the best mastery tier (the most generous case for the player).
 * Cost = the listed price of every material + the furnace fee. A price-0 material (the sect garden's duty herb) counts as FREE on purpose: the guard has to hold
 * even when the herbs cost nothing, otherwise the garden duty would turn into a stone printer.
 * Sale = success chance x (plain share x plain sell price + fine share x fine sell price), with the real `sellPriceOf` (half the listed price).
 */
export function alchemyBatchEconomics(r: AlchemyRecipeDef): { cost: number; sale: number } {
  const top = ALCHEMY_MASTERY.tiers[ALCHEMY_MASTERY.tiers.length - 1]!;
  const chance = Math.min(100, (r.rate ?? 100) + (r.rate === undefined ? 0 : top.rateBonus)) / 100;
  const plain = sellPriceOf(r.name), fineName = fineNameOf(r), fineShare = fineName ? top.fineChance / 100 : 0;
  const sale = chance * ((1 - fineShare) * plain + fineShare * (fineName ? sellPriceOf(fineName) : plain));
  const cost = r.materials.reduce((sum, m) => sum + m.n * (ITEMS[m.name]?.price ?? 0), 0) + (r.fee ?? 0);
  return { cost, sale };
}
/** A sect-room recipe must never be a stone printer: its expected sale value stays under this share of its cost. */
export const SECT_RECIPE_MAX_SALE_SHARE = 0.95;

/**
 * Static catalogue self-check, used by the tests (not run at import time: world-data imports the item table from here).
 * Empty array = consistent. Every recipe must have a real product with a real consumer, real materials, an acyclic
 * teaching chain, and must stay out of the contribution-limited realm pills.
 */
export function alchemyCatalogErrors(): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  const uses = Object.keys(ALCHEMY_USE_LABEL) as AlchemyUse[];
  const products = new Set<string>();
  for (const r of allRecipes()) {
    const at = 'recipe ' + r.id + ': ';
    if (seen.has(r.id)) errs.push(at + '重复 id');
    products.add(r.name);
    const product = ITEMS[r.name];
    if (!product || product.type !== 'use') errs.push(at + '产物 ' + r.name + ' 不是物品表里的可服用物');
    else if (!(product.price && product.price > 0)) errs.push(at + '产物 ' + r.name + ' 没有标价（不可出售）');
    else if (!(product.heal || product.mp || product.gate || product.realmPill)) errs.push(at + '产物 ' + r.name + ' 没有任何服药效果');
    if (limitedPillSku(r.name)) errs.push(at + '产物 ' + r.name + ' 在贡献限购白名单内（材料换丹不许绕开 C2-36）');
    if (!uses.includes(r.use)) errs.push(at + '未知用途 ' + r.use);
    if (!r.materials.length) errs.push(at + '没有材料');
    for (const m of r.materials) {
      if (!ITEMS[m.name]) errs.push(at + '未知材料 ' + m.name);
      if (!Number.isSafeInteger(m.n) || m.n < 1) errs.push(at + '材料数量非法 ' + m.name);
    }
    if (!r.sources.length) errs.push(at + '没有材料出处说明');
    if (r.fee !== undefined && (!Number.isSafeInteger(r.fee) || r.fee < 1)) errs.push(at + '借炉费非法');
    if (r.learn && !r.fee) errs.push(at + '扩展丹方必须声明借炉费（成本）');
    if (r.rate !== undefined && (!Number.isInteger(r.rate) || r.rate < 1 || r.rate > 99)) errs.push(at + '成丹率须为 1~99 的整数（100% 即不写）');
    if (r.learn && r.rate === undefined) errs.push(at + '扩展丹方必须声明成丹率');
    if (r.dailyCap !== undefined && (!Number.isSafeInteger(r.dailyCap) || r.dailyCap < 1)) errs.push(at + '日产量上限非法');
    if (r.learn) {
      if (!seen.has(r.learn.requires)) errs.push(at + '前置丹方 ' + r.learn.requires + ' 必须是排在它前面的已有丹方');
      if (!Number.isInteger(r.learn.minRealm) || r.learn.minRealm < 0 || r.learn.minRealm > 9) errs.push(at + '境界门槛非法');
    }
    // Fine quality exists exactly for plain recovery pills and must equal 1.5x the base, so use / recoveryOf stay authoritative.
    const fine = ALCHEMY_MASTERY.finePrefix + r.name, fineDef = ALL_ITEMS[fine];
    if (product && (product.heal || product.mp) && !product.gate && !product.realmPill) {
      if (!fineDef) errs.push(at + '回复类丹药缺少精炼品 ' + fine);
      else {
        if (fineDef.type !== 'use' || fineDef.key !== fine) errs.push(at + fine + ' 定义不是可服用物或 key 不符');
        if (fineDef.heal !== (product.heal ? Math.round(product.heal * 1.5) : undefined)) errs.push(at + fine + ' 气血须为原品的 1.5 倍');
        if (fineDef.mp !== (product.mp ? Math.round(product.mp * 1.5) : undefined)) errs.push(at + fine + ' 灵力须为原品的 1.5 倍');
        if (fineDef.price !== Math.round((product.price ?? 0) * 1.5)) errs.push(at + fine + ' 标价须为原品的 1.5 倍');
      }
    } else if (fineDef) errs.push(at + r.name + ' 不是纯回复丹药，不得有精炼品');
    seen.add(r.id);
  }
  for (const name of Object.keys(ALL_ITEMS)) {
    if (name.startsWith(ALCHEMY_MASTERY.finePrefix) && !products.has(name.slice(ALCHEMY_MASTERY.finePrefix.length))) errs.push('精炼品 ' + name + ' 没有对应丹方');
  }
  // ALC-02-C: sect pill rooms. Each configured recipe exists, is an expansion recipe, has exactly one provider, the room itself exists in the sect,
  //, and its batch never pays for itself even with every price-0 duty herb counted as free.
  const claimedBy = new Map<string, string>();
  for (const c of Object.values(SECTS)) {
    if (!c.alchemy) continue;
    const at = 'sect ' + c.id + ': ';
    if (!c.alchemy.recipes.length) errs.push(at + '丹房没有配置丹方');
    if (!c.locations[c.departments.pills]) errs.push(at + '丹房地点 ' + c.departments.pills + ' 不在本宗地点里');
    if (!c.npcs[c.roles.pillVendor]) errs.push(at + '丹房管事 ' + c.roles.pillVendor + ' 不在本宗人物里');
    for (const id of c.alchemy.recipes) {
      const recipe = ALCHEMY_SECT_RECIPES.find(r => r.id === id);
      if (!recipe) { errs.push(at + id + ' 不是宗门丹方表里的丹方（城里陈药师的丹方不能放进宗门丹房）'); continue; }
      if (!recipe.learn) errs.push(at + id + ' 是免费入门丹方，不能放进宗门丹房（陈药师传授）');
      const other = claimedBy.get(id);
      if (other) errs.push(at + id + ' 同时被 ' + other + ' 配置（一张丹方只有一个传授处）');
      claimedBy.set(id, c.id);
      const { cost, sale } = alchemyBatchEconomics(recipe);
      if (!(sale <= cost * SECT_RECIPE_MAX_SALE_SHARE)) errs.push(at + id + ' 期望出售价值 ' + sale.toFixed(1) + ' 高于成本 ' + cost + ' 的 ' + SECT_RECIPE_MAX_SALE_SHARE * 100 + '%（会变成印灵石）');
    }
  }
  for (const r of ALCHEMY_SECT_RECIPES) if (!claimedBy.has(r.id)) errs.push('recipe ' + r.id + ': 宗门丹方没有任何宗门丹房配置（没有传授处）');
  if (!Number.isInteger(ALCHEMY_MASTERY.firstBatchRate) || ALCHEMY_MASTERY.firstBatchRate < 1 || ALCHEMY_MASTERY.firstBatchRate > 50) errs.push('首炉成功率须为 1~50 的整数（任何丹方的第一炉都不高于 50%）');
  const tiers = ALCHEMY_MASTERY.tiers;
  if (tiers[0]?.from !== 0 || tiers[0].rateBonus !== 0 || tiers[0].fineChance !== 0) errs.push('熟练度第一档必须从 0 起且没有加成');
  for (let i = 1; i < tiers.length; i++) {
    const a = tiers[i - 1]!, b = tiers[i]!;
    if (b.from <= a.from || b.rateBonus < a.rateBonus || b.fineChance < a.fineChance) errs.push('熟练度档位必须递增且加成不降');
  }
  return errs;
}
