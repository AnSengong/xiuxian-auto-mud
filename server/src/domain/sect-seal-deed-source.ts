import type { GameEvent, WorldState } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { sectConfig } from './data/sects.ts';
import { SEAL_RULES } from './data/seal.ts';
import { peekSectSeal, sealPhaseOf } from './seal/state.ts';
import { recordSealDeed } from './deeds.ts';
import { markMetaChanged } from './persistence-change.ts';

// Provenance stays private and belongs to the exact world and original rule event.
const SOURCES = new WeakMap<GameEvent, { world: WorldState; sectId: string; day: number; actorId: string; top: string[] }>();
const RECEIPT = '本宗封印已合力平息，你的累计出力列在前三。同门事迹默认匿名，可自行选择留名。';

/** Called only at the seal producer's unique resolution point. Each winner has
 * a real private event ID, so the existing owner-only name intent is reusable.
 * Readers never backfill historical resolutions or infer winners from prose.
 */
export function rememberSealDeedSources(world: WorldState, cfg: SectConfig, events: GameEvent[]): void {
  const st = peekSectSeal(world, cfg.id);
  if (sealPhaseOf(world, cfg.id) !== 'resolved' || st?.resolvedDay !== world.day || !st.top ||
    st.top.length > SEAL_RULES.topN || new Set(st.top).size !== st.top.length ||
    st.top.some(id => !(st.contrib[id]! > 0))) throw Error('invalid seal resolution source');
  for (const actorId of st.top) {
    const event: GameEvent = { t: 'good', text: RECEIPT, actor: actorId,
      audience: 'self', loc: cfg.departments.backhill, memo: true };
    SOURCES.set(event, { world, sectId: cfg.id, day: world.day, actorId, top: [...st.top] });
    events.push(event);
  }
}

/** Inside the action commit transaction, after IDs are appended, before save.
 * No player/name/AI lookup, reward, schema change or world-clock settlement.
 */
export function materializeSealDeeds(world: WorldState, events: readonly GameEvent[], ids: readonly number[]): number {
  if (events.length !== ids.length) throw Error('seal deed batch length mismatch');
  let added = 0;
  for (const [i, event] of events.entries()) {
    const source = SOURCES.get(event);
    if (!source) continue;
    const cfg = sectConfig(source.sectId), st = peekSectSeal(world, source.sectId);
    if (source.world !== world || !cfg || sealPhaseOf(world, source.sectId) !== 'resolved' ||
      st?.resolvedDay !== source.day || JSON.stringify(st.top) !== JSON.stringify(source.top) ||
      world.day !== source.day || event.presentation === true || event.t !== 'good' ||
      event.text !== RECEIPT || event.actor !== source.actorId || event.audience !== 'self' ||
      event.loc !== cfg.departments.backhill || event.memo !== true) throw Error('invalid committed seal deed source');
    const result = recordSealDeed(world.sectDeeds ?? [], { eventId: ids[i]!, worldDay: source.day,
      sectId: source.sectId, actorId: source.actorId }, world.day);
    if (!result.ok) throw Error('seal deed transaction rejected: ' + result.reason);
    if (result.added) { world.sectDeeds = result.ledger; markMetaChanged(world, 'sectDeeds'); added++; }
  }
  return added;
}
