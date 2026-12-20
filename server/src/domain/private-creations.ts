/** LW-5 private text plans. No persistence, events, AI or world mutation. */
export type CreationContent = {
  kind: 'scene_text'; locationId: string; title: string; body: string;
};
export type CreationSave = {
  requestId: string; creationId?: string; expectedRevision: number; content: CreationContent;
};
export type ValidationResult = {
  rulesVersion: 'lw5-scene-v1'; status: 'complete' | 'incomplete'; errors: string[]; warnings: string[];
};
export type CreationPlan = {
  ownerId: string; creationId: string; requestId: string; expectedRevision: number;
  content: CreationContent; requestFingerprint: string; createdAt: number;
};
export type CreationContext = {
  ownerId: string; now: number; creationId: string; enabled: boolean;
  authorizedLocationIds: readonly string[];
  head?: { id: string; revision: number }; creationCount: number; requestFingerprint: string;
  priorRequest?: { requestFingerprint: string; creationId: string; revision: number };
};
type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;
const newline = (value: string) => value.replace(/\r\n?/g, '\n');
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function fields(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every(key => typeof key === 'string' && allowed.includes(key));
}
// Reject malformed UTF-16 rather than silently replacing it during UTF-8 persistence.
function unicode(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
function parseContent(input: unknown): Result<CreationContent> {
  if (!record(input) || !fields(input, ['kind', 'locationId', 'title', 'body'])
    || input.kind !== 'scene_text' || typeof input.locationId !== 'string' || !input.locationId
    || typeof input.title !== 'string' || typeof input.body !== 'string') return { ok: false, error: 'invalid_content' };
  if (![input.locationId, input.title, input.body].every(unicode)) return { ok: false, error: 'invalid_unicode' };
  const title = newline(input.title).trim();
  const body = newline(input.body);
  if ([...title].length < 1 || [...title].length > 40) return { ok: false, error: 'title_length' };
  if ([...body].length > 2000 || bytes(body) > 8192) return { ok: false, error: 'body_length' };
  return { ok: true, value: { kind: 'scene_text', locationId: input.locationId, title, body } };
}
export function parseCreationSave(input: unknown): Result<CreationSave> {
  if (!record(input) || !fields(input, ['requestId', 'creationId', 'expectedRevision', 'content'])
    || typeof input.requestId !== 'string' || !uuid.test(input.requestId)
    || !integer(input.expectedRevision)
    || ('creationId' in input && (typeof input.creationId !== 'string' || !uuid.test(input.creationId)))) {
    return { ok: false, error: 'invalid_save' };
  }
  if (input.creationId === undefined ? input.expectedRevision !== 0 : input.expectedRevision < 1) {
    return { ok: false, error: 'invalid_revision' };
  }
  const content = parseContent(input.content);
  if (!content.ok) return content;
  // Check the supplied envelope as well as normalized content, including JSON escaping.
  if (bytes(JSON.stringify(input)) > 12288) return { ok: false, error: 'payload_length' };
  const value: CreationSave = {
    requestId: input.requestId.toLowerCase(), expectedRevision: input.expectedRevision, content: content.value,
  };
  if (typeof input.creationId === 'string') value.creationId = input.creationId.toLowerCase();
  return { ok: true, value };
}
export function validateSceneText(content: CreationContent, authorizedLocationIds: readonly string[]): ValidationResult {
  const parsed = parseContent(content);
  const errors: string[] = [];
  if (!parsed.ok) errors.push(parsed.error);
  else {
    if (!authorizedLocationIds.includes(parsed.value.locationId)) errors.push('location_not_authorized');
    if (!parsed.value.body.trim()) errors.push('body_incomplete');
  }
  return { rulesVersion: 'lw5-scene-v1', status: errors.length ? 'incomplete' : 'complete', errors, warnings: [] };
}
export function planCreationSave(input: CreationSave, ctx: CreationContext): { ok: true; plan: CreationPlan } | { ok: false; error: string } {
  if (!ctx.enabled) return { ok: false, error: 'creations_disabled' };
  const parsed = parseCreationSave(input);
  if (!parsed.ok) return parsed;
  const save = parsed.value;
  if (!ctx.ownerId || !integer(ctx.now) || !uuid.test(ctx.creationId) || !integer(ctx.creationCount)
    || typeof ctx.requestFingerprint !== 'string' || !ctx.requestFingerprint) return { ok: false, error: 'invalid_context' };
  let creationId = ctx.creationId.toLowerCase();
  if (ctx.priorRequest) {
    if (ctx.priorRequest.requestFingerprint !== ctx.requestFingerprint) return { ok: false, error: 'request_id_reused' };
    if (!uuid.test(ctx.priorRequest.creationId) || !integer(ctx.priorRequest.revision)
      || ctx.priorRequest.revision < 1 || ctx.priorRequest.revision > 20) return { ok: false, error: 'invalid_context' };
    creationId = ctx.priorRequest.creationId.toLowerCase();
  } else {
    if (!ctx.authorizedLocationIds.includes(save.content.locationId)) return { ok: false, error: 'location_not_authorized' };
    if (save.creationId) {
      if (!ctx.head || ctx.head.id.toLowerCase() !== save.creationId) return { ok: false, error: 'not_found' };
      if (!integer(ctx.head.revision) || ctx.head.revision < 1) return { ok: false, error: 'invalid_context' };
      if (ctx.head.revision !== save.expectedRevision) return { ok: false, error: 'revision_conflict' };
      if (ctx.head.revision >= 20) return { ok: false, error: 'version_limit' };
      creationId = save.creationId;
    } else {
      if (ctx.head) return { ok: false, error: 'invalid_context' };
      if (ctx.creationCount >= 10) return { ok: false, error: 'creation_limit' };
    }
  }
  return { ok: true, plan: {
    ownerId: ctx.ownerId, creationId, requestId: save.requestId, expectedRevision: save.expectedRevision,
    content: { ...save.content }, requestFingerprint: ctx.requestFingerprint, createdAt: ctx.now,
  } };
}
