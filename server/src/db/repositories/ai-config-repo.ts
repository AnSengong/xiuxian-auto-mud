/**
 * ★ **T-099：AI 配置的落库读写** —— `world_meta` 的 `ai:config` 键。
 *
 * ## 为什么是 KV 而不是一张新表
 *
 * `world_meta` 本来就是通用 KV（同 `seed` / `var:<key>` / `npcdef:<id>` / `fact:<id>` /
 * `sim_clock`），**加一个键 = 零 DDL、零迁移**。而这份配置是"一个进程一条"的量级，
 * 完全不值得一张表 —— 加表要走 D-012 的三阶段迁移，收益不抵成本（D-128 §3）。
 *
 * ## 三条纪律
 *
 * 1. **只读写这一个键**：本文件不碰 `world_meta` 的其他键，也不进 `saveWorld` 的账本 ——
 *    账本机制管的是**世界状态**，AI 配置是**运维配置**，两者混在一起会让"世界脏了"与
 *    "改了配置"变成同一件事（那会让增量落库的判据失去意义）。
 * 2. **读失败当成"没有覆盖"**：库还没建 / 表缺 / JSON 坏了 / 值是数组 —— 一律返回 `null`，
 *    由调用方回落到 env 默认。**绝不抛**（AI 配置不该让服务起不来，同 `asPersonality` 的口径）。
 * 3. **不记录、不返回明文以外的东西**：本层只搬 `unknown`，**不认识 key 的名字**
 *    （掩码与白名单在 `game/ai-settings.ts` 一个口子里判）。
 *
 * ⚠️ 一个**已核实的行为**（2026-09-26 订正）：**重置世界不会清掉这份覆盖**。
 *
 * 旧注释写的是"`clearWorld()` 会 `DELETE FROM world_meta` ⇒ 重置世界会把它一起清掉"——
 * 与代码不符：`world-repo.clearWorld()` 里确实有那条 `DELETE`，但
 * **`server/src` 里没有任何地方调 `clearWorld()`**（只有 `server/tests` 与 `tools/` 的
 * benchmark 用），而 `runtime.resetWorld()` 走的是 `saveWorld(WORLD)`（全是 upsert，
 * 且只 upsert `META_KEYS` 与 NPC 行）⇒ 这个键**原样留在库里**。
 *
 * 语义上也该如此：**世界重置 = 回世界默认；运维持配置不该被世界事件抹掉**。
 * 要回 env 默认只有两条路：页面上的「回退到 .env」或本文件的 `clearAiConfig()`。
 * 页面上的 `source` 字段永远告诉你这一项来自 `.env` 还是页面覆盖。
 */
import { getDb } from '../driver.ts';

/** `world_meta` 里这份配置的键名。**只有本文件知道它叫什么** */
export const AI_CONFIG_KEY = 'ai:config';

/** 读覆盖。没有 / 读不了 / 形状不对 ⇒ `null`（= 回落到 env 默认） */
export function readAiConfig(): Record<string, unknown> | null {
  try {
    const row = getDb()
      .prepare('SELECT value FROM world_meta WHERE key = ?')
      .get(AI_CONFIG_KEY) as { value?: unknown } | undefined;
    const raw = row ? row.value : undefined;
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    /* 库还没建 / 表缺 / JSON 坏 —— 都当"没有覆盖"，不让配置层把服务拖死 */
    return null;
  }
}

/** 覆盖写（存在即替换）。调用方负责把值收敛成白名单里的字符串 */
export function writeAiConfig(v: Record<string, unknown>): void {
  getDb()
    .prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(AI_CONFIG_KEY, JSON.stringify(v));
}

/** 清掉覆盖 ⇒ 回到 env 默认（页面上的「回退到 .env」按钮走它） */
export function clearAiConfig(): void {
  try {
    getDb().prepare('DELETE FROM world_meta WHERE key = ?').run(AI_CONFIG_KEY);
  } catch {
    /* 库都不在 ⇒ 本来就没有覆盖可清 */
  }
}
