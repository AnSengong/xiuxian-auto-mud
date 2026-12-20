/**
 * POST_NOTICE —— **张贴告示**（T-188，镇口告示栏）。
 *
 * ## 这个动作**刻意不读 `text`**
 *
 * 玩家能决定的只有「哪一族（`notice.family`）+ 槽位填什么（`notice.slot`）」，
 * 而槽位全部来自世界闭集（`ITEMS` / `BEASTS` / `LOCATIONS`）。正文由
 * `data/notices.ts` 的模板在**落地时**渲染。
 *
 * ⇒ 于是"贴告示"这条路上**不存在**玩家原话 —— 这正是 T-092 那条泄漏链
 * （玩家原话 → NPC 知识 → 另一名玩家）被从入口掐断的地方。
 *
 * ## 它为什么**不直接写** `world.notices`
 *
 * 告示要指回一条真实的 `world_events.id`，而自增 id 要等落库才存在（D-034）。
 * 所以本动作只产出一条**带外载荷**的事件（`GameEvent.notice`），
 * 真正的落地在 `persistBatch` 里的 `notice.materializeNotices`（与 `deriveRumors` 同位置）。
 *
 * ⇒ 这里做的是"能不能贴"的**预检**（早失败、给玩家一句明白话）；
 *   真正生效的那道闸在落地处，两处同口径（都走 `notice.ts` 的函数）。
 */
import type { GameEvent, GameState } from '../types.ts';
import { registerAction } from '../action-kernel.ts';
import {
  NOTICE_BOARD_LOC, NOTICE_MAX, noticePostedOnDay, noticesOf, slotOf
} from '../notice.ts';
import { NOTICE_FAMILY_LABEL, NOTICE_FAMILIES } from '../data/notices.ts';

/**
 * 世界日：与 `notice.ts` 的日限口径一致（**同一处算术**，不在这里另写一遍）。
 * 24 刻 = 1 世界日（`npc-memory.TICKS_PER_DAY` 的同源常量）。
 */
const TICKS_PER_DAY = 24;

function doPostNotice(state: GameState, events: GameEvent[], raw: { family?: string; slot?: Record<string, unknown> } | undefined): void {
  const p = state.player;
  const w = state.world;

  /* ① 人在告示栏 —— 不在就贴不成（"告示栏在镇中心"是地点规则，不是参数格式） */
  if (p.loc !== NOTICE_BOARD_LOC) {
    events.push({ t: 'bad', text: '这里没有告示栏。要贴告示，得去镇中心。', loc: p.loc, actor: p.id });
    return;
  }

  /* ② 族 —— 闭集 */
  const family = raw?.family;
  if (typeof family !== 'string' || !(NOTICE_FAMILIES as readonly string[]).includes(family)) {
    events.push({ t: 'bad', text: '要贴哪一种？寻物、悬赏、示警、招人，总得选一样。', loc: p.loc, actor: p.id });
    return;
  }

  /* ③ 槽位 —— 世界闭集（**唯一校验口** `slotOf`） */
  const slot = slotOf(family as never, (raw?.slot ?? {}) as never);
  if (!slot) {
    events.push({ t: 'bad', text: '这张告示填的东西不对，换一样再贴。', loc: p.loc, actor: p.id });
    return;
  }

  /* ④ 日限（与落地处同一道算术 —— 这里只是"早说一句"，真正的闸在 `postNotice`） */
  const day = Math.floor((Number.isFinite(w.tick) ? Math.trunc(w.tick) : 0) / TICKS_PER_DAY);
  if (noticePostedOnDay(w, p.id, day)) {
    events.push({ t: 'bad', text: '同一日只贴得一张，明日再来。', loc: p.loc, actor: p.id });
    return;
  }

  /* ⑤ 上界：栏上满了就不能再贴（**不挤掉别人的**） */
  if (noticesOf(w).length >= NOTICE_MAX) {
    events.push({ t: 'bad', text: '告示栏贴满了，等揭下一张再说。', loc: p.loc, actor: p.id });
    return;
  }

  /*
   * ⑥ 产出事件 —— 带外载荷 `notice` 只带**族与槽位**，不带正文。
   *
   * 档位用 `sys`：它不带 `npcId` ⇒ 不会命中 relations 的"搭话"规则（`directed: true`），
   * 于是"贴张告示"不会顺手涨一圈好感。`audience: 'scene'` —— 同地点的人看得见你在这儿贴东西。
   */
  events.push({
    t: 'sys',
    text: '你在告示栏上贴了一张' + NOTICE_FAMILY_LABEL[family as never] + '。',
    loc: p.loc,
    actor: p.id,
    audience: 'scene',
    notice: { family: family as never, slot }
  });
}

registerAction('post_notice', (state, events, action) =>
  doPostNotice(state, events, action.notice as { family?: string; slot?: Record<string, unknown> } | undefined));
