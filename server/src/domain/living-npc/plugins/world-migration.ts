/**
 * 插件 4：天下大势空间迁徙（world_migration）
 *
 * 让非坐镇、非宿睡的游方活人真正响应 `world.vars` 大势变化：
 * 1. 当商路险恶（`route_safety < 35`）或黑风寨势大（`bandit_power >= 70`）时，
 *    谨慎的凡人/行商在野外会主动向安全城镇（`zhenzhong` / `home`）回撤；
 * 2. 当青石镇繁荣（`zhen_prosperity >= 70`）或坊市灵材紧俏（`market_material_price >= 65`）时，
 *    行商与游方散修在白昼更倾向前往 `fangshi` / `zhenzhong` 聚集。
 */
import { LOCATIONS } from '../../world-data.ts';
import { isAsleep, headingHome } from '../../npc-schedule.ts';
import { npcWeights } from '../../personality.ts';
import { draw } from '../../lod.ts';
import type { LivingNpcPlugin } from '../contracts.ts';

function isWildLoc(loc: string): boolean {
  const tag = LOCATIONS[loc]?.tag;
  return tag === '野' || tag === '山';
}

export const worldMigrationPlugin: LivingNpcPlugin = {
  id: 'world_migration',
  label: '天下大势空间迁徙',
  order: 25,
  description: '依据商路安全、匪患与坊市繁荣度驱动游方活人避险回撤或赴市聚集',

  proposeDestination({ world, npcId, def, loc, evolutionSeq }) {
    if (def.tier === 3 || def.anchored === true) return undefined;
    if (isAsleep(world, npcId) || headingHome(world, npcId)) return undefined;

    const weights = npcWeights(world.npc[npcId], npcId);
    const routeUnsafe = (world.vars.route_safety ?? 50) < 35 || (world.vars.bandit_power ?? 30) >= 70;
    const marketBoom = (world.vars.zhen_prosperity ?? 50) >= 70 || (world.vars.market_material_price ?? 50) >= 65;

    // 1) 商路险恶时：野外谨慎行人回撤镇中或归属地
    if (routeUnsafe && isWildLoc(loc) && weights.caution >= 50) {
      const safeTarget = (def.home && LOCATIONS[def.home] && !isWildLoc(def.home))
        ? def.home
        : (LOCATIONS['zhenzhong'] ? 'zhenzhong' : undefined);
      if (safeTarget && safeTarget !== loc && draw(world, 'move', npcId, evolutionSeq, 'mig-safe') < 0.65) {
        return safeTarget;
      }
    }

    // 2) 市集兴盛时：游方行商/散修向云集大街/坊市汇聚
    const occ = `${def.currentOccupation} ${def.occupation0} ${def.name}`;
    const isTraderOrRoamer = def.roam === true || /商|货|散修|游/.test(occ);
    if (marketBoom && isTraderOrRoamer && world.hour >= 4 && world.hour <= 8) {
      const hub = LOCATIONS['yj_jie'] ? 'yj_jie' : (LOCATIONS['zhenzhong'] ? 'zhenzhong' : undefined);
      if (hub && hub !== loc && draw(world, 'move', npcId, evolutionSeq, 'mig-boom') < 0.30) {
        return hub;
      }
    }

    return undefined;
  }
};
