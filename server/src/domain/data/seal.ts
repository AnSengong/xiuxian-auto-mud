/**
 * ★ C2-62 封印松动 · C2-25d 后山档位敌人表 —— **全部数值与文案**（规则在 domain/seal/）。
 *
 * 依据：dev-plan-v1 C2-62（新 seal 模块、全服进度、每人出力单独记账、唯一结局）· design-v1 §世界变量
 * （灵气 / 两派声势 / 「全服压封印的进度每满一格 +3」）· 勘误 §86（封印损耗保留世界日、节奏由 C2-62 推演定）。
 * 未定稿处由 C2-62 自行决定（AnSen 2026-10-07 授权），全部是**候选值**，tools/seal-sim.mts 推演后改这张表即可。
 *
 * 模块化：
 *   · 档位推进只读 `SEAL_RULES`；换节奏 = 改数字，再跑推演。
 *   · 每档敌人 = 一份 `SealPhaseBrief`（名字 / 打法 / 五行 / 掉落），数值交给 C2-25a 的 generateEnemy 按玩家等级推。
 *   · 文案按宗门名填空（`{sect}`），第二宗只加 SectConfig，不复制本表（铁律 9）。
 */
import type { Element } from '../battle/types.ts';
import type { EnemyStyle } from './enemy-battle.ts';
import type { SealPhase } from './chapter2-world.ts';

/** 能「压封印」的档位（沉寂没有东西可压；平息后只剩清剿余孽，不再计入封印进度） */
export type ActiveSealPhase = 'loosening' | 'worsening' | 'critical';
/** 有敌人表的档位（C2-25d：松动 / 加剧 / 危急 / 平息四档各一张） */
export type SealFightPhase = ActiveSealPhase | 'resolved';

export const SEAL_RULES = Object.freeze({
  /** 每档的「压力」满这么多就推入下一档（沉寂→松动→加剧→危急；危急不再涨，改看平息进度） */
  pressureMax: 100,
  /** 每个世界日涨多少压力（30 分钟一个世界日 ⇒ 沉寂约 25 现实小时松动） */
  rise: Object.freeze({ dormant: 2, loosening: 3, worsening: 4 }) as Readonly<Record<'dormant' | 'loosening' | 'worsening', number>>,
  /**
   * 卸压的下限：一档里压力不低于「已过世界日 × minRise」⇒ 弟子再多，一档最多拖到 pressureMax / minRise 个世界日（约 50 现实小时）就推档。
   * 剧情（唯一结局）一定会走到；弟子能做的是把它拖慢、并在危急时合力平息（推演：十人全力压也不会卡在松动）。
   */
  minRise: 1,
  /** 两派声势（0 守成 ~ 100 求变）：≥ fastAt 求变胆大、每日多涨 +extra；≤ slowAt 求变收敛、每日少涨（不低于 1） */
  faction: Object.freeze({ fastAt: 70, slowAt: 30, extra: 2, less: 1 }),
  /** 压一次赢下来：普通 / 精英各卸掉多少压力（危急档则计入平息进度） */
  relief: Object.freeze({ normal: 4, elite: 10 }) as Readonly<Record<'normal' | 'elite', number>>,
  /** 危急档：全宗累计平息进度满这个数 ⇒ 平息（唯一结局） */
  criticalGoal: 120,
  /** design-v1：全服压封印的进度每满一格，本宗灵气 +3 */
  grid: 20, gridSpirit: 3,
  /** 每赢一次，两派声势往守成走 1（design-v1「帮忙压封印 → 往守成走」） */
  factionNudge: -1,
  /** 每人每个现实日最多压几次（与日常 / 秘境同一现实日口径，勘误 §71） */
  dailyCap: 6,
  /** 炼气几层起可以上后山压封印（design-v1：第二阶段四到六层封印松动第一档） */
  minRealm: 4,
  /** 宗门贡献（C2-13 账，来源 event_reward「规则事件奖励」） */
  contribution: Object.freeze({ normal: 2, elite: 5, cleanup: 1 }),
  /** 精英出现几率（按档位；平息后的余孽也偶有成群的） */
  eliteChance: Object.freeze({ loosening: 0.12, worsening: 0.18, critical: 0.25, resolved: 0.08 }) as Readonly<Record<SealFightPhase, number>>,
  /** 每档敌人等级的上限（下限 = minRealm；敌人等级 = 玩家等级夹在区间内 ⇒ 弱的也能出力，强的不碾压） */
  levelCap: Object.freeze({ loosening: 6, worsening: 8, critical: 9, resolved: 9 }) as Readonly<Record<SealFightPhase, number>>,
  /** 每档危险度（C2-25a DANGER_MUL；越往后越凶） */
  danger: Object.freeze({ loosening: 2, worsening: 3, critical: 4, resolved: 1 }) as Readonly<Record<SealFightPhase, number>>,
  /**
   * dev-plan C2-62「推高 qingyun_anomaly 会让第一章山林异兽更常出现」：每推一档 +4、平息 −4（同 T-096 了结异兽的回落幅度；
   * 单步上限 ±4 同 world-vars 幅度约定）。初值 20、山林异兽阈值 35 ⇒ 三档推满 +12，山里再闹一点动静就出事。
   */
  anomaly: Object.freeze({ advance: 4, resolved: -4 }),
  /** 平息后记下的出力前几名（供 C2-48a「压封印出力前三」事迹来源；本模块只记账、不发事迹） */
  topN: 3
});

/* 灵气损耗节奏（每 N 世界日扣一次）在 chapter2-world.CHAPTER2_DAILY.spiritLossEveryDays —— 日结算读那里 */

export interface SealEnemyBrief {
  name: string;
  styles: readonly EnemyStyle[];
  element: Element;
  grindMove?: 'venom' | 'mist';
  fleeMalus?: number;
  defBonus?: number;
  resBonus?: number;
  drop: string | null;
}
export interface SealPhaseBrief {
  normal: readonly SealEnemyBrief[];
  elite: SealEnemyBrief;
  /** 现身那一句（{foe} = 敌名） */
  appear: readonly string[];
}

/** C2-25d：后山四档敌人表（名字与打法是候选文案，改名只改这里） */
export const SEAL_PHASE_BRIEFS: Readonly<Record<SealFightPhase, SealPhaseBrief>> = {
  loosening: {
    normal: [
      { name: '蚀灵鼠', styles: ['swift'], element: 'earth', fleeMalus: 0.05, drop: '兽骨' },
      { name: '黑雾狸', styles: ['grind'], grindMove: 'mist', element: 'water', drop: null }
    ],
    elite: { name: '噬灵蜈', styles: ['grind'], grindMove: 'venom', element: 'metal', defBonus: 1, drop: '灵矿砂' },
    appear: [
      '木栏后的符纸无风自动。一只{foe}从石缝里钻出来，眼珠是灰的，像被什么吸干了神采。',
      '地上的纹路暗了一截。{foe}循着那道暗痕爬出来，嗅着你身上的灵气。'
    ]
  },
  worsening: {
    normal: [
      { name: '石缝妖藤', styles: ['grind', 'regen'], grindMove: 'venom', element: 'wood', drop: null },
      { name: '蚀骨蝠', styles: ['swift'], element: 'metal', fleeMalus: 0.08, drop: '兽骨' }
    ],
    elite: { name: '黑鳞蟒', styles: ['brute'], element: 'water', defBonus: 1, drop: '炼器材料' },
    appear: [
      '禁地方向的灯忽明忽暗。{foe}贴着封条游了出来，所过之处，草叶一片片枯黄。',
      '你脚下的石阶微微发烫。{foe}从裂开的纹路里挣出半截身子，朝你扑来。'
    ]
  },
  critical: {
    normal: [
      { name: '封隙魔影', styles: ['swift', 'grind'], grindMove: 'mist', element: 'water', resBonus: 1, drop: null },
      { name: '噬灵魇', styles: ['grind'], grindMove: 'venom', element: 'fire', drop: '兽骨' }
    ],
    elite: { name: '镇石妖瞳', styles: ['brute', 'regen'], element: 'earth', defBonus: 1, resBonus: 1, drop: '炼器材料' },
    appear: [
      '黑石底下传来一声闷响，像有什么在翻身。{foe}顺着那道越裂越宽的缝挤了出来。',
      '山风忽然停了。{foe}立在封条前，背后是一圈圈正在熄灭的纹路。'
    ]
  },
  resolved: {
    normal: [
      { name: '残雾游魂', styles: ['grind'], grindMove: 'mist', element: 'water', drop: null }
    ],
    elite: { name: '封余煞气', styles: ['brute'], element: 'fire', drop: '聚气散' },
    appear: [
      '封印已固，可石缝里还游着一缕{foe}，没来得及缩回去。',
      '纹路重新亮了起来。角落里一团{foe}被光逼得无处可躲。'
    ]
  }
};

/** 档位说明与推进 / 平息文案（{sect} = 宗门名） */
export const SEAL_TEXT = Object.freeze({
  phaseName: { dormant: '沉寂', loosening: '松动', worsening: '加剧', critical: '危急', resolved: '平息' } as Readonly<Record<SealPhase, string>>,
  phaseLine: {
    dormant: '后山禁地的黑石静静压着，木栏上的符纸还新。',
    loosening: '禁地的纹路暗了几道，夜里常有东西从石缝里钻出来。守山弟子说，封印松了。',
    worsening: '封条一夜之间裂了两张，禁地的灯整夜不灭。山上的灵气，像被什么一点点吸走。',
    critical: '黑石底下的东西在翻身。纹路熄了大半，再没人压，封印就要破了。',
    resolved: '纹路重新亮起，黑石稳稳压着。山上的灵气，正一点点回来。'
  } as Readonly<Record<SealPhase, string>>,
  /** 推入新档那一刻的全宗大事（epic；AI 开着走事件润色，关着 / 失败 ⇒ 原文） */
  advance: {
    loosening: '{sect}后山禁地，木栏上的符纸一夜之间全黑了。守山弟子连夜上报：封印松动了。',
    worsening: '{sect}后山的封条又裂了两张，禁地里的灯整夜未熄。封印的松动，加剧了。',
    critical: '{sect}后山传来一声闷响，满山的灵气都晃了一晃。封印危急——再没人压，就要破了。'
  } as Readonly<Record<ActiveSealPhase, string>>,
  resolved: '{sect}后山的纹路一圈圈重新亮起，黑石底下的动静终于停了。封印平息——这一回，是全宗弟子一起压住的。',
  /** 灵气每满一格回升（不点名任何人） */
  grid: '后山压封印的人来来去去，{sect}的灵气回升了一些。'
});
