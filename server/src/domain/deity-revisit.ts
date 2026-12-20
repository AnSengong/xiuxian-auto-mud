/** MAP-03 personal completion consumer. No new reward, event, or fact is manufactured here. */
import type { Player, WorldState } from './types.ts';
import { boardRecordOf } from './commission-board.ts';
import { DEITY_BOARD } from './data/deity-region.ts';
import { DEITY_DUTIES } from './data/deity-npcs.ts';
import { realmExpansionOpen } from './data/realm-expansion.ts';

export function deityRevisitLine(w: WorldState, p: Player, id: string, text = ''): string | null {
  if (text && !/回访|告示|差事|办成|交付/.test(text)) return null;
  const duty = Object.values(DEITY_DUTIES).find(d => d.npcId === id);
  if (!duty || p.loc !== duty.locationId || w.npc[id]?.loc !== p.loc || w.npc[id]?.departed) return null;
  // Read this player's canonical, sanitized board ledger, including when the expansion is closed.
  const done = boardRecordOf(p, DEITY_BOARD).done;
  if (done < 1) return null;
  if (id === DEITY_DUTIES.intel.npcId) return `你在这里办成的${done}件告示都已记下；报酬随交付结清，回访不再重领。`;
  if (!realmExpansionOpen()) return '你已办成的关口告示仍记在账上。眼下暂停新买卖，可以服用行囊里的药、歇息，并沿原路返回。';
  if (id === DEITY_DUTIES.broker.npcId) return '你交付过关口告示了。余下的灵材可以按货价出售，留足回程补给。';
  if (id === DEITY_DUTIES.clinic.npcId) return '关口告示已经办成，先看看自己的伤势。归元露在柜上，买药服用或在这里歇息都可以。';
  return '你已交付过关口的差事。再出发时记得备上干粮，回程仍走来时的路。';
}
