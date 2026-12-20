import type { WorldState } from '../types.ts';

// Read-only projection rebuilt by Runtime from the durable occupancy table.
// This is deliberately separate from escort consent and never grants it.
const reserved = new WeakMap<WorldState, ReadonlySet<string>>();
export function syncPartyReservations(world: WorldState, npcIds: readonly string[]): void {
  reserved.set(world, new Set(npcIds));
}
export function partyNpcReserved(world: WorldState, npcId: string): boolean {
  return reserved.get(world)?.has(npcId) ?? false;
}
