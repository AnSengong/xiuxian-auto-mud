/**
 * ★ T-166：**命格 —— 隐藏属性的「影子模式」**（只生成、只入库、玩家不可见，不接任何规则）。
 *
 * 用户口径（2026-10-01）：「悟性 / 道心 / 神识 / 气运 / 命格 …… 可以考虑隐藏属性」，
 * 并确认**先做影子模式**：先让"每个人有一份命格"这件事立住，挂钩子（修炼 / 奇遇率 /
 * 试炼难度）等**真人试玩数据**之后另行立项。
 *
 * 三条边界（每条都有测试钉着）：
 *   ① **零规则**：没有任何生产规则读它 —— 删掉这四项数字，游戏行为逐字节不变；
 *   ② **玩家不可见**：快照不下发（没有数字、也没有暗示文案 —— 感知通道是后续独立立项）；
 *      只有**管理端对照页**能看见（运维 / 对号 / 日后调平衡时的证据）；
 *   ③ **掷命一次定终身**：与名字 / 灵根 / 体质 / 出身同一次掷命生成；
 *      重掷（`/character/roll`）就是重新掷命，那是既有语义。
 *
 * ⚠️ 数值口径：四项各自 **1~100 的整数**（均匀）。总评「命格」由四项均值**派生**五档 ——
 *    阈值表（20 / 40 / 60 / 80）在本文件**唯一出处**（`gradeOf`），别处不许再写一遍。
 */
import type { Fate } from '../types.ts';

/** 四项隐藏属性：键 → 中文名（管理端展示用） */
export const FATE_LABELS: Record<string, string> = {
  insight: '悟性',
  resolve: '道心',
  sense: '神识',
  luck: '气运'
};

/** 四项的键（顺序即生成顺序 —— 固定下来，测试与展示都按它走） */
export const FATE_KEYS = ['insight', 'resolve', 'sense', 'luck'] as const;

/** 总评五档（低 → 高）；阈值见 `gradeOf` */
export const FATE_GRADES = ['薄命', '平常', '中平', '清贵', '贵格'] as const;

/** 单项取值范围（闭区间） */
export const FATE_MIN = 1;
export const FATE_MAX = 100;

/** 均值 → 总评。**唯一阈值出处**：20 / 40 / 60 / 80。 */
export function gradeOf(avg: number): string {
  if (avg < 20) return '薄命';
  if (avg < 40) return '平常';
  if (avg < 60) return '中平';
  if (avg < 80) return '清贵';
  return '贵格';
}

/**
 * 掷命格。`rand` 默认 `Math.random` —— 与 `pick` 同一条纪律：随机源**可注入**，
 * 测试拿确定性（生产不传参数，随机源只在本文件里被调用）。
 * ⚠️ 四项**互相独立**；总评由四项**派生**，不是第五次抽取。
 */
export function rollFate(rand: () => number = Math.random): Fate {
  const roll = (): number => {
    const v = FATE_MIN + Math.floor(rand() * (FATE_MAX - FATE_MIN + 1));
    /* 防御：rand() 理论上应 ∈ [0,1)，万一返回 1 也不能溢出上界 */
    return Math.min(FATE_MAX, Math.max(FATE_MIN, v));
  };
  const insight = roll();
  const resolve = roll();
  const sense = roll();
  const luck = roll();
  return {
    insight,
    resolve,
    sense,
    luck,
    grade: gradeOf((insight + resolve + sense + luck) / 4)
  };
}

/** 四项的中文明细串（管理端用：「悟性 62 · 道心 41 · 神识 77 · 气运 30」） */
export function fateDetailOf(f: Fate): string {
  return FATE_KEYS.map((k) => FATE_LABELS[k] + ' ' + f[k]).join(' · ');
}
