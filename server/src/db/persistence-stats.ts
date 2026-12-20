/**
 * PersistenceStats —— 持久化层的**最小诊断计数**（PERF-P1 / 用户 §二十四）。
 *
 * ============================================================================
 * 三条纪律（用户 §二十四 原文）
 * ============================================================================
 *
 * 1. **仅诊断**：它**不参与任何业务判断**，没有任何分支读它的值来决定"写不写 / 怎么写"。
 * 2. **不影响 Simulation Truth**：不掷随机数、不改世界、不进 `WorldState`、
 *    不进 parity 快照 —— 于是"开统计与不开统计跑出同一个世界"是**结构性**成立的。
 * 3. **默认关闭**：整数计数恒开（几个 `+=`，零可感开销）；
 *    **计时**只在 `PERSISTENCE_STATS=1`（或显式 `enablePersistenceStats()`）时采集 ——
 *    `performance.now()` 在 500 NPC 的热路径上不是免费的。
 *
 * ============================================================================
 * 分项口径
 * ============================================================================
 *
 * | 字段 | 含义 |
 * |---|---|
 * | `dirtyNpcCount` | 本轮账本里的脏 NPC 数（`changeSet.npcs.size`） |
 * | `upsertNpcCount` | 真正执行的 `world_npcs` UPSERT 条数 |
 * | `deletedNpcCount` | 真正执行的 `world_npcs` DELETE 条数 |
 * | `worldMetaWriteCount` | `world_meta` 的 UPSERT 次数（含 `var:` / `npcdef:` / `fact:` / `sim_clock`） |
 * | `npcDefWriteCount` | 其中 `npcdef:<id>` 的次数（从 `worldMetaWriteCount` 里单独拎出来） |
 * | `factWriteCount` | 其中 `fact:<id>` 的次数 |
 * | `serializeNpcMs` | 脏 NPC 的 JSON 序列化（relation / memory / knowledge）总耗时 |
 * | `sqliteWriteMs` | 上述所有语句 `run()` 的总耗时 |
 * | `totalPersistenceMs` | 一次 `saveWorld` / `saveWorldDelta` 的端到端耗时 |
 * | `fullSaveCount` | 全量路径被调用次数 |
 * | `incrementalSaveCount` | 增量路径被调用次数（**有活干**的那些） |
 * | `skippedSaveCount` | 增量路径被调用但**无变化**⇒ 一次 DB 调用都没做的次数 |
 */

export interface PersistenceStats {
  dirtyNpcCount: number;
  upsertNpcCount: number;
  deletedNpcCount: number;
  worldMetaWriteCount: number;
  npcDefWriteCount: number;
  factWriteCount: number;
  serializeNpcMs: number;
  sqliteWriteMs: number;
  totalPersistenceMs: number;
  fullSaveCount: number;
  incrementalSaveCount: number;
  skippedSaveCount: number;
}

/* ============================================================================
 * 台账（模块级单例）
 *
 * ⚠️ 刻意**不用可变共享对象暴露给调用方**去整体替换 —— 那会让"两个并发世界的计数
 * 互相污染"变成可能。这里只提供 `reset` 与若干 `+=` 入口，读侧拿的是**快照**。
 * ========================================================================== */

const live: PersistenceStats = {
  dirtyNpcCount: 0,
  upsertNpcCount: 0,
  deletedNpcCount: 0,
  worldMetaWriteCount: 0,
  npcDefWriteCount: 0,
  factWriteCount: 0,
  serializeNpcMs: 0,
  sqliteWriteMs: 0,
  totalPersistenceMs: 0,
  fullSaveCount: 0,
  incrementalSaveCount: 0,
  skippedSaveCount: 0
};

/**
 * 计时开关。缺省按 `PERSISTENCE_STATS === '1'` 决定（测试与普通运行都不开）。
 *
 * ⚠️ **整数计数与它无关** —— 那些恒开（`+=` 不可能"影响性能"到可观测的量级），
 * 这样"无 dirty NPC ⇒ 0 次 UPSERT"这类断言在任何配置下都能读。
 */
let timing = process.env['PERSISTENCE_STATS'] === '1';

export function persistenceStatsEnabled(): boolean {
  return timing;
}

/** 显式开关计时（benchmark / 诊断用）。`on` 缺省 = 打开 */
export function enablePersistenceStats(on = true): void {
  timing = on;
}

/** 当前台账的**快照**（调用方拿到的是拷贝，改不动内部） */
export function persistenceStats(): PersistenceStats {
  return { ...live };
}

export function resetPersistenceStats(): void {
  for (const k of Object.keys(live) as Array<keyof PersistenceStats>) live[k] = 0;
}

/** 按字段累加（世界仓库内部用）。计时字段由调用方自行判断 `persistenceStatsEnabled()` */
export function bump(key: keyof PersistenceStats, delta = 1): void {
  live[key] += delta;
}
