/** PGX institution authority and wire parsing. Pure: no world, player, clock or IO imports. */
export type PgxInstitutionId = string;
export type PgxStageReq = { realm: 'golden' | 'nascent' | 'spirit'; layer: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 };
export type PgxRole = 'officer' | 'gardener' | 'miner' | 'forger' | 'pillVendor' | 'lecturer' | 'librarian';
export type PgxDepartment = 'office' | 'garden' | 'mine' | 'training' | 'forge' | 'pills' | 'teaching' | 'library'
  | 'quarters' | 'archive' | 'discipline' | 'hall' | 'backhill' | 'cliff' | 'forbidden' | 'chores' | 'canteen' | 'arena';
export type Capability = 'enter' | 'study' | 'commission' | 'exchange' | 'craft' | 'dungeon' | 'compete';
export type GrantScope = { capability: Capability; resourceId: string };
export type PgxGrantKind = 'visitor' | 'study' | 'commission' | 'guest' | 'inheritance';
export interface PgxInstitutionConfig {
  version: 1; id: PgxInstitutionId; kind: 'branch' | 'head' | 'hidden_sect' | 'hidden_family';
  lineageId: string; parentInstitutionId: PgxInstitutionId | null; formalSectId: string | null;
  revealReq: PgxStageReq | null; departments: Partial<Record<PgxDepartment, string>>;
  roles: Partial<Record<PgxRole, string>>; programs: readonly PgxProgramConfig[];
}
export interface PgxProgramConfig {
  id: string; kind: PgxGrantKind; requirement: PgxStageReq;
  issuer: { role: PgxRole; department: PgxDepartment }; scopes: readonly GrantScope[];
  primaryStudy: boolean; rewardPolicyId: string;
}
export interface PgxGrant {
  version: 1; id: string; worldId: string; ownerId: string; institutionId: PgxInstitutionId;
  programId: string; kind: PgxGrantKind; status: 'active' | 'ended'; revision: number;
  sourceReceiptId: string; issuedAtUtc: number; endedAtUtc: number | null;
  primaryStudy: boolean; scopes: readonly GrantScope[];
}
export interface PgxIdentityAggregate {
  version: 1; worldId: string; ownerId: string; institutionId: PgxInstitutionId; revision: number; sealed: boolean;
}
export interface PgxInstitutionAccount {
  version: 1; worldId: string; ownerId: string; institutionId: string; revision: number; available: number; total: number;
}
export interface PgxAccountEntry {
  version: 1; id: string; worldId: string; ownerId: string; institutionId: string;
  operation: 'grant' | 'spend'; source: 'program' | 'exchange' | 'craft' | 'competition' | 'incident';
  sourceReceiptId: string; businessKey: string; amount: number;
  beforeAvailable: number; afterAvailable: number; beforeTotal: number; afterTotal: number;
}
export interface PgxRequestBase { version: 1; requestId: string; expectedRevision: number }
export type IdentityOperation = 'referral_begin' | 'lineage_read' | 'referral_prove' | 'referral_issue'
  | 'arrival_register' | 'assessment_begin' | 'assessment_settle' | 'study_begin' | 'study_complete'
  | 'commission_begin' | 'commission_settle' | 'return_report' | 'chapter_support' | 'program_leave' | 'recover' | 'homecoming' | 'craft_make' | 'study_reissue';
export interface PgxIdentityRequest extends PgxRequestBase {
  kind: 'identity'; institutionId: string; operation: IdentityOperation;
  resourceId: string | null; sourceReceiptId: string | null; choiceId: string | null;
}
export interface PgxReceipt {
  version: 1; id: string; worldId: string; ownerId: string;
  kind: 'identity' | 'fortune' | 'competition' | 'incident'; targetId: string;
  requestId: string; requestDigest: string; revisionBefore: number; revisionAfter: number;
  businessKey: string; committedAtUtc: number; worldEventIds: readonly number[];
  effectRefs: readonly { kind: 'grant' | 'account' | 'item' | 'story_fact'; id: string }[];
}
/** Repository-produced evidence reference; structural validity does not prove database authenticity. */
export interface PgxSourceReceiptRef {
  id: string; worldId: string; ownerId: string; institutionId?: string; sealed?: boolean;
}
export type PgxParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };
export interface PgxResourceBinding extends GrantScope { institutionId: string }
export interface PgxRegistryCatalog {
  locationIds: readonly string[]; npcIds: readonly string[]; formalSectIds: readonly string[];
  rewardPolicyIds: readonly string[]; resources: readonly PgxResourceBinding[];
}
export interface PgxInstitutionRegistry {
  readonly version: 1;
  readonly institutions: Readonly<Record<string, PgxInstitutionConfig>>;
  readonly resources: readonly PgxResourceBinding[];
}

const ROLES: readonly PgxRole[] = ['officer', 'gardener', 'miner', 'forger', 'pillVendor', 'lecturer', 'librarian'];
const DEPARTMENTS: readonly PgxDepartment[] = ['office', 'garden', 'mine', 'training', 'forge', 'pills', 'teaching', 'library',
  'quarters', 'archive', 'discipline', 'hall', 'backhill', 'cliff', 'forbidden', 'chores', 'canteen', 'arena'];
const CAPS: readonly Capability[] = ['enter', 'study', 'commission', 'exchange', 'craft', 'dungeon', 'compete'];
const KINDS: readonly PgxGrantKind[] = ['visitor', 'study', 'commission', 'guest', 'inheritance'];
const OPERATIONS: readonly IdentityOperation[] = ['referral_begin', 'lineage_read', 'referral_prove', 'referral_issue',
  'arrival_register', 'assessment_begin', 'assessment_settle', 'study_begin', 'study_complete', 'commission_begin',
  'commission_settle', 'return_report', 'chapter_support', 'program_leave', 'recover', 'homecoming', 'craft_make', 'study_reissue'];
const registries = new WeakSet<object>();
const own = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);
function demand(condition: unknown, reason: string): asserts condition { if (!condition) throw new Error(reason); }
function read<T>(fn: () => T): PgxParseResult<T> {
  try { return { ok: true, value: fn() }; }
  catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'invalid_shape' }; }
}
/** Never execute an input getter; reject inherited/custom prototypes and symbol keys. */
function record(raw: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  demand(raw && typeof raw === 'object' && !Array.isArray(raw), 'invalid_shape');
  const proto = Object.getPrototypeOf(raw);
  demand(proto === Object.prototype || proto === null, 'invalid_prototype');
  const names = Reflect.ownKeys(raw), fields = Object.getOwnPropertyDescriptors(raw);
  demand(names.every(k => typeof k === 'string' && (keys.includes(k) || optional.includes(k))), 'unknown_field');
  demand(keys.every(k => own(fields, k)), 'missing_field');
  const result = Object.create(null) as Record<string, unknown>;
  for (const name of names) {
    const f = fields[name as string]!;
    demand('value' in f && f.enumerable, 'invalid_descriptor'); result[name as string] = f.value;
  }
  return result;
}
function list(raw: unknown, max = Number.MAX_SAFE_INTEGER): unknown[] {
  demand(Array.isArray(raw) && raw.length <= max, 'invalid_array');
  demand(Object.getPrototypeOf(raw) === Array.prototype, 'invalid_array_prototype');
  const names = Reflect.ownKeys(raw), fields = Object.getOwnPropertyDescriptors(raw);
  demand(names.length === raw.length + 1 && names.includes('length'), 'invalid_array');
  const result: unknown[] = [];
  for (let i = 0; i < raw.length; i++) {
    const f = fields[String(i)]; demand(f && 'value' in f && f.enumerable, 'invalid_array'); result.push(f.value);
  }
  return result;
}
function id(raw: unknown): string {
  demand(typeof raw === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(raw)
    && !['__proto__', 'prototype', 'constructor'].includes(raw), 'invalid_id'); return raw;
}
function institutionId(raw: unknown): string {
  const v = id(raw); demand(/^[a-z][a-z0-9_]{0,63}$/.test(v), 'invalid_institution_id'); return v;
}
function integer(raw: unknown): number {
  demand(typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0, 'invalid_integer'); return raw;
}
function bool(raw: unknown): boolean { demand(typeof raw === 'boolean', 'invalid_boolean'); return raw; }
function version(raw: unknown): 1 { demand(raw === 1, 'unsupported_version'); return 1; }
function choice<T extends string>(raw: unknown, allowed: readonly T[]): T {
  demand(typeof raw === 'string' && allowed.includes(raw as T), 'unknown_value'); return raw as T;
}
function nullableId(raw: unknown): string | null { return raw === null ? null : id(raw); }
function requestId(raw: unknown): string {
  demand(typeof raw === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(raw), 'invalid_request_id'); return raw;
}
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { for (const v of Object.values(value)) frozen(v); Object.freeze(value); }
  return value;
}

/** Only this parser's own deeply frozen output may bypass repeated shape decoding.
 * Database reads, raw inputs and contextual eligibility are never cached. */
function trustedParser<T extends object>(parse:(raw:unknown)=>PgxParseResult<T>):(raw:unknown)=>PgxParseResult<T> {
  const outputs=new WeakSet<object>();
  return raw=>{
    if(raw!==null&&typeof raw==='object'&&outputs.has(raw))return {ok:true,value:raw as T};
    const result=parse(raw);if(result.ok)outputs.add(result.value);return result;
  };
}

function stage(raw: unknown): PgxStageReq {
  const v = record(raw, ['realm', 'layer']); const layer = integer(v.layer);
  demand(layer >= 1 && layer <= 9, 'invalid_layer');
  return { realm: choice(v.realm, ['golden', 'nascent', 'spirit']), layer: layer as PgxStageReq['layer'] };
}
function scopes(raw: unknown): GrantScope[] {
  const result = list(raw, 64).map(x => {
    const v = record(x, ['capability', 'resourceId']); return { capability: choice(v.capability, CAPS), resourceId: id(v.resourceId) };
  });
  demand(result.length > 0 && new Set(result.map(s => s.capability + '\0' + s.resourceId)).size === result.length, 'invalid_scopes');
  return result;
}
function kindPolicy(kind: PgxGrantKind, primary: boolean, value: readonly GrantScope[]): void {
  demand(!primary || kind === 'study', 'invalid_primary_study');
  demand(kind !== 'visitor' || value.every(s => s.capability === 'enter' || s.capability === 'dungeon'), 'visitor_scope_denied');
}
function bindings<T extends string>(raw: unknown, keys: readonly T[]): Partial<Record<T, string>> {
  const v = record(raw, [], keys), result: Partial<Record<T, string>> = {};
  for (const k of Object.keys(v) as T[]) result[k] = id(v[k]); return result;
}
function program(raw: unknown): PgxProgramConfig {
  const v = record(raw, ['id', 'kind', 'requirement', 'issuer', 'scopes', 'primaryStudy', 'rewardPolicyId']);
  const issuer = record(v.issuer, ['role', 'department']); const kind = choice(v.kind, KINDS);
  const s = scopes(v.scopes), primaryStudy = bool(v.primaryStudy); kindPolicy(kind, primaryStudy, s);
  return { id: id(v.id), kind, requirement: stage(v.requirement), issuer: {
    role: choice(issuer.role, ROLES), department: choice(issuer.department, DEPARTMENTS) },
  scopes: s, primaryStudy, rewardPolicyId: id(v.rewardPolicyId) };
}
function inst(raw: unknown): PgxInstitutionConfig {
  const v = record(raw, ['version', 'id', 'kind', 'lineageId', 'parentInstitutionId', 'formalSectId', 'revealReq', 'departments', 'roles', 'programs']);
  const programs = list(v.programs).map(program);
  demand(new Set(programs.map(p => p.id)).size === programs.length, 'duplicate_program');
  return { version: version(v.version), id: institutionId(v.id), kind: choice(v.kind, ['branch', 'head', 'hidden_sect', 'hidden_family']),
    lineageId: institutionId(v.lineageId), parentInstitutionId: v.parentInstitutionId === null ? null : institutionId(v.parentInstitutionId),
    formalSectId: v.formalSectId === null ? null : institutionId(v.formalSectId), revealReq: v.revealReq === null ? null : stage(v.revealReq),
    departments: bindings(v.departments, DEPARTMENTS), roles: bindings(v.roles, ROLES), programs };
}
export const parsePgxInstitution = (raw: unknown): PgxParseResult<PgxInstitutionConfig> => read(() => frozen(inst(raw)));
export const parsePgxGrant = trustedParser((raw: unknown): PgxParseResult<PgxGrant> => read(() => {
  const v = record(raw, ['version', 'id', 'worldId', 'ownerId', 'institutionId', 'programId', 'kind', 'status', 'revision',
    'sourceReceiptId', 'issuedAtUtc', 'endedAtUtc', 'primaryStudy', 'scopes']);
  const kind = choice(v.kind, KINDS), s = scopes(v.scopes), primaryStudy = bool(v.primaryStudy);
  kindPolicy(kind, primaryStudy, s); const status = choice(v.status, ['active', 'ended']);
  const issuedAtUtc = integer(v.issuedAtUtc), endedAtUtc = v.endedAtUtc === null ? null : integer(v.endedAtUtc);
  demand(status === 'active' ? endedAtUtc === null : endedAtUtc !== null && endedAtUtc >= issuedAtUtc, 'invalid_grant_lifecycle');
  return frozen({ version: version(v.version), id: id(v.id), worldId: id(v.worldId), ownerId: id(v.ownerId),
    institutionId: institutionId(v.institutionId), programId: id(v.programId), kind, status, revision: integer(v.revision),
    sourceReceiptId: id(v.sourceReceiptId), issuedAtUtc, endedAtUtc, primaryStudy, scopes: s });
}));
export const parsePgxIdentityAggregate = trustedParser((raw: unknown): PgxParseResult<PgxIdentityAggregate> => read(() => {
  const v = record(raw, ['version', 'worldId', 'ownerId', 'institutionId', 'revision', 'sealed']);
  return frozen({ version: version(v.version), worldId: id(v.worldId), ownerId: id(v.ownerId),
    institutionId: institutionId(v.institutionId), revision: integer(v.revision), sealed: bool(v.sealed) });
}));
export const parsePgxInstitutionAccount = (raw: unknown): PgxParseResult<PgxInstitutionAccount> => read(() => {
  const v = record(raw, ['version', 'worldId', 'ownerId', 'institutionId', 'revision', 'available', 'total']);
  const available = integer(v.available), total = integer(v.total); demand(available <= total, 'invalid_account_balance');
  return frozen({ version: version(v.version), worldId: id(v.worldId), ownerId: id(v.ownerId),
    institutionId: institutionId(v.institutionId), revision: integer(v.revision), available, total });
});
export const parsePgxAccountEntry = (raw: unknown): PgxParseResult<PgxAccountEntry> => read(() => {
  const v = record(raw, ['version', 'id', 'worldId', 'ownerId', 'institutionId', 'operation', 'source', 'sourceReceiptId',
    'businessKey', 'amount', 'beforeAvailable', 'afterAvailable', 'beforeTotal', 'afterTotal']);
  const operation = choice(v.operation, ['grant', 'spend']), amount = integer(v.amount);
  const beforeAvailable = integer(v.beforeAvailable), afterAvailable = integer(v.afterAvailable);
  const beforeTotal = integer(v.beforeTotal), afterTotal = integer(v.afterTotal);
  demand(amount > 0 && beforeAvailable <= beforeTotal && afterAvailable <= afterTotal, 'invalid_account_entry');
  demand(operation === 'grant' ? afterAvailable - beforeAvailable === amount && afterTotal - beforeTotal === amount
    : beforeAvailable - afterAvailable === amount && beforeTotal === afterTotal, 'invalid_account_delta');
  return frozen({ version: version(v.version), id: id(v.id), worldId: id(v.worldId), ownerId: id(v.ownerId),
    institutionId: institutionId(v.institutionId), operation, source: choice(v.source, ['program', 'exchange', 'craft', 'competition', 'incident']),
    sourceReceiptId: id(v.sourceReceiptId), businessKey: id(v.businessKey), amount, beforeAvailable, afterAvailable, beforeTotal, afterTotal });
});
export const parsePgxRequestBase = (raw: unknown): PgxParseResult<PgxRequestBase> => read(() => {
  const v = record(raw, ['version', 'requestId', 'expectedRevision']);
  return frozen({ version: version(v.version), requestId: requestId(v.requestId), expectedRevision: integer(v.expectedRevision) });
});
export const parsePgxIdentityRequest = (raw: unknown): PgxParseResult<PgxIdentityRequest> => read(() => {
  const v = record(raw, ['version', 'requestId', 'expectedRevision', 'kind', 'institutionId', 'operation', 'resourceId', 'sourceReceiptId', 'choiceId']);
  const operation = choice(v.operation, OPERATIONS), resourceId = nullableId(v.resourceId);
  const sourceReceiptId = nullableId(v.sourceReceiptId), choiceId = nullableId(v.choiceId);
  demand(resourceId !== null, 'resource_required');
  const needsSource = ['referral_prove', 'assessment_settle', 'study_complete', 'study_reissue', 'commission_settle', 'return_report', 'chapter_support', 'homecoming'].includes(operation);
  demand(needsSource ? sourceReceiptId !== null : sourceReceiptId === null, 'invalid_operation_source');
  if (operation === 'referral_begin') demand(choiceId !== null && ['mentor', 'officer', 'public'].includes(choiceId), 'invalid_entry_choice');
  else if (operation === 'assessment_begin') demand(choiceId !== null, 'assessment_choice_required');
  else if (operation === 'commission_begin') { /* Exact author choice is validated against the frozen job definition. */ }
  else if (operation === 'program_leave') demand(choiceId === 'leave', 'invalid_leave_choice');
  else if (operation === 'recover') demand(choiceId === 'return', 'invalid_recovery_choice');
  else if (operation === 'homecoming') demand(choiceId !== null && ['sendoff', 'share', 'reserve', 'reconcile', 'close'].includes(choiceId), 'invalid_homecoming_choice');
  else if (operation === 'chapter_support') {
    const options = resourceId === 'pgx_ch4_support' ? ['ch4_origin', 'ch4_escort', 'ch4_supply', 'ch4_hidden']
      : resourceId === 'pgx_ch5_support' ? ['ch5_origin', 'ch5_world', 'ch5_hidden'] : [];
    demand(choiceId !== null && options.includes(choiceId), 'invalid_chapter_support');
  } else demand(choiceId === null, 'unexpected_choice');
  return frozen({ version: version(v.version), requestId: requestId(v.requestId), expectedRevision: integer(v.expectedRevision),
    kind: choice(v.kind, ['identity']), institutionId: institutionId(v.institutionId), operation, resourceId, sourceReceiptId, choiceId });
});
export const parsePgxReceipt = trustedParser((raw: unknown): PgxParseResult<PgxReceipt> => read(() => {
  const v = record(raw, ['version', 'id', 'worldId', 'ownerId', 'kind', 'targetId', 'requestId', 'requestDigest', 'revisionBefore',
    'revisionAfter', 'businessKey', 'committedAtUtc', 'worldEventIds', 'effectRefs']);
  const revisionBefore = integer(v.revisionBefore), revisionAfter = integer(v.revisionAfter);
  demand(revisionAfter === revisionBefore + 1, 'invalid_receipt_revision');
  demand(typeof v.requestDigest === 'string' && /^[a-f0-9]{64}$/.test(v.requestDigest), 'invalid_request_digest');
  const worldEventIds = list(v.worldEventIds).map(integer);
  demand(worldEventIds.every(n => n > 0) && new Set(worldEventIds).size === worldEventIds.length, 'invalid_event_ids');
  const effectRefs = list(v.effectRefs).map(x => { const f = record(x, ['kind', 'id']); return {
    kind: choice(f.kind, ['grant', 'account', 'item', 'story_fact']), id: id(f.id) }; });
  demand(new Set(effectRefs.map(f => f.kind + '\0' + f.id)).size === effectRefs.length, 'duplicate_effect');
  return frozen({ version: version(v.version), id: id(v.id), worldId: id(v.worldId), ownerId: id(v.ownerId),
    kind: choice(v.kind, ['identity', 'fortune', 'competition', 'incident']), targetId: id(v.targetId), requestId: requestId(v.requestId),
    requestDigest: v.requestDigest, revisionBefore, revisionAfter, businessKey: id(v.businessKey), committedAtUtc: integer(v.committedAtUtc), worldEventIds, effectRefs });
}));
export const parsePgxSourceReceiptRef = trustedParser((raw: unknown): PgxParseResult<PgxSourceReceiptRef> => read(() => {
  const v = record(raw, ['id', 'worldId', 'ownerId'], ['institutionId', 'sealed']);
  return frozen({ id: id(v.id), worldId: id(v.worldId), ownerId: id(v.ownerId),
    ...(own(v, 'institutionId') ? { institutionId: institutionId(v.institutionId) } : {}),
    ...(own(v, 'sealed') ? { sealed: bool(v.sealed) } : {}) });
}));

/** All definitions and resources come from a caller-owned catalog, never implicit Qingyun defaults. */
export function createPgxRegistry(configs: readonly unknown[], catalog: PgxRegistryCatalog): PgxParseResult<PgxInstitutionRegistry> {
  return read(() => {
    const c = record(catalog, ['locationIds', 'npcIds', 'formalSectIds', 'rewardPolicyIds', 'resources']);
    const setOf = (raw: unknown) => { const values = list(raw).map(id); demand(new Set(values).size === values.length, 'duplicate_catalog_id'); return new Set(values); };
    const locations = setOf(c.locationIds), npcs = setOf(c.npcIds), formal = setOf(c.formalSectIds), rewards = setOf(c.rewardPolicyIds);
    const entries = list(configs).map(inst), institutions = Object.create(null) as Record<string, PgxInstitutionConfig>;
    demand(entries.length > 0, 'empty_registry');
    for (const i of entries) { demand(!own(institutions, i.id), 'duplicate_institution'); institutions[i.id] = i; }
    // Check graph before its kind constraints so cycle errors never recurse forever.
    const done = new Set<string>(), visiting = new Set<string>();
    const visit = (i: PgxInstitutionConfig) => {
      if (done.has(i.id)) return; demand(!visiting.has(i.id), 'cyclic_lineage'); visiting.add(i.id);
      if (i.parentInstitutionId !== null) { const parent = institutions[i.parentInstitutionId]; demand(parent, 'unknown_parent'); visit(parent); demand(parent.lineageId === i.lineageId, 'lineage_mismatch'); }
      visiting.delete(i.id); done.add(i.id);
    };
    for (const i of entries) visit(i);
    const resourceRows = list(c.resources).map(raw => {
      const r = record(raw, ['institutionId', 'capability', 'resourceId']);
      const result = { institutionId: institutionId(r.institutionId), capability: choice(r.capability, CAPS), resourceId: id(r.resourceId) };
      demand(own(institutions, result.institutionId), 'unknown_resource_institution');
      if (result.capability === 'enter') demand(locations.has(result.resourceId), 'unknown_location');
      return result;
    });
    const resourceKeys = new Set<string>(); const placeOwners = new Map<string, string>(), formalOwners = new Set<string>();
    const claimPlace = (place: string, owner: string) => { demand(!placeOwners.has(place) || placeOwners.get(place) === owner, 'location_conflict'); placeOwners.set(place, owner); };
    for (const r of resourceRows) {
      const key = r.institutionId + '\0' + r.capability + '\0' + r.resourceId;
      demand(!resourceKeys.has(key), 'duplicate_resource'); resourceKeys.add(key);
      if (r.capability === 'enter') claimPlace(r.resourceId, r.institutionId);
    }
    for (const i of entries) {
      if (i.kind === 'branch') {
        demand(i.parentInstitutionId !== null && institutions[i.parentInstitutionId]?.kind === 'head', 'invalid_branch_parent');
        demand(i.formalSectId !== null && formal.has(i.formalSectId) && !formalOwners.has(i.formalSectId), 'invalid_formal_sect');
        formalOwners.add(i.formalSectId);
      } else demand(i.parentInstitutionId === null && i.formalSectId === null, 'invalid_institution_relation');
      if (i.kind === 'head') {
        demand(['office', 'library', 'training', 'forge', 'pills'].every(d => own(i.departments, d)), 'missing_head_department');
        demand(['officer', 'librarian', 'forger', 'pillVendor'].every(r => own(i.roles, r)), 'missing_head_role');
      }
      for (const place of Object.values(i.departments)) { demand(locations.has(place), 'unknown_location'); claimPlace(place, i.id); }
      for (const npc of Object.values(i.roles)) demand(npcs.has(npc), 'unknown_npc');
      for (const p of i.programs) {
        demand(i.roles[p.issuer.role] && i.departments[p.issuer.department], 'missing_issuer');
        demand(rewards.has(p.rewardPolicyId), 'unknown_reward_policy');
        for (const s of p.scopes) demand(resourceKeys.has(i.id + '\0' + s.capability + '\0' + s.resourceId), 'unknown_scope_resource');
      }
    }
    const registry: PgxInstitutionRegistry = frozen({ version: 1, institutions, resources: resourceRows });
    registries.add(registry); return registry;
  });
}
export function resolveInstitution(registry: PgxInstitutionRegistry, institution: string): PgxInstitutionConfig | undefined {
  return registry && registries.has(registry) && typeof institution === 'string' && own(registry.institutions, institution)
    ? registry.institutions[institution] : undefined;
}
export function hasPgxResource(registry: PgxInstitutionRegistry, institution: string, capability: Capability, resource: string): boolean {
  return !!resolveInstitution(registry, institution) && registry.resources.some(r => r.institutionId === institution && r.capability === capability && r.resourceId === resource);
}
export function resolveInstitutionDuty(registry: PgxInstitutionRegistry, institution: string,
  duty: { role: PgxRole; department: PgxDepartment }): { npcId: string; locationId: string } | undefined {
  const i = resolveInstitution(registry, institution);
  if (!i || !duty || !ROLES.includes(duty.role) || !DEPARTMENTS.includes(duty.department)) return undefined;
  const npcId = i.roles[duty.role], locationId = i.departments[duty.department];
  return npcId && locationId ? Object.freeze({ npcId, locationId }) : undefined;
}
/** Read-only projection; never writes selectedSectId, rank, contribution or mentor contracts. */
export function adaptFormalSect(config: { id: string; departments: Record<PgxDepartment, string>; roles: Record<PgxRole, string> },
  parentInstitutionId: string, lineageId: string): PgxParseResult<PgxInstitutionConfig> {
  return read(() => {
    const projected = parsePgxInstitution({ version: 1, id: config.id, kind: 'branch', lineageId, parentInstitutionId,
      formalSectId: config.id, revealReq: null, departments: config.departments, roles: config.roles, programs: [] });
    demand(projected.ok, projected.ok ? '' : projected.reason); return projected.value;
  });
}
