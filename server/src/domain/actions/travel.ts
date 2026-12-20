import { finishPledgeEscort } from '../pledge-lifecycle.ts';
import { escortStillTogether, finishEscort, moveEscort, trackEscortTraveler } from '../escort.ts';
/**
 * TRAVEL —— 赶路。**每一段 1 时辰**（T-163 / D-186）。
 *
 * `{ type: 'travel', id: 目的地 }`：沿**去过的路**一段一段走过去。
 *
 * ## 它是什么：**连续按几次「移动」**
 *
 * 每一段都是一次完整的 `doMove`（同样的叙述、同样的进出播报、同样的 `afterAction(1)`）：
 * 世界一个时辰一个时辰地走，走到的地方照常有人、有事、有认得你的人打招呼。
 * 它不省时间、不绕过任何地点规则；省的只是玩家一段一段点的手。
 *
 * ## 半路停下
 *
 * 每段之后判一次：伤重倒下（`hp <= 0`）· 世界在这一刻演出了故事（`epic`）⇒ 就在这一站停下，
 * 不硬拽玩家走完（剩下的路他可以再点一次）。
 * 例外：青云山脚每次进门都有的那句景语（`SHANXIA_GAZE`）不算 —— 途经的地方都去过，那是重复的景，
 * 算上它，去山门以上的每一趟都会被拦在山脚。
 *
 * ## 任务进度：每一站都判一次
 *
 * `performAction` 只在整个动作之后跑一次 `advanceQuests` —— 而有的判据看"此刻人在哪"
 * （《账本》第 3 级：人在青云山门）。只在终点判，穿过山门去演武台就会**漏掉**这一级。
 * 所以每走一段就以一次 `move` 的身份判一次（与连点 N 次移动逐一等价）；进了级（总会写 `epic`）⇒ 停在这一站。
 * 外层那一次随后再跑是幂等的（只在"下一级"成立时前进）。
 *
 * ## 找不到路
 *
 * 目的地没去过 / 途中有没去过的节点 / 超过 `TRAVEL_MAX_HOPS` 段 ⇒ 一句话回绝，**不推进时间**。
 * 找路的规则在 `travel.visitedRoute`（纯函数）；这里只负责"走"。
 */
import type { GameEvent, GameState } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { registerAction } from '../action-kernel.ts';
import { visitedRoute } from '../travel.ts';
import { doMove, SHANXIA_GAZE } from './move.ts';
import { closePeerInvitation } from '../sect-peer-interaction.ts';
import { onSectArrival } from '../sect-proactive.ts';
import { advanceQuests } from '../questline.ts';
import { journeyDueSteps, journeyStepMsOf, spendStamina, staminaOf, tiredText } from '../stamina.ts';
import { carriageQuoteOf } from '../carriage.ts';
import { changeStones } from '../stone-wallet.ts';
import { commitSwordTrip, swordQuoteOf } from '../flying-sword.ts';
import { swordTierDef } from '../data/flying-sword.ts';

/*
 * ★ **T-174d：赶路有路程**（AnSen 2026-10-01：「赶路特别是远路，扣精力也扣时间」「赶路每格 5 秒吧」）。
 *
 * 扣的是**玩家自己的真实时间**，不是全服共享的世界钟（设计稿 §3.2：后者正是审查 P0-1 的病根）：
 *   · 相邻一格：即时到，1 点精力（MUD 手感）；
 *   · 多格：记下行程（`flags.journey`），每格 `journeyStepMsOf(p)` 毫秒到点一格；
 *     到点的格子在**下一次动作**时结算（前端到点自动发 `travel/step`；关了页面回来，任何动作都会先补结算）；
 *     每结算一格走一次 `doMove`（叙述 / 进出场播报 / 主线推进与一口气赶路时完全相同）、扣 1 点精力；
 *   · 路上出了动静（进门演出之类的 epic）⇒ 自动停下，与旧版「半路上出了动静」同一判据。
 * `GameState.now` 没注入（parity / 历史用例）⇒ 走下面的旧路径：一口气走完，行为逐字节不变。
 */

/** 结算这趟路到 `now` 为止该走完的格子（Gateway 在**每个动作之前**调用；没有行程 ⇒ 无事） */
export function settleJourney(state: GameState, events: GameEvent[], now: number): void {
  const p = state.player;
  const j = p.flags.journey;
  if (!j) return;
  if (j.escort) {
    trackEscortTraveler(state.world, p);
    if (!escortStillTogether(state.world, p)) { finishPledgeEscort(state, events, false); return; }
  }
  const due = journeyDueSteps(j, now);
  while (p.flags.journey && j.done < due) {
    const dir = j.route[j.done]!;
    const mark = events.length;
    const before = p.loc;
    doMove(state, events, dir);
    if (p.loc === before) {
      /* 路走不通了（理论上不会：路线出发时就冻结了；兜底而已）⇒ 停在原地 */
      finishPledgeEscort(state, events, false); delete p.flags.journey;
      events.push({ t: 'sys', text: '前面的路走不通，你停了下来。', loc: p.loc, actor: p.id, audience: 'self' });
      return;
    }
    j.done++;
    if (j.escort && p.hp > 0) moveEscort(state.world, j.escort.npcId, p.loc);
    /* ★ C2-24：坐车马的精力出发时已付清；★ FLYING-SWORD-01：御剑同理（灵力 / 精力 / 耐久出发时付清） */
    if (!j.mode) spendStamina(p, 1, now);
    advanceQuests(state, events, { type: 'move', dir });
    if (p.hp <= 0) { finishPledgeEscort(state, events, false); delete p.flags.journey; return; }
    if (j.done >= j.route.length) { finishPledgeEscort(state, events, true); delete p.flags.journey; onSectArrival(state,events); return; }
    if (events.slice(mark).some((e) => e.t === 'epic' && e.text !== SHANXIA_GAZE)) {
      finishPledgeEscort(state, events, false); delete p.flags.journey;
      events.push({ t: 'sys', text: '半路上出了动静，你停下了脚步。', loc: p.loc, actor: p.id, audience: 'self' });
      return;
    }
  }
}

/** 在路上时还能做的事：观察 · 说话 · 停下 / 结算（其余一律拦住 —— 防止人在路上还能在原地买卖） */
export function journeyAllows(action: { type: string; name?: string }): boolean {
  if (action.type === 'look' || action.type === 'say') return true;
  return action.type === 'travel' && (action.name === 'step' || action.name === 'stop');
}

function doTravel(state: GameState, events: GameEvent[], to: string, name?: string, text?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  const now = state.now;

  /* ★ T-174d：到点结算 / 停下（结算本身已由 Gateway 在动作之前做完） */
  if (name === 'step') return;
  if (name === 'carriage') { doCarriage(state, events, to); return; }
  if (name === 'sword') { doSword(state, events, to, text); return; }
  if (name === 'stop') {
    if (!p.flags.journey) { events.push({ t: 'sys', text: '你并没有在赶路。', ...at }); return; }
    const dest = LOCATIONS[p.flags.journey.to]?.name ?? '前面';
    finishPledgeEscort(state, events, false, true); delete p.flags.journey;
    events.push({ t: 'sys', text: '你在【' + (LOCATIONS[p.loc]?.name ?? '') + '】停下了脚步，不再往' + dest + '去。', ...at });
    return;
  }

  if (!to || !LOCATIONS[to]) {
    events.push({ t: 'sys', text: '要去哪儿？', ...at });
    return;
  }
  if (to === p.loc) {
    events.push({ t: 'sys', text: '你已经在' + LOCATIONS[to]!.name + '了。', ...at });
    return;
  }
  const route = visitedRoute(p, to);
  if (!route) {
    events.push({
      t: 'sys',
      text: '去' + LOCATIONS[to]!.name + '的路你还没走熟 —— 只有去过的地方之间才能一口气赶过去，先一段一段走出来。',
      ...at
    });
    return;
  }

  /* ★ T-174d：精力生效时的新路径 —— 相邻一格即时；多格记行程，按路程逐格到 */
  if (now !== undefined) {
    if (staminaOf(p, now) < route.length) {
      events.push({ t: 'bad', text: tiredText(p, route.length, now), ...at });
      return;
    }
    if (route.length === 1) {
      const before = p.loc;
      doMove(state, events, route[0]);
      if (p.loc !== before) spendStamina(p, 1, now);
      return;
    }
    const stepMs = journeyStepMsOf(p);
    closePeerInvitation(p,state.world,'leave');
    p.flags.journey = { to, route: [...route], done: 0, startAt: now, stepMs };
    events.push({
      t: 'sys',
      text: '你动身往【' + LOCATIONS[to]!.name + '】去 —— ' + route.length + ' 段路，约 ' + Math.round(route.length * stepMs / 1000) + ' 秒。路上要停，随时可以停下。',
      ...at
    });
    return;
  }

  for (let i = 0; i < route.length; i++) {
    const mark = events.length;
    const before = p.loc;
    doMove(state, events, route[i],i===route.length-1);
    /* ★ C2-23：某一段被门禁拒了 ⇒ 停在原地（不拿下一段方向从错误的地方继续走） */
    if (p.loc === before) return;
    if (i === route.length - 1) return;
    if (p.hp <= 0) return;
    advanceQuests(state, events, { type: 'move', dir: route[i] });
    if (events.slice(mark).some((e) => e.t === 'epic' && e.text !== SHANXIA_GAZE)) {
      events.push({ t: 'sys', text: '半路上出了动静，你停下了脚步。', loc: p.loc, actor: p.id, audience: 'self' });
      return;
    }
  }
}

/**
 * ★ C2-24 / D-297：坐车马 —— 资格 / 车资 / 精力都由 carriageQuoteOf 判（报价与提交同一份判据）；
 * 付了钱才出发；仍逐段经 doMove（危险度 / 门禁 / 主线不跳过）。没注入时钟（parity / 规则测试）⇒ 一口气走完。
 */
function doCarriage(state: GameState, events: GameEvent[], to: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  if (!to || !LOCATIONS[to]) { events.push({ t: 'sys', text: '要坐车去哪儿？', ...at }); return; }
  const q = carriageQuoteOf(p, to, state.now, state.world);
  if (!q) { events.push({ t: 'sys', text: '去' + LOCATIONS[to]!.name + '的路你还没走熟，车夫也不认得。', ...at }); return; }
  if (!q.ok) { events.push({ t: 'sys', text: q.reason!, ...at }); return; }
  if (!changeStones(p, { low: -q.cost })) { events.push({ t: 'sys', text: '车资不够。', ...at }); return; }
  const route = visitedRoute(p, to)!;
  const now = state.now;
  events.push({ t: 'sys', text: '你付了 ' + q.cost + ' 块下品灵石的车资，雇车往【' + LOCATIONS[to]!.name + '】去 —— ' + q.steps + ' 段路，约 ' + q.seconds + ' 秒。路上要停，随时可以停下。', ...at, memo: true });
  if (now !== undefined) {
    spendStamina(p, q.stamina, now);
    closePeerInvitation(p,state.world,'leave');
    p.flags.journey = { to, route: [...route], done: 0, startAt: now, stepMs: q.stepMs, mode: 'carriage' };
    return;
  }
  for (let i = 0; i < route.length; i++) {
    const before = p.loc;
    doMove(state, events, route[i],i===route.length-1);
    if (p.loc === before || p.hp <= 0) return;
  }
}

/**
 * ★ FLYING-SWORD-01 / D-FLYING-SWORD-01：御剑 —— 资格 / 灵力 / 精力 / 耐久都由 swordQuoteOf 判（报价与提交同一份判据）；
 * 验过才付；仍逐段经 doMove（危险度 / 门禁 / 主线不跳过）。`text` = 玩家指定的飞剑物品名（缺省用能驾驭的最高档）。
 * 没注入时钟（parity / 规则测试）⇒ 一口气走完。
 */
function doSword(state: GameState, events: GameEvent[], to: string, choice?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  if (!to || !LOCATIONS[to]) { events.push({ t: 'sys', text: '要御剑去哪儿？', ...at }); return; }
  const q = swordQuoteOf(p, to, state.now, choice || undefined);
  if (!q) { events.push({ t: 'sys', text: '眼下还不能御剑去' + LOCATIONS[to]!.name + '。', ...at }); return; }
  if (!q.ok) { events.push({ t: 'sys', text: q.reason!, ...at }); return; }
  const route = visitedRoute(p, to)!;
  const now = state.now;
  const broke = commitSwordTrip(p, q, now);
  events.push({
    t: 'sys', ...at, memo: true,
    text: '你祭起' + q.item + '，御剑往【' + LOCATIONS[to]!.name + '】去 —— ' + q.steps + ' 段路，约 ' + q.seconds + ' 秒。路上要停，随时可以停下。'
  });
  if (broke) events.push({ t: 'bad', ...at, text: q.item + '的剑身在这一趟里寸寸裂开 —— 它撑不到下一回了。' });
  else if (!q.loan && q.durability! - 1 <= Math.max(1, Math.ceil(swordTierDef(q.tier!)!.durability / 10))) {
    events.push({ t: 'sys', ...at, text: q.item + '已薄得透光，只剩 ' + (q.durability! - 1) + ' 趟了，早些去铁匠铺修补。' });
  }
  if (now !== undefined) {
    closePeerInvitation(p, state.world, 'leave');
    p.flags.journey = { to, route: [...route], done: 0, startAt: now, stepMs: q.stepMs!, mode: 'sword' };
    return;
  }
  for (let i = 0; i < route.length; i++) {
    const before = p.loc;
    doMove(state, events, route[i], i === route.length - 1);
    if (p.loc === before || p.hp <= 0) return;
  }
}

registerAction('travel', (state, events, action) => doTravel(state, events, action.id ?? '', action.name, action.text));
