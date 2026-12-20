/** Pure rules only. Inputs must come from authoritative state inside the eventual transaction. */
import { parseCultivationStage, type CultivationStage } from './stage.ts';

export interface FoundationPolicy {
  /** Versioned rule configuration, never supplied by the action payload. */
  revision: string;
  cultivationRequired: number;
  materials: readonly { itemId: string; quantity: number }[];
}
export type FoundationBlocker = 'not_alive' | 'busy' | 'wrong_location';
export interface FoundationPreparation {
  stage: unknown;
  cultivation: number;
  inventory: Readonly<Record<string, number>>;
  /** Authoritative action guards; this evaluator does not grant location/identity access. */
  blockers: readonly FoundationBlocker[];
}
export type FoundationReadiness =
  | { ready: false; reason: 'invalid_policy' | 'invalid_state' | 'requires_qi_nine' }
  | { ready: false; reason: 'blocked'; blockers: readonly FoundationBlocker[] }
  | { ready: false; reason: 'preparation_incomplete'; cultivationMissing: number; materialsMissing: readonly { itemId: string; quantity: number }[] }
  | { ready: true; policyRevision: string; target: CultivationStage; costs: readonly { itemId: string; quantity: number }[] };

/** No probability, retries, consumption, stat rewards or persistence. A ready result is not a receipt. */
export function foundationReadiness(state: FoundationPreparation, policy: FoundationPolicy): FoundationReadiness {
  const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!policy.revision.trim() || !integer(policy.cultivationRequired) || policy.cultivationRequired === 0 ||
      policy.materials.length === 0 || new Set(policy.materials.map(m => m.itemId)).size !== policy.materials.length ||
      policy.materials.some(m => !m.itemId.trim() || !integer(m.quantity) || m.quantity === 0)) {
    return { ready: false, reason: 'invalid_policy' };
  }
  const stage = parseCultivationStage(state.stage);
  if (!stage || !integer(state.cultivation) || state.blockers.some(b => !['not_alive', 'busy', 'wrong_location'].includes(b))) {
    return { ready: false, reason: 'invalid_state' };
  }
  if (stage.realmId !== 'qi' || stage.layer !== 9) return { ready: false, reason: 'requires_qi_nine' };
  if (state.blockers.length) return { ready: false, reason: 'blocked', blockers: Object.freeze([...new Set(state.blockers)]) };
  const materialsMissing: { itemId: string; quantity: number }[] = [];
  for (const material of policy.materials) {
    const held = Object.hasOwn(state.inventory, material.itemId) ? state.inventory[material.itemId] : 0;
    if (!integer(held)) return { ready: false, reason: 'invalid_state' };
    if (held < material.quantity) materialsMissing.push({ itemId: material.itemId, quantity: material.quantity - held });
  }
  const cultivationMissing = Math.max(0, policy.cultivationRequired - state.cultivation);
  if (cultivationMissing || materialsMissing.length) return { ready: false, reason: 'preparation_incomplete', cultivationMissing, materialsMissing };
  return {
    ready: true, policyRevision: policy.revision,
    target: Object.freeze({ version: 1, realmId: 'foundation', layer: 1 }),
    costs: Object.freeze(policy.materials.map(m => Object.freeze({ ...m })))
  };
}
