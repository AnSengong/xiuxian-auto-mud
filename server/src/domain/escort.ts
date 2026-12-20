/** C2-52d: journey is the durable authority; this projection only coordinates shared NPC writers.
 * Runtime rebuilds it from Repository-loaded journeys before actions/world ticks (including restart).
 * No NPC identity, death state, rewards, or extra persisted lease is introduced.
 */
import type { GameEvent, Player, PlayerQuest, WorldState } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { markNpcChanged } from './persistence-change.ts';
import { LOCATIONS } from './world-data.ts';
import { visitedRoute } from './travel.ts';

const travelers = new WeakMap<WorldState, Map<string, Player>>();
export function syncEscortTravelers(w: WorldState, players: readonly Player[]): void {
  travelers.set(w, new Map(players.map(p => [p.id, p])));
}
export function trackEscortTraveler(w: WorldState, p: Player): void {
  const map = travelers.get(w) ?? new Map<string, Player>();
  map.set(p.id, p); travelers.set(w, map);
}
export function openEscortQuest(w: WorldState, p: Player, q: PlayerQuest): boolean {
  return q.combination?.family === 'escort_meet' && q.combination.stage === 0
    && q.acceptedTick !== undefined && q.settledTick === undefined && q.expiredTick === undefined
    && q.closedTick === undefined && (q.expiresAt === undefined || q.expiresAt > w.tick);
}
export function escortOwners(w: WorldState, npcId: string): string[] {
  return [...(travelers.get(w)?.values() ?? [])].filter(p => {
    const e = p.flags.journey?.escort;
    return p.hp > 0 && e?.npcId === npcId && (!e.questId || (p.flags.questLog ?? [])
      .some(q => q.id === e.questId && openEscortQuest(w, p, q)));
  }).map(p => p.id);
}
export function isEscorted(w: WorldState, npcId: string): boolean {
  return escortOwners(w, npcId).length > 0;
}
/** Scripted core actors and temporary passers-by retain their existing location/lifecycle owner. */
export function escortable(w: WorldState, npcId: string): boolean {
  const def = npcDefOf(w, npcId);
  return !!def && !partyNpcReserved(w, npcId) && !def.anchored && def.tier !== 3 && def.persistence !== 'transient'
    && !!w.npc[npcId] && !w.npc[npcId]!.departed;
}
export function escortQuest(w: WorldState, p: Player, to: string): PlayerQuest | undefined {
  return p.flags.questLog?.find(q => !q.pledge && openEscortQuest(w, p, q) && q.combination!.targetId === to);
}
export function bindEscortQuest(q: PlayerQuest | undefined, npcId: string): void {
  if (q?.combination) q.combination.escort = { npcId, status: 'travelling' };
}
/** Minimal real UI entry: an accepted rendezvous can be upgraded while its issuer is here. */
export function escortOffersOf(w: WorldState, p: Player) {
  if (p.flags.journey || p.flags.battle || p.hp <= 0) return [];
  return (p.flags.questLog ?? []).filter(q => !q.pledge && openEscortQuest(w, p, q)
    && w.npc[q.issuerNpcId]?.loc === p.loc && escortable(w, q.issuerNpcId)
    && !isEscorted(w, q.issuerNpcId) && q.combination!.targetId !== p.loc
    && !!visitedRoute(p, q.combination!.targetId)).map(q => ({
      questId: q.id,
      label: '与' + npcDefOf(w, q.issuerNpcId)!.name + '同行至' + LOCATIONS[q.combination!.targetId]!.name,
      action: { type: 'escort_start' as const, id: q.issuerNpcId, name: q.combination!.targetId }
    }));
}
export function escortStillTogether(w: WorldState, p: Player): boolean {
  const e = p.flags.journey?.escort;
  if (!e) return true;
  const owners = escortOwners(w, e.npcId);
  return escortable(w, e.npcId) && w.npc[e.npcId]!.loc === p.loc && p.hp > 0
    && owners.length === 1 && owners[0] === p.id
    && (!e.questId || (p.flags.questLog ?? []).some(q => q.id === e.questId && openEscortQuest(w, p, q)));
}
export function moveEscort(w: WorldState, npcId: string, loc: string): void {
  const st = w.npc[npcId];
  if (!st || st.departed || st.loc === loc) return;
  st.loc = loc; st.moved++; markNpcChanged(w, npcId);
}
/** End at the last actual location. The ordinary schedule resumes; no teleport home or death write. */
export function finishEscort(w: WorldState, p: Player, events: GameEvent[], arrived: boolean): void {
  const j = p.flags.journey, e = j?.escort;
  if (!j || !e) return;
  const success = arrived && p.hp > 0 && p.loc === j.to && w.npc[e.npcId]?.loc === p.loc
    && !w.npc[e.npcId]?.departed;
  const q = p.flags.questLog?.find(q => q.id === e.questId);
  if (q?.combination?.escort) q.combination.escort.status = success ? 'arrived' : 'lost';
  events.push({ t: success ? 'good' : 'sys', text: success ? '同行的人已与你一起抵达目的地。' : '这一程护送中断，你与同行的人走散了。',
    loc: p.loc, actor: p.id, audience: 'self', npcId: e.npcId });
  delete p.flags.journey;
}
