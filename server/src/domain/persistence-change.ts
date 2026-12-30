/**
 * Persistence ChangeSet —— **「这一轮到底改了什么」**（PERF-P1）。
 *
 * 依据：用户 2026-09-22 的 PERF-P1 施工口径 §五 / §六 / §七 / §十九 · AGENTS.md 铁律 5。
 *
 * ============================================================================
 * 一、它要解决的那个瓶颈
 * ============================================================================
 *
 * 优化前，每一次写动作的落盘都是**全量**：
 *
 * ```
 * write action → synchronous saveWorld
 *              → serialize whole World
 *              → Object.keys(world.npc) 全枚举 + 全量 UPSERT（500 个）
 *              → Node 单线程请求排队
 * ```
 *
 * 于是持久化成本 ≈ `O(总 NPC 数)`，与"这次真的改了几个实体"无关 ——
 * 20 并发 × 500 NPC 时 p95 到秒级。本模块只回答一个问题：
 *
 * > **这一轮到底哪些东西真的改了？**
 *
 * 回答完，`world-repo.saveWorldDelta()` 就只写那些东西 ⇒ 成本回到
 * `O(changed entities + changed world records)`。
 *
 * ============================================================================
 * 二、三条不可让步的边界（用户 §五 / §六 明令）
 * ============================================================================
 *
 * 1. **不做通用 Event Sourcing / CQRS / ORM / 全局消息总线。**
 *    这里只有五个 `Set` 与一个 `boolean`，没有任何抽象层。
 * 2. **Dirty 由真实 mutation 点产生，绝不靠"保存时把新旧 World 全量 deep diff"。**
 *    后者 CPU 仍是 `O(总 world)`，只是把成本从 SQL 挪到 JS —— 那不算优化。
 *    所以标记点一律紧挨真正的写入语句（见 §四的清单）。
 * 3. **不落库、不进快照、不参与 parity / 业务判定。**
 *    落点是一张 `WeakMap<WorldState, PersistenceChangeSet>`：
 *    于是 `JSON.stringify(world)` / `structuredClone(world)` / `tools/parity-check.ts`
 *    的哈希**一个字节都不受影响**（与 `lod.SCHEDULES` 是同一条纪律）。
 *
 * ============================================================================
 * 三、生命周期（这一节写错了会丢存档，逐条都有定向测试）
 * ============================================================================
 *
 * ```
 *   mutation            → markXxx(world, …)      ← 累积，不去重也无所谓（Set 天然去重）
 *   …（同一轮里可发生很多次）
 *   saveWorldDelta(world)                        ← 消费整个集合，只写变了的
 *   transaction COMMIT 成功（由调用方确认）        → clearPersistenceTracking(world)  ← 清账
 * ```
 *
 * 铁律：**清账只能发生在 COMMIT 成功之后。**
 *
 * | 情形 | 处置 | 为什么 |
 * |---|---|---|
 * | flush 之前失败 | 不清账（异常向上抛，调用方的清账语句根本到不了） | 否则"库回滚了、账清了"⇒ 下一次只写增量 ⇒ **静默丢存档** |
 * | COMMIT 成功 | 清账 | 集合描述的每一个变化都已在库里 |
 * | 事务回滚、内存回滚 | 旧账随旧 world 对象一起作废（新对象没有记录） | 内存已回到"上一次成功的状态"，旧账描述的变化**已不存在** |
 *
 * ⚠️ **为什么不"把旧账原样恢复"**（看起来更"不丢证据"）：一条已回滚的
 * `removedNpcs` 若被恢复，下一次 flush 会把一个**活着的** NPC 从库里 DELETE 掉
 * ——"恢复证据"在这里会产生真实的破坏。所以回滚的口径是**作废**，不是**恢复**。
 * 有一条定向测试钉着它（tests/perf-persistence.test.ts 的 rollback 用例）。
 *
 * ⚠️ **为什么没有 `beginPersistenceTracking()`**：若每轮开工先清账，
 * 那么"某一轮标了脏但**没有落盘**"的那部分（真实存在：`markSeen` 在
 * `events.length === 0 && !saveAs` 时不写世界）会在下一轮开工时被静默抹掉。
 * 所以集合只被"成功落盘"清空，不被"新一轮开始"清空。
 *
 * ============================================================================
 * 四、谁标什么（**唯一清单**，穷举式核对过 `server/src` 的每一条写入语句）
 * ============================================================================
 *
 * | 真实 mutation | 标记 |
 * |---|---|
 * | `store.advanceTime`（hour/tick/day） | `markMetaChanged(tick/day/hour)` |
 * | `rumor.seedWorld` / `rumor.addRumors` | `markMetaChanged(seeded / rumors)` |
 * | `world-vars.tickWorldVars` | `markVarChanged(k)` |
 * | `world-evolution.ensureEvolutionState` / `tickWorldEvolution` | `markMetaChanged(evolutionState)` + `markVarChanged(k)` |
 * | `lod.advanceEvolution` | `markMetaChanged(simClock)` |
 * | `facts.setStoredFact` | `markFactChanged(id)` |
 * | `facts.learnKnowledge` | `markNpcChanged(npcId)` |
 * | `propagation.pruneExpiredKnowledgeInWorld` | `markNpcChanged(npcId)` |
 * | `npc-memory.recordMemory` | `markNpcChanged(npcId)` |
 * | `relations.deriveRelations`（写 relation 那一行） | `markNpcChanged(npcId)` |
 * | `npc-move.tickNpcMove` | `markNpcChanged(npcId)` |
 * | `world-tick.tickPatience` / `tickCausal` | `markNpcChanged('limubai')` |
 * | `actions/talk`（`st.last` / `st.mood`） | `markNpcChanged(npcId)` |
 * | `npc-identity.spawnTransient` | `markNpcChanged(id)` |
 * | `npc-lifecycle.tickLifecycle` | `markNpcRemoved(id, wasPersistent)` |
 * | `npc-promotion.promoteNpcPersistence` | `markNpcDefChanged(id)`（= npcdef + npc 两处） |
 *
 * ★ 这张表**必须与代码同步**。漏一行的症状是"某类变化永不落盘"，
 * 而那是最难查的一类坏法 —— 所以另有一条**差分测试**兜底：
 * `tests/perf-persistence.test.ts` 在一条重场景上把"增量落库"与"全量落库"
 * 写到两个独立库，逐表比对，**必须字节一致**。漏标 = 当场变红。
 */
import type { WorldState, WorldVarKey } from './types.ts';

/**
 * `world_meta` 里以**标量键**落盘的那几项（用户 §十七 点名的清单）。
 *
 * ⚠️ `var:` / `npcdef:` / `fact:` 三族**不在**这里 —— 它们是"按 id 精确写"的，
 * 各自有专门的集合（`vars` / `npcDefs` / `facts`），因为"哪个 id 变了"是精度的来源。
 */
export type WorldMetaPart =
  | 'seed'              /* 世界种子。只在造新世界时变 ⇒ 常态由全量 save 覆盖 */
  | 'day'
  | 'hour'
  | 'tick'
  | 'seeded'
  | 'rumors'
  | 'simClock'          /* `sim_clock` 键（rulesVersion + evolutionSeq） */
  | 'evolutionState'    /* `world_evolution` 键（周期游标 + 迟滞档位） */
  | 'scopedWorld'        /* C2-47a configured scope accounts and committed event cursors */
  | 'seal'               /* C2-62 `seal` 键：各宗封印压力 / 平息进度 / 每人出力 */
  | 'backgroundEvents'
  | 'sectRumors'
  | 'sectBulletins'      /* C2-46 `sect_bulletins` 键：各宗近况游标与最近几期 */
  | 'situation'          /* SITUATION-v2 `situation_v1` 键：势力关系与府衙告示账 */
  | 'chapter2Clock'     /* C2-07：独立日结算游标与阈值观察值 */
  | 'sectFacilities'
  | 'sectDeeds'         /* C2-48a: scope deed ledger and expired dedup tombstones */
  | 'storyCloseout'     /* C2-65b: committed sect closeout receipts */
  /* ★ T-188：`notices` 键（告示栏上当前的告示）。与 `socialScenes` 同一条：
     空 ⇒ 删键，所以"栏上最后一张过期了"本身就是一次必须落盘的变化。 */
  | 'notices'
  /* ★ T-058：`quest_opportunities` + `quest_opportunities_ledger` 两个键
     （机会队列与去重 / 冷却账本）。它们**成对写**：队列一空 ⇒ 账本也清空，
     两个键的到期口径是同一条（见 `domain/quest-opportunity.ts`）。 */
  | 'questOpportunities'
  /* ★ T-095：`incident:<kind>` 键（有唯一结局的世界事件记录；只写不删） */
  | 'incidents'
  /* ★ SOC / T-155：`social_scenes` 键（NPC 之间正在发生的社会场景；到期清理，空则删键） */
  | 'socialScenes'
  /* ★ T-181：`npc_life` 键（NPC 近况线：结算到哪个现实日 + 每人走到第几拍） */
  | 'npcLife'
  | 'npcSocialExchange'
  | 'npcDailyLife'
  | 'npcIntentQuota'
  /* ★ T-191：`fortune_tales` 键（机缘自述账：规则事实 + 谁听过；不含 AI 文本） */
  | 'fortuneTales'
  | 'npcRealmBaselines'
  | 'sectPeerGrowth'
  | 'livingNpcEntities'
  | 'livingNpcStage2'
  | 'livingNpcStage3';

/**
 * **一轮持久化要写哪些东西。**
 *
 * 五个 `Set` 的语义各自独立，`full` 是唯一的逃生门：
 * 拿不到可信脏集合时（例如调用方直接对一份没有跟踪记录的世界调 `saveWorldDelta`），
 * 就把 `full` 置真 ⇒ 走全量 —— **宁可慢，绝不少写**。
 */
export interface PersistenceChangeSet {
  /** 需要 UPSERT 的 NPC（`world_npcs`）。`Set` 天然去重 ⇒ 同一 NPC 多次 mutation 只写一次（用户 §十九） */
  npcs: Set<string>;
  /**
   * 需要 DELETE 行的 NPC。
   *
   * ★ 只装**有 DB 行**的那些档位（`persistent`）—— transient 本就不落库，
   * 给它做 DELETE 是"无意义 DB delete"（用户 §十六）。
   */
  removedNpcs: Set<string>;
  /** 需要写 `npcdef:<id>` 快照的 id */
  npcDefs: Set<string>;
  /** 需要写 `fact:<id>` 的 id */
  facts: Set<string>;
  /** 变了的 world 变量键 */
  vars: Set<WorldVarKey>;
  /** 变了的 `world_meta` 标量分区 */
  meta: Set<WorldMetaPart>;
  /** true = 只能走全量兜底（跟踪不可用 / 不可信） */
  full: boolean;
}

/**
 * 跟踪表。**按世界对象隔离**（`WeakMap`）—— 与世界一起被回收，
 * 多个测试世界互不污染，且**不进 `WorldState`**（parity / 快照字节零影响）。
 */
const TRACKERS = new WeakMap<WorldState, PersistenceChangeSet>();

function blank(): PersistenceChangeSet {
  return {
    npcs: new Set(),
    removedNpcs: new Set(),
    npcDefs: new Set(),
    facts: new Set(),
    vars: new Set(),
    meta: new Set(),
    full: false
  };
}

/** 取（必要时创建）某个世界的账本。**创建是惰性的**：只读的世界一句标记都不会产生 */
function ledger(world: WorldState): PersistenceChangeSet {
  let s = TRACKERS.get(world);
  if (!s) { s = blank(); TRACKERS.set(world, s); }
  return s;
}

/** 只读：这个世界的账本（没标过任何东西 ⇒ `undefined`） */
export function changeSetOf(world: WorldState): PersistenceChangeSet | undefined {
  return TRACKERS.get(world);
}

/** 这个世界有没有"待落盘"的变化（`full` 也算） */
export function hasPendingChanges(world: WorldState): boolean {
  const s = TRACKERS.get(world);
  return !!s && (s.full || s.npcs.size > 0 || s.removedNpcs.size > 0
    || s.npcDefs.size > 0 || s.facts.size > 0 || s.vars.size > 0 || s.meta.size > 0);
}

/** 一个 NPC 的运行时状态变过了（位置 / 心情 / 耐心 / 知识 / 记忆 / 关系 / 档位 …） */
export function markNpcChanged(world: WorldState, npcId: string): void {
  if (!npcId) return;
  const s = ledger(world);
  /* 之前标过"删除"的又活过来了（同一轮里先生成后回收这类次序）⇒ 删除标记要撤掉 */
  s.removedNpcs.delete(npcId);
  s.npcs.add(npcId);
}

/**
 * 一个 NPC 的运行时对象被移出了世界。
 *
 * @param wasPersistent 它**在被删之前**是不是 `persistent` 档。
 *   ★ 只有 `persistent` 在 `world_npcs` 里有行，才需要 DELETE；
 *   `transient` 本来就不落库 ⇒ **不做无意义 DB delete**（用户 §十六）。
 *   判据来自注册表（"当前档位只有一个真相"），调用方不得用 id 前缀猜。
 */
export function markNpcRemoved(world: WorldState, npcId: string, wasPersistent: boolean): void {
  if (!npcId) return;
  const s = ledger(world);
  s.npcs.delete(npcId);
  if (wasPersistent) s.removedNpcs.add(npcId);
}

/**
 * 一个持久 NPC 的**人物定义快照**变了（= 升格）。
 *
 * `<id>` 与 `npcdef:<id>` 必须**一起**写 —— 这正是 `promoteNpcPersistence`
 * "两步之间没有任何失败点"那条纪律在持久化层的延伸（用户 §十五：
 * 不能出现"npcDef 已有但 world_npcs 没有"或反过来）。
 */
export function markNpcDefChanged(world: WorldState, npcId: string): void {
  if (!npcId) return;
  const s = ledger(world);
  s.npcDefs.add(npcId);
  s.npcs.add(npcId);
}

/** 一条 `stored` 世界真值变过了（`fact:<id>`） */
export function markFactChanged(world: WorldState, factId: string): void {
  if (!factId) return;
  ledger(world).facts.add(factId);
}

/** 一个世界变量变过了（`var:<key>`） */
export function markVarChanged(world: WorldState, key: WorldVarKey): void {
  if (!key) return;
  ledger(world).vars.add(key);
}

/** 一个 `world_meta` 标量分区变过了 */
export function markMetaChanged(world: WorldState, part: WorldMetaPart): void {
  ledger(world).meta.add(part);
}

/**
 * **逃生门**：这一轮无法信任脏集合（跟踪记录已被清、或调用方走的是非常规路径）。
 *
 * 置真之后 `saveWorldDelta()` 会落到全量 `saveWorld()` —— 宁可慢，绝不少写。
 */
export function markFullPersistence(world: WorldState): void {
  ledger(world).full = true;
}

/**
 * 清账（**只能在 COMMIT 成功之后调用** —— 见文件头 §三）。
 *
 * ★ 语义是"**置空**"而不是"**删除**" —— 这两者的差别是正确性级别的：
 *
 * ```
 * 空账本   ⇒ "我知道它现在是干净的" ⇒ `saveWorldDelta` 走 skip（一次 SQL 都不发）
 * 没有账本 ⇒ "我不知道它改过什么"   ⇒ `saveWorldDelta` 落**全量**（宁可慢，绝不少写）
 * ```
 *
 * 若这里用 `delete`，那么 `saveWorld()`（全量）刚写完就会把账本删掉，
 * 下一次 `saveWorldDelta()` 就会因为"查不到账本"而**每轮全量** ——
 * 优化直接归零，而且症状是"看起来没坏"。
 */
export function clearPersistenceTracking(world: WorldState): void {
  TRACKERS.set(world, blank());
}

/**
 * 诊断用：把账本摘要成**可断言的数字**（测试与 benchmark 读它，不参与业务）。
 *
 * ⚠️ 它**不改世界**，也**不影响任何分支** —— 纯读。
 */
export interface ChangeSetSummary {
  npcs: number;
  removedNpcs: number;
  npcDefs: number;
  facts: number;
  vars: number;
  meta: number;
  full: boolean;
}

export function summarizeChangeSet(world: WorldState): ChangeSetSummary {
  const s = TRACKERS.get(world);
  return {
    npcs: s?.npcs.size ?? 0,
    removedNpcs: s?.removedNpcs.size ?? 0,
    npcDefs: s?.npcDefs.size ?? 0,
    facts: s?.facts.size ?? 0,
    vars: s?.vars.size ?? 0,
    meta: s?.meta.size ?? 0,
    full: s?.full ?? false
  };
}
