/** Pure PGX permission query. Admission, stage, provider presence and prices are caller checks. */
import { hasPgxResource, parsePgxGrant, parsePgxIdentityAggregate, parsePgxSourceReceiptRef, resolveInstitution } from './sect-affiliation.ts';
import type { Capability, PgxGrant, PgxIdentityAggregate, PgxInstitutionRegistry, PgxSourceReceiptRef } from './sect-affiliation.ts';
export type { PgxSourceReceiptRef } from './sect-affiliation.ts';

export interface PgxAccessContext {
  worldId: string; ownerId: string; nowUtc: number; registry: PgxInstitutionRegistry;
  identities: readonly unknown[]; grants: readonly unknown[]; sourceReceiptRefs: readonly PgxSourceReceiptRef[];
}
export type PgxAccess =
  | { allowed: true; grantId: string; grantRevision: number; sourceReceiptId: string }
  | { allowed: false; code: 'unknown_target' | 'invalid_identity' | 'missing_grant' | 'ended_grant' | 'scope_denied' };
const denied = (code: Extract<PgxAccess, { allowed: false }>['code']): PgxAccess => ({ allowed: false, code });

// Keys are only parsePgxGrant's own normalized frozen result and a program from
// resolveInstitution's validated frozen registry. This memo stores the pure
// scope-subset relation, never an owner/world/time/source/revision decision.
const programScopeSubsets = new WeakMap<PgxGrant, WeakMap<object, boolean>>();
function scopesFitProgram(grant: PgxGrant, program: { scopes: readonly { capability: Capability; resourceId: string }[] }): boolean {
  let programs = programScopeSubsets.get(grant);
  if (!programs) { programs = new WeakMap(); programScopeSubsets.set(grant, programs); }
  const prior = programs.get(program);
  if (prior !== undefined) return prior;
  const fits = grant.scopes.every(scope => program.scopes.some(allowed => allowed.capability === scope.capability && allowed.resourceId === scope.resourceId));
  programs.set(program, fits);
  return fits;
}


/**
 * Caller supplies the authenticated owner's complete active identity/grant snapshot and verified
 * repository evidence, not client-provided IDs. A parent/branch relationship grants no permissions.
 * Nothing here mutates the original formal sect, mentor, identity, learned content or world.
 */
export function resolvePgxAccess(ctx: PgxAccessContext, institutionId: string, capability: Capability, resourceId: string,
  expected?: { grantId: string; grantRevision: number }): PgxAccess {
  try {
    if (!ctx || !hasPgxResource(ctx.registry, institutionId, capability, resourceId)) return denied('unknown_target');
    if (typeof ctx.worldId !== 'string' || !ctx.worldId || typeof ctx.ownerId !== 'string' || !ctx.ownerId
      || !Number.isSafeInteger(ctx.nowUtc) || ctx.nowUtc < 0 || !Array.isArray(ctx.identities)
      || !Array.isArray(ctx.grants) || !Array.isArray(ctx.sourceReceiptRefs)) return denied('invalid_identity');
    if (expected) {
      const d = Object.getOwnPropertyDescriptors(expected);
      if (Reflect.ownKeys(expected).length !== 2 || !d.grantId || !d.grantRevision
        || !('value' in d.grantId) || !('value' in d.grantRevision)
        || typeof d.grantId.value !== 'string' || typeof d.grantRevision.value !== 'number'
        || !Number.isSafeInteger(d.grantRevision.value) || d.grantRevision.value < 0)
        return denied('invalid_identity');
    }
    const identities = new Map<string, PgxIdentityAggregate>();
    for (const raw of ctx.identities) {
      const parsed = parsePgxIdentityAggregate(raw); if (!parsed.ok) return denied('invalid_identity');
      const i = parsed.value;
      if (i.worldId !== ctx.worldId || i.ownerId !== ctx.ownerId || identities.has(i.institutionId)
        || !resolveInstitution(ctx.registry, i.institutionId)) return denied('invalid_identity');
      identities.set(i.institutionId, i);
    }
    const sources = new Map<string, PgxSourceReceiptRef>();
    for (const raw of ctx.sourceReceiptRefs) {
      const parsed = parsePgxSourceReceiptRef(raw); if (!parsed.ok) return denied('invalid_identity');
      const s = parsed.value;
      if (s.worldId !== ctx.worldId || s.ownerId !== ctx.ownerId || sources.has(s.id)
        || (s.institutionId !== undefined && !resolveInstitution(ctx.registry, s.institutionId))) return denied('invalid_identity');
      sources.set(s.id, s);
    }
    const grants: PgxGrant[] = [], ids = new Set<string>(), programs = new Set<string>(); let primaryCount = 0;
    for (const raw of ctx.grants) {
      const parsed = parsePgxGrant(raw); if (!parsed.ok) return denied('invalid_identity');
      const g = parsed.value, i = identities.get(g.institutionId), config = resolveInstitution(ctx.registry, g.institutionId);
      const program = config?.programs.find(p => p.id === g.programId), key = g.institutionId + '\0' + g.programId + '\0' + g.kind;
      if (g.worldId !== ctx.worldId || g.ownerId !== ctx.ownerId || ids.has(g.id) || programs.has(key)
        || !i || i.sealed || g.revision > i.revision || g.issuedAtUtc > ctx.nowUtc
        || (g.endedAtUtc !== null && g.endedAtUtc > ctx.nowUtc)
        || !program || g.kind !== program.kind || g.primaryStudy !== program.primaryStudy
        || !scopesFitProgram(g, program))
        return denied('invalid_identity');
      ids.add(g.id); programs.add(key);
      if (g.status === 'active') {
        const source = sources.get(g.sourceReceiptId);
        if (!source || source.sealed || (source.institutionId !== undefined && source.institutionId !== g.institutionId))
          return denied('invalid_identity');
        if (g.primaryStudy && ++primaryCount > 1) return denied('invalid_identity');
      }
      grants.push(g);
    }
    if (identities.get(institutionId)?.sealed) return denied('invalid_identity');
    const matching = grants.filter(g => g.institutionId === institutionId);
    if (expected && !matching.some(g => g.id === expected.grantId && g.revision === expected.grantRevision)) return denied('invalid_identity');
    const scoped = matching.filter(g => (!expected || g.id === expected.grantId)
      && g.scopes.some(s => s.capability === capability && s.resourceId === resourceId));
    // Stable selection makes an eligibility snapshot reproducible regardless of repository row order.
    const active = scoped.filter(g => g.status === 'active').sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)[0];
    if (active) return { allowed: true, grantId: active.id, grantRevision: active.revision, sourceReceiptId: active.sourceReceiptId };
    if (scoped.some(g => g.status === 'ended')) return denied('ended_grant');
    return denied(matching.length ? 'scope_denied' : 'missing_grant');
  } catch { return denied('invalid_identity'); }
}
