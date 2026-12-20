/**
 * D-NPC-LIFE-AI-01（NPC-LIFE-AI-GEN-01 B1）：AI 生活段的存档结构、解析与读取适配。纯函数、零 IO。
 *
 * 存放位置：内嵌在 `w.npcLife.ai`（与作者生活账同一个 world_meta 键 `npcLife`，同一个脏分区），
 * 旧档没有这个字段 ⇒ 视为关闭；关掉总开关 ⇒ 读取面与没有这个功能时逐字节一致（没有任何 AI 段被读到）。
 *
 * 分工：
 *   · 这里：账的形状、严格解析、把已落账的 AI 段转成生活层认得的 `LifeContentArc`、待落账队列；
 *   · `npc-life-layer.ts`：把这些 AI 段并入现有读取面（人物卡/痕迹/聊天事实/你不在时），并按天推进；
 *   · `game/npc-life-ai-runner.ts`：每日挑人、带外请求、校验后投进待落账队列。
 * AI 段永远不碰数值、物品、关系、奖励、修为；校验器（npc-life-ai.ts）是唯一的内容闸门。
 */
import type { WorldState } from './types.ts';
import type { LifeContentArc } from './npc-life-schema.ts';
import { LIFE_AI_FORBIDDEN_TERMS } from './data/npc-life-ai-forbidden.ts';
import { lifeAiDraftInputFor, type LifeAiArcDraft, type LifeAiRejectReason } from './npc-life-ai.ts';

/** AI 段的段号从这里起，和作者段（1~3）永不相撞；`ref` 里也靠它识别「这是 AI 事实」。 */
export const LIFE_AI_ARC_BASE = 1000;
export const LIFE_AI_KEEP_PER_NPC = 3;
export const LIFE_AI_RETAIN_DAYS = 30;
export const LIFE_AI_LOG_MAX = 40;
export const LIFE_AI_DEFAULTS = Object.freeze({ dailyGenerate: 4, dailyBeats: 6, cooldownDays: 2 });
export const LIFE_AI_LIMITS_MAX = Object.freeze({ dailyGenerate: 30, dailyBeats: 19, cooldownDays: 30 });

export interface LifeAiSettings {
  enabled: boolean;
  /** 参与的 NPC（首批 19 人之内）；没列出的人完全不参与。 */
  npcs: Record<string, true>;
  dailyGenerate: number;
  dailyBeats: number;
  cooldownDays: number;
  /** true = 与作者内容并行：作者内容进行中也可续写，AI 拍与作者拍可同一天各一拍，作者节奏一天都不被拖；默认 false（作者优先、续写让路）。 */
  parallel: boolean;
}
export interface StoredAiBeat {
  rumor: string; line: string; place: string; scene: string;
  /** 同场的作者代号（不含本人）。 */
  participants: string[];
  /** `place·ai-npc｜scene｜出现 → 段末`（生活层的痕迹格式），空场景为 `—`。是否真的留痕由结算时 NPC 所在地决定。 */
  trace: string;
}
export interface StoredAiArc {
  id: string; arc: number; npcId: string; createdDay: number; createdAt: number;
  model: string; inputTokens: number | null; outputTokens: number | null;
  title: string; beats: StoredAiBeat[]; stage: string; end: string;
  status: 'active' | 'withdrawn';
}
export interface LifeAiLogRow {
  at: number; day: number; npcId: string; ok: boolean; reasons: LifeAiRejectReason[]; detail: string[];
  model: string; inputTokens: number | null; outputTokens: number | null; latencyMs: number;
  /** 拒收稿原文（只管理页看）；通过的稿子正文在 arcs 里，这里留空。 */
  raw: string | null;
}
export interface NpcLifeAiLedger {
  version: 1; seq: number; settings: LifeAiSettings;
  arcs: Record<string, StoredAiArc[]>;
  log: LifeAiLogRow[];
  /** 当天已发起的生成次数（同步段累计，防止重复挑人）。 */
  gen: { day: number; started: number; byNpc: Record<string, number> };
}

export function emptyLifeAiLedger(day: number): NpcLifeAiLedger {
  return { version: 1, seq: 0, settings: { enabled: false, npcs: {}, parallel: false, ...LIFE_AI_DEFAULTS }, arcs: {}, log: [], gen: { day, started: 0, byNpc: {} } };
}

const own = <T>(rec: Record<string, T>, k: string): T | undefined => Object.hasOwn(rec, k) ? rec[k] : undefined;
const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, min: number, max: number): v is number => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && Array.from(v).length <= max;

export function isLifeAiArcNo(arc: number): boolean { return Number.isSafeInteger(arc) && arc >= LIFE_AI_ARC_BASE; }
/** `npc_life:<npcId>:<arc>:<beat>` 里的段号是否属于 AI 段（本地固定向量候选必须排除它们）。 */
export function isLifeAiRef(ref: string): boolean {
  const m = /^npc_life:[^:]+:(\d+):\d+$/.exec(ref);
  return !!m && isLifeAiArcNo(Number(m[1]));
}

/** 读取面的总闸：总开关开，且这个人被点名参与；否则 AI 段当作不存在。 */
export function lifeAiActiveFor(w: WorldState, npcId: string): NpcLifeAiLedger | undefined {
  const ai = w.npcLife?.ai;
  return ai?.settings.enabled && own(ai.settings.npcs, npcId) ? ai : undefined;
}
const hidden = (a: StoredAiArc) => a.status !== 'active' || containsForbidden(a);
export function containsForbidden(a: StoredAiArc): boolean {
  const all = [a.title, a.stage, a.end, ...a.beats.flatMap(b => [b.rumor, b.line, b.scene])].join('\n');
  return LIFE_AI_FORBIDDEN_TERMS.some(t => all.includes(t));
}

export function lifeAiStoredToArc(a: StoredAiArc, actor: string, scope: 'town' | 'sect'): LifeContentArc {
  return {
    actor, arc: a.arc, title: a.title, scope, condition: '', stage: a.stage, end: a.end,
    beats: a.beats.map(b => ({ rumor: b.rumor, line: b.line, trace: b.trace, participants: [...b.participants] })),
  };
}
/** 已落账的 AI 段 → 生活层的 `LifeContentArc`（actor 用作者代号，宗门文本由生活层 rewrite 映射）。 */
export function lifeAiArcsFor(w: WorldState, npcId: string, actor: string, scope: 'town' | 'sect'): LifeContentArc[] {
  const ai = lifeAiActiveFor(w, npcId);
  if (!ai) return [];
  return (own(ai.arcs, npcId) ?? []).filter(a => !hidden(a)).map(a => lifeAiStoredToArc(a, actor, scope));
}
export function lifeAiStoredArc(w: WorldState, npcId: string, arcNo: number): StoredAiArc | undefined {
  return own(w.npcLife?.ai?.arcs ?? {}, npcId)?.find(a => a.arc === arcNo);
}

/* ================= 待落账队列（进程内，不持久化） ================= */

export interface LifeAiPendingDraft {
  kind: 'draft'; npcId: string; day: number; at: number; model: string;
  inputTokens: number | null; outputTokens: number | null; latencyMs: number; arc: LifeAiArcDraft;
}
export interface LifeAiPendingReject {
  kind: 'reject'; npcId: string; day: number; at: number; model: string;
  inputTokens: number | null; outputTokens: number | null; latencyMs: number;
  reasons: LifeAiRejectReason[]; detail: string[]; raw: string | null;
}
export type LifeAiPending = LifeAiPendingDraft | LifeAiPendingReject;
const queues = new WeakMap<WorldState, LifeAiPending[]>();
/** 异步段只许往队列里放结果；真正写账一律发生在下一次同步结算里。 */
export function enqueueLifeAi(w: WorldState, item: LifeAiPending): void {
  const q = queues.get(w) ?? []; q.push(item); queues.set(w, q.slice(-64));
}
export function takeLifeAiPending(w: WorldState): LifeAiPending[] {
  const q = queues.get(w) ?? []; queues.delete(w); return q;
}
export function pendingLifeAiCount(w: WorldState, npcId?: string): number {
  return (queues.get(w) ?? []).filter(x => !npcId || x.npcId === npcId).length;
}

/* ================= 严格解析 / 序列化 ================= */

export function parseLifeAiSettings(raw: unknown): LifeAiSettings {
  const out: LifeAiSettings = { enabled: false, npcs: {}, parallel: false, ...LIFE_AI_DEFAULTS };
  if (!rec(raw)) return out;
  out.enabled = raw.enabled === true;
  out.parallel = raw.parallel === true;
  if (rec(raw.npcs)) for (const [id, v] of Object.entries(raw.npcs)) if (v === true && lifeAiDraftInputFor(id, [])) out.npcs[id] = true;
  if (int(raw.dailyGenerate, 0, LIFE_AI_LIMITS_MAX.dailyGenerate)) out.dailyGenerate = raw.dailyGenerate;
  if (int(raw.dailyBeats, 0, LIFE_AI_LIMITS_MAX.dailyBeats)) out.dailyBeats = raw.dailyBeats;
  if (int(raw.cooldownDays, 0, LIFE_AI_LIMITS_MAX.cooldownDays)) out.cooldownDays = raw.cooldownDays;
  return out;
}

function parseArc(npcId: string, raw: unknown, day: number): StoredAiArc | undefined {
  const input = lifeAiDraftInputFor(npcId, []);
  if (!input || !rec(raw)) return;
  if (!text(raw.id, 40) || !int(raw.arc, LIFE_AI_ARC_BASE, LIFE_AI_ARC_BASE + 1_000_000) || !int(raw.createdDay, 0, day)
    || !int(raw.createdAt, 0, Number.MAX_SAFE_INTEGER) || !text(raw.model, 80)
    || !text(raw.title, 12) || !text(raw.stage, 120) || !text(raw.end, 120)
    || (raw.status !== 'active' && raw.status !== 'withdrawn') || !Array.isArray(raw.beats) || raw.beats.length !== 4) return;
  const tokens = (v: unknown) => v === null ? null : int(v, 0, 1_000_000) ? v : undefined;
  const inputTokens = tokens(raw.inputTokens), outputTokens = tokens(raw.outputTokens);
  if (inputTokens === undefined || outputTokens === undefined) return;
  const beats: StoredAiBeat[] = [];
  for (const b of raw.beats) {
    // Structure only. Content rules apply at admission and (forbidden terms) again at read time.
    if (!rec(b) || !text(b.rumor, 90) || !text(b.line, 80) || typeof b.scene !== 'string' || Array.from(b.scene).length > 60
      || !text(b.place, 20) || !input.places.includes(b.place) || !Array.isArray(b.participants) || b.participants.length > 6
      || b.participants.some(p => typeof p !== 'string' || !p || p === input.actor) || !text(b.trace, 140)) return;
    beats.push({ rumor: b.rumor, line: b.line, place: b.place, scene: b.scene, participants: [...b.participants as string[]], trace: b.trace });
  }
  return { id: raw.id, arc: raw.arc, npcId, createdDay: raw.createdDay, createdAt: raw.createdAt, model: raw.model,
    inputTokens, outputTokens, title: raw.title, beats, stage: raw.stage, end: raw.end, status: raw.status };
}
function parseLogRow(raw: unknown, day: number): LifeAiLogRow | undefined {
  if (!rec(raw) || !text(raw.npcId, 60) || !lifeAiDraftInputFor(raw.npcId, []) || !int(raw.at, 0, Number.MAX_SAFE_INTEGER)
    || !int(raw.day, 0, day) || typeof raw.ok !== 'boolean' || !Array.isArray(raw.reasons) || !Array.isArray(raw.detail)
    || !text(raw.model, 80) || !int(raw.latencyMs, 0, 3_600_000)) return;
  const tokens = (v: unknown) => v === null ? null : int(v, 0, 1_000_000) ? v : undefined;
  const inputTokens = tokens(raw.inputTokens), outputTokens = tokens(raw.outputTokens);
  if (inputTokens === undefined || outputTokens === undefined) return;
  const raws = raw.raw === null ? null : typeof raw.raw === 'string' ? raw.raw.slice(0, 6000) : undefined;
  if (raws === undefined) return;
  return { at: raw.at, day: raw.day, npcId: raw.npcId, ok: raw.ok, model: raw.model, latencyMs: raw.latencyMs, inputTokens, outputTokens,
    reasons: raw.reasons.filter((x): x is LifeAiRejectReason => typeof x === 'string').slice(0, 12),
    detail: raw.detail.filter((x): x is string => typeof x === 'string').map(x => x.slice(0, 160)).slice(0, 12), raw: raws };
}

/** 坏的段/行单独丢弃，不拖垮别的；整本账坏 ⇒ undefined（等同没有 AI 段）。 */
export function parseLifeAiLedger(raw: unknown, day: number): NpcLifeAiLedger | undefined {
  if (!rec(raw) || raw.version !== 1) return;
  const out = emptyLifeAiLedger(day);
  out.settings = parseLifeAiSettings(raw.settings);
  if (int(raw.seq, 0, 1_000_000_000)) out.seq = raw.seq;
  if (rec(raw.arcs)) for (const [npcId, list] of Object.entries(raw.arcs)) {
    if (!Array.isArray(list)) continue;
    const seen = new Set<number>();
    const arcs = list.slice(0, LIFE_AI_KEEP_PER_NPC).map(x => parseArc(npcId, x, day))
      .filter((a): a is StoredAiArc => !!a && !seen.has(a.arc) && !!seen.add(a.arc)).sort((a, b) => a.arc - b.arc);
    if (arcs.length) { out.arcs[npcId] = arcs; out.seq = Math.max(out.seq, ...arcs.map(a => a.arc - LIFE_AI_ARC_BASE + 1)); }
  }
  if (Array.isArray(raw.log)) out.log = raw.log.map(x => parseLogRow(x, day)).filter((x): x is LifeAiLogRow => !!x).slice(-LIFE_AI_LOG_MAX);
  if (rec(raw.gen) && int(raw.gen.day, 0, day) && int(raw.gen.started, 0, 10_000)) {
    const byNpc: Record<string, number> = {};
    if (rec(raw.gen.byNpc)) for (const [id, n] of Object.entries(raw.gen.byNpc)) if (lifeAiDraftInputFor(id, []) && int(n, 0, 100)) byNpc[id] = n;
    out.gen = { day: raw.gen.day, started: raw.gen.started, byNpc };
  }
  return out;
}
