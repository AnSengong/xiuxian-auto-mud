/** 第一章坐商的交易资格与提交版本。NPC晋升改变AI能力，不撤销已登记的店铺。 */
import type { Action, GameEvent, GameState, Player } from './types.ts';
import { shopOf } from './data/shops.ts';
import { isConfiguredMerchant } from './data/npc-trade-services.ts';

export const CH1_MERCHANTS: ReadonlySet<string> = new Set(['wangzhanggui', 'chenyaoshi', 'zhaotieshan']);
export function isCh1Merchant(id: string): boolean { return CH1_MERCHANTS.has(id) && !!shopOf(id); }
/** HTTP version contract; new explicitly reviewed merchants use the same player revision. */
export function requiresTradeRevision(id:string):boolean {return isCh1Merchant(id)||isConfiguredMerchant(id);}
export function tradeRevisionOf(p: Player): number { return p.flags.tradeRevision ?? 0; }
export function currentTrade(state: GameState, events: GameEvent[], action: Action): boolean {
  const id=action.id??'',strict=isConfiguredMerchant(id),revision=tradeRevisionOf(state.player);
  if (!requiresTradeRevision(id) || (!strict&&action.tradeRevision === undefined)) return true;
  if (Number.isSafeInteger(action.tradeRevision)&&action.tradeRevision!>=0&&Number.isSafeInteger(revision)&&revision>=0&&revision<Number.MAX_SAFE_INTEGER&&action.tradeRevision === revision) return true;
  events.push({ t: 'sys', text: '这份买卖已处理或货单已更新，请按当前货单重新选择。', loc: state.player.loc, actor: state.player.id });
  return false;
}
export function noteTrade(p: Player, id: string): void {
  if (requiresTradeRevision(id)) p.flags.tradeRevision = tradeRevisionOf(p) + 1;
}
