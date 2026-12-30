import { state, rec, arr, str, num, bool, esc, pct, type BagFilter } from '../state.ts';
import { mpLabelOf } from '../i18n.ts';

function deltaHtml(key: 'hp' | 'mp' | 'cult' | 'stones' | 'atk'): string {
  const now = Date.now();
  const hit = state.statDeltas.find(d => d.key === key && d.until > now);
  if (!hit || hit.delta === 0) return '';
  const cls = hit.delta > 0 ? 'up' : 'down';
  const sign = hit.delta > 0 ? '+' : '';
  return `<span class="stat-delta ${cls}">${sign}${hit.delta}</span>`;
}

function renderVitalCard(
  label: string,
  cur: number,
  max: number,
  barCls: string,
  valCls: string,
  deltaKey?: 'hp' | 'mp' | 'cult'
): string {
  return `<div class="vital-card">
    <div class="vital-head">
      <span class="vital-k">${label}</span>
      <span class="vital-v ${valCls}">${cur}/${max}${deltaKey ? deltaHtml(deltaKey) : ''}</span>
    </div>
    <div class="bar ${barCls}"><i style="width:${pct(cur, max)}%"></i></div>
  </div>`;
}

const GRADE_CLS: Record<string, string> = { mortal: 'g-mortal', low: 'g-low', mid: 'g-mid' };
const ACT_MAP: Record<string, string> = { use: 'item-use', equip: 'item-equip', unequip: 'item-unequip', drop: 'item-drop', learn: 'bag-learn' };

function bagBucketOf(v: Record<string, unknown>): Exclude<BagFilter, 'all'> {
  const cat = str(v.category);
  const acts = arr(v.actions).map(a => str(rec(rec(a).action).type));
  if (v.equipped === true || acts.includes('equip') || acts.includes('unequip') || /兵刃|武器|防具|护甲|饰品|配饰|法宝|灵器/.test(cat)) {
    return 'equip';
  }
  if (cat === '消耗品' || acts.includes('use')) return 'use';
  return 'other';
}

/** 行囊格子 + 选中物品详情。数据全部来自服务端 inventoryView（品阶/说明/操作），前端不做规则判断。 */
function renderBagHtml(view: Array<Record<string, unknown>>, bagCap: number, busy: boolean): string {
  if (!view.length) return '';
  const keyOf = (v: Record<string, unknown>): string => str(v.key, str(v.name));

  const showFilter = view.length >= 6;
  const counts = { all: view.length, use: 0, equip: 0, other: 0 };
  for (const v of view) counts[bagBucketOf(v)]++;
  const activeFilter: BagFilter = showFilter && (state.bagFilter === 'all' || counts[state.bagFilter] > 0)
    ? state.bagFilter
    : 'all';
  const filtered = activeFilter === 'all' ? view : view.filter(v => bagBucketOf(v) === activeFilter);
  const filterHtml = showFilter ? `<div class="bag-filters" role="group" aria-label="行囊分类筛选">
    ${([
      ['all', `全部(${counts.all})`],
      ['use', `丹药(${counts.use})`],
      ['equip', `装备(${counts.equip})`],
      ['other', `杂物(${counts.other})`]
    ] as Array<[BagFilter, string]>).filter(([k]) => k === 'all' || counts[k] > 0).map(([k, lbl]) =>
      `<button type="button" class="bag-filter-btn ${activeFilter === k ? 'active' : ''}" data-act="bag-filter" data-filter="${k}" aria-pressed="${activeFilter === k}">${lbl}</button>`
    ).join('')}
  </div>` : '';

  let sel = filtered.find(v => keyOf(v) === state.bagSel);
  if (!sel) sel = filtered[0] ?? view[0];
  const selKey = keyOf(sel);
  const total = activeFilter === 'all'
    ? (bagCap > 0 && bagCap <= 40 ? Math.max(bagCap, filtered.length) : Math.ceil(filtered.length / 4) * 4)
    : Math.max(4, Math.ceil(filtered.length / 4) * 4);
  const cells: string[] = filtered.map(v => {
    const name = str(v.name);
    const grade = GRADE_CLS[str(v.grade)] ?? 'g-mortal';
    const qty = num(v.n, 1);
    return `<button class="bag-cell ${grade}${keyOf(v) === selKey ? ' sel' : ''}${v.equipped === true ? ' worn' : ''}" data-act="bag-select" data-key="${esc(keyOf(v))}" title="${esc(name)}" aria-label="${esc(name)} ×${qty}" aria-pressed="${keyOf(v) === selKey}">
      <span class="bag-label">${esc(name)}</span>
      ${qty > 1 ? `<span class="bag-qty">${qty}</span>` : ''}
      ${v.equipped === true ? '<span class="bag-worn">佩</span>' : ''}
      ${v.quest ? '<span class="bag-quest">任</span>' : ''}
    </button>`;
  });
  for (let i = filtered.length; i < total; i++) cells.push('<span class="bag-cell empty" aria-hidden="true"></span>');

  const warn = str(sel.useWarning);
  const descText = str(sel.desc);
  const warnShow = warn && !descText.includes(warn) ? warn : '';
  const hasUseWarning = warn.length > 0;
  const isBreakthroughPill = /冲关|破境/.test(warn) || /冲关|破境/.test(descText);
  const custody = str(sel.custodyText);
  const isDropConfirming = state.bagDropConfirm === selKey;

  const acts = arr(sel.actions).map(rec).map(a => {
    const act = rec(a.action);
    const type = str(act.type);
    const dact = ACT_MAP[type];
    if (!dact) return '';
    if (a.disabled === true && !busy) {
      const why = custody || `当前暂不可执行「${str(a.label)}」。`;
      return `<button class="btn tiny ghost is-unavail" data-act="unavail-hint" data-reason="${esc(why)}" aria-disabled="true" title="${esc(why)}">${esc(str(a.label))}</button>`;
    }
    if (type === 'drop') {
      if (isDropConfirming) {
        return `<button class="btn tiny danger" data-act="item-drop-confirm" data-name="${esc(str(act.name))}" ${busy ? 'disabled' : ''}>确认丢弃？</button><button class="btn tiny ghost" data-act="item-drop-cancel">取消</button>`;
      }
      return `<button class="btn tiny ghost" data-act="item-drop" data-key="${esc(selKey)}" data-name="${esc(str(act.name))}" ${busy ? 'disabled' : ''}>${esc(str(a.label))}</button>`;
    }
    const cls = type === 'unequip'
      ? 'btn tiny'
      : (type === 'use' && hasUseWarning)
        ? 'btn tiny ghost'
        : 'btn tiny good';
    return `<button class="${cls}" data-act="${dact}" data-name="${esc(str(act.name))}" ${busy ? 'disabled' : ''}>${esc(str(a.label))}</button>`;
  }).join('') + (hasUseWarning && isBreakthroughPill
    ? `<button class="btn tiny primary" data-act="breakthrough" ${busy ? 'disabled' : ''}>去冲关准备</button>`
    : '');
  const gradeName = str(sel.gradeName);
  const chron = arr(sel.chronicle).map(rec).map(c => `${num(c.tick)}刻 ${str(c.reason)}`).join('；');
  return `${filterHtml}<div class="bag-grid" role="group" aria-label="行囊格子">${cells.join('')}</div>
    <div class="bag-detail">
      <div class="bag-detail-head">
        <span class="bag-detail-name">${esc(str(sel.equipmentLabel, str(sel.name)))}</span>
        <span class="bag-detail-qty">×${num(sel.n, 1)}</span>
      </div>
      <div class="chips">
        ${gradeName && gradeName !== '未知' ? `<span class="chip ${GRADE_CLS[str(sel.grade)] ?? ''}">${esc(gradeName)}</span>` : ''}
        ${str(sel.category) ? `<span class="chip">${esc(str(sel.category))}</span>` : ''}
        ${sel.equipped === true ? '<span class="chip good">已佩</span>' : ''}
        ${sel.instanceId ? '<span class="chip fact">唯一</span>' : ''}
      </div>
      <div class="bag-detail-desc">${esc(str(sel.desc))}</div>
      ${warnShow ? `<div class="small warn">${esc(warnShow)}</div>` : ''}
      ${custody ? `<div class="small muted">${esc(custody)}</div>` : ''}
      ${chron ? `<div class="small muted">${esc(chron)}</div>` : ''}
      ${acts ? `<div class="bag-detail-acts">${acts}</div>` : ''}
    </div>`;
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
  const equipableMap = new Map<string, { slotName: string; equipped: boolean }>();
  for (const eq of arr(player.equipables).map(rec)) {
    const nm = str(eq.name);
    if (nm) equipableMap.set(nm, { slotName: str(eq.slotName, '装备'), equipped: eq.equipped === true });
  }
  const slots = arr(player.slots).map(rec).filter(s => str(s.item).length > 0);
  const artsList = arr(player.arts).map(x => str(x)).filter(Boolean);
  const cultCur = num(player.cult);
  const cultNeed = num(player.cultNeed);
  const cultFull = cultNeed > 0 && cultCur >= cultNeed;
  const btView = rec(player.breakthroughView);
  const pendingRewards = arr(host.pendingRewards).map(rec);
  const offers = arr(rec(host.offers).questOffers).map(rec);
  const questViews = arr(snap.questView).map(rec);
  const activeQuests = questViews.filter(q => {
    const st = str(q.state);
    return st === 'active' || st === 'completed';
  });

  const mpLabel = mpLabelOf(player);
  const bagCap = num(player.bagCap, 0);

  const legacyItemsHtml = items.length
    ? items.map(it => {
        const name = str(it.name);
        const qty = num(it.n, 1);
        const chron = arr(it.chronicle).map(rec).map(c => `${num(c.tick)}刻 ${str(c.reason)}`).join('；');
        const eqInfo = equipableMap.get(name);
        const isUsable = usablesSet.has(name);
        const isEquip = !!eqInfo || str(it.type) === 'equip' || str(it.slot).length > 0;
        const isEquipped = eqInfo ? eqInfo.equipped : it.equipped === true;
        const tip = it.instanceId
          ? `唯一实例 · ${str(it.instanceId)}${chron ? ' · ' + chron : ''}`
          : (chron || (eqInfo ? `${eqInfo.slotName} · ${name}` : name));
        return `<div class="item-row bag-row" title="${esc(tip)}">
          <span class="bag-name">${esc(name)}${it.instanceId ? ' <span class="chip fact">唯一</span>' : ''}${isEquipped ? ' <span class="chip good">已装</span>' : ''}<span class="muted"> ×${qty}</span></span>
          <span class="bag-acts">
            ${isUsable ? `<button class="btn tiny good" data-act="item-use" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>使用</button>` : ''}
            ${isEquip && !isEquipped ? `<button class="btn tiny" data-act="item-equip" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>装备</button>` : ''}
            ${isEquip && isEquipped ? `<button class="btn tiny ghost" data-act="item-unequip" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>卸下</button>` : ''}
            ${!isEquipped ? (state.bagDropConfirm === name
              ? `<button class="btn tiny danger" data-act="item-drop-confirm" data-name="${esc(name)}" ${state.busy ? 'disabled' : ''}>确认弃</button><button class="btn tiny ghost" data-act="item-drop-cancel">撤</button>`
              : `<button class="btn tiny ghost" data-act="item-drop" data-key="${esc(name)}" data-name="${esc(name)}" title="丢弃此物" ${state.busy ? 'disabled' : ''}>弃</button>`) : ''}
          </span>
        </div>`;
      }).join('')
    : '<div class="muted">行囊空空</div>';

  const itemsHtml = renderBagHtml(arr(player.inventoryView).map(rec), bagCap, state.busy) || legacyItemsHtml;

  const pendingHtml = pendingRewards.length
    ? pendingRewards.map(r => `<div class="item-row">
        <span>${esc(str(r.itemName))} ×${num(r.quantity)}<br><span class="small muted">${esc(str(r.reason))}</span></span>
        <span class="bag-acts">
          <button class="btn tiny good" data-act="claim" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>领取</button>
          <button class="btn tiny ghost" data-act="discard" data-id="${num(r.id)}" ${state.busy ? 'disabled' : ''}>放弃</button>
        </span>
      </div>`).join('')
    : '';

  const tasksHtml = (offers.length || activeQuests.length)
    ? offers.map(o => `<div class="item-row">
        <span class="small">待接委托：${esc(str(o.premise).slice(0, 28))}</span>
        <span class="bag-acts">
          <button class="btn tiny good" data-act="quest-accept" data-id="${esc(str(o.id))}" ${state.busy ? 'disabled' : ''}>接下</button>
          <button class="btn tiny ghost" data-act="quest-decline" data-id="${esc(str(o.id))}" ${state.busy ? 'disabled' : ''}>婉拒</button>
        </span>
      </div>`).join('')
      + activeQuests.map(q => {
        const premise = str(q.premise);
        const colonIdx = premise.indexOf('：');
        const title = colonIdx > 0 && colonIdx <= 24 ? premise.slice(0, colonIdx) : premise.slice(0, 26);
        const issuer = str(q.issuerName);
        const prog = rec(q.progress);
        const doneN = num(prog.done, 0);
        const totalN = num(prog.total, 0);
        const objs = arr(q.objectives).map(rec);
        const nextObj = objs.find(o => o.done !== true) ?? objs[objs.length - 1];
        const stepText = nextObj ? str(nextObj.text) : '';
        const rewardText = str(q.rewardText);
        const deadlineText = str(q.deadlineText);
        const tip = [premise, rewardText ? `酬谢：${rewardText}` : '', deadlineText].filter(Boolean).join('\n');
        return `<div class="quest-active-card" title="${esc(tip)}">
          <div class="quest-active-head">
            <strong class="quest-active-title">${esc(title)}</strong>
            ${totalN > 0 ? `<span class="chip ${doneN >= totalN ? 'good' : 'fact'}">${doneN}/${totalN}</span>` : ''}
          </div>
          ${stepText ? `<div class="quest-active-step small">▸ ${esc(stepText)}</div>` : ''}
          <div class="quest-active-meta small muted">
            ${issuer ? `<span>托付：${esc(issuer)}</span>` : ''}
            ${rewardText ? `<span>${esc(rewardText)}</span>` : ''}
          </div>
        </div>`;
      }).join('')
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
        const summary = str(t.summary);
        const fullTip = [summary, foreshadow ? `伏笔：${foreshadow}` : '', modsText].filter(Boolean).join('\n');
        const modTags = modsText
          ? modsText.split(/[；;·、,，]/).map(s => s.trim()).filter(Boolean).slice(0, 3)
          : [];
        const isExpanded = state.expandedTraits.has(tid);
        const hasExpandable = foreshadow.length > 0 || summary.length > 34;
        return `<div class="trait-card ${isExpanded ? 'is-expanded' : ''}" title="${esc(fullTip)}">
          <div class="trait-head">
            <span class="trait-name"><span class="chip ${isInnate ? 'fact' : 'good'}">${esc(str(t.kindLabel))}</span> <strong>${esc(str(t.name))}</strong></span>
            <span class="bag-acts trait-acts">
              ${hasExpandable ? `<button class="btn tiny ghost" data-act="toggle-trait" data-id="${esc(tid)}" aria-expanded="${isExpanded}" title="${isExpanded ? '收起命格全文' : '展开查看完整批注与伏笔'}">${isExpanded ? '收起' : '详情'}</button>` : ''}
              ${isRule ? `<button class="btn tiny ghost" data-act="trait-forge" data-id="${esc(tid)}" title="以大模型深化此条批注与伏笔（不改数值）" ${state.busy ? 'disabled' : ''}>演命</button>` : ''}
              ${!isInnate ? `<button class="btn tiny ghost" data-act="trait-dismiss" data-id="${esc(tid)}" title="遗忘此后天词条以腾出槽位" ${state.busy ? 'disabled' : ''}>忘</button>` : ''}
            </span>
          </div>
          ${summary ? `<div class="trait-summary">${esc(summary)}</div>` : ''}
          ${modTags.length ? `<div class="chips trait-mods">${modTags.map(m => `<span class="chip">${esc(m)}</span>`).join('')}</div>` : ''}
          ${foreshadow ? `<div class="trait-foreshadow">伏笔：${esc(foreshadow)}</div>` : ''}
        </div>`;
      }).join('')
    : '<div class="muted small">命格初成中…</div>';

  const fateLine = Object.keys(fate).length
    ? `<div class="grid4 fate-grid4">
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

  // T0 当下修行要务：从权威快照零幻觉推导当前最值得做的一件事
  const hpCur = num(player.hp);
  const hpMax = num(player.hpMax);
  const partyMembers = arr(rec(snap.partyUi).members).length;
  const partyActive = bool(rec(snap.partyUi).active);
  const scarceHere = state.scarceItems.find(it => it.status === 'open' && it.isAtLocation === true && !str(rec(it.myClaim).status));
  const t0ShowsBreakthrough = !!(
    !(hpMax > 0 && hpCur < hpMax * 0.45 && !Object.keys(rec(snap.battle)).length)
    && pendingRewards.length === 0
    && !scarceHere
    && cultFull && artsList.length > 0
  );
  const hasBtView = Object.keys(btView).length > 0;
  let t0Html = '';
  if (hpMax > 0 && hpCur < hpMax * 0.45 && !Object.keys(rec(snap.battle)).length) {
    t0Html = `<div class="t0-banner warn-t0"><span><strong>要务</strong> · 气血偏低，宜先调息</span><button class="btn tiny good" data-act="t0-rest" ${state.busy ? 'disabled' : ''}>歇息</button></div>`;
  } else if (pendingRewards.length > 0) {
    t0Html = `<div class="t0-banner"><span><strong>要务</strong> · 有 ${pendingRewards.length} 件战利品待领</span><button class="btn tiny good" data-act="claim" data-id="${num(pendingRewards[0]?.id)}" ${state.busy ? 'disabled' : ''}>领取</button></div>`;
  } else if (scarceHere) {
    t0Html = `<div class="t0-banner"><span><strong>要务</strong> · 此地有「${esc(str(scarceHere.title))}」</span><button class="btn tiny primary" data-act="scarce-bid" data-id="${esc(str(scarceHere.resourceId))}" ${state.busy ? 'disabled' : ''}>夺取</button></div>`;
  } else if (t0ShowsBreakthrough) {
    t0Html = `<div class="t0-banner"><span><strong>要务</strong> · 修为圆满，可备冲关</span><button class="btn tiny primary" data-act="breakthrough" ${state.busy ? 'disabled' : ''}>${hasBtView ? '冲关准备' : '破境'}</button></div>`;
  } else if (partyMembers >= 2 && !partyActive) {
    t0Html = `<div class="t0-banner"><span><strong>要务</strong> · 同行小队已齐（${partyMembers}人）</span><button class="btn tiny good" data-act="t0-party-tab">看试炼</button></div>`;
  }

  return `<aside class="sidebar sidebar-left">
    <div class="role-head">
      <div class="role-meta">
        <div class="role-title-row">
          <span class="role-name">${esc(str(player.name, '无名'))}</span>
          <span class="role-head-right">
            <span class="chip good role-realm">${esc(str(player.realmName, '凡人'))}</span>
            ${hasBtView && !t0ShowsBreakthrough ? `<button class="btn tiny ghost" data-act="breakthrough" title="打开冲关准备面板（研读法门、瓶颈经历、丹药准备）">冲关</button>` : ''}
          </span>
        </div>
        <div class="muted small">${esc(str(player.rootName))} · ${esc(str(player.bodyName))} · ${esc(str(player.originName))}</div>
        ${ageLabel ? `<div class="muted small">${genderText ? esc(genderText) + ' · ' : ''}骨龄 ${esc(ageLabel)}${lifeStageLabel ? `（${esc(lifeStageLabel)}）` : ''}</div>` : ''}
      </div>
    </div>
    ${t0Html}

    <div class="vitals-grid">
      ${renderVitalCard('气血', hpCur, hpMax, 'hp', 'v-good', 'hp')}
      ${renderVitalCard(mpLabel, num(player.mp), num(player.mpMax), 'mp', 'v-mp', 'mp')}
      ${renderVitalCard('修为', cultCur, cultNeed, 'exp', 'v-accent', 'cult')}
      <div class="vital-card vital-stones">
        <div class="vital-head">
          <span class="vital-k">灵石</span>
          <strong class="stones-val">${num(player.stones)}${deltaHtml('stones')}</strong>
        </div>
        <div class="vital-sub">精力 ${num(stamina.cur)}/${num(stamina.max)}</div>
      </div>
    </div>

    ${lifespanMax > 0 ? `<div class="life-inline" title="闭关、破境、岁月流逝会增长骨龄；破境或服延寿丹可增寿">
      <div class="kv small"><span class="k">寿元</span><span class="${age.nearLimit === true ? 'warn' : ''}">${ageYears}/${lifespanMax}岁 · <span class="muted">${esc(lifeHint)}</span></span></div>
      <div class="bar ${lifeBarCls}"><i style="width:${pct(ageYears, lifespanMax)}%"></i></div>
    </div>` : ''}

    ${cultFull && !t0ShowsBreakthrough ? `<div class="cult-full-tip">
      ${artsList.length
        ? `<span>修为圆满${str(btView.nextName) ? `（冲刺${esc(str(btView.nextName))}）` : ''}</span>
           <button class="btn tiny primary" data-act="breakthrough" ${state.busy ? 'disabled' : ''}>${hasBtView ? '冲关准备' : '破境'}</button>`
        : `<span>修为已满：尚缺引气功法</span>
           <button class="btn tiny good" data-act="breakthrough" title="查看凡人入道寻功法与破境指引">入道指引</button>`}
    </div>` : ''}

    <div class="grid4 combat-grid4">
      <div class="stat-box"><b>攻伐</b>${num(player.atkTotal, num(derived.atk))}${deltaHtml('atk')}</div>
      <div class="stat-box"><b>防御</b>${num(player.defTotal, num(derived.defense))}</div>
      <div class="stat-box"><b>法力</b>${num(derived.magic)}</div>
      <div class="stat-box"><b>法抗</b>${num(derived.res)}</div>
    </div>
    ${slots.length ? `<div class="chips" style="margin-top:6px">${slots.map(s => `<button type="button" class="chip good equip-slot-chip" data-act="bag-focus-item" data-name="${esc(str(s.item))}" title="点击在行囊中定位并查看「${esc(str(s.item))}」">${esc(str(s.slotName))}：${esc(str(s.item))}</button>`).join('')}</div>` : ''}

    <div class="section-title">行囊${bagCap > 0 ? `<span class="muted small" style="float:right;font-weight:400">${items.length} / ${bagCap}</span>` : ''}</div>
    ${itemsHtml}

    ${pendingHtml ? `<div class="section-title">待领战利品</div>${pendingHtml}` : ''}

    <div class="section-title">委托与历练</div>
    ${tasksHtml}

    <details class="fold-block left-fate-fold" data-fold="left:fate" ${state.leftFateOpen ? 'open' : ''}>
      <summary>
        <span>命格与词条</span>
        <span class="muted small left-fate-meta">${Object.keys(fate).length ? `悟${num(fate.insight)} 道${num(fate.resolve)} 神${num(fate.sense)} 运${num(fate.luck)} · ` : ''}后天 ${acquiredCount}/${maxAcquired}</span>
      </summary>
      <div class="left-fate-body">
        <div class="fate-card">
          <div class="fate-card-head">
            <span>命格四维</span>
            <span class="muted small">先天底色</span>
          </div>
          ${fateLine}
          <details class="fold-block fate-fold" data-fold="left-details" ${state.leftDetailsOpen ? 'open' : ''}>
            <summary>性情偏向</summary>
            <div style="margin-top:6px">${weightRows}</div>
          </details>
        </div>
        <div class="trait-list" style="margin-top:8px">${traitsHtml}</div>
      </div>
    </details>

    <div class="section-title">周身气机</div>
    <div class="chips">${statusHtml}</div>
  </aside>`;
}
