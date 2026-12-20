/**
 * NPC **记忆**（Memory）—— Episodic / Core 两层（M5-C / T-053）。
 *
 * 依据：架构 **§8**（Memory 四层 / 零迁移兼容 / 三条铁律）· §7.2（`core_memory` 是升格理由之一）·
 * D-035（T-028 的关系与记忆）· 用户 2026-09-21 的 T-053 施工口径（§一 ~ §二十四）。
 *
 * ============================================================================
 * 一、四层不合并（本文件只负责其中**同一列里的两层**）
 * ============================================================================
 *
 * ```
 * Short-term Conversation   最近 N 轮对话        —— chat_messages 那条通道，**不入 memory 列**
 * Episodic Memory           普通经历             —— world_npcs.memory（layer 缺省）
 * Core Memory               不该遗忘的经历        —— world_npcs.memory（layer:'core'，不参与 FIFO）
 * Knowledge                 他相信世界是什么样     —— facts.ts 的 NpcState.knowledge（T-050）
 * ```
 *
 * ★ 一句话记住本文件与 `facts.ts` 的分工：
 *
 * > **Memory = 我经历过什么。Knowledge = 我相信什么。**
 *
 * 传播过来的 rumor / heard 进 Knowledge，**不自动进 Memory**：
 * 「王掌柜告诉我黑风寨主死了」对听者是一条 **Knowledge**，不是「我亲历黑风寨主之死」
 * 这条 Memory —— 除非他本人真的参与了产生那条结构化事件的现场。
 * 这一条由 `references/NOT` 式判据保证：本文件**只吃**调用方（`relations.ts` 的
 * 结构化规则表）判定过的记忆项，自己**不认事件**、不看文案、不看 Knowledge。
 *
 * ============================================================================
 * 二、唯一写入口（用户 §九）
 * ============================================================================
 *
 * ```ts
 * recordMemory(world, npcId, { about?, what, tick, eventId, layer? }) → boolean
 * ```
 *
 * 全仓**只有这一处**允许改 `NpcState.memory`。业务代码不许再出现
 * `state.memory.push(...)` / `list.unshift(mem)` —— 分层、上界、去重、排序
 * 四件事全部在这里收口（否则它们迟早会在某一条分支上漂移）。
 *
 * ============================================================================
 * 三、四条硬规则（每条都有定向断言，且被变异探针钉着）
 * ============================================================================
 *
 * | # | 规则 | 为什么 |
 * |---|---|---|
 * | 1 | **没有真实 `eventId` ⇒ 不写长期记忆** | 记忆必须能指回 `world_events.id`（PRD §24 / 用户 §五）。**绝不编** `0` / `world.tick` / 临时序号 |
 * | 2 | **幂等**：同 `(about, eventId, what)` 或同 `(about, tick, what)` 不重复追加 | 一次 `persistBatch` 会产出多条同刻同义的 say/sys；重放 / retry 也不该无限追加（用户 §十） |
 * | 3 | **日配额 3**（同人同 NPC 近一个世界日） | T-028 的防刷口径，**一字未改**（TASKS 的 out_of_scope 明令不改） |
 * | 4 | **episodic 上界 12**，超限淘汰**最旧**（排序确定，不依赖插入顺序） | 沿用 T-028 的 `MAX_MEMORY` |
 * | 5 | **core 上界 4，不参与 FIFO** | 普通经历**不能**把核心记忆挤掉（架构 §8.1 / 用户 §七） |
 *
 * ### core 满员时怎么办（用户 §七 要求"明确且确定"）
 *
 * **不删已有的 core，也不丢这条经历**：把**新来的这条降级为 episodic** 记下来。
 * 于是「拒绝新的 core promotion」只体现在"它不受保护"，而世界没有静默失忆。
 * 载入时若遇到超限的 core（手改库 / 旧版本写坏），同一条规则的**收敛**做法是
 * 把**最旧的**溢出者降级为 episodic（同样不删除）。两条路径共用一句话：
 * **core 只会被降级，永远不会被静默删掉。**
 *
 * ============================================================================
 * 四、确定性（与数组插入顺序、遍历顺序、玩家是否在线全部无关）
 * ============================================================================
 *
 * **谁出局**由一个显式全序裁决，**不是**"数组最后一个"：
 *
 * ```
 * 最新在前：tick 降序 → eventId 降序 → (what, about) 升序
 * ⇒ 淘汰/降级取它的**反序**（最旧的先出局）
 * ```
 *
 * 于是"把同一个集合换个数组顺序喂进来 ⇒ 活下来的还是同一批"。
 *
 * ★ 但**既有项的相对顺序不重排**：`capMemories` 只裁决出局，不改写历史顺序；
 * 新项由 `recordMemory` 按上面那条全序**插入**（生产路径上刻数递增 ⇒ 新项在最前）。
 * 这样做的理由有两条：
 *   ① 既有存档/既有断言的顺序语义不被一次例行 save 悄悄改掉；
 *   ② 「最新在前」是**写入侧**的保证（`insertByRecency`），不需要每次读都重排一遍。
 *
 * ★ 本文件**不产出事件、不消耗随机数、不调 AI、不碰 relation / knowledge / 档位** ——
 * 记忆是记账，不是叙事事实。
 */
import type { MemoryLayer, NpcMemory, WorldState } from './types.ts';
/* ★ PERF-P1：`memory` 是 `world_npcs` 里的一个 JSON 列，与 knowledge / relation 同住一行。
   记忆是**长期**的（跨重启必须还在），所以这里写下的每一条都必须让那一行变脏。 */
import { markNpcChanged } from './persistence-change.ts';

/* ============================================================================
 * 一、上界（TASKS 的 out_of_scope 明令：既有的两个数**不许改**）
 * ========================================================================== */

/**
 * **episodic** 的上界（= T-028 的 `MAX_MEMORY`，一字未改）。
 *
 * 名字换成 `MAX_EPISODIC_MEMORY` 是因为 T-053 之后"记忆总量"不再是一个数
 * （12 episodic + 4 core = 最多 16 条）；`MAX_MEMORY` 作为**兼容名**继续导出，
 * 既有测试与 m4 长程验收读的就是它。
 */
export const MAX_EPISODIC_MEMORY = 12;

/** **core** 的上界（架构 §8.1「单列 4 条，不参与 FIFO 淘汰」） */
export const MAX_CORE_MEMORY = 4;

/** `MAX_EPISODIC_MEMORY` 的兼容名（T-028 起的对外名字，含义未变） */
export const MAX_MEMORY = MAX_EPISODIC_MEMORY;

/**
 * 同一个玩家在**同一个 NPC 眼里**、**近一个世界日内**最多留下几条记忆。
 *
 * 「近一个世界日」用刻数近似：`m.tick > w.tick - TICKS_PER_DAY`。
 * 刻意不在 `NpcMemory` 上加 `day` 字段 —— 那是 T-024 冻结的契约，
 * 而"近一个世界日"用刻数就够表达，加字段只会让存档里的每条记忆都多一个冗余数字。
 */
export const MAX_PER_PAIR_PER_DAY = 3;

/** 一个世界日的刻数（与 `npc-action.ts` 的世界日口径一致） */
export const TICKS_PER_DAY = 12;

/** `NpcMemory` 的键白名单（多带的字段会被丢掉，不许顺着库进世界） */
export const MEMORY_KEYS = ['layer', 'about', 'what', 'tick', 'eventId'] as const;

/* ============================================================================
 * 二、结构读 / 写（唯一口径）
 * ========================================================================== */

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

function isTick(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** 一条记忆**实际属于哪一层**（缺省即 episodic —— 架构 §8.2 的旧数据口径） */
export function layerOf(m: NpcMemory): MemoryLayer {
  return m.layer === 'core' ? 'core' : 'episodic';
}

/**
 * 结构化读一条记忆。**坏值一律 `null`**（不抛、不许静默改小成合法值）。
 *
 * 校验清单：
 *
 * | 判据 | 为什么 |
 * |---|---|
 * | `what` 非空串 | 记忆总得"记着点什么" |
 * | `tick` 非负整数（世界刻） | 排序与"近一个世界日"的配额都靠它 |
 * | `about` 缺省或非空串 | `''` 与"没有这个人"是两回事，写错的那个一律拒 |
 * | `eventId` 缺省或**正整数** | `0` / 负数 / 小数不可能是 `world_events.id`（自增主键从 1 起） |
 * | `layer` 缺省或闭集里的值 | 随手写个 `'Core'` 会让"它算不算核心"变成两个答案 |
 *
 * 返回值是**重建的新对象**（键序固定：`about? · what · tick · eventId? · layer?`）——
 * 于是"同一份记忆集合"永远序列化成同一串字节，且 **episodic（无 layer）的字节
 * 与 T-028 时代完全相同**。
 */
export function asMemory(v: unknown): NpcMemory | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;

  const what = o['what'];
  if (typeof what !== 'string' || what.trim() === '') return null;

  const tick = o['tick'];
  if (!isTick(tick)) return null;

  const rawAbout = o['about'];
  let about: string | undefined;
  if (rawAbout !== undefined && rawAbout !== null) {
    if (typeof rawAbout !== 'string' || rawAbout === '') return null;
    about = rawAbout;
  }

  const rawEvent = o['eventId'];
  let eventId: number | undefined;
  if (rawEvent !== undefined && rawEvent !== null) {
    if (!isPositiveInt(rawEvent)) return null;
    eventId = rawEvent;
  }

  const rawLayer = o['layer'];
  let layer: MemoryLayer | undefined;
  if (rawLayer !== undefined && rawLayer !== null) {
    if (rawLayer !== 'episodic' && rawLayer !== 'core') return null;
    /* 只在 `'core'` 时落键：`'episodic'` 是缺省语义，写下来只会让存档无谓变长 */
    if (rawLayer === 'core') layer = 'core';
  }

  return {
    ...(about !== undefined ? { about } : {}),
    what,
    tick,
    ...(eventId !== undefined ? { eventId } : {}),
    ...(layer !== undefined ? { layer } : {})
  };
}

/** 同一刻同一句话的**语义键**（去重与 tie-break 都用它，不用数组下标） */
function semKey(m: NpcMemory): string {
  return m.what + '\u0000' + (m.about ?? '');
}

/**
 * **最新在前**的全序（`capMemories` 的存储顺序）。
 *
 * 三条依次比较：`tick` 降序 → `eventId` 降序 → `(what, about)` 升序。
 * 最后一条纯属 tie-break（同刻同事件的重复项已被去重挡掉，这里只保证
 * "两个不同的记忆集合不会因为插入顺序不同而排出两种字节"）。
 */
function cmpRecency(a: NpcMemory, b: NpcMemory): number {
  return (b.tick - a.tick)
    || ((b.eventId ?? -1) - (a.eventId ?? -1))
    || (semKey(a) < semKey(b) ? -1 : semKey(a) > semKey(b) ? 1 : 0);
}

/**
 * 收敛一份记忆列表 —— **上界与降级的唯一实现**（纯函数：不改入参）。
 *
 * ```
 * ① 逐项校验（`asMemory`，坏项丢弃）
 * ② core 超限 ⇒ 把**最旧的**溢出者**降级**为 episodic（不删除）
 * ③ episodic 超限 ⇒ 淘汰最旧的
 * ④ 输出保持**输入里既有项的相对顺序**（只裁决出局，不重写历史顺序）
 * ```
 *
 * ⚠️ 第 ② 步是**收敛已存数据**用的（手改库 / 旧版本写坏）；
 * 「新来的一条 core 撞上满员」由 `recordMemory` 处理（规则见文件头 §三）。
 * 两条路径的裁决口径**完全一样**：按 `cmpRecency` 的反序取"最旧的那些"。
 */
export function capMemories(list: readonly NpcMemory[]): NpcMemory[] {
  const norm: NpcMemory[] = [];
  for (const raw of list) {
    const m = asMemory(raw);
    if (m) norm.push(m);
  }

  /* ② core 超限：按"最旧优先"挑出要**降级**的下标（不删除、不动已有的核心记忆） */
  const coreIdx: number[] = [];
  for (let i = 0; i < norm.length; i++) if (layerOf(norm[i]!) === 'core') coreIdx.push(i);
  const demoted = new Set<number>();
  if (coreIdx.length > MAX_CORE_MEMORY) {
    const oldestFirst = coreIdx.slice().sort((a, b) => -cmpRecency(norm[a]!, norm[b]!));
    for (const i of oldestFirst.slice(0, coreIdx.length - MAX_CORE_MEMORY)) demoted.add(i);
  }

  /* ③ episodic（含刚被降级的那几条）超限：按"最旧优先"挑出要**淘汰**的下标 */
  const epiIdx: number[] = [];
  for (let i = 0; i < norm.length; i++) {
    if (layerOf(norm[i]!) === 'episodic' || demoted.has(i)) epiIdx.push(i);
  }
  const dropped = new Set<number>();
  if (epiIdx.length > MAX_EPISODIC_MEMORY) {
    const oldestFirst = epiIdx.slice().sort((a, b) => -cmpRecency(norm[a]!, norm[b]!));
    for (const i of oldestFirst.slice(0, epiIdx.length - MAX_EPISODIC_MEMORY)) dropped.add(i);
  }

  /* ④ 按原顺序输出（跳过出局的；被降级的去掉 `layer`） */
  const out: NpcMemory[] = [];
  for (let i = 0; i < norm.length; i++) {
    if (dropped.has(i)) continue;
    if (demoted.has(i)) {
      const e = { ...norm[i]! };
      delete e.layer;
      out.push(e);
      continue;
    }
    out.push(norm[i]!);
  }
  return out;
}

/**
 * 把一条新记忆**按全序插进**列表（纯函数）。
 *
 * 「最新在前」这条存储顺序由**写入侧**保证，而不是每次读都重排：
 * 生产路径上世界刻递增 ⇒ 新项恒插在最前（与 T-028 的 `unshift` 行为一致），
 * 而既有项的相对顺序**永远不被重排**（手写数据 / 旧档的顺序语义不会被执行一次 save 改掉）。
 */
function insertByRecency(list: readonly NpcMemory[], m: NpcMemory): NpcMemory[] {
  const base: NpcMemory[] = [];
  for (const raw of list) {
    const x = asMemory(raw);
    if (x) base.push(x);
  }
  const out: NpcMemory[] = [];
  let placed = false;
  for (const x of base) {
    if (!placed && cmpRecency(m, x) < 0) { out.push(m); placed = true; }
    out.push(x);
  }
  if (!placed) out.push(m);
  return out;
}

/**
 * 文本 → 记忆列表。**两手口径，写死在这里**（与 `parseKnowledgeColumn` 同一条纪律）：
 *
 * | 情形 | 处置 |
 * |---|---|
 * | 空串 / NULL / 非数组 / JSON 解析失败 | **整列当成"没有任何记忆" ⇒ `[]`** |
 * | 数组里某一条不合契约 | **丢掉那一条，其余照收** |
 * | 条数超上界（手改库 / 旧版本写坏） | 当场按同一套规则收敛 |
 *
 * ★ 为什么不是"整列拒绝"也不是"抛异常"：记忆是**可再获得**的（他还会再遇见），
 * 而世界载不进来是不可恢复的 —— 坏数据在这里按"少给"处理（同 `world-repo` 的
 * `parseJson` / `parsePersistentDef`口径：**坏数据不能让世界载不进来**）。
 *
 * ★ 旧档（T-028 存的、没有 `layer` 的行）走这里就是 **episodic**，一行都不用改写。
 */
export function parseMemoryColumn(raw: unknown): NpcMemory[] {
  if (raw === null || raw === undefined) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return [];
    try { parsed = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(parsed)) return [];
  return capMemories(parsed as NpcMemory[]);
}

/**
 * 记忆列表 → 文本（`world_npcs.memory` 存的就是它）。
 *
 * 空列表 ⇒ **`null`**（写库时写 NULL）：`[]` 与"他还没记住任何人"在语义上是同一件事，
 * 而写成空数组会让"没记住"变成"记住了但为空"（与 relation / knowledge 的往返纪律同一条）。
 *
 * 写之前再走一遍 `asMemory` + `capMemories`（**最后一道闸**）：
 * 调用方算错了也不许把非法项 / 超限 / 顺序漂移的状态写进库。
 */
export function serializeMemory(list: readonly NpcMemory[]): string | null {
  const kept = capMemories(list);
  return kept.length ? JSON.stringify(kept) : null;
}

/* ============================================================================
 * 三、读（只读视图）
 * ========================================================================== */

/**
 * **读**一个 NPC 的记忆（只读、冻结、逐项校验后的拷贝）。
 *
 * 业务侧一律用它，不要直接摸 `st.memory` —— 直接摸会绕过"坏项丢弃"与"层缺省归一"，
 * 于是"这条算不算 core"就会在调用方各判一遍。
 */
export function memoryOf(world: WorldState, npcId: string): readonly NpcMemory[] {
  const list = world.npc[npcId]?.memory;
  if (!Array.isArray(list) || !list.length) return [];
  const out: NpcMemory[] = [];
  for (const raw of list) {
    const m = asMemory(raw);
    if (m) out.push(Object.freeze(m) as NpcMemory);
  }
  return Object.freeze(out);
}

/** 只取 **core** 那一层（诊断 / 展示 / T-074 的判据原料） */
export function coreMemoryOf(world: WorldState, npcId: string): readonly NpcMemory[] {
  return memoryOf(world, npcId).filter((m) => layerOf(m) === 'core');
}

/**
 * **这个 NPC 有没有「不该遗忘的经历」** —— T-074 的 `core_memory` 判据原料。
 *
 * 判据与 TASKS.yaml 的 T-074 原文逐字一致：`memory` 里存在 `layer:'core'` 的条目，
 * **且它有真实 `eventId` 可指回源头**。
 *
 * ⚠️ 本 TASK（T-053）**只提供判定**，**不接** `promoteNpcPersistence(..., 'core_memory')` ——
 * 接线归 T-074（用户 §十二 / §三十三）。
 */
export function hasCoreMemory(world: WorldState, npcId: string): boolean {
  return coreMemoryOf(world, npcId).some((m) => isPositiveInt(m.eventId));
}

/* ============================================================================
 * 四、唯一写入口
 * ========================================================================== */

/** 记一条记忆的输入。`eventId` 是**必填** —— 没有真实事件 id 就没有长期记忆（规则 1） */
export interface MemoryInput {
  about?: string;
  what: string;
  tick: number;
  /** 真实 `world_events.id`（自增主键，从 1 起）。**绝不许编** */
  eventId: number;
  /** 请求的层级；缺省 `episodic`。撞上 core 满员时会被降级（规则 4） */
  layer?: MemoryLayer;
}

/**
 * **记下一条长期记忆 —— 全仓唯一入口。**
 *
 * 判据顺序（**每一步失败都"什么都不改"**）：
 *
 * 1. `npcId` 认识 + 形状合法（`asMemory`）⇒ 否则 `false`；
 * 2. **必须是真实事件 id**（正整数）⇒ 否则 `false`（规则 1：指不回去就不记）；
 * 3. **幂等**：`(about, eventId, what)` 或 `(about, tick, what)` 已存在 ⇒ `false`（规则 2）；
 * 4. **日配额**：同一玩家在本 NPC 眼里近一个世界日已满 3 条 ⇒ `false`（规则 3，T-028 口径不变）；
 * 5. **core 满员** ⇒ 降级为 episodic 再记（规则 5，**不删已有 core、也不丢这条经历**）；
 * 6. 按全序插入 + 收敛（上界 / 降级）。
 *
 * ⚠️ 返回 `false` 时调用方**必须**把它当成"这条记忆没写下来"：
 * `relations.ts` 据此**不改关系分** —— 「分数只在写下记忆时变动」这条结构保证
 * （T-028）就是靠这个返回值维持的。
 */
export function recordMemory(
  world: WorldState,
  npcId: string,
  input: MemoryInput,
  maxPerPairPerDay: number = MAX_PER_PAIR_PER_DAY
): boolean {
  const st = world.npc[npcId];
  if (!st) return false;

  const m = asMemory(input);
  if (!m) return false;

  /* 规则 1：没有真实 persisted eventId ⇒ 不写长期记忆（禁止 eventId = 0 / world.tick / 临时序号） */
  if (!isPositiveInt(m.eventId)) return false;

  const list = st.memory ?? [];

  /* 规则 2：幂等 —— 同一真实事件 + 同一 NPC + 同一记忆语义，重复 persistBatch / retry 不追加 */
  if (list.some((x) => x.eventId === m.eventId && x.what === m.what && (x.about ?? '') === (m.about ?? ''))) {
    return false;
  }
  /* 规则 2′：同刻同一句话也不重复记（一次交谈会产出多条 say/sys 事件，同刻同义） */
  if (list.some((x) => x.tick === m.tick && x.what === m.what && (x.about ?? '') === (m.about ?? ''))) {
    return false;
  }

  /* 规则 3：**日配额**（防刷）。同一个玩家在同一个 NPC 眼里，近一个世界日最多留这么多条 */
  if (m.about !== undefined && Number.isFinite(maxPerPairPerDay) && maxPerPairPerDay > 0) {
    const now = typeof world.tick === 'number' && Number.isFinite(world.tick) ? world.tick : m.tick;
    const recent = list.filter(
      (x) => x.about === m.about && x.tick > now - TICKS_PER_DAY
    ).length;
    if (recent >= maxPerPairPerDay) return false;
  }

  /* 规则 5：**core 满员 ⇒ 这一条降级为 episodic**（拒绝的是"晋升"，不是这条经历本身） */
  const entry: NpcMemory = layerOf(m) === 'core' && coreCount(list) >= MAX_CORE_MEMORY
    ? (() => { const e = { ...m }; delete e.layer; return e; })()
    : m;

  st.memory = capMemories(insertByRecency(list, entry));
  /* ★ PERF-P1：唯一写入口 ⇒ 这一行覆盖了全部"他记住了一件事"的路径（关系分是它的下游） */
  markNpcChanged(world, npcId);
  return true;
}

/** 数一数当前**已定稿**的 core 有几条（走同一套归一与收敛，坏项不计） */
function coreCount(list: readonly NpcMemory[]): number {
  return capMemories(list).filter((m) => layerOf(m) === 'core').length;
}
