/**
 * TEAM-ALL-REALM-01 initial rules (from tools/team-all-realm simulation, see docs/team-bond-01-20261030):
 *   · partyEnemyScale: the enemy of a dungeon is scaled by member count (2 = the authored baseline).
 *   · followStats: an NPC companion fights at least as strong as 0.8 × the weakest human's stage baseline ("follow the party").
 * Pure functions. Dungeon entry only; partyRosterUnits (shared with sect team trials) is untouched.
 */
import type { Unit } from '../battle/types.ts';
import { layerBaseline } from '../data/enemy-tiers.ts';
import { foundationBaseline } from '../data/ch3-foundation-region.ts';
import { goldenBaseline } from '../data/ch3-golden.ts';
import { expandedGrowthOf, expandedMagicBaseOf } from '../data/expanded-growth.ts';
import type { CultivationStage } from '../cultivation/stage.ts';

/** Enemy hp multiplier by roster size; attack follows √m. 2 members = 1 (the existing 1 human + 1 NPC baseline). */
export function partyEnemyScale(members: number): number {
  return members >= 4 ? 1.9 : members === 3 ? 1.4 : 1;
}
export function scaleDungeonEnemy(enemy: Unit, members: number): Unit {
  const m = partyEnemyScale(members);
  if (m === 1) return enemy;
  const hp = Math.round(enemy.hpMax * m);
  return { ...structuredClone(enemy), hp, hpMax: hp, atk: Math.max(1, Math.round(enemy.atk * Math.sqrt(m))) };
}

export const PARTY_NPC_FOLLOW_FACTOR = 0.8;
const RANK_BASE: Readonly<Record<string, number>> = { qi: 0, foundation: 9, golden: 27, nascent: 36, spirit: 45 };
export interface StageStats { rank: number; hp: number; atk: number; mp: number }
/** Baseline player at a cultivation stage (no gear). Same chains the region enemy generators and spar baselines use. */
export function stageStatsOf(stage: CultivationStage): StageStats | undefined {
  const id = stage.realmId, layer = Math.max(1, Math.min(9, Math.floor(stage.layer)));
  if (!Object.hasOwn(RANK_BASE, id)) return undefined;
  const rank = RANK_BASE[id]! + layer, mpFloor = 60 + 10 * rank;
  if (id === 'qi') { const b = layerBaseline(layer); return { rank, hp: b.hp, atk: b.atk, mp: mpFloor }; }
  if (id === 'foundation') { const b = foundationBaseline(layer); return { rank, hp: b.hp, atk: b.atk, mp: mpFloor }; }
  const g = goldenBaseline(id === 'golden' ? layer : 9, 'mid');
  if (id === 'golden') return { rank, hp: g.hp, atk: g.atk, mp: Math.max(g.mp, mpFloor) };
  let hp = g.hp, atk = g.atk;
  for (const realm of id === 'nascent' ? (['nascent'] as const) : (['nascent', 'spirit'] as const)) {
    const growth = expandedGrowthOf(realm);
    hp = Math.round(hp * growth.entryMul); atk += growth.entryAtk;
    const top = realm === id ? layer : 9;
    for (let n = 1; n < top; n++) { hp = Math.round(hp * growth.layerMul); atk += growth.layerAtk; }
  }
  return { rank, hp, atk, mp: Math.max(expandedMagicBaseOf(id as 'nascent' | 'spirit', layer, 'mid'), mpFloor) };
}
/** Raise an NPC companion unit to follow the party; never weakens it. Returns the same object when nothing changes. */
export function followNpcUnit(unit: Unit, weakestHuman: CultivationStage | undefined): Unit {
  const base = weakestHuman && stageStatsOf(weakestHuman);
  if (!base) return unit;
  const hp = Math.round(base.hp * PARTY_NPC_FOLLOW_FACTOR), atk = Math.round(base.atk * PARTY_NPC_FOLLOW_FACTOR);
  if (hp <= unit.hpMax && atk <= unit.atk) return unit;
  const hpMax = Math.max(unit.hpMax, hp), a = Math.max(unit.atk, atk), magic = Math.max(unit.magic, Math.round(a * 0.8)), mpMax = Math.max(unit.mpMax, base.mp);
  return { ...structuredClone(unit), hp: hpMax, hpMax, atk: a, magic, res: Math.max(unit.res, Math.floor(magic * 0.25)), mp: mpMax, mpMax };
}
