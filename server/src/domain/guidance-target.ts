/** T-224：线索的界面目标，纯读；只引用既有行事键，实际资格由动作重验。 */
import type { Player, WorldState } from './types.ts';
import { pendingArts } from './data/gongfa.ts';
import { trainingPlaceOf } from './training-place.ts';
import { REALM_COST } from './world-data.ts';
import { openingTargetOf } from './sect-opening.ts';

export interface GuidanceTarget { quickKeys?: string[]; npcId?: string; martial?: boolean; go?: string }
const TARGETS: Readonly<Record<string, Readonly<Record<number, GuidanceTarget>>>> = {
  qiuxian: { 1: { npcId: 'wangzhanggui' }, 2: { npcId: 'xuanqingzi' }, 3: { quickKeys: ['explore'] },
    4: { quickKeys: ['search'] }, 7: { npcId: 'yinjie_dizi' }, 8: { quickKeys: ['look'] },
    9: { quickKeys: ['fight:试炼石傀'] }, 10: { npcId: 'kaohe_zhanglao' }, 11: { npcId: 'kaohe_zhanglao' } },
  churujianghu: { 1: { npcId: 'wangzhanggui' }, 2: { npcId: 'zhaotieshan' }, 3: { npcId: 'zhaotieshan', martial: true }, 4: { quickKeys: ['search', 'explore'] } },
  sq_huichun: { 2: { quickKeys: ['fight:石阶青蛇'] }, 3: { npcId: 'chenyaoshi' }, 4: { quickKeys: ['fight:崖畔灰鹰'] }, 5: { npcId: 'chenyaoshi' } },
  sq_tiepu: { 2: { quickKeys: ['fight:独眼山狼'] }, 3: { quickKeys: ['fight:成精的野猪'] }, 4: { npcId: 'zhaotieshan' } },
  sq_daoshi: { 2: { quickKeys: ['fight:独眼山狼'] }, 3: { npcId: 'xuanqingzi' } },
  sq_hewan: { 3: { npcId: 'menghe' }, 4: { npcId: 'shenbo' } },
  sq_zhangben: { 3: { quickKeys: ['explore'] }, 4: { npcId: 'zhoudatyan' } }
};
export function guidanceTargetOf(p: Player, line: string, stage: number, w?: WorldState): GuidanceTarget {
  if (line === 'ch2') return openingTargetOf(p);
  if (line === 'qiuxian' && stage === 5) {
    if (!p.flags.chapter1?.caseReported) return { npcId: 'wangzhanggui' };
    const pending = pendingArts(p);
    if (pending.length) return { quickKeys: pending.map(a => 'learn:' + a.key), go: trainingPlaceOf(p.loc, 'quiet') ? p.loc : 'jiushi' };
    return { npcId: w?.npc.limubai?.departed ? 'xuanqingzi' : 'limubai' };
  }
  if (line === 'qiuxian' && stage === 6) return {
    quickKeys: p.cult >= REALM_COST[0]! ? ['use:引气丹'] : ['cultivate'],
    go: trainingPlaceOf(p.loc, 'quiet') ? p.loc : 'jiushi'
  };
  return TARGETS[line]?.[stage] ?? {};
}
