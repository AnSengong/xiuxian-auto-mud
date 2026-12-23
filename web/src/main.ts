import './style.css';
import { api, getToken, setToken, clearToken } from './api/client.ts';

type Rec = Record<string, unknown>;
interface LogEntry { key: string; kind: 'fact' | 'ai' | 'break' | 'summary'; tag: string; text: string; time: string }

const app = document.getElementById('app')!;
let status: Rec = {};
let ai: Rec = {};
let scarceItems: Rec[] = [];
let logs: LogEntry[] = [];
const seenLogKeys = new Set<string>();
let modalOpen = false;
let bioOpen = false;
let bioFilter: { kind: string; person: string; fromDay: string; toDay: string } = { kind: 'all', person: '', fromDay: '', toDay: '' };
let bioData: Rec = { entries: [], facets: { people: [], periods: [], counts: {} } };
let bioSelected = '';
let bioFact: Rec | null = null;
let summaryOpen = false;
let summaryData: Rec = {};
let bondsOpen = false;
let bondsData: Rec[] = [];
let readingEntry = '';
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
  const [h, a, sc, rs] = await Promise.all([api.hostStatus(), api.aiStatus(), api.scarceList(), api.returnSummary()]);
  if (h.status === 401) {
    clearToken();
    if (await ensureLogin()) return refresh();
    return;
  }
  if (h.ok && h.data) { status = rec(h.data); appendHostLogs(); }
  else if (h.error) { showToast('状态刷新失败：' + h.error, true); }
  if (a.ok && a.data) { ai = rec(a.data); }
  if (sc.ok && sc.data) { scarceItems = arr(sc.data.items).map(rec); }
  if (rs.ok && rs.data) { summaryData = rec(rs.data); }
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

function eventTypeLabel(t: string): string {
  const map: Record<string, string> = {
    ambush: '伏击', discovery: '探索', social: '交涉', trade: '交易', trial: '试炼',
    hazard: '险境', mystery: '异闻', bounty: '悬赏', omen: '预兆', chance: '机缘'
  };
  return map[t] ?? '';
}

function chronicleTag(e: Rec): string {
  const sealed = e.kind === 'letter' && !num(e.opened);
  if (sealed) return '未拆';
  if (e.kind === 'letter') return '书信';
  const et = str(e.event_type);
  if (et === 'reunion') return '重逢';
  if (et === 'scarce_win') return '夺得';
  if (et === 'scarce_loss') return '失利';
  if (et === 'discarded') return '放弃';
  if (et === 'expired') return '散去';
  return '抉择';
}

async function loadBiography(): Promise<void> {
  const r = await api.chronicle(bioFilter);
  if (r.ok && r.data) bioData = rec(r.data);
  else showToast('传记读取失败：' + (r.error ?? 'unknown'), true);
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
    const r = await api.freeResolve(choiceId, el.dataset.event || undefined); const d = rec(r.data);
    if (!r.ok || !d.ok) {
      const msg = d.error === 'stale_context' ? '人事已变，这桩机缘已散，未结算。' : '结算失败：' + (str(d.error) || r.error || 'unknown');
      if (d.error === 'stale_context') pushLog('summary', '机缘失效', msg, `fr-stale:${Date.now()}:${logs.length}`);
      showToast(msg, true);
      return;
    }
    const ruleText = str(d.ruleText);
    if (ruleText) {
      pushLog('fact', '规则事实', ruleText, `fr-rule:${Date.now()}:${logs.length}`);
      const tag = ruleText.includes('留下线索「') ? (ruleText.includes('续查「') ? '因缘延续' : '线索取得')
        : ruleText.includes('到此为止') ? '因缘了结' : '';
      if (tag) pushLog('summary', tag, ruleText.split('；').slice(-1)[0] ?? '', `fr-chain:${Date.now()}:${logs.length}`);
    }
    if (bool(d.aiUsed) && str(d.narration)) pushLog('ai', 'AI 演绎', str(d.narration), `fr-narr:${Date.now()}:${logs.length}`);
  }, 'AI 推演中…'); },
  'free-discard': (el) => { void withBusy(async () => {
    const r=await api.freeDiscard(el.dataset.event || undefined);
    if (rec(r.data).ok) pushLog('summary','托管','已放弃本次奇遇提案。');
    else showToast('这张奇遇已过期，请查看当前决策。',true);
  }); },
  'open-summary': () => {
    summaryOpen = true;
    void api.returnSummary().then(r => { if (r.ok && r.data) summaryData = rec(r.data); render(); });
  },
  'ack-summary': () => {
    void withBusy(async () => {
      const r = await api.returnSummaryAck();
      if (r.ok) { summaryOpen = false; showToast('已记下当前世事进度'); }
      else showToast('标记失败：' + (r.error ?? 'unknown'), true);
    });
  },
  'open-bonds': () => {
    bondsOpen = true;
    void api.bonds().then(r => { if (r.ok && r.data) bondsData = arr(r.data.bonds).map(rec); render(); });
  },
  'open-bio': () => {
    bioOpen = true; bioSelected = ''; bioFact = null;
    void loadBiography().then(() => render());
  },
  'bio-kind': (el) => {
    bioFilter.kind = el.dataset.kind ?? 'all'; bioSelected = ''; bioFact = null;
    void loadBiography().then(() => render());
  },
  'bio-open-letter': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.openLetter(id);
      if (rec(r.data).ok) { bioSelected = id; bioFact = null; await loadBiography(); }
      else showToast('这封信已不在行囊中。', true);
    }, '正在拆信…');
  },
  'bio-select': (el) => {
    const id = el.dataset.id ?? '';
    bioSelected = bioSelected === id ? '' : id;
    bioFact = null;
    render();
  },
  'bio-trace': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void (async () => {
      const r = await api.chronicleFact(id);
      if (r.ok && r.data) bioFact = rec(r.data);
      else showToast('无法追溯该条目事实', true);
      render();
    })();
  },
  'read-entry': el => {
    const id = el.dataset.id ?? '';
    if (readingEntry === id) { readingEntry=''; render(); return; }
    if (el.dataset.sealed !== 'yes') { readingEntry=id; render(); return; }
    void withBusy(async () => {
      const r = await api.openLetter(id);
      if (rec(r.data).ok) readingEntry=id;
      else showToast('这封信已不在行囊中。',true);
    },'正在拆信…');
  },
  'claim': (el) => { const id = Number(el.dataset.id); void withBusy(async () => {
    const r = await api.pendingClaim(id); const d = rec(r.data);
    if (!r.ok || !d.ok) showToast('领取失败：' + (str(d.error) || r.error || 'unknown'), true);
    else pushLog('fact', '待领确认', `已领取待领物品 #${id}。`, `claim:${id}:${Date.now()}`);
  }); },
  'discard': (el) => { const id = Number(el.dataset.id); void withBusy(async () => {
    const r = await api.pendingDiscard(id); if (!r.ok) showToast('放弃失败：' + (r.error ?? ''), true);
    else pushLog('summary', '待领确认', `已放弃待领物品 #${id}。`, `discard:${id}:${Date.now()}`);
  }); },
  'scarce-bid': (el) => {
    const resourceId = el.dataset.id ?? '';
    if (!resourceId) return;
    void withBusy(async () => {
      const r = await api.scarceBid(resourceId);
      const d = rec(r.data);
      if (Array.isArray(d.items)) scarceItems = arr(d.items).map(rec);
      const msg = str(d.message) || str(d.resolutionReason) || str(d.error) || '未完成操作';
      if (r.ok && d.ok) {
        pushLog('fact', '稀缺竞夺', msg, `scarce:${resourceId}:${Date.now()}`);
        showToast(msg);
      } else {
        pushLog('summary', '稀缺裁定', msg, `scarce-miss:${resourceId}:${Date.now()}`);
        showToast(msg, true);
      }
    }, '正在核验归属…');
  },
  'inquire': el => {
    void withBusy(async()=>{
      const r=await api.action({type:'talk',id:el.dataset.id,name:el.dataset.name});
      appendOutcomeEvents(rec(r.data));
    },'正在打听…');
  },
  'greet': el => { const id=el.dataset.id;
    if (id) void withBusy(async () => {
      const r=await api.action({ type:'talk',id });
      appendOutcomeEvents(rec(r.data));
    },'交谈中…');
  },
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
  const offers = rec(host.offers).questOffers;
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

function renderLife(engine:Rec):string {
  const entries=arr(engine.chronicle).map(rec);
  const chain=rec(engine.activeChain);
  const clues=arr(engine.clues).map(rec);
  const inquiry=rec(chain.inquiry);
  const options=Object.entries(rec(engine.aspirations));
  if (!engine.aspirations && !entries.length) return '';
  const gauge=num(engine.gauge), threshold=num(engine.gaugeThreshold), wait=num(engine.cooldownSteps);
  return `<section class="life">
    <div class="section-title">此生所求</div>
    <select aria-label="修仙志向" data-cfg="aspiration">${options.map(([key,label])=>
      `<option value="${esc(key)}" ${engine.aspiration===key?'selected':''}>${esc(str(label))}</option>`).join('')}</select>
    <div class="small muted">志向影响来信和奇遇题材，托管目标决定行动。</div>
    <div class="section-title">世界事件引擎</div>
    <div class="kv"><span class="k">引擎状态</span><span class="${bool(engine.enabled) ? 'ok' : 'muted'}">${bool(engine.enabled) ? '已启用' : '旧模式'}</span></div>
    ${engine.enabled ? `
    <div class="kv"><span>世间机缘</span><span>${wait?'休整 '+wait+' 步':gauge>=threshold?'下一步探寻机缘':gauge+' / '+threshold}</span></div>
    <div class="bar"><i style="width:${pct(gauge,threshold)}%"></i></div>
    <div class="kv"><span class="k">旧池兜底</span><span class="small">${bool(engine.legacyFallbackAvailable) ? '此地可用' : '此地无候选'}</span></div>` : ''}
    ${arr(engine.recentEventTypes).length ? `<div class="chips">${arr(engine.recentEventTypes).slice(0, 6).map(t => `<span class="chip world">${esc(eventTypeLabel(str(t)) || str(t))}</span>`).join('')}</div>` : ''}
    ${chain.title?`<div class="section-title">未了因缘 · ${esc(str(chain.title))}</div>
    <div class="small">已历 ${num(chain.step)} / 3 · ${esc(str(chain.hint))}</div>
    <div class="small muted">续查地点 · ${esc(arr(chain.destinations).join(' 或 '))} · 第 ${num(chain.expire_tick)} 刻前</div>`:''}
    ${inquiry.id?`<button class="btn small" data-act="inquire" data-id="${esc(str(inquiry.id))}" data-name="${esc(str(inquiry.name))}">向药师打听采药客</button>`:''}
    ${clues.length?'<div class="section-title">手中线索</div>'+clues.map(c=>`<div class="small">${esc(str(c.title))} · ${esc(str(c.hint))} · 第 ${num(c.expiresAt)} 刻前</div>`).join(''):''}
    <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;gap:4px"><span>修仙纪 · 尺素</span><span><button class="btn small" data-act="open-bonds">故人与宿敌</button> <button class="btn small" data-act="open-bio">翻阅传记</button></span></div>
    ${entries.length ? `<div class="life-list">${entries.map(e=>{
      const sealed=e.kind==='letter' && !num(e.opened);
      const selected=readingEntry===e.id;
      return `<button class="life-row ${sealed?'sealed':''}" data-act="read-entry" data-id="${esc(str(e.id))}" data-sealed="${sealed?'yes':'no'}" aria-expanded="${selected}">
        <small>第 ${num(e.day)} 日 · ${chronicleTag(e)}</small>
        <strong>${esc(str(e.title))}</strong></button>
        ${selected && !sealed ? `<article class="letter">${esc(str(e.body))}</article>` : ''}`;
    }).join('')}</div>` : '<p class="small muted">拍板后的经历会记在这里。与人结交后，异地歇息或静修时可能收到故人来信。</p>'}
  </section>`;
}

function renderScarce(): string {
  if (!scarceItems.length) return '';
  return `<section class="scarce">
    <div class="section-title">稀缺机缘 · 争锋</div>
    ${scarceItems.slice(0, 4).map(it => {
      const open = it.status === 'open';
      const claimed = it.status === 'claimed';
      const mine = rec(it.myClaim);
      const mineLabel = mine.status === 'won' ? '已夺得' : mine.status === 'lost' ? '竞夺失利' : mine.status === 'missed' ? '来迟错过' : mine.status === 'pending' ? '已报名待裁定' : '';
      const modeLabel = it.mode === 'instant' ? '先到先得' : '竞夺裁定';
      const btn = open && !mine.status
        ? `<button class="btn small ${bool(it.isAtLocation) ? 'good' : ''}" data-act="scarce-bid" data-id="${esc(str(it.resourceId))}" ${bool(it.isAtLocation) ? '' : 'disabled'}>${bool(it.isAtLocation) ? (it.mode === 'instant' ? '先手夺取' : '参与竞夺') : `需至${esc(str(it.locName))}`}</button>`
        : '';
      return `<div class="scarce-card ${open ? '' : 'closed'}">
        <div class="kv"><strong>${esc(str(it.title))}</strong><span class="chip ${open ? 'world' : claimed ? 'fact' : 'host'}">${open ? modeLabel : claimed ? '已归属' : '已过期'}</span></div>
        <div class="small muted">${esc(str(it.locName))} · ${esc(str(it.rewardSummary))}${open ? ` · 截止第 ${num(it.expiresTick)} 刻 · ${num(it.bidCount)} 人参与` : ''}</div>
        ${mineLabel ? `<div class="small ${mine.status === 'won' ? 'ok' : 'warn'}">${esc(mineLabel)}</div>` : ''}
        ${!open && str(it.resolutionReason) ? `<div class="small">${esc(str(it.resolutionReason))}</div>` : ''}
        ${!bool(it.isWinner) && str(it.fallbackHint) ? `<div class="small muted">替代去处 · ${esc(str(it.fallbackLocName))}：${esc(str(it.fallbackHint))}</div>` : ''}
        ${btn ? `<div style="margin-top:4px">${btn}</div>` : ''}
      </div>`;
    }).join('')}
  </section>`;
}

function renderRight(host: Rec, ai: Rec): string {
  const cfg = rec(host.config);
  const policy = rec(host.autoPolicy);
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
    ${renderLife(rec(host.worldEngine))}
    ${renderScarce()}
    <div class="section-title">托管状态</div>
    <div class="kv"><span class="k">状态</span><span>${stateLabel}</span></div>
    <div class="kv"><span class="k">步数</span><span>${num(host.steps)}</span></div>
    <div class="kv"><span class="k">策略</span><span>${esc(str(cfg.strategy, 'travel'))}</span></div>
    <div class="kv"><span class="k">节奏</span><span>${num(cfg.intervalMs, 1500)} ms</span></div>
    <div class="kv"><span class="k">详略</span><span>${esc(str(cfg.verbosity, 'brief'))}</span></div>
    <div class="section-title">托管授权边界</div>
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeRetreat" ${bool(policy.allowSafeRetreat) ? 'checked' : ''} /> 允许低风险抽身退开</label>
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeObserve" ${bool(policy.allowSafeObserve) ? 'checked' : ''} /> 允许无检定小收益/线索</label>
    <label class="policy-row"><input type="checkbox" data-policy="allowSafeClaim" ${bool(policy.allowSafeClaim) ? 'checked' : ''} /> 允许领取普通待领物</label>
    <div class="small muted">拜师、战斗、结仇、事件链、灵力气血消耗与唯一物品永远强制确认。</div>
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
    const aspChoice = rec(pendingFree.aspirationChoice);
    const source=rec(pendingFree.source);
    const label=source.mode==='chain'?'旧事再起':source.mode==='opportunity'?'当地变故':source.mode==='ambient'?'偶然相遇':'随机奇遇';
    const typeLabel = eventTypeLabel(str(pendingFree.event_type));
    const people = arr(pendingFree.involvedPeople).map(x => str(x)).filter(Boolean);
    const toneMap: Record<string, string> = { cold: '清冷', eerie: '诡谲', warm: '温煦', tense: '紧绷', strange: '奇异', grand: '阔大' };
    const toneLabel = toneMap[str(pendingFree.tone)] ?? '';
    const eventId=esc(str(pendingFree.event_id));
    cards.push(`<div class="dock-card">
      <div class="chips" style="margin-bottom:4px">
        <span class="chip world">${bool(pendingFree.schema_version === 2) ? 'AI 世界事件' : 'AI 提案'}</span>
        ${typeLabel ? `<span class="chip">${esc(typeLabel)}</span>` : ''}
        ${toneLabel ? `<span class="chip">${esc(toneLabel)}</span>` : ''}
        <span class="chip host">${label}</span>
      </div>
      <h4>${esc(str(pendingFree.title))}</h4>
      ${str(host.confirmReason) ? `<div class="small warn">须本人确认 · ${esc(str(host.confirmReason))}</div>` : ''}
      ${source.summary?`<div class="muted small">缘由 · ${esc(str(source.summary))}</div>`:''}
      ${people.length?`<div class="muted small">涉事人物 · ${esc(people.join('、'))}</div>`:''}
      <p>${esc(str(pendingFree.narrative))}</p>
      <div class="choice-grid">${choices.map(c => {
        const chk = c.check_req === null || c.check_req === undefined ? '无检定' : `检定 ${esc(str(rec(c.check_req).attr))} DC ${num(rec(c.check_req).dc)}`;
        const effects = (Array.isArray(c.effects)?c.effects:[c.outcome]).map(rec).map(mag=>{ 
          const names:Record<string,string>={cult_gain:'修为',stones_gain:'灵石',mp_cost:'耗灵力',hp_damage:'受伤',item_roll:'寻物',
            rumor_add:'公开口信',retreat:'退避',status_add:str(mag.target),relation_delta:c.intent_tag==='threaten'?'交恶':'结交',
            trigger_battle:'交战',clue_add:'记下线索',start_chain:'追查后续'};
          return esc(names[str(mag.type)]??'未知')+(['retreat','trigger_battle','start_chain','clue_add','rumor_add'].includes(str(mag.type))?'':'（'+(mag.magnitude==='small'?'小':mag.magnitude==='medium'?'中':'大')+'）');
        }).join('、');
        return `<button class="choice" data-act="free-choice" data-event="${eventId}" data-choice="${esc(str(c.id))}">
          <span class="label">${esc(str(c.id))} · ${esc(str(c.label))}</span>
          <span class="hint">风险 ${({low:'低',medium:'中',high:'高'} as Record<string,string>)[str(c.risk_level)]??'未知'} · ${esc(str(c.cost_hint))} · ${chk} · ${effects}</span></button>`;
      }).join('')}
        ${Object.keys(aspChoice).length ? (() => {
          const req = rec(aspChoice.check_req);
          const effects = arr(aspChoice.effects).map(rec).map(mag => {
            const names: Record<string, string> = {
              cult_gain: '修为', stones_gain: '灵石', mp_cost: '耗灵力', item_roll: '寻物',
              relation_delta: '结交', clue_add: '记下线索'
            };
            return esc(names[str(mag.type)] ?? '未知') + (str(mag.type) === 'clue_add' ? '' : '（' + (mag.magnitude === 'medium' ? '中' : '小') + '）');
          }).join('、');
          return `<button class="choice asp-choice" data-act="free-choice" data-event="${eventId}" data-choice="ASP">
            <span class="label"><span class="chip fact">志向 · ${esc(str(aspChoice.aspirationLabel))}</span> ${esc(str(aspChoice.label))}</span>
            <span class="hint">检定 ${esc(str(req.attr))} DC ${num(req.dc)}（契合 +${num(aspChoice.checkBonus)}） · ${esc(str(aspChoice.cost_hint))} · ${effects}</span></button>`;
        })() : ''}
      </div>
      <div style="margin-top:8px"><button class="btn small" data-act="free-discard" data-event="${eventId}">先不理会（放弃提案）</button></div>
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
  const greetings = arr(snap.npcs).map(rec).filter(n=>!n.restLabel).map(n=>
    `<button class="btn small" data-act="greet" data-id="${esc(str(n.id))}">${esc(str(n.name))}</button>`).join('');
  const exitHtml = exits.map(([dir, dest]) => `<button class="btn small" data-act="exit" data-dir="${dir}">${dirName[dir] ?? dir}行 · ${esc(dest)}</button>`).join('');
  return `<section class="dock">
    ${cards.join('')}
    ${!cards.length && greetings ? `<div class="quick-row"><span class="muted small">交谈：</span>${greetings}</div>` : ''}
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

function renderBioModal(): string {
  if (!bioOpen) return '';
  const entries = arr(bioData.entries).map(rec);
  const facets = rec(bioData.facets);
  const counts = rec(facets.counts);
  const people = arr(facets.people).map(rec);
  const periods = arr(facets.periods).map(rec);
  const tabs: Array<[string, string]> = [
    ['all', '全部'], ['decision', '抉择'], ['letter', '书信'],
    ['reunion', '重逢'], ['scarce', '争锋'], ['missed', '错过与放弃']
  ];
  const tracedFact = bioFact ? rec(bioFact.fact) : null;
  const tracedSealed = bioFact ? bool(bioFact.sealed) : false;
  return `<div class="modal-mask" data-mask="bio">
    <div class="modal bio-modal">
      <h2>修仙纪 · 人生传记</h2>
      <div class="chips" style="margin-bottom:8px">${tabs.map(([k, label]) =>
        `<button class="btn small ${bioFilter.kind === k ? 'primary' : ''}" data-act="bio-kind" data-kind="${k}">${label}（${num(counts[k])}）</button>`).join('')}</div>
      <div class="bio-filters">
        <label class="small">关联人物
          <select data-bio-filter="person">
            <option value="">全部人物</option>
            ${people.map(p => `<option value="${esc(str(p.id))}" ${bioFilter.person === str(p.id) ? 'selected' : ''}>${esc(str(p.name))}（${num(p.count)}）</option>`).join('')}
          </select>
        </label>
        <label class="small">起始日
          <select data-bio-filter="fromDay">
            <option value="">不限</option>
            ${periods.map(p => `<option value="${num(p.day)}" ${bioFilter.fromDay === String(num(p.day)) ? 'selected' : ''}>第 ${num(p.day)} 日</option>`).join('')}
          </select>
        </label>
        <label class="small">截止日
          <select data-bio-filter="toDay">
            <option value="">不限</option>
            ${periods.map(p => `<option value="${num(p.day)}" ${bioFilter.toDay === String(num(p.day)) ? 'selected' : ''}>第 ${num(p.day)} 日</option>`).join('')}
          </select>
        </label>
      </div>
      <div class="bio-list">
        ${entries.length ? entries.map(e => {
          const id = str(e.id);
          const sealed = e.kind === 'letter' && !num(e.opened);
          const selected = bioSelected === id;
          return `<div class="bio-item ${sealed ? 'sealed' : ''}">
            <button class="life-row ${sealed ? 'sealed' : ''}" data-act="${sealed ? 'bio-open-letter' : 'bio-select'}" data-id="${esc(id)}" aria-expanded="${selected}">
              <small>第 ${num(e.day)} 日 · 刻 ${num(e.tick)} · ${chronicleTag(e)}${str(e.personName) ? ' · ' + esc(str(e.personName)) : ''}</small>
              <strong>${esc(str(e.title))}</strong>
            </button>
            ${selected && !sealed ? `<article class="letter">${esc(str(e.body))}
              <div style="margin-top:8px"><button class="btn small" data-act="bio-trace" data-id="${esc(id)}">追溯原始事实</button></div>
              ${bioFact && rec(bioFact.entry).id === id ? (tracedSealed
                ? '<div class="small muted" style="margin-top:6px">此信未拆封。</div>'
                : tracedFact && num(tracedFact.id) > 0
                  ? `<div class="bio-fact"><b>权威事实 #${num(tracedFact.id)}</b> · 第 ${num(tracedFact.tick)} 刻${str(tracedFact.locName) ? ' · ' + esc(str(tracedFact.locName)) : ''}${tracedFact.causeEventId ? ` · 溯源 #${num(tracedFact.causeEventId)}` : ''}<div>${esc(str(tracedFact.text))}</div></div>`
                  : '<div class="small muted" style="margin-top:6px">未找到对应公开或本人原始事实。</div>') : ''}
            </article>` : ''}
          </div>`;
        }).join('') : '<p class="small muted">当前筛选条件下暂无记录。</p>'}
      </div>
      <div class="foot"><button class="btn" data-act="close-bio">关闭</button></div>
    </div>
  </div>`;
}

function renderSummaryModal(): string {
  if (!summaryOpen) return '';
  const pending = rec(summaryData.pending);
  const sealed = arr(summaryData.sealedLetters).map(rec);
  const changes = arr(summaryData.worldChanges).map(rec);
  const chron = arr(summaryData.chronicleUpdates).map(rec);
  const scarce = arr(summaryData.scarceUpdates).map(rec);
  const paused = bool(summaryData.worldPaused);
  const span = paused
    ? `世界时钟未推进（当前第 ${num(summaryData.worldDay)} 日 · 刻 ${num(summaryData.worldTick)}），未补造任何年月。`
    : `距上次查阅已过 ${num(summaryData.elapsedTicks)} 刻（第 ${num(summaryData.lastSeenDay)} 日 → 第 ${num(summaryData.worldDay)} 日）。`;
  return `<div class="modal-mask" data-mask="summary">
    <div class="modal bio-modal">
      <h2>久别归来 · 世事摘要</h2>
      <div class="bio-fact" style="margin-top:0;margin-bottom:10px">${esc(span)}</div>
      <div class="section-title">当前待办</div>
      <div class="small" style="margin-bottom:8px">
        ${sealed.length ? `<div>未拆来信：${sealed.map(x => esc(str(x.title))).join('、')}</div>` : ''}
        ${str(pending.freeEncounterTitle) ? `<div>待决奇遇：${esc(str(pending.freeEncounterTitle))}</div>` : ''}
        ${str(pending.activeChainTitle) ? `<div>未了因缘：${esc(str(pending.activeChainTitle))}（${num(pending.activeChainStep)} / 3 · 第 ${num(pending.activeChainExpireTick)} 刻前）</div>` : ''}
        ${num(pending.pendingRewardCount) > 0 ? `<div>待领战利品：${num(pending.pendingRewardCount)} 件</div>` : ''}
        ${num(pending.openScarceBidCount) > 0 ? `<div>已报名待裁定争锋：${num(pending.openScarceBidCount)} 处</div>` : ''}
        ${!sealed.length && !str(pending.freeEncounterTitle) && !str(pending.activeChainTitle) && !num(pending.pendingRewardCount) && !num(pending.openScarceBidCount) ? '<span class="muted">暂无待处理事项。</span>' : ''}
      </div>
      ${changes.length ? `<div class="section-title">期间世事（仅本人亲历与公开）</div>${changes.map(c => `<div class="item-row"><span>${str(c.locName) ? `【${esc(str(c.locName))}】` : ''}${esc(str(c.text))}</span><span class="muted small">刻 ${num(c.tick)}</span></div>`).join('')}` : ''}
      ${scarce.length ? `<div class="section-title">期间稀缺争锋结果</div>${scarce.map(s => `<div class="item-row"><span>${esc(str(s.title))}（${s.claimStatus === 'won' ? '已夺得' : '已错过'}）· ${esc(str(s.reason))}${s.claimStatus !== 'won' ? `；可往${esc(str(s.fallbackLocName))}` : ''}</span></div>`).join('')}` : ''}
      ${chron.length ? `<div class="section-title">期间新记修仙纪</div>${chron.map(c => `<div class="item-row"><span>${esc(str(c.title))}</span><span class="muted small">第 ${num(c.day)} 日</span></div>`).join('')}` : ''}
      <div class="foot">
        <button class="btn" data-act="close-summary">关闭</button>
        <button class="btn primary" data-act="ack-summary">已知悉（记下此刻）</button>
      </div>
    </div>
  </div>`;
}

function renderBondsModal(): string {
  if (!bondsOpen) return '';
  return `<div class="modal-mask" data-mask="bonds">
    <div class="modal bio-modal">
      <h2>故人与宿敌</h2>
      <div class="bio-list">
        ${bondsData.length ? bondsData.map(b => {
          const hist = arr(b.history).map(rec);
          const tier = str(b.bondTier);
          const chipCls = tier === 'sworn' || tier === 'close' ? 'good' : tier === 'rival' || tier === 'nemesis' ? 'bad' : 'host';
          const lifeText = b.lifeStatus === 'dead' ? '已故' : bool(b.departed) ? '已离场' : bool(b.isHere) ? '此刻在场' : `身处${str(b.locName)}`;
          return `<div class="bio-item" style="padding:8px 10px">
            <div class="kv"><span><strong>${esc(str(b.npcName))}</strong> <span class="chip ${chipCls}">${esc(str(b.bondLabel))}</span></span><span class="small muted">${esc(lifeText)} · 交情 ${num(b.score)}</span></div>
            ${hist.length ? hist.map(h => `<div class="small muted" style="margin-top:3px">第 ${num(h.day)} 日 · ${esc(str(h.kindLabel))}（${num(h.delta) >= 0 ? '+' : ''}${num(h.delta)}）· ${esc(str(h.reason))} · 事实 #${num(h.factEventId)}</div>`).join('') : '<div class="small muted" style="margin-top:3px">暂无明细台账。</div>'}
          </div>`;
        }).join('') : '<p class="small muted" style="padding:10px">尚未与人结下深交或恩怨。</p>'}
      </div>
      <div class="foot"><button class="btn" data-act="close-bonds">关闭</button></div>
    </div>
  </div>`;
}

function render(): void {
  const panes = '.sidebar, .life-list';
  const scroll = Array.from(app.querySelectorAll(panes), el=>el.scrollTop);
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
        <button class="btn" data-act="open-summary">久别摘要${num(summaryData.badgeCount) > 0 ? `（${num(summaryData.badgeCount)}）` : ''}</button>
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
    ${renderBioModal()}
    ${renderSummaryModal()}
    ${renderBondsModal()}
    ${toastMsg ? `<div class="toast ${toastBad ? 'bad' : ''}">${esc(toastMsg)}</div>` : ''}
  `;
  app.querySelectorAll(panes).forEach((el,i)=>{ el.scrollTop=scroll[i] ?? 0; });
  const nav = document.getElementById('narrative');
  if (nav) nav.scrollTop = nav.scrollHeight;
}

/* ================= 事件绑定 ================= */
document.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  if (target.dataset.mask === '1') { modalOpen = false; render(); return; }
  if (target.dataset.mask === 'bio') { bioOpen = false; render(); return; }
  if (target.dataset.mask === 'summary') { summaryOpen = false; render(); return; }
  if (target.dataset.mask === 'bonds') { bondsOpen = false; render(); return; }
  const el = target.closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act ?? '';
  if (act === 'close-modal') { modalOpen = false; render(); return; }
  if (act === 'close-bio') { bioOpen = false; render(); return; }
  if (act === 'close-summary') { summaryOpen = false; render(); return; }
  if (act === 'close-bonds') { bondsOpen = false; render(); return; }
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
  const bioKey = target.dataset.bioFilter as keyof typeof bioFilter | undefined;
  if (bioKey) {
    bioFilter[bioKey] = (target as HTMLSelectElement).value;
    bioSelected = ''; bioFact = null;
    void loadBiography().then(() => render());
    return;
  }
  const policyKey = target.dataset.policy;
  if (policyKey) {
    const checked = (target as HTMLInputElement).checked;
    void withBusy(async () => { await api.hostConfig({ autoPolicy: { [policyKey]: checked } }); });
    return;
  }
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
  setInterval(() => { if (!busy && !modalOpen && !bioOpen && !summaryOpen && !bondsOpen && document.activeElement?.tagName !== 'SELECT') void refresh(); }, 2600);
}
void boot();
