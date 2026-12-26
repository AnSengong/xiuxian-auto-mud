import { state, rec, arr, str, num, bool, esc } from '../state.ts';

/** 选中在场 NPC 后在场景卡内展开的「人物快捷交互」面板：随机互动（AI）、赠礼、切磋、商铺买卖、邀入小队。 */
export function renderNpcActionCardHtml(): string {
  const npcId = state.talkTargetId;
  if (!npcId) return '';
  const view = state.npcActionView;
  if (!view || str(view.npcId) !== npcId) return '';

  const rel = rec(view.relation);
  const gift = rec(view.gift);
  const spar = rec(view.spar);
  const aiEvent = rec(view.aiEvent);
  const shop = rec(view.shop);
  const party = rec(view.party);

  const giftItems = arr(gift.items).map(rec);
  const goods = arr(shop.goods).map(rec);
  const sellables = arr(shop.sellables).map(rec);
  const subTab = state.npcActionSubTab;

  const giftUsed = num(gift.usedToday);
  const giftLimit = num(gift.limitToday, 2);
  const giftCapped = giftUsed >= giftLimit;
  const inMyParty = bool(party.inMyParty);
  const canCreateAndInvite = bool(party.canCreateAndInvite);
  const roleLabel = str(party.roleLabel, '同行');

  return `<div class="scene-life-strip npc-action-card">
    <div class="kv" style="width:100%">
      <span>
        <strong>${esc(str(view.name))}</strong>
        <span class="chip fact">${esc(str(rel.tierLabel, '萍水相逢'))}</span>
        ${inMyParty ? '<span class="chip good">已在队中</span>' : ''}
        <span class="small muted">交情 ${num(rel.score)} · 信任 ${num(rel.trust)}${str(view.ageLabel) ? ` · ${esc(str(view.ageLabel))}` : ''}</span>
      </span>
      <button class="btn tiny ghost" data-act="npc-close-card" title="收起人物交互">收起</button>
    </div>
    ${str(view.desc) ? `<div class="small muted">${esc(str(view.desc))}</div>` : ''}
    <div class="bag-acts" style="flex-wrap:wrap;margin-top:2px">
      <button class="btn tiny primary" data-act="npc-ai-event" data-id="${esc(npcId)}" title="${esc(str(aiEvent.reason) || '由大模型围绕此人自动生成一次专属随机互动事件')}" ${state.busy || !bool(aiEvent.canTrigger) ? 'disabled' : ''}>随机互动（AI）</button>
      <button class="btn tiny ${subTab === 'gift' && !giftCapped ? 'good' : ''}" data-act="npc-subtab" data-tab="gift" title="${giftCapped ? '今日赠礼次数已满，明日再来' : giftItems.length ? '选择行囊物品赠予对方提升交情与信任' : '行囊暂无可赠予物品'}" ${state.busy || giftCapped ? 'disabled' : ''}>${giftCapped ? `今日已赠满（${giftUsed}/${giftLimit}）` : `赠礼（${giftUsed}/${giftLimit}）`}</button>
      <button class="btn tiny" data-act="npc-spar" data-id="${esc(npcId)}" title="${esc(str(spar.reason) || '每日一次点到为止的切磋，不致死，获修为感悟并增进交情')}" ${state.busy || !bool(spar.canSpar) ? 'disabled' : ''}>${bool(spar.canSpar) ? '切磋过招' : '今日已切磋'}</button>
      ${bool(shop.hasShop) ? `<button class="btn tiny ${subTab === 'shop' ? 'good' : ''}" data-act="npc-subtab" data-tab="shop" ${state.busy ? 'disabled' : ''}>商铺买卖</button>` : ''}
      ${inMyParty
        ? `<button class="btn tiny ghost" disabled title="对方已加入你的同行小队">已在队中（${esc(roleLabel)}）</button>`
        : canCreateAndInvite
          ? `<button class="btn tiny good" data-act="npc-party-create-invite" data-id="${esc(npcId)}" title="交情与信任已达标，一键创建同行小队并邀请对方入队" ${state.busy ? 'disabled' : ''}>建队并邀同行（${esc(roleLabel)}）</button>`
          : bool(party.recruitable)
            ? `<button class="btn tiny ${bool(party.canInviteNow) ? 'good' : 'ghost'}" data-act="npc-party-invite" data-id="${esc(npcId)}" title="${esc(str(party.reason) || `邀请加入同行小队（${roleLabel}）`)}" ${state.busy || !bool(party.canInviteNow) ? 'disabled' : ''}>邀入小队（${esc(roleLabel)}）</button>`
            : ''}
    </div>
    ${!inMyParty && !bool(party.canInviteNow) && !canCreateAndInvite && bool(party.recruitable) && str(party.reason) ? `<div class="small muted">同行提示：${esc(str(party.reason))}</div>` : ''}
    ${!bool(aiEvent.canTrigger) && str(aiEvent.reason) ? `<div class="small muted">随机互动：${esc(str(aiEvent.reason))}</div>` : ''}

    ${subTab === 'gift' ? `<div class="npc-subpanel">
      ${!bool(gift.canGift)
        ? `<div class="small muted">${num(gift.usedToday) >= num(gift.limitToday, 2) ? '今日已向对方赠礼达上限，明日再来。' : '行囊中暂无可赠予的普通物资。'}</div>`
        : `<div class="small muted" style="margin-bottom:4px">点击物品即可赠予（带 ★ 为投其所好，交情与信任加成更高）：</div>
           <div class="bag-acts" style="flex-wrap:wrap">
             ${giftItems.map(it => `<button class="btn tiny ${bool(it.preferred) ? 'good' : ''}" data-act="npc-gift-send" data-id="${esc(npcId)}" data-item="${esc(str(it.name))}" title="${esc(str(it.hint))}" ${state.busy ? 'disabled' : ''}>${bool(it.preferred) ? '★ ' : ''}${esc(str(it.name))} ×${num(it.count)}</button>`).join('')}
           </div>`}
    </div>` : ''}

    ${subTab === 'shop' && bool(shop.hasShop) ? `<div class="npc-subpanel">
      ${str(shop.note) ? `<div class="small muted" style="margin-bottom:4px">${esc(str(shop.note))}</div>` : ''}
      ${goods.length ? `<div class="small muted" style="margin-bottom:3px">购入货单：</div>
        <div class="bag-acts" style="flex-wrap:wrap;margin-bottom:5px">
          ${goods.map(g => `<button class="btn tiny ${bool(g.canAfford) ? 'primary' : 'ghost'}" data-act="npc-shop-buy" data-id="${esc(npcId)}" data-item="${esc(str(g.name))}" ${shop.tradeRevision !== undefined ? `data-rev="${num(shop.tradeRevision)}"` : ''} ${g.quotedPrice !== undefined ? `data-quote="${num(g.quotedPrice)}"` : ''} title="${esc(str(g.desc))}" ${state.busy || !bool(g.canAfford) ? 'disabled' : ''}>买 ${esc(str(g.name))}（${num(g.price)}灵石）</button>`).join('')}
        </div>` : ''}
      ${sellables.length ? `<div class="small muted" style="margin-bottom:3px">出售行囊物资：</div>
        <div class="bag-acts" style="flex-wrap:wrap">
          ${sellables.map(s => `<button class="btn tiny ghost" data-act="npc-shop-sell" data-id="${esc(npcId)}" data-item="${esc(str(s.name))}" ${shop.tradeRevision !== undefined ? `data-rev="${num(shop.tradeRevision)}"` : ''} ${state.busy ? 'disabled' : ''}>卖 ${esc(str(s.name))} ×${num(s.count)}（+${num(s.sellPrice)}灵石）</button>`).join('')}
        </div>` : '<div class="small muted">行囊暂无可出售物资。</div>'}
    </div>` : ''}
  </div>`;
}
