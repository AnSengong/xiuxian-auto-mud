import { state, rec, arr, str, num, bool, esc, pct } from '../state.ts';
import {
  checkAttrLabel, dirLabel, effectLabel, eventTypeLabel, locNameOf,
  mpLabelOf, pauseReasonLabel, riskLabel, sourceModeLabel, strategyLabel, toneLabel
} from '../i18n.ts';

export function renderDockHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const here = rec(snap.here);
  const hereLoc = str(here.loc, str(rec(snap.player).loc));
  const blockingCards: string[] = [];

  // 1) 待决 V2 / V1 世界事件卡（若已离开事发地界，提示已过境并只给一键略过，避免点选项报红错）
  const pendingFree = rec(host.pendingFree);
  if (Object.keys(pendingFree).length) {
    const choices = arr(pendingFree.choices).map(rec);
    const aspChoice = rec(pendingFree.aspirationChoice);
    const source = rec(pendingFree.source);
    const label = sourceModeLabel(str(source.mode));
    const typeLabel = eventTypeLabel(str(pendingFree.event_type));
    const tLabel = toneLabel(str(pendingFree.tone));
    const people = arr(pendingFree.involvedPeople).map(x => str(x)).filter(Boolean);
    const eventId = esc(str(pendingFree.event_id));
    const eventLoc = str(pendingFree.involved_location_id);
    const movedAway = eventLoc.length > 0 && hereLoc.length > 0 && eventLoc !== hereLoc;

    blockingCards.push(`<div class="dock-card encounter-card is-spotlight" role="region" aria-label="奇遇待决：${esc(str(pendingFree.title))}">
      <div class="chips" style="margin-bottom:4px">
        <span class="chip world">${bool(pendingFree.schema_version === 2) ? '世界奇遇' : '途遇机缘'}</span>
        ${typeLabel ? `<span class="chip">${esc(typeLabel)}</span>` : ''}
        ${tLabel ? `<span class="chip">${esc(tLabel)}</span>` : ''}
        <span class="chip host">${esc(label)}</span>
      </div>
      <h4>${esc(str(pendingFree.title))}</h4>
      ${movedAway
        ? `<div class="small warn" style="margin:4px 0 8px">此桩机缘发生于【${esc(locNameOf(eventLoc))}】，你已离开当地，当前人事已变。</div>
           <button class="btn small primary" data-act="free-discard" data-event="${eventId}" ${state.busy ? 'disabled' : ''}>收起已散机缘</button>`
        : `${str(host.confirmReason) ? `<div class="small warn">须本人拍板 · ${esc(str(host.confirmReason))}</div>` : ''}
      ${source.summary ? `<div class="muted small">缘由 · ${esc(str(source.summary))}</div>` : ''}
      ${people.length ? `<div class="muted small">涉事人物 · ${esc(people.join('、'))}</div>` : ''}
      <p>${esc(str(pendingFree.narrative))}</p>
      <div class="choice-grid ${choices.length === 1 ? 'choice-odd' : choices.length === 3 ? 'choice-3' : ''}">
        ${choices.map((c, idx) => {
          const req = rec(c.check_req);
          const chk = c.check_req === null || c.check_req === undefined
            ? '无需检定'
            : `${esc(checkAttrLabel(str(req.attr)))}检定（难度 ${num(req.dc)}）`;
          const effList = (Array.isArray(c.effects) ? c.effects : [c.outcome]).map(rec).map(mag =>
            esc(effectLabel(str(mag.type), str(c.intent_tag), str(mag.target), str(mag.magnitude)))
          ).join('、');
          return `<button class="choice" data-act="free-choice" data-event="${eventId}" data-choice="${esc(str(c.id))}" ${state.busy ? 'disabled' : ''}>
            <span class="label"><kbd class="choice-kbd" aria-hidden="true">${idx + 1}</kbd>${esc(str(c.id))} · ${esc(str(c.label))}</span>
            <span class="hint">风险${esc(riskLabel(str(c.risk_level)))} · ${esc(str(c.cost_hint))} · ${chk} · ${effList}</span>
          </button>`;
        }).join('')}
        ${Object.keys(aspChoice).length ? (() => {
          const req = rec(aspChoice.check_req);
          const effList = arr(aspChoice.effects).map(rec).map(mag =>
            esc(effectLabel(str(mag.type), '', str(mag.target), str(mag.magnitude)))
          ).join('、');
          const aspKey = choices.length + 1;
          return `<button class="choice asp-choice" data-act="free-choice" data-event="${eventId}" data-choice="ASP" ${state.busy ? 'disabled' : ''}>
            <span class="label">${aspKey <= 5 ? `<kbd class="choice-kbd" aria-hidden="true">${aspKey}</kbd>` : ''}<span class="chip fact">志向 · ${esc(str(aspChoice.aspirationLabel))}</span> ${esc(str(aspChoice.label))}</span>
            <span class="hint">${esc(checkAttrLabel(str(req.attr)))}检定（难度 ${num(req.dc)}，契合 +${num(aspChoice.checkBonus)}） · ${esc(str(aspChoice.cost_hint))} · ${effList}</span>
          </button>`;
        })() : ''}
      </div>
      <div style="margin-top:8px">
        <button class="btn small ghost" data-act="free-discard" data-event="${eventId}" ${state.busy ? 'disabled' : ''}>先不理会（放弃此次机缘）</button>
      </div>`}
    </div>`);
  }

  // 2) 待领战利品
  const pendingRewards = arr(host.pendingRewards).map(rec);
  if (pendingRewards.length) {
    blockingCards.push(`<div class="dock-card"><h4>待领战利品</h4>
      ${pendingRewards.map(r => `<div class="item-row">
        <span>${esc(str(r.itemName))} ×${num(r.quantity)} <span class="muted small">${esc(str(r.reason))}</span></span>
        <span class="bag-acts">
          <button class="btn small good" data-act="claim" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>拿走</button>
          <button class="btn small ghost" data-act="discard" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>放弃</button>
        </span>
      </div>`).join('')}
    </div>`);
  }

  // 3) 固定奇遇
  const enc = rec(snap.encounter);
  if (Object.keys(enc).length) {
    const choices = arr(enc.choices).map(rec);
    blockingCards.push(`<div class="dock-card encounter-card is-spotlight" role="region" aria-label="途遇抉择：${esc(str(enc.title, '途遇抉择'))}">
      <h4>${esc(str(enc.title, '途遇抉择'))}</h4>
      <p>${esc(str(enc.desc))}</p>
      <div class="choice-grid ${choices.length === 1 ? 'choice-odd' : choices.length === 3 ? 'choice-3' : ''}">${choices.map((c, idx) => `<button class="choice" data-act="encounter-choice" data-index="${num(c.index)}" ${state.busy ? 'disabled' : ''}>
        <span class="label">${idx < 5 ? `<kbd class="choice-kbd" aria-hidden="true">${idx + 1}</kbd>` : ''}${esc(str(c.text))}</span>
        <span class="hint">${esc(str(c.hint))}</span>
      </button>`).join('')}</div>
    </div>`);
  }

  // 4) 逐回合战斗（可视化双栏血条/灵力条、对手动向、全部回合折叠战报与不可用招式原因提示）
  const b = rec(snap.battle);
  if (Object.keys(b).length) {
    const me = rec(b.me);
    const foe = rec(b.foe);
    const intent = rec(foe.intent);
    const intentText = str(intent.text) || str(intent.label) || (typeof foe.intent === 'string' ? foe.intent : '');
    const intentHint = str(intent.hint);
    const mpLabel = mpLabelOf(rec(snap.player));
    const opts = arr(b.options).map(rec);
    const meStatuses = arr(me.statuses).map(x => str(x)).filter(Boolean);
    const foeStatuses = arr(foe.statuses).map(x => str(x)).filter(Boolean);
    const allRoundHist = arr(b.roundHistory).map(rec);
    const lastRound = allRoundHist.length ? allRoundHist[allRoundHist.length - 1] : null;
    const foeHpPct = Math.max(0, Math.min(100, num(foe.hpPct, 100)));

    blockingCards.push(`<div class="dock-card battle-card is-spotlight" role="region" aria-label="交手中 · 第 ${num(b.turn)} 回合">
      <div class="kv" style="margin-bottom:5px">
        <h4 style="margin:0">交手中 · 第 ${num(b.turn)} 回合</h4>
        ${intentText ? `<span class="chip bad" title="${esc(intentHint)}">对手动向：${esc(intentText)}</span>` : ''}
      </div>
      <div class="battle-hud">
        <div class="battle-side battle-me">
          <div class="kv small"><strong>我方</strong><span>气血 <strong class="v-good">${num(me.hp)}/${num(me.hpMax)}</strong></span></div>
          <div class="bar hp"><i style="width:${pct(num(me.hp), num(me.hpMax))}%"></i></div>
          <div class="kv small" style="margin-top:3px"><span class="muted">${mpLabel}</span><span class="v-mp">${num(me.mp)}/${num(me.mpMax)}</span></div>
          <div class="bar mp"><i style="width:${pct(num(me.mp), num(me.mpMax))}%"></i></div>
          ${num(me.shield) > 0 || meStatuses.length ? `<div class="chips" style="margin-top:4px">${num(me.shield) > 0 ? `<span class="chip good">护盾 ${num(me.shield)}</span>` : ''}${meStatuses.map(s => `<span class="chip fact">${esc(s)}</span>`).join('')}</div>` : ''}
        </div>
        <div class="battle-side battle-foe">
          <div class="kv small"><strong>${esc(str(foe.name, '对手'))}</strong><span class="warn">${esc(str(foe.condition))} · 余血约 ${foeHpPct}%</span></div>
          <div class="bar foe-hp"><i style="width:${foeHpPct}%"></i></div>
          ${str(foe.elementText) || num(foe.shield) > 0 || foeStatuses.length ? `<div class="chips" style="margin-top:4px">${str(foe.elementText) ? `<span class="chip">${esc(str(foe.elementText))}</span>` : ''}${num(foe.shield) > 0 ? `<span class="chip world">护盾 ${num(foe.shield)}</span>` : ''}${foeStatuses.map(s => `<span class="chip bad">${esc(s)}</span>`).join('')}</div>` : ''}
        </div>
      </div>
      ${lastRound ? `<div class="battle-last-round small muted">第 ${num(lastRound.turn)} 回合：${arr(lastRound.lines).map(l => esc(str(rec(l).text))).filter(Boolean).join(' ')}</div>` : ''}
      ${allRoundHist.length > 1 ? `<details class="fold-block battle-hist-fold" data-fold="battle-hist" ${state.battleHistoryOpen ? 'open' : ''}>
        <summary>本场全部回合战报（${allRoundHist.length} 回合）</summary>
        <div class="battle-hist-list small muted">${allRoundHist.map(h =>
          `<div class="battle-hist-row"><strong>第 ${num(h.turn)} 回合：</strong>${arr(h.lines).map(l => esc(str(rec(l).text))).filter(Boolean).join(' ')}</div>`
        ).join('')}</div>
      </details>` : ''}
      <div class="choice-grid">${opts.map((o, idx) => {
        const hintText = `${esc(str(o.source))}${o.reason ? ' · ' + esc(str(o.reason)) : ''}${o.hit !== undefined ? ' · 命中 ' + num(o.hit) + '%' : ''}${o.flee !== undefined ? ' · 抽身 ' + num(o.flee) + '%' : ''}`;
        if (o.ok === false && !state.busy) {
          const why = str(o.reason) || `当前暂不可施展「${str(o.name, '此招')}」。`;
          return `<button class="choice is-unavail" data-act="unavail-hint" data-reason="${esc(why)}" aria-disabled="true" title="${esc(why)}">
            <span class="label">${idx < 5 ? `<kbd class="choice-kbd" aria-hidden="true">${idx + 1}</kbd>` : ''}${esc(str(o.name, '出招'))}</span>
            <span class="hint">${hintText}</span>
          </button>`;
        }
        return `<button class="choice" data-act="battle-opt" data-name="${esc(str(rec(o.action).name, 'attack'))}" data-id="${esc(str(rec(o.action).id))}" ${state.busy ? 'disabled' : ''}>
          <span class="label">${idx < 5 ? `<kbd class="choice-kbd" aria-hidden="true">${idx + 1}</kbd>` : ''}${esc(str(o.name, '出招'))}</span>
          <span class="hint">${hintText}</span>
        </button>`;
      }).join('')}</div>
      ${str(b.tip) ? `<div class="muted small" style="margin-top:4px">${esc(str(b.tip))}</div>` : ''}
    </div>`);
  }

  // 5) 赶路中进度条（可随时推进或停步）
  const journey = rec(snap.journey);
  const journeyStrip = str(journey.to) ? `<div class="dock-notice-strip">
    <span>正在赶往 <strong>${esc(str(journey.toName, locNameOf(str(journey.to))))}</strong>（${num(journey.done)} / ${num(journey.total)} 段）</span>
    <span class="bag-acts">
      <button class="btn tiny primary" data-act="travel-step" ${state.busy ? 'disabled' : ''}>继续前进</button>
      <button class="btn tiny ghost" data-act="travel-stop" ${state.busy ? 'disabled' : ''}>中途停步</button>
    </span>
  </div>` : '';

  // 6) 托管运行实时状态微条 / 轻量可关闭的托管暂停条（绝不遮挡底部搭话栏！）
  const hostRunning = str(host.status, 'idle') === 'running';
  const hostCfg = rec(host.config);
  const hostStrategy = str(hostCfg.strategy, 'travel');
  const hostRoute = arr(hostCfg.path).map(x => str(x)).filter(Boolean);
  const hostNextStop = hostRunning && hostStrategy === 'travel' && hostRoute.length
    ? locNameOf(hostRoute[num(host.routeIndex) % hostRoute.length] ?? '')
    : '';
  const hostRunStrip = hostRunning && !blockingCards.length
    ? `<div class="dock-notice-strip dock-host-strip">
        <span><i class="run-dot" aria-hidden="true"></i> <strong>托管中</strong> · ${esc(strategyLabel(hostStrategy))}${hostNextStop ? `（下一站：${esc(hostNextStop)}）` : ''}${num(host.ticks) > 0 ? ` · 已推进 ${num(host.ticks)} 步` : ''}${str(host.waitingText) ? ` · ${esc(str(host.waitingText))}` : ''}</span>
        <button class="btn tiny ghost" data-act="host-pause" ${state.busy ? 'disabled' : ''}>暂停</button>
      </div>`
    : '';
  const pauseReason = str(host.pauseReason);
  const pauseStrip = bool(host.paused) && !blockingCards.length && !state.pauseBannerDismissed && pauseReason !== 'manual'
    ? `<div class="dock-notice-strip">
        <span>托管已暂停：<strong>${esc(pauseReasonLabel(pauseReason))}</strong>（处理后可点「开始托管」或「单步」）</span>
        <button class="btn tiny ghost" data-act="dismiss-pause" aria-label="收起提示">知道了 ×</button>
      </div>`
    : '';

  // 7) 自由搭话栏（仅在真正阻塞的决策/战斗卡期间隐藏）
  const awakeNpcs = arr(snap.npcs).map(rec).filter(n => !n.restLabel);
  const validTarget = awakeNpcs.some(n => str(n.id) === state.talkTargetId) ? state.talkTargetId : '';
  const chatRow = !blockingCards.length ? `<form class="talk-bar" data-form="talk">
    <select id="talk-target" aria-label="交谈对象">
      <option value="" ${validTarget === '' ? 'selected' : ''}>对附近人说</option>
      ${awakeNpcs.map(n => `<option value="${esc(str(n.id))}" ${validTarget === str(n.id) ? 'selected' : ''}>对 ${esc(str(n.name))} 说</option>`).join('')}
    </select>
    <input id="talk-input" type="text" maxlength="120" value="${esc(state.talkDraft)}" placeholder="${validTarget ? '向对方搭话，留空直接寒暄…' : '说句话，或选人交谈…'}" />
    <button type="submit" class="btn small primary" ${state.busy ? 'disabled' : ''}>${validTarget ? '交谈' : '开口'}</button>
  </form>` : '';

  const exitsObj = rec(here.exits);
  const exits = Object.entries(exitsObj).filter(([, v]) => typeof v === 'string') as Array<[string, string]>;
  const quick = arr(snap.quick).map(rec);
  const hasCultBtn = quick.some(q => str(q.key) === 'cultivate');
  const quickHtml = quick.slice(0, 10).map((q, i) =>
    `<button class="btn quick-btn ${str(q.tone) === 'urge' ? 'good' : ''}" data-act="quick" data-index="${i}" title="${esc(str(q.hint))}" ${state.busy ? 'disabled' : ''}>${esc(str(q.label))}</button>`
  ).join('') + (!hasCultBtn && !blockingCards.length && !str(journey.to)
    ? '<button class="btn quick-btn ghost is-unavail" data-act="unavail-hint" data-reason="此地喧嚣不宜静修，请前往悦来酒肆、客栈或宗门静室修炼。" aria-disabled="true" title="此地喧嚣不宜静修，请前往悦来酒肆、客栈或宗门静室修炼">修炼（需静处）</button>'
    : '');
  const exitHtml = exits.map(([dir, dest]) =>
    `<button class="btn small" data-act="exit" data-dir="${dir}" ${state.busy ? 'disabled' : ''}>${dirLabel(dir)}行 · ${esc(dest)}</button>`
  ).join('');
  const compassBtn = (dir: 'n' | 's' | 'w' | 'e', lbl: string) => {
    const dest = str(exitsObj[dir]);
    return dest
      ? `<button class="cp-btn active" data-act="exit" data-dir="${dir}" title="${lbl}行 · ${esc(dest)}" ${state.busy ? 'disabled' : ''}>${lbl}</button>`
      : `<span class="cp-btn off" aria-hidden="true">${lbl}</span>`;
  };
  const compassHtml = `<div class="mini-compass" aria-label="四向罗盘">
    <span class="cp-pad" aria-hidden="true"></span>
    ${compassBtn('n', '北')}
    <span class="cp-pad" aria-hidden="true"></span>
    ${compassBtn('w', '西')}
    <button class="cp-center" data-act="open-map" title="打开已探地界拓扑简图（M）">图</button>
    ${compassBtn('e', '东')}
    <span class="cp-pad" aria-hidden="true"></span>
    ${compassBtn('s', '南')}
    <span class="cp-pad" aria-hidden="true"></span>
  </div>`;

  const hasDecisionFocus = Object.keys(pendingFree).length > 0 || Object.keys(enc).length > 0 || Object.keys(b).length > 0;
  const bottomGridHtml = `<div class="dock-bottom-grid ${hasDecisionFocus ? 'is-decision-muted' : ''}">
        <div class="dock-bottom-rows">
          <div class="quick-row">${quickHtml || '<span class="muted small">暂无可用动作</span>'}</div>
          ${chatRow}
          <div class="exit-row"><span class="muted small">邻近：</span>${exitHtml || '<span class="muted small">此地无出口</span>'}<button class="btn tiny ghost" data-act="open-map" title="查看已探地界拓扑图与快捷赶路（M）">地界简图</button></div>
        </div>
        ${compassHtml}
      </div>`;

  return `${hasDecisionFocus ? '<div class="dock-decision-scrim" aria-hidden="true"></div>' : ''}<section class="dock ${hasDecisionFocus ? 'has-decision' : ''}">
    <div class="dock-inner">
      ${blockingCards.join('')}
      ${journeyStrip}
      ${hostRunStrip}
      ${pauseStrip}
      ${hasDecisionFocus
        ? `<details class="dock-secondary-fold" data-fold="dock-secondary" ${state.dockSecondaryOpen ? 'open' : ''}>
            <summary>常规行动与移动<span class="muted small">（待决期间暂不可自由搭话，请优先拍板或点「先不理会」）</span></summary>
            ${bottomGridHtml}
          </details>`
        : bottomGridHtml}
    </div>
  </section>`;
}
