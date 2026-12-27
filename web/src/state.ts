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
export type AuctionSubTab = 'fixed' | 'bid' | 'fair';
export type LogFilter = 'all' | 'encounter' | 'dialogue' | 'combat';
export type ThemeMode = 'paper' | 'ink';
export type FontScale = 'sm' | 'md' | 'lg';
export type BondsFilter = 'all' | 'ally' | 'rival' | 'here';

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
  mapOpen: boolean;
  mapTagFilter: string;
  hotkeysOpen: boolean;
  breakthroughOpen: boolean;
  btBreakPill: string;
  btProtectPill: string;
  pauseBannerDismissed: boolean;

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
  auctionSubTab: AuctionSubTab;
  chatOpen: boolean;
  chatChannel: string;
  chatChannels: Rec[];
  chatMessages: Rec[];
  chatDraft: string;
  campaignSide: CampaignSide;

  /** 局部交互状态 */
  readingEntry: string;
  talkTargetId: string;
  talkDraft: string;
  npcActionView: Rec | null;
  npcActionSubTab: '' | 'gift' | 'shop';
  routeDraft: string[];
  routeDirty: boolean;
  leftDetailsOpen: boolean;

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
  mapOpen: false,
  mapTagFilter: 'all',
  hotkeysOpen: false,
  breakthroughOpen: false,
  btBreakPill: '',
  btProtectPill: '',
  pauseBannerDismissed: false,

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
  auctionSubTab: 'fixed',
  chatOpen: true,
  chatChannel: 'world',
  chatChannels: [{ id: 'world', kind: 'world', label: '全服传音' }],
  chatMessages: [],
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

  // 实时日志 3.5 秒窗口去重：避免 /events 轮询（世事动静）与动作直返（行历/游历）把同一句话双写两遍
  const isHistorical = typeof entry.time === 'string' && (entry.time.startsWith('刻 ') || entry.time === '往日');
  const now = Date.now();
  const normText = normLogText(entry.text);
  if (!isHistorical && normText.length > 0 && !entry.ruleFact && !(entry.badges && entry.badges.length)) {
    const recent = state.logs.slice(-6).filter(l => typeof l.ts === 'number' && (now - l.ts) <= 3500);
    for (const prev of recent) {
      const prevNorm = normLogText(prev.text);
      if (prevNorm === normText) {
        state.seenLogKeys.add(key);
        return false;
      }
      if (normText.length >= 8 && prevNorm.includes(normText)) {
        state.seenLogKeys.add(key);
        return false;
      }
    }
    // 若新条目恰好是前 2 条实时短日志的拼接复述（例如“四下打量 + 没有发现可带走的东西”），抑制冗余合写
    if (recent.length >= 2 && normText.length >= 14) {
      const matched = recent.filter(prev => {
        const p = normLogText(prev.text);
        return p.length >= 6 && normText.includes(p);
      });
      if (matched.length >= 2) {
        const covered = matched.reduce((acc, m) => acc + normLogText(m.text).length, 0);
        if (covered >= normText.length * 0.78) {
          state.seenLogKeys.add(key);
          return false;
        }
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
