import type { GameState } from './types.ts';
import { playerSectConfig, economyOf, realDayOf, npcPresent } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { relationOf } from './relations.ts';
import { familiarityOf } from './social.ts';
export function mentorDepartment(s: GameState, id: string): string | undefined {
  const c = playerSectConfig(s.player);
  return c && (id === c.roles.lecturer ? c.departments.teaching : id === c.roles.librarian ? c.departments.library : undefined);
}
export function mentorExchangeRefusal(s: GameState, id: string, valueLow: number): string {
  const loc = mentorDepartment(s, id), day = realDayOf(s);
  if (!loc || !sectRankOf(s.player)) return '须本宗弟子找本宗导师兑换。';
  if (s.player.loc !== loc || !npcPresent(s, id)) return '请到导师所在的堂阁，当面办理。';
  if (familiarityOf(relationOf(s.world.npc[id]!, s.player.id)) !== 'friend') return '与导师熟识后才能无损兑换；往来交情按实际相处累积。';
  if (day === undefined || (economyOf(s.player).mentorExchangeDay ?? -1) >= day) return '今日已用过导师无损兑换，明日再来。';
  if (valueLow > 1000) return '每人每天一次，单次最多10中品等值。';
  return '';
}
