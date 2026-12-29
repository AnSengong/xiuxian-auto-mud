import { state, rec, arr, str, num, bool, esc, pct } from '../state.ts';

function formatRemaining(ms: number): string {
  if (ms <= 0) return '即将结算';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (h >= 1) return `${h} 时 ${m} 分`;
  const s = totalSec % 60;
  return m >= 1 ? `${m} 分 ${s} 秒` : `${s} 秒`;
}

/** 统一「天下大势 · 跨势力战役 & 隐世家族名录」区块（同时承载原版世界事件与破隐出世战役）。 */
export function renderWorldIncidentsSection(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const wiUi = rec(snap.worldIncidentUi);
  const wiCards = arr(wiUi.cards).map(rec);
  const campaigns = arr(host.clanCampaigns).map(rec);
  const hiddenClans = arr(host.hiddenClans).map(rec);

  const hasWi = wiCards.length > 0;
  const hasCamp = campaigns.length > 0;
  const hasClans = hiddenClans.length > 0;

  if (!hasWi && !hasCamp && !hasClans) return '';

  const wiHtml = wiCards.slice(0, 2).map((card, cardIdx) => {
    const progress = rec(card.progress);
    const curPts = num(progress.points);
    const targetPts = num(progress.target);
    const controls = arr(card.controls).map(rec);
    const phaseLabel = str(card.phaseLabel, str(card.phase));
    const statusLabel = str(card.statusLabel, str(card.status));
    const noticeText = str(card.notice) || str(card.summary);
    const deadlineUtc = num(card.deadlineUtc, 0);
    const countdown = str(card.countdownText) || (str(card.status) !== 'settled' && deadlineUtc > 0 ? `剩余 ${formatRemaining(deadlineUtc - Date.now())}` : '');
    const ownLines = arr(card.own).map(x => str(x)).filter(Boolean);
    const trialText = str(card.trial);
    const aftermath = str(card.aftermath);
    const reward = rec(card.reward);
    const rewardText = str(reward.text);
    const rewardCtl = rec(reward.control);
    const hasRewardCtl = str(rec(rewardCtl.action).type).length > 0;
    return `<div class="incident-card">
      <div class="kv">
        <strong>${esc(str(card.title, '全服世界事件'))}</strong>
        <span class="chip world">${esc(phaseLabel || statusLabel)}</span>
      </div>
      ${noticeText ? `<div class="small muted">${esc(noticeText)}</div>` : ''}
      ${targetPts > 0 ? `
        <div class="kv small"><span>阶段合力</span><span>${curPts} / ${targetPts}${num(progress.personalCap) > 0 ? `（本人 ${num(progress.personalPoints)}/${num(progress.personalCap)}）` : ''}</span></div>
        <div class="bar"><i style="width:${pct(curPts, targetPts)}%"></i></div>
      ` : ''}
      ${countdown ? `<div class="small muted">${esc(countdown)}</div>` : ''}
      ${ownLines.length ? `<div class="small ok" style="margin-top:2px">我的贡献：${esc(ownLines.join('；'))}</div>` : ''}
      ${trialText ? `<div class="small muted" style="margin-top:2px">${esc(trialText)}</div>` : ''}
      ${aftermath ? `<div class="small muted" style="margin-top:2px">${esc(aftermath)}</div>` : ''}
      ${rewardText ? `<div class="small ${bool(reward.pending) ? 'ok' : 'muted'}" style="margin-top:3px">${esc(rewardText)}</div>` : ''}
      ${hasRewardCtl ? `<div class="bag-acts" style="margin-top:4px">
        ${bool(rewardCtl.enabled)
          ? `<button class="btn tiny good" data-act="world-incident-act" data-card="${cardIdx}" data-reward="1" title="${esc(str(rewardCtl.reason) || str(rewardCtl.hint) || str(rewardCtl.label))}" ${state.busy ? 'disabled' : ''}>${esc(str(rewardCtl.label, '领取功勋'))}</button>`
          : `<button class="btn tiny good is-unavail" data-act="unavail-hint" data-reason="${esc(str(rewardCtl.reason) || str(rewardCtl.hint) || '当前暂不可领取事件功勋。')}" aria-disabled="true" title="${esc(str(rewardCtl.reason) || str(rewardCtl.hint) || str(rewardCtl.label))}">${esc(str(rewardCtl.label, '领取功勋'))}</button>`}
      </div>` : ''}
      ${controls.length ? `<div class="bag-acts" style="margin-top:5px;flex-wrap:wrap">
        ${controls.map((ctl, ctlIdx) => {
          const enabled = bool(ctl.enabled);
          const label = str(ctl.label, '行动');
          const tip = str(ctl.reason) || str(ctl.hint);
          const confirmMsg = str(ctl.confirm);
          if (!enabled) {
            const why = tip || `${label}：当前条件尚未满足。`;
            return `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(why)}" aria-disabled="true" title="${esc(why)}">${esc(label)}</button>`;
          }
          const costMatch = str(ctl.hint).match(/消耗\s*\d+\s*(?:点)?(?:精力|灵力|气血|灵石)|消耗\s*[^，。；\s]{1,8}/);
          const costTag = costMatch && !label.includes(costMatch[0]) ? ` · ${costMatch[0]}` : '';
          return `<button class="btn tiny good" data-act="world-incident-act" data-card="${cardIdx}" data-ctl="${ctlIdx}" ${confirmMsg ? `data-confirm="${esc(confirmMsg)}"` : ''} title="${esc(tip)}" ${state.busy ? 'disabled' : ''}>${esc(label)}${costTag ? `<span class="btn-sub-cost">${esc(costTag)}</span>` : ''}</button>`;
        }).join('')}
      </div>` : ''}
    </div>`;
  }).join('');

  const campHtml = campaigns.slice(0, 2).map(camp => {
    const cid = str(camp.campaignId);
    const status = str(camp.status);
    const cur = rec(camp.currentProgress);
    const curPts = num(cur.points);
    const targetPts = num(cur.target);
    const myPts = num(cur.myPoints);
    const cap = num(cur.perActorCap);
    const controls = arr(camp.controls).map(rec);
    const phases = arr(camp.phases).map(rec);
    const highlights = arr(camp.recentHighlights).map(rec).slice(0, 2);
    const canClaim = bool(camp.canClaimReward);
    const claimed = bool(camp.rewardClaimed);

    return `<div class="incident-card campaign-card">
      <div class="kv">
        <strong>${esc(str(camp.title))}</strong>
        <span class="chip ${status === 'active' ? 'good' : 'fact'}">${esc(status === 'settled' ? (str(camp.outcomeLabel) || '已落幕') : str(camp.phaseLabel))}</span>
      </div>
      <div class="small muted">${esc(str(camp.clanName))} × ${esc(str(camp.sectName))} · ${num(camp.participantCount)} 位修士参战${status === 'active' ? ` · 剩余 ${formatRemaining(num(camp.remainingMs))}` : ''}</div>
      <div class="small" style="margin-top:2px">${esc(str(camp.summary))}</div>
      <div class="phase-strip">
        ${phases.map(ph => `<span class="phase-pill ${ph.phase === camp.phase ? 'cur' : bool(ph.met) ? 'met' : ''}">${esc(str(ph.label))} ${num(ph.points)}/${num(ph.target)}</span>`).join('')}
      </div>
      ${status === 'active' && targetPts > 0 ? `
        <div class="kv small"><span>当前进度（本人 ${myPts}/${cap}）</span><span>${curPts} / ${targetPts}</span></div>
        <div class="bar"><i style="width:${pct(curPts, targetPts)}%"></i></div>
        <div class="campaign-side-row">
          <span class="small muted">立场：</span>
          <label class="side-opt"><input type="radio" name="camp-side-${esc(cid)}" data-camp-side="clan" ${state.campaignSide === 'clan' ? 'checked' : ''} /> 助世家</label>
          <label class="side-opt"><input type="radio" name="camp-side-${esc(cid)}" data-camp-side="neutral" ${state.campaignSide === 'neutral' ? 'checked' : ''} /> 居中斡旋</label>
          <label class="side-opt"><input type="radio" name="camp-side-${esc(cid)}" data-camp-side="sect" ${state.campaignSide === 'sect' ? 'checked' : ''} /> 助宗门</label>
        </div>
        ${controls.length ? `<div class="bag-acts" style="margin-top:4px;flex-wrap:wrap">
          ${controls.map(ctl => {
            const enabled = bool(ctl.enabled);
            const kind = str(ctl.contribKind);
            const why = str(ctl.reason) || str(ctl.hint) || '当前暂不可提交此项战役贡献。';
            if (!enabled) {
              return `<button class="btn tiny is-unavail" data-act="unavail-hint" data-reason="${esc(why)}" aria-disabled="true" title="${esc(why)}">${esc(str(ctl.label))}</button>`;
            }
            const costMatch = str(ctl.hint).match(/消耗\s*\d+\s*(?:点)?(?:精力|灵力|气血|灵石)|消耗\s*[^，。；\s]{1,8}/);
            const costTag = costMatch && !str(ctl.label).includes(costMatch[0]) ? ` · ${costMatch[0]}` : '';
            return `<button class="btn tiny primary" data-act="campaign-contribute" data-id="${esc(cid)}" data-kind="${esc(kind)}" title="${esc(why)}" ${state.busy ? 'disabled' : ''}>${esc(str(ctl.label))}${costTag ? `<span class="btn-sub-cost">${esc(costTag)}</span>` : ''}</button>`;
          }).join('')}
        </div>` : ''}
      ` : ''}
      ${canClaim ? `<div style="margin-top:5px"><button class="btn tiny good" data-act="campaign-claim" data-id="${esc(cid)}" ${state.busy ? 'disabled' : ''}>领取战役功赏</button></div>` : ''}
      ${claimed ? `<div class="small ok" style="margin-top:3px">已领战役功赏（累计贡献 ${num(camp.myTotalPoints)}）</div>` : ''}
      ${highlights.length ? `<div class="small muted" style="margin-top:4px">${highlights.map(h => `· ${esc(str(h.note))}`).join('<br/>')}</div>` : ''}
    </div>`;
  }).join('');

  const clansHtml = hasClans
    ? `<div class="section-title">已识隐世家族（${hiddenClans.length}）</div>
       <div class="clan-mini-list">${hiddenClans.map(c => {
         const rel = rec(c.relation);
         return `<div class="clan-mini-row">
           <div class="kv">
             <strong>${esc(str(c.name))}</strong>
             <span class="chip ${bool(c.revealedGlobally) ? 'world' : 'fact'}">${esc(str(rel.rankLabel, '初闻门庭'))}</span>
           </div>
           <div class="small muted">${esc(str(c.lineageLabel))} · ${esc(str(c.anchorLocName))} · 声望 ${num(rel.standing)}${bool(c.revealedGlobally) ? ' · 破隐出世' : ''}</div>
         </div>`;
       }).join('')}</div>`
    : '';

  return `<section class="world-incidents">
    ${(hasWi || hasCamp) ? `<div class="section-title">天下大势 · 跨势力战役</div>${campHtml}${wiHtml}` : ''}
    ${clansHtml}
  </section>`;
}
