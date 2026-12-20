import type { GameState, GameEvent, Player } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
import { lifeDayOf } from './npc-life.ts';
import { sectRankOf } from './sect-membership.ts';
import { SECT_RANK_HALF_MULTIPLIER, SECT_DUTY } from './data/sect-economy.ts';
import { sectConfig } from './data/sects.ts';
import { accountOf, writableAccount, selectedSectId } from './sect-account.ts';
import { facilitiesOf } from './sect-construction.ts';
import { validCount, type SectEconomyRecord } from './sect-economy-record.ts';
export function economyOf(p: Player): SectEconomyRecord { return accountOf(p).economy ?? {}; }
export function writableEconomy(p: Player): SectEconomyRecord { return writableAccount(p).economy ??= {}; }
export function playerSectConfig(p: Player) { return sectConfig(selectedSectId(p)); }
export function realDayOf(s: GameState): number | undefined {
  return validCount(s.now) ? lifeDayOf(s.now) : undefined;
}
export const periodOf = (day: number) => Math.floor(day / SECT_DUTY.days);
export function npcPresent(s: GameState, id: string): boolean {
  const n = npcDefOf(s.world, id); return !!n && n.tier === 1 && s.world.npc[id]?.loc === s.player.loc;
}
export function officeReady(s: GameState): boolean {
  const c = playerSectConfig(s.player);
  return !!c && !!sectRankOf(s.player) && s.player.loc === c.departments.office && npcPresent(s, c.roles.officer);
}
export function promotionMissing(p: Player): string {
  if (!sectRankOf(p)) return '先完成问心并入宗。';
  if(sectRankOf(p)==='inner')return '已是内门弟子。';
  if (sectRankOf(p) === 'outer') return '已是外门弟子。';
  if (p.realm < 1) return '需要炼气一层。';
  if ((accountOf(p).sect?.contribTotal ?? 0) < 100) return '累计贡献须达到100。';
  if ((economyOf(p).completed ?? 0) < 3) return '须完成至少3次日常。';
  return '';
}
export function stipendQuote(p: Player, s: GameState): { amount: number; remainder: number } | undefined {
  const rank = sectRankOf(p); if (!rank) return;
  const c = playerSectConfig(p)!, bases = c.rules?.stipendBases ?? [10, 12, 15];
  const base = p.realm <= 3 ? bases[0]! : p.realm <= 6 ? bases[1]! : bases[2]!;
  const units = base * SECT_RANK_HALF_MULTIPLIER[rank] * (100 + facilitiesOf(s.world, c.id).vein.level * 5) + (economyOf(p).stipendRemainder ?? 0);
  return { amount: Math.floor(units / 200), remainder: units % 200 };
}
export function economyEvent(s: GameState, events: GameEvent[], text: string, receipt = false): void {
  events.push({ t: receipt ? 'good' : 'sys', text, actor: s.player.id, loc: s.player.loc, audience: 'self', ...(receipt ? { memo: true } : {}) });
  if (receipt) writableEconomy(s.player).receipt = text;
}
