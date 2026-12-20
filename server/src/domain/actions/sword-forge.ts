/**
 * FLYING-SWORD-01：赵记铁匠铺炼飞剑 / 修补（散修也能用，不依赖宗门）。
 *
 * `sword_forge`  id = 铁匠、name = 飞剑物品名 —— 灵石 + 材料，炼出一把满耐久的剑。
 * `sword_repair` id = 铁匠、name = 飞剑物品名 —— 灵石，补回缺的耐久；修补单价取重炼折合每点的一半，所以修补总比重炼划算。
 *
 * 不复用金丹以上的 PGX 制作线（那条线的配方解析只开放给金丹及以上，且走身份 / 回执体系）；
 * 这里是两个轻量、同步、无随机的动作：先全部校验，再一次性扣费与授予，校验不过什么都不动。
 * 被拒不推进世界时间（与 enhance 同惯例）。
 */
import type { GameEvent, GameState } from '../types.ts';
import { registerAction } from '../action-kernel.ts';
import { TOWN_FORGER, TOWN_FORGE_LOCATION } from '../data/sect-economy.ts';
import { npcPresent } from '../sect-economy.ts';
import { cultivationAccessRefusal, stageRequirementRefusal } from '../cultivation/stage-access.ts';
import { changeStones, stoneBalance } from '../stone-wallet.ts';
import { addItem, itemCount, removeItem } from '../store.ts';
import { SWORD_MIN_REALM, swordTierOfItem, type SwordTierDef } from '../data/flying-sword.ts';
import { flyingSwordEnabled, grantSword, swordArtTier, swordWear } from '../flying-sword.ts';

/** 缺的耐久点数折成下品灵石 */
export const swordRepairCost = (def: SwordTierDef, missing: number): number => Math.ceil((Math.max(0, missing) * def.repairTenths) / 10);

function smithRefusal(s: GameState, id: string): string {
  if (!flyingSwordEnabled()) return '铁匠摇摇头：这活儿他没接过。';
  const stage = cultivationAccessRefusal(s.player);
  if (stage) return stage;
  if (id !== TOWN_FORGER || s.player.loc !== TOWN_FORGE_LOCATION || !npcPresent(s, id)) return '请到赵记铁匠铺，当面找赵铁山办理。';
  const realm = stageRequirementRefusal(s.player, SWORD_MIN_REALM, '御剑');
  return realm;
}

/** 炼剑的只读判据（提交时同一份）；空串 = 可以 */
export function swordForgeRefusal(s: GameState, id: string, name: string): string {
  const def = swordTierOfItem(name);
  if (!def) return '铁匠没听说过这样的剑。';
  const why = smithRefusal(s, id);
  if (why) return why;
  const p = s.player;
  if (swordArtTier(p) < def.tier) return '你还驾驭不了' + def.material + '剑 —— 须先习得' + def.art + '。';
  if (itemCount(p, def.item) > 0) return '你已经有一把' + def.item + '了；旧的坏了、用尽了再来。';
  for (const [material, n] of def.forge.materials) {
    const have = itemCount(p, material);
    if (have < n) return '还缺' + material + '×' + (n - have) + '。';
  }
  if (stoneBalance(p, 'low') < def.forge.stones) return '炼一把' + def.item + '要 ' + def.forge.stones + ' 块下品灵石。';
  return '';
}

/** 修补的只读判据；空串 = 可以。`cost` 一并给出，前端 / 提交共用 */
export function swordRepairQuote(s: GameState, id: string, name: string): { reason: string; cost: number; missing: number } {
  const def = swordTierOfItem(name);
  if (!def) return { reason: '铁匠没听说过这样的剑。', cost: 0, missing: 0 };
  const why = smithRefusal(s, id);
  if (why) return { reason: why, cost: 0, missing: 0 };
  const p = s.player;
  if (itemCount(p, def.item) <= 0) return { reason: '你手里没有' + def.item + '。', cost: 0, missing: 0 };
  const missing = def.durability - swordWear(p, def);
  if (missing <= 0) return { reason: def.item + '完好如新，用不着修补。', cost: 0, missing: 0 };
  const cost = swordRepairCost(def, missing);
  if (stoneBalance(p, 'low') < cost) return { reason: '修补要 ' + cost + ' 块下品灵石。', cost, missing };
  return { reason: '', cost, missing };
}

/** 只绑定本次确认的剑、缺口与总价；提交时重算，不存档，旧客户端可不传。 */
export const swordRepairQuoteKey = (item: string, quote: { missing: number; cost: number }): string =>
  JSON.stringify(['sword_repair', item, quote.missing, quote.cost]);

const say = (s: GameState, events: GameEvent[], t: GameEvent['t'], text: string, memo = false): void => {
  events.push({ t, text, actor: s.player.id, loc: s.player.loc, audience: 'self', ...(memo ? { memo: true } : {}) });
};

registerAction('sword_forge', (s, events, a) => {
  const refusal = swordForgeRefusal(s, a.id ?? '', a.name ?? '');
  if (refusal) { say(s, events, 'sys', refusal); return; }
  const def = swordTierOfItem(a.name!)!, p = s.player;
  const taken: Array<[string, number]> = [];
  for (const [material, n] of def.forge.materials) {
    if (!removeItem(p, material, n)) {
      for (const [back, n2] of taken) addItem(p, back, n2);
      say(s, events, 'sys', '材料已变化，未开炉。'); return;
    }
    taken.push([material, n]);
  }
  if (!changeStones(p, { low: -def.forge.stones })) {
    for (const [back, n] of taken) addItem(p, back, n);
    say(s, events, 'sys', '余额不足，未开炉。'); return;
  }
  grantSword(p, def);
  say(s, events, 'good', `赵铁山开炉锻打，${def.forge.stones}块下品灵石、${def.forge.materials.map(([m, n]) => m + '×' + n).join('、')}化作一把${def.item}，已入背包。耐久${def.durability}趟。`, true);
});

registerAction('sword_repair', (s, events, a) => {
  const q = swordRepairQuote(s, a.id ?? '', a.name ?? '');
  if (q.reason) { say(s, events, 'sys', q.reason); return; }
  if (a.text !== undefined && a.text !== swordRepairQuoteKey(a.name ?? '', q)) {
    say(s, events, 'sys', '修补报价已变化，请重新查看并确认；未扣灵石，也未修补。'); return;
  }
  const def = swordTierOfItem(a.name!)!, p = s.player;
  if (!changeStones(p, { low: -q.cost })) { say(s, events, 'sys', '余额不足，未修补。'); return; }
  const wear = p.flags.flyingSword?.wear;
  if (wear) delete wear[def.item];   // 补满：无记录即满耐久
  say(s, events, 'good', `赵铁山把${def.item}重新淬了一遍，收了${q.cost}块下品灵石，补回${q.missing}趟耐久。`, true);
});
