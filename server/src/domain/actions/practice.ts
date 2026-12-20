/**
 * PRACTICE —— 练武（★ T-176 / D-195）。**精力 5**（与打坐同价）。
 *
 * AnSen 2026-10-01：「先修炼功夫，之后再因为机缘练气，这样基础属性能提高」。
 * 凡人在得到引气之法以前，唯一能让自己变强的路就是把赵铁山教的守身三式练熟：
 * 熟练到线 ⇒ 练成下一式 ⇒ **一次性**永久加攻伐 / 气血上限（规则全在 `chapter1.ts`，本文件只做把关 + 推时间）。
 *
 * 被拒（没学过 / 伤重 / 已练满）**不推进时间、不扣精力** —— 与 hunt / learn 的拒绝同一惯例。
 */
import type { GameEvent, GameState } from '../types.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { practiceMartial } from '../chapter1.ts';

function doPractice(state: GameState, events: GameEvent[]): void {
  if (practiceMartial(state, events)) afterAction(state, events, 1);
}

registerAction('practice', doPractice);
