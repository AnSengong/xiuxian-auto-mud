/**
 * 插件 5：生老病死与人口新陈代谢（lifecycle_metabolism）
 *
 * 正式打通 `setNpcLifeStatus(world, id, 'dead' | 'departed')` 的生产闭环：
 * 1. **寿终正寝 / 坐化**：每个世界日子时检查动态持久活人，若按 `npcAgeProfileOf` 测得
 *    `remainingYears <= 0`，确定性将其标记为 `dead`，发布一条 `world` 级讣告事件（供亲友
 *    经既有观察与传播系统知晓、记住），并自然释放动态人口名额；
 * 2. **远游离境新陈代谢**：当存活的动态持久活人接近 `MAX_PERSISTENT_DYNAMIC` 上限
 *    （`>= MAX_PERSISTENT_DYNAMIC - 2`）时，挑出一名最久未互动、与所有玩家均无深交/宿敌
 *    强羁绊且未被小队/护送占用的动态活人，使其 `departed` 远游他乡并留一条 `world` 级消息，
 *    防止世界永久卡死在 32 人上限。
 *
 * 红线：绝不误杀静态卡司（主线/商铺/宗门人物均由固定剧情掌控），避免软锁。
 */
import type { WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf, staticNpcDef } from '../../npc-registry.ts';
import { isNpcAliveAt, setNpcLifeStatus } from '../../personality.ts';
import { npcAgeProfileOf } from '../../age-lifespan.ts';
import { MAX_PERSISTENT_DYNAMIC, persistentDynamicCount } from '../../npc-lifecycle.ts';
import { relationEntriesOf } from '../../relations.ts';
import { isEscorted } from '../../escort.ts';
import { partyNpcReserved } from '../../party/reservation.ts';
import { socialActorReserved } from '../../living-world/social-reservation.ts';
import type { LivingNpcPlugin } from '../contracts.ts';

/** 强羁绊保护阈值：与任一玩家 |score| >= 10（故人知己/宿敌）不因名额压力自动远游。 */
export const METABOLISM_PROTECT_BOND_SCORE = 10;

function hasStrongPlayerBond(world: WorldState, npcId: string): boolean {
  const st = world.npc[npcId];
  if (!st) return false;
  for (const [, vec] of relationEntriesOf(st)) {
    if (Math.abs(vec.score) >= METABOLISM_PROTECT_BOND_SCORE) return true;
  }
  return false;
}

function isProtectedFromDeparture(world: WorldState, npcId: string): boolean {
  if (staticNpcDef(npcId) !== null) return true;
  if (isEscorted(world, npcId) || partyNpcReserved(world, npcId) || socialActorReserved(world, npcId)) return true;
  const def = npcDefOf(world, npcId);
  if (!def || def.persistence !== 'persistent' || def.anchored === true || def.tier === 3) return true;
  return hasStrongPlayerBond(world, npcId);
}

export const lifecycleMetabolismPlugin: LivingNpcPlugin = {
  id: 'lifecycle_metabolism',
  label: '生老病死与人口新陈代谢',
  order: 50,
  description: '动态持久活人寿终坐化留讣告，人口逼近上限时闲置游人远游离境腾位',

  onWorldDay({ world, events }) {
    const dynIds = Object.keys(world.npc)
      .sort()
      .filter(id => staticNpcDef(id) === null && isNpcAliveAt(world, id) && npcDefOf(world, id)?.persistence === 'persistent');

    // 1) 寿终正寝 / 坐化（每个世界日至多结算 1 位，避免集中刷屏）
    for (const id of dynIds) {
      const def = npcDefOf(world, id);
      const st = world.npc[id];
      if (!def || !st || isEscorted(world, id) || partyNpcReserved(world, id)) continue;
      const age = npcAgeProfileOf(world, id, def.realm);
      if (age.remainingYears <= 0) {
        setNpcLifeStatus(world, id, 'dead');
        const locName = LOCATIONS[st.loc]?.name ?? '旧地';
        const manner = age.isCultivator ? '寿元耗尽，于静处安然坐化' : '年事已高，寿终正寝';
        events.push({
          t: 'epic',
          text: `${def.name}（${age.ageYears}岁）在${locName}${manner}，故交闻之无不唏嘘。`,
          loc: st.loc,
          audience: 'world',
          npcId: id,
          knowledgeSource: 'world_daily'
        });
        break;
      }
    }

    // 2) 人口新陈代谢：逼近 MAX_PERSISTENT_DYNAMIC - 2 时，引导 1 名无强羁绊的旧游人远游离境
    if (persistentDynamicCount(world) >= MAX_PERSISTENT_DYNAMIC - 2) {
      const candidates = dynIds
        .filter(id => isNpcAliveAt(world, id) && !isProtectedFromDeparture(world, id))
        .map(id => {
          const birthTick = world.npcDefs?.[id]?.identity?.birthTick ?? 0;
          return { id, birthTick };
        })
        .sort((a, b) => (a.birthTick - b.birthTick) || (a.id < b.id ? -1 : 1));

      const chosen = candidates[0];
      if (chosen) {
        const def = npcDefOf(world, chosen.id);
        const st = world.npc[chosen.id];
        if (def && st) {
          setNpcLifeStatus(world, chosen.id, 'departed');
          const locName = LOCATIONS[st.loc]?.name ?? '此地';
          events.push({
            t: 'sys',
            text: `${def.name}近日收拾行囊离开${locName}，往更远的山海游历去了。`,
            loc: st.loc,
            audience: 'world',
            npcId: chosen.id,
            knowledgeSource: 'world_daily'
          });
        }
      }
    }
  },

  onDescribeNpc({ world, npcId, def }) {
    const age = npcAgeProfileOf(world, npcId, def.realm);
    if (age.remainingYears <= 5 && age.remainingYears > 0) {
      return {
        cues: [`年近大限（${age.ageYears}岁，余寿无多）`]
      };
    }
    return undefined;
  }
};
