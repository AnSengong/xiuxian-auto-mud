/**
 * EXP-SECT-01 / SC-22：宗门动作的开关门。
 *
 * 所有"办理类"宗门动作（入宗、日常、勤务、俸禄、捐献、兑换、研习、安顿、秘境令、炼丹）都经 `registerSectAction` 注册：
 * 新增宗门（`SectConfig.expansion`）在 `LGE_SECT_EXPANSION` 关着时，新入宗与新办理一律被挡在 handler 之前，**不改任何数据**；
 * 青云与没标 `expansion` 的宗不受影响（行为逐字不变）。
 * 只挡"办理"，不挡走路：`locationRefusal` / `isSectMember` 都不看这个开关，已入宗的人关掉之后照样走得出来。
 */
import { registerAction, type ActionHandler } from '../action-kernel.ts';
import { SECTS, sectConfig, type SectConfig } from '../data/sects.ts';
import { economyEvent, playerSectConfig } from '../sect-economy.ts';
import { sectClosedRefusal } from '../sect-membership.ts';
import type { Action, ActionType, GameState } from '../types.ts';

/** 这个动作"办的是哪一宗"：默认是玩家当前所属宗；入宗动作办的是它指名的那一宗。 */
export type SectActionTarget = (s: GameState, a: Action) => SectConfig | undefined;
export const joinTarget: SectActionTarget = (_s, a) => sectConfig(a.id ?? '');
/** 办理人是某个宗的器房师傅时，办的就是那一宗的事（城里铁铺的师傅不属任何宗，永远不受开关管） */
export const forgerTarget: SectActionTarget = (_s, a) => Object.values(SECTS).find(c => c.roles.forger === a.id);

/** 被本文件登记过的动作类型（守卫测试用：新增的 sect_* 动作必须出现在这里，或在测试里写明为什么不受开关管） */
const GATED = new Set<ActionType>();
export const gatedSectActions = (): ActionType[] => [...GATED];

export function registerSectAction(type: ActionType, handler: ActionHandler, target: SectActionTarget = (s) => playerSectConfig(s.player)): void {
  GATED.add(type);
  registerAction(type, (s, e, a) => {
    const why = sectClosedRefusal(target(s, a));
    if (why) { economyEvent(s, e, why); return; }
    handler(s, e, a);
  });
}
