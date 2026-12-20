/**
 * ★ **T-235 / D-253：会话结束 → 摘要**（规则摘要每场必写 + tier2/3 的后台 AI 摘要）。
 *
 * ```
 * T-233 collectEndedSessions → runtime.flushEndedSessions → sink（本模块 createSessionSummarySink）
 *   turns = 0（只有按钮搭话）          → 不写
 *   每场（turns > 0）                  → ① 先写规则摘要（source=rule，同步，D-253 闸①）
 *   该 NPC 此刻 tier ≥ 2 且 runner 开着 → ② 派发 AI 摘要（不 await；同一对玩家×NPC 串行）
 *       AI 回来 → validateSummary（闸②：长度 / 实体白名单 / 禁止模式 / 剧透）
 *         过闸 → 把同一场那条 rule 原地换成 source=ai（闸③）    不过 → 保留 rule
 * ```
 *
 * 纪律（与 fortune-tale-runner / dialogue-runner 同一条模式）：
 *   · sink **同步返回**，永不 await；异常只记日志不外溢（写库失败不打断任何动作）；
 *   · 视图与实体表在**派发那一刻同步**构造（历史取快照），`await` 之后一个字节都不读世界；
 *   · `enabled` 在构造时落成 `stopped`；`stop()` 之后回来的结果丢弃（规则摘要照旧在）；
 *   · **名单内闲聊 NPC（tier0/1）永不进 runner**（AGENTS 铁律 8：闲聊链路不存 AI 文本）；
 *   · 同一对在飞 ⇒ 至多排队 1 场；再来的那场只留规则摘要（`droppedBusy`）。
 */
import type { Player, WorldState } from '../domain/types.ts';
import type { SessionEnded } from '../domain/social.ts';
import { ruleSummaryOf, PAIR_SUMMARY_LIMITS, type RuleSummary } from '../domain/pair-summary.ts';
import { CHAT_MEMO_PAST, CHAT_MEMO_TOPICS } from '../domain/data/chat-memo.ts';
import { NPCS, LOCATIONS, ITEMS, BEASTS } from '../domain/world-data.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { npcViewOf, playerViewOf, type MemorySummaryView } from '../domain/ai-view.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import { recentTurnsOf, dialogueHistoryKey, type DialogueTurn } from './dialogue-context.ts';
import { forbiddenPatternOf } from './dialogue-runner.ts';
import { chapterSpoiler, filterChapterContext, type ChapterPolicy } from './chapter-guard.ts';
import { domainLog } from './domain-log.ts';
import {
  appendPairMemory, replacePairMemory, type PairMemoryInput, type AppendResult, type PairMemorySource
} from '../db/repositories/pair-memory-repo.ts';

/** D-253：摘要 10 s、关思考、后台 */
export const SUMMARY_TIMEOUT_MS = 10000;
/** 本场历史快照最多几句（与对话历史桶同上界） */
export const SUMMARY_HISTORY_MAX = 12;
/** 至少几档 tier 才许 AI 摘要（tier2 重要 / tier3 核心因果） */
export const SUMMARY_AI_MIN_TIER = 2;

/** 拒收原因（闭集；status.rejected 按它计数） */
export const SUMMARY_REJECT_REASONS = [
  'ai_off', 'timeout', 'provider_failed', 'bad_json', 'empty', 'too_long', 'new_entity', 'forbidden', 'spoiler'
] as const;
export type SummaryRejectReason = (typeof SUMMARY_REJECT_REASONS)[number];

/* ============================================================================
 * 一、载荷（确定性装配）
 * ========================================================================== */

function topicPhraseOf(k: string): string | null {
  if (k === CHAT_MEMO_PAST) return '对方问起你从前';
  return CHAT_MEMO_TOPICS[k] ?? null;
}

export interface SummaryPayloadInput {
  npcName: string;
  locName: string;
  ended: Pick<SessionEnded, 'topics' | 'turns' | 'held'>;
  history: readonly DialogueTurn[];
  rule: RuleSummary;
}

/** 载荷（JSON 文本；键序固定 ⇒ 同输入逐字节相同）。不含玩家名、不含世界任何别的东西 */
export function renderSummaryPayload(i: SummaryPayloadInput): string {
  const topics: string[] = [];
  for (const k of i.ended.topics ?? []) {
    const ph = topicPhraseOf(k);
    if (ph && !topics.includes(ph)) topics.push(ph);
  }
  return JSON.stringify({
    you: i.npcName,
    place: i.locName,
    topics,
    turns: Math.max(0, Math.trunc(i.ended.turns)),
    held: i.ended.held === true,
    history: i.history.slice(-SUMMARY_HISTORY_MAX).map((t) => ({ who: t.role === 'npc' ? '你' : '对方', text: t.text })),
    fallback: { title: i.rule.title, content: i.rule.content },
    title_max: PAIR_SUMMARY_LIMITS.titleMax,
    content_max: PAIR_SUMMARY_LIMITS.contentMax
  });
}

/* ============================================================================
 * 二、闸②：实体白名单 + 禁止模式 + 剧透（纯函数）
 * ========================================================================== */

/** 静态实体词：卡司整名与 `·` 两段 / 地名 / 物品名 / 野兽名（≥2 字）。照 dialogue-context 的 ENTITY_GROUPS 写法 */
const STATIC_ENTITY_TERMS: readonly string[] = (() => {
  const out = new Set<string>();
  const add = (t: string): void => { if (typeof t === 'string' && Array.from(t).length >= 2) out.add(t); };
  for (const d of Object.values(NPCS)) { add(d.name); for (const seg of d.name.split('·')) add(seg); }
  for (const L of Object.values(LOCATIONS)) add(L.name);
  for (const k of Object.keys(ITEMS)) add(k);
  for (const b of BEASTS) add(b.name);
  return [...out];
})();

/** 本世界的实体词 = 静态表 ∪ 世界里的动态 NPC 名（派发时同步取） */
export function entityTermsOf(world: WorldState | null): string[] {
  const out = new Set<string>(STATIC_ENTITY_TERMS);
  if (world) {
    for (const id of Object.keys(world.npc ?? {})) {
      const name = npcDefOf(world, id)?.name;
      if (typeof name !== 'string') continue;
      for (const t of [name, ...name.split('·')]) if (Array.from(t).length >= 2) out.add(t);
    }
  }
  return [...out].sort();
}

export interface SummaryGateContext {
  npcId: string;
  /** 本场能作证的文本：对话历史快照 + 载荷（视图） */
  corpus: string;
  /** 已知实体词 */
  terms: readonly string[];
}

export type SummaryValidation =
  | { ok: true; title: string; content: string }
  | { ok: false; reason: SummaryRejectReason; detail?: string };

function stripFence(s: string): string {
  const m = s.trim().match(/^```[A-Za-z]*\s*\n?([\s\S]*?)\n?\s*```$/);
  return m ? m[1]!.trim() : s.trim();
}

/** 剧透口径：摘要不知道这名玩家的章节进度 ⇒ 用**最严**的那档（没报案、没深挖），宁可丢 AI 留规则 */
function strictPolicy(npcId: string): ChapterPolicy {
  return { npcId, reported: false, deep: false, plotQuestion: false };
}

/**
 * ★ 校验一条 `memory_summary` 原始输出（纯函数）。
 * 顺序：剥围栏 → JSON 对象且 title/content 都是串（bad_json）→ 空（empty）→ 超长（too_long，**不截断**）→
 * 新实体（new_entity）→ 给予禁止模式（forbidden，复用 T-232）→ 剧透（spoiler，复用 chapter-guard）。
 */
export function validateSummary(raw: unknown, ctx: SummaryGateContext): SummaryValidation {
  if (typeof raw !== 'string') return { ok: false, reason: 'bad_json' };
  const body = stripFence(raw);
  if (!body) return { ok: false, reason: 'empty' };
  let j: unknown;
  try { j = JSON.parse(body); } catch { return { ok: false, reason: 'bad_json' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, reason: 'bad_json' };
  const t = (j as Record<string, unknown>)['title'];
  const c = (j as Record<string, unknown>)['content'];
  if (typeof t !== 'string' || typeof c !== 'string') return { ok: false, reason: 'bad_json' };
  const title = t.replace(/\s+/g, ' ').trim();
  const content = c.replace(/\s+/g, ' ').trim();
  if (!title || !content) return { ok: false, reason: 'empty' };
  if (Array.from(title).length > PAIR_SUMMARY_LIMITS.titleMax || Array.from(content).length > PAIR_SUMMARY_LIMITS.contentMax) {
    return { ok: false, reason: 'too_long' };
  }
  const text = title + '\n' + content;
  for (const term of ctx.terms) {
    if (text.includes(term) && !ctx.corpus.includes(term)) return { ok: false, reason: 'new_entity', detail: term };
  }
  const fp = forbiddenPatternOf(title) ?? forbiddenPatternOf(content);
  if (fp) return { ok: false, reason: 'forbidden', detail: fp };
  const pol = strictPolicy(ctx.npcId);
  if (chapterSpoiler(pol, title) || chapterSpoiler(pol, content)) return { ok: false, reason: 'spoiler' };
  return { ok: true, title, content };
}

/* ============================================================================
 * 三、Runner（后台 AI 摘要；同一对串行）
 * ========================================================================== */

export interface SummaryRequest {
  ended: SessionEnded;
  npcName: string;
  /** 规则摘要那一行的 id（AI 过闸后原地替换它） */
  ruleId: number;
  rule: RuleSummary;
  /** 派发时取的本场对话快照（从旧到新） */
  history: readonly DialogueTurn[];
  /** 地点名（进载荷） */
  locName: string;
  /** 已知实体词（派发时取） */
  terms: readonly string[];
  /** 只供用量归因（可缺） */
  player?: Player | null;
  /** NPC 当前 tier（视图里带） */
  tier: number;
}

export interface SummaryRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  inFlight: number;
  /** 接下的 AI 摘要场次（含排队的） */
  dispatched: number;
  providerCalls: number;
  /** 过闸、已写成 source=ai 的场次 */
  ok: number;
  /** 按原因计的拒收（闭集 `SUMMARY_REJECT_REASONS`） */
  rejected: Record<SummaryRejectReason, number>;
  /** 最终保留规则摘要的场次（拒收 + 规则行已不在 + 停用后丢弃 + 排队被挤） */
  fallbackKept: number;
  /** 排进队列（同一对在飞时）的次数 */
  queued: number;
  /** 同一对在飞且已有一场排队 ⇒ 这场只留规则摘要 */
  droppedBusy: number;
  /** 过闸了但那行 rule 已不在（被淘汰）⇒ 不补写 */
  ruleGone: number;
  /** ★ 证据：任一时刻同一对在飞的最大数（必须 ≤1） */
  maxInFlightPerPair: number;
}

export type SummaryTransport = (req: AiRequest) => Promise<AiResult>;

export interface SummaryStore {
  replace(id: number, npcId: string, playerId: string, next: { title: string; content: string; source: PairMemorySource }): boolean;
}

export const REPO_SUMMARY_STORE: SummaryStore = { replace: replacePairMemory };

export interface SummaryRunnerOptions {
  enabled: boolean;
  reason?: string;
  transport?: SummaryTransport;
  store?: SummaryStore;
  timeoutMs?: number;
}

export interface SummaryRunner {
  /** 同步返回：1 = 接下（立刻发或排队）；0 = 没接（关着 / 忙到挤掉 / 无视图） */
  dispatch(req: SummaryRequest): number;
  status(): SummaryRunnerStatus;
  stop(): void;
}

interface Job {
  pairKey: string;
  req: SummaryRequest;
  view: MemorySummaryView;
  corpus: string;
}

function zeroRejected(): Record<SummaryRejectReason, number> {
  const r = {} as Record<SummaryRejectReason, number>;
  for (const k of SUMMARY_REJECT_REASONS) r[k] = 0;
  return r;
}

function transportReason(error: string | undefined): SummaryRejectReason {
  if (error === 'ai_disabled') return 'ai_off';
  if (error === 'timeout') return 'timeout';
  return 'provider_failed';
}

export function createSummaryRunner(opts: SummaryRunnerOptions): SummaryRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? ((req: AiRequest) => requestAi(req));
  const store = opts.store ?? REPO_SUMMARY_STORE;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? SUMMARY_TIMEOUT_MS));
  const stats: SummaryRunnerStatus = {
    enabled, reason, stopped: !enabled, inFlight: 0, dispatched: 0, providerCalls: 0, ok: 0,
    rejected: zeroRejected(), fallbackKept: 0, queued: 0, droppedBusy: 0, ruleGone: 0, maxInFlightPerPair: 0
  };
  const inFlightPairs = new Map<string, number>();
  const pending = new Map<string, Job>();

  function reject(job: Job, why: SummaryRejectReason, detail?: string): void {
    stats.rejected[why]++;
    stats.fallbackKept++;
    domainLog('SUMMARY_REJECT', { npc: job.req.ended.npcId, actor: job.req.ended.playerId, reason: why, ...(detail ? { detail } : {}) });
  }

  async function runOne(job: Job): Promise<void> {
    const { req } = job;
    let result: AiResult;
    try {
      result = await transport({ kind: 'memory_summary', view: job.view, budget: aiBudget('light', timeoutMs, 'off') });
    } catch (e) {
      if (!stats.stopped) reject(job, 'provider_failed', e instanceof Error ? e.message.slice(0, 60) : 'transport_threw');
      else stats.fallbackKept++;
      return;
    }
    /* 停用之后回来的结果丢弃（规则摘要照旧在） */
    if (stats.stopped) { stats.fallbackKept++; return; }
    if (!result.ok) { reject(job, transportReason(result.error)); return; }
    const v = validateSummary(result.text, { npcId: req.ended.npcId, corpus: job.corpus, terms: req.terms });
    if (!v.ok) { reject(job, v.reason, v.detail); return; }
    let replaced = false;
    try {
      replaced = store.replace(req.ruleId, req.ended.npcId, req.ended.playerId, { title: v.title, content: v.content, source: 'ai' });
    } catch (e) {
      domainLog('SUMMARY_WRITE_FAILED', { npc: req.ended.npcId, actor: req.ended.playerId, reason: e instanceof Error ? e.message.slice(0, 80) : 'store_threw' });
    }
    if (!replaced) {
      stats.ruleGone++;
      stats.fallbackKept++;
      domainLog('SUMMARY_RESULT', { npc: req.ended.npcId, actor: req.ended.playerId, ok: false, reason: 'rule_gone' });
      return;
    }
    stats.ok++;
    domainLog('SUMMARY_RESULT', {
      npc: req.ended.npcId, actor: req.ended.playerId, ok: true, id: req.ruleId, latencyMs: Math.round(result.latencyMs)
    });
  }

  function launch(job: Job): void {
    const n = (inFlightPairs.get(job.pairKey) ?? 0) + 1;
    inFlightPairs.set(job.pairKey, n);
    if (n > stats.maxInFlightPerPair) stats.maxInFlightPerPair = n;
    stats.inFlight++;
    stats.providerCalls++;
    domainLog('SUMMARY_DISPATCH', { npc: job.req.ended.npcId, actor: job.req.ended.playerId, id: job.req.ruleId });
    void runOne(job).catch(() => { /* runOne 自己兜住；这里只防万一 */ }).finally(() => {
      stats.inFlight--;
      const left = (inFlightPairs.get(job.pairKey) ?? 1) - 1;
      if (left <= 0) inFlightPairs.delete(job.pairKey); else inFlightPairs.set(job.pairKey, left);
      const next = pending.get(job.pairKey);
      if (next) {
        pending.delete(job.pairKey);
        if (stats.stopped) { stats.fallbackKept++; return; }
        launch(next);
      }
    });
  }

  return {
    dispatch(req: SummaryRequest): number {
      if (stats.stopped) return 0;
      const npcId = req.ended.npcId;
      const playerId = req.ended.playerId;
      const policy = strictPolicy(npcId);
      const history = req.history.filter(t => !chapterSpoiler(policy, t.text))
        .slice(-SUMMARY_HISTORY_MAX).map((t) => ({ role: t.role, text: t.text }));
      const ruleText = renderSummaryPayload(filterChapterContext({ npcName: req.npcName, locName: req.locName, ended: req.ended, history, rule: req.rule }, policy));
      const view: MemorySummaryView = Object.freeze({
        kind: 'memory_summary' as const,
        ruleText,
        npc: npcViewOf({ key: npcId, name: req.npcName, tier: req.tier }),
        ...(req.player ? { player: playerViewOf(req.player) } : {}),
        loc: req.ended.loc
      });
      /* 能作证的文本 = 本场对话快照 + 载荷本身（载荷里已有他的名字、地名、话题措辞） */
      const corpus = history.map((t) => t.text).join('\n') + '\n' + ruleText;
      const job: Job = { pairKey: dialogueHistoryKey(playerId, npcId), req, view, corpus };
      stats.dispatched++;
      if (inFlightPairs.has(job.pairKey)) {
        if (pending.has(job.pairKey)) {
          stats.dispatched--;
          stats.droppedBusy++;
          stats.fallbackKept++;
          domainLog('SUMMARY_BUSY', { npc: npcId, actor: playerId, id: req.ruleId });
          return 0;
        }
        pending.set(job.pairKey, job);
        stats.queued++;
        return 1;
      }
      launch(job);
      return 1;
    },
    status(): SummaryRunnerStatus {
      return { ...stats, rejected: { ...stats.rejected } };
    },
    stop(): void {
      stats.stopped = true;
      stats.fallbackKept += pending.size;
      pending.clear();
    }
  };
}

/* ============================================================================
 * 四、sink（接 T-233 的 setSessionEndSink；同步、不抛）
 * ========================================================================== */

export interface SessionSummarySinkDeps {
  world: () => WorldState;
  runner: () => SummaryRunner;
  /** 写一条摘要（缺省 = repo） */
  append?: (e: PairMemoryInput) => AppendResult | null;
  /** 本场对话快照来源（缺省 = 对话历史桶） */
  historyOf?: (playerId: string, npcId: string) => DialogueTurn[];
  /** 归因用（缺省不查） */
  playerOf?: (playerId: string) => Player | null;
}

/** sink 自己的计数（诊断 + 测试证据） */
export interface SessionSummarySinkStats {
  seen: number;
  skippedNoTurns: number;
  ruleWritten: number;
  ruleFailed: number;
  aiDispatched: number;
  /** tier < 2（含名单内闲聊 NPC）⇒ 只写规则摘要 */
  ruleOnlyLowTier: number;
}

export interface SessionSummarySink {
  (ended: readonly SessionEnded[]): void;
  stats(): SessionSummarySinkStats;
}

/**
 * ★ 生产 sink：对每个 ended（turns>0）先写规则摘要，tier≥2 再交给 runner。**同步返回、永不抛。**
 * 本场历史快照 = 对话历史桶里最近 min(turns×2, 12) 句（每次打字 = 对方一句 + 他一句）。
 */
export function createSessionSummarySink(deps: SessionSummarySinkDeps): SessionSummarySink {
  const append = deps.append ?? appendPairMemory;
  const historyOf = deps.historyOf ?? ((pid: string, nid: string) => recentTurnsOf(dialogueHistoryKey(pid, nid)));
  const st: SessionSummarySinkStats = { seen: 0, skippedNoTurns: 0, ruleWritten: 0, ruleFailed: 0, aiDispatched: 0, ruleOnlyLowTier: 0 };

  const sink = ((ended: readonly SessionEnded[]): void => {
    let world: WorldState | null = null;
    try { world = deps.world(); } catch { world = null; }
    let terms: string[] | null = null;
    for (const e of ended) {
      st.seen++;
      try {
        if (!e || !(e.turns > 0)) { st.skippedNoTurns++; continue; }
        const rule = ruleSummaryOf(e);
        let res: AppendResult | null = null;
        try {
          res = append({
            npcId: e.npcId, playerId: e.playerId, title: rule.title, content: rule.content,
            source: 'rule', createdTick: Math.max(0, Math.trunc(e.endedAt))
          });
        } catch (err) {
          domainLog('SUMMARY_RULE_WRITE_FAILED', { npc: e.npcId, actor: e.playerId, reason: err instanceof Error ? err.message.slice(0, 80) : 'append_threw' });
        }
        if (!res) { st.ruleFailed++; continue; }
        st.ruleWritten++;
        domainLog('SUMMARY_RULE', { npc: e.npcId, actor: e.playerId, id: res.id, turns: e.turns });
        if (!res.kept) continue;

        const def = world ? npcDefOf(world, e.npcId) : null;
        const tier = def ? Number(def.tier) : 0;
        if (!(tier >= SUMMARY_AI_MIN_TIER)) { st.ruleOnlyLowTier++; continue; }
        const runner = deps.runner();
        if (runner.status().stopped) continue;
        const take = Math.min(SUMMARY_HISTORY_MAX, Math.max(0, Math.trunc(e.turns)) * 2);
        const history = take > 0 ? historyOf(e.playerId, e.npcId).slice(-take) : [];
        if (terms === null) terms = entityTermsOf(world);
        let player: Player | null = null;
        try { player = deps.playerOf ? deps.playerOf(e.playerId) : null; } catch { player = null; }
        const n = runner.dispatch({
          ended: e, npcName: def!.name, ruleId: res.id, rule, history,
          locName: LOCATIONS[e.loc]?.name ?? e.loc, terms, player, tier
        });
        st.aiDispatched += n;
      } catch (err) {
        domainLog('SUMMARY_SINK_FAILED', { npc: e?.npcId, actor: e?.playerId, reason: err instanceof Error ? err.message.slice(0, 80) : 'threw' });
      }
    }
  }) as SessionSummarySink;
  sink.stats = () => ({ ...st });
  return sink;
}
