import { DEITY_ENEMY_RANKS } from './deity-region.ts';
import { NASCENT_ENEMY_RANKS } from './nascent-region.ts';
/**
 * 敌人**强度阶**（rank）登记 —— 动态生成委托 / 告示 / 奇遇时"按玩家境界挑怪"的唯一依据。
 *
 * rank 与玩家境界同一把尺（`cultivation/stage.rankOf`）：炼气 1~9 层 = 1~9，筑基 1~9 层 = 10~18，金丹 1~9 层 = 19~27 …
 * 敌人的 rank = "这种怪大致适合哪一阶的玩家来打"，**不是**数值本身（数值仍由各自的生成规则决定）。
 *
 * 来源（后续内容只需加一行，不用改任何生成规则）：
 *   · 第一章手写野物：下面的 LEGACY 表；
 *   · 第二章敌人：登记行的 `level`（炼气 1~9）；
 *   · 筑基档敌人：9 + `rankLayer ?? layer`（危险度 4/5 的精英 `layer` 是数值参照层、会比推荐层低，故另有 `rankLayer`）；
 *   · 将来的金丹 / 更高：新建敌人表时写 `rank`，并在这里并入。
 * 没登记 rank 的敌人**不会**被动态生成选中（保守：宁可不出，也不拿错阶的怪）。
 */
import { CH2_ENEMY_DEFS } from './ch2-enemies.ts';
import { CH3_FOUNDATION_ENEMY_DEFS, foundationRankOf } from './ch3-foundation-region.ts';
import { CH3_GOLDEN_ENEMY_RANKS } from './ch3-golden-region.ts';

const LEGACY_ENEMY_RANKS: Readonly<Record<string, number>> = {
  wild_dog: 1, wolf_eyed: 1, boar_spirit: 2, snake_stone: 2, hawk_cliff: 3, ape_guard: 4, mountain_imp: 4
};

const RANKS: Record<string, number> = {
  ...LEGACY_ENEMY_RANKS,
  ...Object.fromEntries(CH2_ENEMY_DEFS.map((d) => [d.key, d.level])),
  ...Object.fromEntries(CH3_FOUNDATION_ENEMY_DEFS.map((d) => [d.key, foundationRankOf(d)])),
  /* 金丹 k 层 = 27 + k（借雷坡的筑基档怪沿用筑基阶） */
  ...CH3_GOLDEN_ENEMY_RANKS,
  ...DEITY_ENEMY_RANKS,
  ...NASCENT_ENEMY_RANKS
};

export function enemyRankOf(key: string): number | undefined { return Object.hasOwn(RANKS, key) ? RANKS[key] : undefined; }
/** 登记一种敌人的强度阶（将来的金丹及更高敌人表在自己的模块里调用；测试也用它造假敌人） */
export function registerEnemyRank(key: string, rank: number): void {
  if (!Number.isInteger(rank) || rank < 1) throw new Error('invalid_enemy_rank:' + key);
  RANKS[key] = rank;
}
