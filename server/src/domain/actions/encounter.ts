/**
 * ENCOUNTER —— 对待选的奇遇拿主意（★ T-121）。**1 耗时**（只在真的结算了之后推进；选错号 / 没有待选不耗时）。
 * `action.id` = 选项序号（"0" / "1" / "2"）。规则全在 `domain/encounter.ts`，这里只是登记入口。
 */
import { afterAction, registerAction } from '../action-kernel.ts';
import { chooseEncounter } from '../encounter.ts';

registerAction('encounter', (state, events, action) => {
  if (chooseEncounter(state, events, action.id)) afterAction(state, events, 1);
});
