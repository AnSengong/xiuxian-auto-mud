import type { GameState } from './types.ts';
import { isSectSpellKey, isStudyKey, studyRowOf } from './data/sect-lessons.ts';
import { economyOf, npcPresent, playerSectConfig, realDayOf } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { itemCount } from './store.ts';
import { stoneBalance } from './stone-wallet.ts';
import { cultivationAccessRefusal } from './cultivation/stage-access.ts';
/** Read-only quote and submit-time validation share exactly one eligibility path. */
export function studyRefusal(s: GameState, providerId: string, name: string, free: boolean): string {
  const stageReason = cultivationAccessRefusal(s.player);
  if (stageReason) return stageReason;
  const cfg = playerSectConfig(s.player), rank = sectRankOf(s.player), day = realDayOf(s);
  if (!cfg || !rank || day === undefined) return '须本宗弟子当面办理研习。';
  const role = free ? 'librarian' : 'lecturer', department = free ? 'library' : 'teaching';
  if (providerId !== cfg.roles[role] || s.player.loc !== cfg.departments[department] || !npcPresent(s, providerId)) return '请到本宗堂阁，找对应职责人员当面办理。';
  const record = economyOf(s.player);
  if (free) {
    if (rank !== 'outer' && rank !== 'inner') return '入外门后，次日起可在藏经阁免费选一部。';
    if (record.freeLesson) return '本宗免费选取已使用，不能重复领取。';
    if (name === 'register_free') return record.outerDay === undefined ? '' : '资格日期已登记，无须再次办理。';
    if (record.outerDay === undefined) return '先登记免费研习资格，明日起可选一部。';
    if (day <= record.outerDay) return '晋升或登记后的下一现实日起，才能免费选一部。';
  }
  if (!isStudyKey(name)) return '此功法不在基础研习清单中。';
  /* ★ C2-93 / D-286：外门免费选一部只限基础功法；法术一律缴费研习 */
  if (free && isSectSpellKey(name)) return '免费选取只限基础功法；法术请到传功堂缴费研习。';
  const row = studyRowOf(name);
  if (s.player.arts.includes(name) || itemCount(s.player, row.book) > 0) return '此功法已学或已有讲义，不重复领取或收费。';
  if (!free && stoneBalance(s.player, 'low') < row.cost) return '下品灵石不足，未收研习费。';
  return '';
}
