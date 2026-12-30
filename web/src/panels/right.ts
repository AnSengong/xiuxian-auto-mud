import { state, rec, arr, str, num, bool, esc, pct, unreadChatCount } from '../state.ts';
import {
  chronicleTag, eventTypeLabel, locNameOf, pauseReasonLabel,
  ROUTE_CANDIDATE_LOCS, strategyLabel, verbosityLabel
} from '../i18n.ts';
import { renderWorldIncidentsSection } from './world-incidents.ts';
import { renderWorldChatSection } from './world-chat.ts';
import { renderPartySection } from './party.ts';
import { renderAuctionSection } from './auction.ts';

/** 右栏可折叠分组：开合状态存在 state.rightFolds，轮询重绘不会丢。 */
function foldStart(id: string, title: string, defaultOpen: boolean): string {
  const open = state.rightFolds[id] ?? defaultOpen;
  return `<details class="fold-block right-sec" data-fold="right:${id}" ${open ? 'open' : ''}><summary>${title}</summary><div class="right-sec-body">`;
}
const foldEnd = '</div></details>';

function renderLifeSection(engine: Record<string, unknown>): string {
  const entries = arr(engine.chronicle).map(rec);
  const chain = rec(engine.activeChain);
  const clues = arr(engine.clues).map(rec);
  const inquiry = rec(chain.inquiry);
  const options = Object.entries(rec(engine.aspirations));
  if (!engine.aspirations && !entries.length) return '';

  const gauge = num(engine.gauge);
  const threshold = num(engine.gaugeThreshold);
  const wait = num(engine.cooldownSteps);

  return `<section class="life">
    <div class="section-title">此生所求</div>
    <select aria-label="修仙志向" data-cfg="aspiration">${options.map(([key, label]) =>
      `<option value="${esc(key)}" ${engine.aspiration === key ? 'selected' : ''}>${esc(str(label))}</option>`).join('')}</select>
    <div class="small muted">所求会影响奇遇切入点、专属志向解法与故人来信。</div>

    ${engine.enabled ? `
    <div class="section-title">世间机缘</div>
    <div class="kv"><span>机缘感应</span><span>${wait ? '休整 ' + wait + ' 步' : gauge >= threshold ? '机缘已近' : gauge + ' / ' + threshold}</span></div>
    <div class="bar"><i style="width:${pct(gauge, threshold)}%"></i></div>` : ''}
    ${arr(engine.recentEventTypes).length
      ? `<div class="chips">${arr(engine.recentEventTypes).slice(0, 6).map(t => `<span class="chip world">${esc(eventTypeLabel(str(t)) || str(t))}</span>`).join('')}</div>`
      : ''}

    ${chain.title ? `<div class="section-title">未了因缘 · ${esc(str(chain.title))}</div>
      <div class="small">已历 ${num(chain.step)} / 3 · ${esc(str(chain.hint))}</div>
      <div class="small muted">续查地界 · ${esc(arr(chain.destinations).join(' 或 '))} · 第 ${num(chain.expire_tick)} 刻前</div>` : ''}
    ${inquiry.id ? `<div style="margin-top:6px"><button class="btn small" data-act="inquire" data-id="${esc(str(inquiry.id))}" data-name="${esc(str(inquiry.name))}">向${esc(str(inquiry.name, '对方'))}打听旧事</button></div>` : ''}
    ${clues.length ? '<div class="section-title">手中线索</div>' + clues.map(c =>
      `<div class="small clue-row"><strong>${esc(str(c.title))}</strong> · ${esc(str(c.hint))}<span class="muted">（第 ${num(c.expiresAt)} 刻前）</span></div>`
    ).join('') : ''}

    <div class="section-title life-head">
      <span class="life-title">修仙纪 · 尺素</span>
      <span class="life-actions">
        ${(() => {
          const lw = rec(state.status.livingNpcWorld);
          const lwCnt = arr(lw.worldGatherings).length
            + arr(lw.activeTroupes).length
            + arr(lw.worldFactionOps).length
            + arr(lw.worldConflicts).length
            + arr(lw.openBounties).length;
          return `<button class="btn small" data-act="open-living-world" title="查看全服节令雅集、结伴出行、帮派互动、江湖纠纷、急料悬赏、师承衣钵与市井风闻">众生世相${lwCnt > 0 ? `（${lwCnt}）` : ''}</button>`;
        })()}
        <button class="btn small" data-act="open-bonds">故人与宿敌</button>
        <button class="btn small" data-act="open-bio">翻阅传记</button>
      </span>
    </div>
    ${entries.length ? `<div class="life-list">${entries.map(e => {
      const sealed = e.kind === 'letter' && !num(e.opened);
      const selected = state.readingEntry === e.id;
      const pAge = typeof e.playerAge === 'number' && e.playerAge > 0 ? `${e.playerAge}岁 · ` : '';
      return `<button class="life-row ${sealed ? 'sealed' : ''}" data-act="read-entry" data-id="${esc(str(e.id))}" data-sealed="${sealed ? 'yes' : 'no'}" aria-expanded="${selected}">
        <small>${pAge}第 ${num(e.day)} 日 · ${chronicleTag(e)}</small>
        <strong>${esc(str(e.title))}</strong>
      </button>
      ${selected && !sealed ? `<article class="letter">${esc(str(e.body))}</article>` : ''}`;
    }).join('')}</div>` : '<p class="small muted">拍板后的经历与故人尺素会留在此处。</p>'}
  </section>`;
}

function renderScarceCard(it: Record<string, unknown>): string {
  const open = it.status === 'open';
  const claimed = it.status === 'claimed';
  const mine = rec(it.myClaim);
  const mineLabel = mine.status === 'won' ? '已夺得' : mine.status === 'lost' ? '竞夺失利' : mine.status === 'missed' ? '来迟错过' : mine.status === 'pending' ? '已报名待裁定' : '';
  const modeLabel = it.mode === 'instant' ? '先到先得' : '竞夺裁定';
  const btn = open && !mine.status
    ? (bool(it.isAtLocation)
      ? `<button class="btn small good" data-act="scarce-bid" data-id="${esc(str(it.resourceId))}">${it.mode === 'instant' ? '先手夺取' : '参与竞夺'}</button>`
      : `<button class="btn small is-unavail" data-act="unavail-hint" data-reason="当前不在「${esc(str(it.locName))}」，请先前往该地界再参与争锋。" aria-disabled="true" title="需前往${esc(str(it.locName))}方可参与">需至${esc(str(it.locName))}</button>`)
    : '';
  return `<div class="scarce-card ${open ? '' : 'closed'}">
    <div class="kv"><strong>${esc(str(it.title))}</strong><span class="chip ${open ? 'world' : claimed ? 'fact' : 'host'}">${open ? modeLabel : claimed ? '已归属' : '已过期'}</span></div>
    <div class="small muted">${esc(str(it.locName))} · ${esc(str(it.rewardSummary))}${open ? ` · 第 ${num(it.expiresTick)} 刻截止 · ${num(it.bidCount)} 人参与` : ''}</div>
    ${mineLabel ? `<div class="small ${mine.status === 'won' ? 'ok' : 'warn'}">${esc(mineLabel)}</div>` : ''}
    ${!open && str(it.resolutionReason) ? `<div class="small">${esc(str(it.resolutionReason))}</div>` : ''}
    ${!bool(it.isWinner) && str(it.fallbackHint) ? `<div class="small muted">替代去处 · ${esc(str(it.fallbackLocName))}：${esc(str(it.fallbackHint))}</div>` : ''}
    ${btn ? `<div style="margin-top:4px">${btn}</div>` : ''}
  </div>`;
}

function renderScarceSection(): string {
  if (!state.scarceItems.length) return '';
  const activeItems = state.scarceItems.filter(it => it.status === 'open' || Boolean(str(rec(it.myClaim).status)));
  const closedItems = state.scarceItems.filter(it => it.status !== 'open' && !str(rec(it.myClaim).status));
  const historyOpen = state.rightFolds['scarce-history'] ?? false;
  return `<section class="scarce">
    <div class="section-title">稀缺机缘 · 争锋</div>
    ${activeItems.length
      ? activeItems.slice(0, 4).map(renderScarceCard).join('')
      : '<div class="small muted" style="margin-bottom:6px">眼下暂无正在争锋的稀缺机缘。</div>'}
    ${closedItems.length ? `<details class="fold-block scarce-history-fold" data-fold="right:scarce-history" ${historyOpen ? 'open' : ''}>
      <summary>近期已落定<span class="muted small" style="float:right;font-weight:400">${closedItems.length} 桩</span></summary>
      <div style="margin-top:6px">${closedItems.slice(0, 4).map(renderScarceCard).join('')}</div>
    </details>` : ''}
  </section>`;
}

export function renderRightHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const cfg = rec(host.config);
  const policy = rec(host.autoPolicy);
  const hostState = str(host.status, 'idle');
  const stateLabel = hostState === 'running'
    ? '<span class="ok">托管运行中</span>'
    : hostState === 'paused'
      ? `<span class="warn">暂停 · ${esc(pauseReasonLabel(str(host.pauseReason)))}</span>`
      : '空闲';

  // 可视化地点芯片（合并已发现地图点 + 常见青云镇周边地界）
  const mapItems = arr(snap.map).map(rec);
  const knownIds = new Set<string>(ROUTE_CANDIDATE_LOCS);
  const labelMap: Record<string, string> = {};
  for (const m of mapItems) {
    const id = str(m.id);
    if (id) {
      knownIds.add(id);
      if (str(m.name)) labelMap[id] = str(m.name);
    }
  }
  const route = state.routeDraft.length ? state.routeDraft : arr(cfg.path).map(x => str(x)).filter(Boolean);
  const routeChips = [...knownIds].slice(0, 20).map(id => {
    const idx = route.indexOf(id);
    const active = idx !== -1;
    const label = labelMap[id] ?? locNameOf(id, id);
    return `<button class="route-chip ${active ? 'active' : ''}" data-act="toggle-route" data-loc="${esc(id)}" title="点击${active ? '移出' : '加入'}游历路线">
      ${active ? `<span class="route-seq">${idx + 1}</span>` : ''}${esc(label)}
    </button>`;
  }).join('');

  const activeTab = state.rightTab;
  const wiCount = arr(rec(snap.worldIncidentUi).cards).length + arr(host.clanCampaigns).filter(c => str(rec(c).status) === 'active').length;
  const partyMembers = arr(rec(snap.partyUi).members).length;
  const partyInvites = arr(rec(snap.partyUi).invitations).length;
  const partyBadge = partyInvites > 0 ? partyInvites : partyMembers;
  const aucBadge = arr(rec(snap.auction).listings).length + arr(rec(snap.auctionBids).listings).length;
  const chatBadge = unreadChatCount();

  const lifePaneHtml = `
    ${renderLifeSection(rec(host.worldEngine))}

    ${foldStart('route', '游历路线', true)}
    <div class="route-grid">${routeChips}</div>
    <div class="route-bar">
      <span class="small muted">${route.length ? route.map(id => labelMap[id] ?? locNameOf(id, id)).join(' → ') : '请至少选 1 处地界'}</span>
      <span class="bag-acts">
        <button class="btn tiny ghost" data-act="reset-route">默认</button>
        ${state.routeDirty ? '<button class="btn tiny primary" data-act="apply-path">保存路线</button>' : ''}
      </span>
    </div>

    ${foldEnd}
    ${foldStart('policy', '托管授权边界', false)}
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeRetreat" ${bool(policy.allowSafeRetreat) ? 'checked' : ''} /> 允许低风险抽身退开</label>
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeObserve" ${bool(policy.allowSafeObserve) ? 'checked' : ''} /> 允许无检定小收益/线索</label>
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeClaim" ${bool(policy.allowSafeClaim) ? 'checked' : ''} /> 允许领取普通待领物</label>
    <div class="small muted">拜师、战斗、结仇、事件链、气血灵力消耗、损寿/延寿机缘与唯一物品永远须本人确认。</div>

    ${foldEnd}

    ${renderScarceSection()}

    <details class="fold-block right-fold">
      <summary>日常模拟与托管概况<span class="muted small" style="float:right;font-weight:400">${num(host.steps)} 步</span></summary>
      <div style="margin-top:6px">
        <label class="policy-row"><input type="checkbox" data-cfg-bool="dailyAi" ${cfg.dailyAi !== false ? 'checked' : ''} /> 启用日常起心动念与途中手记</label>
        <div class="small muted" style="margin-bottom:6px">开启后游历偶会顺道逛相邻地界或与熟人搭话（不严格死走顺序），每数步由快模型织写手记；红线仍强制暂停。</div>
        <div class="kv small"><span class="k">状态</span><span>${stateLabel}</span></div>
        <div class="kv small"><span class="k">策略 / 详略</span><span>${esc(strategyLabel(str(cfg.strategy, 'travel')))} · ${esc(verbosityLabel(str(cfg.verbosity, 'brief')))}</span></div>
        <div class="kv small"><span class="k">已推进</span><span>${num(host.steps)} 步</span></div>
      </div>
    </details>
  `;

  const worldPaneHtml = renderWorldIncidentsSection()
    || '<div class="empty">当前天下太平，暂无活跃全服世界事件或已识破的隐世家族。<br/>可前往镇后山林 / 望云坡 / 黑水泽外沿以神识察微探寻隐世门庭。</div>';

  return `<aside class="sidebar sidebar-right">
    <nav class="right-tabs" aria-label="右栏功能切换" role="tablist">
      <button class="right-tab ${activeTab === 'life' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'life'}" data-act="right-tab" data-tab="life">江湖</button>
      <button class="right-tab ${activeTab === 'world' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'world'}" data-act="right-tab" data-tab="world">大势${wiCount > 0 ? `<span class="tab-badge">${wiCount}</span>` : ''}</button>
      <button class="right-tab ${activeTab === 'party' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'party'}" data-act="right-tab" data-tab="party">同行${partyBadge > 0 ? `<span class="tab-badge">${partyBadge}</span>` : ''}</button>
      <button class="right-tab ${activeTab === 'auction' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'auction'}" data-act="right-tab" data-tab="auction">坊市${aucBadge > 0 ? `<span class="tab-badge">${aucBadge}</span>` : ''}</button>
      <button class="right-tab ${activeTab === 'chat' ? 'active' : ''}" role="tab" aria-selected="${activeTab === 'chat'}" data-act="right-tab" data-tab="chat">传音${chatBadge > 0 ? `<span class="tab-badge">${chatBadge}</span>` : ''}</button>
    </nav>
    <div class="right-tab-body">
      ${activeTab === 'life' ? lifePaneHtml : ''}
      ${activeTab === 'world' ? worldPaneHtml : ''}
      ${activeTab === 'party' ? renderPartySection() : ''}
      ${activeTab === 'auction' ? renderAuctionSection() : ''}
      ${activeTab === 'chat' ? renderWorldChatSection() : ''}
    </div>
  </aside>`;
}
