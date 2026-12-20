/**
 * 开场文本 —— PRD §31「第一分钟体验」。
 * PRD 原文：**这是必须优先做出来的内容。**
 *
 * 这里刻意不写成一大段，而是拆成若干事件，让前端逐条渲染出"慢慢睁开眼"的节奏。
 */
import type { GameState, GameEvent } from './types.ts';
import { LOCATIONS, SHICHEN } from './world-data.ts';
import { npcDefOf } from './npc-registry.ts';
import { MORTAL_OPENINGS, MORTAL_OPENING_FALLBACK } from './data/chapter1.ts';

/** 青衣人此刻是否与玩家同处一地（决定开场是否演出那场戏） */
function strangerHere(state: GameState): boolean {
  const st = state.world.npc['limubai'];
  return !!st && st.loc === state.player.loc;
}

/**
 * 生成玩家的开场事件。
 * 注意：这是**每个玩家各自一次**的叙述，而世界状态（青衣人在哪）是共享的。
 *
 * ⚠️⚠️ **每一条都必须显式声明 `audience: 'self'`**（T-032 修）。
 * 这些事件都带 `loc`，而 `resolveAudience` 的推断规则是「有 loc 就是 scene」——
 * 于是不声明时它们会被当成**全房间广播**，同时造成两件错事：
 *   ① 同在酒肆的其他玩家会收到你的开场白（"你睁开眼时，窗外正下着小雨"——
 *      第二人称，别人读到就是错位）；
 *   ② 酒肆里的 NPC 把它读成"他在这儿碰上了一件不小的事"，**记进记忆并 +1 好感**，
 *      而那一刻玩家什么都还没做。实测（T-032）：王掌柜 / 玄清子 / 李慕白
 *      三人各 `rel=1`、记忆还带 `eventId` 指回「直到今天。」。
 *
 * ⇒ 教训（与审计③同源）：**能带 `loc` 不等于「该广播」**，
 *   凡是"不走 Action Gateway"的落库路径，audience 一律显式写出来，别交给推断。
 *
 * ⚠️ 题头那一条（时间地点）顺带补了 `actor`：`self` 的不变量之一是**必须有 actor**
 * （见 `types.resolveAudience`），而 `eventsSince` 的 self 分支按 `actor = ?` 过滤 ——
 * 没有 actor 的话它落库后谁都取不回来，刷新即消失（审计 P1：开场题头丢失）。
 */
export function openingEvents(state: GameState): GameEvent[] {
  const p = state.player;
  const l = LOCATIONS[p.loc] ?? LOCATIONS['jiushi']!;
  const events: GameEvent[] = [];

  /* 时辰从世界状态算，**不要硬编码**。
     曾经这里有字面量「午时」，而世界里 hour=5 对应的是「巳时」——
     于是开场文本说午时、HUD 显示巳时，玩家一眼就能看出矛盾（审计 P1-4）。 */
  const w = state.world;
  events.push({
    t: 'sys',
    text: LOCATIONS['jiushi']!.name + ' · 第 ' + w.day + ' 日 ' + (SHICHEN[w.hour] ?? '') + '时',
    loc: p.loc, actor: p.id, audience: 'self'
  });

  events.push({ t: 'sys', text: '你睁开眼时，窗外正下着小雨。', loc: p.loc, actor: p.id, audience: 'self' });
  events.push({ t: 'sys', text: '空气里弥漫着酒水与木炭燃烧后的味道。', loc: p.loc, actor: p.id, audience: 'self' });
  events.push({
    t: 'sys',
    text: MORTAL_OPENINGS[p.origin] ?? MORTAL_OPENING_FALLBACK,
    loc: p.loc, actor: p.id, audience: 'self'
  });
  events.push({ t: 'epic', text: '直到今天。', loc: p.loc, actor: p.id, audience: 'self' });

  /* 李慕白是固定卡司，但定义一律经注册表取 —— 静态表之外不再有第二处直读（T-071）。
     `strangerHere` 已保证世界里确实有他，所以这一步解析必然非空。 */
  const limubai = npcDefOf(state.world, 'limubai');
  if (strangerHere(state) && limubai) {
    events.push({ t: 'sys', text: '酒肆角落里，坐着一个你从未见过的人。', loc: p.loc, actor: p.id, audience: 'self' });
    events.push({ t: 'epic', text: '他的桌上没有酒。只有一柄剑。', loc: p.loc, actor: p.id, audience: 'self' });
    /*
     * ★ T-170（AnSen 2026-10-01：开场保留在酒肆，改成「今天破天荒下山来了酒肆」）。
     *
     * 旧句是括号说明「（青衣剑客·李慕白 · …在破庙住了四年，等一个人来。）」：括号读起来像系统注释，
     * 而且「住在破庙」与「此刻坐在酒肆」当场打架（审查 P0-2 / P2）。改成旁桌的一句耳语 ——
     * 交代他是谁、平时在哪、**今天为什么在这儿**；名字留给「此地人物」与交谈时显示。
     */
    events.push({
      t: 'sys',
      text: '旁桌有人压低了声音：“那是北边破庙里的青衣客，四年没下过山 —— 今天不知怎么，破天荒来了酒肆。”',
      loc: p.loc, actor: p.id, audience: 'self'
    });
  } else {
    events.push({
      t: 'sys',
      text: '酒肆角落里那张桌子空着，桌面上有一道很浅的剑痕。',
      loc: p.loc, actor: p.id, audience: 'self'
    });
  }

  events.push({ t: 'sys', text: '——' + l.desc, loc: p.loc, actor: p.id, audience: 'self' });
  return events;
}
