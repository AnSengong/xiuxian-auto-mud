/**
 * ★ C2-25d 后山禁地边缘：敌人表随封印档位切换（松动 / 加剧 / 危急 / 平息四档各一张）。
 *
 * 一档一份简报（data/seal.SEAL_PHASE_BRIEFS），数值交给 C2-25a `generateEnemy`：
 * 敌人等级 = 玩家等级夹在 [minRealm, 该档上限] 里 ⇒ 刚到四层的也能出力，九层的也不会碾压低档。
 * 预先按「档位 × 名目 × 等级」全部生成（确定性、启动即有），战斗打法表由 enemy-battle 并入同一份。
 * 不进 BEASTS / 野外狩猎池：只能经「压封印」这一个显式入口遇到。
 */
import { generateEnemy, type EnemyDef, type GeneratedEnemy } from '../data/enemy-tiers.ts';
import { SEAL_PHASE_BRIEFS, SEAL_RULES, type SealEnemyBrief, type SealFightPhase } from '../data/seal.ts';

export const SEAL_FIGHT_PHASES: readonly SealFightPhase[] = ['loosening', 'worsening', 'critical', 'resolved'];

export function sealEnemyKey(phase: SealFightPhase, slot: string, level: number): string {
  return `seal_${phase}_${slot}_${level}`;
}

function def(phase: SealFightPhase, b: SealEnemyBrief, tier: 'normal' | 'elite', slot: string, level: number): EnemyDef {
  return {
    key: sealEnemyKey(phase, slot, level), name: b.name, tier, level, danger: SEAL_RULES.danger[phase],
    styles: b.styles, element: b.element, drop: b.drop, locs: [],
    ...(b.grindMove ? { grindMove: b.grindMove } : {}),
    ...(b.defBonus !== undefined ? { defBonus: b.defBonus } : {}),
    ...(b.resBonus !== undefined ? { resBonus: b.resBonus } : {}),
    ...(b.fleeMalus !== undefined ? { fleeMalus: b.fleeMalus } : {})
  };
}

/** 全部封印敌人的定义（档位 × 名目 × 等级） */
export const SEAL_ENEMY_DEFS: readonly EnemyDef[] = SEAL_FIGHT_PHASES.flatMap((phase) => {
  const brief = SEAL_PHASE_BRIEFS[phase], out: EnemyDef[] = [];
  for (let level = SEAL_RULES.minRealm; level <= SEAL_RULES.levelCap[phase]; level++) {
    brief.normal.forEach((b, i) => out.push(def(phase, b, 'normal', 'n' + i, level)));
    out.push(def(phase, brief.elite, 'elite', 'e', level));
  }
  return out;
});

/** 生成结果（enemy-battle 并入打法表；本模块按 key 取参战数据） */
export const SEAL_ENEMIES: readonly GeneratedEnemy[] = SEAL_ENEMY_DEFS.map(generateEnemy);
const BY_KEY = new Map(SEAL_ENEMIES.map((g) => [g.beast.key, g]));

export function sealEnemy(key: string): GeneratedEnemy | undefined {
  return BY_KEY.get(key);
}

/** 这一档、这名玩家该遇上的对手（rand 由调用方注入：确定性种子） */
export function pickSealEnemy(phase: SealFightPhase, playerRealm: number, rand: () => number): GeneratedEnemy {
  const level = Math.max(SEAL_RULES.minRealm, Math.min(SEAL_RULES.levelCap[phase], Math.floor(playerRealm)));
  const brief = SEAL_PHASE_BRIEFS[phase];
  const slot = rand() < SEAL_RULES.eliteChance[phase] ? 'e' : 'n' + Math.min(brief.normal.length - 1, Math.floor(rand() * brief.normal.length));
  return BY_KEY.get(sealEnemyKey(phase, slot, level))!;
}
