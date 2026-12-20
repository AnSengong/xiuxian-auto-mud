/**
 * ESCORT_START —— **护送「真跟随」的起手**（C2-52d · AnSen 2026-10-09 批的方案②＝**行程绑定**）。
 *
 * 设计稿：`docs/CH2-M5-AI-CONTENT-SPEC.md` §11.5。三条已批口径：
 *   ㈠ 走**行程绑定**（在玩家自己的 `flags.journey` 上挂 `escort`，**不动世界钟语义**）；
 *   ㈡ 接受「**他的位置跟着你走、对别的玩家可见**」（NPC 位置本来就是世界共享状态）；
 *   ㈢ **他只"走散"，不会"死"** —— 本动作与行程全程不碰 `npc.departed`，也不写任何战斗致死路径。
 *
 * 与 `travel` 的关系：**起手之后就是普通行程** —— 每格由 `settleJourney` 结算（那里顺带把随行的人挪过去），
 * 半路停下 / 伤重 / 出了动静 / 走完，全部沿用既有 `travel` 的收尾（**本文件不另造一套行程机**）。
 *
 * 动作形状：`{ type: 'escort_start', id: <npcId>, name: <目的地地点 key> }`
 *
 * 拒绝路径（每条都不推进时间、都不改状态 —— 与 `drop` 同一条纪律）：
 *   · 不在赶路才能起手（`flags.journey` 已存在 ⇒ 拒绝，先把这一趟走完或停下）；
 *   · 人要在眼前、且没有离场（`world.npc[id].loc === p.loc`、`!departed`）；
 *   · **锚定的人不带走**（`anchored: true` 的先例：坐镇问心殿的长老不该被拉走 —— 见 `data` 里的 `anchored`）；
 *   · 目的地要真实存在、且与当前位置**不同**；路线要**走熟**（`visitedRoute`，与 `travel` 同一判据）；
 *   · 精力要够（与 `travel` 同一读口 `staminaOf`）。
 */
import { bindEscortQuest, escortable, escortOwners, escortQuest, trackEscortTraveler, moveEscort, finishEscort } from '../escort.ts';
import { finishPledgeEscort } from '../pledge-lifecycle.ts';
import type { GameEvent, GameState, PlayerQuest } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { npcDefOf } from '../npc-registry.ts';
import { registerAction } from '../action-kernel.ts';
import { visitedRoute } from '../travel.ts';
import { doMove } from './move.ts';
import { journeyStepMsOf, spendStamina, staminaOf, tiredText } from '../stamina.ts';

export function doEscortStart(state: GameState, events: GameEvent[], npcId: string, to: string, boundQuest?: PlayerQuest): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  const now = state.now;

  if (!npcId || !npcDefOf(state.world, npcId)) {
    events.push({ t: 'sys', text: '要送谁一程？', ...at });
    return;
  }
  const def = npcDefOf(state.world, npcId)!;
  const npc = state.world.npc[npcId];
  if (!npc || npc.departed || npc.loc !== p.loc) {
    events.push({ t: 'sys', text: def.name + '不在你眼前，没法同行。', ...at });
    return;
  }
  /* ⚠️ 「锚定」的人不带走：与 `anchored: true` 的既有先例同一条口径（坐镇某处的人不离开） */
  if (!escortable(state.world, npcId)) {
    events.push({ t: 'sys', text: def.name + '得守在这里，走不开。', ...at });
    return;
  }
  if (escortOwners(state.world, npcId).some(id => id !== p.id)) {
    events.push({ t: 'sys', text: def.name + '正与别人同行。', ...at }); return;
  }
  if (p.flags.journey) {
    events.push({ t: 'sys', text: '你正在赶路。先把这一趟走完，或者停下来。', ...at });
    return;
  }
  if (!to || !LOCATIONS[to]) {
    events.push({ t: 'sys', text: '要送他到哪儿？', ...at });
    return;
  }
  if (to === p.loc) {
    events.push({ t: 'sys', text: '你们已经在' + LOCATIONS[to]!.name + '了。', ...at });
    return;
  }
  const route = visitedRoute(p, to);
  if (!route) {
    events.push({ t: 'sys', text: '去' + LOCATIONS[to]!.name + '的路你还没走熟 —— 带人上路得先自己走通。', ...at });
    return;
  }
  if (now === undefined) {
    /* 没注入 `now`（parity / 历史用例）⇒ 不启用行程机制（与 `travel` 的旧路径同一条口径：绝不悄悄改行为） */
    events.push({ t: 'sys', text: '这会儿不便上路。', ...at });
    return;
  }
  if (staminaOf(p, now) < route.length) {
    events.push({ t: 'bad', text: tiredText(p, route.length, now), ...at });
    return;
  }

  const q = boundQuest ?? escortQuest(state.world, p, to);
  if (q?.pledge && (!boundQuest || q.issuerNpcId !== npcId || q.pledge.destinationId !== to
    || q.pledge.playerId !== p.id || q.acceptedTick === undefined || q.pledge.stage !== 'en_route')) return;
  const escort = { npcId, ...(q ? { questId: q.id } : {}) };
  trackEscortTraveler(state.world, p);
  /* 相邻一格：即时到 —— 人跟着一起到（与 `travel` 的 `route.length === 1` 分支同形） */
  if (route.length === 1) {
    const before = p.loc;
    // Reserve through doMove's world evolution; discard on rejection without binding a quest.
    p.flags.journey = { to, route: [...route], done: 0, startAt: now, stepMs: journeyStepMsOf(p), escort };
    doMove(state, events, route[0]!);
    if (p.loc !== before) {
      spendStamina(p, 1, now);
      if (p.hp > 0) moveEscort(state.world, npcId, p.loc);
      bindEscortQuest(q, npcId);
      finishPledgeEscort(state, events, p.hp > 0);
      if (p.hp > 0) events.push({ t: 'good', text: '你与' + def.name + '一前一后，到了' + (LOCATIONS[p.loc]?.name ?? '') + '。', ...at, npcId });
    }
    delete p.flags.journey;
    return;
  }

  bindEscortQuest(q, npcId);
  p.flags.journey = { to, route: [...route], done: 0, startAt: now, stepMs: journeyStepMsOf(p), escort };
  events.push({
    t: 'good',
    text: '你与' + def.name + '一前一后上路，往【' + LOCATIONS[to]!.name + '】去 —— '
      + route.length + ' 段路，约 ' + Math.round(route.length * journeyStepMsOf(p) / 1000) + ' 秒。路上要停，随时可以停下。',
    ...at, npcId
  });
}

registerAction('escort_start', (state, events, action) => doEscortStart(state, events, action.id ?? '', action.name ?? ''));


