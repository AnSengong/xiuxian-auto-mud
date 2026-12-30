import './style.css';
import { api, getToken, setToken, clearToken } from './api/client.ts';
import {
  state, rec, arr, str, num, bool, esc,
  pushLog, resetLogs, isAnyModalOpen, hasBlockingDecision, markChatChannelRead,
  type AccountTab, type AuctionSubTab, type BagFilter, type BondsFilter, type CampaignSide,
  type FontScale, type LogFilter, type MobileTab, type Rec, type RightTab, type SettingsTab, type ThemeMode
} from './state.ts';
import {
  DEFAULT_ROUTE_LOCS, errorLabel, extractRuleBadges, humanizeIsoTimestamps, locNameOf, pauseReasonLabel
} from './i18n.ts';
import { renderTopbarHtml } from './panels/topbar.ts';
import { renderLeftHtml } from './panels/left.ts';
import { renderSceneCardHtml } from './panels/scene-card.ts';
import { isNarrativeNearBottom, syncNarrativeDom, updateJumpBottomButton } from './panels/narrative.ts';
import { renderDockHtml } from './panels/dock.ts';
import { renderRightHtml } from './panels/right.ts';
import { resolvePartyControl } from './panels/party.ts';
import { resolveSecretRealmAction } from './panels/secret-realm.ts';
import { renderSettingsModalHtml } from './modals/settings.ts';
import { renderBioModalHtml } from './modals/biography.ts';
import { renderSummaryModalHtml } from './modals/return-summary.ts';
import { renderBondsModalHtml } from './modals/bonds.ts';
import { renderLivingWorldModalHtml } from './modals/living-world.ts';
import { renderAccountModalHtml } from './modals/account.ts';
import { renderMapModalHtml } from './modals/map.ts';
import { renderHotkeysModalHtml } from './modals/hotkeys.ts';
import { renderBreakthroughModalHtml } from './modals/breakthrough.ts';

const app = document.getElementById('app')!;
const lastSlotHtml = new Map<string, string>();
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let ceremonyTimer: ReturnType<typeof setTimeout> | undefined;
let deltaTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let narrativePinned = true;

function applyThemeAndFont(): void {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.font = state.fontScale;
}

function showCeremony(title: string, subtitle: string): void {
  state.ceremony = { title, subtitle, until: Date.now() + 2600 };
  renderCeremony();
  if (ceremonyTimer) clearTimeout(ceremonyTimer);
  ceremonyTimer = setTimeout(() => {
    state.ceremony = null;
    renderCeremony();
  }, 2600);
}

function renderCeremony(): void {
  const c = state.ceremony;
  const html = c && c.until > Date.now()
    ? `<div class="ceremony-banner" role="status"><span class="ceremony-seal">仙途记</span><strong>${esc(c.title)}</strong>${c.subtitle ? `<span class="ceremony-sub">${esc(c.subtitle)}</span>` : ''}</div>`
    : '';
  patchSlot('slot-ceremony', html);
}

function renderLogFilterBar(): void {
  const filters: Array<[LogFilter, string]> = [
    ['all', '全部'],
    ['encounter', '奇遇'],
    ['dialogue', '交谈'],
    ['combat', '收获']
  ];
  const html = filters.map(([k, lbl]) =>
    `<button class="log-filter-btn ${state.logFilter === k ? 'active' : ''}" data-act="log-filter" data-filter="${k}">${lbl}</button>`
  ).join('');
  patchSlot('slot-log-filters', html);
}

function trackStatDeltas(snap: Rec): void {
  const player = rec(snap.player);
  const derived = rec(state.status.derived);
  const pid = str(player.id);
  if (!pid) return;
  const cur = {
    hp: num(player.hp),
    mp: num(player.mp),
    cult: num(player.cult),
    stones: num(player.stones),
    atk: num(player.atkTotal, num(derived.atk)),
    realmName: str(player.realmName, '凡人')
  };
  const prev = state.prevStats;
  state.prevStats = cur;
  if (!prev) return;
  const now = Date.now();
  const keys: Array<'hp' | 'mp' | 'cult' | 'stones' | 'atk'> = ['hp', 'mp', 'cult', 'stones', 'atk'];
  let added = false;
  const nextDeltas = state.statDeltas.filter(d => d.until > now);
  for (const k of keys) {
    const diff = cur[k] - prev[k];
    if (diff !== 0) {
      const idx = nextDeltas.findIndex(d => d.key === k);
      if (idx !== -1) nextDeltas.splice(idx, 1);
      nextDeltas.push({ key: k, delta: diff, until: now + 2000 });
      added = true;
    }
  }
  state.statDeltas = nextDeltas;
  if (added) {
    if (deltaTimer) clearTimeout(deltaTimer);
    deltaTimer = setTimeout(() => {
      state.statDeltas = state.statDeltas.filter(d => d.until > Date.now());
      patchSlot('slot-left', renderLeftHtml(), true);
    }, 2050);
  }
  if (prev.realmName && cur.realmName && prev.realmName !== cur.realmName) {
    showCeremony(`破境 · ${cur.realmName}`, `${prev.realmName} → ${cur.realmName}，仙途更进一步`);
  }
}

const QUIET_RE = /没有发现可带走的东西|四下无事，继续前行|一切如常，且继续前行|暂无新发现/;

function mountShell(): void {
  app.innerHTML = `
    <div id="slot-topbar"></div>
    <div class="workspace" data-mobile-tab="${state.mobileTab}">
      <div id="slot-left" class="slot-col"></div>
      <main class="main-col">
        <div id="slot-scene"></div>
        <section class="narrative-panel">
          <div class="narrative-head-wrap">
            <div class="narrative-head">
              <div class="narrative-head-title">
                <h2>游历纪实</h2>
                <span class="narrative-sub">以卷轴序次记述行迹</span>
              </div>
              <span id="slot-log-filters" class="log-filters"></span>
            </div>
          </div>
          <div class="narrative" id="narrative"></div>
          <button id="jump-bottom" class="jump-bottom" type="button" hidden>有新游历动态 ↓</button>
        </section>
        <div id="slot-dock"></div>
      </main>
      <div id="slot-right" class="slot-col"></div>
    </div>
    <nav id="slot-mobile-nav" class="mobile-nav" aria-label="移动端视图切换" role="tablist"></nav>
    <div id="slot-modal"></div>
    <div id="slot-ceremony"></div>
    <div id="slot-toast"></div>
  `;

  const nav = document.getElementById('narrative');
  const jumpBtn = document.getElementById('jump-bottom');
  if (nav && jumpBtn) {
    const onScrollSync = () => {
      const near = isNarrativeNearBottom(nav);
      narrativePinned = near;
      if (near) state.hasUnreadLogs = false;
      updateJumpBottomButton(nav, jumpBtn);
    };
    nav.addEventListener('scroll', onScrollSync, { passive: true });
    window.addEventListener('scroll', () => {
      if (window.matchMedia('(max-width: 940px)').matches) onScrollSync();
    }, { passive: true });
    window.addEventListener('resize', () => {
      updateJumpBottomButton(nav, jumpBtn);
    }, { passive: true });
    jumpBtn.addEventListener('click', () => {
      if (window.matchMedia('(max-width: 940px)').matches) {
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      } else {
        nav.scrollTop = nav.scrollHeight;
      }
      narrativePinned = true;
      state.hasUnreadLogs = false;
      updateJumpBottomButton(nav, jumpBtn);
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

function centerSvgMapOnHere(): void {
  requestAnimationFrame(() => {
    const hereNode = document.querySelector('.svg-map-node.here') as Element | null;
    hereNode?.scrollIntoView({ block: 'center', inline: 'center' });
  });
}

function renderMobileNavHtml(): string {
  const host = state.status;
  const snap = rec(host.snapshot);
  const player = rec(snap.player);
  const blocking = hasBlockingDecision();
  const pendingCount = arr(host.pendingRewards).length;
  const cultNeed = num(player.cultNeed);
  const cultFull = cultNeed > 0 && num(player.cult) >= cultNeed;
  const sealedCount = arr(rec(host.worldEngine).chronicle).map(rec).filter(e => e.kind === 'letter' && !num(e.opened)).length;
  const partyInvites = arr(rec(snap.partyUi).invitations).length;
  const worldAlerts = sealedCount + partyInvites;

  const tabs: Array<{ id: MobileTab; label: string; badge: string }> = [
    { id: 'play', label: '游历', badge: blocking ? '待决' : '' },
    { id: 'role', label: '角色行囊', badge: pendingCount > 0 ? String(pendingCount) : cultFull ? '破境' : '' },
    { id: 'world', label: '江湖世事', badge: worldAlerts > 0 ? String(worldAlerts) : '' }
  ];
  return tabs.map(t => {
    const active = state.mobileTab === t.id;
    return `<button type="button" class="mobile-tab ${active ? 'active' : ''}" role="tab" aria-selected="${active}" data-act="mobile-tab" data-tab="${t.id}">
      <span>${t.label}</span>${t.badge ? `<span class="tab-badge">${esc(t.badge)}</span>` : ''}
    </button>`;
  }).join('');
}

function syncMobileNav(): void {
  const ws = document.querySelector('.workspace') as HTMLElement | null;
  if (ws && ws.dataset.mobileTab !== state.mobileTab) ws.dataset.mobileTab = state.mobileTab;
  patchSlot('slot-mobile-nav', renderMobileNavHtml());
}

function renderModals(): void {
  const html = renderAccountModalHtml()
    + renderSettingsModalHtml()
    + renderBioModalHtml()
    + renderSummaryModalHtml()
    + renderBondsModalHtml()
    + renderLivingWorldModalHtml()
    + renderMapModalHtml()
    + renderHotkeysModalHtml()
    + renderBreakthroughModalHtml();
  patchSlot('slot-modal', html);
}

function renderAll(forceDock = false): void {
  const nav = document.getElementById('narrative');
  const jumpBtn = document.getElementById('jump-bottom');
  const shouldKeepBottom = nav ? (narrativePinned || isNarrativeNearBottom(nav)) : true;
  if (!hasBlockingDecision()) {
    state.dockSecondaryOpen = false;
    state.battleHistoryOpen = false;
  }

  patchSlot('slot-topbar', renderTopbarHtml());
  patchSlot('slot-left', renderLeftHtml(), true);
  patchSlot('slot-scene', renderSceneCardHtml());

  const activeEl = document.activeElement;
  const rightSlot = document.getElementById('slot-right');
  const typingInRight = !forceDock && activeEl instanceof HTMLElement && !!rightSlot?.contains(activeEl)
    && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
  if (!typingInRight) {
    patchSlot('slot-right', renderRightHtml(), true);
  }

  const typingInDock = !forceDock && activeEl instanceof HTMLElement &&
    (activeEl.id === 'talk-input' || activeEl.id === 'talk-target');
  if (!typingInDock) {
    patchSlot('slot-dock', renderDockHtml());
  }

  if (nav) {
    renderLogFilterBar();
    syncNarrativeDom(nav, jumpBtn);
    if (shouldKeepBottom) {
      nav.scrollTop = nav.scrollHeight;
      narrativePinned = true;
      state.hasUnreadLogs = false;
      if (jumpBtn) jumpBtn.hidden = true;
    }
  }

  syncMobileNav();
  renderModals();
  renderCeremony();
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
  return humanizeIsoTimestamps(raw);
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
  const eventIds = arr(data.eventIds);
  const snap = rec(state.status.snapshot);
  const pid = str(rec(snap.player).id, 'p');
  let waitingNpcReply = false;
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i]!;
    const text = humanizeIsoTimestamps(str(e.text, ''));
    if (!text) continue;
    if (text.includes('沉吟了一下') || text.includes('似乎在斟酌')) waitingNpcReply = true;
    const t = str(e.t, 'sys');
    const id = num(e.id, 0) || num(eventIds[i], 0);
    if (id > state.lastEventId) state.lastEventId = id;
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
      pushLog({ key, kind: 'fact', tag: '行历', text, compact: (t === 'sys' && text.length < 44) || text.length < 28 });
    }
  }
  if (waitingNpcReply || typeof data.talkTurnId === 'string') {
    for (const delay of [1500, 3500]) {
      window.setTimeout(() => {
        if (!document.hidden && !state.busy) void refresh(false);
      }, delay);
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
    const id = num(e.id);
    if (id > state.lastEventId) state.lastEventId = id;
    const text = humanizeIsoTimestamps(str(e.text, ''));
    if (!text) continue;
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
  const serverLast = num(r.data.last, 0);
  if (serverLast > state.lastEventId) state.lastEventId = serverLast;
}

/** 增量拉取服务端新提交的权威事件（含人物交谈异步 AI 回复、当地世局变动、NPC 现场互动），实时回填主叙事流。 */
async function syncNewEvents(playerId: string): Promise<void> {
  if (!playerId) return;
  const r = await api.eventsSince(state.lastEventId);
  if (!r.ok || !r.data) return;
  const raw = arr(r.data.events).map(rec);
  const sorted = [...raw].sort((a, b) => num(a.id) - num(b.id));
  for (const e of sorted) {
    const id = num(e.id, 0);
    if (id > state.lastEventId) state.lastEventId = id;
    const text = humanizeIsoTimestamps(str(e.text, ''));
    if (!text) continue;
    const t = str(e.t, 'sys');
    const key = id > 0 ? `${playerId}:ev:${id}` : `${playerId}:sync:${text.slice(0, 28)}`;
    if (QUIET_RE.test(text)) {
      pushLog({ key, kind: 'ambient', tag: '行历', text, compact: true });
    } else if (t === 'say' || t === 'chat') {
      pushLog({ key, kind: 'dialogue', tag: t === 'say' ? '人物交谈' : '附近话语', text });
    } else if (t === 'epic') {
      pushLog({ key, kind: 'encounter', tag: '奇遇记事', text });
    } else if (t === 'move') {
      pushLog({ key, kind: 'ambient', tag: '行脚', text, compact: true });
    } else {
      pushLog({ key, kind: 'fact', tag: '世事动静', text, compact: (t === 'sys' && text.length < 44) || text.length < 28 });
    }
  }
  const serverLast = num(r.data.last, 0);
  if (serverLast > state.lastEventId) state.lastEventId = serverLast;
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

async function fetchNpcActions(npcId: string, opts?: { notifyUnavailable?: boolean }): Promise<void> {
  if (!npcId) { state.npcActionView = null; return; }
  const r = await api.npcActions(npcId);
  const d = rec(r.data);
  if (r.ok && d.ok !== false && d.view) {
    if (state.talkTargetId === npcId) state.npcActionView = rec(d.view);
    return;
  }
  if (state.talkTargetId !== npcId) return;
  state.npcActionView = null;
  const err = str(d.error) || r.error || '';
  if (bool(d.unavailable) || err === 'npc_not_here' || err === 'npc_asleep') {
    state.talkTargetId = '';
    state.npcActionSubTab = '';
    if (opts?.notifyUnavailable) {
      const msg = str(d.message) || (err === 'npc_asleep' ? '对方已经歇下，请天亮再来或先叩门。' : '对方刚刚离去，已不在此地。');
      showToast(msg);
    }
  }
}

function syncChatMessages(channel: string, msgs: Rec[]): void {
  const ch = channel || 'world';
  state.chatMessages = msgs;
  if (state.rightTab === 'chat' || state.chatLastSeen[ch] === undefined) {
    markChatChannelRead(ch, msgs);
  }
}

async function fetchWorldChat(): Promise<void> {
  const r = await api.worldChatList(state.chatChannel, 0);
  if (r.ok && r.data) {
    const channels = arr(r.data.channels).map(rec);
    if (channels.length) state.chatChannels = channels;
    syncChatMessages(state.chatChannel, arr(r.data.messages).map(rec));
  } else if (r.status === 403 && state.chatChannel !== 'world') {
    state.chatChannel = 'world';
    const fallback = await api.worldChatList('world', 0);
    if (fallback.ok && fallback.data) {
      state.chatChannels = arr(fallback.data.channels).map(rec);
      syncChatMessages('world', arr(fallback.data.messages).map(rec));
    }
  }
}

function resetAccountUiState(): void {
  resetLogs();
  state.meInfo = {};
  state.prevStats = null;
  state.statDeltas = [];
  state.ceremony = null;
  state.talkTargetId = '';
  state.talkDraft = '';
  state.npcActionView = null;
  state.npcActionSubTab = '';
  state.bagSel = '';
  state.bagFilter = 'all';
  state.bagDropConfirm = '';
  state.readingEntry = '';
  state.routeDraft = [];
  state.routeDirty = false;
  state.breakthroughOpen = false;
  state.btBreakPill = '';
  state.btProtectPill = '';
  state.mapSelectedLoc = '';
  state.mapSearch = '';
  state.mapZoom = 1;
  state.battleHistoryOpen = false;
  state.topMoreOpen = false;
  state.pauseBannerDismissed = false;
  state.expandedTraits.clear();
  state.chatChannel = 'world';
  lastSlotHtml.clear();
}

async function refresh(includeAi = false): Promise<void> {
  if (!getToken()) {
    if (!(await ensureLogin())) { renderAll(); return; }
  }
  const tasks: [
    ReturnType<typeof api.hostStatus>,
    ReturnType<typeof api.scarceList>,
    ReturnType<typeof api.returnSummary>,
    ReturnType<typeof api.aiStatus> | Promise<null>,
    ReturnType<typeof api.me> | Promise<null>,
    ReturnType<typeof api.worldChatList>
  ] = [
    api.hostStatus(),
    api.scarceList(),
    api.returnSummary(),
    includeAi ? api.aiStatus() : Promise.resolve(null),
    includeAi || !str(state.meInfo.id) ? api.me() : Promise.resolve(null),
    api.worldChatList(state.chatChannel, 0)
  ];
  const [h, sc, rs, a, me, wc] = await Promise.all(tasks);

  if (h.status === 401) {
    clearToken();
    resetAccountUiState();
    if (await ensureLogin()) return refresh(true);
    return;
  }

  if (h.ok && h.data) {
    state.consecutiveNetErrors = 0;
    state.status = rec(h.data);
    const snapObj = rec(state.status.snapshot);
    trackStatDeltas(snapObj);
    const pid = str(rec(snapObj.player).id);
    if (pid && state.historyHydratedFor !== pid) {
      await hydrateHistory(pid);
    } else if (pid) {
      await syncNewEvents(pid);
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
  if (me && me.ok && me.data) state.meInfo = rec(rec(me.data).player);
  if (wc.ok && wc.data) {
    const chs = arr(wc.data.channels).map(rec);
    if (chs.length) state.chatChannels = chs;
    syncChatMessages(state.chatChannel, arr(wc.data.messages).map(rec));
  }
  if (state.talkTargetId) {
    const presentIds = arr(rec(state.status.snapshot).npcs).map(n => str(rec(n).id));
    if (presentIds.includes(state.talkTargetId)) {
      await fetchNpcActions(state.talkTargetId);
    } else {
      state.talkTargetId = '';
      state.npcActionView = null;
      state.npcActionSubTab = '';
    }
  }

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
  const isAiWait = /大模型|推演|奇遇|游历/.test(label);
  state.aiWaitFlavor = isAiWait
    ? (label.includes('人物互动') ? '茶烟微动，对方神色若有所思，正在斟酌言辞…'
      : label.includes('奇遇结果') ? '云气翻涌，此番抉择的因果正缓缓落定…'
        : '风声拂过檐角，正在推演此间行止与机缘…')
    : '';
  renderAll(forceDock);
  try {
    await fn();
  } finally {
    state.busy = false;
    state.busyText = '处理中…';
    state.aiWaitFlavor = '';
    await refresh(false);
    renderAll(true);
  }
}

/* ================= 交互分发 ================= */
const handlers: Record<string, (el: HTMLElement) => void> = {
  'host-start': () => {
    state.pauseBannerDismissed = false;
    void withBusy(async () => {
      const cfg = rec(state.status.config);
      const r = await api.hostStart({
        strategy: str(cfg.strategy, 'travel'),
        intervalMs: num(cfg.intervalMs, 1500),
        verbosity: str(cfg.verbosity, 'brief')
      });
      if (!r.ok) showToast('启动失败：' + errorLabel(r.error ?? 'unknown'), true);
      else pushLog({ key: `hs:${Date.now()}`, kind: 'summary', tag: '托管', text: '已开启自动游历。', compact: true });
    });
  },
  'host-pause': () => {
    state.pauseBannerDismissed = true;
    void withBusy(async () => {
      await api.hostPause();
      pushLog({ key: `hp:${Date.now()}`, kind: 'summary', tag: '托管', text: '已暂停自动游历。', compact: true });
    });
  },
  'dismiss-pause': () => {
    state.pauseBannerDismissed = true;
    patchSlot('slot-dock', renderDockHtml());
  },
  'host-step': () => {
    state.pauseBannerDismissed = false;
    void withBusy(async () => {
      const r = await api.hostStep();
      const d = rec(r.data);
      if (d.paused) showToast('遇到待决事项：' + pauseReasonLabel(str(d.pauseReason)), true);
    }, '游历推演中…');
  },
  'open-map': () => {
    state.mapOpen = true;
    state.mapSelectedLoc = '';
    state.mapSearch = '';
    renderModals();
    centerSvgMapOnHere();
  },
  'close-map': () => {
    state.mapOpen = false;
    state.mapSelectedLoc = '';
    state.mapSearch = '';
    renderModals();
  },
  'map-center': () => {
    centerSvgMapOnHere();
  },
  'map-zoom-in': () => {
    state.mapZoom = Math.min(1.5, Math.round((state.mapZoom + 0.15) * 100) / 100);
    renderModals();
  },
  'map-zoom-out': () => {
    state.mapZoom = Math.max(0.7, Math.round((state.mapZoom - 0.15) * 100) / 100);
    renderModals();
  },
  'map-zoom-reset': () => {
    state.mapZoom = 1;
    renderModals();
    centerSvgMapOnHere();
  },
  'map-search-clear': () => {
    state.mapSearch = '';
    renderModals();
    (document.getElementById('map-search') as HTMLInputElement | null)?.focus();
  },
  'map-select': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    state.mapSelectedLoc = loc;
    const nodes = arr(rec(state.status.snapshot).map).map(rec);
    const hit = nodes.find(m => str(m.id) === loc);
    const hitTag = str(hit?.tag, '地');
    if (state.mapTagFilter !== 'all' && state.mapTagFilter !== hitTag) {
      state.mapTagFilter = 'all';
    }
    renderModals();
    requestAnimationFrame(() => {
      const card = document.querySelector(`.map-node[data-map-card="${CSS.escape(loc)}"]`) as HTMLElement | null;
      card?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  },
  'map-tag': (el) => {
    state.mapTagFilter = el.dataset.tag || 'all';
    renderModals();
  },
  'unavail-hint': (el) => {
    showToast(el.dataset.reason || '当前暂不可执行此操作');
  },
  'toggle-trait': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    if (state.expandedTraits.has(id)) state.expandedTraits.delete(id);
    else state.expandedTraits.add(id);
    patchSlot('slot-left', renderLeftHtml(), true);
  },
  'toggle-top-more': () => {
    state.topMoreOpen = !state.topMoreOpen;
    patchSlot('slot-topbar', renderTopbarHtml());
  },
  'open-hotkeys': () => {
    state.hotkeysOpen = !state.hotkeysOpen;
    renderModals();
  },
  'close-hotkeys': () => {
    state.hotkeysOpen = false;
    renderModals();
  },
  'log-filter': (el) => {
    const f = (el.dataset.filter ?? 'all') as LogFilter;
    state.logFilter = f;
    renderLogFilterBar();
    const nav = document.getElementById('narrative');
    const jumpBtn = document.getElementById('jump-bottom');
    if (nav) {
      syncNarrativeDom(nav, jumpBtn);
      nav.scrollTop = nav.scrollHeight;
      narrativePinned = true;
      state.hasUnreadLogs = false;
      updateJumpBottomButton(nav, jumpBtn);
    }
  },
  'toggle-gazette': () => {
    state.gazetteCollapsed = !state.gazetteCollapsed;
    try { localStorage.setItem('xiuxian_gazette_fold', state.gazetteCollapsed ? '1' : '0'); } catch { /* ignore */ }
    patchSlot('slot-scene', renderSceneCardHtml());
  },
  'toggle-dyn-art': () => {
    state.dynArtCollapsed = !state.dynArtCollapsed;
    try { localStorage.setItem('xiuxian_dyn_art_fold', state.dynArtCollapsed ? '1' : '0'); } catch { /* ignore */ }
    patchSlot('slot-scene', renderSceneCardHtml());
  },
  'dyn-art-generate': (el) => {
    const branchId = el.dataset.id || el.dataset.branch || '';
    if (!branchId) return;
    void withBusy(async () => {
      const r = await api.dynamicMapGenerateArt(branchId);
      const d = rec(r.data);
      if (r.ok && d.ok) {
        state.dynArtVersion = (state.dynArtVersion || 1) + 1;
        state.dynArtCollapsed = false;
        try { localStorage.setItem('xiuxian_dyn_art_fold', '0'); } catch { /* ignore */ }
        const msg = str(d.message, '此地水墨绘卷已更新。');
        pushLog({
          key: `dyn-art:${branchId}:${Date.now()}`,
          kind: 'ai',
          tag: '丹青绘景',
          text: msg
        });
        showToast(msg);
      } else {
        showToast(str(d.message) || str(d.error) || r.error || '未能生成水墨画卷', true);
      }
    }, '挥毫绘景中…');
  },
  'toggle-theme': () => {
    state.theme = state.theme === 'ink' ? 'paper' : 'ink';
    try { localStorage.setItem('xiuxian_theme', state.theme); } catch { /* ignore */ }
    applyThemeAndFont();
    patchSlot('slot-topbar', renderTopbarHtml());
    patchSlot('slot-scene', renderSceneCardHtml());
    if (state.settingsOpen) renderModals();
  },
  'set-theme': (el) => {
    const t = (el.dataset.value ?? 'paper') as ThemeMode;
    state.theme = t === 'ink' ? 'ink' : 'paper';
    try { localStorage.setItem('xiuxian_theme', state.theme); } catch { /* ignore */ }
    applyThemeAndFont();
    patchSlot('slot-topbar', renderTopbarHtml());
    patchSlot('slot-scene', renderSceneCardHtml());
    renderModals();
  },
  'set-font': (el) => {
    const f = (el.dataset.value ?? 'md') as FontScale;
    state.fontScale = ['sm', 'md', 'lg'].includes(f) ? f : 'md';
    try { localStorage.setItem('xiuxian_font', state.fontScale); } catch { /* ignore */ }
    applyThemeAndFont();
    renderModals();
  },
  'bonds-filter': (el) => {
    state.bondsFilter = (el.dataset.filter ?? 'all') as BondsFilter;
    renderModals();
  },
  't0-rest': () => {
    void withBusy(async () => {
      const r = await api.action({ type: 'rest' });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能歇息：' + errorLabel(r.error ?? ''), true);
    }, '调息歇息中…');
  },
  't0-party-tab': () => {
    state.rightTab = 'party';
    state.mobileTab = 'world';
    patchSlot('slot-right', renderRightHtml(), false);
    syncMobileNav();
    if (window.matchMedia('(max-width: 940px)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      document.querySelector('#slot-right .party-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  },
  'travel-to': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    state.mapOpen = false;
    state.mapSelectedLoc = '';
    state.bondsOpen = false;
    state.livingWorldOpen = false;
    state.talkTargetId = '';
    state.npcActionView = null;
    state.npcActionSubTab = '';
    state.mobileTab = 'play';
    syncMobileNav();
    renderModals();
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', id: loc });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能动身：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '启程赶路中…');
  },
  'travel-carriage': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    state.mapOpen = false;
    state.mapSelectedLoc = '';
    state.talkTargetId = '';
    state.npcActionView = null;
    state.npcActionSubTab = '';
    state.mobileTab = 'play';
    syncMobileNav();
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', id: loc, name: 'carriage' });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能雇车：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '雇车启程中…');
  },
  'travel-sword': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    state.mapOpen = false;
    state.mapSelectedLoc = '';
    state.talkTargetId = '';
    state.npcActionView = null;
    state.npcActionSubTab = '';
    state.mobileTab = 'play';
    syncMobileNav();
    renderModals();
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', id: loc, name: 'sword' });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能御剑：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '祭剑启程中…');
  },
  'travel-step': () => {
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', name: 'step' });
      appendOutcomeEvents(rec(r.data));
    }, '赶路推进中…');
  },
  'travel-stop': () => {
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', name: 'stop' });
      appendOutcomeEvents(rec(r.data));
    }, '停下脚步中…');
  },
  'breakthrough': () => {
    state.breakthroughOpen = true;
    renderModals();
  },
  'close-breakthrough': () => {
    state.breakthroughOpen = false;
    renderModals();
  },
  'bt-pick-pill': (el) => {
    const slot = el.dataset.slot ?? '';
    const name = el.dataset.name ?? '';
    if (slot === 'break') state.btBreakPill = name;
    else if (slot === 'protect') state.btProtectPill = name;
    renderModals();
  },
  'bt-attempt': (el) => {
    const seq = el.dataset.seq ?? '0';
    const sel: Record<string, string> = {};
    if (state.btBreakPill) sel.breakPill = state.btBreakPill;
    if (state.btProtectPill) sel.protectPill = state.btProtectPill;
    void withBusy(async () => {
      const payload: Record<string, unknown> = { type: 'breakthrough', id: seq };
      if (Object.keys(sel).length) payload.text = JSON.stringify(sel);
      const r = await api.action(payload);
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('冲关未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else {
        state.btBreakPill = '';
        state.btProtectPill = '';
      }
    }, '凝神冲关中…');
  },
  'bt-read': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'realm_read', id });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('研读未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '静心研读法门中…');
  },
  'bt-ask': (el) => {
    const id = el.dataset.id ?? '';
    const role = el.dataset.role ?? '';
    if (!id || !role) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'realm_ask', id, name: role });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('请教未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '向师长请教中…');
  },
  'bt-exp': (el) => {
    const gate = el.dataset.gate ?? '';
    const step = el.dataset.step ?? '0';
    const choice = el.dataset.choice ?? '';
    if (!gate) return;
    void withBusy(async () => {
      const payload: Record<string, unknown> = { type: 'realm_experience', id: gate, name: step };
      if (choice) payload.text = choice;
      const r = await api.action(payload);
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('推进经历未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '推进瓶颈经历中…');
  },
  'bt-calm': () => {
    void withBusy(async () => {
      const r = await api.action({ type: 'realm_calm' });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('问心未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '静坐问心中…');
  },
  'bt-goto': (el) => {
    const loc = el.dataset.loc ?? '';
    if (!loc) return;
    state.breakthroughOpen = false;
    state.mobileTab = 'play';
    syncMobileNav();
    renderModals();
    void withBusy(async () => {
      const r = await api.action({ type: 'travel', id: loc });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('赶路未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
    }, '动身前往中…');
  },
  'verbosity': (el) => {
    void withBusy(async () => {
      await api.hostConfig({ verbosity: el.dataset.value ?? 'brief' });
      showToast('行文详略已更新');
    });
  },
  'open-account': () => {
    state.accountOpen = true;
    state.accountTab = str(state.meInfo.email) ? 'login' : 'bind';
    renderModals();
    void api.me().then(r => { if (r.ok && r.data) { state.meInfo = rec(rec(r.data).player); renderModals(); } });
  },
  'close-account': () => { state.accountOpen = false; renderModals(); },
  'account-tab': (el) => {
    state.accountTab = (el.dataset.tab ?? 'bind') as AccountTab;
    renderModals();
  },
  'account-bind': () => {
    const email = (document.getElementById('acc-bind-email') as HTMLInputElement | null)?.value.trim() ?? '';
    const pwd = (document.getElementById('acc-bind-pwd') as HTMLInputElement | null)?.value ?? '';
    if (!email || pwd.length < 6) { showToast('请输入有效邮箱与至少 6 位口令', true); return; }
    void withBusy(async () => {
      const r = await api.bindEmail(email, pwd);
      if (!r.ok) { showToast('绑定失败：' + (str(rec(r.data).hint) || str(rec(r.data).error) || r.error || 'unknown'), true); return; }
      const me = await api.me();
      if (me.ok && me.data) state.meInfo = rec(rec(me.data).player);
      state.accountOpen = false;
      showToast('已绑定邮箱，当前存档已永久保存');
    }, '绑定邮箱中…');
  },
  'account-register': () => {
    const email = (document.getElementById('acc-bind-email') as HTMLInputElement | null)?.value.trim() ?? '';
    const pwd = (document.getElementById('acc-bind-pwd') as HTMLInputElement | null)?.value ?? '';
    if (!email || pwd.length < 6) { showToast('请输入有效邮箱与至少 6 位口令', true); return; }
    void withBusy(async () => {
      const r = await api.register(email, pwd, false);
      const token = str(rec(r.data).token);
      if (!r.ok || !token) { showToast('注册失败：' + (str(rec(r.data).hint) || str(rec(r.data).error) || r.error || 'unknown'), true); return; }
      setToken(token);
      resetAccountUiState();
      state.accountOpen = false;
      const me = await api.me();
      if (me.ok && me.data) state.meInfo = rec(rec(me.data).player);
      showToast('新账号注册成功，已切换至新角色');
    }, '注册新账号中…');
  },
  'account-login': () => {
    const email = (document.getElementById('acc-login-email') as HTMLInputElement | null)?.value.trim() ?? '';
    const pwd = (document.getElementById('acc-login-pwd') as HTMLInputElement | null)?.value ?? '';
    if (!email || !pwd) { showToast('请输入邮箱与口令', true); return; }
    void withBusy(async () => {
      const r = await api.login(email, pwd);
      const token = str(rec(r.data).token);
      if (!r.ok || !token) { showToast('登录失败：账号或口令有误', true); return; }
      setToken(token);
      resetAccountUiState();
      state.accountOpen = false;
      const me = await api.me();
      if (me.ok && me.data) state.meInfo = rec(rec(me.data).player);
      showToast('已切换至账号「' + str(rec(rec(r.data).player).name, email) + '」');
    }, '切换账号中…');
  },
  'account-rename': () => {
    const name = (document.getElementById('acc-rename-input') as HTMLInputElement | null)?.value.trim() ?? '';
    if (name.length < 2) { showToast('道号至少需要 2 个字', true); return; }
    void withBusy(async () => {
      const r = await api.rename(name);
      if (!r.ok) { showToast('改名失败：' + (str(rec(r.data).hint) || str(rec(r.data).error) || r.error || 'unknown'), true); return; }
      const me = await api.me();
      if (me.ok && me.data) state.meInfo = rec(rec(me.data).player);
      state.accountOpen = false;
      showToast('道号已更改为「' + name + '」');
    }, '修改道号中…');
  },
  'right-tab': (el) => {
    const tab = (el.dataset.tab ?? 'life') as RightTab;
    state.rightTab = tab;
    if (tab === 'chat') {
      markChatChannelRead(state.chatChannel, state.chatMessages);
    }
    patchSlot('slot-right', renderRightHtml(), false);
    const sb = document.querySelector('#slot-right .sidebar');
    if (sb) sb.scrollTop = 0;
    if (tab === 'chat') {
      const wcl = document.getElementById('world-chat-list');
      if (wcl) wcl.scrollTop = wcl.scrollHeight;
    }
  },
  'auction-subtab': (el) => {
    const tab = (el.dataset.tab ?? 'fixed') as AuctionSubTab;
    state.auctionSubTab = tab;
    patchSlot('slot-right', renderRightHtml(), true);
  },
  'auc-buy': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const listingId = el.dataset.id ?? '';
    const expectedRevision = Number(el.dataset.rev ?? 0);
    if (!owner || !listingId) return;
    const proof = {
      owner,
      requestId: `ui_abuy_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      listingId,
      count: 1,
      expectedRevision
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'auction_buy', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('购买未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已购入寄售物品');
    }, '坊市购入中…');
  },
  'auc-cancel': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const listingId = el.dataset.id ?? '';
    const expectedRevision = Number(el.dataset.rev ?? 0);
    if (!owner || !listingId) return;
    const proof = {
      owner,
      requestId: `ui_acan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      listingId,
      expectedRevision
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'auction_cancel', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('撤单未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已撤销挂单');
    }, '撤销挂单中…');
  },
  'auc-bid-place': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const listingId = el.dataset.id ?? '';
    const expectedRevision = Number(el.dataset.rev ?? 0);
    const amount = Number(el.dataset.amount ?? 0);
    if (!owner || !listingId || amount <= 0) return;
    const proof = {
      owner,
      requestId: `ui_abid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      listingId,
      amount,
      expectedRevision
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'auction_bid', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('出价未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已举牌出价 ${amount} 灵石`);
    }, '举牌出价中…');
  },
  'auc-fair-enter': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = el.dataset.fair ?? '';
    if (!owner || !fairId) return;
    const proof = { owner, requestId: `ui_fent_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, fairId };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_enter', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('入场未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已步入专场拍卖会场');
    }, '步入会场中…');
  },
  'auc-fair-leave': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = el.dataset.fair ?? '';
    if (!owner || !fairId) return;
    const proof = { owner, requestId: `ui_flve_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, fairId };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_leave', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('离场未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已离开拍卖会场（委托代拍继续有效）');
    }, '离开会场中…');
  },
  'auc-fair-bid': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = el.dataset.fair ?? '';
    const seq = Number(el.dataset.seq ?? 0);
    const price = Number(el.dataset.price ?? 0);
    const revision = Number(el.dataset.rev ?? 0);
    if (!owner || !fairId || seq < 1 || price < 1) return;
    const proof = { owner, requestId: `ui_fbid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, fairId, seq, price, revision };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_bid', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('会场举牌未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已在拍卖会举牌 ${price} 灵石`);
    }, '拍卖会举牌中…');
  },
  'auc-fair-withdraw': (el) => {
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = el.dataset.fair ?? '';
    const seq = Number(el.dataset.seq ?? 0);
    if (!owner || !fairId || seq < 1) return;
    const proof = { owner, requestId: `ui_fwd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, fairId, seq };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_withdraw', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('撤回送拍未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已撤回本场送拍');
    }, '撤回送拍中…');
  },
  'world-chat-tab': (el) => {
    const ch = el.dataset.ch ?? 'world';
    state.chatChannel = ch;
    void fetchWorldChat().then(() => {
      patchSlot('slot-right', renderRightHtml(), true);
      const wcl = document.getElementById('world-chat-list');
      if (wcl) wcl.scrollTop = wcl.scrollHeight;
    });
  },
  'world-incident-act': (el) => {
    const cardIdx = Number(el.dataset.card);
    const isReward = el.dataset.reward === '1';
    const cards = arr(rec(rec(state.status.snapshot).worldIncidentUi).cards).map(rec);
    const card = cards[cardIdx];
    const ctl = isReward
      ? rec(rec(card?.reward).control)
      : arr(card?.controls).map(rec)[Number(el.dataset.ctl)];
    const act = rec(ctl?.action);
    const type = str(act.type);
    if (!type) return;
    const confirmMsg = el.dataset.confirm || str(ctl?.confirm);
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    const reqBody = rec(ctl?.request);
    const payload: Record<string, unknown> = Object.keys(reqBody).length > 0
      ? {
          ...act,
          text: JSON.stringify({
            ...reqBody,
            requestId: `ui_wi_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
          })
        }
      : act;
    void withBusy(async () => {
      const r = await api.action(payload);
      const d = rec(r.data);
      appendOutcomeEvents(d);
      if (!r.ok) showToast('未能执行：' + errorLabel(str(d.error) || r.error || 'unknown'), true);
      else showToast(isReward ? '已领取事件功勋' : '已提交世界事件行动');
    }, '响应天下大势中…');
  },
  'party-act': (el) => {
    const pathKey = el.dataset.path ?? '';
    const ctl = resolvePartyControl(pathKey);
    const type = str(ctl?.type);
    if (!ctl || !type) return;
    const confirmMsg = el.dataset.confirm ?? '';
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    const payload = {
      ...rec(ctl.payload),
      requestId: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    };
    void withBusy(async () => {
      const r = await api.action({ type, text: JSON.stringify(payload) });
      const d = rec(r.data);
      appendOutcomeEvents(d);
      if (!r.ok) showToast(str(d.error) || r.error || '同行小队操作未成', true);
    }, '小队行动中…');
  },
  'secret-realm-act': (el) => {
    const srKey = el.dataset.sr ?? '';
    const act = resolveSecretRealmAction(srKey);
    if (!act || !str(act.type)) return;
    void withBusy(async () => {
      const r = await api.action(act);
      const d = rec(r.data);
      appendOutcomeEvents(d);
      if (!r.ok) showToast('秘境行动未成：' + (str(d.error) || r.error || 'unknown'), true);
    }, '秘境探索中…');
  },
  'clan-probe': () => {
    void withBusy(async () => {
      const r = await api.hiddenClanProbe();
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '已感应阵意。' : '暂未识破隐阵');
      if (d.discovered) {
        pushLog({ key: `clan-disc:${Date.now()}`, kind: 'encounter', tag: '隐世家族', text: msg });
        const clanName = str(rec(d.clan).name, '隐世门庭');
        showCeremony(`识破隐阵 · ${clanName}`, '隐世世家已录入「大势」名录');
      }
      showToast(msg, !r.ok || !d.discovered);
    }, '神识察微中…');
  },
  'dyn-feature-interact': () => {
    void withBusy(async () => {
      const r = await api.dynamicFeatureInteract();
      const d = rec(r.data);
      const msg = str(d.message) || (r.ok ? '已查探秘地奇物。' : '暂不可查探：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) {
        pushLog({ key: `dyn-feat:${Date.now()}`, kind: 'encounter', tag: '秘地奇物', text: msg });
        if (bool(d.isWorldFirst)) {
          showCeremony('全服首启秘地奇物', str(d.rewardSummary) || msg);
        }
      }
      showToast(msg, !r.ok);
    }, '查探秘地奇物中…');
  },
  'clan-forge': (el) => {
    const id = el.dataset.id ?? '';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.hiddenClanForge(id);
      if (r.ok) showToast(rec(r.data).upgraded ? '已探明此隐世家族底蕴' : '沿用既有记述');
      else showToast('探源未果：' + (r.error ?? 'unknown'), true);
    }, '探源世家居所中…');
  },
  'clan-interact': (el) => {
    const id = el.dataset.id ?? '';
    const kind = (el.dataset.kind ?? 'pay_respect') as 'pay_respect' | 'secret_errand' | 'consult_lore';
    if (!id) return;
    void withBusy(async () => {
      const r = await api.hiddenClanInteract(id, kind);
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '拜会落定' : '未能拜会：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.text) pushLog({ key: `clan-act:${id}:${Date.now()}`, kind: 'encounter', tag: '隐世家族', text: msg });
      showToast(msg, !r.ok);
    }, '登门拜会中…');
  },
  'clan-refer': (el) => {
    const clanId = el.dataset.clan ?? '';
    const targetId = el.dataset.target ?? '';
    if (!clanId || !targetId) return;
    void withBusy(async () => {
      const r = await api.hiddenClanRefer(clanId, targetId);
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '已签发引荐拜帖' : '引荐失败：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) pushLog({ key: `clan-ref:${clanId}:${Date.now()}`, kind: 'encounter', tag: '引荐拜帖', text: msg });
      showToast(msg, !r.ok);
    }, '递交引荐拜帖中…');
  },
  'campaign-contribute': (el) => {
    const campaignId = el.dataset.id ?? '';
    const contribKind = el.dataset.kind ?? '';
    if (!campaignId || !contribKind) return;
    void withBusy(async () => {
      const r = await api.campaignContribute({
        campaignId,
        contribKind,
        side: state.campaignSide,
        idempotencyKey: `ui_${campaignId}_${contribKind}_${Date.now()}`
      });
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '已提交战役贡献' : '贡献失败：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) pushLog({ key: `camp:${campaignId}:${Date.now()}`, kind: 'encounter', tag: '跨势力战役', text: msg });
      showToast(msg, !r.ok);
    }, '驰援战役中…');
  },
  'campaign-claim': (el) => {
    const campaignId = el.dataset.id ?? '';
    if (!campaignId) return;
    void withBusy(async () => {
      const r = await api.campaignClaim(campaignId);
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '已领取战役功赏' : '领取失败：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) pushLog({ key: `camp-claim:${campaignId}:${Date.now()}`, kind: 'encounter', tag: '战役功赏', text: msg });
      showToast(msg, !r.ok);
    }, '领取功赏中…');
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
      resetAccountUiState();
      state.settingsOpen = false;
      state.confirmRestart = false;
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
    state.routeDirty = false;
    void withBusy(async () => {
      const r = await api.hostConfig({ path: [...DEFAULT_ROUTE_LOCS] });
      if (!r.ok) showToast('恢复默认失败：' + errorLabel(r.error ?? 'unknown'), true);
      else showToast('已恢复并保存默认游历路线');
    });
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
  'open-living-world': () => {
    state.livingWorldOpen = true;
    renderModals();
    void api.livingNpcWorld().then(r => { if (r.ok && r.data) state.livingWorldData = rec(r.data); renderModals(); });
  },
  'refresh-living-world': () => {
    void api.livingNpcWorld().then(r => { if (r.ok && r.data) state.livingWorldData = rec(r.data); renderModals(); });
  },
  'living-world-tab': (el) => {
    const t = el.dataset.tab ?? 'all';
    if (t === 'all' || t === 'gatherings' || t === 'troupes' || t === 'factions' || t === 'conflicts' || t === 'bounties' || t === 'legacy' || t === 'rumors') {
      state.livingWorldTab = t;
      renderModals();
    }
  },
  'close-living-world': () => { state.livingWorldOpen = false; renderModals(); },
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
      if (r.ok) {
        const affair = rec(rec(r.data).affair);
        const title = str(affair.title, '宗门近况');
        const notice = str(affair.notice);
        pushLog({
          key: `sect-aff:${Date.now()}`,
          kind: 'summary',
          tag: '宗门问讯',
          text: notice ? `打听到「${title}」：${notice}` : `已打听本周期宗门风波「${title}」。`
        });
        showToast(r.data?.upgraded ? '已打听到本周期宗门风波' : '沿用本周期宗门近况');
      } else {
        showToast(`问讯失败：${errorLabel(r.error ?? '未知原因')}`, true);
      }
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
    state.npcActionSubTab = '';
    if (!state.talkTargetId) state.npcActionView = null;
    patchSlot('slot-scene', renderSceneCardHtml());
    patchSlot('slot-dock', renderDockHtml());
    if (state.talkTargetId) {
      void fetchNpcActions(state.talkTargetId, { notifyUnavailable: true }).then(() => {
        patchSlot('slot-scene', renderSceneCardHtml());
        patchSlot('slot-dock', renderDockHtml());
      });
      const input = document.getElementById('talk-input') as HTMLInputElement | null;
      input?.focus();
    }
  },
  'npc-close-card': () => {
    state.talkTargetId = '';
    state.npcActionView = null;
    state.npcActionSubTab = '';
    patchSlot('slot-scene', renderSceneCardHtml());
    patchSlot('slot-dock', renderDockHtml());
  },
  'npc-subtab': (el) => {
    const tab = (el.dataset.tab ?? '') as '' | 'gift' | 'shop' | 'craft';
    state.npcActionSubTab = state.npcActionSubTab === tab ? '' : tab;
    patchSlot('slot-scene', renderSceneCardHtml());
  },
  'npc-mediate': (el) => {
    const conflictId = el.dataset.id ?? '';
    const stance = (el.dataset.stance ?? 'mediate') as 'mediate' | 'side_a' | 'side_b';
    if (!conflictId) return;
    void withBusy(async () => {
      const r = await api.livingNpcMediate(conflictId, stance);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已介入此桩纠纷' : '调停未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `mediate:${conflictId}:${Date.now()}`, kind: 'fact', tag: '江湖调停', text: msg });
      if (state.livingWorldOpen) {
        const lw = await api.livingNpcWorld();
        if (lw.ok && lw.data) state.livingWorldData = rec(lw.data);
        renderModals();
      }
      showToast(msg, !(r.ok && d.ok));
    }, '居中周旋中…');
  },
  'npc-bounty-fulfill': (el) => {
    const bountyId = el.dataset.id ?? '';
    if (!bountyId) return;
    void withBusy(async () => {
      const r = await api.livingNpcBountyFulfill(bountyId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已交付悬赏物资' : '悬赏交付失败：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `bounty:${bountyId}:${Date.now()}`, kind: 'fact', tag: '解囊交料', text: msg });
      if (state.livingWorldOpen) {
        const lw = await api.livingNpcWorld();
        if (lw.ok && lw.data) state.livingWorldData = rec(lw.data);
        renderModals();
      }
      showToast(msg, !(r.ok && d.ok));
    }, '清点交料中…');
  },
  'npc-craft-order': (el) => {
    const npcId = el.dataset.id ?? '';
    const recipeId = el.dataset.recipe ?? '';
    if (!npcId || !recipeId) return;
    void withBusy(async () => {
      const r = await api.livingNpcCraft(npcId, recipeId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '定制已完成' : '定制未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `craft:${npcId}:${recipeId}:${Date.now()}`, kind: 'fact', tag: '带料定制', text: msg });
      showToast(msg, !(r.ok && d.ok));
    }, '开炉定制中…');
  },
  'npc-gathering-attend': (el) => {
    const gatheringId = el.dataset.id ?? '';
    if (!gatheringId) return;
    void withBusy(async () => {
      const r = await api.livingNpcAttendGathering(gatheringId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已赴雅集盛会' : '赴会未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `gath:${gatheringId}:${Date.now()}`, kind: 'fact', tag: '节令雅集', text: msg });
      if (state.livingWorldOpen) {
        const lw = await api.livingNpcWorld();
        if (lw.ok && lw.data) state.livingWorldData = rec(lw.data);
        renderModals();
      }
      showToast(msg, !(r.ok && d.ok));
    }, '步入会场中…');
  },
  'npc-guidance': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    void withBusy(async () => {
      const r = await api.livingNpcGuidance(npcId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已得前辈指点' : '请益未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `guide:${npcId}:${Date.now()}`, kind: 'fact', tag: '名师指点', text: msg });
      showToast(msg, !(r.ok && d.ok));
    }, '拱手请益中…');
  },
  'npc-rumor-inquire': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    void withBusy(async () => {
      const r = await api.livingNpcRumor(npcId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '打听得几则风闻' : '打听未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `rumor:${npcId}:${Date.now()}`, kind: 'dialogue', tag: '市井风闻', text: msg });
      showToast(msg, !(r.ok && d.ok));
    }, '打听市井风闻中…');
  },
  'npc-troupe-assist': (el) => {
    const troupeId = el.dataset.id ?? '';
    if (!troupeId) return;
    void withBusy(async () => {
      const r = await api.livingNpcAssistTroupe(troupeId);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已护持结伴小队' : '护持未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `troupe:${troupeId}:${Date.now()}`, kind: 'fact', tag: '结伴护持', text: msg });
      if (state.livingWorldOpen) {
        const lw = await api.livingNpcWorld();
        if (lw.ok && lw.data) state.livingWorldData = rec(lw.data);
        renderModals();
      }
      showToast(msg, !(r.ok && d.ok));
    }, '同行护持中…');
  },
  'npc-faction-intervene': (el) => {
    const opId = el.dataset.id ?? '';
    const choice = (el.dataset.choice ?? 'support') as 'support' | 'broker' | 'oppose';
    if (!opId) return;
    void withBusy(async () => {
      const r = await api.livingNpcFactionIntervene(opId, choice);
      const d = rec(r.data);
      const msg = str(d.text) || (r.ok && d.ok ? '已介入帮派交涉' : '介入未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok && d.ok) pushLog({ key: `faction:${opId}:${Date.now()}`, kind: 'fact', tag: '帮派交涉', text: msg });
      if (state.livingWorldOpen) {
        const lw = await api.livingNpcWorld();
        if (lw.ok && lw.data) state.livingWorldData = rec(lw.data);
        renderModals();
      }
      showToast(msg, !(r.ok && d.ok));
    }, '介入帮派交涉中…');
  },
  'npc-gift-send': (el) => {
    const npcId = el.dataset.id ?? '';
    const itemName = el.dataset.item ?? '';
    if (!npcId || !itemName) return;
    void withBusy(async () => {
      const r = await api.npcGift(npcId, itemName);
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '赠礼成功' : '赠礼失败：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) pushLog({ key: `gift:${npcId}:${Date.now()}`, kind: 'dialogue', tag: '人物赠礼', text: msg });
      showToast(msg, !r.ok);
    }, '递上礼赠中…');
  },
  'npc-spar': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    void withBusy(async () => {
      const r = await api.npcSpar(npcId);
      const d = rec(r.data);
      const msg = str(d.text) || str(d.message) || (r.ok ? '切磋落定' : '切磋未成：' + (str(d.error) || r.error || 'unknown'));
      if (r.ok) pushLog({ key: `spar:${npcId}:${Date.now()}`, kind: 'encounter', tag: '点到为止切磋', text: msg });
      showToast(msg, !r.ok);
    }, '切磋过招中…');
  },
  'npc-ai-event': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    void withBusy(async () => {
      const r = await api.npcAiEvent(npcId);
      const d = rec(r.data);
      if (r.ok && d.ok) {
        const title = str(rec(d.proposal).title, '人物互动');
        state.dockSecondaryOpen = false;
        pushLog({
          key: `npc-ev:${npcId}:${Date.now()}`,
          kind: str(d.source) === 'ai' ? 'ai' : 'encounter',
          tag: str(d.source) === 'ai' ? 'AI 人物互动' : '人物互动',
          text: `触发与对方相关的随机事件「${title}」，请在下方拍板抉择。`
        });
        requestAnimationFrame(() => {
          document.querySelector('#slot-dock .encounter-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      } else {
        showToast(str(d.message) || str(d.error) || r.error || '暂未能触发随机互动', true);
      }
    }, '大模型推演人物互动中…');
  },
  'npc-frontier-quest': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    void withBusy(async () => {
      const r = await api.npcFrontierQuest(npcId);
      const d = rec(r.data);
      if (r.ok && d.ok) {
        const branchTitle = str(d.branchTitle, '新辟秘地');
        const reused = bool(d.reused);
        const msg = str(d.message, `已接下「${branchTitle}」探秘委托。`);
        pushLog({
          key: `npc-frontier:${npcId}:${Date.now()}`,
          kind: str(d.source) === 'ai' ? 'ai' : 'encounter',
          tag: reused ? '秘地传闻委托' : '探秘委托 · 辟径',
          text: msg
        });
        showCeremony(
          reused ? `秘地委托 · ${branchTitle}` : `辟径承托 · ${branchTitle}`,
          reused ? '线索已记入舆图，前往细搜并回禀交付' : '新辟地界已入大地图，前往细搜并回禀交付'
        );
        showToast(msg);
      } else {
        showToast(str(d.message) || str(d.error) || r.error || '暂未能承接探秘委托', true);
      }
    }, '大模型推演秘地委托中…');
  },
  'npc-shop-buy': (el) => {
    const id = el.dataset.id ?? '';
    const name = el.dataset.item ?? '';
    if (!id || !name) return;
    const payload: Record<string, unknown> = { type: 'buy', id, name };
    if (el.dataset.rev !== undefined) payload.tradeRevision = Number(el.dataset.rev);
    if (el.dataset.quote !== undefined) payload.quotedPrice = Number(el.dataset.quote);
    void withBusy(async () => {
      const r = await api.action(payload);
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('购买未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已购入「${name}」`);
    }, '交易购入中…');
  },
  'npc-shop-sell': (el) => {
    const id = el.dataset.id ?? '';
    const name = el.dataset.item ?? '';
    if (!id || !name) return;
    const payload: Record<string, unknown> = { type: 'sell', id, name };
    if (el.dataset.rev !== undefined) payload.tradeRevision = Number(el.dataset.rev);
    void withBusy(async () => {
      const r = await api.action(payload);
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('出售未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已售出「${name}」`);
    }, '交易出售中…');
  },
  'npc-party-invite': (el) => {
    const npcId = el.dataset.id ?? '';
    if (!npcId) return;
    const snap = rec(state.status.snapshot);
    const cands = arr(rec(snap.partyUi).candidates).map(rec);
    const match = cands.find(c => str(c.id) === 'npc:' + npcId);
    const ctl = rec(match?.control);
    if (!str(ctl.type) || !bool(ctl.enabled)) {
      showToast(str(ctl.reason) || '暂不可邀请对方入队', true);
      return;
    }
    const payload = {
      ...rec(ctl.payload),
      requestId: `ui_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    };
    void withBusy(async () => {
      const r = await api.action({ type: str(ctl.type), text: JSON.stringify(payload) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('邀请未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast('已邀请对方加入同行小队');
    }, '邀请同行中…');
  },
  'npc-party-create-invite': (el) => {
    const npcId = el.dataset.id ?? '';
    const owner = str(rec(rec(state.status.snapshot).player).id);
    if (!npcId || !owner) return;
    void withBusy(async () => {
      const createPayload = {
        owner,
        expectedRevision: 0,
        requestId: `ui_pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      };
      const cr = await api.action({ type: 'party_create', text: JSON.stringify(createPayload) });
      appendOutcomeEvents(rec(cr.data));
      if (!cr.ok) {
        showToast('建队未成：' + errorLabel(str(rec(cr.data).error) || cr.error || 'unknown'), true);
        return;
      }
      const stRes = await api.hostStatus();
      const freshSnap = rec(rec(stRes.data).snapshot);
      const cands = arr(rec(freshSnap.partyUi).candidates).map(rec);
      const match = cands.find(c => str(c.id) === 'npc:' + npcId);
      const ctl = rec(match?.control);
      if (!str(ctl.type) || !bool(ctl.enabled)) {
        showToast(str(ctl.reason) || '已建队，但对方暂不可入队', true);
        return;
      }
      const invPayload = {
        ...rec(ctl.payload),
        requestId: `ui_pi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      };
      const ir = await api.action({ type: str(ctl.type), text: JSON.stringify(invPayload) });
      appendOutcomeEvents(rec(ir.data));
      if (!ir.ok) showToast('邀请未成：' + errorLabel(str(rec(ir.data).error) || ir.error || 'unknown'), true);
      else showToast('已创建同行小队并邀请对方入队');
    }, '建队并邀同行中…');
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
  'mobile-tab': (el) => {
    const t = el.dataset.tab as MobileTab | undefined;
    if (!t || !['play', 'role', 'world'].includes(t)) return;
    state.mobileTab = t;
    syncMobileNav();
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    const nav = document.getElementById('narrative');
    const jumpBtn = document.getElementById('jump-bottom');
    if (nav) updateJumpBottomButton(nav, jumpBtn);
  },
  'bag-select': (el) => {
    state.bagSel = el.dataset.key ?? '';
    state.bagDropConfirm = '';
    patchSlot('slot-left', renderLeftHtml(), true);
  },
  'bag-filter': (el) => {
    const f = el.dataset.filter as BagFilter | undefined;
    if (!f || !['all', 'use', 'equip', 'other'].includes(f)) return;
    state.bagFilter = f;
    state.bagDropConfirm = '';
    patchSlot('slot-left', renderLeftHtml(), true);
  },
  'bag-focus-item': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    const inv = arr(rec(rec(state.status.snapshot).player).inventoryView).map(rec);
    const hit = inv.find(v => str(v.name) === name && v.equipped === true) ?? inv.find(v => str(v.name) === name);
    state.bagFilter = 'all';
    state.bagDropConfirm = '';
    if (hit) state.bagSel = str(hit.key, str(hit.name));
    patchSlot('slot-left', renderLeftHtml(), true);
    requestAnimationFrame(() => {
      document.querySelector('#slot-left .bag-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  },
  'bag-learn': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'learn', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能参悟：' + errorLabel(r.error ?? ''), true);
    });
  },
  'item-use': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    const fromBt = state.breakthroughOpen;
    void withBusy(async () => {
      const r = await api.action({ type: 'use', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能使用：' + (r.error ?? ''), true);
      else if (fromBt && name === '引气丹') state.breakthroughOpen = false;
    });
  },
  'item-equip': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'equip', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能装备：' + errorLabel(r.error ?? ''), true);
      else showToast(`已佩上「${name}」`);
    });
  },
  'item-unequip': (el) => {
    const name = el.dataset.name ?? '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'unequip', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能卸下：' + errorLabel(r.error ?? ''), true);
      else showToast(`已卸下「${name}」`);
    });
  },
  'item-drop': (el) => {
    const key = el.dataset.key ?? el.dataset.name ?? '';
    if (!key) return;
    state.bagDropConfirm = key;
    patchSlot('slot-left', renderLeftHtml(), true);
  },
  'item-drop-cancel': () => {
    state.bagDropConfirm = '';
    patchSlot('slot-left', renderLeftHtml(), true);
  },
  'item-drop-confirm': (el) => {
    const name = el.dataset.name ?? '';
    state.bagDropConfirm = '';
    if (!name) return;
    void withBusy(async () => {
      const r = await api.action({ type: 'drop', name });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('未能丢弃：' + (r.error ?? ''), true);
      else showToast(`已丢弃「${name}」`);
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
    state.npcActionView = null;
    state.npcActionSubTab = '';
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
  if (target.dataset.mask === 'account') { state.accountOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'settings') { state.settingsOpen = false; state.confirmRestart = false; renderModals(); return; }
  if (target.dataset.mask === 'bio') { state.bioOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'summary') { state.summaryOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'bonds') { state.bondsOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'living-world') { state.livingWorldOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'map') { state.mapOpen = false; state.mapSelectedLoc = ''; renderModals(); return; }
  if (target.dataset.mask === 'hotkeys') { state.hotkeysOpen = false; renderModals(); return; }
  if (target.dataset.mask === 'breakthrough') { state.breakthroughOpen = false; renderModals(); return; }

  const el = target.closest('[data-act]') as HTMLElement | null;
  if (state.topMoreOpen && (!el || el.dataset.act !== 'toggle-top-more')) {
    state.topMoreOpen = false;
    patchSlot('slot-topbar', renderTopbarHtml());
  }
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
  if (!form) return;
  const fName = form.dataset.form ?? '';
  if (['account-bind', 'account-register', 'account-login', 'account-rename', 'save-ai'].includes(fName)) {
    ev.preventDefault();
    handlers[fName]?.(form);
    return;
  }
  if (form.dataset.form === 'auc-list') {
    ev.preventDefault();
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const sel = document.getElementById('auc-list-item') as HTMLSelectElement | null;
    const itemKey = sel?.value ?? '';
    const maxAvail = Number(sel?.selectedOptions[0]?.dataset.max ?? 99);
    const count = Math.max(1, Math.trunc(Number((document.getElementById('auc-list-count') as HTMLInputElement | null)?.value ?? 1)));
    const unitPrice = Math.max(1, Math.trunc(Number((document.getElementById('auc-list-price') as HTMLInputElement | null)?.value ?? 10)));
    if (!owner || !itemKey) return;
    if (count > maxAvail) {
      showToast(`行囊中「${itemKey}」只有 ${maxAvail} 件，请调低寄售数量`, true);
      return;
    }
    const ts = Date.now();
    const proof = {
      owner,
      requestId: `ui_alist_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      listingId: `lst_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      itemKey,
      count,
      unitPrice,
      currency: 'low',
      expiresAtUtc: ts + 24 * 3600_000
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'auction_list', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('上架失败：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已上架 ${itemKey} ×${count}（${unitPrice}灵石/件）`);
    }, '坊市上架中…');
    return;
  }
  if (form.dataset.form === 'auc-bid-open') {
    ev.preventDefault();
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const sel = document.getElementById('auc-bid-item') as HTMLSelectElement | null;
    const itemKey = sel?.value ?? '';
    const maxAvail = Number(sel?.selectedOptions[0]?.dataset.max ?? 99);
    const count = Math.max(1, Math.trunc(Number((document.getElementById('auc-bid-count') as HTMLInputElement | null)?.value ?? 1)));
    const startPrice = Math.max(1, Math.trunc(Number((document.getElementById('auc-bid-start') as HTMLInputElement | null)?.value ?? 15)));
    if (!owner || !itemKey) return;
    if (count > maxAvail) {
      showToast(`行囊中「${itemKey}」只有 ${maxAvail} 件，请调低开拍数量`, true);
      return;
    }
    const ts = Date.now();
    const proof = {
      owner,
      requestId: `ui_abopen_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      listingId: `bid_${ts}_${Math.random().toString(36).slice(2, 6)}`,
      itemKey,
      count,
      startPrice,
      currency: 'low',
      durationMs: 3600_000
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'auction_bid_open', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('开拍失败：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已开拍 ${itemKey} ×${count}（起拍 ${startPrice}灵石）`);
    }, '竞价开拍中…');
    return;
  }
  if (form.dataset.form === 'auc-fair-consign') {
    ev.preventDefault();
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = form.dataset.fair ?? '';
    const sel = document.getElementById('auc-fair-item') as HTMLSelectElement | null;
    const itemKey = sel?.value ?? '';
    const maxAvail = Number(sel?.selectedOptions[0]?.dataset.max ?? 99);
    const count = Math.max(1, Math.trunc(Number((document.getElementById('auc-fair-count') as HTMLInputElement | null)?.value ?? 1)));
    const price = Math.max(1, Math.trunc(Number((document.getElementById('auc-fair-price') as HTMLInputElement | null)?.value ?? 20)));
    if (!owner || !fairId || !itemKey) return;
    if (count > maxAvail) {
      showToast(`行囊中「${itemKey}」只有 ${maxAvail} 件，请调低送拍数量`, true);
      return;
    }
    const proof = {
      owner,
      requestId: `ui_fcon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      fairId,
      itemKey,
      count,
      price,
      currency: 'low'
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_consign', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('送拍失败：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已送拍 ${itemKey} ×${count}`);
    }, '送拍登记中…');
    return;
  }
  if (form.dataset.form === 'auc-fair-proxy') {
    ev.preventDefault();
    const owner = str(rec(rec(state.status.snapshot).player).id);
    const fairId = form.dataset.fair ?? '';
    const seq = Number(form.dataset.seq ?? 0);
    const minCeiling = Math.max(1, Number(form.dataset.min ?? 1));
    const input = form.querySelector('input[name="ceiling"]') as HTMLInputElement | null;
    const price = Math.trunc(Number(input?.value ?? 0));
    if (!owner || !fairId || seq < 1) return;
    if (!Number.isFinite(price) || price < minCeiling) {
      showToast(`委托上限不能低于 ${minCeiling} 灵石`, true);
      return;
    }
    const proof = {
      owner,
      requestId: `ui_fpx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      fairId,
      seq,
      price
    };
    void withBusy(async () => {
      const r = await api.action({ type: 'fair_proxy', text: JSON.stringify(proof) });
      appendOutcomeEvents(rec(r.data));
      if (!r.ok) showToast('委托代拍未成：' + errorLabel(str(rec(r.data).error) || r.error || 'unknown'), true);
      else showToast(`已提交 #${seq} 委托代拍（上限 ${price} 灵石）`);
    }, '提交委托代拍中…');
    return;
  }
  if (form.dataset.form === 'world-chat') {
    ev.preventDefault();
    const input = document.getElementById('world-chat-input') as HTMLInputElement | null;
    const text = (input?.value ?? state.chatDraft).trim();
    if (!text) return;
    state.chatDraft = '';
    if (input) input.value = '';
    void (async () => {
      const r = await api.worldChatSend(state.chatChannel, text);
      if (!r.ok) {
        const err = str(rec(r.data).error) || r.error || 'unknown';
        showToast(err === 'rate_limited' ? '传音太频繁，请稍候片刻' : '传音失败：' + err, true);
        return;
      }
      await fetchWorldChat();
      patchSlot('slot-right', renderRightHtml(), true);
      const wcl = document.getElementById('world-chat-list');
      if (wcl) wcl.scrollTop = wcl.scrollHeight;
    })();
    return;
  }
  if (form.dataset.form !== 'talk') return;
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

  const syncTargetId = target.dataset.aucSync;
  if (syncTargetId && target instanceof HTMLSelectElement) {
    const maxAvail = Math.max(1, Number(target.selectedOptions[0]?.dataset.max ?? 1));
    const countInput = document.getElementById(syncTargetId) as HTMLInputElement | null;
    if (countInput) {
      countInput.max = String(maxAvail);
      if (Number(countInput.value) > maxAvail) countInput.value = String(maxAvail);
    }
    return;
  }

  const campSide = target.dataset.campSide as CampaignSide | undefined;
  if (campSide) {
    state.campaignSide = campSide;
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

let mapSearchComposing = false;
document.addEventListener('compositionstart', (ev) => {
  if ((ev.target as HTMLElement | null)?.id === 'map-search') mapSearchComposing = true;
});
document.addEventListener('compositionend', (ev) => {
  const target = ev.target as HTMLInputElement | null;
  if (target && target.id === 'map-search') {
    mapSearchComposing = false;
    state.mapSearch = target.value;
    const pos = target.selectionStart ?? target.value.length;
    renderModals();
    const fresh = document.getElementById('map-search') as HTMLInputElement | null;
    if (fresh) { fresh.focus(); fresh.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('input', (ev) => {
  const target = ev.target as HTMLElement | null;
  if (target && target.id === 'talk-input') {
    state.talkDraft = (target as HTMLInputElement).value;
  } else if (target && target.id === 'world-chat-input') {
    state.chatDraft = (target as HTMLInputElement).value;
  } else if (target && target.id === 'map-search' && !mapSearchComposing) {
    const inp = target as HTMLInputElement;
    state.mapSearch = inp.value;
    const pos = inp.selectionStart ?? inp.value.length;
    renderModals();
    const fresh = document.getElementById('map-search') as HTMLInputElement | null;
    if (fresh) { fresh.focus(); fresh.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && isAnyModalOpen()) {
    state.accountOpen = false;
    state.settingsOpen = false;
    state.confirmRestart = false;
    state.bioOpen = false;
    state.summaryOpen = false;
    state.bondsOpen = false;
    state.livingWorldOpen = false;
    state.mapOpen = false;
    state.mapSelectedLoc = '';
    state.hotkeysOpen = false;
    state.breakthroughOpen = false;
    renderModals();
    return;
  }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const active = document.activeElement;
  if (
    active instanceof Element &&
    active.getAttribute('role') === 'button' &&
    active.hasAttribute('data-act') &&
    (ev.key === 'Enter' || ev.key === ' ')
  ) {
    ev.preventDefault();
    const act = active.getAttribute('data-act') ?? '';
    handlers[act]?.(active as HTMLElement);
    return;
  }
  if (active instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) return;

  if (ev.key === '?' || (ev.key === '/' && ev.shiftKey)) {
    ev.preventDefault();
    state.hotkeysOpen = !state.hotkeysOpen;
    renderModals();
    return;
  }
  if (ev.key.toLowerCase() === 'm') {
    ev.preventDefault();
    state.mapOpen = !state.mapOpen;
    renderModals();
    if (state.mapOpen) centerSvgMapOnHere();
    return;
  }
  if (isAnyModalOpen() || state.busy) return;

  const k = ev.key.toLowerCase();
  if (['1', '2', '3', '4', '5'].includes(k)) {
    const dockChoices = Array.from(document.querySelectorAll('#slot-dock .choice:not(:disabled)')) as HTMLElement[];
    const partyChoices = dockChoices.length
      ? []
      : (Array.from(document.querySelectorAll('#slot-scene .party-battle-box [data-party-battle-btn]:not(:disabled)')) as HTMLElement[]);
    const choices = dockChoices.length ? dockChoices : partyChoices;
    const idx = Number(k) - 1;
    if (choices[idx]) {
      ev.preventDefault();
      choices[idx]!.click();
    }
    return;
  }
  if (k === 'h') {
    ev.preventDefault();
    const running = str(state.status.status, 'idle') === 'running';
    if (running) handlers['host-pause']?.(document.body);
    else handlers['host-start']?.(document.body);
    return;
  }
  if (hasBlockingDecision() && !state.dockSecondaryOpen) return;

  const dirMap: Record<string, string> = {
    w: 'n', arrowup: 'n',
    s: 's', arrowdown: 's',
    a: 'w', arrowleft: 'w',
    d: 'e', arrowright: 'e'
  };
  if (dirMap[k]) {
    const dir = dirMap[k]!;
    const btn = document.querySelector(`#slot-dock [data-act="exit"][data-dir="${dir}"]:not(:disabled)`) as HTMLElement | null;
    if (btn) {
      ev.preventDefault();
      btn.click();
    }
    return;
  }
  if (ev.code === 'Space') {
    ev.preventDefault();
    handlers['host-step']?.(document.body);
    return;
  }
  if (k === 'r') {
    const restBtn = Array.from(document.querySelectorAll('#slot-dock [data-act="quick"]:not(:disabled)'))
      .find(el => el.textContent?.includes('歇息')) as HTMLElement | undefined;
    if (restBtn) { ev.preventDefault(); restBtn.click(); }
    return;
  }
  if (k === 'l') {
    const lookBtn = Array.from(document.querySelectorAll('#slot-dock [data-act="quick"]:not(:disabled)'))
      .find(el => el.textContent?.includes('观察')) as HTMLElement | undefined;
    if (lookBtn) { ev.preventDefault(); lookBtn.click(); }
  }
});

document.addEventListener('toggle', (ev) => {
  const el = ev.target as HTMLDetailsElement | null;
  if (!el) return;
  if (el.dataset.fold === 'left-details') {
    state.leftDetailsOpen = el.open;
  } else if (el.dataset.fold === 'left:fate') {
    state.leftFateOpen = el.open;
    try { localStorage.setItem('xiuxian_left_fate_fold', el.open ? '1' : '0'); } catch { /* ignore */ }
  } else if (el.dataset.fold?.startsWith('right:')) {
    state.rightFolds[el.dataset.fold.slice(6)] = el.open;
  } else if (el.dataset.fold === 'settings-dev') {
    state.settingsDevOpen = el.open;
  } else if (el.dataset.fold === 'dock-secondary') {
    state.dockSecondaryOpen = el.open;
  } else if (el.dataset.fold === 'battle-hist') {
    state.battleHistoryOpen = el.open;
  } else if (el.classList.contains('party-trials-fold') && el.open) {
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}, true);

function startPolling(): void {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || state.busy || isAnyModalOpen()) return;
    if (document.activeElement?.tagName === 'SELECT') return;
    const journey = rec(rec(state.status.snapshot).journey);
    if (str(journey.to)) {
      void api.action({ type: 'travel', name: 'step' }).then(r => {
        if (r.ok && r.data) appendOutcomeEvents(rec(r.data));
        return refresh(false);
      });
      return;
    }
    void refresh(false);
  }, 2600);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !state.busy) {
    void refresh(false);
  }
});

async function boot(): Promise<void> {
  applyThemeAndFont();
  mountShell();
  await ensureLogin();
  await refresh(true);
  startPolling();
}

void boot();
