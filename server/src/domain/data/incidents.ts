/**
 * ★ **T-095：有唯一结局的世界事件 —— 内容数据**（规则在 `domain/incident.ts`）。
 *
 * 依据：`DECISIONS` **D-115 ⑦ / §4**（最短故事线 = 山林异兽）· `TASKS.yaml` 的 T-095。
 *
 * ## 这条故事线的因果（全部是规则，零随机、零 AI）
 *
 * ```
 * 玩家在野 / 山里猎杀与探索 ⇒ qingyun_anomaly 上升（既有变量规则，一行没改）
 *   ⇒ 越过阈值 ⇒ 山林出事（一条 scene 事件 + 一条 IncidentRecord）
 *   ⇒ 周大眼被点名得知、在场的人目击、其他人经传播听说
 *   ⇒ 山林的野物池里多出一头「青眼猞猁」（世界状态改变下一轮规则）
 *   ⇒ 知情者再被搭话时换一种说法（话题台词）
 * ```
 *
 * ## 数值的来历
 *
 * - **阈值 35**：`qingyun_anomaly` 初值 20；野 / 山里每猎杀一次 +2、每翻出东西一次 +1
 *   ⇒ 一名玩家在山里正常打七八只野物就会触发 —— "你在山里闹出了动静"是它的由头。
 * - **冷却 24 刻**（两个世界日）：了结之后至少隔两天才会再出（写入方归 T-096）。
 * - **异兽数值**：介于独眼山狼（34 / 6）与成精的野猪（58 / 9）之间 —— 刚进炼气的人能打，凡人会吃亏。
 *   掉落用既有的「兽皮」（不新增物品：委托的完成判据是"接下后击败"，不是"交一件东西"）。
 */
import type { IncidentKind } from '../types.ts';

export interface IncidentBeastDef {
  /** 不与 `BEASTS` 的任何 key 重复（有定向断言） */
  key: string;
  name: string;
  hp: number;
  atk: number;
  drop: string | null;
  cult: number;
}

export interface IncidentDef {
  kind: IncidentKind;
  /** 事件发生的地点，也是异兽出没的唯一地点 */
  loc: string;
  /** 发现者（事件点名的那一位 —— 他一定得知，也是 T-096 委托的发布者） */
  discoverer: string;
  /** `qingyun_anomaly` 达到多少时出事（含） */
  anomalyThreshold: number;
  /** 了结之后多少刻内不再出现 */
  cooldownTicks: number;
  beast: IncidentBeastDef;
  /** 第 `seq` 次出事的那句事件文案（第三人称、不含任何玩家；序号保证文案逐次不同） */
  startText(seq: number): string;
  /** ★ T-096：第 `seq` 次**了结**的那句事件文案（同样第三人称、不点名了结者；序号保证逐次不同） */
  clearedText(seq: number): string;
  /**
   * ★ T-117：**地点痕迹**（进入 / 查看事发地时多出的那一行白描；规则见 `incident.locationTraceOf`）。
   * `active` 事件进行中 · `cleared` 了结后一阵子（不点名了结者）· `clearedByYou` 同上、但看的人正是了结者。
   */
  traces: { active: string; cleared: string; clearedByYou: string };
}

/** ★ T-117：了结之后，事发地的痕迹还留多少刻（24 刻 = 两个世界日；与冷却同长，但各管各的） */
export const INCIDENT_TRACE_TICKS = 24;

export const INCIDENTS: Record<IncidentKind, IncidentDef> = {
  shanlin_beast: {
    kind: 'shanlin_beast',
    loc: 'shanlin',
    discoverer: 'zhoudatyan',
    anomalyThreshold: 35,
    cooldownTicks: 24,
    beast: { key: 'lynx_blueeye', name: '青眼猞猁', hp: 48, atk: 8, drop: '兽皮', cult: 14 },
    startText: (seq) => seq <= 1
      ? '周大眼从山林里拖回半只被撕开的山羊，爪印比狼大一圈。镇后山林又多了几具干瘪的兽尸，皮毛完好，却没有血。'
      : '周大眼又从镇后山林里拖回一只被撕开的山羊，镇后山林又多了几具皮毛完好、没有血的兽尸。爪印还是那么大 —— 这已经是第 ' + seq + ' 回了。',
    clearedText: (seq) => seq <= 1
      ? '镇后山林里那头吃羊的东西，被人收拾了。'
      : '镇后山林里又出过一回的那东西，也被人收拾了 —— 这是第 ' + seq + ' 回。',
    traces: {
      active: '林子里静得反常，连鸟雀都不叫了；泥地上有一串比狼大一圈的爪印。',
      cleared: '一片灌木被压折了，地上还有扑打过的痕迹 —— 听说那头吃羊的东西已被人收拾了。',
      clearedByYou: '一片灌木被压折了，地上还留着你与那头青眼猞猁扑打过的痕迹。'
    }
  }
};
