/**
 * ★ **T-092：玩家事迹进入 NPC 知识的白名单**（D-115 ③ 的"缺省拒绝"落点）。
 *
 * ## 为什么是白名单而不是黑名单
 *
 * 审计实测的泄漏链是：玩家的**自由输入原话**（`talk` 的回显）→ 被点名 NPC 的知识 →
 * 传播 → **另一名玩家**的 AI 对话载荷。黑名单（"`talk` / `say` 不许进"）的坏法是：
 * 今后新加一个能输入文字的动作，只要忘了登记，就会重新接上这条链。
 * 白名单反过来：**新动作默认进不了知识**，漏登记的后果只是"NPC 没看见"，不是泄漏。
 *
 * ## 两道都要过（`performAction` 统一判）
 *
 * 1. 动作类型在 `PLAYER_DEED_ACTIONS` 里；
 * 2. 事件档位在 `PLAYER_DEED_KINDS` 里，**且** `actor` 是本人、`audience` 不是 `self`、不是展示事件。
 *
 * 当前入选的都是**第三人称、规则写好的**场景事件（同地点的人本来就看得见）：
 *
 * | 动作 | 事件 | 例 |
 * |---|---|---|
 * | `hunt` / `fight` | `combat_start` / `unit_died` | 「某某与一头独眼山狼撞上了。」「一头独眼山狼倒在血泊里。」 |
 * | `learn` | `learn` | 「某某静坐了片刻，再睁眼时，神色像是得了什么好处。」 |
 * | `cultivate` / `use` | `epic` | 「某某周身忽然鼓荡起一股气……」 |
 *
 * ⚠️ **刻意不在表里的**：`talk` / `say`（含玩家原话）· `move`（行踪不是世界事实，也近乎隐私）·
 * `buy` / `sell`（成交事件是私密的 `self`）· 其余所有动作。要加一类，必须在这里加一行
 * 并在 DECISIONS 说明为什么它不含玩家原文。
 */
import type { EventKind } from '../types.ts';

export const PLAYER_DEED_ACTIONS: ReadonlySet<string> = new Set([
  'hunt', 'fight', 'learn', 'cultivate', 'meditate', 'use'
]);

export const PLAYER_DEED_KINDS: ReadonlySet<EventKind> = new Set<EventKind>([
  'combat_start', 'unit_died', 'learn', 'epic'
]);
