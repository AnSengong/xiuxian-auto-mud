/** Chapter handoff is a read-only projection of existing membership and node facts. */
import type { Player } from './types.ts';
import { sectRankOf } from './sect-membership.ts';
import { economyOf, playerSectConfig } from './sect-economy.ts';
import { sectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { LOCATIONS } from './world-data.ts';
import { SETTLEMENT_NODES } from './data/sect-settlement.ts';
import { WENXIN_WISHES } from './data/chapter1.ts';

export function openingProgressOf(p: Player): number {
  return Math.max(economyOf(p).settlement?.stage ?? 0, p.quests.ch2 ?? 0);
}
export function openingVisibleTo(p: Player): boolean { return !!sectRankOf(p); }
export function openingTargetOf(p: Player): { go?: string; npcId?: string } {
  const c = playerSectConfig(p), stage = openingProgressOf(p);
  if (!c || !openingVisibleTo(p) || stage >= 3) return {};
  return stage === 0 ? { go: c.departments.office, npcId: c.roles.officer }
    : stage === 1 ? { go: c.departments.teaching, npcId: c.roles.lecturer }
    : { go: c.departments.garden, npcId: c.roles.gardener };
}
export function openingHintOf(p: Player): string {
  const c = playerSectConfig(p), stage = openingProgressOf(p), target = openingTargetOf(p);
  if (!c || !target.go || !target.npcId) return '';
  const where = LOCATIONS[target.go]?.name ?? '对应部门', who = c.npcs[target.npcId]?.name ?? '管事';
  if (stage === 0 && !economyOf(p).settlement) return `先列记名。到${where}找${who}，正式接下安顿事项；山下未完的人和事仍可回访。`;
  return `到${where}找${who}。${SETTLEMENT_NODES[stage]!.instruction}`;
}
export function admissionHandoffOf(p: Player): string {
  const c = sectConfig(selectedSectId(p));
  if (!c) return '';
  return `先列记名。拿着腰牌去${LOCATIONS[c.departments.office]?.name ?? '事务堂'}，找${c.npcs[c.roles.officer]?.name ?? '执事'}把住处安顿下来。`;
}
export function openingStoryNotesOf(p: Player): string[] {
  const notes: string[] = [];
  if (p.flags.chapter1?.caseDeep) notes.push('未完线索：长老提过封材的签收单。此事尚未得到新的追查机会，先记在手记里。');
  const wish = p.flags.chapter1?.wish;
  if (wish && WENXIN_WISHES[wish]) notes.push(WENXIN_WISHES[wish].echo);
  return notes;
}
