/**
 * 插件 1：动态活人平权（dynamic_parity）
 *
 * 解决既有断层：
 * 1. 动态落户活人（`persistence === 'persistent'` 且非静态卡司）将 `dossier.obsession` 与职业
 *    映射为结构化 `currentGoals`，在白昼向契合地界自主游走；
 * 2. 放开动态落户活人的确定性机缘成长（原 `npc-fortune.ts` 仅遍历静态表 `NPCS`），
 *    每名动态活人至多比出身涨 2 层，全服动态机缘名额有界，产出真实 `world` 级事实事件；
 * 3. 与 `npc-schedule.ts` 配合：开启本插件后，动态落户活人同样拥有夜间作息与落脚点。
 */
import type { WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf, staticNpcDef } from '../../npc-registry.ts';
import { dossierOf } from '../../npc-identity.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { isAsleep, headingHome } from '../../npc-schedule.ts';
import { draw } from '../../lod.ts';
import { markNpcChanged } from '../../persistence-change.ts';
import { npcRealmName } from '../../data/npc-realm-baselines.ts';
import type { LivingNpcPlugin } from '../contracts.ts';

export const DYNAMIC_FORTUNE_MAX_GAIN = 2;
export const DYNAMIC_FORTUNE_PERIOD = 8;
export const DYNAMIC_FORTUNE_CHANCE = 0.08;
export const DYNAMIC_FORTUNE_MAX_HOLDERS = 8;

interface GoalSpec {
  readonly key: string;
  readonly label: string;
  readonly targets: readonly string[];
}

const GOAL_SPECS: readonly GoalSpec[] = [
  { key: 'seek_herb', label: '采药寻草', targets: ['shanlin', 'yaopu', 'qy_zhulin'] },
  { key: 'seek_forge', label: '访器问道', targets: ['tiepu', 'yj_jie', 'zhenzhong'] },
  { key: 'seek_trade', label: '行商问价', targets: ['yj_jie', 'jiusi', 'zhenzhong', 'yj_shouhuo'] },
  { key: 'seek_lore', label: '寻迹参悟', targets: ['pomeao', 'shanxia', 'qingyun_men'] },
  { key: 'seek_hunt', label: '巡山猎踪', targets: ['shanlin', 'guandao', 'hs_waiyan'] },
  { key: 'wander_road', label: '游历四方', targets: ['guandao', 'zhenzhong', 'jiushi', 'yj_jie'] }
];

const GOAL_BY_KEY = new Map(GOAL_SPECS.map(g => [g.key, g]));

export function goalLabelOf(goal: string | undefined): string | undefined {
  if (!goal) return undefined;
  const spec = GOAL_BY_KEY.get(goal);
  if (spec) return spec.label;
  if (goal.startsWith('visit:')) {
    const loc = goal.slice('visit:'.length);
    return `前往${LOCATIONS[loc]?.name ?? loc}`;
  }
  return goal;
}

/** 根据执念与职业确定性映射结构化行动目标。 */
export function inferGoalFromObsession(obsession: string | undefined, occupation: string): string {
  const hay = `${obsession ?? ''} ${occupation}`;
  if (/药|草|丹|医|毒|采/.test(hay)) return 'seek_herb';
  if (/剑|刀|铁|器|锻|兵|炉/.test(hay)) return 'seek_forge';
  if (/商|货|茶|酒|账|价|财|市/.test(hay)) return 'seek_trade';
  if (/道|符|阵|碑|古|悟|经|秘|仙/.test(hay)) return 'seek_lore';
  if (/猎|兽|匪|巡|护|山|林|泽/.test(hay)) return 'seek_hunt';
  return 'wander_road';
}

export function isDynamicPersistentNpc(world: WorldState, npcId: string): boolean {
  if (staticNpcDef(npcId) !== null) return false;
  const def = npcDefOf(world, npcId);
  return !!def && def.persistence === 'persistent';
}

function targetLocForGoal(world: WorldState, npcId: string, goal: string): string | undefined {
  if (goal.startsWith('visit:')) {
    const loc = goal.slice('visit:'.length);
    return LOCATIONS[loc] ? loc : undefined;
  }
  const spec = GOAL_BY_KEY.get(goal);
  if (!spec) return undefined;
  const valid = spec.targets.filter(t => !!LOCATIONS[t]);
  if (!valid.length) return undefined;
  const idx = Math.floor(draw(world, 'world-event', npcId, world.day, 'goal-target') * valid.length);
  return valid[Math.min(valid.length - 1, idx)];
}

export const dynamicParityPlugin: LivingNpcPlugin = {
  id: 'dynamic_parity',
  label: '动态活人平权',
  order: 20,
  description: '动态落户活人执念映射目标、昼间目标寻访与确定性机缘破境成长',

  proposeDestination({ world, npcId, def, loc, evolutionSeq }) {
    if (!isDynamicPersistentNpc(world, npcId)) return undefined;
    if (isAsleep(world, npcId) || headingHome(world, npcId)) return undefined;
    // 只在白昼（辰~酉时，hour 4..9）按目标主动寻访，不抢占夜归
    if (world.hour < 4 || world.hour > 9) return undefined;
    const st = world.npc[npcId];
    if (!st) return undefined;
    const goal = st.currentGoals?.[0];
    if (!goal) return undefined;
    const target = targetLocForGoal(world, npcId, goal);
    if (!target || target === loc) return undefined;
    // 每演进 35% 概率朝执念目标迈一步，避免像机器一样直线反复横跳
    if (draw(world, 'move', npcId, evolutionSeq, 'goal-move-gate') > 0.35) return undefined;
    if (def.anchored === true) return undefined;
    return target;
  },

  onWorldTick({ world }) {
    // 惰性为尚未挂目标的动态持久活人补齐一条基于执念的初始目标
    for (const id of Object.keys(world.npc).sort()) {
      if (!isNpcAliveAt(world, id) || !isDynamicPersistentNpc(world, id)) continue;
      const st = world.npc[id]!;
      if (st.currentGoals && st.currentGoals.length > 0) continue;
      const def = npcDefOf(world, id);
      if (!def) continue;
      const dossier = dossierOf(world, id);
      const inferred = inferGoalFromObsession(dossier?.obsession, def.currentOccupation || def.occupation0);
      st.currentGoals = [inferred];
      markNpcChanged(world, id);
    }
  },

  onWorldDay({ world, events, day }) {
    // 动态持久活人确定性机缘成长（全服每天至多 1 人）
    const dynIds = Object.keys(world.npc).sort().filter(id => isNpcAliveAt(world, id) && isDynamicPersistentNpc(world, id));
    if (!dynIds.length) return;
    let holders = 0;
    for (const id of dynIds) {
      const def = npcDefOf(world, id);
      if (def && def.realm > def.realm0) holders++;
    }
    for (const id of dynIds) {
      const st = world.npc[id]!;
      const def = npcDefOf(world, id);
      if (!def) continue;
      const nowRealm = def.realm;
      if (nowRealm - def.realm0 >= DYNAMIC_FORTUNE_MAX_GAIN) continue;
      if (nowRealm === def.realm0 && holders >= DYNAMIC_FORTUNE_MAX_HOLDERS) continue;
      const offset = Math.floor(draw(world, 'world-event', id, 0, 'dyn-fortune-offset') * DYNAMIC_FORTUNE_PERIOD);
      if ((day + offset) % DYNAMIC_FORTUNE_PERIOD !== 0) continue;
      if (draw(world, 'world-event', id, day, 'dyn-fortune-gate') >= DYNAMIC_FORTUNE_CHANCE) continue;

      st.realm = nowRealm + 1;
      st.mood = Math.min(10, (typeof st.mood === 'number' ? st.mood : 0) + 3);
      markNpcChanged(world, id);
      const locName = LOCATIONS[st.loc]?.name ?? '山野';
      const outcome = nowRealm === 0 ? '就此引气入体，踏上仙途' : `修为再进一步，已至${npcRealmName(st.realm)}`;
      events.push({
        t: 'epic',
        text: `${def.name}近日在${locName}偶有所悟，${outcome}。`,
        loc: st.loc,
        audience: 'world',
        npcId: id,
        knowledgeSource: 'world_daily'
      });
      return;
    }
  },

  onDescribeNpc({ world, npcId }) {
    const st = world.npc[npcId];
    const goal = st?.currentGoals?.[0];
    if (!goal) return undefined;
    const label = goalLabelOf(goal);
    return {
      activeGoal: goal,
      activeGoalLabel: label,
      cues: label ? [`近来心思多在「${label}」上`] : undefined
    };
  }
};
