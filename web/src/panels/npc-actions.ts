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
  const frontierQuest = rec(view.frontierQuest);
  const bounty = view.bounty ? rec(view.bounty) : null;
  const craft = rec(view.craft);
  const craftRecipes = arr(craft.recipes).map(rec);
  const craftUsed = num(craft.usedToday);
  const craftLimit = num(craft.limitToday, 2);
  const guidance = rec(view.guidance);
  const isMentor = bool(guidance.isMentor);
  const guideCan = bool(guidance.canSeek);
  const guideFee = num(guidance.fee);
  const guideSessions = num(guidance.sessions);
  const guideRec = bool(guidance.recognized);
  const rumor = rec(view.rumor);
  const rumorOn = bool(rumor.enabled);
  const rumorCan = bool(rumor.canInquire);
  const rumorUsed = num(rumor.usedToday);
  const rumorLimit = num(rumor.limitToday, 2);
  const rumorKnown = num(rumor.knownCount);
  const lineageLabel = str(view.lineageLabel);
  const fqCan = bool(frontierQuest.canRequest);
  const fqMode = str(frontierQuest.mode);
  const fqTip = str(frontierQuest.hint) || str(frontierQuest.reason) || '向此人打听边地秘地委托';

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

  const aiCan = bool(aiEvent.canTrigger);
  const aiReason = str(aiEvent.reason) || '暂不可触发随机互动';
  const sparCan = bool(spar.canSpar);
  const sparReason = str(spar.reason) || '今日已切磋过招，明日再来';
  const partyCanInvite = bool(party.canInviteNow);
  const partyReason = str(party.reason) || `交情与信任尚不足，暂不可邀入同行（${roleLabel}）`;

  // 将多条不可用说明收拢为紧凑单行，避免撑高场景头卡；同时保留可聚焦的伪禁用按钮供键鼠/触屏点击查看原因
  const statusNotes: string[] = [];
  if (!inMyParty && !partyCanInvite && !canCreateAndInvite && bool(party.recruitable) && str(party.reason)) {
    statusNotes.push(`同行：${str(party.reason)}`);
  }
  if (!aiCan && str(aiEvent.reason)) {
    statusNotes.push(`随机互动：${str(aiEvent.reason)}`);
  }

  return `<div class="scene-life-strip npc-action-card" role="region" aria-label="${esc(str(view.name))}快捷交互">
    <div class="kv" style="width:100%">
      <span>
        <strong>${esc(str(view.name))}</strong>
        <span class="chip fact">${esc(str(rel.tierLabel, '萍水相逢'))}</span>
        ${inMyParty ? '<span class="chip good">已在队中</span>' : ''}
        ${guideRec ? '<span class="chip good">记名受业</span>' : ''}
        <span class="small muted">交情 ${num(rel.score)} · 信任 ${num(rel.trust)}${str(view.ageLabel) ? ` · ${esc(str(view.ageLabel))}` : ''}${lineageLabel ? ` · ${esc(lineageLabel)}` : ''}</span>
      </span>
      <button class="btn tiny ghost" data-act="npc-close-card" title="收起人物交互">收起</button>
    </div>
    ${str(view.desc) ? `<div class="small muted npc-desc-line">${esc(str(view.desc))}</div>` : ''}
    <div class="bag-acts" style="flex-wrap:wrap;margin-top:2px">
      ${aiCan
        ? `<button class="btn tiny primary" data-act="npc-ai-event" data-id="${esc(npcId)}" title="由大模型围绕此人自动生成一次专属随机互动事件" ${state.busy ? 'disabled' : ''}>随机互动（AI）</button>`
        : `<button class="btn tiny primary is-unavail" data-act="unavail-hint" data-reason="${esc(aiReason)}" aria-disabled="true" title="${esc(aiReason)}">随机互动（AI）</button>`}
      ${fqCan
        ? `<button class="btn tiny good" data-act="npc-frontier-quest" data-id="${esc(npcId)}" title="${esc(fqTip)}" ${state.busy ? 'disabled' : ''}>${fqMode === 'reuse' ? '秘地传闻委托' : '探秘委托'}</button>`
        : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(str(frontierQuest.reason, '暂不可接取探秘委托'))}" aria-disabled="true" title="${esc(str(frontierQuest.reason, '暂不可接取探秘委托'))}">探秘委托</button>`}
      ${!giftCapped
        ? `<button class="btn tiny ${subTab === 'gift' ? 'good' : ''}" data-act="npc-subtab" data-tab="gift" aria-expanded="${subTab === 'gift'}" title="${giftItems.length ? '选择行囊物品赠予对方提升交情与信任' : '行囊暂无可赠予物品'}" ${state.busy ? 'disabled' : ''}>赠礼（${giftUsed}/${giftLimit}）</button>`
        : `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="今日赠礼次数已满（${giftUsed}/${giftLimit}），明日再来。" aria-disabled="true" title="今日赠礼次数已满，明日再来">今日已赠满（${giftUsed}/${giftLimit}）</button>`}
      ${sparCan
        ? `<button class="btn tiny" data-act="npc-spar" data-id="${esc(npcId)}" title="每日一次点到为止的切磋，不致死，获修为感悟并增进交情" ${state.busy ? 'disabled' : ''}>切磋过招</button>`
        : `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(sparReason)}" aria-disabled="true" title="${esc(sparReason)}">今日已切磋</button>`}
      ${bool(shop.hasShop) ? `<button class="btn tiny ${subTab === 'shop' ? 'good' : ''}" data-act="npc-subtab" data-tab="shop" aria-expanded="${subTab === 'shop'}" ${state.busy ? 'disabled' : ''}>商铺买卖</button>` : ''}
      ${craftRecipes.length ? `<button class="btn tiny ${subTab === 'craft' ? 'good' : ''}" data-act="npc-subtab" data-tab="craft" aria-expanded="${subTab === 'craft'}" title="携带原料与少量工费请对方代为炼制/锻造" ${state.busy ? 'disabled' : ''}>带料定制（${craftUsed}/${craftLimit}）</button>` : ''}
      ${bounty ? (bool(bounty.canFulfill)
        ? `<button class="btn tiny good" data-act="npc-bounty-fulfill" data-id="${esc(str(bounty.id))}" title="${esc(str(bounty.reason))}" ${state.busy ? 'disabled' : ''}>交悬赏：${esc(str(bounty.itemName))}×${num(bounty.count)}（+${num(bounty.rewardStones)}灵石）</button>`
        : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="悬赏急收「${esc(str(bounty.itemName))}」×${num(bounty.count)}（当前持有 ${num(bounty.owned)}，酬劳 ${num(bounty.rewardStones)} 灵石）：${esc(str(bounty.reason))}" aria-disabled="true" title="${esc(str(bounty.reason))}">悬赏：${esc(str(bounty.itemName))} ${num(bounty.owned)}/${num(bounty.count)}</button>`) : ''}
      ${isMentor ? (guideCan
        ? `<button class="btn tiny good" data-act="npc-guidance" data-id="${esc(npcId)}" title="向对方请益「${esc(str(guidance.teachingTitle, '修行点拨'))}」（${guideFee > 0 ? `茶仪 ${guideFee} 灵石` : '挚交免礼'}，累计受教 ${guideSessions} 次）" ${state.busy ? 'disabled' : ''}>请益 · ${esc(str(guidance.disciplineLabel, '指点'))}${guideFee > 0 ? `（${guideFee}灵石）` : '（免礼）'}</button>`
        : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(str(guidance.reason, '暂不可请益'))}" aria-disabled="true" title="${esc(str(guidance.reason, '暂不可请益'))}">请益 · ${esc(str(guidance.disciplineLabel, '指点'))}</button>`) : ''}
      ${rumorOn ? (rumorCan
        ? `<button class="btn tiny" data-act="npc-rumor-inquire" data-id="${esc(npcId)}" title="向对方打听近来市井风闻与已知故人动向（今日 ${rumorUsed}/${rumorLimit}）" ${state.busy ? 'disabled' : ''}>打听风闻${rumorKnown > 0 ? `（${rumorKnown}则）` : ''}</button>`
        : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(str(rumor.reason, '今日已打听满'))}" aria-disabled="true" title="${esc(str(rumor.reason, '今日已打听满'))}">今日已打听</button>`) : ''}
      ${inMyParty
        ? `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="对方已加入你的同行小队。" aria-disabled="true" title="对方已加入你的同行小队">已在队中（${esc(roleLabel)}）</button>`
        : canCreateAndInvite
          ? `<button class="btn tiny good" data-act="npc-party-create-invite" data-id="${esc(npcId)}" title="交情与信任已达标，一键创建同行小队并邀请对方入队" ${state.busy ? 'disabled' : ''}>建队并邀同行（${esc(roleLabel)}）</button>`
          : bool(party.recruitable)
            ? (partyCanInvite
              ? `<button class="btn tiny good" data-act="npc-party-invite" data-id="${esc(npcId)}" title="邀请加入同行小队（${esc(roleLabel)}）" ${state.busy ? 'disabled' : ''}>邀入小队（${esc(roleLabel)}）</button>`
              : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(partyReason)}" aria-disabled="true" title="${esc(partyReason)}">邀入小队（${esc(roleLabel)}）</button>`)
            : ''}
    </div>
    ${statusNotes.length ? `<div class="small muted npc-status-line">${statusNotes.map(n => esc(n)).join(' · ')}</div>` : ''}

    ${subTab === 'gift' ? `<div class="npc-subpanel">
      ${!bool(gift.canGift)
        ? `<div class="small muted">${num(gift.usedToday) >= num(gift.limitToday, 2) ? '今日已向对方赠礼达上限，明日再来。' : '行囊中暂无可赠予的普通物资。'}</div>`
        : `<div class="small muted" style="margin-bottom:4px">点击物品即可赠予（带 ★ 为投其所好，交情与信任加成更高）：</div>
           <div class="bag-acts" style="flex-wrap:wrap">
             ${giftItems.map(it => `<button class="btn tiny ${bool(it.preferred) ? 'good' : ''}" data-act="npc-gift-send" data-id="${esc(npcId)}" data-item="${esc(str(it.name))}" title="${esc(str(it.hint))}" ${state.busy ? 'disabled' : ''}>${bool(it.preferred) ? '★ ' : ''}${esc(str(it.name))} ×${num(it.count)}</button>`).join('')}
           </div>`}
    </div>` : ''}

    ${subTab === 'shop' && bool(shop.hasShop) ? (() => {
      const curStones = num(rec(rec(state.status.snapshot).player).stones, 0);
      return `<div class="npc-subpanel">
      ${str(shop.note) ? `<div class="small muted" style="margin-bottom:4px">${esc(str(shop.note))}</div>` : ''}
      ${goods.length ? `<div class="small muted" style="margin-bottom:3px">购入货单：</div>
        <div class="bag-acts" style="flex-wrap:wrap;margin-bottom:5px">
          ${goods.map(g => {
            const price = num(g.price);
            const gName = str(g.name);
            const gDesc = str(g.desc);
            if (bool(g.canAfford)) {
              return `<button class="btn tiny primary" data-act="npc-shop-buy" data-id="${esc(npcId)}" data-item="${esc(gName)}" ${shop.tradeRevision !== undefined ? `data-rev="${num(shop.tradeRevision)}"` : ''} ${g.quotedPrice !== undefined ? `data-quote="${num(g.quotedPrice)}"` : ''} title="${esc(gDesc)}" ${state.busy ? 'disabled' : ''}>买 ${esc(gName)}（${price}灵石）</button>`;
            }
            const diff = Math.max(0, price - curStones);
            const reason = diff > 0
              ? `灵石不足：购入「${gName}」需 ${price} 灵石，当前 ${curStones} 灵石（尚差 ${diff} 灵石）。`
              : `当前暂不可购入「${gName}」（需 ${price} 灵石）。`;
            return `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(reason)}" aria-disabled="true" title="${esc(reason)}">买 ${esc(gName)}（${price}灵石）</button>`;
          }).join('')}
        </div>` : ''}
      ${sellables.length ? `<div class="small muted" style="margin-bottom:3px">出售行囊物资：</div>
        <div class="bag-acts" style="flex-wrap:wrap">
          ${sellables.map(s => `<button class="btn tiny ghost" data-act="npc-shop-sell" data-id="${esc(npcId)}" data-item="${esc(str(s.name))}" ${shop.tradeRevision !== undefined ? `data-rev="${num(shop.tradeRevision)}"` : ''} ${state.busy ? 'disabled' : ''}>卖 ${esc(str(s.name))} ×${num(s.count)}（+${num(s.sellPrice)}灵石）</button>`).join('')}
        </div>` : '<div class="small muted">行囊暂无可出售物资。</div>'}
    </div>`;
    })() : ''}
    ${subTab === 'craft' && craftRecipes.length ? `<div class="npc-subpanel">
      <div class="small muted" style="margin-bottom:4px">带料定制（今日 ${craftUsed}/${craftLimit}，熟客与好心绪享工费让利）：</div>
      <div class="bag-acts" style="flex-wrap:wrap;gap:6px">
        ${craftRecipes.map(r => {
          const mats = arr(r.materials).map(rec).map(m => `${str(m.item)} ${num(m.owned)}/${num(m.count)}`).join(' + ');
          const label = `${str(r.title)}（${mats} · 工费 ${num(r.fee)}）`;
          return bool(r.canCraft)
            ? `<button class="btn tiny primary" data-act="npc-craft-order" data-id="${esc(npcId)}" data-recipe="${esc(str(r.id))}" title="${esc(str(r.desc))}" ${state.busy ? 'disabled' : ''}>${esc(label)}</button>`
            : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(str(r.reason, '暂不可定制'))}：需 ${esc(mats)} 与 ${num(r.fee)} 灵石" aria-disabled="true" title="${esc(str(r.desc))}">${esc(label)}</button>`;
        }).join('')}
      </div>
    </div>` : ''}
  </div>`;
}
