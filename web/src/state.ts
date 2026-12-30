/**
 * 前端轻量状态容器与工具函数（统一管理接口数据、增量日志与模态状态）。
 */

export type Rec = Record<string, unknown>;

export type LogKind = 'fact' | 'ai' | 'encounter' | 'dialogue' | 'break' | 'summary' | 'ambient';

export interface LogEntry {
  key: string;
  kind: LogKind;
  tag: string;
  title?: string;
  text: string;
  time: string;
  /** 内部时间戳（仅实时日志写入，用于 3.5 秒窗口同文案去重） */
  ts?: number;
  /** 融合奇遇卡：附带可展开的原始规则事实与关键数值徽章 */
  ruleFact?: string;
  badges?: string[];
  compact?: boolean;
}

export interface BioFilter {
  kind: string;
  person: string;
  fromDay: string;
  toDay: string;
}

export type SettingsTab = 'model' | 'monitor' | 'role';
export type AccountTab = 'bind' | 'login' | 'rename';
export type CampaignSide = 'sect' | 'clan' | 'neutral';
export type RightTab = 'life' | 'world' | 'party' | 'auction' | 'chat';
export type MobileTab = 'play' | 'role' | 'world';
export type AuctionSubTab = 'fixed' | 'bid' | 'fair';
export type LogFilter = 'all' | 'encounter' | 'dialogue' | 'combat';
export type ThemeMode = 'paper' | 'ink';
export type FontScale = 'sm' | 'md' | 'lg';
export type BondsFilter = 'all' | 'ally' | 'rival' | 'here';
export type LivingWorldTab = 'all' | 'gatherings' | 'troupes' | 'factions' | 'conflicts' | 'bounties' | 'legacy' | 'rumors';
export type BagFilter = 'all' | 'use' | 'equip' | 'other';

export interface StatSnapshot {
  hp: number;
  mp: number;
  cult: number;
  stones: number;
  atk: number;
  realmName: string;
}

export interface StatDelta {
  key: 'hp' | 'mp' | 'cult' | 'stones' | 'atk';
  delta: number;
  until: number;
}

function loadPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    if (v && allowed.includes(v)) return v;
  } catch { /* 隐私模式兜底 */ }
  return fallback;
}

function loadBoolPref(key: string, fallback = false): boolean {
  try {
    const v = localStorage.getItem(key);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch { /* ignore */ }
  return fallback;
}

function loadSeenMap(key: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

export function saveChatSeenMap(map: Record<string, number>): void {
  try {
    localStorage.setItem('xiuxian_chat_seen', JSON.stringify(map));
  } catch { /* ignore */ }
}

export function chatMsgWatermark(m: Rec): number {
  const id = num(m.id, 0);
  const at = num(m.at, 0);
  return id > 0 ? id : at;
}

export function markChatChannelRead(channel: string, msgs: Rec[]): void {
  const ch = channel || 'world';
  let maxWm = state.chatLastSeen[ch] ?? 0;
  for (const m of msgs) {
    const wm = chatMsgWatermark(m);
    if (wm > maxWm) maxWm = wm;
  }
  state.chatLastSeen[ch] = maxWm;
  saveChatSeenMap(state.chatLastSeen);
}

export function unreadChatCount(): number {
  if (state.rightTab === 'chat') return 0;
  const ch = state.chatChannel || 'world';
  const seen = state.chatLastSeen[ch];
  if (seen === undefined) return 0;
  const myId = str(rec(rec(state.status.snapshot).player).id);
  let count = 0;
  for (const m of state.chatMessages) {
    const wm = chatMsgWatermark(m);
    if (wm > seen && (!myId || str(m.playerId) !== myId)) count++;
  }
  return count;
}

export function rec(v: unknown): Rec {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {};
}
export function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
export function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d;
}
export function num(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}
export function bool(v: unknown): boolean {
  return v === true;
}
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
export function pct(a: number, b: number): number {
  return b > 0 ? Math.max(0, Math.min(100, Math.round((a / b) * 100))) : 0;
}
export function nowTime(): string {
  return new Date().toTimeString().slice(0, 8);
}

export interface AppState {
  status: Rec;
  meInfo: Rec;
  ai: Rec;
  scarceItems: Rec[];
  summaryData: Rec;
  logs: LogEntry[];
  seenLogKeys: Set<string>;
  renderedLogKeys: Set<string>;
  hasUnreadLogs: boolean;
  historyHydratedFor: string;
  lastEventId: number;

  /** 弹窗状态 */
  accountOpen: boolean;
  accountTab: AccountTab;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  confirmRestart: boolean;
  bioOpen: boolean;
  bioFilter: BioFilter;
  bioData: Rec;
  bioSelected: string;
  bioFact: Rec | null;
  summaryOpen: boolean;
  bondsOpen: boolean;
  bondsData: Rec[];
  bondsFilter: BondsFilter;
  livingWorldOpen: boolean;
  livingWorldTab: LivingWorldTab;
  livingWorldData: Rec;
  mapOpen: boolean;
  mapTagFilter: string;
  mapSelectedLoc: string;
  mapSearch: string;
  mapZoom: number;
  hotkeysOpen: boolean;
  topMoreOpen: boolean;
  breakthroughOpen: boolean;
  btBreakPill: string;
  btProtectPill: string;
  pauseBannerDismissed: boolean;
  battleHistoryOpen: boolean;

  /** 阅读体验与日志分频 */
  logFilter: LogFilter;
  theme: ThemeMode;
  fontScale: FontScale;
  gazetteCollapsed: boolean;
  dynArtCollapsed: boolean;
  dynArtVersion: number;
  dockSecondaryOpen: boolean;
  expandedTraits: Set<string>;

  /** 视觉反馈（数值浮动增量、里程碑仪式横幅、AI 情境等待） */
  prevStats: StatSnapshot | null;
  statDeltas: StatDelta[];
  ceremony: { title: string; subtitle: string; until: number } | null;
  aiWaitFlavor: string;

  /** 跨地点传音玉简 & 战役立场 & 右栏页签 */
  rightTab: RightTab;
  /** 移动端底部页签（游历 / 角色行囊 / 江湖世事） */
  mobileTab: MobileTab;
  /** 设置弹窗「开发者·模型接口配置」是否展开 */
  settingsDevOpen: boolean;
  auctionSubTab: AuctionSubTab;
  chatOpen: boolean;
  chatChannel: string;
  chatChannels: Rec[];
  chatMessages: Rec[];
  chatLastSeen: Record<string, number>;
  chatDraft: string;
  campaignSide: CampaignSide;

  /** 局部交互状态 */
  readingEntry: string;
  talkTargetId: string;
  talkDraft: string;
  npcActionView: Rec | null;
  npcActionSubTab: '' | 'gift' | 'shop' | 'craft';
  routeDraft: string[];
  routeDirty: boolean;
  leftDetailsOpen: boolean;
  leftFateOpen: boolean;
  /** 右栏各可折叠分组的开合状态（未记录则用分组默认值） */
  rightFolds: Record<string, boolean>;
  /** 行囊当前选中物品的 key（inventoryView.key），空则默认第一项 */
  bagSel: string;
  bagFilter: BagFilter;
  bagDropConfirm: string;

  /** 请求状态 */
  busy: boolean;
  busyText: string;
  consecutiveNetErrors: number;

  /** Toast */
  toastMsg: string;
  toastBad: boolean;
}

export const state: AppState = {
  status: {},
  meInfo: {},
  ai: {},
  scarceItems: [],
  summaryData: {},
  logs: [],
  seenLogKeys: new Set(),
  renderedLogKeys: new Set(),
  hasUnreadLogs: false,
  historyHydratedFor: '',
  lastEventId: 0,

  accountOpen: false,
  accountTab: 'bind',
  settingsOpen: false,
  settingsTab: 'model',
  confirmRestart: false,
  bioOpen: false,
  bioFilter: { kind: 'all', person: '', fromDay: '', toDay: '' },
  bioData: { entries: [], facets: { people: [], periods: [], counts: {} } },
  bioSelected: '',
  bioFact: null,
  summaryOpen: false,
  bondsOpen: false,
  bondsData: [],
  bondsFilter: 'all',
  livingWorldOpen: false,
  livingWorldTab: 'all',
  livingWorldData: {},
  mapOpen: false,
  mapTagFilter: 'all',
  mapSelectedLoc: '',
  mapSearch: '',
  mapZoom: 1,
  hotkeysOpen: false,
  topMoreOpen: false,
  breakthroughOpen: false,
  btBreakPill: '',
  btProtectPill: '',
  pauseBannerDismissed: false,
  battleHistoryOpen: false,

  logFilter: 'all',
  theme: loadPref<ThemeMode>('xiuxian_theme', ['paper', 'ink'], 'paper'),
  fontScale: loadPref<FontScale>('xiuxian_font', ['sm', 'md', 'lg'], 'md'),
  gazetteCollapsed: loadBoolPref('xiuxian_gazette_fold', true),
  dynArtCollapsed: loadBoolPref('xiuxian_dyn_art_fold', false),
  dynArtVersion: 1,
  dockSecondaryOpen: false,
  expandedTraits: new Set(),

  prevStats: null,
  statDeltas: [],
  ceremony: null,
  aiWaitFlavor: '',

  rightTab: 'life',
  mobileTab: 'play',
  settingsDevOpen: false,
  auctionSubTab: 'fixed',
  chatOpen: true,
  chatChannel: 'world',
  chatChannels: [{ id: 'world', kind: 'world', label: '全服传音' }],
  chatMessages: [],
  chatLastSeen: loadSeenMap('xiuxian_chat_seen'),
  chatDraft: '',
  campaignSide: 'neutral',

  readingEntry: '',
  talkTargetId: '',
  talkDraft: '',
  npcActionView: null,
  npcActionSubTab: '',
  routeDraft: [],
  routeDirty: false,
  leftDetailsOpen: false,
  leftFateOpen: loadBoolPref('xiuxian_left_fate_fold', false),
  rightFolds: {},
  bagSel: '',
  bagFilter: 'all',
  bagDropConfirm: '',

  busy: false,
  busyText: '处理中…',
  consecutiveNetErrors: 0,

  toastMsg: '',
  toastBad: false
};

export function resetLogs(): void {
  state.logs = [];
  state.seenLogKeys.clear();
  state.renderedLogKeys.clear();
  state.hasUnreadLogs = false;
  state.historyHydratedFor = '';
  state.lastEventId = 0;
}

function normLogText(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

export function pushLog(entry: Omit<LogEntry, 'time'> & { time?: string }): boolean {
  const key = entry.key || `${entry.kind}:${state.logs.length}:${entry.text.slice(0, 28)}`;
  if (state.seenLogKeys.has(key)) return false;

  // 实时日志 6 秒窗口去重：避免 /events 轮询（世事动静/行脚/奇遇记事）与动作直返（奇遇演绎/跨势力战役/行历）双写或截断合写
  const isHistorical = typeof entry.time === 'string' && (entry.time.startsWith('刻 ') || entry.time === '往日');
  const now = Date.now();
  const normText = normLogText(entry.text);
  const coreText = normText.replace(/(?:…|\.{3})$/, '').trim();
  if (!isHistorical && coreText.length > 0 && !entry.ruleFact && !(entry.badges && entry.badges.length)) {
    const recent = state.logs.slice(-10).filter(l => typeof l.ts === 'number' && (now - l.ts) <= 6000);
    for (const prev of recent) {
      const prevNorm = normLogText(prev.text);
      if (prevNorm === normText) {
        state.seenLogKeys.add(key);
        return false;
      }
      if (coreText.length >= 8 && (prevNorm.includes(coreText) || prevNorm.startsWith(coreText))) {
        state.seenLogKeys.add(key);
        return false;
      }
      // 奇遇融合卡已内置折叠 ruleFact 时，拦截 /events 紧随其后补推的同一段原始规则原文
      if (prev.ruleFact) {
        const factNorm = normLogText(prev.ruleFact);
        if (factNorm === normText || (coreText.length >= 12 && (factNorm.includes(coreText) || coreText.includes(factNorm)))) {
          state.seenLogKeys.add(key);
          return false;
        }
      }
      // 跨势力战役提交已有个人完整回执卡（含同袍策应），拦截 /events 紧随其后的同场全服广播复述
      if (prev.tag === '跨势力战役' && entry.tag === '世事动静') {
        const campTitleMatch = normText.match(/^【([^】]+)】/);
        if (campTitleMatch && prevNorm.includes(`「${campTitleMatch[1]}」`)) {
          state.seenLogKeys.add(key);
          return false;
        }
      }
    }
    // 若新条目是前多条实时短日志的拼接复述（即使末尾被“…”截断），抑制冗余合写
    if (recent.length >= 2 && coreText.length >= 14) {
      let matched = 0;
      let covered = 0;
      for (const prev of recent) {
        const p = normLogText(prev.text);
        if (p.length < 6) continue;
        if (coreText.includes(p)) {
          matched++;
          covered += p.length;
        } else if (p.length >= 12) {
          // 处理末尾截断片段（如“此地凶险……这里的东…”命中前一条的前缀）
          const prefix10 = p.slice(0, 12);
          const idx = coreText.indexOf(prefix10);
          if (idx >= 0) {
            const tailLen = coreText.length - idx;
            if (tailLen >= 10 && p.startsWith(coreText.slice(idx))) {
              matched++;
              covered += tailLen;
            }
          }
        }
      }
      if (matched >= 2 && covered >= coreText.length * 0.72) {
        state.seenLogKeys.add(key);
        return false;
      }
    }
  }

  state.seenLogKeys.add(key);
  state.logs.push({ ...entry, key, time: entry.time ?? nowTime(), ...(isHistorical ? {} : { ts: now }) });
  if (state.logs.length > 300) {
    const removed = state.logs.splice(0, state.logs.length - 300);
    for (const r of removed) state.renderedLogKeys.delete(r.key);
  }
  return true;
}

export function isAnyModalOpen(): boolean {
  return state.accountOpen || state.settingsOpen || state.bioOpen || state.summaryOpen || state.bondsOpen || state.mapOpen || state.hotkeysOpen || state.breakthroughOpen;
}

/** 当前是否存在必须优先处理的待决奇遇、固定奇遇或战斗卡片。 */
export function hasBlockingDecision(): boolean {
  const host = state.status;
  const snap = rec(host.snapshot);
  return Object.keys(rec(host.pendingFree)).length > 0
    || Object.keys(rec(snap.encounter)).length > 0
    || Object.keys(rec(snap.battle)).length > 0;
}
