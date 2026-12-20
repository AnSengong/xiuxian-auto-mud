/** Author text catalogue only. A vector never grants access to a fact. */
import { createHash } from 'node:crypto';
import { ALL_INTENTS } from '../../domain/npc-cn-intent/catalog.ts';
import { LIFE_CONTENT } from '../../domain/data/npc-life-content.ts';
import { NPC_LIFE_ARCS } from '../../domain/data/npc-life.ts';
import { SECTS } from '../../domain/data/sects.ts';
import { TOWN_LIFE_CAST, TOWN_LIFE_REVIEWED_ARCS } from '../../domain/data/npc-life-bindings.ts';
import { staticNpcDef } from '../../domain/npc-registry.ts';
import type { LifeContentBeat } from '../../domain/npc-life-schema.ts';
export const vectorKey = (text: string) => createHash('sha256').update(text).digest('hex');
export function authorVectorSource() {
  const texts = new Map<string, string>();
  const bindings: Array<{ scope: string; cast: Record<string, string>; names: Record<string, string>; reviewed: readonly string[] }> = [];
  const add = (text: string) => { if (text.trim()) texts.set(vectorKey(text), text); };
  const expand = (beat: Pick<LifeContentBeat, 'rumor' | 'line' | 'closeLine' | 'followupLine'>, rewrite: (s: string) => string) => {
    const rumor = rewrite(beat.rumor);
    // Observer / own current / close current / authored historical follow-up.
    add(rumor); add(rumor + ' ' + rewrite(beat.line));
    if (beat.closeLine) add(rumor + ' ' + rewrite(beat.closeLine));
    if (beat.followupLine) { const line = rewrite(beat.followupLine); add(line + ' ' + line); }
  };
  const identity = (s: string) => s;
  bindings.push({ scope: 'town', cast: { ...TOWN_LIFE_CAST }, names: {}, reviewed: TOWN_LIFE_REVIEWED_ARCS });
  for (const actor of Object.keys(TOWN_LIFE_CAST)) {
    for (const beat of NPC_LIFE_ARCS[actor] ?? []) expand(beat, identity);
    for (const arc of LIFE_CONTENT.arcs) if (arc.scope === 'town' && arc.actor === actor &&
      (!arc.reviewHold || TOWN_LIFE_REVIEWED_ARCS.includes(`${actor}/${arc.arc}`)))
      for (const beat of arc.beats) expand(beat, identity);
  }
  const used = new Set(Object.values(TOWN_LIFE_CAST));
  for (const sect of Object.values(SECTS)) {
    const cast = sect.life?.cast; if (!cast) continue;
    const ids = Object.values(cast);
    if (new Set(ids).size !== ids.length || ids.some(id => used.has(id) || !Object.hasOwn(sect.npcs, id))) continue;
    ids.forEach(id => used.add(id));
    const names = Object.fromEntries(Object.entries(cast).map(([actor, id]) =>
      [actor, staticNpcDef(id)?.name ?? sect.npcs[id]?.name ?? '']));
    const reviewed = sect.life?.reviewedArcs ?? TOWN_LIFE_REVIEWED_ARCS;
    bindings.push({ scope: sect.id, cast: { ...cast }, names, reviewed });
    const rewrite = (s: string) => {
      for (const [actor, actual] of Object.entries(names)) {
        const source = staticNpcDef(actor)?.name;
        if (source && actual && source !== actual) s = s.split(source).join(actual);
      }
      return s;
    };
    for (const arc of LIFE_CONTENT.arcs) if (arc.scope === 'sect' && Object.hasOwn(cast, arc.actor) &&
      (!arc.reviewHold || reviewed.includes(`${arc.actor}/${arc.arc}`)))
      for (const beat of arc.beats) expand(beat, rewrite);
  }
  const authors = [...texts].sort(([a], [b]) => a.localeCompare(b)).map(([key, text]) => ({ key, text }));
  const examples = ALL_INTENTS.flatMap(d => d.examples.map(text => ({ intent: d.id, text, key: vectorKey(text) })));
  const binding = { version: 1, bindings, authors: authors.map(x => x.key), examples: examples.map(({ intent, key }) => ({ intent, key })) };
  return { sha256: vectorKey(JSON.stringify(binding)), authors, examples, binding };
}
export type AuthorVectorSource = ReturnType<typeof authorVectorSource>;
