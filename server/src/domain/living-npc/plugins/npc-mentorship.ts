/**
 * 插件 15：名师指点与师徒传承脉络（npc_mentorship）
 *
 * 为活世界补齐修仙语境最核心的「师承脉络」：
 * 1. **名师资格判定**（`mentorProfileFor`）：识别镇中匠师/前辈（陈药师·丹道、赵铁山·炼体锻器、
 *    玄清子·符阵悟心、考核长老·吐纳心法、李慕白·剑意武技）及高境持久活人（`realm >= 2`）；
 * 2. **NPC 间师徒结缘**：每日演化时，同地相熟的资深名师与后辈活人可结成有界师徒脉络（全服至多 6 对），
 *    互增 `ties` 信任与心绪，并在 `npc_succession` 寿终托付时享有衣钵第一顺位；
 * 3. **玩家拜师请益**：向业务层输出名师科目、检定属性、门槛与香火费，供玩家当面请益得修为与传承印记。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf, staticNpcDef } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { isAsleep } from '../../npc-schedule.ts';
import { famOf, recordTie } from '../../npc-ties.ts';
import { draw } from '../../lod.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage3State, stage3StateOf, touchStage3State } from '../stage3-store.ts';
import type { LivingNpcPlugin, NpcLineageRecord } from '../contracts.ts';

export const MAX_ACTIVE_LINEAGES = 6;

export type MentorDiscipline = NpcLineageRecord['discipline'];

export const DISCIPLINE_LABELS: Readonly<Record<MentorDiscipline, string>> = {
  alchemy: '丹道百草',
  forge: '炼体锻器',
  talisman: '符阵悟心',
  cultivation: '吐纳心法',
  martial: '剑意武技'
};

export interface MentorProfile {
  readonly npcId: string;
  readonly discipline: MentorDiscipline;
  readonly disciplineLabel: string;
  readonly checkAttr: 'insight' | 'resolve' | 'sense' | 'constitution';
  readonly minRelation: number;
  readonly baseFee: number;
  readonly teachingTitle: string;
}

const STATIC_MENTORS: Readonly<Record<string, Omit<MentorProfile, 'npcId' | 'disciplineLabel'>>> = {
  chenyaoshi: {
    discipline: 'alchemy',
    checkAttr: 'insight',
    minRelation: 4,
    baseFee: 10,
    teachingTitle: '辨药控火指点'
  },
  zhaotieshan: {
    discipline: 'forge',
    checkAttr: 'constitution',
    minRelation: 4,
    baseFee: 10,
    teachingTitle: '锻骨运劲指点'
  },
  xuanqingzi: {
    discipline: 'talisman',
    checkAttr: 'sense',
    minRelation: 4,
    baseFee: 10,
    teachingTitle: '符箓静心点拨'
  },
  kaohe_zhanglao: {
    discipline: 'cultivation',
    checkAttr: 'resolve',
    minRelation: 4,
    baseFee: 12,
    teachingTitle: '问心吐纳点拨'
  },
  limubai: {
    discipline: 'martial',
    checkAttr: 'resolve',
    minRelation: 6,
    baseFee: 0,
    teachingTitle: '青衣剑意一语'
  }
};

/** 查询某名存活 NPC 是否具备名师指点资格与所擅科目。 */
export function mentorProfileFor(world: WorldState, npcId: string): MentorProfile | null {
  if (!isNpcAliveAt(world, npcId)) return null;
  const def = npcDefOf(world, npcId);
  if (!def) return null;

  const fixed = STATIC_MENTORS[npcId];
  if (fixed) {
    return {
      npcId,
      ...fixed,
      disciplineLabel: DISCIPLINE_LABELS[fixed.discipline]
    };
  }
  const realm = def.realm ?? 0;
  if (def.persistence === 'transient' || realm < 2) return null;

  const hay = `${def.currentOccupation} ${def.occupation0} ${def.name} ${def.desc ?? ''}`;
  let discipline: MentorDiscipline = 'cultivation';
  let checkAttr: 'insight' | 'resolve' | 'sense' | 'constitution' = 'resolve';
  let teachingTitle = '吐纳修行点拨';
  if (/药|丹|医|草/.test(hay)) {
    discipline = 'alchemy'; checkAttr = 'insight'; teachingTitle = '丹草调息指点';
  } else if (/铁|锻|匠|锤/.test(hay)) {
    discipline = 'forge'; checkAttr = 'constitution'; teachingTitle = '淬体锻器指点';
  } else if (/道|符|阵|卦/.test(hay)) {
    discipline = 'talisman'; checkAttr = 'sense'; teachingTitle = '符阵灵机指点';
  } else if (/剑|刀|武|镖|猎/.test(hay)) {
    discipline = 'martial'; checkAttr = 'resolve'; teachingTitle = '临阵身法指点';
  }
  return {
    npcId,
    discipline,
    disciplineLabel: DISCIPLINE_LABELS[discipline],
    checkAttr,
    minRelation: 4,
    baseFee: 10,
    teachingTitle
  };
}

export function activeLineagesOf(world: WorldState): NpcLineageRecord[] {
  return stage3StateOf(world).lineages.filter(l => l.active);
}

export function apprenticesOfMaster(world: WorldState, masterNpcId: string): NpcLineageRecord[] {
  return activeLineagesOf(world).filter(l => l.masterNpcId === masterNpcId);
}

export function masterOfApprentice(world: WorldState, apprenticeNpcId: string): NpcLineageRecord | null {
  return activeLineagesOf(world).find(l => l.apprenticeNpcId === apprenticeNpcId) ?? null;
}

/** 确定性建立一对 NPC 师徒传承关系（幂等、有界）。 */
export function establishNpcLineage(
  world: WorldState,
  masterNpcId: string,
  apprenticeNpcId: string,
  events?: GameEvent[]
): NpcLineageRecord | null {
  if (!masterNpcId || !apprenticeNpcId || masterNpcId === apprenticeNpcId) return null;
  if (!isNpcAliveAt(world, masterNpcId) || !isNpcAliveAt(world, apprenticeNpcId)) return null;
  const profile = mentorProfileFor(world, masterNpcId);
  const masterDef = npcDefOf(world, masterNpcId);
  const appDef = npcDefOf(world, apprenticeNpcId);
  if (!profile || !masterDef || !appDef || appDef.tier === 3) return null;
  if (appDef.persistence === 'transient' && staticNpcDef(apprenticeNpcId) === null) return null;
  if (activeLineagesOf(world).length >= MAX_ACTIVE_LINEAGES) return null;
  if (masterOfApprentice(world, apprenticeNpcId)) return null;
  if (apprenticesOfMaster(world, masterNpcId).length >= 2) return null;

  const loc = world.npc[masterNpcId]?.loc ?? 'zhenzhong';
  const rec: NpcLineageRecord = {
    id: `lin_${world.day}_${masterNpcId}_${apprenticeNpcId}`,
    masterNpcId,
    masterName: masterDef.name,
    apprenticeNpcId,
    apprenticeName: appDef.name,
    discipline: profile.discipline,
    loc,
    day: world.day,
    active: true
  };
  const st = ensureStage3State(world);
  if (st.lineages.some(l => l.id === rec.id)) return null;
  st.lineages.push(rec);
  touchStage3State(world);

  recordTie(world, masterNpcId, apprenticeNpcId, { fam: 2, trust: 2 }, world.tick);
  shiftNpcMood(world, masterNpcId, 1);
  shiftNpcMood(world, apprenticeNpcId, 2);

  if (events) {
    const locName = LOCATIONS[loc]?.name ?? '此间';
    events.push({
      t: 'epic',
      text: `${masterDef.name}在${locName}收${appDef.name}为记名弟子，传授${profile.disciplineLabel}之艺。`,
      loc,
      audience: 'world',
      npcId: masterNpcId,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

export const npcMentorshipPlugin: LivingNpcPlugin = {
  id: 'npc_mentorship',
  label: '名师指点与师徒传承',
  order: 48,
  description: '在资深匠师与后辈活人间结成师徒传承（优先承接衣钵），并支持玩家当面请益得修为',

  onWorldDay({ world, events, day }) {
    const existing = world.livingNpcStage3?.lineages;
    if (existing?.length) {
      let dirty = false;
      for (const l of existing) {
        if (!l.active) continue;
        if (!isNpcAliveAt(world, l.masterNpcId) || !isNpcAliveAt(world, l.apprenticeNpcId)) {
          l.active = false;
          dirty = true;
          continue;
        }
        // 同地师徒日常互相砥砺
        if (world.npc[l.masterNpcId]?.loc === world.npc[l.apprenticeNpcId]?.loc) {
          recordTie(world, l.masterNpcId, l.apprenticeNpcId, { trust: 1 }, world.tick);
          shiftNpcMood(world, l.apprenticeNpcId, 1);
        }
      }
      if (dirty) touchStage3State(world);
    }

    if (activeLineagesOf(world).length >= MAX_ACTIVE_LINEAGES) return;

    const byLoc = new Map<string, string[]>();
    for (const id of Object.keys(world.npc).sort()) {
      if (!isNpcAliveAt(world, id) || isAsleep(world, id)) continue;
      const loc = world.npc[id]!.loc;
      if (!LOCATIONS[loc]) continue;
      const arr = byLoc.get(loc) ?? [];
      arr.push(id);
      byLoc.set(loc, arr);
    }

    for (const loc of Array.from(byLoc.keys()).sort()) {
      const ids = byLoc.get(loc)!;
      if (ids.length < 2) continue;
      const masters = ids.filter(id => mentorProfileFor(world, id) !== null && apprenticesOfMaster(world, id).length < 2);
      if (!masters.length) continue;
      for (const masterId of masters) {
        const masterRealm = npcDefOf(world, masterId)?.realm ?? 0;
        for (const candId of ids) {
          if (candId === masterId) continue;
          if (masterOfApprentice(world, candId)) continue;
          const candDef = npcDefOf(world, candId);
          if (!candDef || candDef.tier === 3) continue;
          if (candDef.persistence === 'transient' && staticNpcDef(candId) === null) continue;
          if ((candDef.realm ?? 0) > Math.max(1, masterRealm)) continue;
          if (STATIC_MENTORS[candId]) continue; // 固定宗师不互相拜师

          const fam = famOf(world, masterId, candId);
          const gate = draw(world, 'world-event', `${masterId}|${candId}`, day, 'mentorship');
          if (fam >= 2 ? gate < 0.45 : gate < 0.14) {
            const created = establishNpcLineage(world, masterId, candId, events);
            if (created) return; // 每日至多结缘 1 对
          }
        }
      }
    }
  },

  onDescribeNpc({ world, npcId }) {
    const cues: string[] = [];
    const apps = apprenticesOfMaster(world, npcId);
    if (apps.length) {
      cues.push(`门下弟子：${apps.map(a => a.apprenticeName).join('、')}`);
    }
    const master = masterOfApprentice(world, npcId);
    if (master) {
      cues.push(`师从${master.masterName}研习${DISCIPLINE_LABELS[master.discipline]}`);
    }
    return cues.length ? { cues } : undefined;
  }
};
