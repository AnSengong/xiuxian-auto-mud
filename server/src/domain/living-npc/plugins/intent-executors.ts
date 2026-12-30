/**
 * 插件 2：自主意图执行器（intent_executors）
 *
 * 为 `domain/npc-intent.ts` 提供除 `move_to` 之外的纯规则执行器：
 * - `persist_goal`：把合法短期目标写入 `NpcState.currentGoals`（上限 3 条，幂等去重）；
 * - `avoid`：按图上 BFS 距离选择远离目标地点/人物的一跳安全出口（不瞬移、不穿墙）；
 * - `seek_help`：同地向熟人求助，产出可追溯 `scene` 事件并小幅推进双方 `ties`；
 * - `give_hint`：同地向在场人物递出线索，产出 `scene` 事件并小幅推进双方 `ties`。
 *
 * 所有执行器保持纯函数、零随机数、零数值造假，完全符合 NpcIntent 契约红线。
 */
import type { ExitDir, GameEvent, WorldState } from '../../types.ts';
import type { NpcIntent } from '../../npc-intent.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf, staticNpcDef } from '../../npc-registry.ts';
import { randomNpcMoveAllowed } from '../../random-npc-scope.ts';
import { moveRateOf } from '../../npc-move.ts';
import { noteMoveEvaluated } from '../../lod.ts';
import { markNpcChanged } from '../../persistence-change.ts';
import { recordTie } from '../../npc-ties.ts';
import { isNpcAliveAt } from '../../personality.ts';
import type { LivingNpcPlugin } from '../contracts.ts';

export const MAX_NPC_GOALS = 3;

export interface PluggableIntentExecResult {
  events: GameEvent[];
  movedId?: string;
}

export interface PluggableIntentExecutor {
  needsDestination: boolean;
  run: (world: WorldState, intent: NpcIntent, ctx: { targetLoc?: string }) => PluggableIntentExecResult | null;
}

/** 计算全图从 origin 出发到所有可达点的最短跳数（纯函数 BFS）。 */
function bfsDistancesFrom(origin: string): Map<string, number> {
  const dist = new Map<string, number>();
  if (!LOCATIONS[origin]) return dist;
  dist.set(origin, 0);
  const q: string[] = [origin];
  while (q.length) {
    const cur = q.shift()!;
    const d = dist.get(cur)!;
    const loc = LOCATIONS[cur];
    if (!loc) continue;
    for (const nxt of Object.values(loc.exits)) {
      if (!nxt || !LOCATIONS[nxt] || dist.has(nxt)) continue;
      dist.set(nxt, d + 1);
      q.push(nxt);
    }
  }
  return dist;
}

/** 执行 `persist_goal`：把合法目标（去首尾空白，≤24 字）压入 `currentGoals` 队首，上限 3 条。 */
export function execPersistGoal(world: WorldState, intent: NpcIntent): PluggableIntentExecResult | null {
  const st = world.npc[intent.actorId];
  if (!st || !isNpcAliveAt(world, intent.actorId)) return null;
  const rawGoal = (intent.targetLocation
    ? `visit:${intent.targetLocation}`
    : (intent.reason || intent.targetId || '')).trim().slice(0, 24);
  if (!rawGoal) return null;
  const prev = Array.isArray(st.currentGoals) ? st.currentGoals.filter(g => typeof g === 'string' && g.trim() !== '') : [];
  const next = [rawGoal, ...prev.filter(g => g !== rawGoal)].slice(0, MAX_NPC_GOALS);
  if (JSON.stringify(prev) !== JSON.stringify(next)) {
    st.currentGoals = next;
    markNpcChanged(world, intent.actorId);
  }
  return { events: [] };
}

/** 执行 `avoid`：选一个使到危险点/目标的 BFS 距离严格增大的合法相邻出口迈出一步。 */
export function execAvoid(world: WorldState, intent: NpcIntent, ctx: { targetLoc?: string }): PluggableIntentExecResult | null {
  const st = world.npc[intent.actorId];
  const def = npcDefOf(world, intent.actorId);
  if (!st || !def || !isNpcAliveAt(world, intent.actorId)) return null;
  if (def.anchored === true) return null;
  const threatLoc = ctx.targetLoc ?? (intent.targetId ? world.npc[intent.targetId]?.loc : undefined) ?? intent.targetLocation;
  if (!threatLoc || !LOCATIONS[threatLoc]) return null;
  const here = LOCATIONS[st.loc];
  if (!here) return null;

  const distMap = bfsDistancesFrom(threatLoc);
  const curDist = distMap.get(st.loc) ?? 0;
  let best: { dir: ExitDir; dest: string; dist: number } | null = null;
  const exits = (Object.entries(here.exits) as Array<[ExitDir, string]>)
    .filter(([, dest]) => !!dest && !!LOCATIONS[dest])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  for (const [dir, dest] of exits) {
    if (!staticNpcDef(intent.actorId) && !randomNpcMoveAllowed(world, intent.actorId, st.loc, dest)) continue;
    const d = distMap.get(dest) ?? (curDist + 1);
    if (d > curDist && (!best || d > best.dist)) {
      best = { dir, dest, dist: d };
    }
  }
  if (!best) return null;

  st.loc = best.dest;
  st.moved++;
  markNpcChanged(world, intent.actorId);
  noteMoveEvaluated(world, intent.actorId, moveRateOf(def, st.loc));
  return {
    events: [{
      t: 'sys',
      text: `${def.name}神色微敛，避开此处动静缓步走开了。`,
      loc: st.loc,
      audience: 'scene',
      npcId: intent.actorId,
      presentAtEmission: Object.keys(world.npc).filter(id => world.npc[id]!.loc === st.loc).sort(),
      knowledgeSource: 'npc_intent'
    }],
    movedId: intent.actorId
  };
}

/** 执行 `seek_help` / `give_hint`：需与目标 NPC 同处一地，产出结构化现场事件并小幅增进双方交情。 */
function makeSameLocSocialExecutor(kind: 'seek_help' | 'give_hint'): PluggableIntentExecutor {
  return {
    needsDestination: false,
    run(world, intent) {
      const actor = world.npc[intent.actorId];
      const actorDef = npcDefOf(world, intent.actorId);
      if (!actor || !actorDef || !isNpcAliveAt(world, intent.actorId)) return null;
      const targetId = intent.targetId;
      if (!targetId || targetId === intent.actorId) return null;
      const target = world.npc[targetId];
      const targetDef = npcDefOf(world, targetId);
      if (!target || !targetDef || !isNpcAliveAt(world, targetId) || target.loc !== actor.loc) return null;

      recordTie(world, intent.actorId, targetId, { fam: 1, trust: kind === 'give_hint' ? 1 : 0 }, world.tick);
      const locName = LOCATIONS[actor.loc]?.name ?? '此地';
      const text = kind === 'seek_help'
        ? `${actorDef.name}在${locName}低声向${targetDef.name}求助，细说了眼下难处。`
        : `${actorDef.name}在${locName}向${targetDef.name}递了句要紧口信，两人各自颔首。`;
      return {
        events: [{
          t: 'sys',
          text,
          loc: actor.loc,
          audience: 'scene',
          npcId: intent.actorId,
          presentAtEmission: Object.keys(world.npc).filter(id => world.npc[id]!.loc === actor.loc).sort(),
          knowledgeSource: 'npc_intent'
        }]
      };
    }
  };
}

export const BUILTIN_LIVING_INTENT_EXECUTORS: Readonly<Partial<Record<NpcIntent['intentType'], PluggableIntentExecutor>>> = Object.freeze({
  persist_goal: { needsDestination: false, run: (w, i) => execPersistGoal(w, i) },
  avoid: { needsDestination: false, run: (w, i, ctx) => execAvoid(w, i, ctx) },
  seek_help: makeSameLocSocialExecutor('seek_help'),
  give_hint: makeSameLocSocialExecutor('give_hint')
});

export const intentExecutorsPlugin: LivingNpcPlugin = {
  id: 'intent_executors',
  label: '自主意图执行器',
  order: 10,
  description: '启用 persist_goal / avoid / seek_help / give_hint 四类纯规则 NpcIntent 执行器'
};
