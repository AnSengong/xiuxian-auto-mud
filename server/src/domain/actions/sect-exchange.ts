import { registerSectAction } from './sect-gate.ts';
import { CONTRIB_SHOP } from '../data/sect.ts';
import { playerSectConfig, economyOf, writableEconomy } from '../sect-economy.ts';
import { limitedPillSku, SECT_SHOP_LIMIT_EFFECTIVE_WINDOW } from '../data/sect-shop-limits.ts';
import { shopLimitWindow, proposeSectShopPurchase, shopLimitReasonText } from '../sect-shop-limit.ts';
import { npcDefOf } from '../npc-registry.ts';
import { addItem, removeItem } from '../store.ts';
import { beginContributionAction, spend } from '../sect-contribution.ts';
import { sectRankOf, ensureSectMembership } from '../sect-membership.ts';
import { ACCESSORY_EXCHANGE } from '../data/accessories.ts';
import { accessoryExchangeRefusal, gearExchangeRefusal } from '../accessory-exchange.ts';
import { EQUIPMENT_EXCHANGE } from '../data/sect-equipment.ts';
import { GEAR_EXCHANGE } from '../data/battle-gear.ts';
import { ADVANCED_EXCHANGE } from '../data/advanced-gear.ts';
import {chapterCouplingEnabled} from '../chapter3-personal-facts.ts';
import {exchangeReputationGuiyuan} from '../sect-reputation.ts';
import { swordExchange, swordExchangeRow } from '../flying-sword.ts';
registerSectAction('sect_exchange', (state, events, action) => {
  const p = state.player, name = action.name ?? '', id = action.id;
  const cfg = playerSectConfig(p);
  if(chapterCouplingEnabled()&&name==='归元露'){exchangeReputationGuiyuan(state,events,action);return;}
  /* ★ FLYING-SWORD-01：御剑术第二、三层与三档飞剑（规则、检查和账目都在 domain/flying-sword.ts） */
  if (swordExchangeRow(name)) { swordExchange(state, events, id ?? '', name); return; }
  const row = Object.hasOwn(CONTRIB_SHOP, name) ? CONTRIB_SHOP[name] : undefined;
  const reject = (text: string) => events.push({ t: 'sys', text, actor: p.id, loc: p.loc });
  if (Object.hasOwn(ACCESSORY_EXCHANGE, name)) {
    const refusal = accessoryExchangeRefusal(state, id ?? '', name);
    if (refusal) { reject(refusal); return; }
    const paid = spend(beginContributionAction(p, events), 'sect_exchange', ACCESSORY_EXCHANGE[name]!.cost, 'exchange:accessory');
    if (!paid.ok) { reject('贡献账目无法结算，未进行兑换。'); return; }
    ensureSectMembership(p);
    addItem(p, name, 1);
    events.push({ t: 'good', text: `兑换${name}一件，已入背包。到修行装备页查看并佩戴。`, actor: p.id, loc: p.loc, audience: 'self', memo: true });
    return;
  }
  /* ★ C2-98：高阶装备与灵根典籍 —— 贡献 + 材料；先扣材料，贡献结算失败则原样退回 */
  if (Object.hasOwn(ADVANCED_EXCHANGE, name)) {
    const row = ADVANCED_EXCHANGE[name]!;
    const refusal = gearExchangeRefusal(state, id ?? '', name);
    if (refusal) { reject(refusal); return; }
    const taken: Array<[string, number]> = [];
    for (const [material, n] of row.materials) {
      if (!removeItem(p, material, n)) {
        for (const [back, n2] of taken) addItem(p, back, n2);
        reject('材料已变化，未进行兑换。'); return;
      }
      taken.push([material, n]);
    }
    const paid = spend(beginContributionAction(p, events), 'sect_exchange', row.cost, 'exchange:advanced');
    if (!paid.ok) {
      for (const [back, n] of taken) addItem(p, back, n);
      reject('贡献账目无法结算，未进行兑换。'); return;
    }
    ensureSectMembership(p);
    addItem(p, name, 1);
    events.push({ t: 'good', text: `兑换${name}一件，已入背包。`, actor: p.id, loc: p.loc, audience: 'self', memo: true });
    return;
  }
  /* ★ C2-93 / D-286：器房的符箓 / 法宝 / 法衣（同饰品：按职责、扣可用贡献） */
  if (Object.hasOwn(GEAR_EXCHANGE, name) || Object.hasOwn(EQUIPMENT_EXCHANGE, name)) {
    const refusal = gearExchangeRefusal(state, id ?? '', name);
    if (refusal) { reject(refusal); return; }
    const paid = spend(beginContributionAction(p, events), 'sect_exchange', (Object.hasOwn(EQUIPMENT_EXCHANGE, name) ? EQUIPMENT_EXCHANGE[name]! : GEAR_EXCHANGE[name]!).cost, 'exchange:gear');
    if (!paid.ok) { reject('贡献账目无法结算，未进行兑换。'); return; }
    ensureSectMembership(p);
    addItem(p, name, 1);
    events.push({ t: 'good', text: `兑换${name}一件，已入背包。`, actor: p.id, loc: p.loc, audience: 'self', memo: true });
    return;
  }
  if (!cfg || id !== cfg.roles.pillVendor || p.loc !== cfg.departments.pills || !row || !sectRankOf(p) || p.realm < row.minRealm) {
    reject('此物不在当前可兑换货单中，或尚未取得兑换资格。'); return;
  }
  const npc = npcDefOf(state.world, id);
  if (!npc || npc.tier !== 1 || state.world.npc[id]?.loc !== p.loc) {
    reject('请到丹房当面兑换；正式管事不在此处。'); return;
  }
  const time = shopLimitWindow(state.now ?? Number.NaN);
  if (!time) { reject('服务端时间暂不可用，未扣贡献。'); return; }
  const sku = limitedPillSku(name);
  if (!sku) { reject('此物不在当前可兑换货单中。'); return; }
  const rawLimit = economyOf(p).purchaseLimit;
  const active = time.window >= SECT_SHOP_LIMIT_EFFECTIVE_WINDOW || rawLimit !== undefined;
  const limited = active ? proposeSectShopPurchase(rawLimit,
    { playerId: p.id, sectId: cfg.id, sku, nowMs: state.now!, effectiveFromWindow: SECT_SHOP_LIMIT_EFFECTIVE_WINDOW },
    action.text, row.cost) : undefined;
  if (limited?.kind === 'refused') { reject(shopLimitReasonText(limited.reason)); return; }
  if (limited?.kind === 'replay') {
    events.push({ t: 'good', text: `这笔${name}兑换已办理，已付${limited.receipt.cost}贡献；未重复扣款或发药。`,
      actor: p.id, loc: p.loc, audience: 'self', memo: true }); return;
  }
  const paid = spend(beginContributionAction(p, events), 'sect_exchange', row.cost, `exchange:${name.replace(/[^a-zA-Z0-9]/g, '') || 'pill'}`);
  if (!paid.ok) { reject(paid.reason === 'insufficient_balance' ? '可用贡献不足，未扣贡献。' : '贡献账目无法结算，未进行兑换。'); return; }
  ensureSectMembership(p);
  addItem(p, name, 1);
  if (limited?.kind === 'candidate') writableEconomy(p).purchaseLimit = limited.next;
  events.push({ t: 'good', text: `兑换${name}一颗，已入背包。`, actor: p.id, loc: p.loc, audience: 'self', memo: true });
});
