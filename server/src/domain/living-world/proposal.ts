import type { FactRef } from '../types.ts';
import type { LwResult, PlanningRequest, StructuredProposal, ValidatedChoice } from './contracts.ts';

function parse(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  if (raw.length > 4096) throw new Error('oversized');
  const parsed: unknown = JSON.parse(raw);
  // JSON.parse silently overwrites duplicate keys; the schema must reject them instead.
  const tokens = raw.match(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g) ?? [];
  let depth = 0;
  const keys = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (depth === 1 && token.startsWith('"') && tokens[i + 1] === ':') {
      const key = JSON.parse(token) as string;
      if (keys.has(key)) throw new Error('duplicate key');
      keys.add(key);
    }
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
  }
  return parsed;
}

export function validateProposal(raw: unknown, request: PlanningRequest): LwResult<ValidatedChoice> {
  try {
    const value = parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return { ok: false, reason: 'invalid_output' };
    const keys = Reflect.ownKeys(value);
    const fields = Object.getOwnPropertyDescriptors(value);
    if (keys.some(key => typeof key !== 'string' || !('value' in fields[key]!))) return { ok: false, reason: 'invalid_output' };
    if (keys.length === 1 && fields.decision?.value === 'stay') return { ok: true, value: { kind: 'stay', reason: 'model_stay' } };
    if (keys.length !== 2 || !fields.intentType || !fields.targetLocation) return { ok: false, reason: 'invalid_output' };
    if (fields.intentType.value !== 'move_to') return { ok: false, reason: 'action_not_allowed' };
    const target = fields.targetLocation.value as unknown;
    if (typeof target !== 'string' || target === request.actorAt
      || !request.allowedMoves.some(m => m.targetLocation === target)) return { ok: false, reason: 'target_not_allowed' };
    const refs: FactRef[] = [];
    for (const fact of request.knownFacts) {
      if (!refs.some(ref => ref.kind === fact.ref.kind && ref.id === fact.ref.id)) {
        const ref: FactRef = fact.ref.kind === 'event' ? { kind: 'event', id: fact.ref.id }
          : { kind: 'canon', id: fact.ref.id };
        refs.push(Object.freeze(ref));
      }
    }
    if (!refs.some(ref => ref.kind === 'event' && ref.id === request.triggerEventId)) return { ok: false, reason: 'unknown_fact' };
    const proposal: StructuredProposal = Object.freeze({ requestId: request.requestId,
      basedOnStateHash: request.relevantStateHash,
      selected: Object.freeze({ intentType: 'move_to' as const, targetLocation: target }),
      basedOnFactRefs: Object.freeze(refs) });
    return { ok: true, value: { kind: 'proposal', proposal } };
  } catch { return { ok: false, reason: 'invalid_output' }; }
}
