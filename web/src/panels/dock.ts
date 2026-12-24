import { state, rec, arr, str, num, bool, esc } from '../state.ts';
import {
  checkAttrLabel, dirLabel, effectLabel, eventTypeLabel,
  mpLabelOf, pauseReasonLabel, riskLabel, sourceModeLabel, toneLabel
} from '../i18n.ts';

export function renderDockHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const cards: string[] = [];

  // 1) 待决 V2 / V1 世界事件卡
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

    cards.push(`<div class="dock-card encounter-card">
      <div class="chips" style="margin-bottom:4px">
        <span class="chip world">${bool(pendingFree.schema_version === 2) ? '世界奇遇' : '途遇机缘'}</span>
        ${typeLabel ? `<span class="chip">${esc(typeLabel)}</span>` : ''}
        ${tLabel ? `<span class="chip">${esc(tLabel)}</span>` : ''}
        <span class="chip host">${esc(label)}</span>
      </div>
      <h4>${esc(str(pendingFree.title))}</h4>
      ${str(host.confirmReason) ? `<div class="small warn">须本人拍板 · ${esc(str(host.confirmReason))}</div>` : ''}
      ${source.summary ? `<div class="muted small">缘由 · ${esc(str(source.summary))}</div>` : ''}
      ${people.length ? `<div class="muted small">涉事人物 · ${esc(people.join('、'))}</div>` : ''}
      <p>${esc(str(pendingFree.narrative))}</p>
      <div class="choice-grid">
        ${choices.map(c => {
          const req = rec(c.check_req);
          const chk = c.check_req === null || c.check_req === undefined
            ? '无需检定'
            : `${esc(checkAttrLabel(str(req.attr)))}检定（难度 ${num(req.dc)}）`;
          const effList = (Array.isArray(c.effects) ? c.effects : [c.outcome]).map(rec).map(mag =>
            esc(effectLabel(str(mag.type), str(c.intent_tag), str(mag.target), str(mag.magnitude)))
          ).join('、');
          return `<button class="choice" data-act="free-choice" data-event="${eventId}" data-choice="${esc(str(c.id))}" ${state.busy ? 'disabled' : ''}>
            <span class="label">${esc(str(c.id))} · ${esc(str(c.label))}</span>
            <span class="hint">风险${esc(riskLabel(str(c.risk_level)))} · ${esc(str(c.cost_hint))} · ${chk} · ${effList}</span>
          </button>`;
        }).join('')}
        ${Object.keys(aspChoice).length ? (() => {
          const req = rec(aspChoice.check_req);
          const effList = arr(aspChoice.effects).map(rec).map(mag =>
            esc(effectLabel(str(mag.type), '', str(mag.target), str(mag.magnitude)))
          ).join('、');
          return `<button class="choice asp-choice" data-act="free-choice" data-event="${eventId}" data-choice="ASP" ${state.busy ? 'disabled' : ''}>
            <span class="label"><span class="chip fact">志向 · ${esc(str(aspChoice.aspirationLabel))}</span> ${esc(str(aspChoice.label))}</span>
            <span class="hint">${esc(checkAttrLabel(str(req.attr)))}检定（难度 ${num(req.dc)}，契合 +${num(aspChoice.checkBonus)}） · ${esc(str(aspChoice.cost_hint))} · ${effList}</span>
          </button>`;
        })() : ''}
      </div>
      <div style="margin-top:8px">
        <button class="btn small ghost" data-act="free-discard" data-event="${eventId}" ${state.busy ? 'disabled' : ''}>先不理会（放弃此次机缘）</button>
      </div>
    </div>`);
  }

  // 2) 待领战利品
  const pendingRewards = arr(host.pendingRewards).map(rec);
  if (pendingRewards.length) {
    cards.push(`<div class="dock-card"><h4>待领战利品</h4>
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
    cards.push(`<div class="dock-card encounter-card">
      <h4>${esc(str(enc.title, '途遇抉择'))}</h4>
      <p>${esc(str(enc.desc))}</p>
      <div class="choice-grid">${choices.map(c => `<button class="choice" data-act="encounter-choice" data-index="${num(c.index)}" ${state.busy ? 'disabled' : ''}>
        <span class="label">${esc(str(c.text))}</span>
        <span class="hint">${esc(str(c.hint))}</span>
      </button>`).join('')}</div>
    </div>`);
  }

  // 4) 逐回合战斗
  const b = rec(snap.battle);
  if (Object.keys(b).length) {
    const me = rec(b.me);
    const foe = rec(b.foe);
    const mpLabel = mpLabelOf(rec(snap.player));
    const opts = arr(b.options).map(rec);
    cards.push(`<div class="dock-card battle-card">
      <h4>交手中 · 第 ${num(b.turn)} 回合</h4>
      <div class="kv"><span class="k">我方气血 ${num(me.hp)}/${num(me.hpMax)} · ${mpLabel} ${num(me.mp)}/${num(me.mpMax)}</span><span>护盾 ${num(me.shield)}</span></div>
      <div class="kv"><span class="k">对手 ${esc(str(foe.name))}（${esc(str(foe.condition))}）</span><span>余血约 ${num(foe.hpPct)}%</span></div>
      <div class="choice-grid">${opts.map(o => `<button class="choice" data-act="battle-opt" data-name="${esc(str(rec(o.action).name, 'attack'))}" data-id="${esc(str(rec(o.action).id))}" ${o.ok === false || state.busy ? 'disabled' : ''}>
        <span class="label">${esc(str(o.name, '出招'))}</span>
        <span class="hint">${esc(str(o.source))}${o.reason ? ' · ' + esc(str(o.reason)) : ''}${o.hit !== undefined ? ' · 命中 ' + num(o.hit) + '%' : ''}${o.flee !== undefined ? ' · 抽身 ' + num(o.flee) + '%' : ''}</span>
      </button>`).join('')}</div>
      ${str(b.tip) ? `<div class="muted small" style="margin-top:6px">${esc(str(b.tip))}</div>` : ''}
    </div>`);
  }

  // 5) 暂停提示（全中文原因）
  if (bool(host.paused) && !cards.length) {
    cards.push(`<div class="dock-card">
      <h4>托管已暂停</h4>
      <p>原因：${esc(pauseReasonLabel(str(host.pauseReason)))}。处理完毕后可点击「开始托管」或「单步」。</p>
    </div>`);
  }

  // 6) 自由搭话栏（无阻塞卡时显示）
  const awakeNpcs = arr(snap.npcs).map(rec).filter(n => !n.restLabel);
  const validTarget = awakeNpcs.some(n => str(n.id) === state.talkTargetId) ? state.talkTargetId : '';
  const chatRow = !cards.length ? `<form class="talk-bar" data-form="talk">
    <select id="talk-target" aria-label="交谈对象">
      <option value="" ${validTarget === '' ? 'selected' : ''}>对附近人说</option>
      ${awakeNpcs.map(n => `<option value="${esc(str(n.id))}" ${validTarget === str(n.id) ? 'selected' : ''}>对 ${esc(str(n.name))} 说</option>`).join('')}
    </select>
    <input id="talk-input" type="text" maxlength="120" value="${esc(state.talkDraft)}" placeholder="${validTarget ? '向对方开口搭话，或留空直接寒暄…' : '向身旁说一句话，或选定在场人物交谈…'}" />
    <button type="submit" class="btn small primary" ${state.busy ? 'disabled' : ''}>${validTarget ? '交谈' : '开口'}</button>
  </form>` : '';

  const exits = Object.entries(rec(rec(snap.here).exits)).filter(([, v]) => typeof v === 'string') as Array<[string, string]>;
  const quick = arr(snap.quick).map(rec);
  const quickHtml = quick.slice(0, 10).map((q, i) =>
    `<button class="btn small" data-act="quick" data-index="${i}" title="${esc(str(q.hint))}" ${state.busy ? 'disabled' : ''}>${esc(str(q.label))}</button>`
  ).join('');
  const exitHtml = exits.map(([dir, dest]) =>
    `<button class="btn small" data-act="exit" data-dir="${dir}" ${state.busy ? 'disabled' : ''}>${dirLabel(dir)}行 · ${esc(dest)}</button>`
  ).join('');

  return `<section class="dock">
    ${cards.join('')}
    ${chatRow}
    <div class="quick-row"><span class="muted small">行事：</span>${quickHtml || '<span class="muted small">暂无可用动作</span>'}</div>
    <div class="exit-row"><span class="muted small">去处：</span>${exitHtml || '<span class="muted small">此地无出口</span>'}</div>
  </section>`;
}
