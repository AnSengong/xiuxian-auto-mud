/**
 * BUY —— 从 tier1 商贩处购买。**0 耗时**（口径见 ARCHITECTURE 第六节）。
 * 函数体迁移自 domain/actions.ts，逻辑一字未改。
 *
 * ⚠️ 当前只支持「买」，没有「卖」—— 材料类物品（兽皮 / 铜钱串）因此无处脱手。
 * T-016 落在本模块旁边新增 sell 动作。
 */
import type { GameEvent, GameState } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { realmPill } from '../data/realm-pills.ts';
import { sectRankOf } from '../sect-membership.ts';
import { shopOf, pillSectOf } from '../data/shops.ts';
import { selectedSectId } from '../sect-account.ts';
import { npcDefOf } from '../npc-registry.ts';
import { addItem } from '../store.ts';
import { registerAction } from '../action-kernel.ts';
import { awayNotice } from '../npc-move.ts';
import { wakeIfAsleep } from '../npc-schedule.ts';   /* ★ T-193 */
import { currentTrade, isCh1Merchant, noteTrade } from '../ch1-trade.ts';
import { permitsNpcTrade } from '../npc-trade-service.ts';
import { isConfiguredMerchant } from '../data/npc-trade-services.ts';
import { customerQuote } from '../customer-price.ts';
import { RED_EDGE_CUSTOMER_PRICE_ENABLED } from '../../shared/config.ts';
import { isLivingNpcPluginEnabled } from '../living-npc/contracts.ts';
import { mutateNpcEntity } from '../living-npc/plugins/entity-ledger.ts';

function doBuy(state: GameState, events: GameEvent[], id: string, name: string, quotedPrice?: number): void {
  const p = state.player;
  const w = state.world;
  const def = npcDefOf(w, id);

  if (!def || (!isCh1Merchant(id)&&!isConfiguredMerchant(id)&&def.tier !== 1) || !permitsNpcTrade(w,id,'buy')) {
    events.push({ t: 'sys', text: '此人不做买卖。', loc: p.loc, actor: p.id });
    return;
  }
  if (!w.npc[id] || w.npc[id]!.departed || w.npc[id]!.loc !== p.loc) {
    /* T-023：不再说"摊子不在这里"（那会被读成"我走错地方了"，其实是人出门了）——
       改告诉他人在哪个方向 + 一句安抚（方向为何是精确的见 npc-move.awayNotice）。 */
    events.push({ t: 'sys', text: w.npc[id]?.departed ? def.name + '已经离开，眼下无法交易。' : awayNotice(def.name, p.loc, w.npc[id]?.loc), loc: p.loc, actor: p.id });
    return;
  }
  const it = ITEMS[name];
  const sect = pillSectOf(id);
  if (sect && (selectedSectId(p) !== sect.id || p.loc !== sect.departments.pills || !sectRankOf(p) || p.realm < (realmPill(name)?.realmPill?.minRealm ?? Infinity))) {
    events.push({ t: 'sys', text: '尚未取得此品阶丹药的购买资格。', loc: p.loc, actor: p.id }); return;
  }
  // C2-09a：有标价也不能越过卖家的规则货单，不能用客户端请求扩充货源。
  const shop = shopOf(id, p);
  if (!shop?.goods.includes(name) || !Object.hasOwn(ITEMS, name) || !it || !it.price || it.price <= 0) {
    events.push({ t: 'sys', text: '他没这东西。', loc: p.loc, actor: p.id });
    return;
  }
  const quote = customerQuote(p, id, it.price, w), price = quote.price;
  if ((RED_EDGE_CUSTOMER_PRICE_ENABLED || isConfiguredMerchant(id)) && quotedPrice !== price) {
    events.push({ t: 'sys', text: '货单报价已更新，请刷新后按当前价格重新确认。', loc: p.loc, actor: p.id }); return;
  }
  if (quotedPrice !== undefined && quotedPrice !== price) {
    events.push({ t: 'sys', text: '货单报价已更新，请刷新后按当前价格重新确认。', loc: p.loc, actor: p.id }); return;
  }
  if (p.stones < price) {
    /* 带上 `npcId`：这是一次**当着人面的**买卖没做成（T-028 的「他在我这儿碰了壁」
       就指这一类）—— 不写 npcId 的话，那条规则在数据里没有来源。 */
    events.push({ t: 'bad', text: '灵石不够。' + name + ' 要 ' + price + ' 块。', loc: p.loc, actor: p.id, npcId: id });
    return;
  }
  /* ★ T-193：半夜敲门照卖（AnSen：铁匠铺也照卖，多一句抱怨）—— 真要成交了才算把他叫醒 */
  wakeIfAsleep(state, events, id);
  p.stones -= price;
  addItem(p, name, 1);
  noteTrade(p, id);
  if (isLivingNpcPluginEnabled(w, 'entity_ledger')) {
    mutateNpcEntity(w, id, (rec) => {
      rec.stones += Math.min(20, Math.max(1, Math.round(price / 2)));
      if (rec.shopStock !== undefined) rec.shopStock = Math.max(5, rec.shopStock - 3);
    });
  }
  /* `npcId`：这笔买卖**是跟谁做的** —— 给 T-028 的关系与记忆用结构化字段，
     而不是让下游拿 `speaker`/文案去猜是哪位掌柜（那样改个名字就静默失效）。 */
  events.push({ t: 'good', text: '你买下' + name + '，付 ' + price + ' 灵石。' + (quote.priceLabel ? quote.priceLabel + '。' : ''), loc: p.loc, actor: p.id, npcId: id });
}

registerAction('buy', (state, events, action) => { if (currentTrade(state, events, action)) doBuy(state, events, action.id ?? '', action.name ?? '', action.quotedPrice); });
