/**
 * 简报 → 完整秘境定义（纯函数、确定性；不读世界、不掷随机）。
 *
 * 一份简报只需名字、层数、危险度、敌人名与打法、掉落物 —— 敌人数值交给 C2-25a 的 `generateEnemy`
 * 按同层玩家推，文案缺的类目用通用仙侠池补。调用方须先过 `validateRealmBrief`。
 */
import type { EnemyDef } from '../data/enemy-tiers.ts';
import type { MaterialUse } from '../data/ch2-materials.ts';
import type { ItemDef } from '../types.ts';
import { GENERIC_REALM_TEXT } from './text-library.ts';
import type { RealmBrief, RealmDef, RealmEnemyBrief, RealmTextPools, RiddleDef } from './types.ts';
import { GENERIC_RIDDLES, WUXING_RIDDLES, itemRiddles } from './riddles.ts';

/** ★ C2-88：缺省节点区间 4~6 → 6~8（硬上下限仍 4~8，见 validate.BRIEF_LIMITS） */
export const REALM_DEFAULTS = Object.freeze({ nodes: [6, 8] as [number, number], daily: 2 });

/**
 * ★ 秘境连战系数（候选；tools/realm-sim.mts 推演定稿）。
 *
 * C2-25a 的档位预算按「满血单挑一场」推：同层普通掉约一半血、精英五五开、首领四下打倒同层玩家。
 * 秘境是**气血逐场延续**的连战，原样搬进来同层玩家通关率为 0（推演实测）。这里只缩秘境敌人的气血 / 攻伐，
 * 野外同名档位不受影响。改它只需改这张表，再跑推演看通关率。
 */
export const REALM_GAUNTLET: Readonly<Record<'normal' | 'elite' | 'boss', { hp: number; atk: number }>> = Object.freeze({
  normal: { hp: 0.6, atk: 0.6 },
  elite: { hp: 0.6, atk: 0.6 },
  boss: { hp: 0.6, atk: 0.6 }
});

/** 把 generateEnemy 的结果按连战系数缩放（返回新对象，不改入参） */
export function applyGauntlet<T extends { beast: { hp: number; atk: number; tier: 'normal' | 'elite' | 'boss' } }>(g: T): T {
  const k = REALM_GAUNTLET[g.beast.tier];
  return { ...g, beast: { ...g.beast, hp: Math.max(1, Math.round(g.beast.hp * k.hp)), atk: Math.max(1, Math.round(g.beast.atk * k.atk)) } };
}

/** 秘境敌人的 key 规则（结构化判据用 key，不用显示名） */
export function realmEnemyKey(realm: string, tier: 'normal' | 'elite' | 'boss', i = 0): string {
  return 'sr_' + realm + '_' + (tier === 'normal' ? 'n' + i : tier);
}

function enemyDef(realm: string, b: RealmEnemyBrief, tier: 'normal' | 'elite' | 'boss', level: number, danger: number, i = 0): EnemyDef {
  return {
    key: realmEnemyKey(realm, tier, i), name: b.name, tier, level, danger,
    styles: b.styles, element: b.element, drop: b.drop ?? null,
    /* 秘境敌人不进野外狩猎池（首领本来也只许在秘境 / 封印，D-290） */
    locs: [],
    ...(b.grindMove ? { grindMove: b.grindMove } : {}),
    ...(b.defBonus !== undefined ? { defBonus: b.defBonus } : {}),
    ...(b.resBonus !== undefined ? { resBonus: b.resBonus } : {}),
    ...(b.fleeMalus !== undefined ? { fleeMalus: b.fleeMalus } : {})
  };
}

/**
 * 秘境敌人一律按危险度 1 生成：秘境的「凶险」已由层数区间 + 连战体现，危险度只管掉落多少与界面措辞。
 * （按区域危险度再乘一次，高危秘境首领对同层玩家通关率为 0 —— tools/realm-sim.mts 实测。）
 */
export const REALM_ENEMY_DANGER = 1;

/**
 * ★ C2-89：本秘境的题库 = 五行 + 通用常识 + 灵物辨识（用全部秘境的非线索材料出题）+ 简报自带。
 * `knownItems` 由调用方给（所有简报的材料汇总）；不给就只用本简报的材料。
 */
export function realmRiddles(b: RealmBrief, knownItems?: ReadonlyArray<{ name: string; desc: string }>): RiddleDef[] {
  const items = (knownItems ?? (b.materials ?? []).filter((m) => m.use !== 'clue').map((m) => ({ name: m.name, desc: m.desc })));
  return [...WUXING_RIDDLES, ...GENERIC_RIDDLES, ...itemRiddles(items), ...(b.riddles ?? [])].map((r) => ({ q: r.q, options: [...r.options], answer: r.answer }));
}

export function generateRealm(b: RealmBrief, knownItems?: ReadonlyArray<{ name: string; desc: string }>): RealmDef {
  const [lo, hi] = b.levels;
  const mid = Math.ceil((lo + hi) / 2);
  const n = b.enemies.normal.length;
  /* 普通敌人的等级在 [下限, 中位] 里均匀铺开；精英与首领取中位（档位本身已更强；层数上限的人可从容通关） */
  const normal = b.enemies.normal.map((e, i) =>
    enemyDef(b.key, e, 'normal', n === 1 ? lo : lo + Math.round(((mid - lo) * i) / (n - 1)), REALM_ENEMY_DANGER, i));
  const items: Record<string, ItemDef> = {};
  const materialUse: Record<string, MaterialUse> = {};
  for (const m of b.materials ?? []) {
    items[m.name] = { key: m.name, type: 'mat', price: m.price, desc: m.desc };
    materialUse[m.name] = m.use;
  }
  const text = Object.fromEntries(
    (Object.keys(GENERIC_REALM_TEXT) as (keyof RealmTextPools)[]).map((k) =>
      [k, [...(b.text?.[k]?.length ? b.text[k]! : GENERIC_REALM_TEXT[k])]])
  ) as unknown as RealmTextPools;
  return {
    key: b.key, name: b.name, ...(b.entryLoc ? { entryLoc: b.entryLoc } : {}), ...(b.entryDepartment ? { entryDepartment: b.entryDepartment } : {}),
    levels: [lo, hi], danger: b.danger, lore: b.lore,
    enemies: {
      normal,
      elite: enemyDef(b.key, b.enemies.elite, 'elite', mid, REALM_ENEMY_DANGER),
      boss: enemyDef(b.key, b.enemies.boss, 'boss', mid, REALM_ENEMY_DANGER)
    },
    items, materialUse,
    loot: { gather: [...b.loot.gather], chest: [...b.loot.chest], ...(b.loot.rare ? { rare: { ...b.loot.rare } } : {}) },
    nodes: b.nodes ? [b.nodes[0], b.nodes[1]] : [...REALM_DEFAULTS.nodes],
    daily: b.daily ?? REALM_DEFAULTS.daily,
    open: b.open ?? { kind: 'always' },
    text,
    ...(b.clue ? { clue: b.clue } : {}),
    riddles: realmRiddles(b, knownItems)
  };
}

/** 一处秘境的全部敌人（普通 + 精英 + 首领） */
export function realmEnemyDefs(def: RealmDef): EnemyDef[] {
  return [...def.enemies.normal, def.enemies.elite, def.enemies.boss];
}
