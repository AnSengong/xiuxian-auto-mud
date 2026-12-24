import './style.css';
import { api, getToken, setToken, clearToken } from './api/client.ts';
import {
  state, rec, arr, str, num, bool, esc,
  pushLog, resetLogs, isAnyModalOpen, type Rec, type SettingsTab
} from './state.ts';
import {
  DEFAULT_ROUTE_LOCS, extractRuleBadges, locNameOf, pauseReasonLabel
} from './i18n.ts';
import { renderTopbarHtml } from './panels/topbar.ts';
import { renderLeftHtml } from './panels/left.ts';
import { renderSceneCardHtml } from './panels/scene-card.ts';
import { isNarrativeNearBottom, syncNarrativeDom } from './panels/narrative.ts';
import { renderDockHtml } from './panels/dock.ts';
import { renderRightHtml } from './panels/right.ts';
import { renderSettingsModalHtml } from './modals/settings.ts';
import { renderBioModalHtml } from './modals/biography.ts';
import { renderSummaryModalHtml } from './modals/return-summary.ts';
import { renderBondsModalHtml } from './modals/bonds.ts';

const app = document.getElementById('app')!;
const lastSlotHtml = new Map<string, string>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;

const QUIET_RE = /没有发现可带走的东西|四下无事，继续前行|一切如常，且继续前行|暂无新发现/;

function mountShell(): void {
  app.innerHTML = `
    <div id="slot-topbar"></div>
    <div class="workspace">
      <div id="slot-left" class="slot-col"></div>
      <main class="main-col">
        <div id="slot-scene"></div>
        <section class="panel narrative-panel">
          <div class="section-title narrative-head">
            <span>游历纪实</span>
            <span class="small muted">奇遇卡片可展开核对原始规则事实</span>
          </div>
          <div class="narrative" id="narrative"></div>
          <button id="jump-bottom" class="jump-bottom" type="button" hidden>有新游历动态 ↓</button>
        </section>
      </main>
      <div id="slot-right" class="slot-col"></div>
    </div>
    <div id="slot-dock"></div>
    <div id="slot-modal"></div>
    <div id="slot-toast"></div>
  `;

  const nav = document.getElementById('narrative');
  const jumpBtn = document.getElementById('jump-bottom');
  if (nav && jumpBtn) {
    nav.addEventListener('scroll', () => {
      if (isNarrativeNearBottom(nav)) {
        state.hasUnreadLogs = false;
        jumpBtn.hidden = true;
      }
    });
    jumpBtn.addEventListener('click', () => {
      nav.scrollTop = nav.scrollHeight;
      state.hasUnreadLogs = false;
      jumpBtn.hidden = true;
    });
  }
}

function patchSlot(id: string, html: string, preserveSidebarScroll = false): void {
  if (lastSlotHtml.get(id) === html) return;
  const el = document.getElementById(id);
  if (!el) return;
  let scrollTop = 0;
  let lifeScroll = 0;
  if (preserveSidebarScroll) {
    const sb = el.querySelector('.sidebar');
    if (sb) scrollTop = sb.scrollTop;
    const lf = el.querySelector('.life-list');
    if (lf) lifeScroll = lf.scrollTop;
  }
  el.innerHTML = html;
  lastSlotHtml.set(id, html);
  if (preserveSidebarScroll) {
    const sb = el.querySelector('.sidebar');
    if (sb) sb.scrollTop = scrollTop;
    const lf = el.querySelector('.life-list');
    if (lf) lf.scrollTop = lifeScroll;
  }
}

function renderToast(): void {
  const html = state.toastMsg
    ? `<div class="toast ${state.toastBad ? 'bad' : ''}">${esc(state.toastMsg)}</div>`
    : '';
  patchSlot('slot-toast', html);
}

function renderModals(): void {
  const html = renderSettingsModalHtml()
    + renderBioModalHtml()
    + renderSummaryModalHtml()
    + renderBondsModalHtml();
  patchSlot('slot-modal', html);
}

function renderAll(forceDock = false): void {
  patchSlot('slot-topbar', renderTopbarHtml());
  patchSlot('slot-left', renderLeftHtml(), true);
  patchSlot('slot-scene', renderSceneCardHtml());
  patchSlot('slot-right', renderRightHtml(), true);

  const activeEl = document.activeElement;
  const typingInDock = !forceDock && activeEl instanceof HTMLElement &&
    (activeEl.id === 'talk-input' || activeEl.id === 'talk-target');
  if (!typingInDock) {
    patchSlot('slot-dock', renderDockHtml());
  }

  const nav = document.getElementById('narrative');
  const jumpBtn = document.getElementById('jump-bottom');
  if (nav) syncNarrativeDom(nav, jumpBtn);

  renderModals();
  renderToast();
}

function showToast(msg: string, bad = false): void {
  state.toastMsg = msg;
  state.toastBad = bad;
  renderToast();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toastMsg = '';
    renderToast();
  }, 2600);
}

function formatHostBreakText(raw: string): string {
  const m = raw.match(/^托管暂停：([a-z_]+)$/);
  if (m) return `托管暂停：${pauseReasonLabel(m[1]!)}`;
  return raw;
}

function appendHostLogs(): void {
  const snap = rec(state.status.snapshot);
  const pid = str(rec(snap.player).id, getToken().slice(0, 8));
  for (const raw of arr(state.status.logs)) {
    const l = rec(raw);
    const kind = str(l.kind, 'fact');
    const text = formatHostBreakText(str(l.text, ''));
    if (!text) continue;
    const key = `${pid}:hl:${num(l.id)}:${num(l.tick)}`;
    if (kind === 'break') {
      pushLog({ key, kind: 'break', tag: '待决节点', text, compact: true });
    } else if (kind === 'thought') {
      pushLog({ key, kind: 'ai', tag: '起心动念', text, compact: true });
    } else if (kind === 'note') {
      pushLog({
        key,
        kind: 'ai',
        tag: '途中手记',
        text,
        ...(str(l.ruleFact) ? { ruleFact: str(l.ruleFact) } : {})
      });
    } else if (QUIET_RE.test(text)) {
      pushLog({ key, kind: 'ambient', tag: '游历', text, compact: true });
    } else if (kind === 'summary') {
      pushLog({ key, kind: 'summary', tag: '游历', text, compact: text.length < 40 });
    } else {
      pushLog({ key, kind: bool(l.ai) ? 'ai' : 'fact', tag: bool(l.ai) ? '机缘浮现' : '行历', text });
    }
  }
}

function appendOutcomeEvents(data: Rec): void {
  const evs = arr(data.events).map(rec);
  const snap = rec(state.status.snapshot);
  const pid = str(rec(snap.player).id, 'p');
  for (const e of evs) {
    const text = str(e.text, '');
    if (!text) continue;
    const t = str(e.t, 'sys');
    const id = num(e.id, 0);
    const key = id > 0 ? `${pid}:ev:${id}` : `${pid}:act:${state.logs.length}:${text.slice(0, 24)}`;
    if (QUIET_RE.test(text)) {
      pushLog({ key, kind: 'ambient', tag: '行历', text, compact: true });
    } else if (t === 'say' || t === 'chat') {
      pushLog({ key, kind: 'dialogue', tag: t === 'say' ? '人物交谈' : '附近话语', text });
    } else if (t === 'epic') {
      pushLog({ key, kind: 'encounter', tag: '奇遇记事', text });
    } else if (t === 'move') {
      pushLog({ key, kind: 'ambient', tag: '行脚', text, compact: true });
    } else {
      pushLog({ key, kind: 'fact', tag: '行历', text, compact: t === 'sys' && text.length < 44 });
    }
  }
  if (data.worldEventTriggered === true) {
    showToast('机缘已满，正在感应此地异动…');
    window.setTimeout(() => {
      if (!document.hidden && !state.busy) void refresh(false);
    }, 900);
  }
}

async function hydrateHistory(playerId: string): Promise<void> {
  if (!playerId || state.historyHydratedFor === playerId) return;
  state.historyHydratedFor = playerId;
  const r = await api.eventsSelf();
  if (!r.ok || !r.data) return;
  const raw = arr(r.data.events).map(rec);
  // 服务端按时间正序或倒序，按 id 升序排列取最近 35 条恢复上下文
  const sorted = [...raw].sort((a, b) => num(a.id) - num(b.id)).slice(-35);
  for (const e of sorted) {
    const text = str(e.text, '');
    if (!text) continue;
    const id = num(e.id);
    const t = str(e.t, 'sys');
    const key = id > 0 ? `${playerId}:ev:${id}` : `${playerId}:hist:${text.slice(0, 28)}`;
    const tag = t === 'say' ? '人物交谈' : t === 'epic' ? '往日奇遇' : t === 'move' ? '行脚' : '往日行历';
    pushLog({
      key,
      kind: t === 'say' ? 'dialogue' : t === 'epic' ? 'encounter' : t === 'move' || QUIET_RE.test(text) ? 'ambient' : 'fact',
      tag,
      text,
      time: num(e.tick) > 0 ? `刻 ${num(e.tick)}` : '往日',
      compact: t === 'move' || QUIET_RE.test(text)
    });
  }
}

async function ensureLogin(): Promise<boolean> {
  if (getToken()) return true;
  const r = await api.guest();
  const token = str(rec(r.data).token);
  if (!r.ok || !token) {
    showToast('入世失败：' + (r.error ?? 'unknown'), true);
    return false;
  }
  setToken(token);
  const player = rec(rec(r.data).player);
  const rawLoc = str(player.loc, 'jiushi');
  const locLabel = str(player.locName) || locNameOf(rawLoc, '悦来酒肆');
  pushLog({
    key: 'welcome:' + token,
    kind: 'summary',
    tag: '初入仙途',
    text: `新角色「${str(player.name, '无名')}」醒在${locLabel}。`
  });
  return true;
}

async function fetchAiStatus(): Promise<void> {
  const a = await api.aiStatus();
  if (a.ok && a.data) state.ai = rec(a.data);
}

async function refresh(includeAi = false): Promise<void> {
  if (!getToken()) {
    if (!(await ensureLogin())) { renderAll(); return; }
  }
  const tasks: [
    ReturnType<typeof api.hostStatus>,
    ReturnType<typeof api.scarceList>,
    ReturnType<typeof api.returnSummary>,
    ReturnType<typeof api.aiStatus> | Promise<null>
  ] = [
    api.hostStatus(),
    api.scarceList(),
    api.returnSummary(),
    includeAi ? api.aiStatus() : Promise.resolve(null)
  ];
  const [h, sc, rs, a] = await Promise.all(tasks);

  if (h.status === 401) {
    clearToken();
    resetLogs();
    if (await ensureLogin()) return refresh(true);
    return;
  }

  if (h.ok && h.data) {
    state.consecutiveNetErrors = 0;
    state.status = rec(h.data);
    const pid = str(rec(rec(state.status.snapshot).player).id);
    if (pid && state.historyHydratedFor !== pid) {
      await hydrateHistory(pid);
    }
    appendHostLogs();
    const cfg = rec(state.status.config);
    if (!state.routeDirty) {
      state.routeDraft = arr(cfg.path).map(x => str(x)).filter(Boolean);
    }
  } else if (h.error) {
    state.consecutiveNetErrors++;
    if (state.consecutiveNetErrors === 1 || state.consecutiveNetErrors % 5 === 0) {
      showToast('状态同步暂缓：' + h.error, true);
    }
  }

  if (sc.ok && sc.data) state.scarceItems = arr(sc.data.items).map(rec);
  if (rs.ok && rs.data) state.summaryData = rec(rs.data);
  if (a && a.ok && a.data) state.ai = rec(a.data);

  renderAll();
}

async function loadBiography(): Promise<void> {
  const r = await api.chronicle(state.bioFilter);
  if (r.ok && r.data) state.bioData = rec(r.data);
  else showToast('读取传记失败：' + (r.error ?? 'unknown'), true);
}

async function withBusy(fn: () => Promise<void>, label = '处理中…', forceDock = true): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  state.busyText = label;
  renderAll(forceDock);
  try {
    await fn();
  } finally {
    state.busy = false;
    state.busyText = '处理中…';
    await refresh(false);
    renderAll(true);
  }
}

/* ================= 交互分发 ================= */
const handlers: Record<string, (el: HTMLElement) => void> = {
  'host-start': () => {
    void withBusy(async () => {
      const cfg = rec(state.status.config);
      const r = await api.hostStart({
        strategy: str(cfg.strategy, 'travel'),
        intervalMs: num(cfg.intervalMs, 1500),
        verbosity: str(cfg.verbosity, 'brief')
      });
      if (!r.ok) showToast('启动失败：' + (r.error ?? 'unknown'), true);
      else pushLog({ key: `hs:${Date.now()}`, kind: 'summary', tag: '托管', text: '已开启自动游历。', compact: true });
    });
  },
  'host-pause': () => {
    void withBusy(async () => {
      await api.hostPause();
      pushLog({ key: `hp:${Date.now()}`, kind: 'summary', tag: '托管', text: '已暂停自动游历。', compact: true });
    });
  },
  'host-step': () => {
    void withBusy(async () => {
      const r = await api.hostStep();
      const d = rec(r.data);
      if (d.paused) showToast('遇到待决事项：' + pauseReasonLabel(str(d.pauseReason)), true);
    }, '游历推演中…');
  },
  'verbosity': (el) => {
    void withBusy(async () => {
      await api.hostConfig({ verbosity: el.dataset.value ?? 'brief' });
      showToast('行文详略已更新');
    });
  },
  'open-settings': () => {
    state.settingsOpen = true;
    state.confirmRestart = false;
    renderModals();
    void fetchAiStatus().then(() => renderModals());
  },
  'close-settings': () => {
    state.settingsOpen = false;
    state.confirmRestart = false;
    renderModals();
  },
  'settings-tab': (el) => {
    const tab = (el.dataset.tab ?? 'model') as SettingsTab;
    state.settingsTab = tab;
    state.confirmRestart = false;
    renderModals();
    if (tab === 'monitor') void fetchAiStatus().then(() => renderModals());
  },
  'refresh-ai': () => {
    void fetchAiStatus().then(() => { renderModals(); showToast('监控数据已刷新'); });
  },
  'save-ai': () => {
    void withBusy(async () => {
      const ep = (document.getElementById('cfg-endpoint') as HTMLInputElement | null)?.value.trim() ?? '';
      const key = (document.getElementById('cfg-key') as HTMLInputElement | null)?.value.trim() ?? '';
      const model = (document.getElementById('cfg-model') as HTMLInputElement | null)?.value.trim() ?? '';
      const patch: Record<string, unknown> = {};
      if (ep) patch.endpoint = ep;
      if (key) patch.apiKey = key;
      if (model) patch.model = model;
      if (!Object.keys(patch).length) { showToast('未填写任何需要更新的模型项', true); return; }
      const r = await api.aiConfig(patch);
      if (!r.ok) showToast('保存失败：' + (r.error ?? ''), true);
      else { await fetchAiStatus(); state.settingsOpen = false; showToast('模型设置已保存（下次调用生效）'); }
    });
  },
  'restart-ask': () => { state.confirmRestart = true; renderModals(); },
  'restart-cancel': () => { state.confirmRestart = false; renderModals(); },
  'restart-confirm': () => {
    void withBusy(async () => {
      clearToken();
      resetLogs();
      state.settingsOpen = false;
      state.confirmRestart = false;
      state.talkTargetId = '';
      state.talkDraft = '';
      state.readingEntry = '';
      state.routeDirty = false;
      lastSlotHtml.clear();
      await ensureLogin();
      await fetchAiStatus();
      showToast('已重新入世');
    }, '重开一世中…');
  },
  'toggle-route': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    const cur = [...(state.routeDraft.length ? state.routeDraft : arr(rec(state.status.config).path).map(x => str(x)).filter(Boolean))];
    const idx = cur.indexOf(loc);
    if (idx !== -1) cur.splice(idx, 1);
    else cur.push(loc);
    state.routeDraft = cur;
    state.routeDirty = true;
    patchSlot('slot-right', renderRightHtml(), true);
  },
  'reset-route': () => {
    state.routeDraft = [...DEFAULT_ROUTE_LOCS];
    state.routeDirty = true;
    patchSlot('slot-right', renderRightHtml(), true);
  },
  'apply-path': () => {
    if (!state.routeDraft.length) { showToast('请至少选择 1 处地界', true); return; }
    void withBusy(async () => {
      const r = await api.hostConfig({ path: state.routeDraft });
      if (!r.ok) showToast('路线保存失败：' + (r.error ?? ''), true);
      else { state.routeDirty = false; showToast('游历路线已更新'); }
    });
  },
  'free-choice': (el) => {
    const choiceId = el.dataset.choice ?? '';
    const eventId = el.dataset.event || undefined;
    const pendingTitle = str(rec(state.status.pendingFree).title, '世界奇遇');
    void withBusy(async () => {
      const r = await api.freeResolve(choiceId, eventId);
      const d = rec(r.data);
      if (!r.ok || !d.ok) {
        const msg = d.error === 'stale_context'
          ? '人事已变，这桩机缘已散，未结算。'
          : '结算失败：' + (str(d.error) || r.error || 'unknown');
        if (d.error === 'stale_context') {
          pushLog({ key: `fr-stale:${Date.now()}`, kind: 'summary', tag: '机缘已散', text: msg });
        }
        showToast(msg, true);
        return;
      }
      const ruleText = str(d.ruleText);
      const aiUsed = bool(d.aiUsed);
      const narration = str(d.narration);
      const mainText = aiUsed && narration ? narration : ruleText;
      const badges = ruleText ? extractRuleBadges(ruleText) : [];
      if (mainText) {
        pushLog({
          key: `fr-settled:${eventId ?? Date.now()}:${choiceId}`,
          kind: 'encounter',
          tag: aiUsed ? '奇遇演绎' : '奇遇结算',
          title: pendingTitle,
          text: mainText,
          badges,
          ruleFact: ruleText || undefined
        });
      }
      if (ruleText.includes('留下线索「') || ruleText.includes('到此为止')) {
        const tail = ruleText.split('；').slice(-1)[0] ?? '';
        const tag = ruleText.includes('续查「') ? '因缘延续' : ruleText.includes('留下线索「') ? '线索取得' : '因缘了结';
        if (tail) pushLog({ key: `fr-chain:${Date.now()}`, kind: 'summary', tag, text: tail, compact: true });
      }
    }, '推演奇遇结果中…');
  },
  'free-discard': (el) => {
    void withBusy(async () => {
      const r = await api.freeDiscard(el.dataset.event || undefined);
      if (rec(r.data).ok) pushLog({ key: `fd:${Date.now()}`, kind: 'summary', tag: '略过机缘', text: '已放弃本次奇遇，继续前行。', compact: true });
      else showToast('这桩机缘已过期，请查看当前动态。', true);
    });
  },
  'open-summary': () => {
    state.summaryOpen = true;
    renderModals();
    void api.returnSummary().then(r => { if (r.ok && r.data) state.summaryData = rec(r.data); renderModals(); });
  },
  'close-summary': () => { state.summaryOpen = false; renderModals(); },
  'ack-summary': () => {
    void withBusy(async () => {
      const r = await api.returnSummaryAck();
      if (r.ok) { state.summaryOpen = false; showToast('已记下当前世事进度'); }
      else showToast('标记失败：' + (r.error ?? 'unknown'), true);
    });
  },
  'open-bonds': () => {
    state.bondsOpen = true;
    renderModals();
    void api.bonds().then(r => { if (r.ok && r.data) state.bondsData = arr(r.data.bonds).map(rec); renderModals(); });
  },
  'trait-forge': (el) => {
    const id = el.dataset.id ?? '';
    void withBusy(async () => {
      const r = await api.traitForge(id || undefined);
      if (r.ok) showToast(r.data?.upgraded ? '命格批注已深化' : '沿用现有批注');
      else showToast(`演命失败：${r.error ?? '未知原因'}`, true);
      await refresh();
    });
  },
  'trait-dismiss': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.traitDismiss(id);
      if (r.ok) showToast('已遗忘该后天词条');
      else showToast(`无法遗忘：${r.error ?? '未知原因'}`, true);
      await refresh();
    });
  },
  'gazette-refresh': () => {
    void withBusy(async () => {
      const r = await api.townGazetteRefresh();
      if (r.ok) showToast(r.data?.upgraded ? '已采录本周期小镇风物志' : '沿用本周期风貌志');
      else showToast(`采风失败：${r.error ?? '未知原因'}`, true);
      await refresh();
    });
  },
  'sect-affair-refresh': () => {
    void withBusy(async () => {
      const r = await api.sectAffairRefresh();
      if (r.ok) showToast(r.data?.upgraded ? '已打听到本周期宗门风波' : '沿用本周期宗门近况');
      else showToast(`问讯失败：${r.error ?? '未知原因'}`, true);
      await refresh();
    });
  },
  'dyn-sect-forge': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.dynamicSectForge(id);
      if (r.ok) showToast(r.data?.upgraded ? '已探明此宗门来历' : '沿用既有宗门记述');
      else showToast(`打探失败：${r.error ?? '未知原因'}`, true);
      await refresh();
    });
  },
  'dyn-sect-visit': (el) => {
    const id = el.dataset.id ?? '';
    const kind = (el.dataset.kind ?? 'visit') as 'visit' | 'exchange' | 'challenge';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.dynamicSectVisit(id, kind);
      if (r.ok) showToast('此番拜访已落定');
      else showToast(`无法拜访：${r.error ?? '今日已访或境界未足'}`, true);
      await refresh();
    });
  },
  'close-bonds': () => { state.bondsOpen = false; renderModals(); },
  'open-bio': () => {
    state.bioOpen = true;
    state.bioSelected = '';
    state.bioFact = null;
    renderModals();
    void loadBiography().then(() => renderModals());
  },
  'close-bio': () => { state.bioOpen = false; renderModals(); },
  'bio-kind': (el) => {
    state.bioFilter.kind = el.dataset.kind ?? 'all';
    state.bioSelected = '';
    state.bioFact = null;
    void loadBiography().then(() => renderModals());
  },
  'bio-open-letter': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.openLetter(id);
      if (rec(r.data).ok) { state.bioSelected = id; state.bioFact = null; await loadBiography(); }
      else showToast('这封信已不在行囊中。', true);
    }, '正在拆信…');
  },
  'bio-select': (el) => {
    const id = el.dataset.id ?? '';
    state.bioSelected = state.bioSelected === id ? '' : id;
    state.bioFact = null;
    renderModals();
  },
  'bio-trace': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void (async () => {
      const r = await api.chronicleFact(id);
      if (r.ok && r.data) state.bioFact = rec(r.data);
      else showToast('无法追溯该条目事实', true);
      renderModals();
    })();
  },
  'read-entry': (el) => {
    const id = el.dataset.id ?? '';
    if (state.readingEntry === id) { state.readingEntry = ''; patchSlot('slot-right', renderRightHtml(), true); return; }
    if (el.dataset.sealed !== 'yes') { state.readingEntry = id; patchSlot('slot-right', renderRightHtml(), true); return; }
    void withBusy(async () => {
      const r = await api.openLetter(id);
      if (rec(r.data).ok) state.readingEntry = id;
      else showToast('这封信已不在行囊中。', true);
    }, '正在拆信…');
  },
  'select-npc': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    state.talkTargetId = state.talkTargetId === id ? '' : id;
    patchSlot('slot-scene', renderSceneCardHtml());
    patchSlot('slot-dock', renderDockHtml());
    if (state.talkTargetId) {
      const input = document.getElementById('talk-input') as HTMLInputElement | null;
      input?.focus();
    }
  },
  'knock-door': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'talk', id });
      appendOutcomeEvents(rec(r.data));
      if (r.ok) state.talkTargetId = id;
      else showToast('未能叫醒对方：' + (r.error ?? ''), true);
    }, '正在叩门…');
  },
  'fight-foe': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'fight', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能出手：' + (r.error ?? ''), true);
    });
  },
  'inquire': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'talk', id, text: '打听官道那位采药客的去向' });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能搭上话：' + (r.error ?? ''), true);
    });
  },
  'item-use': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'use', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能使用：' + (r.error ?? ''), true);
    });
  },
  'item-equip': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'equip', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能装备：' + (r.error ?? ''), true);
    });
  },
  'item-drop': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'drop', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能丢弃：' + (r.error ?? ''), true);
    });
  },
  'scarce-bid': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.scarceBid(id);
      const d = rec(r.data);
      const msg = str(d.message) || str(d.resolutionReason) || (r.ok ? '已参与争锋。' : '争锋未成：' + (str(d.error) || r.error || 'unknown'));
      pushLog({ key: `sc:${id}:${Date.now()}`, kind: d.status === 'won' ? 'encounter' : 'summary', tag: '稀缺争锋', text: msg });
      showToast(msg, !r.ok || d.status === 'missed');
    });
  },
  'claim': (el) => {
    void withBusy(async () => {
      const r = await api.pendingClaim(Number(el.dataset.id));
      const d = rec(r.data);
      if (!r.ok || !d.ok) showToast(str(d.error) === 'bag_full' ? '行囊已满，请先清理或使用物品' : '领取失败：' + str(d.error), true);
      else pushLog({ key: `cl:${Date.now()}`, kind: 'summary', tag: '行囊入账', text: '已领取待领战利品。', compact: true });
    });
  },
  'discard': (el) => {
    void withBusy(async () => {
      await api.pendingDiscard(Number(el.dataset.id));
      pushLog({ key: `dc:${Date.now()}`, kind: 'summary', tag: '战利品', text: '已放弃该待领物。', compact: true });
    });
  },
  'quick': (el) => {
    const idx = Number(el.dataset.index);
    const q = arr(rec(state.status.snapshot).quick).map(rec)[idx];
    const act = rec(q?.action);
    if (!str(act.type)) return;
    void withBusy(async () => {
      const r = await api.action(act);
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能执行：' + (r.error ?? ''), true);
    });
  },
  'exit': (el) => {
    const dir = el.dataset.dir ?? '';
    if (!dir) return;
    state.talkTargetId = '';
    void withBusy(async () => {
      const r = await api.action({ type: 'move', dir });
      appendOutcomeEvents(rec(r.data));
    });
  },
  'encounter-choice': (el) => {
    const index = el.dataset.index ?? '0';
    void withBusy(async () => {
      const r = await api.action({ type: 'encounter', id: index });
      appendOutcomeEvents(rec(r.data));
    });
  },
  'battle-opt': (el) => {
    const snap = rec(state.status.snapshot);
    const b = rec(snap.battle);
    const name = el.dataset.name ?? 'attack';
    const id = el.dataset.id;
    void withBusy(async () => {
      const r = await api.action({
        type: 'battle_cmd',
        name,
        ...(id ? { id } : {}),
        battleId: str(b.id),
        turn: num(b.turn, 0)
      });
      appendOutcomeEvents(rec(r.data));
    });
  },
  'quest-accept': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'quest_accept', id });
      appendOutcomeEvents(rec(r.data));
    });
  },
  'quest-decline': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'quest_decline', id });
      appendOutcomeEvents(rec(r.data));
    });
  }
};

/* ================= 事件委托 ================= */
document.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;
  if (target.dataset.mask === 'settings') { state.settingsOpen = false; state.confirmRestart = false; renderModals(); return; }
  if (target.dataset.mask === 'bio') { state.bioOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'summary') { state.summaryOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'bonds') { state.bondsOpen = false; renderModals(); return; }

  const el = target.closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act ?? '';
  const fn = handlers[act];
  if (fn) {
    ev.preventDefault();
    fn(el);
  }
});

document.addEventListener('submit', (ev) => {
  const form = ev.target as HTMLFormElement | null;
  if (!form || form.dataset.form !== 'talk') return;
  ev.preventDefault();
  const targetSel = document.getElementById('talk-target') as HTMLSelectElement | null;
  const input = document.getElementById('talk-input') as HTMLInputElement | null;
  const npcId = targetSel?.value ?? state.talkTargetId;
  const text = (input?.value ?? state.talkDraft).trim();
  if (!npcId && !text) {
    showToast('请先输入想说的话，或选定在场人物', true);
    return;
  }
  state.talkTargetId = npcId;
  state.talkDraft = '';
  void withBusy(async () => {
    const payload = npcId
      ? { type: 'talk', id: npcId, ...(text ? { text } : {}) }
      : { type: 'say', text };
    const r = await api.action(payload);
    appendOutcomeEvents(rec(r.data));
    if (!r.ok) showToast('未能开口：' + (r.error ?? ''), true);
  }, npcId ? '正在交谈…' : '开口中…');
});

document.addEventListener('change', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (!target) return;

  if (target.id === 'talk-target') {
    state.talkTargetId = (target as HTMLSelectElement).value;
    patchSlot('slot-scene', renderSceneCardHtml());
    patchSlot('slot-dock', renderDockHtml());
    return;
  }

  const bioKey = target.dataset.bioFilter as keyof typeof state.bioFilter | undefined;
  if (bioKey) {
    state.bioFilter[bioKey] = (target as HTMLSelectElement).value;
    state.bioSelected = '';
    state.bioFact = null;
    void loadBiography().then(() => renderModals());
    return;
  }

  const policyKey = target.dataset.policy;
  if (policyKey) {
    const box = target as HTMLInputElement;
    const checked = box.checked;
    const prev = { ...rec(state.status.autoPolicy) };
    state.status.autoPolicy = { ...prev, [policyKey]: checked };
    box.disabled = true;
    void (async () => {
      const r = await api.hostConfig({ autoPolicy: { [policyKey]: checked } });
      box.disabled = false;
      if (!r.ok) {
        state.status.autoPolicy = prev;
        box.checked = !checked;
        showToast('授权边界保存失败：' + (r.error ?? 'unknown'), true);
      } else if (r.data && rec(r.data).status) {
        state.status = rec(rec(r.data).status);
      }
    })();
    return;
  }

  const boolKey = target.dataset.cfgBool;
  if (boolKey) {
    const box = target as HTMLInputElement;
    const checked = box.checked;
    const prevCfg = { ...rec(state.status.config) };
    state.status.config = { ...prevCfg, [boolKey]: checked };
    box.disabled = true;
    void (async () => {
      const r = await api.hostConfig({ [boolKey]: checked });
      box.disabled = false;
      if (!r.ok) {
        state.status.config = prevCfg;
        box.checked = !checked;
        showToast('托管选项保存失败：' + (r.error ?? 'unknown'), true);
      } else if (r.data && rec(r.data).status) {
        state.status = rec(rec(r.data).status);
      }
    })();
    return;
  }

  const key = target.dataset.cfg;
  if (!key) return;
  const value = (target as HTMLSelectElement).value;
  const patch: Record<string, unknown> = {};
  if (key === 'intervalMs') patch[key] = Number(value);
  else patch[key] = value;
  void withBusy(async () => { await api.hostConfig(patch); });
});

document.addEventListener('input', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (target && target.id === 'talk-input') {
    state.talkDraft = (target as HTMLInputElement).value;
  }
});

document.addEventListener('toggle', (ev) => {
  const el = ev.target as HTMLDetailsElement | null;
  if (el && el.dataset.fold === 'left-details') {
    state.leftDetailsOpen = el.open;
  }
}, true);

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || state.busy || isAnyModalOpen()) return;
    if (document.activeElement?.tagName === 'SELECT') return;
    void refresh(false);
  }, 2600);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !state.busy) {
    void refresh(false);
  }
});

async function boot(): Promise<void> {
  mountShell();
  await ensureLogin();
  await refresh(true);
  startPolling();
}

void boot();
