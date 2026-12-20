/** Pure closed output and synchronous handoff; no model text, IO or gameplay settlement. */
import type { GameState, Player, WorldState } from './types.ts';
import type { LifeView } from './npc-life-layer.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';

export type ChatAdjudicationDecision = { decision: 'select'; id: string } | { decision: 'unknown' } | { decision: 'clarify' };
export interface ChatAdjudicationOption { readonly id: string; readonly kind: 'life_fact' | 'duty_consultation'; readonly text: string }

/** Reject extra keys, unknown IDs and duplicate JSON keys before accepting parsed model output. */
export function validateChatAdjudicationDecision(value: unknown, ids: readonly string[], raw?: string): ChatAdjudicationDecision | null {
  if (raw !== undefined) {
    if (raw.length > 512 || !/^\s*\{[\s\S]*\}\s*$/.test(raw)) return null;
    const keys = [...raw.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)].map(m => { try { return JSON.parse('"' + m[1] + '"'); } catch { return ''; } });
    if (new Set(keys).size !== keys.length) return null;
    try { if (JSON.stringify(JSON.parse(raw)) !== JSON.stringify(value)) return null; } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const row = value as Record<string, unknown>, keys = Object.keys(row).sort().join(',');
  if ((row.decision === 'unknown' || row.decision === 'clarify') && keys === 'decision') return { decision: row.decision };
  if (row.decision === 'select' && keys === 'decision,id' && typeof row.id === 'string'
    && /^C[0-5]$/.test(row.id) && ids.includes(row.id)) return { decision: 'select', id: row.id };
  return null;
}

export interface ChatAdjudicationReply { readonly line: string; readonly view?: LifeView }
interface Hint { world: WorldState; npc: string; loc: string; sect: string; reply: ChatAdjudicationReply }
const hints = new WeakMap<Player, Hint>();
const ruleFallbacks = new WeakMap<Player, { world: WorldState; npc: string }>();
const sect = (p: Player) => isSectMember(p) ? selectedSectId(p) : '';
export function withChatAdjudicationReply<T>(s: GameState, npc: string, reply: ChatAdjudicationReply, execute: () => T): T {
  hints.set(s.player, { world: s.world, npc, loc: s.player.loc, sect: sect(s.player), reply });
  try { return execute(); } finally { hints.delete(s.player); }
}
export function chatAdjudicationReplyFor(s: GameState, npc: string): ChatAdjudicationReply | undefined {
  const hint = hints.get(s.player);
  return hint?.world === s.world && hint.npc === npc && hint.loc === s.player.loc && hint.sect === sect(s.player) ? hint.reply : undefined;
}
/** A failed interpretation uses the original rule flow, without another expression request. */
export function withChatAdjudicationRuleFallback<T>(s: GameState, npc: string, execute: () => T): T {
  ruleFallbacks.set(s.player, { world: s.world, npc });
  try { return execute(); } finally { ruleFallbacks.delete(s.player); }
}
export function chatAdjudicationRuleFallback(s: GameState, npc: string): boolean {
  const h = ruleFallbacks.get(s.player); return h?.world === s.world && h.npc === npc;
}
