import { RED_EDGE_FIX_ENABLED } from '../shared/config.ts';
import { CH2_MATERIALS, CH2_MATERIAL_USE } from './data/ch2-materials.ts';
import type { Player, GameState } from './types.ts';
import { ITEMS } from './world-data.ts';
import { ENHANCE_COSTS, TOWN_FORGER, TOWN_FORGE_LOCATION } from './data/sect-economy.ts';
import { npcPresent, playerSectConfig } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { stoneBalance } from './stone-wallet.ts';
import { itemCount } from './store.ts';
import { enhancementOf } from './enhancement-bonus.ts';
export { enhancementOf } from './enhancement-bonus.ts';
/** Stable 1:1 folding; ordinary stock first, then the four chapter-two forge drops by price. */
export function enhancementMaterials(p: Player, need: number): { name: string; n: number }[] {
  const names = ['炼器材料', ...(RED_EDGE_FIX_ENABLED ? Object.keys(CH2_MATERIALS)
    .filter(n => CH2_MATERIAL_USE[n] === 'forge')
    .sort((a,b) => (CH2_MATERIALS[a]!.price ?? 0) - (CH2_MATERIALS[b]!.price ?? 0) || a.localeCompare(b)) : [])];
  const plan: {name:string;n:number}[] = [];
  for (const name of names) { const n=Math.min(need,itemCount(p,name)); if(n>0){plan.push({name,n});need-=n;} }
  return plan;
}
export function enhancementQuote(s: GameState, id: string, name: string) {
  const level = enhancementOf(s.player, name), def = Object.hasOwn(ITEMS, name) ? ITEMS[name] : undefined;
  const cfg = playerSectConfig(s.player);
  const provider = id === TOWN_FORGER ? 'zhaotieshan' : cfg && id === cfg.roles.forger ? 'sect' : undefined;
  if (!provider || !def || (def.slot !== 'weapon' && def.slot !== 'armor') || level >= 3) return null;
  const cost = ENHANCE_COSTS[provider][level]!, materials = level + 1;
  const materialPlan = enhancementMaterials(s.player, materials);
  let reason = '';
  if (!sectRankOf(s.player)) reason = '先完成入宗。';
  else if (!itemCount(s.player, name)) reason = '背包中没有此装备。';
  else if (provider === 'sect' && !['outer', 'inner'].includes(sectRankOf(s.player) ?? '')) reason = '器房强化须外门资格。';
  else if (s.player.loc !== (provider === 'sect' ? cfg!.departments.forge : TOWN_FORGE_LOCATION) || !npcPresent(s, id)) reason = '请到师傅所在的器房或铁铺当面办理。';
  else if (stoneBalance(s.player, cost.grade) < cost.count) reason = `${cost.grade === 'low' ? '下品' : '中品'}灵石不足。`;
  else if (materialPlan.reduce((sum,m) => sum+m.n,0) < materials) reason = '炼器材料不足；完成灵矿整理或器房备料日常可稳定获得。';
  return { level, next: level + 1, cost, materials, materialPlan, reason };
}
