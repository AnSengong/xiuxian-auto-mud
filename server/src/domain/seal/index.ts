/**
 * ★ C2-62 封印模块（新 seal 模块，不扩 incident 两态状态机 —— dev-plan-v1 / D-C2-62-01）。
 *
 *   data/seal.ts  —— 全部数值与文案（推进节奏、卸压、平息额度、四档敌人简报）
 *   state.ts      —— 存档解析 / 首见锚定 / 读档位（档位唯一真相在 C2-47a 按宗分账）
 *   tick.ts       —— 世界日推进（压力 → 推档；只由权威世界时钟调用）
 *   enemies.ts    —— C2-25d 后山四档敌人表（generateEnemy 生成，不进野外池）
 *   suppress.ts   —— 「压封印」动作与战斗结算（出力、卸压、灵气回升、唯一平息点）
 *   view.ts       —— 宗门面板分组
 *
 * 其他模块读档位用 `sealPhaseOf`；读出力前几名用 `peekSectSeal(w, sect)?.top`（C2-48a 事迹来源接这里）。
 */
export { SEAL_META_KEY, parseSealLedger, sealPhaseOf, sectSeal, peekSectSeal, pressureFloor } from './state.ts';
export { tickSeal, dailyRise } from './tick.ts';
export { SEAL_ENEMIES, SEAL_ENEMY_DEFS, sealEnemy, pickSealEnemy } from './enemies.ts';
export { SEAL_BATTLE_KIND, beginSuppress, suppressRefusal, topContributors, sealSectOf } from './suppress.ts';
export { sealGroup } from './view.ts';
export type { SealLedger, SectSealState } from './types.ts';
