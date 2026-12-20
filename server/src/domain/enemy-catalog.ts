import { isDeityPlace, deityActivityRefusal } from './deity-access.ts';
import { isNascentPlace, nascentActivityRefusal } from './nascent-access.ts';
import { isPlaceKnown } from './map-cognition.ts';
/**
 * 动态敌人目录：按**玩家境界**与**怪物现有出没地**挑怪（委托告示 / 规则除害 / 动态奇遇共用）。
 *
 * 为什么不再写死名单：以前的"支线可用敌人"是 6 种炼气前期野物，玩家升到筑基、金丹后就没有怪可托、可打了。
 * 现在的口径：只看两件事 ——
 *   ① 怪的强度阶（`data/enemy-ranks`，与玩家同一把尺 `stage.rankOf`）落在 [玩家阶 − below, 玩家阶 + above]；
 *   ② 它至少有一处现有出没地（`BEASTS[].locs`），该处是野 / 山、且这名玩家**进得去**（`locationRefusal` 为空）。
 * 新增区域、新增怪（含将来的金丹及更高）只要登记了 rank 与出没地，就自动进入候选，不用改任何规则。
 * 不选：首领 / 守点精英（只放秘境与封印、固定战斗）、没登记 rank 的怪、没有出没地的怪。
 */
import { BEASTS, LOCATIONS } from './world-data.ts';
import { enemyRankOf } from './data/enemy-ranks.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { rankOf } from './cultivation/stage.ts';
import { locationRefusal } from './location-danger.ts';
import type { Player } from './types.ts';

export interface CatalogEnemy {
  key: string;
  name: string;
  tier: 'normal' | 'elite';
  /** 强度阶（与玩家同一把尺） */
  rank: number;
  /** 现有出没地（只含野 / 山） */
  locs: readonly string[];
  drop: string | null;
}

/**
 * NPC 修为档（`NPC_REALM_NAMES` 下标：0 凡人 · 1~9 炼气 · 10/11/12 筑基初/中/后 · 13/14/15 金丹初/中/后）折成与玩家 / 敌人同一把强度阶：
 * 炼气同值；筑基初 / 中 / 后取各占三层的中间层（11 / 14 / 17）；金丹初 / 中 / 后 = 29 / 32 / 36（后期取顶，
 * 宗主 = 全宗最高战力 36，F 设计稿 §0）；再往后每档 +3。
 * 用来判断"这个人配不配发这种活"：高阶怪的活只能由同阶或更高的人（或宗门）发。
 */
const NPC_GOLDEN_RANK: readonly number[] = [29, 32, 36];
export function npcRankOf(realm: number): number {
  if (!Number.isFinite(realm) || realm <= 0) return 0;
  const r = Math.floor(realm);
  if (r <= 9) return r;
  if (r <= 12) return 11 + (r - 10) * 3;
  if (r <= 15) return NPC_GOLDEN_RANK[r - 13]!;
  return 36 + (r - 15) * 3;
}

/** 玩家的强度阶（凡人 0）；境界记录无法识别 ⇒ -1（调用方会得到空候选，而不是错阶的怪） */
export function playerRankOf(p: Player): number {
  try { return rankOf(playerStage(p)); } catch { return -1; }
}

/** 全部可被动态选中的敌人（按 key 排序 ⇒ 确定性；不缓存：几十行遍历，换来"新登记的怪立刻可见"） */
export function enemyCatalog(): readonly CatalogEnemy[] {
  const out: CatalogEnemy[] = [];
  for (const b of BEASTS) {
    const rank = enemyRankOf(b.key);
    if (rank === undefined || !b.locs?.length) continue;
    const tier = b.tier ?? 'normal';
    if (tier !== 'normal' && tier !== 'elite') continue;   /* 首领不进野外动态池 */
    if (b.guard) continue;                                 /* 守点精英是固定战斗 */
    const locs = b.locs.filter((l) => { const t = LOCATIONS[l]?.tag; return t === '野' || t === '山'; });
    if (!locs.length) continue;
    out.push({ key: b.key, name: b.name, tier, rank, locs, drop: b.drop ?? null });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export interface EnemyBand { below?: number; above?: number; tier?: 'normal' | 'elite' }

/** 此刻这名玩家够得着的敌人（`locs` 已裁到玩家进得去的那几处；一处都进不去的怪不返回） */
export function enemiesForPlayer(p: Player, band: EnemyBand = {}): CatalogEnemy[] {
  const own = playerRankOf(p);
  if (own < 0) return [];
  const rank = Math.max(1, own);   /* 凡人按 1 阶找（第一章的狼、野犬那一档） */
  const lo = rank - (band.below ?? 3), hi = rank + (band.above ?? 1);
  const out: CatalogEnemy[] = [];
  for (const e of enemyCatalog()) {
    if (e.rank < lo || e.rank > hi || (band.tier && e.tier !== band.tier)) continue;
    const locs = e.locs.filter(l => locationRefusal(p, l) === '' && (!isDeityPlace(l) || (!deityActivityRefusal(p, l) && isPlaceKnown(p, l))) && (!isNascentPlace(l) || (!nascentActivityRefusal(p, l) && isPlaceKnown(p, l))));
    if (locs.length) out.push({ ...e, locs });
  }
  return out;
}
