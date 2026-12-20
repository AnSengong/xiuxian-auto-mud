/** C2-09c: a read-only, closed projection of acquired story evidence, never AI grants. */
import type { Player } from './types.ts';
import { CHAPTER2_STORY_PACK as pack } from './data/chapter2-story-pack.ts';
import { sectConfig, DEFAULT_SECT_ID, type SectConfig, type SectRole } from './data/sects.ts';
import { selectedSectId, accountOf } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { parseStoryRecord } from './story-record.ts';
import { STORY_SOURCES } from './story-sources.ts';
import { staticNpcDef } from './npc-registry.ts';
import { LOCATIONS } from './world-data.ts';

export type StoryDisclosureId = 'garden_decline' | 'mine_decline' | 'pool_decline' | 'supply_link' | 'market_link' | 'blue_shoes';
export interface StoryDisclosure { readonly id: StoryDisclosureId; readonly sectId: string; readonly text: string }
// Adding a producer to the story pack alone never grants AI disclosure capability.
const SOURCES: Readonly<Record<string, StoryDisclosureId>> = Object.freeze({
  garden_samples: 'garden_decline', mine_samples: 'mine_decline', slow_training: 'pool_decline',
  old_map: 'supply_link', town_ledger: 'supply_link', mixed_cargo: 'market_link',
  family_letter: 'market_link', blue_shoe_sighting: 'blue_shoes'
});
function actorId(c: SectConfig, key: string): string | undefined {
  const a = c.story?.actors[key]; if (!a || !Object.hasOwn(pack.actors, key)) return;
  let ids: string[];
  if (a.kind === 'role') ids = [c.roles[a.key as SectRole]];
  else if (a.kind === 'peer') ids = (c.peers ?? []).filter(x => x.dutyGoal === a.key).map(x => x.npcId);
  else if (a.kind === 'cast') ids = (c.publicCast ?? []).filter(x => x.castKey === a.key).map(x => x.npcId);
  else if (a.kind === 'host') {
    const h = c.story?.hosts?.[a.key];
    // Region hosts may speak only the acquiring listener's scoped evidence, never all listeners' facts.
    return h && staticNpcDef(h.npcId) && Object.hasOwn(LOCATIONS, h.locationId)
      && (h.scope === 'region' || (h.scope === 'sect' && h.sectId === c.id)) ? h.npcId : undefined;
  } else ids = [a.key];
  return ids.length === 1 && ids[0] && Object.hasOwn(c.npcs, ids[0]) ? ids[0] : undefined;
}
export function storyDisclosuresFor(p: Player, npcId: string): readonly StoryDisclosure[] {
  const c = sectConfig(selectedSectId(p)), profile = c?.story;
  if (!c || !profile || !npcId || !isSectMember(p) || profile.packId !== pack.id || profile.packVersion !== pack.version) return [];
  if (accountOf(p, c.id).economy?.settlement?.stage !== 3 && !(c.id === DEFAULT_SECT_ID && p.quests.ch2 === 3)) return [];
  const record = parseStoryRecord(p.flags.chapter2?.story);
  if (!record || record.blocked || record.ownerId !== p.id) return [];
  const history = record.accounts[c.id]?.history; if (!history) return [];
  const result = new Map<StoryDisclosureId, StoryDisclosure>();
  for (const [eventId, factId] of Object.entries(SOURCES)) {
    if (!profile.events.includes(eventId) || !STORY_SOURCES[eventId]?.includes(factId)) continue;
    const e = pack.events.find(x => x.id === eventId), choice = e?.choices.find(x => x.id === history[eventId]);
    if (!e || !choice || !(choice.grants as readonly string[]).includes(factId)) continue;
    const speaker = actorId(c, e.actor);
    // The librarian independently knows the old-map purpose on the witnessed route only.
    const witness = eventId === 'old_map' && choice.id === 'elder' && actorId(c, 'librarian') === npcId;
    if (speaker !== npcId && !witness) continue;
    const fact = pack.facts[factId]; if (!fact || fact.scope !== 'personal') continue;
    result.set(factId, Object.freeze({ id: factId, sectId: c.id, text: fact.text }));
  }
  return Object.freeze([...result.values()]);
}

/** Topic detectors are conservative; an allowed reply must preserve a complete rule statement. */
export const STORY_DISCLOSURE_TOPICS: Readonly<Record<StoryDisclosureId, RegExp>> = Object.freeze({
  garden_decline: /山上药苗.*山下药草|药苗.*生长状况.*不同/,
  mine_decline: /灵矿新样.*灵性|新矿样.*灵性|矿样.*(?:灵性|旧样|淡)/,
  pool_decline: /洗剑池.*(?:变化|影响)/,
  supply_link: /封材.*(?:后山|维护|加固)/,
  market_link: /坊市.*收货.*宗门|收货.*宗门.*需求/,
  blue_shoes: /青布鞋|青鞋/
});
