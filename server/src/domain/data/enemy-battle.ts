import { DEITY_ENEMIES } from './deity-region.ts';
import { NASCENT_ENEMIES } from './nascent-region.ts';
import { VISITOR_ACTIVITY_CONFIGS, visitorEnemyTemplates } from './ch3-visitor.ts';
/**
 * C2-94 敌人打法（D-282 / D-286）—— 配置，不是规则。
 *
 * 一个野物 = 旧表的气血 / 攻伐（world-data BEASTS，不动）+ 这里的防御 / 法抗 / 五行 / 打法。
 * 打法是闭集（battle/enemy.ts 解释）：
 *   · brute 莽撞：每逢第 3、6、9… 回合先「蓄势」一回合（明牌），下一回合重击 ×2 —— 看到就该防御 / 上护盾；
 *   · grind 缠斗：三成多机会出叠削弱的招（毒 / 妖雾）—— 驱散或抢着打完；
 *   · regen 回复：气血跌到四成以下回一次血（每场一次）—— 留爆发等它回完再打；
 *   · swift 迅捷：四成机会连击，且让玩家更难抽身（fleeMalus）—— 别指望跑。
 * 没登记的对手 ⇒ plain（只普攻）。五行 element **只配不生效**（D-282 第 6 条）。
 * 防御 / 法抗 / 系数全是**候选**：沿用旧野物防御 0（第一章玩家没有法术可绕），差异先放在打法与法抗上；C2-96 定稿。
 */
import type { Element } from '../battle/types.ts';

export type EnemyStyle = 'brute' | 'grind' | 'regen' | 'swift';

export interface EnemyTemplate {
  def: number;
  res: number;
  element: Element;
  styles: readonly EnemyStyle[];
  /** 会妖法的才有（法术打玩家法抗） */
  magic?: number;
  /** 缠斗用哪一招：毒（体修伤害 + 乏力）或妖雾（法术伤害 + 乏力） */
  grindMove?: 'venom' | 'mist' | 'sting';
  /** 迅捷：玩家抽身成功率减这么多 */
  fleeMalus?: number;
}

import { CH2_ENEMIES } from './ch2-enemies.ts';
import { CH3_FOUNDATION_ENEMIES } from './ch3-foundation-region.ts';
import { CH3_GOLDEN_ENEMIES } from './ch3-golden-region.ts';
import { REALM_ENEMIES } from './secret-realms.ts';
import { SEAL_ENEMIES } from '../seal/enemies.ts';

export const ENEMY_BATTLE: Readonly<Record<string, EnemyTemplate>> = {
  ...Object.assign({}, ...VISITOR_ACTIVITY_CONFIGS.map(visitorEnemyTemplates)),
  wolf_eyed: { def: 0, res: 0, element: 'metal', styles: ['swift'], fleeMalus: 0.1 },
  wild_dog: { def: 0, res: 0, element: 'earth', styles: ['swift'], fleeMalus: 0.1 },
  boar_spirit: { def: 0, res: 0, element: 'earth', styles: ['brute'] },
  /* ★ D-COMBAT-DEPTH-01：第一章的青蛇走旧口径 sting（伤害 + 乏力）—— 空手凡人血少、本就卡在抽身线边缘，推演 S7：换成新中毒后逃跑率 7%→19%～32% */
  snake_stone: { def: 0, res: 1, element: 'wood', styles: ['grind'], grindMove: 'sting' },
  hawk_cliff: { def: 0, res: 1, element: 'metal', styles: ['swift'], fleeMalus: 0.15 },
  ape_guard: { def: 0, res: 0, element: 'earth', styles: ['brute', 'regen'] },
  mountain_imp: { def: 0, res: 4, element: 'water', styles: ['grind'], grindMove: 'mist', magic: 7 },
  /* 试炼石傀**不配打法**（只普攻）：试炼是第一章验收关，六个照面的及格表（M7-CHAPTER1-SPEC §4.3）以它为准；
     莽撞的「蓄势 → 重击」会逼自动模式防一回合，六个照面就打不完（C2-96 推演实测 0%） */
  trial_golem: { def: 0, res: 2, element: 'earth', styles: [] },
  /* ★ C2-64 小比对手（人形同门，key = arena_ + npcId；第二宗换人后没有模板 = 纯普攻，也合法）：
     叶知秋骄傲好斗、出手快；陆远舟用功硬练、硬桥硬马 */
  arena_yezhiqiu: { def: 0, res: 0, element: 'metal', styles: ['swift'], fleeMalus: 0.1 },
  arena_luyuanzhou: { def: 0, res: 0, element: 'earth', styles: ['brute'] },
  heifeng_bandit: { def: 0, res: 0, element: 'fire', styles: ['brute'] },
  lynx_blueeye: { def: 0, res: 1, element: 'wood', styles: ['swift', 'regen'], fleeMalus: 0.1 },
  /* ★ C2-25a：第二章敌人的打法 / 防御 / 法抗由模板生成 */
  ...Object.fromEntries(CH2_ENEMIES.map((g) => [g.beast.key, g.template])),
  ...Object.fromEntries(CH3_FOUNDATION_ENEMIES.map((g) => [g.beast.key, g.template])),
  ...Object.fromEntries(CH3_GOLDEN_ENEMIES.map((g) => [g.beast.key, g.template])),
  ...Object.fromEntries(DEITY_ENEMIES.map(g => [g.beast.key, g.template])),
  ...Object.fromEntries(NASCENT_ENEMIES.map(g => [g.beast.key, g.template])),
  /* ★ C2-83 / D-M3P-01：秘境敌人（简报生成，同一套模板） */
  ...Object.fromEntries(REALM_ENEMIES.map((g) => [g.beast.key, g.template])),
  /* ★ C2-25d / C2-62：后山封印四档敌人（档位简报生成，同一套模板） */
  ...Object.fromEntries(SEAL_ENEMIES.map((g) => [g.beast.key, g.template]))
};

/** 敌人招式在内容表里的 id（battle/content.ts 登记） */
export const ENEMY_MOVES = {
  charge: 'enemy_charge', smash: 'enemy_smash', venom: 'enemy_venom', sting: 'enemy_sting', mist: 'enemy_mist',
  lick: 'enemy_lick', flurry: 'enemy_flurry'
} as const;

/** 回复：气血低于上限这个比例才回 */
export const REGEN_BELOW = 0.4;
/** 缠斗 / 迅捷的出招几率 */
export const GRIND_CHANCE = 0.3;
export const SWIFT_CHANCE = 0.3;
/** 莽撞：每逢这个回合数的倍数就蓄势 */
export const BRUTE_EVERY = 3;

/**
 * ★ D-COMBAT-DEPTH-01 应对机制的候选数值（待 combat-depth 推演定稿；改这里即可，规则不动）：
 *   · 毒噬（缠斗·体修）：附「中毒」= 每回合掉上限的这个比例，共 3 回合，带着时不续期、到期后免疫 1 回合；护盾吃住这一下可挡、驱散可解；
 *   · 妖雾（缠斗·法术）：附「乏力」= 攻伐 / 法力削这个比例，共 3 回合；护盾把这一击整个吃掉就沾不上、驱散可解；
 *   · 连击（迅捷）：每击伤害系数 FLURRY_POWER（旧口径 0.6）；**玩家防御住了**它就收势不及，露「破绽」1 回合 =
 *     这一回合对手承伤乘 WINDED_TAKEN（不防御则没有破绽，与旧口径相同）。
 */
export const VENOM_DOT_PCT = 0.04;
export const SAPPED_PCT = 0.10;
export const WINDED_TAKEN = 2.0;
export const FLURRY_POWER = 0.6;
