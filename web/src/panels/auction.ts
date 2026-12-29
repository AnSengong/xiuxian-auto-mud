import { state, rec, arr, str, num, bool, esc } from '../state.ts';

function fmtTimeLeft(endsAtUtc: number): string {
  const ms = endsAtUtc - Date.now();
  if (ms <= 0) return '即将结拍';
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h >= 1) return `余 ${h}时${m}分`;
  return m >= 1 ? `余 ${m}分${sec % 60}秒` : `余 ${sec}秒`;
}

const CURRENCY_LABEL: Record<string, string> = {
  low: '下品灵石',
  mid: '中品灵石',
  high: '上品灵石'
};

const FAIR_PHASE_LABEL: Record<string, string> = {
  scheduled: '待开场',
  announced: '预告征集',
  opening: '开场入席',
  consign_open: '征集送拍',
  entering: '入场候拍',
  lot_active: '正在竞拍',
  lot_settled: '本件落槌',
  between_lots: '拍品换场',
  closing: '收场清点',
  closed: '已落幕'
};

const FAIR_LOT_STATUS_LABEL: Record<string, string> = {
  queued: '待拍',
  pending: '待拍',
  active: '竞拍中',
  sold: '已成交',
  unsold: '流拍',
  withdrawn: '已撤回'
};

/** 右栏「坊市拍卖」完整面板：一口价寄售 + 真竞价（含 NPC 竞拍）+ 专场拍卖会。 */
export function renderAuctionSection(): string {
  const snap = rec(state.status.snapshot);
  const hall = rec(snap.auction);
  const bids = rec(snap.auctionBids);
  const fair = rec(snap.auctionFair);

  const hasHall = Object.keys(hall).length > 0;
  const hasBids = Object.keys(bids).length > 0 && bool(bids.enabled);
  const hasFair = Object.keys(fair).length > 0;

  if (!hasHall && !hasBids && !hasFair) {
    return `<section class="auction-panel"><div class="empty">坊市拍卖暂未开启。</div></section>`;
  }

  const subTab = state.auctionSubTab;
  const fixedListings = arr(hall.listings).map(rec);
  const fixedOwn = arr(hall.own).map(rec);
  const items = arr(hall.items).map(rec);
  const tradeableItems = items.filter(i => bool(i.tradeable));
  const bidListings = arr(bids.listings).map(rec);
  const fairLots = arr(fair.lots).map(rec);

  const canTradeFixed = bool(hall.canTrade);
  const canTradeBid = bool(bids.canTrade);

  return `<section class="auction-panel">
    <div class="section-title" style="display:flex;justify-content:space-between;align-items:center">
      <span>云集坊市 · 拍卖行</span>
      <span class="chip ${canTradeFixed ? 'good' : ''}">${canTradeFixed ? '就在坊市' : '远程观市'}</span>
    </div>
    <div class="tabs" style="margin-bottom:6px">
      <button class="btn tiny ${subTab === 'fixed' ? 'primary' : 'ghost'}" data-act="auction-subtab" data-tab="fixed">一口价（${fixedListings.length}）</button>
      ${hasBids ? `<button class="btn tiny ${subTab === 'bid' ? 'primary' : 'ghost'}" data-act="auction-subtab" data-tab="bid">竞价（${bidListings.length}）</button>` : ''}
      ${hasFair ? `<button class="btn tiny ${subTab === 'fair' ? 'primary' : 'ghost'}" data-act="auction-subtab" data-tab="fair">拍卖会（${fairLots.length}）</button>` : ''}
    </div>

    ${subTab === 'fixed' ? renderFixedTab(hall, fixedListings, fixedOwn, tradeableItems, canTradeFixed) : ''}
    ${subTab === 'bid' ? renderBidTab(bids, bidListings, tradeableItems, canTradeBid) : ''}
    ${subTab === 'fair' ? renderFairTab(fair, fairLots) : ''}
  </section>`;
}

function renderFixedTab(
  hall: Record<string, unknown>,
  listings: Record<string, unknown>[],
  own: Record<string, unknown>[],
  tradeableItems: Record<string, unknown>[],
  canTrade: boolean
): string {
  const blocked = str(hall.blockedReason);
  const listBlocked = str(hall.listBlockedReason);
  const fees = rec(hall.fees);
  const ownActiveIds = new Set(own.filter(o => str(o.status) === 'active').map(o => str(o.id)));
  const firstMax = Math.max(1, num(tradeableItems[0]?.count, 1));

  return `
    <div class="small muted" style="margin-bottom:5px">${esc(str(hall.notice))}</div>
    ${blocked ? `<div class="bio-fact" style="margin:0 0 6px">${esc(blocked)}</div>` : ''}

    <div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">在售挂单（${listings.length}）</div>
      ${listings.length ? listings.slice(0, 12).map(l => {
        const lid = str(l.id);
        const rev = num(l.revision);
        const cur = CURRENCY_LABEL[str(l.currency, 'low')] ?? '灵石';
        const isMine = ownActiveIds.has(lid);
        return `<div class="party-cand-row">
          <div class="kv small">
            <strong>${esc(str(l.itemKey))} ×${num(l.remaining)}</strong>
            <span>${num(l.unitPrice)} ${esc(cur)}/件</span>
          </div>
          <div class="kv small muted" style="margin-top:2px">
            <span>${esc(fmtTimeLeft(num(l.expiresAtUtc)))}</span>
            ${isMine
              ? `<span class="bag-acts"><span class="chip fact">我的挂单</span>${canTrade
                ? `<button class="btn tiny ghost" data-act="auc-cancel" data-id="${esc(lid)}" data-rev="${rev}" ${state.busy ? 'disabled' : ''}>撤单</button>`
                : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可撤单。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可撤单。')}">撤单</button>`}</span>`
              : (canTrade
                ? `<button class="btn tiny good" data-act="auc-buy" data-id="${esc(lid)}" data-rev="${rev}" data-max="${num(l.remaining)}" ${state.busy ? 'disabled' : ''}>买 1 件</button>`
                : `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可购买。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可购买。')}">买 1 件</button>`)}
          </div>
        </div>`;
      }).join('') : '<div class="small muted">坊市柜台眼下尚无在售挂单。</div>'}
    </div>

    <div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">上架寄售（挂单费 ${(num(fees.listingFeeBp, 200) / 100).toFixed(0)}%，成交税 ${(num(fees.saleTaxBp, 500) / 100).toFixed(0)}%）</div>
      ${listBlocked
        ? `<div class="small muted">${esc(listBlocked)}</div>`
        : tradeableItems.length
          ? `<form class="auc-form" novalidate data-form="auc-list">
              <div class="auc-form-row">
                <select id="auc-list-item" data-auc-sync="auc-list-count" aria-label="寄售物品">
                  ${tradeableItems.map(i => `<option value="${esc(str(i.name))}" data-max="${num(i.count, 1)}">${esc(str(i.name))}（有 ${num(i.count)}）</option>`).join('')}
                </select>
              </div>
              <div class="auc-form-row">
                <label class="auc-field"><span>数量</span><input id="auc-list-count" type="number" min="1" max="${firstMax}" value="1" aria-label="数量" /></label>
                <label class="auc-field"><span>单价</span><input id="auc-list-price" type="number" min="1" max="999999" value="10" aria-label="单价" /></label>
                ${canTrade
                  ? `<button class="btn tiny primary" type="submit" ${state.busy ? 'disabled' : ''}>上架</button>`
                  : `<button class="btn tiny primary is-unavail" type="button" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可上架寄售。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可上架寄售。')}">上架</button>`}
              </div>
              <div class="small muted">挂单时预扣手续费（总价 ${(num(fees.listingFeeBp, 200) / 100).toFixed(0)}%，最低 ${num(fees.minListingFee, 1)} 灵石，撤单不退）。</div>
            </form>`
          : '<div class="small muted">行囊暂无可寄售的非绑定物品。</div>'}
    </div>

    ${own.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">我的挂单（${own.length}）</div>
      ${own.slice(0, 8).map(o => `<div class="party-cand-row">
        <div class="kv small">
          <span><strong>${esc(str(o.itemKey))}</strong> ${num(o.remaining)}/${num(o.totalCount)} · ${num(o.unitPrice)}灵石</span>
          ${str(o.status) === 'active'
            ? (canTrade
              ? `<button class="btn tiny ghost" data-act="auc-cancel" data-id="${esc(str(o.id))}" data-rev="${num(o.revision)}" ${state.busy ? 'disabled' : ''}>撤单</button>`
              : `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可撤单。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可撤单。')}">撤单</button>`)
            : `<span class="chip">${esc(str(o.status) === 'sold' ? '已售罄' : str(o.status) === 'cancelled' ? '已撤单' : '已到期')}</span>`}
        </div>
      </div>`).join('')}
    </div>` : ''}
  `;
}

function renderBidTab(
  bids: Record<string, unknown>,
  listings: Record<string, unknown>[],
  tradeableItems: Record<string, unknown>[],
  canTrade: boolean
): string {
  const blocked = str(bids.blockedReason);
  return `
    <div class="small muted" style="margin-bottom:5px">${esc(str(bids.notice))}</div>
    ${blocked ? `<div class="bio-fact" style="margin:0 0 6px">${esc(blocked)}</div>` : ''}

    <div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">正在竞拍（${listings.length}）</div>
      ${listings.length ? listings.slice(0, 10).map(b => {
        const lid = str(b.id);
        const minBid = num(b.minNextBid, num(b.startPrice, 1));
        const rev = num(b.revision);
        const isMine = bool(b.isMine);
        const iAmHighest = bool(b.iAmHighest);
        const bidders = arr(b.bidders).map(rec);
        const highestLabel = str(b.highestBidderLabel);
        return `<div class="party-cand-row">
          <div class="kv small">
            <strong>${esc(str(b.itemKey))} ×${num(b.count)}</strong>
            <span class="chip world">${b.highestBid !== null ? `现价 ${num(b.highestBid)}` : `起拍 ${num(b.startPrice)}`}</span>
          </div>
          <div class="small muted">${highestLabel ? `领先：${esc(highestLabel)} · ` : '暂无人出价 · '}${esc(fmtTimeLeft(num(b.endsAtUtc)))}${num(b.myHeld) > 0 ? ` · 已托管 ${num(b.myHeld)}` : ''}</div>
          ${bidders.length ? `<div class="small muted">场内参拍：${bidders.slice(0, 4).map(x => `${esc(str(x.name))}${bool(x.isLeading) ? '(领先)' : ''}`).join('、')}</div>` : ''}
          <div class="bag-acts" style="margin-top:3px">
            ${isMine
              ? '<span class="small muted">这是你的拍品</span>'
              : iAmHighest
                ? '<span class="small ok">你当前领先</span>'
                : (canTrade
                  ? `<button class="btn tiny primary" data-act="auc-bid-place" data-id="${esc(lid)}" data-rev="${rev}" data-amount="${minBid}" ${state.busy ? 'disabled' : ''}>出价 ${minBid} 灵石</button>`
                  : `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可参与竞价。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可参与竞价。')}">出价 ${minBid} 灵石</button>`)}
          </div>
        </div>`;
      }).join('') : '<div class="small muted">当前没有正在进行的竞价拍品。</div>'}
    </div>

    <div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">发起竞价开拍</div>
      ${tradeableItems.length
        ? `<form class="auc-form" novalidate data-form="auc-bid-open">
            <div class="auc-form-row">
              <select id="auc-bid-item" data-auc-sync="auc-bid-count" aria-label="竞拍物品">
                ${tradeableItems.map(i => `<option value="${esc(str(i.name))}" data-max="${num(i.count, 1)}">${esc(str(i.name))}（有 ${num(i.count)}）</option>`).join('')}
              </select>
            </div>
            <div class="auc-form-row">
              <label class="auc-field"><span>数量</span><input id="auc-bid-count" type="number" min="1" max="${Math.max(1, num(tradeableItems[0]?.count, 1))}" value="1" aria-label="数量" /></label>
              <label class="auc-field"><span>起拍</span><input id="auc-bid-start" type="number" min="1" max="999999" value="15" aria-label="起拍价" /></label>
              ${canTrade
                ? `<button class="btn tiny primary" type="submit" ${state.busy ? 'disabled' : ''}>开拍(1时)</button>`
                : `<button class="btn tiny primary is-unavail" type="button" data-act="unavail-hint" data-reason="${esc(blocked || '需前往云集大街坊市方可发起竞价开拍。')}" aria-disabled="true" title="${esc(blocked || '需前往云集大街坊市方可发起竞价开拍。')}">开拍(1时)</button>`}
            </div>
            <div class="small muted">开拍预扣最低 1 灵石挂单费，满 1 小时自动落槌（场内散修/NPC 亦会参与竞拍）。</div>
          </form>`
        : '<div class="small muted">行囊暂无可开拍物品。</div>'}
    </div>
  `;
}

function renderFairTab(fair: Record<string, unknown>, lots: Record<string, unknown>[]): string {
  const fairId = str(fair.id);
  const phase = str(fair.phase);
  const phaseLabel = FAIR_PHASE_LABEL[phase] ?? phase;
  const entered = bool(fair.entered);
  const canEnter = bool(fair.canEnter);
  const canBid = bool(fair.canBid);
  const canConsign = bool(fair.canConsign);
  const current = rec(fair.current);
  const crowd = arr(fair.crowd).map(rec);
  const consignable = arr(fair.consignable).map(rec);

  const curSeq = num(fair.currentSeq);
  const currentLot = lots.find(l => num(l.seq) === curSeq);
  const curProxy = rec(currentLot?.myProxy);
  const curHasProxy = num(curProxy.ceiling) > 0;
  const canProxyCurrent = Boolean(str(current.id))
    && ['announced', 'opening', 'lot_active', 'lot_settled'].includes(phase)
    && !bool(currentLot?.isMine)
    && !curHasProxy;
  const curMinCeiling = Math.max(1, num(current.minNextBid, num(current.startPrice, 1)));
  const hasAnyListProxy = lots.some(lot => {
    const seq = num(lot.seq);
    const proxy = rec(lot.myProxy);
    const lotStatus = str(lot.status);
    const isCurrentActive = Boolean(str(current.id)) && lotStatus === 'active' && curSeq === seq;
    return !isCurrentActive
      && ['announced', 'opening', 'lot_active', 'lot_settled'].includes(phase)
      && ['queued', 'active'].includes(lotStatus)
      && !bool(lot.isMine)
      && num(proxy.ceiling) <= 0;
  });

  return `
    <div class="party-card">
      <div class="kv small">
        <strong>云集专场拍卖会</strong>
        <span class="chip world">${esc(phaseLabel)}</span>
      </div>
      <div class="small muted">${esc(str(fair.notice))}</div>
      <div class="small muted">开场：第 ${num(fair.startDay)} 日 · ${crowd.length} 位场内散修/宾客</div>
      ${phase === 'scheduled' ? `<div class="small muted" style="margin-top:2px">指引：第 ${num(fair.startDay)} 日将在云集大街开场，届时可提前送拍或步入会场举牌竞价。</div>` : ''}
      ${!entered && canEnter ? `<div style="margin-top:4px"><button class="btn tiny primary" data-act="auc-fair-enter" data-fair="${esc(fairId)}" ${state.busy ? 'disabled' : ''}>步入会场</button></div>` : ''}
      ${entered ? `<div class="kv small" style="margin-top:4px"><span class="ok">已入场就座</span><button class="btn tiny ghost" data-act="auc-fair-leave" data-fair="${esc(fairId)}" title="离开专场拍卖会场（已提交的委托代拍继续有效）" ${state.busy ? 'disabled' : ''}>离开会场</button></div>` : ''}
    </div>

    ${str(current.id) ? `<div class="party-card campaign-card">
      <div class="kv small">
        <strong>当前拍品 #${curSeq} · ${esc(str(current.itemKey))} ×${num(current.count)}</strong>
        <span class="chip good">${current.highestBid !== null ? `现价 ${num(current.highestBid)}` : `起拍 ${num(current.startPrice)}`}</span>
      </div>
      <div class="small muted">${str(current.highestBidderLabel) ? `领先：${esc(str(current.highestBidderLabel))} · ` : ''}${esc(fmtTimeLeft(num(current.endsAtUtc)))}</div>
      <div class="bag-acts" style="margin-top:4px;flex-wrap:wrap">
        ${bool(current.iAmHighest)
          ? '<span class="small ok">你当前领先</span>'
          : (canBid
            ? `<button class="btn tiny primary" data-act="auc-fair-bid" data-fair="${esc(fairId)}" data-seq="${curSeq}" data-price="${num(current.minNextBid)}" data-rev="${num(current.revision)}" ${state.busy ? 'disabled' : ''}>举牌 ${num(current.minNextBid)} 灵石</button>`
            : `<button class="btn tiny primary is-unavail" data-act="unavail-hint" data-reason="${esc(entered ? '当前暂不可举牌（若已设委托代拍将由系统自动加价）。' : '请先前往云集大街并步入会场，方可现场举牌。')}" aria-disabled="true" title="暂不可举牌">举牌 ${num(current.minNextBid)} 灵石</button>`)}
      </div>
      ${curHasProxy ? `<div class="small ok" style="margin-top:4px">已设委托代拍：上限 ${num(curProxy.ceiling)} 灵石${num(curProxy.deposit) > 0 ? `（预托押金 ${num(curProxy.deposit)}，落槌自动退余）` : ''}</div>` : ''}
      ${canProxyCurrent ? `<form class="fair-proxy-form" novalidate data-form="auc-fair-proxy" data-fair="${esc(fairId)}" data-seq="${curSeq}" data-min="${curMinCeiling}">
        <span class="small muted">自动代拍上限</span>
        <input type="number" name="ceiling" min="${curMinCeiling}" max="999999" value="${curMinCeiling}" aria-label="当前拍品 #${curSeq} 委托代拍上限" />
        <button class="btn tiny good" type="submit" title="预托押金由拍卖行按最小加价代拍，成交时才收代拍费（提交后不可撤销，落槌自动退余）" ${state.busy ? 'disabled' : ''}>设代拍</button>
      </form>
      <div class="small muted" style="margin-top:3px">预托押金由拍卖行按最小加价代拍；提交后不可撤销，落槌自动退余。</div>` : ''}
    </div>` : ''}

    <div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">本场拍品名录（${lots.length}）</div>
      ${hasAnyListProxy ? '<div class="small muted" style="margin-bottom:4px">委托代拍须预托押金，提交后不可撤销，落槌自动退余。</div>' : ''}
      ${lots.length ? lots.map(lot => {
        const seq = num(lot.seq);
        const proxy = rec(lot.myProxy);
        const lotStatus = str(lot.status);
        const isCurrentActive = Boolean(str(current.id)) && lotStatus === 'active' && curSeq === seq;
        const canProxyLot = !isCurrentActive
          && ['announced', 'opening', 'lot_active', 'lot_settled'].includes(phase)
          && ['queued', 'active'].includes(lotStatus)
          && !bool(lot.isMine)
          && num(proxy.ceiling) <= 0;
        const minCeiling = Math.max(1, num(lot.startPrice, 1));
        return `<div class="party-cand-row">
          <div class="kv small">
            <span>#${seq} <strong>${esc(str(lot.itemKey))}</strong> ×${num(lot.count)}</span>
            <span class="muted">起拍 ${num(lot.startPrice)}${lot.amount !== null ? ` · 成交 ${num(lot.amount)}` : ''}</span>
          </div>
          <div class="small muted">${isCurrentActive ? '正在竞拍（见上方主控）' : esc(FAIR_LOT_STATUS_LABEL[lotStatus] ?? lotStatus)}${str(lot.winnerLabel) ? ` · 得主 ${esc(str(lot.winnerLabel))}` : ''}${num(proxy.ceiling) > 0 ? ` · <span class="ok">已设代拍上限 ${num(proxy.ceiling)}${num(proxy.deposit) > 0 ? `（押金 ${num(proxy.deposit)}）` : ''}</span>` : ''}</div>
          ${bool(lot.isMine) && canConsign ? `<div style="margin-top:2px"><button class="btn tiny ghost" data-act="auc-fair-withdraw" data-fair="${esc(fairId)}" data-seq="${seq}" ${state.busy ? 'disabled' : ''}>撤回送拍</button></div>` : ''}
          ${canProxyLot ? `<form class="fair-proxy-form" novalidate data-form="auc-fair-proxy" data-fair="${esc(fairId)}" data-seq="${seq}" data-min="${minCeiling}">
            <span class="small muted">代拍上限</span>
            <input type="number" name="ceiling" min="${minCeiling}" max="999999" value="${minCeiling}" aria-label="拍品 #${seq} 委托代拍上限" />
            <button class="btn tiny good" type="submit" title="预托押金由拍卖行按最小加价代拍，成交时才收代拍费" ${state.busy ? 'disabled' : ''}>委托代拍</button>
          </form>` : ''}
        </div>`;
      }).join('') : '<div class="small muted">本场暂未公布拍品。</div>'}
    </div>

    ${canConsign && consignable.length ? `<div class="party-card">
      <div class="small" style="font-weight:700;margin-bottom:4px">送拍至本场拍卖会</div>
      <form class="auc-form" novalidate data-form="auc-fair-consign" data-fair="${esc(fairId)}">
        <div class="auc-form-row">
          <select id="auc-fair-item" data-auc-sync="auc-fair-count" aria-label="送拍物品">
            ${consignable.map(i => `<option value="${esc(str(i.name))}" data-max="${num(i.count, 1)}">${esc(str(i.name))}（有 ${num(i.count)}）</option>`).join('')}
          </select>
        </div>
        <div class="auc-form-row">
          <label class="auc-field"><span>数量</span><input id="auc-fair-count" type="number" min="1" max="${Math.max(1, num(consignable[0]?.count, 1))}" value="1" aria-label="数量" /></label>
          <label class="auc-field"><span>起拍</span><input id="auc-fair-price" type="number" min="1" max="999999" value="20" aria-label="起拍价" /></label>
          <button class="btn tiny primary" type="submit" ${state.busy ? 'disabled' : ''}>送拍</button>
        </div>
      </form>
    </div>` : ''}
  `;
}
