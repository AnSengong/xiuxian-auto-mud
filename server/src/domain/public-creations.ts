/** LW-6 closed publication rules. No IO, AI, events or resource mutation. */
import { validateSceneText, type CreationContent } from './private-creations.ts';

export const PUBLICATION_RULES_VERSION = 'lw6-public-scene-v1' as const;
export const PUBLICATION_COST = 1 as const;
export const PUBLICATION_LOCATION_IDS: readonly string[] = Object.freeze(['zhenzhong']);
export type PublishInput = {
  requestId: string; creationId: string; revision: number;
  expectedPublicationRevision: 0; consentVersion: typeof PUBLICATION_RULES_VERSION;
};
export type WithdrawInput = {
  requestId: string; publicationId: string; expectedPublicationRevision: 1;
};
export type PublicationInput = ({ kind: 'publish' } & PublishInput) | ({ kind: 'withdraw' } & WithdrawInput);
export type PublicationReceipt = {
  requestId: string; publicationId: string; creationId: string; creationRevision: number;
  publicationRevision: 1 | 2; state: 'active' | 'withdrawn'; chargedStones: 0 | 1; replayed: boolean;
};
export type PublicationError = 'bad_publication' | 'unauthorized' | 'publications_disabled'
  | 'not_found' | 'not_owner' | 'revision_conflict' | 'request_id_reused' | 'invalid_reference'
  | 'incomplete_creation' | 'invalid_consent' | 'invalid_balance' | 'insufficient_stones'
  | 'owner_limit' | 'location_full' | 'publication_limit' | 'invalid_state' | 'dead'
  | 'in_battle' | 'traveling' | 'in_secret_realm';
export type PublicationResult<T> = { ok: true; value: T } | { ok: false; error: PublicationError };
type BasePlan = {
  ownerId: string; publicationId: string; creationId: string; creationRevision: number;
  locationId: string; requestId: string; requestFingerprint: string; createdAt: number;
};
export type PublishPlan = BasePlan & { kind: 'publish'; authorDisplayName: string; chargedStones: 1 };
export type WithdrawPlan = BasePlan & { kind: 'withdraw'; expectedPublicationRevision: 1; chargedStones: 0 };
export type ReplayPlan = { kind: 'replay'; ownerId: string; receipt: PublicationReceipt };
export type PublicationPlan = PublishPlan | WithdrawPlan | ReplayPlan;
export type OwnedPublication = {
  publicationId: string; creationId: string; creationRevision: number; locationId: string;
  state: 'active' | 'withdrawn'; publicationRevision: 1 | 2;
};
export type PublicationContext = {
  ownerId: string; now: number; enabled: boolean; requestFingerprint: string;
  publicationId: string; authorDisplayName: string;
  player: { locationId: string; stones: number; dead: boolean; inBattle: boolean; traveling: boolean; inSecretRealm: boolean };
  allowedLocationIds: readonly string[];
  version?: { id: string; revision: number; content: CreationContent };
  publication?: OwnedPublication;
  activeOwnerCount: number; activeLocationCount: number; publishedCount: number;
  priorOperation?: { requestFingerprint: string; receipt: PublicationReceipt };
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fingerprint = /^[0-9a-f]{64}$/;
const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
function dataRecord(v: unknown, fields: readonly string[]): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return false;
  return Reflect.ownKeys(v).every(k => typeof k === 'string' && fields.includes(k)
    && 'value' in Object.getOwnPropertyDescriptor(v, k)!);
}
const bad = (): { ok: false; error: PublicationError } => ({ ok: false, error: 'bad_publication' });
export function parsePublish(input: unknown): PublicationResult<PublishInput> {
  if (!dataRecord(input, ['requestId', 'creationId', 'revision', 'expectedPublicationRevision', 'consentVersion'])
    || typeof input.requestId !== 'string' || !uuid.test(input.requestId)
    || typeof input.creationId !== 'string' || !uuid.test(input.creationId)
    || !integer(input.revision) || input.revision < 1 || input.revision > 20
    || input.expectedPublicationRevision !== 0 || typeof input.consentVersion !== 'string') return bad();
  if (input.consentVersion !== PUBLICATION_RULES_VERSION) return { ok: false, error: 'invalid_consent' };
  return { ok: true, value: { requestId: input.requestId.toLowerCase(), creationId: input.creationId.toLowerCase(),
    revision: input.revision, expectedPublicationRevision: 0, consentVersion: PUBLICATION_RULES_VERSION } };
}
export function parseWithdraw(input: unknown): PublicationResult<WithdrawInput> {
  if (!dataRecord(input, ['requestId', 'publicationId', 'expectedPublicationRevision'])
    || typeof input.requestId !== 'string' || !uuid.test(input.requestId)
    || typeof input.publicationId !== 'string' || !uuid.test(input.publicationId)
    || input.expectedPublicationRevision !== 1) return bad();
  return { ok: true, value: { requestId: input.requestId.toLowerCase(), publicationId: input.publicationId.toLowerCase(),
    expectedPublicationRevision: 1 } };
}
/** Canonical SHA256 input; hash it in the server adapter, never trust a client fingerprint. */
export function publicationFingerprintSource(input: PublicationInput): string {
  return input.kind === 'publish'
    ? JSON.stringify({ kind: 'publish', requestId: input.requestId, creationId: input.creationId, revision: input.revision,
      expectedPublicationRevision: input.expectedPublicationRevision, consentVersion: input.consentVersion })
    : JSON.stringify({ kind: 'withdraw', requestId: input.requestId, publicationId: input.publicationId,
      expectedPublicationRevision: input.expectedPublicationRevision });
}
function receiptValid(receipt: PublicationReceipt, input: PublicationInput): boolean {
  return receipt.requestId === input.requestId && typeof receipt.replayed === 'boolean'
    && uuid.test(receipt.publicationId) && uuid.test(receipt.creationId)
    && integer(receipt.creationRevision) && receipt.creationRevision >= 1 && receipt.creationRevision <= 20
    && (input.kind === 'publish'
      ? receipt.state === 'active' && receipt.publicationRevision === 1 && receipt.chargedStones === 1
        && receipt.creationId === input.creationId && receipt.creationRevision === input.revision
      : receipt.state === 'withdrawn' && receipt.publicationRevision === 2 && receipt.chargedStones === 0
        && receipt.publicationId === input.publicationId);
}
export function planPublication(input: PublicationInput, ctx: PublicationContext):
  { ok: true; plan: PublicationPlan } | { ok: false; error: PublicationError } {
  if (!ctx.ownerId) return { ok: false, error: 'unauthorized' };
  if (!dataRecord(input, ['kind', 'requestId', 'creationId', 'revision', 'expectedPublicationRevision', 'consentVersion', 'publicationId'])) return bad();
  if (!dataRecord(input, input.kind === 'publish'
    ? ['kind', 'requestId', 'creationId', 'revision', 'expectedPublicationRevision', 'consentVersion']
    : ['kind', 'requestId', 'publicationId', 'expectedPublicationRevision'])) return bad();
  const { kind, ...raw } = input;
  if (kind !== 'publish' && kind !== 'withdraw') return bad();
  const parsed = kind === 'publish' ? parsePublish(raw) : parseWithdraw(raw);
  if (!parsed.ok) return parsed;
  if (!fingerprint.test(ctx.requestFingerprint)) return { ok: false, error: 'invalid_state' };
  if (ctx.priorOperation) {
    if (ctx.priorOperation.requestFingerprint !== ctx.requestFingerprint) return { ok: false, error: 'request_id_reused' };
    const normalized = { kind, ...parsed.value } as PublicationInput;
    if (!receiptValid(ctx.priorOperation.receipt, normalized)) return { ok: false, error: 'invalid_state' };
    return { ok: true, plan: { kind: 'replay', ownerId: ctx.ownerId, receipt: { ...ctx.priorOperation.receipt, replayed: true } } };
  }
  if (!integer(ctx.now)) return { ok: false, error: 'invalid_state' };
  if (kind === 'withdraw') {
    const withdraw = parsed.value as WithdrawInput;
    const pub = ctx.publication;
    if (!pub || pub.publicationId !== withdraw.publicationId) return { ok: false, error: 'not_found' };
    if (pub.state !== 'active' || pub.publicationRevision !== 1) return { ok: false, error: 'revision_conflict' };
    if (!uuid.test(pub.creationId) || !integer(pub.creationRevision) || pub.creationRevision < 1
      || pub.creationRevision > 20 || !pub.locationId) return { ok: false, error: 'invalid_state' };
    return { ok: true, plan: { kind, ownerId: ctx.ownerId, publicationId: pub.publicationId,
      creationId: pub.creationId, creationRevision: pub.creationRevision, locationId: pub.locationId,
      requestId: withdraw.requestId, requestFingerprint: ctx.requestFingerprint, createdAt: ctx.now,
      expectedPublicationRevision: 1, chargedStones: 0 } };
  }
  if (!ctx.enabled) return { ok: false, error: 'publications_disabled' };
  const player = ctx.player;
  if (![player.dead, player.inBattle, player.traveling, player.inSecretRealm].every(v => typeof v === 'boolean')) {
    return { ok: false, error: 'invalid_state' };
  }
  if (player.dead) return { ok: false, error: 'dead' };
  if (player.inBattle) return { ok: false, error: 'in_battle' };
  if (player.traveling) return { ok: false, error: 'traveling' };
  if (player.inSecretRealm) return { ok: false, error: 'in_secret_realm' };
  const publish = parsed.value as PublishInput;
  const version = ctx.version;
  if (!version || version.id !== publish.creationId || version.revision !== publish.revision) return { ok: false, error: 'not_found' };
  if (!ctx.allowedLocationIds.includes(version.content.locationId)
    || !PUBLICATION_LOCATION_IDS.includes(version.content.locationId)
    || version.content.locationId !== player.locationId) return { ok: false, error: 'invalid_reference' };
  if (validateSceneText(version.content, ctx.allowedLocationIds).status !== 'complete') return { ok: false, error: 'incomplete_creation' };
  if (!integer(player.stones)) return { ok: false, error: 'invalid_balance' };
  if (player.stones < PUBLICATION_COST) return { ok: false, error: 'insufficient_stones' };
  if (![ctx.activeOwnerCount, ctx.activeLocationCount, ctx.publishedCount].every(integer)
    || !uuid.test(ctx.publicationId) || typeof ctx.authorDisplayName !== 'string' || !ctx.authorDisplayName.trim()) {
    return { ok: false, error: 'invalid_state' };
  }
  if (ctx.activeOwnerCount >= 1) return { ok: false, error: 'owner_limit' };
  if (ctx.activeLocationCount >= 8) return { ok: false, error: 'location_full' };
  if (ctx.publishedCount >= 20) return { ok: false, error: 'publication_limit' };
  return { ok: true, plan: { kind, ownerId: ctx.ownerId, publicationId: ctx.publicationId.toLowerCase(),
    creationId: publish.creationId, creationRevision: publish.revision, locationId: version.content.locationId,
    authorDisplayName: ctx.authorDisplayName, requestId: publish.requestId, requestFingerprint: ctx.requestFingerprint,
    createdAt: ctx.now, chargedStones: 1 } };
}
