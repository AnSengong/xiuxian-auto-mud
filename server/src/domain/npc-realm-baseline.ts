/** One-time baseline adoption. No clock, rewards, events, AI calls or automatic growth. */
import type { NpcDef, WorldState } from './types.ts';
import { markMetaChanged, markNpcChanged } from './persistence-change.ts';
import { SECTS } from './data/sects.ts';
import { CHAPTER2_REGION_CAST } from './data/ch2-cast-bindings.ts';

export const NPC_REALM_BASELINES_KEY = 'npc_realm_baselines';
export interface NpcRealmAdoption {
  version: 1;
  base: number;
  previousBase: number;
  previousRealm: number | null;
  identityRealm0: number;
  origin: 'fresh' | 'legacy';
  /** Historical slot stays occupied even after future fortune eligibility is removed. */
  fortuneHolder: boolean;
}
export type NpcRealmAdoptions = Record<string, NpcRealmAdoption>;
const rank = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;

/** Bad/version-mismatched journals must not look like an unmigrated save and grant progress twice. */
export function parseNpcRealmAdoptions(raw: string | undefined): NpcRealmAdoptions | undefined {
  if (raw === undefined) return undefined;
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { throw Error('npc_realm_baselines_invalid'); }
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw Error('npc_realm_baselines_invalid');
  const out: NpcRealmAdoptions = {};
  for (const [id, value] of Object.entries(rows)) {
    const v = value as NpcRealmAdoption;
    if (!/^[a-z][a-z0-9_]*$/.test(id) || !v || typeof v !== 'object' || v.version !== 1 || !rank(v.base)
      || !rank(v.previousBase) || !(v.previousRealm === null || rank(v.previousRealm)) || !rank(v.identityRealm0)
      || !['fresh', 'legacy'].includes(v.origin) || typeof v.fortuneHolder !== 'boolean')
      throw Error('npc_realm_baselines_invalid:' + id);
    out[id] = { version: 1, base: v.base, previousBase: v.previousBase, previousRealm: v.previousRealm,
      identityRealm0: v.identityRealm0, origin: v.origin, fortuneHolder: v.fortuneHolder };
  }
  return out;
}

/** Author enumeration injected by store/repository; no dependency cycle with the registry. */
export function adoptNpcRealmBaselines(w: WorldState, definitions: Readonly<Record<string, NpcDef>>,
  legacyIds: ReadonlySet<string> = new Set(), trackChanges = true): void {
  for (const [id, def] of Object.entries(definitions)) {
    const profile = def.realmBaseline, st = w.npc[id];
    if (!profile || !st) continue;
    const base = def.realm0;
    if (!rank(base) || !rank(profile.previousRealm0) || profile.version !== 1) throw Error('npc_realm_profile_invalid:' + id);
    const existing = w.npcRealmBaselines?.[id];
    if (existing) {
      if (existing.version !== profile.version || existing.base !== base) throw Error('npc_realm_migration_required:' + id);
      continue;
    }
    const legacy = legacyIds.has(id), oldBase = w.npcDefs?.[id]?.identity.realm0 ?? profile.previousRealm0;
    if (!rank(oldBase)) throw Error('npc_realm_identity_invalid:' + id);
    const raw = st.realm === undefined ? null : st.realm;
    if (raw !== null && !rank(raw)) throw Error('npc_realm_current_invalid:' + id);
    const gain = legacy ? Math.max(0, (raw ?? oldBase) - oldBase) : 0;
    const taleHolder = Object.values(w.fortuneTales ?? {}).some(t => t.npcId === id);
    w.npcRealmBaselines ??= {};
    w.npcRealmBaselines[id] = { version: 1, base, previousBase: oldBase, previousRealm: raw,
      identityRealm0: w.npcDefs?.[id]?.identity.realm0 ?? (legacy ? oldBase : base),
      origin: legacy ? 'legacy' : 'fresh', fortuneHolder: taleHolder || (legacy && gain > 0) };
    if (legacy) {
      // Rebase the already-realized gain, including exceptional saves above today's cap. Never clamp it away.
      st.realm = Math.max(raw ?? 0, base + gain);
      if (trackChanges) markNpcChanged(w, id);
    }
    if (trackChanges) markMetaChanged(w, 'npcRealmBaselines');
  }
}

/** Data conflicts grant no growth permission. Configured identities must have one owning sect. */
export function hasUniqueRealmOwner(npcId: string, sects: Readonly<Record<string, {
  roles: Record<string, string>; peers?: readonly { npcId: string }[];
  publicCast?: readonly { npcId: string }[]; mentors?: {members:readonly {npcId:string}[]};
  npcs: Readonly<Record<string, NpcDef>>;
}>>): boolean {
  let bindings = CHAPTER2_REGION_CAST.filter(b => b.npcId === npcId).length;
  // Stale copied references without a definition do not establish ownership. Multiple roles
  // within one sect may refer to the same person; the definition has one intrinsic baseline.
  for (const s of Object.values(sects)) if (s.npcs[npcId]?.key === npcId &&
    (Object.values(s.roles).includes(npcId) || s.peers?.some(p => p.npcId === npcId)
      || s.publicCast?.some(p => p.npcId === npcId)||s.mentors?.members.some(p=>p.npcId===npcId))) bindings++;
  return bindings <= 1;
}

/** Production configuration gate. Domain fixtures can still inspect/refuse ambiguous bindings
 * without stopping an unrelated rule query; fortune also checks ownership on every attempt. */
export function validateNpcRealmConfiguration(definitions: Readonly<Record<string, NpcDef>>): void {
  for (const [id, def] of Object.entries(definitions)) if (def.realmBaseline && !hasUniqueRealmOwner(id, SECTS))
    throw Error('npc_realm_owner_conflict:' + id);
}
