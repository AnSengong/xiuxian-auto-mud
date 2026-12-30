/**
 * 插件 10：NPC 间恩怨冲突与调停底座（npc_rivalry）
 *
 * 让 NPC 之间的关系突破纯寒暄，真正长出可目击、可介入的江湖纠葛：
 * 1. 当同地两名清醒存活的 NPC（tier <= 2）彼此信任跌至负值（`trust <= -1`），
 *    或在市集压力/匪患升高时商客与游人发生摩擦，确定性立起一桩进行中纠纷（`NpcConflictRecord`）；
 * 2. 全服同时至多 4 桩开放纠纷，每桩存续 3 个世界日，到期无人调停则自然冷淡收场（双方 `trust -1`）；
 * 3. 在 `onDescribeNpc` 与场景/诊断视图透出当事双方当前的纠纷状态，供玩家通过业务层调停或选边站队。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { isAsleep } from '../../npc-schedule.ts';
import { recordTie, trustOf } from '../../npc-ties.ts';
import { draw } from '../../lod.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage2State, stage2StateOf, touchStage2State } from '../stage2-store.ts';
import type { LivingNpcPlugin, NpcConflictRecord } from '../contracts.ts';

export const MAX_OPEN_NPC_CONFLICTS = 4;
export const CONFLICT_DURATION_DAYS = 3;

const CONFLICT_TEMPLATES: Readonly<Record<NpcConflictRecord['kind'], readonly string[]>> = {
  price_clash: [
    '{a}与{b}在{loc}因一批货物的成色与账目争执不下，双方各执一词。',
    '{a}嫌{b}在{loc}压价太狠，两人话赶话顶了起来，气氛颇僵。'
  ],
  turf_dispute: [
    '{a}与{b}在{loc}为一处采药寻物的去处起了口角，谁也不肯先让一步。',
    '{a}指责{b}在{loc}抢了先手，二人眉峰紧锁，眼看就要翻脸。'
  ],
  feud: [
    '{a}与{b}在{loc}狭路相逢，旧怨重提，言语间剑拔弩张。',
    '{a}在{loc}冷眼数落{b}先前失信之举，{b}当场沉脸反唇相讥。'
  ]
};

export function openConflictsOf(world: WorldState, loc?: string): NpcConflictRecord[] {
  const list = stage2StateOf(world).conflicts;
  return list.filter(c => c.status === 'open' && (!loc || c.loc === loc));
}

function pairHasOpenConflict(conflicts: readonly NpcConflictRecord[], a: string, b: string): boolean {
  return conflicts.some(c =>
    c.status === 'open' && ((c.npcA === a && c.npcB === b) || (c.npcA === b && c.npcB === a))
  );
}

/** 确定性建立一桩 NPC 间纠纷（供日级演化与规则测试共用）。 */
export function openNpcConflict(
  world: WorldState,
  npcA: string,
  npcB: string,
  loc: string,
  kind: NpcConflictRecord['kind'],
  events?: GameEvent[]
): NpcConflictRecord | null {
  if (!npcA || !npcB || npcA === npcB) return null;
  if (!isNpcAliveAt(world, npcA) || !isNpcAliveAt(world, npcB)) return null;
  const st = stage2StateOf(world);
  if (st.conflicts.filter(c => c.status === 'open').length >= MAX_OPEN_NPC_CONFLICTS) return null;
  if (pairHasOpenConflict(st.conflicts, npcA, npcB)) return null;

  const [a, b] = npcA < npcB ? [npcA, npcB] : [npcB, npcA];
  const defA = npcDefOf(world, a);
  const defB = npcDefOf(world, b);
  if (!defA || !defB || defA.tier === 3 || defB.tier === 3) return null;

  const locName = LOCATIONS[loc]?.name ?? '街口';
  const pool = CONFLICT_TEMPLATES[kind];
  const idx = Math.floor(draw(world, 'world-event', `${a}|${b}`, world.day, 'rivalry-tpl') * pool.length);
  const summary = pool[Math.min(pool.length - 1, idx)]!
    .replace('{a}', defA.name)
    .replace('{b}', defB.name)
    .replace('{loc}', locName);

  const rec: NpcConflictRecord = {
    id: `cfl_${world.day}_${a}_${b}`,
    npcA: a,
    npcB: b,
    loc,
    kind,
    summary,
    status: 'open',
    createdDay: world.day,
    createdTick: world.tick,
    expiresDay: world.day + CONFLICT_DURATION_DAYS
  };
  const mut = ensureStage2State(world);
  if (mut.conflicts.some(c => c.id === rec.id)) return null;
  mut.conflicts.push(rec);
  touchStage2State(world);
  shiftNpcMood(world, a, -1);
  shiftNpcMood(world, b, -1);

  if (events) {
    events.push({
      t: 'sys',
      text: summary,
      loc,
      audience: 'scene',
      npcId: a,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

export const npcRivalryPlugin: LivingNpcPlugin = {
  id: 'npc_rivalry',
  label: 'NPC 间恩怨冲突',
  order: 35,
  description: '依据 NPC 间信任分歧与时局压力演化真实纠纷，供玩家调停或站队',

  onWorldDay({ world, events, day }) {
    // 1) 清理过期纠纷（无人调停 ⇒ 彼此心存芥蒂 trust -1）
    const existing = world.livingNpcStage2?.conflicts;
    if (existing?.length) {
      let dirty = false;
      for (const c of existing) {
        if (c.status === 'open' && day > c.expiresDay) {
          c.status = 'expired';
          recordTie(world, c.npcA, c.npcB, { trust: -1 }, world.tick);
          dirty = true;
        }
      }
      if (dirty) touchStage2State(world);
    }

    // 2) 检查同地清醒 NPC 对，若已有信任负值或在紧缺压力下产生摩擦，则每日至多新立 1 桩纠纷
    const openCount = openConflictsOf(world).length;
    if (openCount >= MAX_OPEN_NPC_CONFLICTS) return;

    const byLoc = new Map<string, string[]>();
    for (const id of Object.keys(world.npc).sort()) {
      if (!isNpcAliveAt(world, id) || isAsleep(world, id)) continue;
      const def = npcDefOf(world, id);
      if (!def || def.tier === 3) continue;
      const loc = world.npc[id]!.loc;
      if (!LOCATIONS[loc]) continue;
      const arr = byLoc.get(loc) ?? [];
      arr.push(id);
      byLoc.set(loc, arr);
    }

    const stress = (world.vars.zhen_food_pressure ?? 30) >= 55 || (world.vars.route_safety ?? 50) <= 40;
    for (const loc of Array.from(byLoc.keys()).sort()) {
      const ids = byLoc.get(loc)!;
      if (ids.length < 2) continue;
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          const a = ids[i]!, b = ids[j]!;
          const minTrust = Math.min(trustOf(world, a, b), trustOf(world, b, a));
          const gate = draw(world, 'world-event', `${a}|${b}`, day, 'rivalry-open');
          const shouldOpen = minTrust <= -1 ? gate < 0.65 : (stress && gate < 0.18);
          if (!shouldOpen) continue;
          const kind: NpcConflictRecord['kind'] = minTrust <= -2
            ? 'feud'
            : (LOCATIONS[loc]?.tag === '镇' ? 'price_clash' : 'turf_dispute');
          const created = openNpcConflict(world, a, b, loc, kind, events);
          if (created) return;
        }
      }
    }
  },

  onDescribeNpc({ world, npcId }) {
    const active = openConflictsOf(world).find(c => c.npcA === npcId || c.npcB === npcId);
    if (!active) return undefined;
    const otherId = active.npcA === npcId ? active.npcB : active.npcA;
    const otherName = npcDefOf(world, otherId)?.name ?? otherId;
    return {
      cues: [`眼下正与${otherName}闹着不快`]
    };
  }
};
