/**
 * EXP-SECT-02：苍灵剑宗的入宗前置——任务线 `cangling_trial`（苍岭试剑）。
 *
 * 只有一级：在剑阁外院（CH3-G3 的公开访客试剑）完成一场试剑。判据读的是访客试剑自己的回执账
 * （`visitorLedgerOf`），不另存一份、也不改访客代码：输赢、认输、双方收手都算一场试剑，中途撤回（`withdrawn`）不算。
 * 访客试剑本身仍然"只论试剑、不授宗籍"——这一级只是把"试过剑"记成一个能被入宗条件引用的事实，宗籍由山门事务堂另办（`sect_join`）。
 *
 * 静悄悄推进（`quiet`）且叙述不提宗名：开关关着（`LGE_SECT_EXPANSION` 默认关）时，试剑的人不会因此在日志里看到一个尚未开放的宗门。
 */
import type { QuestLineDef } from '../questline.ts';
import type { Player } from '../types.ts';
import { visitorLedgerOf } from '../visitor-activity.ts';
import { SWORD_VISITOR } from './ch3-visitor.ts';

export const CANGLING_TRIAL_LINE_KEY = 'cangling_trial';

/** 完成过至少一场试剑（回执账坏了 = 读不出 = 不算，不替坏数据兜底） */
export function swordTrialDone(p: Player): boolean {
  const ledger = visitorLedgerOf(p, SWORD_VISITOR);
  return !!ledger && ledger.receipts.some((r) => r.outcome !== 'withdrawn');
}

export const CANGLING_TRIAL_LINE: QuestLineDef = {
  line: CANGLING_TRIAL_LINE_KEY, title: '苍岭试剑',
  stages: [{
    stage: 1, title: '试剑一场', quiet: true,
    hint: '到苍岭古道西侧的剑阁外院，请执事讲明规矩，再上试剑坪完成一场试剑。',
    reached: ({ player }) => swordTrialDone(player),
    enter: () => [{ t: 'epic', text: '【苍岭试剑】在剑阁试剑坪完成了一场试剑。' }]
  }]
};
