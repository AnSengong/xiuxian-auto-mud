import { state, rec, arr, str, num, bool, esc } from '../state.ts';
import { humanizeIsoTimestamps, localizeIncidentText } from '../i18n.ts';

export function renderSummaryModalHtml(): string {
  if (!state.summaryOpen) return '';
  const summaryData = state.summaryData;
  const pending = rec(summaryData.pending);
  const sealed = arr(summaryData.sealedLetters).map(rec);
  const changes = arr(summaryData.worldChanges).map(rec);
  const alerts = arr(summaryData.globalAlerts).map(rec);
  const chron = arr(summaryData.chronicleUpdates).map(rec);
  const scarce = arr(summaryData.scarceUpdates).map(rec);
  const ageSummary = rec(summaryData.ageSummary);
  const paused = bool(summaryData.worldPaused);
  const ageLine = str(ageSummary.ageLabel)
    ? `当前骨龄 ${str(ageSummary.ageLabel)}（${str(ageSummary.lifeStageLabel)}），寿元上限 ${num(ageSummary.lifespanMax)} 岁，余寿 ${num(ageSummary.remainingYears)} 年。`
    : '';
  const span = paused
    ? `世界时钟未推进（当前第 ${num(summaryData.worldDay)} 日 · 刻 ${num(summaryData.worldTick)}），未补造任何年月。`
    : `距上次查阅已过 ${num(summaryData.elapsedTicks)} 刻（第 ${num(summaryData.lastSeenDay)} 日 → 第 ${num(summaryData.worldDay)} 日）。`;

  const elapsed = paused ? 0 : num(summaryData.elapsedTicks);

  return `<div class="modal-mask" data-mask="summary">
    <div class="modal bio-modal" role="dialog" aria-modal="true" aria-label="久别归来世事摘要">
      <div class="modal-head"><h2>久别归来 · 世事摘要</h2><button class="modal-x" data-act="close-summary" aria-label="关闭">×</button></div>
      <div class="summary-metrics">
        <div class="sum-metric${elapsed === 0 ? ' is-zero' : ''}"><b>${elapsed}</b><span>流逝刻数</span></div>
        <div class="sum-metric${changes.length === 0 ? ' is-zero' : ''}"><b>${changes.length}</b><span>期间世事</span></div>
        <div class="sum-metric${sealed.length === 0 ? ' is-zero' : ''}"><b>${sealed.length}</b><span>未拆来信</span></div>
        <div class="sum-metric${chron.length === 0 ? ' is-zero' : ''}"><b>${chron.length}</b><span>新记传记</span></div>
      </div>
      <div class="bio-fact" style="margin-top:0;margin-bottom:10px">${esc(span)}${ageLine ? `<div style="margin-top:4px">${esc(ageLine)}</div>` : ''}</div>
      <div class="section-title">当前待办</div>
      <div class="small" style="margin-bottom:8px">
        ${sealed.length ? `<div>未拆来信：${sealed.map(x => esc(str(x.title))).join('、')}</div>` : ''}
        ${str(pending.freeEncounterTitle) ? `<div>待决奇遇：${esc(str(pending.freeEncounterTitle))}</div>` : ''}
        ${str(pending.activeChainTitle) ? `<div>未了因缘：${esc(str(pending.activeChainTitle))}（${num(pending.activeChainStep)} / 3 · 第 ${num(pending.activeChainExpireTick)} 刻前）</div>` : ''}
        ${num(pending.pendingRewardCount) > 0 ? `<div>待领战利品：${num(pending.pendingRewardCount)} 件</div>` : ''}
        ${num(pending.openScarceBidCount) > 0 ? `<div>已报名待裁定争锋：${num(pending.openScarceBidCount)} 处</div>` : ''}
        ${!sealed.length && !str(pending.freeEncounterTitle) && !str(pending.activeChainTitle) && !num(pending.pendingRewardCount) && !num(pending.openScarceBidCount) ? '<span class="muted">暂无待处理事项。</span>' : ''}
      </div>
      ${alerts.length ? `<div class="section-title">天下大势与众生世相播报</div>${alerts.map(a => {
        const k = str(a.kind);
        const cls = k === 'living' ? 'good' : k === 'incident' ? 'warn' : 'world';
        const tag = k === 'living' ? '世相' : k === 'incident' ? '异变' : k === 'world_incident' ? '大势' : '世局';
        return `<div class="item-row"><span><span class="chip ${cls}">${tag}</span> <strong>${esc(str(a.title))}</strong>${str(a.summary) ? ` · ${esc(localizeIncidentText(str(a.summary)))}` : ''}</span></div>`;
      }).join('')}` : ''}
      ${changes.length ? `<div class="section-title">期间世事（仅本人亲历与公开）</div>${changes.map(c => `<div class="item-row"><span>${str(c.locName) ? `【${esc(str(c.locName))}】` : ''}${esc(humanizeIsoTimestamps(str(c.text)))}</span><span class="muted small">刻 ${num(c.tick)}</span></div>`).join('')}` : ''}
      ${scarce.length ? `<div class="section-title">期间稀缺争锋结果</div>${scarce.map(s => `<div class="item-row"><span>${esc(str(s.title))}（${s.claimStatus === 'won' ? '已夺得' : '已错过'}）· ${esc(str(s.reason))}${s.claimStatus !== 'won' ? `；可往${esc(str(s.fallbackLocName))}` : ''}</span></div>`).join('')}` : ''}
      ${chron.length ? `<div class="section-title">期间新记修仙纪</div>${chron.map(c => `<div class="item-row"><span>${esc(str(c.title))}</span><span class="muted small">第 ${num(c.day)} 日</span></div>`).join('')}` : ''}
      <div class="foot">
        <button class="btn" data-act="close-summary">关闭</button>
        <button class="btn primary" data-act="ack-summary">已知悉（记下此刻）</button>
      </div>
    </div>
  </div>`;
}
