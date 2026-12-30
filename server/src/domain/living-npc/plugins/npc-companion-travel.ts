/**
 * 插件 17：NPC 结伴出行与同行漫游（npc_companion_travel）
 *
 * 让非坐镇、清醒的活人不再形单影只地游荡，而是成双结伴沿真实路网同行：
 * 1. 全服同时至多 2 支结伴小队（`caravan` 商旅赶集 / `herb_hunt` 进山采药 /
 *    `patrol` 官道巡防 / `pilgrimage` 寻幽访道），每支由 2–3 名非坐镇存活活人组成；
 * 2. 白昼时辰（hour 3..9）经 `proposeDestination` 协同调度：
 *    - 领队按 `route[routeIdx]` 依次行进，到达站点后在 `onWorldTick` 推进下一站，全程抵达即完结并互增 `ties` 与心绪；
 *    - 同伴成员自动向领队所在地点靠拢（若已同地则跟随领队奔赴下一站），形成真实结伴同行；
 * 3. 若领队离世或远游则自动散队；在 `onDescribeNpc` 透出同行伙伴线索，并支持玩家在沿途施以护持或结伴同行。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { headingHome, isAsleep } from '../../npc-schedule.ts';
import { famOf, recordTie } from '../../npc-ties.ts';
import { draw } from '../../lod.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage3State, stage3StateOf, touchStage3State } from '../stage3-store.ts';
import type { LivingNpcPlugin, NpcTroupeRecord } from '../contracts.ts';

export const MAX_ACTIVE_TROUPES = 2;
export const TROUPE_DURATION_DAYS = 3;

export function activeTroupesOf(world: WorldState, loc?: string): NpcTroupeRecord[] {
  return (stage3StateOf(world).troupes ?? []).filter(
    t => t.status === 'active' && (!loc || t.currentLoc === loc)
  );
}

export function troupeOfNpc(world: WorldState, npcId: string): NpcTroupeRecord | null {
  return activeTroupesOf(world).find(t => t.memberNpcIds.includes(npcId)) ?? null;
}

interface TroupeBlueprint {
  kind: NpcTroupeRecord['kind'];
  title: string;
  preferredLeaders: readonly string[];
  preferredCompanions: readonly string[];
  route: readonly string[];
}

const TROUPE_BLUEPRINTS: readonly TroupeBlueprint[] = [
  {
    kind: 'caravan',
    title: '青石商旅结伴队',
    preferredLeaders: ['huolang', 'luchi'],
    preferredCompanions: ['menghe', 'qiaofu', 'chaposhi'],
    route: ['zhenzhong', 'guandao', 'qinghedu', 'zhenzhong']
  },
  {
    kind: 'herb_hunt',
    title: '北山结伴采药行',
    preferredLeaders: ['zhoudatyan', 'qiaofu'],
    preferredCompanions: ['menghe', 'huolang', 'luchi'],
    route: ['zhenzhong', 'beimen', 'shanlin', 'yaopu']
  },
  {
    kind: 'patrol',
    title: '官道联袂巡防队',
    preferredLeaders: ['luchi', 'zhoudatyan'],
    preferredCompanions: ['qiaofu', 'huolang', 'menghe'],
    route: ['zhenzhong', 'guandao', 'beimen', 'zhenzhong']
  },
  {
    kind: 'pilgrimage',
    title: '寻幽访道结伴行',
    preferredLeaders: ['xuanqingzi', 'zhoudatyan'],
    preferredCompanions: ['huolang', 'qiaofu', 'luchi'],
    route: ['jiushi', 'zhenzhong', 'pomeao', 'shanxia']
  }
];

function eligibleTravelNpc(world: WorldState, npcId: string): boolean {
  if (!isNpcAliveAt(world, npcId)) return false;
  const def = npcDefOf(world, npcId);
  if (!def || def.tier === 3 || def.anchored === true) return false;
  return troupeOfNpc(world, npcId) === null;
}

/** 确定性组建一支 NPC 结伴出行小队（验证所有成员与站点均合法）。 */
export function formNpcTroupe(
  world: WorldState,
  kind: NpcTroupeRecord['kind'],
  events?: GameEvent[],
  explicitMembers?: readonly string[]
): NpcTroupeRecord | null {
  if (activeTroupesOf(world).length >= MAX_ACTIVE_TROUPES) return null;
  const bp = TROUPE_BLUEPRINTS.find(x => x.kind === kind) ?? TROUPE_BLUEPRINTS[0]!;
  const route = bp.route.filter(loc => Boolean(LOCATIONS[loc]));
  if (route.length < 2) return null;

  let members: string[] = [];
  if (explicitMembers?.length) {
    members = explicitMembers.filter(id => eligibleTravelNpc(world, id)).slice(0, 3);
  } else {
    const leader = bp.preferredLeaders.find(id => eligibleTravelNpc(world, id))
      ?? Object.keys(world.npc).sort().find(id => eligibleTravelNpc(world, id) && npcDefOf(world, id)?.roam === true);
    if (!leader) return null;
    members.push(leader);
    const pool = [
      ...bp.preferredCompanions.filter(id => id !== leader && eligibleTravelNpc(world, id)),
      ...Object.keys(world.npc)
        .sort()
        .filter(id => id !== leader && !bp.preferredCompanions.includes(id) && eligibleTravelNpc(world, id) && npcDefOf(world, id)?.roam === true)
        .sort((a, b) => famOf(world, leader, b) - famOf(world, leader, a))
    ];
    for (const cid of pool) {
      if (members.length >= 3) break;
      if (!members.includes(cid)) members.push(cid);
    }
  }
  if (members.length < 2) return null;

  const leaderNpcId = members[0]!;
  const id = `trp_${world.day}_${kind}_${leaderNpcId}`;
  const st = stage3StateOf(world);
  if ((st.troupes ?? []).some(t => t.id === id)) return null;

  const currentLoc = world.npc[leaderNpcId]?.loc ?? route[0]!;
  const rec: NpcTroupeRecord = {
    id,
    kind,
    title: bp.title,
    leaderNpcId,
    memberNpcIds: members,
    route,
    routeIdx: route[0] === currentLoc && route.length > 1 ? 1 : 0,
    currentLoc,
    status: 'active',
    createdDay: world.day,
    expiresDay: world.day + TROUPE_DURATION_DAYS,
    assistedPlayerIds: []
  };
  ensureStage3State(world).troupes!.push(rec);
  touchStage3State(world);

  for (let i = 0; i < members.length; i++) {
    shiftNpcMood(world, members[i]!, 1);
    for (let j = i + 1; j < members.length; j++) {
      recordTie(world, members[i]!, members[j]!, { fam: 1 }, world.tick);
    }
  }

  if (events) {
    const names = members.map(mid => npcDefOf(world, mid)?.name ?? mid).join('、');
    const destName = LOCATIONS[route[rec.routeIdx]!]?.name ?? route[rec.routeIdx]!;
    events.push({
      t: 'sys',
      text: `${names}相约结成【${rec.title}】，结伴启程往${destName}一带而去。`,
      loc: currentLoc,
      audience: 'world',
      npcId: leaderNpcId,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

export const npcCompanionTravelPlugin: LivingNpcPlugin = {
  id: 'npc_companion_travel',
  label: 'NPC 结伴出行与同行漫游',
  order: 24,
  description: '游方活人结成商旅/采药/巡防/访道结伴小队协同移动，玩家可沿途护持同行并结交全队',

  proposeDestination({ world, npcId, def, loc }) {
    if (def.tier === 3 || def.anchored === true) return undefined;
    if (isAsleep(world, npcId) || headingHome(world, npcId)) return undefined;
    if (world.hour < 3 || world.hour > 9) return undefined;

    const troupe = troupeOfNpc(world, npcId);
    if (!troupe) return undefined;
    const targetWaypoint = troupe.route[troupe.routeIdx];
    if (!targetWaypoint || !LOCATIONS[targetWaypoint]) return undefined;

    if (npcId === troupe.leaderNpcId) {
      return loc !== targetWaypoint ? targetWaypoint : undefined;
    }
    const leaderLoc = world.npc[troupe.leaderNpcId]?.loc;
    if (leaderLoc && LOCATIONS[leaderLoc] && loc !== leaderLoc) {
      return leaderLoc;
    }
    return loc !== targetWaypoint ? targetWaypoint : undefined;
  },

  onWorldTick({ world, events }) {
    const list = world.livingNpcStage3?.troupes;
    if (!list?.length) return;
    let dirty = false;

    for (const t of list) {
      if (t.status !== 'active') continue;
      if (!isNpcAliveAt(world, t.leaderNpcId)) {
        t.status = 'disbanded';
        dirty = true;
        continue;
      }
      const aliveMembers = t.memberNpcIds.filter(id => isNpcAliveAt(world, id));
      if (aliveMembers.length < 2) {
        t.status = 'disbanded';
        dirty = true;
        continue;
      }
      if (aliveMembers.length !== t.memberNpcIds.length) {
        t.memberNpcIds = aliveMembers;
        dirty = true;
      }

      const leaderLoc = world.npc[t.leaderNpcId]!.loc;
      if (leaderLoc && t.currentLoc !== leaderLoc) {
        t.currentLoc = leaderLoc;
        dirty = true;
      }
      const target = t.route[t.routeIdx];
      if (target && leaderLoc === target) {
        if (t.routeIdx + 1 < t.route.length) {
          t.routeIdx++;
          dirty = true;
        } else {
          t.status = 'completed';
          dirty = true;
          for (let i = 0; i < t.memberNpcIds.length; i++) {
            shiftNpcMood(world, t.memberNpcIds[i]!, 2);
            for (let j = i + 1; j < t.memberNpcIds.length; j++) {
              recordTie(world, t.memberNpcIds[i]!, t.memberNpcIds[j]!, { fam: 2, trust: 2 }, world.tick);
            }
          }
          const names = t.memberNpcIds.map(mid => npcDefOf(world, mid)?.name ?? mid).join('、');
          const endName = LOCATIONS[leaderLoc]?.name ?? leaderLoc;
          events.push({
            t: 'good',
            text: `【${t.title}】一路平安行至${endName}，${names}彼此拱手作别，交情更深了一层。`,
            loc: leaderLoc,
            audience: 'world',
            npcId: t.leaderNpcId,
            knowledgeSource: 'world_daily'
          });
        }
      }
    }
    if (dirty) touchStage3State(world);
  },

  onWorldDay({ world, events, day }) {
    const list = world.livingNpcStage3?.troupes;
    if (list?.length) {
      let dirty = false;
      for (const t of list) {
        if (t.status === 'active' && day > t.expiresDay) {
          t.status = 'disbanded';
          dirty = true;
        }
      }
      if (dirty) touchStage3State(world);
    }

    if (activeTroupesOf(world).length >= MAX_ACTIVE_TROUPES) return;
    const unsafe = (world.vars.route_safety ?? 55) <= 45 || (world.vars.bandit_power ?? 40) >= 55;
    const gate = draw(world, 'world-event', 'troupe', day, 'form');
    if (gate >= (unsafe ? 0.65 : 0.45)) return;

    const kinds: readonly NpcTroupeRecord['kind'][] = unsafe
      ? ['patrol', 'caravan', 'herb_hunt']
      : ['caravan', 'herb_hunt', 'pilgrimage'];
    const idx = Math.floor(draw(world, 'world-event', 'troupe-kind', day, 'pick') * kinds.length);
    formNpcTroupe(world, kinds[Math.min(kinds.length - 1, idx)]!, events);
  },

  onDescribeNpc({ world, npcId }) {
    const troupe = troupeOfNpc(world, npcId);
    if (!troupe) return undefined;
    const others = troupe.memberNpcIds
      .filter(id => id !== npcId)
      .map(id => npcDefOf(world, id)?.name ?? id);
    const nextLoc = LOCATIONS[troupe.route[troupe.routeIdx] ?? '']?.name ?? '';
    return {
      cues: [`正与${others.join('、')}结伴【${troupe.title}】${nextLoc ? `（前往${nextLoc}）` : ''}`]
    };
  }
};
