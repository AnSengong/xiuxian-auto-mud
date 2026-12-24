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
  ai: Rec;
  scarceItems: Rec[];
  summaryData: Rec;
  logs: LogEntry[];
  seenLogKeys: Set<string>;
  renderedLogKeys: Set<string>;
  hasUnreadLogs: boolean;
  historyHydratedFor: string;

  /** 弹窗状态 */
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

  /** 局部交互状态 */
  readingEntry: string;
  talkTargetId: string;
  talkDraft: string;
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
  ai: {},
  scarceItems: [],
  summaryData: {},
  logs: [],
  seenLogKeys: new Set(),
  renderedLogKeys: new Set(),
  hasUnreadLogs: false,
  historyHydratedFor: '',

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

  readingEntry: '',
  talkTargetId: '',
  talkDraft: '',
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
}

export function pushLog(entry: Omit<LogEntry, 'time'> & { time?: string }): boolean {
  const key = entry.key || `${entry.kind}:${state.logs.length}:${entry.text.slice(0, 28)}`;
  if (state.seenLogKeys.has(key)) return false;
  state.seenLogKeys.add(key);
  state.logs.push({ ...entry, key, time: entry.time ?? nowTime() });
  if (state.logs.length > 300) {
    const removed = state.logs.splice(0, state.logs.length - 300);
    for (const r of removed) state.renderedLogKeys.delete(r.key);
  }
  return true;
}

export function isAnyModalOpen(): boolean {
  return state.settingsOpen || state.bioOpen || state.summaryOpen || state.bondsOpen;
}
