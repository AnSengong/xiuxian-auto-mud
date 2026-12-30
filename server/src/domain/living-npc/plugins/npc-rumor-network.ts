/**
 * 插件 16：市井风闻与熟人打听网络（npc_rumor_network）
 *
 * 把全服活世界 NPC 的真实动态织成一张口耳相传的市井消息网（严格零编造、零玩家隐私）：
 * 1. 自动采撷全服公开活世界事实：开放纠纷、缺料悬赏、节令雅集、衣钵传承、师徒结缘与 NPC 突破；
 * 2. 同地清醒 NPC 见面时自然传话（货郎、王掌柜、茶博士、乞儿等市井耳目传播更快），
 *    记录每条风闻的真实知情者集合（`knownByNpcIds`，上限 16 人）；
 * 3. 风闻存续 4 个世界日后自然消散，并向业务层提供「向在场 NPC 打听风闻」的真实消息来源。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { isAsleep } from '../../npc-schedule.ts';
import { openBountiesOf } from './npc-craft-service.ts';
import { openConflictsOf } from './npc-rivalry.ts';
import { successionsOf } from './npc-succession.ts';
import { openGatheringsOf } from './npc-gathering.ts';
import { activeLineagesOf, DISCIPLINE_LABELS } from './npc-mentorship.ts';
import { activeTroupesOf } from './npc-companion-travel.ts';
import { openFactionOpsOf } from './npc-faction-dynamics.ts';
import { ensureStage3State, stage3StateOf, touchStage3State } from '../stage3-store.ts';
import type { LivingNpcPlugin, NpcRumorPacket } from '../contracts.ts';

export const RUMOR_DURATION_DAYS = 4;
export const MAX_ACTIVE_RUMORS = 12;
export const MAX_RUMOR_HOLDERS = 16;

const GOSSIP_HUB_NPCS = new Set(['huolang', 'wangzhanggui', 'chaposhi', 'qier']);

export function activeRumorsOf(world: WorldState): NpcRumorPacket[] {
  return stage3StateOf(world).rumors.filter(r => world.day <= r.expiresDay);
}

export function rumorsKnownByNpc(world: WorldState, npcId: string): NpcRumorPacket[] {
  return activeRumorsOf(world).filter(r => r.knownByNpcIds.includes(npcId));
}

function awakeNpcsAt(world: WorldState, loc: string): string[] {
  const out: string[] = [];
  for (const id of Object.keys(world.npc).sort()) {
    if (!isNpcAliveAt(world, id, loc) || isAsleep(world, id)) continue;
    const def = npcDefOf(world, id);
    if (!def || def.tier === 3) continue;
    out.push(id);
    if (out.length >= MAX_RUMOR_HOLDERS) break;
  }
  return out;
}

/** 幂等登记一条公开活世界风闻包（自动由事发地清醒在场 NPC 作为首批知情者）。 */
export function recordLivingRumor(
  world: WorldState,
  input: Omit<NpcRumorPacket, 'knownByNpcIds' | 'expiresDay'> & { initialKnownBy?: readonly string[] }
): NpcRumorPacket | null {
  if (!input.id || !input.text || !LOCATIONS[input.loc]) return null;
  const cur = stage3StateOf(world).rumors;
  if (cur.some(r => r.id === input.id)) return null;
  if (cur.filter(r => world.day <= r.expiresDay).length >= MAX_ACTIVE_RUMORS) return null;

  const initial = new Set<string>(awakeNpcsAt(world, input.loc));
  if (isNpcAliveAt(world, input.subjectNpcId)) initial.add(input.subjectNpcId);
  for (const extra of input.initialKnownBy ?? []) {
    if (isNpcAliveAt(world, extra)) initial.add(extra);
  }
  const packet: NpcRumorPacket = {
    id: input.id,
    kind: input.kind,
    loc: input.loc,
    text: input.text,
    subjectNpcId: input.subjectNpcId,
    day: input.day,
    expiresDay: input.day + RUMOR_DURATION_DAYS,
    knownByNpcIds: Array.from(initial).slice(0, MAX_RUMOR_HOLDERS)
  };
  ensureStage3State(world).rumors.push(packet);
  touchStage3State(world);
  return packet;
}

/** 从公开活世界账本与本批世界事件采撷真实风闻（零编造、零玩家隐私）。 */
export function harvestLivingRumors(world: WorldState, events?: readonly GameEvent[]): number {
  let added = 0;

  for (const g of openGatheringsOf(world)) {
    const locName = LOCATIONS[g.loc]?.name ?? g.loc;
    if (recordLivingRumor(world, {
      id: `rum_gath_${g.id}`,
      kind: 'gathering',
      loc: g.loc,
      text: `${locName}近日正开【${g.title}】，四方活人陆续往那边聚拢。`,
      subjectNpcId: g.hostNpcId,
      day: g.startDay,
      initialKnownBy: g.attendeeNpcIds
    })) added++;
  }

  for (const c of openConflictsOf(world)) {
    const nameA = npcDefOf(world, c.npcA)?.name ?? c.npcA;
    const nameB = npcDefOf(world, c.npcB)?.name ?? c.npcB;
    const locName = LOCATIONS[c.loc]?.name ?? c.loc;
    if (recordLivingRumor(world, {
      id: `rum_cfl_${c.id}`,
      kind: 'conflict',
      loc: c.loc,
      text: `听闻${nameA}与${nameB}在${locName}闹了不快，至今尚未罢休。`,
      subjectNpcId: c.npcA,
      day: c.createdDay,
      initialKnownBy: [c.npcA, c.npcB]
    })) added++;
  }

  for (const b of openBountiesOf(world)) {
    const npcName = npcDefOf(world, b.npcId)?.name ?? b.npcId;
    const locName = LOCATIONS[b.loc]?.name ?? b.loc;
    if (recordLivingRumor(world, {
      id: `rum_bty_${b.id}`,
      kind: 'bounty',
      loc: b.loc,
      text: `${locName}的${npcName}正急收「${b.itemName}」×${b.count}，愿出 ${b.rewardStones} 灵石酬劳。`,
      subjectNpcId: b.npcId,
      day: b.createdDay,
      initialKnownBy: [b.npcId]
    })) added++;
  }

  for (const s of successionsOf(world)) {
    if (world.day - s.day > 2) continue;
    const locName = LOCATIONS[s.loc]?.name ?? s.loc;
    if (recordLivingRumor(world, {
      id: `rum_suc_${s.id}`,
      kind: 'succession',
      loc: s.loc,
      text: `${s.fromNpcName}离去前把旧物托付给了${locName}的${s.heirNpcName}。`,
      subjectNpcId: s.heirNpcId,
      day: s.day,
      initialKnownBy: [s.heirNpcId]
    })) added++;
  }

  for (const l of activeLineagesOf(world)) {
    if (world.day - l.day > 2) continue;
    const locName = LOCATIONS[l.loc]?.name ?? l.loc;
    if (recordLivingRumor(world, {
      id: `rum_lin_${l.id}`,
      kind: 'lineage',
      loc: l.loc,
      text: `${locName}的${l.masterName}新近收了${l.apprenticeName}为记名弟子，传授${DISCIPLINE_LABELS[l.discipline]}。`,
      subjectNpcId: l.masterNpcId,
      day: l.day,
      initialKnownBy: [l.masterNpcId, l.apprenticeNpcId]
    })) added++;
  }

  for (const t of activeTroupesOf(world)) {
    const locName = LOCATIONS[t.currentLoc]?.name ?? t.currentLoc;
    const nextName = LOCATIONS[t.route[t.routeIdx] ?? '']?.name ?? locName;
    if (recordLivingRumor(world, {
      id: `rum_trp_${t.id}`,
      kind: 'troupe',
      loc: t.currentLoc,
      text: `【${t.title}】一行眼下正途经${locName}，打算结伴赶往${nextName}。`,
      subjectNpcId: t.leaderNpcId,
      day: t.createdDay,
      initialKnownBy: t.memberNpcIds
    })) added++;
  }

  for (const op of openFactionOpsOf(world)) {
    const locName = LOCATIONS[op.loc]?.name ?? op.loc;
    if (recordLivingRumor(world, {
      id: `rum_fop_${op.id}`,
      kind: 'faction',
      loc: op.loc,
      text: `${op.factionName}与${op.targetFactionName}近来在${locName}牵出【${op.title}】，各方都在观望。`,
      subjectNpcId: op.envoyNpcId,
      day: op.createdDay,
      initialKnownBy: [op.envoyNpcId]
    })) added++;
  }

  for (const ev of events ?? []) {
    if (ev.audience !== 'world' || !ev.npcId || !ev.loc) continue;
    if (!/突破至|破境/.test(ev.text)) continue;
    if (recordLivingRumor(world, {
      id: `rum_brk_${world.day}_${ev.npcId}`,
      kind: 'breakthrough',
      loc: ev.loc,
      text: ev.text,
      subjectNpcId: ev.npcId,
      day: world.day,
      initialKnownBy: [ev.npcId]
    })) added++;
  }

  return added;
}

/** 同地清醒 NPC 之间自然口耳相传风闻（每刻每地有界传播，防全图瞬移）。 */
export function propagateLivingRumors(world: WorldState): number {
  const active = activeRumorsOf(world);
  if (!active.length) return 0;

  const byLoc = new Map<string, string[]>();
  for (const id of Object.keys(world.npc).sort()) {
    if (!isNpcAliveAt(world, id) || isAsleep(world, id)) continue;
    const def = npcDefOf(world, id);
    if (!def || def.tier === 3) continue;
    const loc = world.npc[id]!.loc;
    const arr = byLoc.get(loc) ?? [];
    arr.push(id);
    byLoc.set(loc, arr);
  }

  let spreadCount = 0;
  let dirty = false;
  for (const loc of Array.from(byLoc.keys()).sort()) {
    const ids = byLoc.get(loc)!;
    if (ids.length < 2) continue;
    let locQuota = ids.some(id => GOSSIP_HUB_NPCS.has(id)) ? 3 : 2;
    for (const r of active) {
      if (locQuota <= 0) break;
      if (r.knownByNpcIds.length >= MAX_RUMOR_HOLDERS) continue;
      const hasTeller = ids.some(id => r.knownByNpcIds.includes(id));
      if (!hasTeller) continue;
      for (const listener of ids) {
        if (locQuota <= 0 || r.knownByNpcIds.length >= MAX_RUMOR_HOLDERS) break;
        if (r.knownByNpcIds.includes(listener)) continue;
        r.knownByNpcIds.push(listener);
        spreadCount++;
        locQuota--;
        dirty = true;
      }
    }
  }
  if (dirty) touchStage3State(world);
  return spreadCount;
}

export const npcRumorNetworkPlugin: LivingNpcPlugin = {
  id: 'npc_rumor_network',
  label: '市井风闻与熟人打听网',
  order: 60,
  description: '采撷全服真实公开活世界事件并在同地活人间自然口耳相传，供玩家向镇民打听动向',

  onWorldTick({ world, events }) {
    harvestLivingRumors(world, events);
    propagateLivingRumors(world);
  },

  onWorldDay({ world, events, day }) {
    const existing = world.livingNpcStage3?.rumors;
    if (existing?.length) {
      const kept = existing.filter(r => day <= r.expiresDay);
      if (kept.length !== existing.length) {
        world.livingNpcStage3!.rumors = kept;
        touchStage3State(world);
      }
    }
    harvestLivingRumors(world, events);
    propagateLivingRumors(world);
  },

  onDescribeNpc({ world, npcId }) {
    const count = rumorsKnownByNpc(world, npcId).length;
    if (count <= 0) return undefined;
    if (GOSSIP_HUB_NPCS.has(npcId) || count >= 2) {
      return { cues: [`腹中攒着 ${count} 则近日市井风闻`] };
    }
    return undefined;
  }
};
