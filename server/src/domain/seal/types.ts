/**
 * C2-62 封印模块的存档形状（world_meta 键 `seal`，见 state.ts）。
 *
 * 档位本身**不在这里**：唯一真相是 C2-47a 按宗分账的 `scopedWorld.scopes['sect:<id>'].sealPhase`
 * （写入只经 scoped-world.updateWorldScope）。这里只记档位推进的压力、危急档的平息进度和每人出力。
 */

/** 一个宗门的封印账 */
export interface SectSealState {
  /** 压力结算到哪个世界日（含）；首见即锚定当日，不补算历史 */
  throughDay: number;
  /** 当前档位的压力（0 ~ pressureMax-1；满了就推入下一档并归零） */
  pressure: number;
  /** 当前档位从哪个世界日起（首见 = 锚定日）。压力不得被压到「已过天数 × minRise」以下 ⇒ 卸压只能拖慢、不能冻住剧情 */
  phaseDay: number;
  /** 危急档的全宗平息进度（满 criticalGoal ⇒ 平息） */
  progress: number;
  /** 本宗累计卸下的封印压力（含平息进度），每满一格灵气回升一次 */
  relief: number;
  /** 已兑现的格数（与 relief 成对：floor(relief / grid) 追上它才补发） */
  grids: number;
  /** 每名玩家累计出力（= 卸下的压力 / 平息进度；只记 id 与数，不记名字） */
  contrib: Record<string, number>;
  /** 每名玩家今天（现实日）压了几次：`playerId -> [realDay, n]`；只留当天的条目 */
  daily: Record<string, [number, number]>;
  /** 平息的世界日与出力前几名（供 C2-48a 事迹来源；本模块不发事迹） */
  resolvedDay?: number;
  top?: string[];
}

export interface SealLedger {
  version: 1;
  sects: Record<string, SectSealState>;
}
