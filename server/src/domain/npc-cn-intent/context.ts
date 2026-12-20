import type { Action, GameState, Player, WorldState } from '../types.ts';
import { INTENT_POLICY } from './catalog.ts';
import type { Recognition, ShortContext } from './recognize.ts';

interface ContextRecord extends ShortContext { world: WorldState; npc: string; loc: string; revision: string; tick: number; now?: number }
// Repository reads produce a fresh Player object on every HTTP request.
// Stable player IDs within one World provide continuity; worlds and restarts stay isolated.
const ledgers = new WeakMap<WorldState, Map<string, ContextRecord>>();
const MAX_CONTEXTS = 1024;
function ledger(s: GameState): Map<string, ContextRecord> {
  let records = ledgers.get(s.world);
  if (!records) { records = new Map(); ledgers.set(s.world, records); }
  return records;
}
const hints = new WeakMap<Player, { npc: string; text: string; revision: string; result: Recognition }>();
export function contextFor(s: GameState, npc: string, revision: string): ShortContext | undefined {
  const contexts = ledger(s), c = contexts.get(s.player.id);
  if (!c) return;
  if (c.world !== s.world || c.npc !== npc || c.loc !== s.player.loc || c.revision !== revision ||
    s.world.tick < c.tick || s.world.tick - c.tick > INTENT_POLICY.contextTicks ||
    (s.now !== undefined && c.now !== undefined && (s.now < c.now || s.now - c.now > INTENT_POLICY.contextMs))) {
    contexts.delete(s.player.id); return;
  }
  return c;
}
export function rememberIntent(s: GameState, npc: string, revision: string, result: Recognition): void {
  const contexts = ledger(s);
  contexts.delete(s.player.id);
  if (result.kind === 'none' || result.kind === 'decline') return;
  if (contexts.size >= MAX_CONTEXTS) contexts.delete(contexts.keys().next().value!);
  contexts.set(s.player.id, { world: s.world, npc, loc: s.player.loc, revision, tick: s.world.tick, now: s.now,
    ...(result.kind === 'match' ? { intent: result.intent, medicine: result.medicine }
      : { choices: [...result.choices], medicine: result.choices.includes('medicine') ? result.medicine : undefined }) });
}
/** Moving/acting breaks the short exchange; a refresh/look does not. Nothing is persisted. */
export function observeIntentAction(s: GameState, action: Action): void {
  const contexts = ledger(s), c = contexts.get(s.player.id);
  if ((action.type !== 'talk' && action.type !== 'look') ||
    (action.type === 'talk' && (action.name || c?.npc !== action.id))) contexts.delete(s.player.id);
}
export function clearIntentContext(s: GameState): void { ledger(s).delete(s.player.id); }
/** Synchronous handoff around the existing Action Gateway. Never exposed as an HTTP field. */
export function withIntentHint<T>(p: Player, npc: string, text: string, revision: string, result: Recognition, run: () => T): T {
  hints.set(p, { npc, text, revision, result });
  try { return run(); } finally { hints.delete(p); }
}
export function intentHint(p: Player, npc: string, text: string, revision: string): Recognition | undefined {
  const h = hints.get(p); return h?.npc === npc && h.text === text && h.revision === revision ? h.result : undefined;
}
