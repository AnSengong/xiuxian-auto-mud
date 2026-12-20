/**
 * AI Usage Repository —— 铁律 7「所有 AI 调用必须记录 Usage」的落库端（RB-12）。
 *
 * 背景：`ai_usage` 表从 M0 就建好了却零引用，`ai.ts` 只在内存里记了几条。
 * 现在领域层通过 `setUsageSink()` 注入一个写库回调 ——
 * **domain 仍然不碰数据库**，落库是运行时装配的事。
 *
 * 真实远端调用为 source=remote；C2-05 预算拒绝另以 source=rule/provider=none/token=0 留下降级日志。
 * 规则文本是本地确定性代码，不是 AI 调用，把它记进成本台账只会污染数据。
 * 因此 AI 未启用时这张表就该是空的 —— 那是正确状态，不是"没实现"。
 *
 * ## M5-A / T-039：台账要能回答"走了哪个 Provider、花了多少"
 *
 * 六个**可空**列（D-046 决策六）：
 *   · `provider` / `model` —— 归因。External-only 阶段 provider 恒 'external'。
 *   · `queue_ms` —— **External-only 阶段恒 NULL**；字段先立着，未来的本地 Worker 才有排队概念。
 *   · `input_tokens` / `output_tokens` —— 拿不到就留 NULL（用户明确允许）。
 *   · `retry` —— 重试次数。
 *
 * ★ 写入失败的处理**不在这里**：调用方（`game/ai-gateway.ts`）已用 try/catch 包住 sink，
 *   记账抛异常只会丢一条账，绝不会让 AI 调用 / 玩家 Action 失败。
 */
import { getDb } from '../driver.ts';
/* ★ T-070：tier 的**查询侧**兜底（`world_npcs.tier` 为 NULL 时回落到出身初值）。
   只读静态数据表，与 `world-repo` 读 `NPCS` 是同一条既有的仓库 → 域数据依赖。 */
import { NPCS } from '../../domain/world-data.ts';

export interface AiUsageInput {
  kind: string;
  source: 'rule' | 'remote' | 'local';
  playerId?: string;
  npcId?: string;
  chars: number;
  ok: boolean;
  latencyMs?: number;
  note?: string;
  /* ---- T-039 新增：全部可空，拿不到就留空 ---- */
  provider?: string;
  model?: string;
  queueMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  retry?: number;
  rid?: string;
  traceId?: string;
  slot?: string;
  snapshotHash?: string;
  fallback?: boolean;
}

export function recordAiUsage(u: AiUsageInput): void {
  getDb().prepare(
    `INSERT INTO ai_usage
       (at, kind, source, player_id, npc_id, chars, ok, latency, note,
        provider, model, queue_ms, input_tokens, output_tokens, retry,
        rid, trace_id, slot, snapshot_hash, fallback)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    Date.now(), u.kind, u.source,
    u.playerId ?? null, u.npcId ?? null,
    u.chars, u.ok ? 1 : 0, u.latencyMs ?? 0, u.note ?? null,
    u.provider ?? null, u.model ?? null, u.queueMs ?? null,
    u.inputTokens ?? null, u.outputTokens ?? null, u.retry ?? null,
    u.rid ?? null, u.traceId ?? null, u.slot ?? null, u.snapshotHash ?? null, u.fallback ? 1 : 0
  );
}
/** Attach display-validation outcome to the existing Gateway call, without inventing another AI call. */
export function annotatePeerVoiceUsage(playerId:string,npcId:string,instanceId:string,eventId:number,reason:string):void {
  const db=getDb();
  const row=db.prepare(`SELECT id,note FROM ai_usage WHERE kind = 'sect_proactive_voice' AND player_id = ?
    AND npc_id = ? AND json_valid(note) AND json_extract(note,'$.instanceId') = ? ORDER BY id DESC LIMIT 1`)
    .get(playerId,npcId,instanceId) as {id:number;note:string}|undefined;
  if(!row)return;
  const note=JSON.stringify({...JSON.parse(row.note),displayReason:reason,eventId});
  db.prepare('UPDATE ai_usage SET note = ? WHERE id = ?').run(note,row.id);
}

/** 按用途汇总 —— 用于回答"哪种任务最花钱"（PRD §23 要的统计口径） */
export function usageSummary(): Array<{ kind: string; calls: number; chars: number; failed: number }> {
  const rows = getDb().prepare(
    `SELECT kind, COUNT(*) AS calls, SUM(chars) AS chars,
            SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed
       FROM ai_usage GROUP BY kind ORDER BY calls DESC`
  ).all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    kind: String(r['kind'] ?? ''),
    calls: Number(r['calls'] ?? 0),
    chars: Number(r['chars'] ?? 0),
    failed: Number(r['failed'] ?? 0)
  }));
}

/**
 * 按 Provider 汇总（T-039）—— 用于回答"External 与未来的 Local 各走了多少"。
 * `provider` 为空的旧行归到 `'(unknown)'`（不丢弃，避免台账悄悄少一块）。
 */
export function usageByProvider(): Array<{
  provider: string;
  calls: number;
  chars: number;
  failed: number;
  latencySum: number;
  inputTokens: number;
  outputTokens: number;
}> {
  const rows = getDb().prepare(
    `SELECT COALESCE(provider, '(unknown)') AS provider,
            COUNT(*) AS calls,
            SUM(chars) AS chars,
            SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed,
            COALESCE(SUM(latency), 0) AS latency_sum,
            COALESCE(SUM(input_tokens), 0) AS in_tok,
            COALESCE(SUM(output_tokens), 0) AS out_tok
       FROM ai_usage GROUP BY COALESCE(provider, '(unknown)') ORDER BY calls DESC`
  ).all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    provider: String(r['provider'] ?? '(unknown)'),
    calls: Number(r['calls'] ?? 0),
    chars: Number(r['chars'] ?? 0),
    failed: Number(r['failed'] ?? 0),
    latencySum: Number(r['latency_sum'] ?? 0),
    inputTokens: Number(r['in_tok'] ?? 0),
    outputTokens: Number(r['out_tok'] ?? 0)
  }));
}

export function aiUsageCount(): number {
  const row = getDb().prepare('SELECT COUNT(*) AS n FROM ai_usage').get() as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

export function clearAiUsage(): void {
  getDb().prepare('DELETE FROM ai_usage').run();
}

/* ============================================================================
 * ★ M5-G / T-070：AI 使用基线的**只读聚合**
 *
 * 目标只有一个：**把成本量出来**（先把成本量出来，再决定要不要管）。
 * 因此本段刻意**不新增表、不新增列、不新增服务**：
 *   · 数据源仍是 `ai_usage` 这一张台账（铁律 7 的唯一落点）；
 *   · 缺的东西（世界日 / tier / 成本 / prompt 字符数）**一律在查询侧推导**，
 *     推导不出来的就如实标 `unknown` / `null`，**绝不假装它是 0**。
 *
 * 三条口径（每一条都有 `tests/ai-stats.test.ts` 的定向断言）：
 *
 * | # | 口径 | 为什么 |
 * |---|---|---|
 * | 1 | **token 缺失 ⇒ 成本 `null`（不是 0）** | 把"不知道"记成 0 会**低估真实成本**，比没有统计更坏 |
 * | 2 | **`ok=0` 一律进统计** | 只统计成功的调用会算出一个偏低的使用量，而失败也要花钱与花时间 |
 * | 3 | **tier 由 `npc_id → world_npcs.tier` 查询侧关联**，关联不到 ⇒ `unknown` | T-070 明确不为此加列；历史/已消失的 NPC 的账**不丢弃** |
 * ========================================================================== */

/**
 * 单价：**每 100 万 token**。
 *
 * ⚠️ 本文件**不内置任何厂商价格**（D-083）：价格是会变的外部事实，
 * 写进代码的那一天就开始失真。价格一律由部署方经 `AI_PRICE_TABLE` 注入
 * （见 `shared/config.ts`），没注入 ⇒ 成本 `null`（= `cost_unknown`）。
 */
export interface AiPrice {
  inputPerM: number;
  outputPerM: number;
}

/** `model → 单价`。未知 model 一律算不出成本（不猜）。 */
export type AiPriceTable = Record<string, AiPrice>;

/** 只读查询条件。全部可选；`from`/`to` 是**闭区间**的毫秒时间戳。 */
export interface AiUsageFilter {
  playerId?: string;
  talkTurnId?: string;
  from?: number;
  to?: number;
  npcId?: string;
  provider?: string;
  model?: string;
  kind?: string;
}

/** 一组（或全部）Usage 的汇总。`failure` = `calls - success`（不是另一张表）。 */
export interface AiUsageTotals {
  calls: number;
  success: number;
  failure: number;
  chars: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** token 列缺失的调用数（这些行**没有**成本，见 `estimatedCost`） */
  unknownTokenCalls: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  /** 算得出成本的调用数 */
  costedCalls: number;
  /** 算不出成本的调用数（缺 token / 缺该 model 的定价） */
  uncostedCalls: number;
  /**
   * 估算成本 = Σ(input/1e6×inPrice + output/1e6×outPrice)，保留 6 位小数。
   * **只要有一行算不出来就是 `null`** —— 部分求和会低估真实成本，
   * 而"低估"正是本 TASK 最不该制造的东西。
   */
  estimatedCost: number | null;
}

export interface AiUsageGroup extends AiUsageTotals {
  /** 分组键（kind / npcId / `provider/model` / tier）。枚举里的 `'(none)'` 是"该维度没值" */
  key: string;
}

export interface AiUsageStats {
  /** 统计窗口（回显实际生效的 from/to）+ 命中的原始行数 */
  window: { from: number | null; to: number | null; rows: number };
  /** 回显实际生效的过滤器（`null` = 该维度没过滤） */
  filter: { npcId: string | null; provider: string | null; model: string | null; kind: string | null };
  overall: AiUsageTotals;
  byKind: AiUsageGroup[];
  byNpc: AiUsageGroup[];
  byModel: AiUsageGroup[];
  byTier: AiUsageGroup[];
  /** ★ 2026-10-07：按**北京时间自然日**（`YYYY-MM-DD`）分组，**日期升序**（时间线口径；见 `aiUsageStats`） */
  byDay: AiUsageGroup[];
}

/** 台账一行的**只读投影**（只取统计需要的列；绝不把 note / 文本带进来） */
interface UsageRow {
  source: string;
  playerId: string|null;
  /** 台账毫秒时间戳（`Date.now()`）—— 只给 `byDay` 分组用，不进任何对外字段 */
  at: number;
  kind: string;
  npcId: string | null;
  provider: string | null;
  model: string | null;
  ok: boolean;
  latency: number;
  chars: number;
  inputTokens: number | null;
  outputTokens: number | null;
  localFallback: boolean;
}

const NONE = '(none)';
const UNKNOWN = 'unknown';

/**
 * ★ 2026-10-07：`byDay` 的「天」口径 = **北京时间（固定 UTC+8）自然日**。
 *
 * 为什么不看服务器 TZ、也不用 SQLite 的 `date(...,'localtime')`：
 * 统计必须**跨部署可复现** —— 同一份库在 TZ=UTC 的机器上也要给出同一个 `YYYY-MM-DD`。
 * 口径与规则层 `npc-life.LIFE_DAY_OFFSET_MS`（"按北京时间零点换日"）**逐字一致**；
 * 这里不 import 域层模块（它的 import 链带副作用），只复制这一个常量的语义。
 */
const DAY_OFFSET_MS = 8 * 3600 * 1000;

/** 台账毫秒时间戳 ⇒ 北京时间的 `YYYY-MM-DD`（只做日期分区，不解释世界刻） */
function dayOf(atMs: number): string {
  return new Date(atMs + DAY_OFFSET_MS).toISOString().slice(0, 10);
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * 读过滤后的行。**条件与值分开放**（`?` 占位符）——
 * 绝不把查询参数拼进 SQL 字符串（AGENTS.md §七）。
 */
function loadRows(filter: AiUsageFilter): UsageRow[] {
  const conds: string[] = [];
  const params: Array<number | string> = [];
  if (filter.playerId !== undefined) { conds.push('player_id = ?'); params.push(filter.playerId); }
  if (filter.talkTurnId !== undefined) { conds.push("json_valid(note) AND json_extract(note,'$.talkTurnId') = ?"); params.push(filter.talkTurnId); }
  if (filter.from !== undefined) { conds.push('at >= ?'); params.push(filter.from); }
  if (filter.to !== undefined) { conds.push('at <= ?'); params.push(filter.to); }
  if (filter.npcId !== undefined) { conds.push('npc_id = ?'); params.push(filter.npcId); }
  if (filter.provider !== undefined) { conds.push('provider = ?'); params.push(filter.provider); }
  if (filter.model !== undefined) { conds.push('model = ?'); params.push(filter.model); }
  if (filter.kind !== undefined) { conds.push('kind = ?'); params.push(filter.kind); }

  const sql = 'SELECT at, kind, source, player_id, npc_id, provider, model, ok, latency, chars, input_tokens, output_tokens'
    + ' FROM ai_usage'
    + (conds.length ? ' WHERE ' + conds.join(' AND ') : '')
    /* 排序只为了**可复现**（同一份库两次查询逐字节相同），与判定无关 */
    + ' ORDER BY at ASC, id ASC';

  const raw = getDb().prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return raw.map((r) => ({
    at: Number(r['at'] ?? 0),
    source:String(r['source']??''),
    playerId: typeof r['player_id']==='string'?r['player_id']:null,
    kind: String(r['kind'] ?? ''),
    npcId: typeof r['npc_id'] === 'string' ? r['npc_id'] : null,
    provider: typeof r['provider'] === 'string' ? r['provider'] : null,
    model: typeof r['model'] === 'string' ? r['model'] : null,
    ok: Number(r['ok'] ?? 0) === 1,
    latency: Number(r['latency'] ?? 0),
    chars: Number(r['chars'] ?? 0),
    inputTokens: asNullableNumber(r['input_tokens']),
    outputTokens: asNullableNumber(r['output_tokens']),
    localFallback: r['source'] === 'rule' && r['provider'] === 'none'
      && r['input_tokens'] === 0 && r['output_tokens'] === 0
  }));
}

/**
 * 百分位（**nearest-rank**，纯函数、确定性）。
 *
 * 为什么不用 SQLite 的 percentile：`node:sqlite` 没有它，而为了三个数引入
 * 分析库 / 扩展是本 TASK 明令禁止的（§3）。数据量是"一个 Alpha 服的 AI 调用"，
 * 在 Node 侧排序取秩足够，且**同一份数据永远给出同一个数**。
 */
function percentile(sortedAsc: readonly number[], p: number): number {
  if (!sortedAsc.length) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil(p * sortedAsc.length) - 1));
  return sortedAsc[idx]!;
}

function round6(x: number): number {
  return Math.round(x * 1e6) / 1e6;
}

/** 单行成本。**任何一项缺失 ⇒ `null`**（不是 0） */
function costOfRow(row: UsageRow, prices: AiPriceTable): number | null {
  // A denied request demonstrably made no remote call: known zero, not an unpriced model.
  if (row.localFallback) return 0;
  if (row.inputTokens === null || row.outputTokens === null) return null;
  if (!row.model) return null;
  const p = prices[row.model];
  if (!p) return null;
  if (!Number.isFinite(p.inputPerM) || !Number.isFinite(p.outputPerM)) return null;
  return round6((row.inputTokens / 1e6) * p.inputPerM + (row.outputTokens / 1e6) * p.outputPerM);
}

function totalsOf(rows: readonly UsageRow[], prices: AiPriceTable): AiUsageTotals {
  let success = 0;
  let chars = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let unknownTokenCalls = 0;
  let latencySum = 0;
  let costedCalls = 0;
  let uncostedCalls = 0;
  let costSum = 0;
  const latencies: number[] = [];

  for (const r of rows) {
    if (r.ok) success++;
    chars += r.chars;
    latencySum += r.latency;
    latencies.push(r.latency);
    if (r.inputTokens === null || r.outputTokens === null) {
      unknownTokenCalls++;
    } else {
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
    }
    const c = costOfRow(r, prices);
    if (c === null) uncostedCalls++;
    else { costedCalls++; costSum += c; }
  }

  latencies.sort((a, b) => a - b);
  const calls = rows.length;
  return {
    calls,
    success,
    failure: calls - success,
    chars,
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    unknownTokenCalls,
    avgLatencyMs: calls ? Math.round(latencySum / calls) : 0,
    p50LatencyMs: percentile(latencies, 0.5),
    p95LatencyMs: percentile(latencies, 0.95),
    costedCalls,
    uncostedCalls,
    /* 有一行算不出来 ⇒ 整组 null（宁可说"不知道"，也不给一个偏低的数） */
    estimatedCost: calls === 0 ? 0 : (uncostedCalls > 0 ? null : round6(costSum))
  };
}

/** 分组：键顺序 = calls 降序 → 键名升序（确定性，与行序无关） */
function groupBy(
  rows: readonly UsageRow[],
  keyOf: (r: UsageRow) => string,
  prices: AiPriceTable
): AiUsageGroup[] {
  const buckets = new Map<string, UsageRow[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const list = buckets.get(k);
    if (list) list.push(r);
    else buckets.set(k, [r]);
  }
  return [...buckets.entries()]
    .map(([key, list]) => ({ key, ...totalsOf(list, prices) }))
    .sort((a, b) => (b.calls - a.calls) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * `npc_id → tier` 的**查询侧**推导（T-070 §11：不加列）。
 *
 * 取值链与 `npc-registry` 的缺省口径一致：
 *   ① `world_npcs.tier`（运行时覆盖，写过就用它）
 *   ② 静态卡司的 `NpcDef.tier`（出身初值 —— 库里 `tier` 为 NULL 就是它）
 *   ③ 都没有 ⇒ `unknown`（**不丢弃这些账**，只是归到一个诚实的桶里）
 */
function npcTierOf(npcId: string | null, staticTiers: Map<string, string>, dbTiers: Map<string, string>): string {
  if (!npcId) return NONE;
  return dbTiers.get(npcId) ?? staticTiers.get(npcId) ?? UNKNOWN;
}

function tierMaps(): { staticTiers: Map<string, string>; dbTiers: Map<string, string> } {
  const staticTiers = new Map<string, string>();
  for (const [id, def] of Object.entries(NPCS)) staticTiers.set(id, String(def.tier));
  const dbTiers = new Map<string, string>();
  const rows = getDb().prepare('SELECT id, tier FROM world_npcs WHERE tier IS NOT NULL')
    .all() as Array<Record<string, unknown>>;
  for (const r of rows) {
    const t = Number(r['tier']);
    if (Number.isFinite(t)) dbTiers.set(String(r['id'] ?? ''), String(Math.trunc(t)));
  }
  return { staticTiers, dbTiers };
}

/**
 * 唯一的聚合入口（T-070）。
 *
 * 纯读：**不写库、不触发 AI、不重置统计** —— 于是它可以被反复查询（`GET /admin/ai-stats`）。
 * 成本用**调用方注入的** `prices` 算（空表 ⇒ 成本一律 `null`）。
 */
export function aiUsageStats(filter: AiUsageFilter = {}, prices: AiPriceTable = {}): AiUsageStats {
  const rows = loadRows(filter);
  const { staticTiers, dbTiers } = tierMaps();

  return {
    window: {
      from: filter.from ?? null,
      to: filter.to ?? null,
      rows: rows.length
    },
    filter: {
      npcId: filter.npcId ?? null,
      provider: filter.provider ?? null,
      model: filter.model ?? null,
      kind: filter.kind ?? null
    },
    overall: totalsOf(rows, prices),
    byKind: groupBy(rows, (r) => r.kind || UNKNOWN, prices),
    byNpc: groupBy(rows, (r) => r.npcId ?? NONE, prices),
    byModel: groupBy(rows, (r) => (r.provider ?? UNKNOWN) + '/' + (r.model ?? UNKNOWN), prices),
    byTier: groupBy(rows, (r) => npcTierOf(r.npcId, staticTiers, dbTiers), prices),
    /* ★ byDay 与其它维度**刻意不同**：按日期**升序**读时间线，而不是 calls 降序读"谁最花钱"。
       两者都是确定性的（日期键唯一，不存在并列）。 */
    byDay: groupBy(rows, (r) => dayOf(r.at), prices)
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  };
}

/** C2-74: recorded Gateway outcomes, not AI-OFF attempts or downstream display-guard decisions. */
export function aiPlayerDayStats(filter:AiUsageFilter={},prices:AiPriceTable={}) {
  const rows=loadRows(filter),groups=new Map<string,UsageRow[]>();
  for(const row of rows) {
    const key=JSON.stringify([dayOf(row.at),row.playerId]);
    const bucket=groups.get(key)??[];bucket.push(row);groups.set(key,bucket);
  }
  const summarize=(list:UsageRow[])=>({ ...totalsOf(list,prices),
    gatewayDowngradeRate:list.length?list.filter(r=>!r.ok).length/list.length:null,
    localDenials:list.filter(r=>r.localFallback).length,
    remoteCalls:list.filter(r=>r.source==='remote').length });
  return {scope:'recorded_gateway_outcomes',denominator:'recorded Usage rows, including failed calls and local budget denials; excludes AI OFF and downstream display guards',
    overall:summarize(rows),byPlayerDay:[...groups.entries()].map(([key,list])=>{
      const [day,playerId]=JSON.parse(key) as [string,string|null];return {day,playerId,...summarize(list)};
    }),unattributedRows:rows.filter(r=>r.playerId===null).length};
}
