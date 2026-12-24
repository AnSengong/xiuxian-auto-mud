import { state, rec, arr, str, num, esc, pct } from '../state.ts';
import { mpLabelOf } from '../i18n.ts';

function renderBar(label: string, cur: number, max: number, cls = ''): string {
  return `<div class="kv"><span class="k">${label}</span><span>${cur} / ${max}</span></div>
    <div class="bar ${cls}"><i style="width:${pct(cur, max)}%"></i></div>`;
}

export function renderLeftHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const player = rec(snap.player);
  const fate = rec(host.fate);
  const weights = rec(host.weights);
  const derived = rec(host.derived);
  const stamina = rec(snap.stamina);
  const demo = rec(player.demographics);
  const age = rec(player.age ?? host.age);
  const statuses = arr(host.statuses).map(rec);
  const traitsView = rec(host.traitsView);
  const traitsList = arr(traitsView.traits).map(rec);
  const acquiredCount = num(traitsView.acquiredCount, 0);
  const maxAcquired = num(traitsView.maxAcquired, 4);
  const items = arr(player.items).map(rec);
  const usablesSet = new Set(arr(snap.usables).map(u => str(rec(u).name)).filter(Boolean));
  const pendingRewards = arr(host.pendingRewards).map(rec);
  const offers = arr(rec(host.offers).questOffers).map(rec);
  const quests = arr(player.quests).map(rec);

  const mpLabel = mpLabelOf(player);
  const bagCap = num(player.bagCap, 0);

  const itemsHtml = items.length
    ? items.map(it => {
        const name = str(it.name);
        const qty = num(it.n, 1);
        const chron = arr(it.chronicle).map(rec).map(c => `${num(c.tick)}刻 ${str(c.reason)}`).join('；');
        const tip = it.instanceId
          ? `唯一实例 · ${str(it.instanceId)}${chron ? ' · ' + chron : ''}`
          : (chron || name);
        const isUsable = usablesSet.has(name);
        const isEquip = str(it.type) === 'equip' || str(it.slot).length > 0;
        const isEquipped = it.equipped === true;
        return `<div class="item-row bag-row" title="${esc(tip)}">
          <span class="bag-name">${esc(name)}${it.instanceId ? ' <span class="chip fact">唯一</span>' : ''}<span class="muted"> ×${qty}</span></span>
          <span class="bag-acts">
            ${isUsable ? `<button class="btn tiny good" data-act="item-use" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>使用</button>` : ''}
            ${isEquip && !isEquipped ? `<button class="btn tiny" data-act="item-equip" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>装备</button>` : ''}
            ${!isEquipped ? `<button class="btn tiny ghost" data-act="item-drop" data-name="${esc(name)}" title="丢弃此物" ${state.busy ? 'disabled' : ''}>弃</button>` : '<span class="chip good">已装</span>'}
          </span>
        </div>`;
      }).join('')
    : '<div class="muted">行囊空空</div>';

  const pendingHtml = pendingRewards.length
    ? pendingRewards.map(r => `<div class="item-row">
        <span>${esc(str(r.itemName))} ×${num(r.quantity)}<br><span class="small muted">${esc(str(r.reason))}</span></span>
        <span class="bag-acts">
          <button class="btn tiny good" data-act="claim" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>领取</button>
          <button class="btn tiny ghost" data-act="discard" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>放弃</button>
        </span>
      </div>`).join('')
    : '';

  const tasksHtml = (offers.length || quests.length)
    ? offers.map(o => `<div class="item-row">
        <span class="small">待接委托：${esc(str(o.premise).slice(0, 28))}</span>
        <span class="bag-acts">
          <button class="btn tiny good" data-act="quest-accept" data-id="${esc(str(o.id))}" ${state.busy ? 'disabled' : ''}>接下</button>
          <button class="btn tiny ghost" data-act="quest-decline" data-id="${esc(str(o.id))}" ${state.busy ? 'disabled' : ''}>婉拒</button>
        </span>
      </div>`).join('')
      + (quests.length ? `<div class="muted small">历练进行中：${quests.length} 项</div>` : '')
    : '<div class="muted">暂无待办委托</div>';

  const statusHtml = statuses.length
    ? statuses.map(s => `<span class="chip bad" title="${esc(str(s.source))}">${esc(str(s.name, str(s.id)))}${s.expireTick !== undefined ? ` · 至${num(s.expireTick)}刻` : ''}</span>`).join('')
    : '<span class="muted">气机平和</span>';

  const traitsHtml = traitsList.length
    ? traitsList.map(t => {
        const isInnate = str(t.kind) === 'innate';
        const isRule = str(t.source) !== 'ai';
        const tid = str(t.traitId);
        const foreshadow = str(t.foreshadow);
        const modsText = str(t.modsSummary);
        return `<div class="item-row" style="align-items:flex-start;flex-direction:column;gap:2px" title="${esc(modsText)}">
          <div style="display:flex;justify-content:space-between;width:100%;align-items:center;gap:4px">
            <span><span class="chip ${isInnate ? 'fact' : 'good'}">${esc(str(t.kindLabel))}</span> <strong>${esc(str(t.name))}</strong></span>
            <span class="bag-acts">
              ${isRule ? `<button class="btn tiny ghost" data-act="trait-forge" data-id="${esc(tid)}" title="以大模型深化此条批注与伏笔（不改数值）" ${state.busy ? 'disabled' : ''}>演命</button>` : ''}
              ${!isInnate ? `<button class="btn tiny ghost" data-act="trait-dismiss" data-id="${esc(tid)}" title="遗忘此后天词条以腾出槽位" ${state.busy ? 'disabled' : ''}>忘</button>` : ''}
            </span>
          </div>
          <div class="small muted">${esc(str(t.summary))}</div>
          ${foreshadow ? `<div class="small muted">伏笔：${esc(foreshadow)}</div>` : ''}
          ${modsText ? `<div class="small muted">${esc(modsText)}</div>` : ''}
        </div>`;
      }).join('')
    : '<div class="muted small">命格初成中…</div>';

  const fateLine = Object.keys(fate).length
    ? `<div class="grid2">
        <div class="stat-box"><b>悟性</b>${num(fate.insight, 0)}</div>
        <div class="stat-box"><b>道心</b>${num(fate.resolve, 0)}</div>
        <div class="stat-box"><b>神识</b>${num(fate.sense, 0)}</div>
        <div class="stat-box"><b>气运</b>${num(fate.luck, 0)}</div>
      </div>`
    : '<div class="muted small">尚未生成命格四维</div>';

  const weightRows = [['谨慎', 'caution'], ['贪婪', 'greed'], ['好战', 'aggression'], ['护短', 'loyalty'], ['守序', 'orderliness']]
    .map(([label, key]) => {
      const v = num(weights[key], 50);
      return `<div class="kv small"><span class="k">${label}</span><span>${v}</span></div><div class="bar w"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div>`;
    }).join('');

  const ageYears = num(age.ageYears, num(demo.age, 0));
  const lifespanMax = num(age.lifespanMax, 0);
  const remainingYears = num(age.remainingYears, Math.max(0, lifespanMax - ageYears));
  const lifeStageLabel = str(age.lifeStageLabel);
  const ageLabel = str(age.ageLabel, ageYears > 0 ? `${ageYears}岁` : '');
  const genderText = str(demo.gender);
  const lifeBarCls = age.nearLimit === true || remainingYears <= 10
    ? 'life danger'
    : remainingYears <= 20 ? 'life warn' : 'life';
  const lifeHint = age.limitReached === true
    ? '大限已至 · 急需破境或延寿'
    : age.nearLimit === true
      ? `余 ${remainingYears} 年 · 大限将至`
      : `余 ${remainingYears} 年`;

  return `<aside class="panel sidebar">
    <div class="role-head">
      <div>
        <div class="role-name">${esc(str(player.name, '无名'))}</div>
        <div class="muted small">${esc(str(player.rootName))} · ${esc(str(player.bodyName))} · ${esc(str(player.originName))}</div>
        ${ageLabel ? `<div class="muted small">${genderText ? esc(genderText) + ' · ' : ''}骨龄 ${esc(ageLabel)}${lifeStageLabel ? `（${esc(lifeStageLabel)}）` : ''}</div>` : ''}
      </div>
      <span class="chip fact">${esc(str(player.realmName, '凡人'))}</span>
    </div>

    ${renderBar('气血', num(player.hp), num(player.hpMax))}
    ${renderBar(mpLabel, num(player.mp), num(player.mpMax), 'mp')}
    ${renderBar('修为', num(player.cult), num(player.cultNeed), 'exp')}
    <div class="kv"><span class="k">精力</span><span>${num(stamina.cur)} / ${num(stamina.max)}</span></div>
    <div class="bar w"><i style="width:${pct(num(stamina.cur), num(stamina.max))}%"></i></div>
    ${lifespanMax > 0 ? `<div class="kv" title="闭关、破境、岁月流逝会增长骨龄；破境或服延寿丹可增寿"><span class="k">寿元</span><span class="${age.nearLimit === true ? 'warn' : ''}">${ageYears} / ${lifespanMax} 岁 <span class="small muted">（${esc(lifeHint)}）</span></span></div>
    <div class="bar ${lifeBarCls}"><i style="width:${pct(ageYears, lifespanMax)}%"></i></div>` : ''}
    <div class="kv"><span class="k">灵石</span><strong class="stones-val">${num(player.stones)}</strong></div>

    <div class="grid4">
      <div class="stat-box"><b>攻伐</b>${num(derived.atk, num(player.atkTotal))}</div>
      <div class="stat-box"><b>防御</b>${num(derived.defense, num(player.defTotal))}</div>
      <div class="stat-box"><b>法力</b>${num(derived.magic)}</div>
      <div class="stat-box"><b>法抗</b>${num(derived.res)}</div>
    </div>

    <div class="section-title">行囊${bagCap > 0 ? `<span class="muted small" style="float:right;font-weight:400">${items.length} / ${bagCap}</span>` : ''}</div>
    ${itemsHtml}

    ${pendingHtml ? `<div class="section-title">待领战利品</div>${pendingHtml}` : ''}

    <div class="section-title">委托与历练</div>
    ${tasksHtml}

    <div class="section-title">周身气机</div>
    <div class="chips">${statusHtml}</div>

    <div class="section-title">命格与历练词条<span class="muted small" style="float:right;font-weight:400">后天 ${acquiredCount} / ${maxAcquired}</span></div>
    ${traitsHtml}

    <details class="fold-block" data-fold="left-details" ${state.leftDetailsOpen ? 'open' : ''}>
      <summary>命格四维与性情偏向</summary>
      <div style="margin-top:6px">
        ${fateLine}
        <div style="margin-top:8px">${weightRows}</div>
      </div>
    </details>
  </aside>`;
}
