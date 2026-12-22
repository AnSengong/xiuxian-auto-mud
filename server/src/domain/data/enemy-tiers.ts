/**
 * C2-25a 敌人模板（D-282 / D-290）—— 普通 / 精英 / 首领 × 等级 1~9 × 危险度 1~5，按**同层玩家**推数值。
 *
 * 一只敌人 = 档位 + 等级 + 危险度 + 打法（C2-94 闭集）+ 文案（名字 / 掉落 / 出没地点）。新敌人只加一行配置。
 * 第一章已有野物**不走这里**（沿用 world-data BEASTS 的手写数值与 enemy-battle 的打法）。
 *
 * 推数值（全为**候选**，C2-25e 用真实敌人推演定稿）：
 *   同层玩家（水金灵根 · 凡骨 · 一把常见兵器）：气血 = 入道 67 + 每层 12；攻伐 = 3 + 2×层 + 兵器 6；每回合期望伤害 = 攻伐 + 0.5
 *   敌人气血 = 玩家每回合伤害 × 档位「挨几下」× 危险度
 *   敌人攻伐 = 玩家气血 ÷ 档位「几下打倒人」× 危险度 + 1（抵掉野物浮动均值 −1）
 * 没有境界差倍率（D-290）：越级就是对上更高等级的数值。
 */
import type { Element } from '../battle/types.ts';
import type { EnemyStyle, EnemyTemplate } from './enemy-battle.ts';
import { BREAKTHROUGH } from './breakthrough.ts';

export type EnemyTier = 'normal' | 'elite' | 'boss';

/** 档位预算：rounds = 玩家要打几回合；killRounds = 它几下打倒不防御的玩家；cultMul = 修为奖励倍数 */
export const TIER_BUDGET: Readonly<Record<EnemyTier, { rounds: number; killRounds: number; cultMul: number; name: string }>> = {
  normal: { rounds: 4, killRounds: 8, cultMul: 1, name: '' },
  elite: { rounds: 6, killRounds: 6, cultMul: 3, name: '精英' },
  boss: { rounds: 10, killRounds: 4, cultMul: 6, name: '首领' }
};
/** ★ D-290：狩猎时撞见游荡精英的几率（候选） */
export const ELITE_SIGHT_CHANCE = 0.08;

/** 区域危险度 1~5 的系数（借 Daoyou 地图难度倍率；候选） */
export const DANGER_MUL: readonly number[] = [1, 0.8, 1.0, 1.15, 1.3, 1.5];
/** 基准玩家的兵器加成（候选：常见的优质铁剑） */
export const BASELINE_WEAPON_ATK = 6;
/** 入道时的基准气血（水金 · 凡骨：60 × 1.12 取整） */
export const BASELINE_HP_AT_ENTRY = Math.round(60 * 1.12);

export function layerBaseline(level: number): { hp: number; atk: number; dpr: number } {
  const L = Math.max(1, Math.min(9, Math.floor(level)));
  const hp = BASELINE_HP_AT_ENTRY + BREAKTHROUGH.hpGrowth * (L - 1);
  const atk = 3 + 2 * L + BASELINE_WEAPON_ATK;
  return { hp, atk, dpr: atk + 0.5 };
}

/** 一行敌人配置（C2-25c / 秘境 / 封印都写这个） */
export interface EnemyDef {
  key: string;
  name: string;
  tier: EnemyTier;
  level: number;
  /** 区域危险度 1~5（缺省 2 = ×1.0） */
  danger?: number;
  styles: readonly EnemyStyle[];
  element: Element;
  grindMove?: 'venom' | 'mist';
  fleeMalus?: number;
  /** 在模板之上加的防御 / 法抗（皮厚的怕法术、妖物怕攻伐） */
  defBonus?: number;
  resBonus?: number;
  drop: string | null;
  /** 不给 ⇒ 等级 × 6 × 档位倍数 */
  cult?: number;
  /** 出没地点：普通 = 狩猎池；精英 = 狩猎小概率撞见；guard 的精英 = 常驻守点 */
  locs: string[];
  guard?: boolean;
}

export interface GeneratedEnemy {
  beast: { key: string; name: string; hp: number; atk: number; drop: string | null; cult: number; locs: string[]; tier: EnemyTier; guard?: boolean };
  template: EnemyTemplate;
}

export function generateEnemy(d: EnemyDef): GeneratedEnemy {
  const base = layerBaseline(d.level);
  const t = TIER_BUDGET[d.tier];
  const mul = DANGER_MUL[Math.max(1, Math.min(5, d.danger ?? 2))]!;
  const hp = Math.max(1, Math.round(base.dpr * t.rounds * mul));
  /* 危险度对攻伐只算一半（推演：全乘时高危区精英几下就打倒同层玩家，C2-25e） */
  const atkMul = 1 + (mul - 1) / 2;
  const atk = Math.max(1, Math.round((base.hp / t.killRounds) * atkMul) + 1);
  const L = Math.max(1, Math.min(9, Math.floor(d.level)));
  const template: EnemyTemplate = {
    def: d.defBonus ?? 0,
    res: Math.floor(L / 3) + (d.resBonus ?? 0),
    element: d.element,
    styles: d.styles,
    ...(d.grindMove ? { grindMove: d.grindMove } : {}),
    ...(d.grindMove === 'mist' ? { magic: Math.round(atk * 0.8) } : {}),
    ...(d.fleeMalus !== undefined ? { fleeMalus: d.fleeMalus } : {})
  };
  return {
    beast: {
      key: d.key, name: d.name, hp, atk, drop: d.drop, cult: d.cult ?? Math.round(L * 6 * t.cultMul),
      locs: [...d.locs], tier: d.tier, ...(d.guard ? { guard: true } : {})
    },
    template
  };
}

/** 配置自检：坏配置加载即报（不等开打） */
export function validateEnemyDefs(defs: readonly EnemyDef[], legacyKeys: readonly string[]): string[] {
  const errs: string[] = [];
  const seen = new Set(legacyKeys);
  for (const d of defs) {
    if (seen.has(d.key)) errs.push(d.key + ': key 重复');
    seen.add(d.key);
    if (!(d.level >= 1 && d.level <= 9 && Number.isInteger(d.level))) errs.push(d.key + ': 等级须为 1~9 的整数');
    if (d.danger !== undefined && !(d.danger >= 1 && d.danger <= 5 && Number.isInteger(d.danger))) errs.push(d.key + ': 危险度须为 1~5');
    if (d.tier === 'boss' && d.locs.length) errs.push(d.key + ': 首领只放秘境与封印（D-290），不进野外地点');
    if (d.guard && d.tier !== 'elite') errs.push(d.key + ': 只有精英能守点');
    if (d.styles.includes('grind') && !d.grindMove) errs.push(d.key + ': 缠斗须指定毒或妖雾');
  }
  return errs;
}
