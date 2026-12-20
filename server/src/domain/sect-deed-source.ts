import type { Action, GameEvent, Player, WorldState } from './types.ts';
import { recordDutyDeed, type DutyDeedSource } from './deeds.ts';
import { playerSectConfig } from './sect-economy.ts';
import { markMetaChanged } from './persistence-change.ts';
import { materializeSealDeeds } from './sect-seal-deed-source.ts';
import { materializeRealmDeeds } from './secret-realm/deed-source.ts';
import { materializeArenaDeeds } from './sect-arena-deed-source.ts';   /* ★ C2-64 小比夺魁 */

type DutyEvidence = Omit<DutyDeedSource, 'eventId' | 'event'>;
/** Evidence belongs to the EXACT successful rule event object. Never serialized,
 * attached to event JSON, read from polished prose, or included in an AI prompt.
 */
const DUTY_SOURCES = new WeakMap<GameEvent, DutyEvidence>();
export function rememberDutyDeedSource(event: GameEvent, source: DutyEvidence): void {
  DUTY_SOURCES.set(event, Object.freeze(structuredClone(source)));
}

/** Runtime calls this INSIDE the same transaction, after persistBatch and before
 * saveWorldDelta. Pair ids only with authoritative events, never presentation.
 */
export function materializeDutyDeeds(world: WorldState, player: Player, action: Action,
  events: readonly GameEvent[], ids: readonly number[]): number {
  let added = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!, source = DUTY_SOURCES.get(event);
    if (!source) continue;
    const cfg = playerSectConfig(player);
    if (!cfg || action.type !== 'sect_duty' || action.id !== source.action.id || player.id !== source.actorId ||
      event.presentation === true || event.t !== 'good' || event.actor !== player.id || event.audience !== 'self' ||
      event.memo !== true || !event.loc || typeof event.text !== 'string') throw new Error('invalid committed duty deed source');
    const receipt: DutyDeedSource['event'] = { t: event.t, text: event.text, actor: player.id,
      loc: event.loc, audience: event.audience, memo: true };
    const result = recordDutyDeed(world.sectDeeds ?? [], { ...source, eventId: ids[i], event: receipt }, cfg, world.day);
    if (!result.ok) throw new Error(`duty deed transaction rejected: ${result.reason}`);
    if (result.added) {
      world.sectDeeds = result.ledger; markMetaChanged(world, 'sectDeeds'); added++;
    }
  }
  return added;
}

/** Shared commit entry. Each delivered source owns its private provenance;
 * future sources plug in here without changing Gateway or presentation rules.
 */
export function materializeSectDeeds(world: WorldState, player: Player, action: Action,
  events: readonly GameEvent[], ids: readonly number[]): number {
  if (events.length !== ids.length) throw Error('deed batch length mismatch');
  return materializeDutyDeeds(world, player, action, events, ids) + materializeSealDeeds(world, events, ids)
    + materializeRealmDeeds(world, events, ids)   /* ★ C2-48a 秘境首通 */
    + materializeArenaDeeds(world, events, ids);  /* ★ C2-64 小比夺魁 */
}
