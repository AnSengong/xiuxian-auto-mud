/**
 * OFFER —— **对选择卡拿主意**（T-196 / D-216）。`id` = 选项序号（"0" / "1"），复用既有字段、路由层零改动。
 *
 * 规则全在 `domain/offer.ts`。耗时口径：
 *   · 应下 / 再说吧 / 接下 / 婉拒 —— **0 耗时、0 精力**（与 `quest_accept` 同一条口径：只改玩家自己的账，世界上什么都没变）；
 *   · 请教护身法 —— 就是一次学艺：与 `learn` 同价（精力在 `chooseOffer` 里按 `STAMINA_COST.learn` 扣），推进一刻。
 */
import { afterAction, registerAction } from '../action-kernel.ts';
import { chooseOffer, offerViewOf } from '../offer.ts';

registerAction('offer', (state, events, action) => {
  const kind = offerViewOf(state.world, state.player)?.kind;
  const chosen=chooseOffer(state, events, action.id, action.text);
  const learned = chosen && kind === 'newcomer' && action.id === '0';
  if (learned) afterAction(state, events, 1);
});
