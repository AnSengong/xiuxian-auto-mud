/**
 * ★ C2-98：REALM_EXCHANGE —— 秘境入口守境台兑换。**0 耗时**（整理行装）。
 *
 * 与 `sect_exchange` 同一纪律：报价与提交共用 `realmExchangeRefusal`，
 * 客户端传什么都不能绕开「人站在入口」「材料够」「灵石够」「境界够」。
 * 先扣材料、再扣灵石；灵石结算失败时把材料原样退回（不产生半件交易）。
 */
import { registerAction } from '../action-kernel.ts';
import { addItem, removeItem } from '../store.ts';
import { changeStones } from '../stone-wallet.ts';
import { realmExchangeRefusal, realmExchangeRow } from '../realm-exchange.ts';

registerAction('realm_exchange', (state, events, action) => {
  const p = state.player, realm = action.id ?? '', item = action.name ?? '';
  const at = { loc: p.loc, actor: p.id };
  const refusal = realmExchangeRefusal(state, realm, item);
  if (refusal) { events.push({ t: 'sys', text: refusal, ...at }); return; }
  const row = realmExchangeRow(realm, item)!;

  const taken: Array<[string, number]> = [];
  for (const [material, n] of row.materials) {
    if (!removeItem(p, material, n)) {
      for (const [back, n2] of taken) addItem(p, back, n2);
      events.push({ t: 'sys', text: '材料已变化，未进行兑换。', ...at }); return;
    }
    taken.push([material, n]);
  }
  if (!changeStones(p, { low: -row.stones })) {
    for (const [back, n] of taken) addItem(p, back, n);
    events.push({ t: 'sys', text: '灵石不足或账目无法结算，未进行兑换。', ...at }); return;
  }

  addItem(p, item, 1);
  events.push({ t: 'good', text: `你在守境台前换得${item}。`, ...at, audience: 'self', memo: true });
});
