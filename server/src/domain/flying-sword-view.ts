/**
 * FLYING-SWORD-01 御剑飞行的视图投影（D-FLYING-SWORD-01）—— 只读，不写任何状态。
 *
 * 服务端把「现在能做什么、不能做的原因」都算好；前端只摆、原样回传动作（铁律 6）。
 * 每个按钮的可点性都来自与提交同一份判据（`questStepRefusal` / `swordForgeRefusal` / `swordRepairQuote`），
 * 所以界面显示可点 ⇔ 提交会通过，不会出现「看着能点、点了被拒」。
 *
 * 开关关闭 ⇒ 整块不存在（返回 null），旧客户端与旧快照零影响。
 */
import type { GameState } from './types.ts';
import type { FlyingSwordView, SwordControlView, SwordItemView } from '../shared/flying-sword-view.ts';
import { TOWN_FORGER, TOWN_FORGE_LOCATION } from './data/sect-economy.ts';
import { SWORD_TIERS, swordTierDef } from './data/flying-sword.ts';
import { itemCount } from './store.ts';
import { npcPresent } from './sect-economy.ts';
import { flyingSwordEnabled, swordArtTier, swordWear } from './flying-sword.ts';
import { questStage, swordQuestControls } from './flying-sword-quest.ts';
import { swordForgeRefusal, swordRepairQuote, swordRepairQuoteKey } from './actions/sword-forge.ts';

const mats = (materials: readonly (readonly [string, number])[]): string => materials.map(([m, n]) => m + '×' + n).join('、');

function smithOf(s: GameState, art: number): NonNullable<FlyingSwordView['smith']> {
  const forge: SwordControlView[] = [], repair: SwordControlView[] = [];
  for (const t of SWORD_TIERS) {
    if (t.tier > art) continue;
    const held = itemCount(s.player, t.item) > 0;
    if (!held) {
      const why = swordForgeRefusal(s, TOWN_FORGER, t.item);
      forge.push({
        key: 'sword_forge:' + t.item, label: `炼${t.item} · ${t.forge.stones}下品灵石 · ${mats(t.forge.materials)}`, enabled: why === '',
        ...(why ? { reason: why } : {}), confirm: `确认花${t.forge.stones}块下品灵石与${mats(t.forge.materials)}，请赵铁山炼一把${t.item}？耐久${t.durability}趟。`,
        action: { type: 'sword_forge', id: TOWN_FORGER, name: t.item }
      });
    } else {
      const q = swordRepairQuote(s, TOWN_FORGER, t.item);
      /* 完好如新的不摆按钮（用不着修补）；其余摆出来，钱不够 / 不在场时置灰并说明原因 */
      if (q.missing > 0) {
        repair.push({
          key: 'sword_repair:' + t.item, label: `修补${t.item} · 缺${q.missing}趟 · ${q.cost}下品灵石`, enabled: q.reason === '',
          ...(q.reason ? { reason: q.reason } : {}), confirm: `确认花${q.cost}块下品灵石修补${t.item}，补回${q.missing}趟耐久？`,
          action: { type: 'sword_repair', id: TOWN_FORGER, name: t.item, text: swordRepairQuoteKey(t.item, q) }
        });
      }
    }
  }
  return {
    title: '赵记铁匠铺 · 炼剑与修补',
    lines: ['炼剑要先学会对应层的御剑术，每档至多持有一把。修补按缺的耐久收灵石，总比重炼划算；耐久用尽，剑身便会崩散。'],
    forge, repair
  };
}

export function flyingSwordViewOf(s: GameState): FlyingSwordView | null {
  if (!flyingSwordEnabled()) return null;
  const p = s.player, art = swordArtTier(p);
  const swords: SwordItemView[] = SWORD_TIERS.filter(t => itemCount(p, t.item) > 0)
    .map(t => {
      const wear = swordWear(p, t);
      /* 与 travel.ts 出发时「早些去铁匠铺修补」的提示同一条线：再飞一趟后剩余不超过上限的十分之一（至少 1 趟） */
      return { item: t.item, tier: t.tier, material: t.material, wear, max: t.durability, ...(wear - 1 <= Math.max(1, Math.ceil(t.durability / 10)) ? { low: true as const } : {}) };
    });
  const quest = swordQuestControls(s);
  const stage = questStage(p);
  /* 此地已有任务按钮（含置灰的）时，按钮自己的文案与原因已经把下一步说清楚了，不再重复摆提示 */
  const note = quest.length ? undefined : stage === 'found' ? '背后那把无鞘的旧剑还等着送回剑阁外院；先在外院查看规则、确认试剑，上坪走一回。'
    : stage === 'drawn' ? '无鞘肯借你一程（只一次，不磨损）；回旧渡口向钓剑翁复命。' : undefined;
  /* 还没学御剑术、手里也没剑、没有任务进度、此处也没有任务入口 ⇒ 这块不存在（炼气玩家的界面一个字都不多） */
  if (art === 0 && swords.length === 0 && quest.length === 0 && !note) return null;
  const smith = art >= 1 && p.loc === TOWN_FORGE_LOCATION && npcPresent(s, TOWN_FORGER) ? smithOf(s, art) : undefined;
  const notice = quest.some(c => c.enabled) ? '此地有事可办'
    : smith && [...smith.forge, ...smith.repair].some(c => c.enabled) ? '铁匠铺可炼剑、修补' : undefined;
  return { art, ...(art ? { artName: swordTierDef(art)!.art } : {}), swords, ...(notice ? { notice } : {}), ...(note ? { note } : {}), quest, ...(smith ? { smith } : {}) };
}
