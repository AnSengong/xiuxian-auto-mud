import type { Action, GameState } from '../types.ts';

export const PARTY_ACTIONS = ['party_create', 'party_invite', 'party_accept', 'party_decline', 'party_revoke', 'party_leave', 'party_dismiss', 'party_disband'] as const;
export type PartyActionKind = typeof PARTY_ACTIONS[number];
export interface PartyPlan {
  kind: PartyActionKind;
  actorId: string;
  requestId: string;
  partyId?: string;
  expectedRevision: number;
  inviteId?: string;
  targetKind?: 'player' | 'npc';
  targetId?: string;
  npcId?: string;
}
export function partyIdValid(v: unknown): v is string {
  return typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
}
export function isPartyAction(type: string): type is PartyActionKind {
  return (PARTY_ACTIONS as readonly string[]).includes(type);
}
export function partyActionPlan(state: GameState, action: Action): { ok: true; plan: PartyPlan } | { ok: false; error: string } {
  const bad = (error = 'bad_request'): { ok: false; error: string } => ({ ok: false, error });
  if (!isPartyAction(action.type) || state.partyContext?.ownerId !== state.player.id) return bad('party_unavailable');
  // Parse intent only. The transaction checks replay before current switch/busy gates.
  if (typeof action.text !== 'string' || action.text.length > 1024) return bad();
  let v: Record<string, unknown>;
  try { v = JSON.parse(action.text); } catch { return bad(); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return bad();
  const fields: string[] = ['owner', 'requestId', 'expectedRevision'];
  if (action.type !== 'party_create') fields.push('partyId');
  if (['party_accept', 'party_decline', 'party_revoke'].includes(action.type)) fields.push('inviteId');
  if (action.type === 'party_invite') fields.push('targetKind', 'targetId');
  if (action.type === 'party_dismiss') fields.push('npcId');
  if (Object.keys(v).sort().join(',') !== fields.sort().join(',')) return bad();
  if (v.owner !== state.player.id) return bad('wrong_actor');
  if (!Number.isSafeInteger(v.expectedRevision) || (v.expectedRevision as number) < 0 || (action.type === 'party_create' && v.expectedRevision !== 0)) return bad();
  for (const key of fields.filter(k => k !== 'owner' && k !== 'expectedRevision' && k !== 'targetKind')) if (!partyIdValid(v[key])) return bad();
  if (action.type === 'party_invite' && v.targetKind !== 'npc' && v.targetKind !== 'player') return bad();
  const plan: PartyPlan = { kind: action.type, actorId: state.player.id, requestId: v.requestId as string, expectedRevision: v.expectedRevision as number };
  for (const key of ['partyId', 'inviteId', 'targetKind', 'targetId', 'npcId'] as const) if (v[key] !== undefined) Object.assign(plan, { [key]: v[key] });
  return { ok: true, plan };
}
