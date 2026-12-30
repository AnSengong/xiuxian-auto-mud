/**
 * 插件 14：节令集市 / 论道雅集 / 回春义诊（npc_gathering）
 *
 * 为城镇与坊市注入集体节律，使游方活人不再各自散漫独行，而是按节令周期奔赴共聚：
 * 1. 全服同一时刻至多举行 1 场持续 2 个世界日的公开聚会（每 3 世界日轮换）：
 *    - `market_fair`（青石坊市大集）：商旅与散修汇聚 `yj_jie` 或 `zhenzhong`，买卖与互通有无；
 *    - `tea_salon`（悦来论道茶话）：修士与老道在 `jiushi` 煮茶论道、交流修行心得；
 *    - `medicine_clinic`（回春堂义诊药会）：陈药师在 `yaopu` 施药义诊（有 NPC 带伤或粮压高时优先开启）；
 * 2. 白昼时辰（hour 3..9）通过 `proposeDestination` 确定性吸引非坐镇、清醒的契合 NPC 前往会场，
 *    并在 `onWorldTick` 记录到场名录（上限 12 人）；
 * 3. 在 `onDescribeNpc` 透出在场人物的赴会态，同时供玩家当场参与互动并获得真实规则收益。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { headingHome, isAsleep } from '../../npc-schedule.ts';
import { draw } from '../../lod.ts';
import { npcEntityOf } from './entity-ledger.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage3State, stage3StateOf, touchStage3State } from '../stage3-store.ts';
import type { LivingNpcPlugin, NpcGatheringRecord } from '../contracts.ts';

export const GATHERING_DURATION_DAYS = 2;
export const GATHERING_CYCLE_DAYS = 3;
export const MAX_GATHERING_ATTENDEES = 12;

export function openGatheringsOf(world: WorldState, loc?: string): NpcGatheringRecord[] {
  return stage3StateOf(world).gatherings.filter(g => g.status === 'open' && (!loc || g.loc === loc));
}

function pickLivingHost(world: WorldState, preferred: readonly string[]): string | null {
  for (const id of preferred) {
    if (isNpcAliveAt(world, id)) return id;
  }
  for (const id of Object.keys(world.npc).sort()) {
    if (!isNpcAliveAt(world, id)) continue;
    const def = npcDefOf(world, id);
    if (def && def.tier <= 2) return id;
  }
  return null;
}

function collectLocalAttendees(world: WorldState, loc: string, base: readonly string[] = []): string[] {
  const out = [...base].filter(id => isNpcAliveAt(world, id));
  for (const id of Object.keys(world.npc).sort()) {
    if (out.length >= MAX_GATHERING_ATTENDEES) break;
    if (out.includes(id)) continue;
    if (!isNpcAliveAt(world, id, loc) || isAsleep(world, id)) continue;
    const def = npcDefOf(world, id);
    if (!def || def.tier === 3) continue;
    out.push(id);
  }
  return out;
}

function gatheringTemplate(world: WorldState, kind: NpcGatheringRecord['kind']): {
  loc: string;
  hostNpcId: string;
  title: string;
  summary: string;
} | null {
  if (kind === 'medicine_clinic') {
    const loc = LOCATIONS['yaopu'] ? 'yaopu' : (LOCATIONS['zhenzhong'] ? 'zhenzhong' : '');
    const hostNpcId = pickLivingHost(world, ['chenyaoshi', 'wangzhanggui']);
    if (!loc || !hostNpcId) return null;
    const hostName = npcDefOf(world, hostNpcId)?.name ?? '陈药师';
    const locName = LOCATIONS[loc]!.name;
    return {
      loc,
      hostNpcId,
      title: '回春堂义诊药会',
      summary: `${hostName}在${locName}支起药炉开设两日义诊药会，问诊施药、交流百草炮制之法。`
    };
  }
  if (kind === 'tea_salon') {
    const loc = LOCATIONS['jiushi'] ? 'jiushi' : (LOCATIONS['zhenzhong'] ? 'zhenzhong' : '');
    const hostNpcId = pickLivingHost(world, ['xuanqingzi', 'wangzhanggui']);
    if (!loc || !hostNpcId) return null;
    const hostName = npcDefOf(world, hostNpcId)?.name ?? '玄清子';
    const locName = LOCATIONS[loc]!.name;
    return {
      loc,
      hostNpcId,
      title: '悦来论道茶话',
      summary: `${hostName}邀集往来修士在${locName}温茶论道，互证修行体悟与近日见闻。`
    };
  }
  const prosperous = (world.vars.zhen_prosperity ?? 50) >= 62;
  const loc = prosperous && LOCATIONS['yj_jie']
    ? 'yj_jie'
    : (LOCATIONS['zhenzhong'] ? 'zhenzhong' : '');
  const hostNpcId = pickLivingHost(world, ['wangzhanggui', 'huolang', 'zhaotieshan']);
  if (!loc || !hostNpcId) return null;
  const hostName = npcDefOf(world, hostNpcId)?.name ?? '王掌柜';
  const locName = LOCATIONS[loc]!.name;
  return {
    loc,
    hostNpcId,
    title: loc === 'yj_jie' ? '云集坊市大集' : '青石镇节令大集',
    summary: `${locName}逢期开集，由${hostName}牵头张罗，四方商旅与游方修士陆续赶赴互通有无。`
  };
}

/** 确定性发起一场节令聚会（全服同时至多 1 场开放）。 */
export function startNpcGathering(
  world: WorldState,
  kind: NpcGatheringRecord['kind'],
  events?: GameEvent[]
): NpcGatheringRecord | null {
  if (openGatheringsOf(world).length > 0) return null;
  const tpl = gatheringTemplate(world, kind);
  if (!tpl) return null;
  const id = `gath_${world.day}_${kind}`;
  const st = stage3StateOf(world);
  if (st.gatherings.some(g => g.id === id)) return null;

  const attendees = collectLocalAttendees(world, tpl.loc, [tpl.hostNpcId]);
  const rec: NpcGatheringRecord = {
    id,
    kind,
    title: tpl.title,
    loc: tpl.loc,
    hostNpcId: tpl.hostNpcId,
    summary: tpl.summary,
    status: 'open',
    startDay: world.day,
    endDay: world.day + GATHERING_DURATION_DAYS - 1,
    attendeeNpcIds: attendees,
    attendedPlayerIds: []
  };
  ensureStage3State(world).gatherings.push(rec);
  touchStage3State(world);
  shiftNpcMood(world, tpl.hostNpcId, 1);

  if (events) {
    events.push({
      t: 'epic',
      text: `【${rec.title}】${rec.summary}`,
      loc: rec.loc,
      audience: 'world',
      npcId: rec.hostNpcId,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

function anyNpcInjured(world: WorldState): boolean {
  for (const id of Object.keys(world.npc)) {
    if (!isNpcAliveAt(world, id)) continue;
    if (npcEntityOf(world, id).injury >= 1) return true;
  }
  return false;
}

export const npcGatheringPlugin: LivingNpcPlugin = {
  id: 'npc_gathering',
  label: '节令集市与论道雅集',
  order: 22,
  description: '周期性在城镇/坊市开启大集、茶话雅集与义诊药会，驱动游方活人白昼赴约共聚',

  proposeDestination({ world, npcId, def, loc, evolutionSeq }) {
    if (def.tier === 3 || def.anchored === true) return undefined;
    if (isAsleep(world, npcId) || headingHome(world, npcId)) return undefined;
    if (world.hour < 3 || world.hour > 9) return undefined;

    const g = openGatheringsOf(world)[0];
    if (!g || g.loc === loc || !LOCATIONS[g.loc]) return undefined;
    if (npcId === g.hostNpcId) return g.loc;

    const occ = `${def.currentOccupation} ${def.occupation0} ${def.name}`;
    const ent = npcEntityOf(world, npcId);
    let interest = 0;
    if (g.kind === 'market_fair') {
      interest = (def.roam || /商|货|猎|樵|散修|游/.test(occ)) ? 0.55 : 0.15;
    } else if (g.kind === 'tea_salon') {
      interest = ((def.realm ?? 0) >= 1 || /道|修|剑|药|书/.test(occ)) ? 0.5 : 0.15;
    } else {
      interest = ent.injury >= 1 ? 0.8 : (/药|草|医|村|樵/.test(occ) ? 0.45 : 0.12);
    }
    if (draw(world, 'move', npcId, evolutionSeq, `gath-${g.id}`) < interest) {
      return g.loc;
    }
    return undefined;
  },

  onWorldTick({ world }) {
    const g = openGatheringsOf(world)[0];
    if (!g) return;
    const beforeLen = g.attendeeNpcIds.length;
    const updated = collectLocalAttendees(world, g.loc, g.attendeeNpcIds);
    if (updated.length !== beforeLen) {
      g.attendeeNpcIds = updated;
      touchStage3State(world);
    }
  },

  onWorldDay({ world, events, day }) {
    const list = world.livingNpcStage3?.gatherings;
    if (list?.length) {
      let dirty = false;
      for (const g of list) {
        if (g.status === 'open' && day > g.endDay) {
          g.status = 'ended';
          dirty = true;
        }
      }
      if (dirty) touchStage3State(world);
    }

    if (openGatheringsOf(world).length > 0) return;
    const injured = anyNpcInjured(world);
    const onCycle = day >= 2 && (day % GATHERING_CYCLE_DAYS === 0);
    if (!onCycle && !(injured && day % 2 === 0)) return;

    let kind: NpcGatheringRecord['kind'];
    if (injured && (world.vars.zhen_food_pressure ?? 30) >= 45) {
      kind = 'medicine_clinic';
    } else {
      const cycle: readonly NpcGatheringRecord['kind'][] = ['market_fair', 'tea_salon', 'medicine_clinic'];
      const pick = Math.floor(draw(world, 'world-event', 'gathering', day, 'kind') * cycle.length);
      kind = cycle[Math.min(cycle.length - 1, pick)]!;
    }
    startNpcGathering(world, kind, events);
  },

  onDescribeNpc({ world, npcId }) {
    const st = world.npc[npcId];
    if (!st) return undefined;
    const g = openGatheringsOf(world, st.loc)[0];
    if (!g) return undefined;
    if (g.hostNpcId === npcId) {
      return { cues: [`正主持【${g.title}】`] };
    }
    if (g.attendeeNpcIds.includes(npcId)) {
      return { cues: [`正在参加【${g.title}】`] };
    }
    return undefined;
  }
};
