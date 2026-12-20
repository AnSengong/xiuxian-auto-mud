import './style.css';
import { api, getToken, setToken, clearToken } from './api/client.ts';

type Rec = Record<string, unknown>;
interface LogEntry { key: string; kind: 'fact' | 'ai' | 'break' | 'summary'; tag: string; text: string; time: string }

const app = document.getElementById('app')!;
let status: Rec = {};
let ai: Rec = {};
let logs: LogEntry[] = [];
const seenLogKeys = new Set<string>();
let modalOpen = false;
let busy = false;
let busyText = '处理中…';
let toastMsg = '';
let toastBad = false;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let pathDraft = '';
let pathDirty = false;

function rec(v: unknown): Rec { return v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}; }
function arr(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function str(v: unknown, d = ''): string { return typeof v === 'string' ? v : d; }
function num(v: unknown, d = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }
function bool(v: unknown): boolean { return v === true; }
function esc(s: string): string { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
function pct(a: number, b: number): number { return b > 0 ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : 0; }
function nowTime(): string { const d = new Date(); return d.toTimeString().slice(0, 8); }

function pushLog(kind: LogEntry['kind'], tag: string, text: string, key = ''): void {
  const k = key || `${kind}:${logs.length}:${text.slice(0, 24)}`;
  if (seenLogKeys.has(k)) return;
  seenLogKeys.add(k);
  logs.push({ key: k, kind, tag, text, time: nowTime() });
  if (logs.length > 300) logs.splice(0, logs.length - 300);
}
function showToast(msg: string, bad = false): void {
  toastMsg = msg; toastBad = bad;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastMsg = ''; render(); }, 2600);
}
function ensureLogin(): Promise<boolean> {
  return (async () => {
    if (getToken()) return true;
    const r = await api.guest();
    const token = str(rec(r.data).token);
    if (!r.ok || !token) { showToast('游客登录失败：' + (r.error ?? 'unknown'), true); return false; }
    setToken(token);
    const player = rec(rec(r.data).player);
    pushLog('summary', '入世', `新角色「${str(player.name, '无名')}」醒在${str(player.loc, '酒肆')}。`, 'welcome:' + token);
    return true;
  })();
}

function appendHostLogs(): void {
  const snap = rec(status.snapshot);
  const pid = str(rec(snap.player).id, getToken().slice(0, 8));
  for (const raw of arr(status.logs)) {
    const l = rec(raw);
    const kind = str(l.kind, 'fact');
    const mk: LogEntry['kind'] = kind === 'break' ? 'break' : kind === 'summary' ? 'summary' : 'fact';
    const tag = kind === 'break' ? '决策断点' : kind === 'summary' ? '托管' : (bool(l.ai) ? 'AI 提案' : '规则事实');
    const text = str(l.text, '');
    if (!text) continue;
    const key = `${pid}:${num(l.id)}:${num(l.tick)}:${kind}:${text.slice(0, 32)}`;
    pushLog(mk, tag, text, key);
  }
  /* 规则事实事件也追加到叙事流（与 AI 演绎分标签显示） */
  for (const raw of arr(status.pendingEvents)) {
    const e = rec(raw); const text = str(e.text, '');
    if (text) pushLog('fact', '规则事实', text, `${pid}:ev:${str(e.key, text.slice(0, 24))}`);
  }
}

async function refresh(): Promise<void> {
  if (!getToken()) { if (!(await ensureLogin())) { render(); return; } }
  const [h, a] = await Promise.all([api.hostStatus(), api.aiStatus()]);
  if (h.status === 401) {
    clearToken();
    if (await ensureLogin()) return refresh();
    return;
  }
  if (h.ok && h.data) { status = rec(h.data); appendHostLogs(); }
  else if (h.error) { showToast('状态刷新失败：' + h.error, true); }
  if (a.ok && a.data) { ai = rec(a.data); }
  const snap = rec(status.snapshot);
  const cfg = rec(status.config);
  if (!pathDirty) pathDraft = arr(cfg.path).map(x => String(x)).join(',');
  render();
  void snap;
}

/* ================= 交互动作 ================= */
async function withBusy(fn: () => Promise<void>, label = '处理中…'): Promise<void> {
  if (busy) return;
  busy = true; busyText = label; render();
  try { await fn(); } catch (e) { showToast(e instanceof Error ? e.message : '操作失败', true); }
  busy = false; await refresh();
}
function appendOutcomeEvents(data: Rec): void {
  for (const raw of arr(data.events)) {
    const e = rec(raw); const text = str(e.text, '');
    if (text) pushLog('fact', '规则事实', text, `evt:${Date.now()}:${logs.length}:${text.slice(0, 20)}`);
  }
  if (!data.ok && data.error) pushLog('summary', '规则拒绝', '操作未成：' + str(data.error), `rej:${Date.now()}:${logs.length}`);
}

const handlers: Record<string, (el: HTMLElement) => void> = {
  'host-start': () => { void withBusy(async () => {
    const r = await api.hostStart({ strategy: str(rec(status.config).strategy, 'travel'), intervalMs: num(rec(status.config).intervalMs, 1500), verbosity: str(rec(status.config).verbosity, 'brief') });
    if (!r.ok) showToast('启动失败：' + (r.error ?? 'unknown'), true);
    else pushLog('summary', '托管', '托管启动。');
  }); },
  'host-pause': () => { void withBusy(async () => { await api.hostPause(); pushLog('summary', '托管', '托管已暂停。'); }); },
  'host-step': () => { void withBusy(async () => {
    const r = await api.hostStep(); const d = rec(r.data);
    if (d.paused) showToast('遇到断点：' + str(d.pauseReason, '待决策'), true);
  }, '托管推进 / AI 拟奇遇中…'); },
  'verbosity': (el) => { void withBusy(async () => { await api.hostConfig({ verbosity: el.dataset.value ?? 'brief' }); }); },
  'open-config': () => { modalOpen = true; render(); },
  'close-modal': () => { modalOpen = false; render(); },
  'save-ai': () => { void withBusy(async () => {
    const ep = (document.getElementById('cfg-endpoint') as HTMLInputElement | null)?.value.trim() ?? '';
    const key = (document.getElementById('cfg-key') as HTMLInputElement | null)?.value.trim() ?? '';
    const model = (document.getElementById('cfg-model') as HTMLInputElement | null)?.value.trim() ?? '';
    const patch: Record<string, unknown> = {};
    if (ep) patch.endpoint = ep;
    if (key) patch.apiKey = key;
    if (model) patch.model = model;
    if (!Object.keys(patch).length) { showToast('没有填写任何修改项', true); return; }
    const r = await api.aiConfig(patch);
    if (!r.ok) showToast('保存失败：' + (r.error ?? ''), true);
    else { modalOpen = false; showToast('模型设置已保存（下次调用生效）'); }
  }); },
  'apply-path': () => { void withBusy(async () => {
    const path = pathDraft.split(',').map(s => s.trim()).filter(Boolean);
    const r = await api.hostConfig({ path });
    if (!r.ok) showToast('路径不合法：' + (r.error ?? ''), true);
    else { pathDirty = false; showToast('托管路线已更新'); }
  }); },
  'free-choice': (el) => { const choiceId = el.dataset.choice ?? ''; void withBusy(async () => {
    const r = await api.freeResolve(choiceId); const d = rec(r.data);
    if (!r.ok || !d.ok) { showToast('结算失败：' + (str(d.error) || r.error || 'unknown'), true); return; }
    if (str(d.ruleText)) pushLog('fact', '规则事实', str(d.ruleText), `fr-rule:${Date.now()}:${logs.length}`);
    if (str(d.narration)) pushLog(bool(d.aiUsed) ? 'ai' : 'fact', bool(d.aiUsed) ? 'AI 演绎' : '规则事实', str(d.narration), `fr-narr:${Date.now()}:${logs.length}`);
  }, 'AI 推演中…'); },
  'free-discard': () => { void withBusy(async () => { await api.freeDiscard(); pushLog('summary', '托管', '已放弃本次奇遇提案。'); }); },
  'claim': (el) => { const id = Number(el.dataset.id); void withBusy(async () => {
    const r = await api.pendingClaim(id); const d = rec(r.data);
    if (!r.ok || !d.ok) showToast('领取失败：' + (str(d.error) || r.error || 'unknown'), true);
    else pushLog('fact', '待领确认', `已领取待领物品 #${id}。`, `claim:${id}:${Date.now()}`);
  }); },
  'discard': (el) => { const id = Number(el.dataset.id); void withBusy(async () => {
    const r = await api.pendingDiscard(id); if (!r.ok) showToast('放弃失败：' + (r.error ?? ''), true);
    else pushLog('summary', '待领确认', `已放弃待领物品 #${id}。`, `discard:${id}:${Date.now()}`);
  }); },
  'quick': (el) => { const i = Number(el.dataset.index); const snap = rec(status.snapshot); const q = rec(arr(snap.quick)[i]); const action = rec(q.action);
    if (!Object.keys(action).length) return;
    void withBusy(async () => { const r = await api.action(action); const d = rec(r.data); appendOutcomeEvents(d); }); },
  'exit': (el) => { const dir = el.dataset.dir ?? ''; if (!dir) return;
    void withBusy(async () => { const r = await api.action({ type: 'move', dir }); appendOutcomeEvents(rec(r.data)); }); },
  'encounter-choice': (el) => { const index = el.dataset.index ?? '0';
    void withBusy(async () => { const r = await api.action({ type: 'encounter', id: index }); appendOutcomeEvents(rec(r.data)); }); },
  'battle-opt': (el) => { const snap = rec(status.snapshot); const b = rec(snap.battle);
    const name = el.dataset.name ?? 'attack'; const id = el.dataset.id;
    void withBusy(async () => { const r = await api.action({ type: 'battle_cmd', name, ...(id ? { id } : {}), battleId: str(b.id), turn: num(b.turn, 0) }); appendOutcomeEvents(rec(r.data)); }); },
  'quest-accept': (el) => { const id = el.dataset.id ?? ''; if (!id) return;
    void withBusy(async () => { const r = await api.action({ type: 'quest_accept', id }); appendOutcomeEvents(rec(r.data)); }); },
  'quest-decline': (el) => { const id = el.dataset.id ?? ''; if (!id) return;
    void withBusy(async () => { const r = await api.action({ type: 'quest_decline', id }); appendOutcomeEvents(rec(r.data)); }); }
};

/* ================= 渲染 ================= */
function renderBar(label: string, cur: number, max: number, cls = ''): string {
  return `<div class="kv"><span class="k">${label}</span><span>${Math.round(cur)} / ${Math.round(max)}</span></div>
    <div class="bar ${cls}"><i style="width:${pct(cur, max)}%"></i></div>`;
}
function renderLeft(snap: Rec, player: Rec, host: Rec): string {
  const fate = rec(host.fate);
  const weights = rec(host.weights);
  const derived = rec(host.derived);
  const stamina = rec(snap.stamina);
  const statuses = arr(host.statuses).map(rec);
  const items = arr(player.items).map(rec);
  const pendingRewards = arr(host.pendingRewards).map(rec);
  const fateLine = Object.keys(fate).length
    ? `<div class="grid2">
        <div class="stat-box"><b>悟性</b>${num(fate.insight, 0)}</div>
        <div class="stat-box"><b>道心</b>${num(fate.resolve, 0)}</div>
        <div class="stat-box"><b>神识</b>${num(fate.sense, 0)}</div>
        <div class="stat-box"><b>气运</b>${num(fate.luck, 0)}</div>
      </div>`
    : '<div class="muted">尚未生成命格四维</div>';
  const weightRows = [['谨慎', 'caution'], ['贪婪', 'greed'], ['好战', 'aggression'], ['护短', 'loyalty'], ['守序', 'orderliness']]
    .map(([label, key]) => {
      const v = num(weights[key as string], 50);
      return `<div class="kv"><span class="k">${label}</span><span>${v}</span></div><div class="bar w"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></div>`;
    }).join('');
  const statusHtml = statuses.length
    ? statuses.map(s => `<span class="chip bad" title="${esc(str(s.source))}">${esc(str(s.name, str(s.id)))}${s.expireTick !== undefined ? ` · 至${num(s.expireTick)}刻` : ''}</span>`).join('')
    : '<span class="muted">无持久状态</span>';
  const itemsHtml = items.length
    ? items.map(it => {
        const chron = arr(it.chronicle).map(rec).map(c => `${num(c.tick)}刻 ${str(c.reason)}`).join('；');
        const title = it.instanceId ? `实例 ${str(it.instanceId)}${chron ? ' · ' + chron : ''}` : (chron || str(it.name));
        return `<div class="item-row" title="${esc(title)}"><span>${esc(str(it.name))}${it.instanceId ? ' <span class="chip">唯一</span>' : ''}</span><span class="muted">×${num(it.n)}</span></div>`;
      }).join('')
    : '<div class="muted">背包空空</div>';
  const pendingHtml = pendingRewards.length
    ? pendingRewards.map(r => `<div class="item-row"><span>${esc(str(r.itemName))} ×${num(r.quantity)}<br><span class="small muted">${esc(str(r.reason))}</span></span><span><button class="btn small good" data-act="claim" data-id="${num(r.id)}">领取</button> <button class="btn small" data-act="discard" data-id="${num(r.id)}">放弃</button></span></div>`).join('')
    : '<div class="muted">无待领物</div>';
  const offers = rec(rec(host.offers).questOffers);
  const quests = arr(player.quests).map(rec);
  const tasksHtml = (arr(offers).length || quests.length)
    ? arr(offers).map(q => { const o = rec(q); return `<div class="item-row"><span>待接委托：${esc(str(o.premise).slice(0, 28))}</span><span><button class="btn small good" data-act="quest-accept" data-id="${esc(str(o.id))}">接下</button> <button class="btn small" data-act="quest-decline" data-id="${esc(str(o.id))}">婉拒</button></span></div>`; }).join('')
      + (quests.length ? `<div class="muted small">主线/宗门进度：${esc(JSON.stringify(quests[0]).slice(0, 80))}…</div>` : '')
    : '<div class="muted">当前无待办委托</div>';
  return `<aside class="panel sidebar">
    <div class="section-title">角色</div>
    <div class="kv"><span class="k">${esc(str(player.name, '无名'))}</span><span>${esc(str(player.realmName, '凡人'))}</span></div>
    <div class="muted small">${esc(str(player.rootName))} · ${esc(str(player.bodyName))} · ${esc(str(player.originName))}</div>
    ${renderBar('气血', num(player.hp), num(player.hpMax))}
    ${renderBar('灵力', num(player.mp), num(player.mpMax), 'mp')}
    ${renderBar('修为', num(player.cult), num(player.cultNeed), 'exp')}
    <div class="kv"><span class="k">精力</span><span>${num(stamina.cur)} / ${num(stamina.max)}</span></div>
    <div class="bar w"><i style="width:${pct(num(stamina.cur), num(stamina.max))}%"></i></div>
    <div class="kv"><span class="k">灵石</span><span>${num(player.stones)}</span></div>
    <div class="grid2">
      <div class="stat-box"><b>攻伐</b>${num(derived.atk, num(player.atkTotal))}</div>
      <div class="stat-box"><b>防御</b>${num(derived.defense, num(player.defTotal))}</div>
      <div class="stat-box"><b>法力</b>${num(derived.magic)}</div>
      <div class="stat-box"><b>法抗</b>${num(derived.res)}</div>
    </div>
    <div class="section-title">命格四维</div>${fateLine}
    <div class="section-title">五维性情权重</div>${weightRows}
    <div class="section-title">持久状态</div><div class="chips">${statusHtml}</div>
    <div class="section-title">背包</div>${itemsHtml}
    <div class="section-title">待领战利品</div>${pendingHtml}
    <div class="section-title">待办与委托</div>${tasksHtml}
  </aside>`;
}

function renderRight(host: Rec, ai: Rec): string {
  const cfg = rec(host.config);
  const slots = rec(ai.slots);
  const usage = rec(ai.usageToday);
  const budgets = rec(ai.budgets);
  const hostState = str(host.status, 'idle');
  const stateLabel = hostState === 'running' ? '<span class="ok">运行中</span>' : hostState === 'paused' ? `<span class="warn">已暂停（${esc(str(host.pauseReason, '断点'))}）</span>` : '空闲';
  const slotRow = (name: string, label: string) => {
    const s = rec(slots[name]); const configured = bool(s.configured);
    return `<div class="item-row"><span>${label}</span><span class="small ${configured ? 'ok' : 'muted'}">${esc(str(s.model, '未配置'))}${configured ? '' : '（回落）'}</span></div>`;
  };
  return `<aside class="panel sidebar">
    <div class="section-title">托管状态</div>
    <div class="kv"><span class="k">状态</span><span>${stateLabel}</span></div>
    <div class="kv"><span class="k">步数</span><span>${num(host.steps)}</span></div>
    <div class="kv"><span class="k">策略</span><span>${esc(str(cfg.strategy, 'travel'))}</span></div>
    <div class="kv"><span class="k">节奏</span><span>${num(cfg.intervalMs, 1500)} ms</span></div>
    <div class="kv"><span class="k">详略</span><span>${esc(str(cfg.verbosity, 'brief'))}</span></div>
    <div class="section-title">游历路线（地点 id，逗号分隔）</div>
    <div class="kv"><span class="k">默认</span><span class="small">zhenzhong,guandao,shanlin</span></div>
    <input id="path-input" value="${esc(pathDraft)}" style="width:100%;padding:4px;border:1px solid var(--line);border-radius:4px;background:#fffdf8" />
    <div style="margin-top:6px"><button class="btn small" data-act="apply-path">应用路线</button></div>
    <div class="section-title">模型与三槽位</div>
    <div class="kv"><span class="k">AI 总开关</span><span class="${bool(ai.enabled) ? 'ok' : 'warn'}">${bool(ai.enabled) ? '开启' : '关闭（只用规则）'}</span></div>
    <div class="kv"><span class="k">默认模型</span><span class="small">${esc(str(ai.currentModel))}</span></div>
    ${slotRow('fast', '高速日志')}${slotRow('narrative', '叙事博弈')}${slotRow('judge', '结构化裁判')}
    <div class="kv"><span class="k">备用模型</span><span class="small">${esc(str(ai.fallbackModel, '未配置'))}</span></div>
    <div class="kv"><span class="k">代理</span><span class="small">${bool(ai.proxyEnabled) ? '已启用' : '未启用'}</span></div>
    <div class="section-title">今日用量</div>
    <div class="kv"><span class="k">调用次数</span><span>${num(usage.calls)}</span></div>
    <div class="kv"><span class="k">输入/输出 Token</span><span>${num(usage.inputTokens)} / ${num(usage.outputTokens)}</span></div>
    <div class="kv"><span class="k">故障切换次数</span><span>${num(usage.fallbackCalls)}</span></div>
    <div class="kv"><span class="k">个人日限额</span><span>${num(budgets.personalDayLimit)}</span></div>
    <div class="kv"><span class="k">共享日限额</span><span>${num(budgets.sharedDayLimit)}</span></div>
    <div class="section-title">防幻觉纪律</div>
    <div class="muted small">规则层（程序/SQLite）先定事实与数值；AI 只出受限 JSON 提案或结果演绎。提案失败自动回退固定 21 条奇遇池；正文新增数字/中文数字/强动词会被拦截并回退规则原文。</div>
  </aside>`;
}

function renderLogs(): string {
  if (!logs.length) return '<div class="empty">暂无日志。点击“开始托管”或底部手动动作开始游历。</div>';
  return logs.map(l => `<div class="log-entry ${l.kind} ${l.kind === 'ai' ? 'narrated' : ''}">
    <div class="meta"><span class="chip ${l.kind === 'ai' ? 'ai' : l.kind === 'fact' ? 'fact' : l.kind === 'break' ? 'bad' : 'host'}">${l.tag}</span><span>${l.time}</span></div>
    <div class="body">${esc(l.text)}</div>
  </div>`).join('');
}

function renderDock(snap: Rec, host: Rec): string {
  const cards: string[] = [];
  const pendingFree = rec(host.pendingFree);
  if (Object.keys(pendingFree).length) {
    const choices = arr(pendingFree.choices).map(rec);
    cards.push(`<div class="dock-card"><h4>随机奇遇提案：${esc(str(pendingFree.title))}</h4><p>${esc(str(pendingFree.narrative))}</p>
      <div class="choice-grid">${choices.map(c => {
        const chk = c.check_req === null || c.check_req === undefined ? '无检定' : `检定 ${esc(str(rec(c.check_req).attr))} DC ${num(rec(c.check_req).dc)}`;
        const mag = rec(c.outcome); const magLabel = mag.magnitude === 'small' ? '小' : mag.magnitude === 'medium' ? '中' : '大';
        return `<button class="choice" data-act="free-choice" data-choice="${esc(str(c.id))}">
          <span class="label">${esc(str(c.id))} · ${esc(str(c.label))}</span>
          <span class="hint">风险 ${esc(str(c.risk_level))} · ${esc(str(c.cost_hint))} · ${chk} · ${esc(str(mag.type))}(${magLabel})</span></button>`;
      }).join('')}</div>
      <div style="margin-top:8px"><button class="btn small" data-act="free-discard">先不理会（放弃提案）</button></div>
    </div>`);
  }
  const pendingRewards = arr(host.pendingRewards).map(rec);
  if (pendingRewards.length) {
    cards.push(`<div class="dock-card"><h4>待领战利品确认</h4>
      ${pendingRewards.map(r => `<div class="item-row"><span>${esc(str(r.itemName))} ×${num(r.quantity)} <span class="muted small">${esc(str(r.reason))}</span></span>
        <span><button class="btn small good" data-act="claim" data-id="${num(r.id)}">拿走</button> <button class="btn small" data-act="discard" data-id="${num(r.id)}">放弃</button></span></div>`).join('')}
    </div>`);
  }
  const enc = rec(snap.encounter);
  if (Object.keys(enc).length) {
    const choices = arr(enc.choices).map(rec);
    cards.push(`<div class="dock-card"><h4>${esc(str(enc.title, '待决奇遇'))}</h4><p>${esc(str(enc.desc))}</p>
      <div class="choice-grid">${choices.map(c => `<button class="choice" data-act="encounter-choice" data-index="${num(c.index)}">
        <span class="label">${esc(str(c.text))}</span><span class="hint">${esc(str(c.hint))}</span></button>`).join('')}</div></div>`);
  }
  const b = rec(snap.battle);
  if (Object.keys(b).length) {
    const me = rec(b.me); const foe = rec(b.foe);
    const opts = arr(b.options).map(rec);
    cards.push(`<div class="dock-card"><h4>战斗中 · 第 ${num(b.turn)} 回合</h4>
      <div class="kv"><span class="k">我方气血 ${num(me.hp)}/${num(me.hpMax)} 灵力 ${num(me.mp)}/${num(me.mpMax)}</span><span>护盾 ${num(me.shield)}</span></div>
      <div class="kv"><span class="k">对手 ${esc(str(foe.name))}（${esc(str(foe.condition))}）</span><span>气血 ${num(foe.hpPct)}%</span></div>
      <div class="choice-grid">${opts.map(o => `<button class="choice" data-act="battle-opt" data-name="${esc(str(rec(o.action).name, 'attack'))}" data-id="${esc(str(rec(o.action).id))}" ${o.ok === false ? 'disabled' : ''}>
        <span class="label">${esc(str(o.name, '出招'))}</span><span class="hint">${esc(str(o.source))}${o.reason ? ' · ' + esc(str(o.reason)) : ''}${o.hit !== undefined ? ' · 命中 ' + num(o.hit) + '%' : ''}${o.flee !== undefined ? ' · 抽身 ' + num(o.flee) + '%' : ''}</span></button>`).join('')}</div>
      ${str(b.tip) ? `<div class="muted small" style="margin-top:6px">${esc(str(b.tip))}</div>` : ''}
    </div>`);
  }
  const hostPaused = bool(host.paused);
  if (hostPaused && !cards.length) {
    cards.push(`<div class="dock-card"><h4>托管已暂停</h4><p>断点原因：${esc(str(host.pauseReason, '等待玩家'))}。处理完当前事项后点击“继续托管”或“单步”。</p></div>`);
  }
  const exits = Object.entries(rec(rec(snap.here).exits)).filter(([, v]) => typeof v === 'string') as Array<[string, string]>;
  const dirName: Record<string, string> = { n: '北', s: '南', e: '东', w: '西' };
  const quick = arr(snap.quick).map(rec);
  const quickHtml = quick.slice(0, 10).map((q, i) => `<button class="btn small" data-act="quick" data-index="${i}" title="${esc(str(q.hint))}">${esc(str(q.label))}</button>`).join('');
  const exitHtml = exits.map(([dir, dest]) => `<button class="btn small" data-act="exit" data-dir="${dir}">${dirName[dir] ?? dir}行 · ${esc(dest)}</button>`).join('');
  return `<section class="dock">
    ${cards.join('')}
    <div class="quick-row"><span class="muted small">行事：</span>${quickHtml || '<span class="muted small">暂无可用动作</span>'}</div>
    <div class="exit-row"><span class="muted small">去处：</span>${exitHtml || '<span class="muted small">此地无出口</span>'}</div>
  </section>`;
}

function renderModal(): string {
  if (!modalOpen) return '';
  const s = rec(ai.settings);
  const slots = rec(ai.slots);
  const usage = rec(ai.usageToday);
  const slotText = (k: string) => { const x = rec(slots[k]); return `${esc(str(x.model, '未配置'))}${bool(x.configured) ? '（专用）' : '（回落）'}`; };
  return `<div class="modal-mask" data-mask="1">
    <div class="modal">
      <h2>模型与预算设置</h2>
      <div class="muted small" style="margin-bottom:8px">API Key 只发送到服务端并只写不读（页面永不回显明文）。未填写的项保持不变。</div>
      <div class="row"><span>接口地址</span><input id="cfg-endpoint" value="${esc(str(s.endpoint))}" placeholder="https://api.deepseek.com/v1/chat/completions" /></div>
      <div class="row"><span>API Key</span><input id="cfg-key" type="password" autocomplete="off" placeholder="${s.keyMasked ? '已配置 ' + esc(str(s.keyMasked)) + '，留空不改' : '仅写不读，留空不改'}" /></div>
      <div class="row"><span>默认模型</span><input id="cfg-model" value="${esc(str(s.model))}" placeholder="例如 deepseek-chat / gemini-2.5-flash" /></div>
      <div class="section-title" style="margin-top:12px">当前槽位与状态（环境变量控制）</div>
      <div class="kv"><span class="k">总开关 AI_ENABLED</span><span>${bool(ai.enabled) ? '开启' : '关闭'}</span></div>
      <div class="kv"><span class="k">高速日志槽</span><span>${slotText('fast')}</span></div>
      <div class="kv"><span class="k">叙事博弈槽</span><span>${slotText('narrative')}</span></div>
      <div class="kv"><span class="k">结构化裁判槽</span><span>${slotText('judge')}</span></div>
      <div class="kv"><span class="k">备用模型</span><span>${esc(str(ai.fallbackModel, '未配置'))}</span></div>
      <div class="kv"><span class="k">HTTP 代理</span><span>${bool(ai.proxyEnabled) ? '已启用（AI_PROXY）' : '未启用'}</span></div>
      <div class="section-title">今日用量</div>
      <div class="kv"><span class="k">调用 / 故障切换</span><span>${num(usage.calls)} / ${num(usage.fallbackCalls)}</span></div>
      <div class="kv"><span class="k">输入 / 输出 Token</span><span>${num(usage.inputTokens)} / ${num(usage.outputTokens)}</span></div>
      <div class="foot">
        <button class="btn" data-act="close-modal">关闭</button>
        <button class="btn primary" data-act="save-ai">保存修改</button>
      </div>
    </div>
  </div>`;
}

function render(): void {
  const snap = rec(status.snapshot);
  const player = rec(snap.player);
  const here = rec(snap.here);
  const world = rec(snap.world);
  const cfg = rec(status.config);
  const hostState = str(status.status, 'idle');
  const hereLoc = str(here.loc, str(player.loc, '—'));
  const noForbidden = /^sect_|^qingyun/.test(hereLoc);
  const running = hostState === 'running';
  const waitingLabel = busy ? busyText : str(status.waitingText);
  const verbosityBtn = (v: string, label: string) => `<button class="btn ${str(cfg.verbosity, 'brief') === v ? 'primary' : ''}" data-act="verbosity" data-value="${v}">${label}</button>`;
  app.innerHTML = `
    <header class="topbar">
      <div class="brand">仙途自衍<small>托管 · 活世界 · 防幻觉文字修仙</small></div>
      <span class="loc-chip">${esc(str(here.name, '未知之地'))}${noForbidden ? ' · 禁飞' : ''}</span>
      <span class="clock">第 ${num(world.day)} 日 · ${esc(str(world.clock, num(world.hour) + '时'))}（刻 ${num(world.tick)}）</span>
      ${waitingLabel ? `<span class="wait-chip">等待：${esc(waitingLabel)}</span>` : ''}
      <div class="spacer"></div>
      <div class="top-controls">
        <label>托管目标
          <select data-cfg="strategy">
            <option value="travel" ${str(cfg.strategy, 'travel') === 'travel' ? 'selected' : ''}>沿路线游历</option>
            <option value="explore" ${str(cfg.strategy) === 'explore' ? 'selected' : ''}>原地探索</option>
            <option value="cultivate" ${str(cfg.strategy) === 'cultivate' ? 'selected' : ''}>闭关修炼</option>
          </select>
        </label>
        <label>速度
          <select data-cfg="intervalMs">
            <option value="800" ${num(cfg.intervalMs, 1500) === 800 ? 'selected' : ''}>快</option>
            <option value="1500" ${num(cfg.intervalMs, 1500) === 1500 ? 'selected' : ''}>中</option>
            <option value="3000" ${num(cfg.intervalMs, 1500) === 3000 ? 'selected' : ''}>慢</option>
          </select>
        </label>
        <label>详略</label>${verbosityBtn('verbose', '详写')}${verbosityBtn('brief', '简略')}${verbosityBtn('terse', '极速')}
        <button class="btn primary" data-act="host-start" ${busy ? 'disabled' : ''}>${running ? '运行中…' : '开始托管'}</button>
        <button class="btn" data-act="host-pause" ${busy ? 'disabled' : ''}>暂停</button>
        <button class="btn" data-act="host-step" ${busy ? 'disabled' : ''}>单步</button>
        <button class="btn" data-act="open-config">模型与预算</button>
      </div>
    </header>
    <div class="workspace">
      ${renderLeft(snap, player, status)}
      <main class="main-col">
        <section class="panel" style="flex:1;display:flex;flex-direction:column;min-height:0">
          <div class="section-title">游历叙事（规则事实与 AI 演绎分离标记）</div>
          <div class="narrative" id="narrative">${renderLogs()}</div>
        </section>
      </main>
      ${renderRight(status, ai)}
    </div>
    ${renderDock(snap, status)}
    ${renderModal()}
    ${toastMsg ? `<div class="toast ${toastBad ? 'bad' : ''}">${esc(toastMsg)}</div>` : ''}
  `;
  const nav = document.getElementById('narrative');
  if (nav) nav.scrollTop = nav.scrollHeight;
}

/* ================= 事件绑定 ================= */
document.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  if (target.dataset.mask === '1') { modalOpen = false; render(); return; }
  const el = target.closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act ?? '';
  if (act === 'close-modal') { modalOpen = false; render(); return; }
  if (act === 'open-config') { modalOpen = true; render(); return; }
  if (act === 'apply-path') {
    pathDirty = false;
    const input = document.getElementById('path-input') as HTMLInputElement | null;
    if (input) pathDraft = input.value;
    handlers['apply-path'](el); return;
  }
  const fn = handlers[act];
  if (fn) { ev.preventDefault(); fn(el); }
});
document.addEventListener('change', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  if (target.id === 'path-input') { pathDraft = (target as HTMLInputElement).value; pathDirty = true; return; }
  const key = target.dataset.cfg;
  if (!key) return;
  const value = (target as HTMLSelectElement).value;
  const patch: Record<string, unknown> = {};
  if (key === 'intervalMs') patch[key] = Number(value); else patch[key] = value;
  void withBusy(async () => { await api.hostConfig(patch); });
});
document.addEventListener('input', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (target && target.id === 'path-input') { pathDraft = (target as HTMLInputElement).value; pathDirty = true; }
});

async function boot(): Promise<void> {
  await ensureLogin();
  await refresh();
  setInterval(() => { if (!busy && !modalOpen) void refresh(); }, 2600);
}
void boot();
