/**
 * ★ **T-095：有唯一结局的世界事件 —— 规则**（内容数据在 `data/incidents.ts`）。
 *
 * 依据：`DECISIONS` **D-115 §4**（事件实体 / 唯一结局）· `TASKS.yaml` 的 T-095 / T-096。
 *
 * ============================================================================
 * 一、它是什么
 * ============================================================================
 *
 * 一件"世界里真的出了事、而且只会被了结一次"的处境。每个种类（`IncidentKind`）同一时刻
 * **最多一个进行中的实例**；记录落 `world_meta` 的 `incident:<kind>` 键（新键零迁移，
 * 与 `world_evolution` / `fact:<id>` 同一条"只写不删"纪律）。
 *
 * ```
 * 无记录 / 已了结且过了冷却  ──(变量越过阈值)──►  active（出事事件 + 野物池多一头异兽）
 * active                    ──(有人击败异兽)──►  resolved（T-096 的唯一了结点）
 * ```
 *
 * ============================================================================
 * 二、挂在哪儿、为什么（D-115 §四 的时序修订）
 * ============================================================================
 *
 * 挂在 `worldTick` 的**末尾**（NPC 移动之后，追加在所有既有步骤之后）：
 *   · 其后没有任何步骤会移动 NPC ⇒ "事件发生时谁在山林"与"感知时谁在山林"**天然一致**
 *     （挂 `tickClock` 会产生"事发当刻在场、落库时已走"的时序偏差）；
 *   · 判据是**条件**（变量 ≥ 阈值 且 无进行中实例 且 过了冷却），不是"世界日边界"，
 *     所以不存在被 `rest` 一次推进多刻而整步跳过的问题；
 *   · **零随机**：不掷骰、不碰 `Math.random`，不改变任何既有随机序列的消耗。
 *
 * ⚠️ 它**不看玩家**（D-033 决策二）：出不出事只由世界变量与记录决定。
 */
import type { GameEvent, IncidentKind, IncidentRecord, TickState, WorldState } from './types.ts';
import { INCIDENT_KINDS } from './types.ts';
import { INCIDENTS, INCIDENT_TRACE_TICKS } from './data/incidents.ts';
import { markMetaChanged } from './persistence-change.ts';

/* ============================================================================
 * 一、读
 * ========================================================================== */

/** 某种类的当前记录（没有 ⇒ `undefined`） */
export function incidentOf(world: WorldState, kind: IncidentKind): IncidentRecord | undefined {
  return world.incidents?.[kind];
}

/** 某种类**正在进行**的实例（没有 ⇒ `null`） */
export function activeIncident(world: WorldState, kind: IncidentKind): IncidentRecord | null {
  const rec = incidentOf(world, kind);
  return rec && rec.state === 'active' ? rec : null;
}

/** 一头因事件而出没的异兽（与 `fight.ts` 的 `Huntable` 同形，多带一个实例 id） */
export interface IncidentBeast {
  key: string;
  name: string;
  hp: number;
  atk: number;
  drop: string | null;
  cult: number;
  locs: string[];
  incidentId: string;
}

/**
 * 此地**因事件而出没**的异兽（按种类升序，确定性）。
 *
 * ★ 这就是"世界状态改变下一轮规则"的落点：事件进行中 ⇒ 野物池多一头；了结 ⇒ 立刻消失。
 */
export function incidentBeastsAt(world: WorldState, loc: string): IncidentBeast[] {
  const out: IncidentBeast[] = [];
  for (const kind of [...INCIDENT_KINDS].sort()) {
    const def = INCIDENTS[kind];
    if (def.loc !== loc) continue;
    const rec = activeIncident(world, kind);
    if (!rec) continue;
    out.push({ ...def.beast, locs: [loc], incidentId: rec.id });
  }
  return out;
}

/** ★ T-117：地点痕迹那一行的前缀 */
export const LOCATION_TRACE_PREFIX = '近来此处：';

/**
 * ★ **T-117：地点痕迹** —— 进入 / 查看某地时多出的那一行白描（没有 ⇒ `null`）。
 *
 * 只读事件记录（纯函数、零随机、不碰 IO）：
 *   · 事件**进行中** ⇒ `traces.active`；
 *   · **了结后 `INCIDENT_TRACE_TICKS` 刻内** ⇒ `traces.cleared`（不点名了结者，与了结事件、传闻同一条隐私边界）；
 *     看的人**正是了结者** ⇒ `traces.clearedByYou`（只写给他本人看：调用方以 `audience:'self'` 发出）。
 *
 * 于是 A 了结了事件，B 之后走进山林也看得见"这里出过事、已经有人了结"——后果留在地上，而不是只留在 A 的任务簿里。
 */
export function locationTraceOf(world: WorldState, loc: string, playerId: string): string | null {
  for (const kind of [...INCIDENT_KINDS].sort()) {
    const def = INCIDENTS[kind];
    if (def.loc !== loc) continue;
    const rec = incidentOf(world, kind);
    if (!rec) continue;
    if (rec.state === 'active') return LOCATION_TRACE_PREFIX + def.traces.active;
    const since = typeof rec.resolvedTick === 'number' ? world.tick - rec.resolvedTick : -1;
    if (since >= 0 && since < INCIDENT_TRACE_TICKS) {
      return LOCATION_TRACE_PREFIX + (rec.resolvedBy === playerId ? def.traces.clearedByYou : def.traces.cleared) + (rec.taskConsequenceTexts?.length ? '\n' + rec.taskConsequenceTexts.join('\n') : '');
    }
  }
  return null;
}

/* ============================================================================
 * 二、写：出事（唯一的开始点）
 * ========================================================================== */

/** 实例 id：种类 + 开始刻 —— 永不复用（同一刻同一种类不可能开始两次：开始前必须没有 active） */
export function incidentIdOf(kind: IncidentKind, tick: number): string {
  return kind + '#' + tick;
}

/**
 * ★ **出事判定**（`worldTick` 末尾调用；零随机、不看玩家）。
 *
 * 每个种类逐一判：已有进行中的实例 ⇒ 跳过；冷却未过 ⇒ 跳过；变量未到阈值 ⇒ 跳过；
 * 发现者已离场 ⇒ 跳过（没人把事带回来）。都通过 ⇒ 写一条新记录 + 产出一条出事事件。
 *
 * 出事事件的形状（D-115 §④ 定稿，逐项对照传闻规则 `isRumorWorthy` 可入传闻）：
 * `t:'epic'` · `audience:'scene'`（显式）· `loc` = 事件地点 · **不带 actor** ·
 * `npcId` = 发现者 · `knowledgeSource:'world_incident'` · `topic:'beast_threat'` · `incidentId`。
 *
 * @returns 本次新开始的实例 id（升序；通常 0 或 1 个）
 */
export function tickIncidents(state: TickState, events: GameEvent[]): string[] {
  const w = state.world;
  const started: string[] = [];
  for (const kind of [...INCIDENT_KINDS].sort()) {
    const def = INCIDENTS[kind];
    const prev = incidentOf(w, kind);
    if (prev?.state === 'active') continue;
    if (prev?.cooldownUntil !== undefined && w.tick < prev.cooldownUntil) continue;
    if ((w.vars?.qingyun_anomaly ?? 0) < def.anomalyThreshold) continue;
    const finder = w.npc[def.discoverer];
    if (!finder || finder.departed === true) continue;

    const seq = (prev?.seq ?? 0) + 1;
    const rec: IncidentRecord = {
      id: incidentIdOf(kind, w.tick), kind, state: 'active', seq, startTick: w.tick
    };
    if (!w.incidents) w.incidents = {};
    w.incidents[kind] = rec;
    markMetaChanged(w, 'incidents');           /* ★ PERF-P1：`incident:<kind>` 键脏了 */

    events.push({
      t: 'epic',
      text: def.startText(seq),
      loc: def.loc,
      audience: 'scene',
      npcId: def.discoverer,
      knowledgeSource: 'world_incident',
      topic: 'beast_threat',
      incidentId: rec.id
    });
    started.push(rec.id);
  }
  return started;
}

/* ============================================================================
 * 二之二、★ T-096：了结（**唯一的了结点**）与实例查询
 * ========================================================================== */

/** 从实例 id 取种类（`shanlin_beast#12` → `shanlin_beast`）；不认识 ⇒ `null` */
export function incidentKindOf(incidentId: string): IncidentKind | null {
  const kind = incidentId.split('#')[0] ?? '';
  return (INCIDENT_KINDS as readonly string[]).includes(kind) ? kind as IncidentKind : null;
}

/**
 * 这个实例**已经结束了吗**：当前记录已不是它（出了新的一次），或它已了结。
 *
 * ★ 这是多人结局的**唯一判据**（D-115 §4）：不需要保存解决历史 —— 解决者自己的委托在
 * 解决的那次动作里就已写入存档；其余人的委托只需问"这个实例还在不在进行"。
 */
export function incidentInstanceOver(world: WorldState, incidentId: string): boolean {
  const kind = incidentKindOf(incidentId);
  if (!kind) return true;                                   /* 认不出来的实例 ⇒ 当作已结束（不会卡住委托） */
  const rec = incidentOf(world, kind);
  return !rec || rec.id !== incidentId || rec.state === 'resolved';
}

/** 这个实例若**正是当前记录且已了结**，是谁了结的（否则 `undefined`） */
export function incidentResolvedBy(world: WorldState, incidentId: string): string | undefined {
  const kind = incidentKindOf(incidentId);
  if (!kind) return undefined;
  const rec = incidentOf(world, kind);
  return rec && rec.id === incidentId && rec.state === 'resolved' ? rec.resolvedBy : undefined;
}

/**
 * ★★ **了结一个事件实例** —— 全仓**唯一**会把 `active` 改成 `resolved` 的地方。
 *
 * 只由 `fight.ts` 的 `runEncounter` 胜利分支调用（hunt / fight / trial 共用那一处）。
 * 必须同时满足"记录里的 id 就是它"且"仍在进行"，否则什么都不做（返回 `false`）——
 * `runAction` 串行、战斗一键结算 ⇒ 同一实例只可能被了结一次。
 *
 * 做三件事（同一个事务里、同一批事件里）：
 *   ① 写记录：`resolved` + 了结者 + 了结刻 + 冷却；
 *   ② 追加"已了结"事件：`epic` · 显式 scene · 事发地 · **不带 actor**（不点名了结者）·
 *      出处 `world_incident` · 话题 `beast_threat_cleared` · `causeIndex` 指回击杀事件 ·
 *      `presentAtEmission` = 此刻在场的 NPC（本次移动之前；D-115 §四）；
 *   ③ 世界变量的回落交给 `world-vars` 的话题规则（它读本批事件，不在这里改数）。
 */
export function resolveIncident(
  world: WorldState,
  incidentId: string,
  playerId: string,
  events: GameEvent[],
  causeIndex: number
): boolean {
  const kind = incidentKindOf(incidentId);
  if (!kind) return false;
  const rec = activeIncident(world, kind);
  if (!rec || rec.id !== incidentId) return false;
  const def = INCIDENTS[kind];

  world.incidents![kind] = {
    ...rec,
    state: 'resolved',
    resolvedTick: world.tick,
    resolvedBy: playerId,
    cooldownUntil: world.tick + def.cooldownTicks
  };
  markMetaChanged(world, 'incidents');

  const present = Object.keys(world.npc)
    .filter((id) => world.npc[id]!.loc === def.loc)
    .sort();
  events.push({
    t: 'epic',
    text: def.clearedText(rec.seq),
    loc: def.loc,
    audience: 'scene',
    knowledgeSource: 'world_incident',
    topic: 'beast_threat_cleared',
    incidentId,
    ...(Number.isInteger(causeIndex) && causeIndex >= 0 ? { causeIndex } : {}),
    presentAtEmission: present
  });
  return true;
}

/**
 * ★ T-096：把本批**出事事件**的真实 id 回填进记录（`persistBatch` 在拿到 id 之后调用，同传闻 / 关系）。
 *
 * 委托机会只能指回真实事件（"指不回去就不发"）；事件进行期间的持续信号靠这个 id。
 */
export function noteIncidentEventIds(world: WorldState, events: readonly GameEvent[], ids: readonly number[]): void {
  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    const id = ids[i];
    if (e.topic !== 'beast_threat' || typeof e.incidentId !== 'string') continue;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    const kind = incidentKindOf(e.incidentId);
    if (!kind) continue;
    const rec = incidentOf(world, kind);
    if (!rec || rec.id !== e.incidentId || rec.startEventId !== undefined) continue;
    world.incidents![kind] = { ...rec, startEventId: id };
    markMetaChanged(world, 'incidents');
  }
}

/* ============================================================================
 * 三、序列化（`world_meta` 的 `incident:<kind>` 键；唯一口径）
 * ========================================================================== */

export const INCIDENT_META_PREFIX = 'incident:';

function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** 结构化读一条记录。坏值 ⇒ `null`（坏数据不能让世界载不进来，也不能伪造一个进行中的事件） */
export function parseIncident(raw: unknown): IncidentRecord | null {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const kind = o['kind'];
  if (typeof kind !== 'string' || !(INCIDENT_KINDS as readonly string[]).includes(kind)) return null;
  const id = o['id'];
  if (typeof id !== 'string' || !id.startsWith(kind + '#')) return null;
  const state = o['state'];
  if (state !== 'active' && state !== 'resolved') return null;
  const seq = o['seq'];
  if (!(typeof seq === 'number' && Number.isInteger(seq) && seq >= 1)) return null;
  if (!isTick(o['startTick'])) return null;
  const rec: IncidentRecord = { id, kind: kind as IncidentKind, state, seq, startTick: o['startTick'] };
  if (o['resolvedTick'] !== undefined) {
    if (!isTick(o['resolvedTick'])) return null;
    rec.resolvedTick = o['resolvedTick'];
  }
  if (o['resolvedBy'] !== undefined) {
    if (typeof o['resolvedBy'] !== 'string' || o['resolvedBy'] === '') return null;
    rec.resolvedBy = o['resolvedBy'];
  }
  if (o['cooldownUntil'] !== undefined) {
    if (!isTick(o['cooldownUntil'])) return null;
    rec.cooldownUntil = o['cooldownUntil'];
  }
  if (o['startEventId'] !== undefined) {
    const s = o['startEventId'];
    if (!(typeof s === 'number' && Number.isInteger(s) && s > 0)) return null;
    rec.startEventId = s;
  }
  if (o['taskConsequences'] !== undefined) {
    if (!Array.isArray(o['taskConsequences']) || o['taskConsequences'].length > 64 || !o['taskConsequences'].every(k => typeof k === 'string' && /^[a-z0-9_]+$/.test(k))) return null;
    rec.taskConsequences = [...new Set(o['taskConsequences'] as string[])];
  }
  if (state === 'resolved' && (rec.resolvedTick === undefined || rec.resolvedBy === undefined)) return null;
  if (o['taskConsequenceTexts'] !== undefined) {
    if (!Array.isArray(o['taskConsequenceTexts']) || o['taskConsequenceTexts'].length !== (rec.taskConsequences?.length ?? 0) || !o['taskConsequenceTexts'].every(x => typeof x === 'string' && x.length > 0 && x.length <= 1000)) return null;
    rec.taskConsequenceTexts = [...o['taskConsequenceTexts']] as string[];
  }
  return rec;
}

/** 记录 → 文本（键序固定 ⇒ 同一记录逐字节相同） */
export function serializeIncident(rec: IncidentRecord): string {
  return JSON.stringify({
    id: rec.id,
    kind: rec.kind,
    state: rec.state,
    seq: rec.seq,
    startTick: rec.startTick,
    ...(rec.resolvedTick !== undefined ? { resolvedTick: rec.resolvedTick } : {}),
    ...(rec.resolvedBy !== undefined ? { resolvedBy: rec.resolvedBy } : {}),
    ...(rec.taskConsequences ? { taskConsequences: [...rec.taskConsequences] } : {}),
    ...(rec.taskConsequenceTexts ? { taskConsequenceTexts: [...rec.taskConsequenceTexts] } : {}),
    ...(rec.cooldownUntil !== undefined ? { cooldownUntil: rec.cooldownUntil } : {}),
    ...(rec.startEventId !== undefined ? { startEventId: rec.startEventId } : {})
  });
}
