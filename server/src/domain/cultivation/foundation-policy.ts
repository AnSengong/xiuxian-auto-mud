import type { FoundationPolicy } from './foundation-preparation.ts';

export interface FoundationItem { readonly name: string }
export type FoundationCatalogue = Readonly<Record<string, FoundationItem>>;
export type FoundationPolicyResult = { ok: true; policy: FoundationPolicy } |
  { ok: false; reason: 'invalid_recipe' | 'invalid_cultivation_requirement' | 'unknown_material' };

function fields(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const own = Object.getOwnPropertyDescriptors(raw);
  if (Reflect.ownKeys(raw).length !== Object.keys(own).length || Object.values(own).some(d => !('value' in d))) return undefined;
  return Object.fromEntries(Object.entries(own).map(([key, d]) => [key, d.value]));
}

/** Configuration has no fallback recipe. Missing or invalid settings cannot enable a free breakthrough. */
export function compileFoundationPolicy(raw: unknown, cultivationRequired: unknown, catalogue: FoundationCatalogue): FoundationPolicyResult {
  if (typeof cultivationRequired !== 'number' || !Number.isSafeInteger(cultivationRequired) || cultivationRequired <= 0) {
    return { ok: false, reason: 'invalid_cultivation_requirement' };
  }
  const recipe = fields(raw);
  if (!recipe || Object.keys(recipe).sort().join(',') !== 'materials,revision' ||
      typeof recipe.revision !== 'string' || !recipe.revision.trim() || !Array.isArray(recipe.materials) || !recipe.materials.length) {
    return { ok: false, reason: 'invalid_recipe' };
  }
  const seen = new Set<string>(), materials: { itemId: string; quantity: number }[] = [];
  for (const rawMaterial of recipe.materials) {
    const m = fields(rawMaterial);
    if (!m || Object.keys(m).sort().join(',') !== 'itemId,quantity' || typeof m.itemId !== 'string' || !m.itemId.trim() ||
        typeof m.quantity !== 'number' || !Number.isSafeInteger(m.quantity) || m.quantity <= 0 || seen.has(m.itemId)) {
      return { ok: false, reason: 'invalid_recipe' };
    }
    if (!Object.hasOwn(catalogue, m.itemId) || typeof catalogue[m.itemId]?.name !== 'string' || !catalogue[m.itemId].name.trim()) {
      return { ok: false, reason: 'unknown_material' };
    }
    seen.add(m.itemId);
    materials.push(Object.freeze({ itemId: m.itemId, quantity: m.quantity }));
  }
  return { ok: true, policy: Object.freeze({ revision: recipe.revision, cultivationRequired, materials: Object.freeze(materials) }) };
}
