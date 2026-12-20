/** C2-47a production adapter. Rules own changes; runtime supplies committed event IDs.
 * No IO, player intent, AI, or real-time clock. Future systems use scope keys here.
 */
import type { GameEvent, WorldState } from './types.ts';
import { CHAPTER2_VAR_KEYS, SEAL_PHASES, type SealPhase } from './data/chapter2-world.ts';
import { WORLD_VAR_META } from './data/world-vars.ts';
import { worldScopeDefinitions, type ScopeValues, type WorldScopeDefinitions, type WorldScopeKey } from './data/sect-world-scopes.ts';
import { initializeScopedWorldAccounts, parseStoredScopedWorldAccounts, prepareScopedWorldDay, legacyScopeProjection, type ScopedWorldAccounts } from './sect-world-state.ts';
import { markMetaChanged, markVarChanged } from './persistence-change.ts';

export const SCOPED_WORLD_META_KEY = 'chapter2_scoped_world';
const SOURCES = new WeakMap<GameEvent, { world: WorldState; scopeKey: WorldScopeKey }>();

/** Old accounts migrate only to their configured original owners. Added config anchors now. */
export function ensureScopedWorld(w: WorldState, defs = worldScopeDefinitions()): ScopedWorldAccounts {
  if (w.scopedWorld &&
    Object.keys(defs).every(key => Object.hasOwn(w.scopedWorld!.scopes, key))) return w.scopedWorld;
  const stored = w.scopedWorld && parseStoredScopedWorldAccounts(w.scopedWorld, defs);
  if (w.scopedWorld && !stored) throw Error('scope_storage_invalid');
  const active = stored && { version: 1, scopes: Object.fromEntries(Object.entries(stored.scopes).filter(([key]) => Object.hasOwn(defs, key))) };
  const initialized = initializeScopedWorldAccounts(defs, w.day, {
    ...(active ? { stored: active } : {}),
    legacy: { vars: Object.fromEntries(CHAPTER2_VAR_KEYS.map(k => [k, w.vars[k]])), clock: w.chapter2Clock }
  });
  const next: ScopedWorldAccounts = { version: 1, scopes: { ...stored?.scopes, ...initialized.scopes } };
  w.scopedWorld = next;
  markMetaChanged(w, 'scopedWorld');
  return next;
}

/** Pure read: no lazy mutation/settlement/dirty marking. Explicit unknown scope is refused. */
export function worldScopeValues(w: WorldState, scopeKey: WorldScopeKey, defs = worldScopeDefinitions()): Readonly<ScopeValues> {
  const def = defs[scopeKey];
  if (!def) throw Error('scope_unknown');
  const values = w.scopedWorld?.scopes[scopeKey]?.values;
  if (values) return Object.freeze({ ...values });
  return Object.freeze(def.legacyOwner
    ? Object.fromEntries(def.variableKeys.map(k => [k, w.vars[k]])) : { ...def.initial });
}

function projectLegacy(w: WorldState, defs: WorldScopeDefinitions): void {
  const projection = legacyScopeProjection(w.scopedWorld!, defs);
  for (const key of CHAPTER2_VAR_KEYS) if (w.vars[key] !== projection.vars[key]) {
    w.vars[key] = projection.vars[key]!;
    markVarChanged(w, key);
  }
  if (JSON.stringify(w.chapter2Clock) !== JSON.stringify(projection.clock)) {
    w.chapter2Clock = projection.clock;
    markMetaChanged(w, 'chapter2Clock');
  }
}

/** Rule-only writer. No HTTP action accepts arbitrary scope or values.
 * Validate everything before initializing old state, so refusal has zero side effects.
 */
export function updateWorldScope(w: WorldState, scopeKey: WorldScopeKey, patch: ScopeValues,
  phase?: SealPhase, defs = worldScopeDefinitions()): void {
  const def = defs[scopeKey];
  if (!def) throw Error('scope_unknown');
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
    Object.entries(patch).some(([key, value]) => !def.variableKeys.includes(key as typeof def.variableKeys[number]) ||
      !Number.isInteger(value) || Number(value) < 0 || Number(value) > 100) ||
    (phase !== undefined && (def.kind !== 'sect' || !SEAL_PHASES.includes(phase)))) throw Error('scope_update_invalid');
  const accounts = ensureScopedWorld(w, defs), state = accounts.scopes[scopeKey]!;
  const candidate = { version: 1, scopes: { ...accounts.scopes, [scopeKey]: {
    ...state, values: { ...state.values, ...patch }, ...(phase === undefined ? {} : { sealPhase: phase })
  } } };
  const next = parseStoredScopedWorldAccounts(candidate, defs);
  if (!next) throw Error('scope_update_invalid');
  if (JSON.stringify(accounts) !== JSON.stringify(next)) {
    w.scopedWorld = next;
    markMetaChanged(w, 'scopedWorld');
    projectLegacy(w, defs);
  }
}

/** Exactly one shared settlement per world day. Pending event evidence never enters storage. */
export function tickScopedWorld(w: WorldState, events: GameEvent[], defs = worldScopeDefinitions()): void {
  let accounts = ensureScopedWorld(w, defs);
  const observed: Partial<Record<WorldScopeKey, ScopeValues>> = {};
  const phases: Partial<Record<WorldScopeKey, SealPhase>> = {};
  for (const def of Object.values(defs).filter(d => d.legacyOwner)) {
    // Compatibility ingress for existing C2-07 rule callers. New systems use updateWorldScope.
    observed[def.key] = Object.fromEntries(def.variableKeys.map(key => [key, w.vars[key]]));
    if (def.kind === 'sect' && w.chapter2Clock) phases[def.key] = w.chapter2Clock.sealPhase;
  }
  if (w.chapter2Clock && w.chapter2Clock.throughDay > w.day) {
    accounts = { ...accounts, scopes: { ...accounts.scopes } };
    for (const def of Object.values(defs).filter(d => d.legacyOwner)) {
      accounts.scopes[def.key] = { ...accounts.scopes[def.key]!, throughDay: w.chapter2Clock.throughDay };
    }
  }
  const active: ScopedWorldAccounts = { version: 1, scopes: Object.fromEntries(Object.entries(accounts.scopes).filter(([key]) => Object.hasOwn(defs, key))) };
  const plan = prepareScopedWorldDay(active, defs, w.day, observed, phases);
  const next: ScopedWorldAccounts = { version: 1, scopes: { ...accounts.scopes, ...plan.next.scopes } };
  if (JSON.stringify(w.scopedWorld) !== JSON.stringify(next)) {
    w.scopedWorld = next;
    markMetaChanged(w, 'scopedWorld');
  }
  const thresholdEvent = (draft: typeof plan.thresholds[number]) => {
    const event: GameEvent = { t: 'sys', text: draft.text, audience: 'world', loc: draft.loc,
      delivery:{kind:defs[draft.scopeKey].kind,id:defs[draft.scopeKey].id},
      chapter2Change: { key: draft.key, threshold: draft.at, from: draft.from, to: draft.to,
        scope: draft.scope, kind: draft.kind,
        ...(defs[draft.scopeKey].legacyOwner ? {} : { scopeKey: draft.scopeKey }) } };
    SOURCES.set(event, { world: w, scopeKey: draft.scopeKey });
    events.push(event);
  };
  for (const draft of plan.thresholds.filter(t => t.pass === 'player')) thresholdEvent(draft);
  for (const def of Object.values(defs)) {
    const changes = plan.dailyChanges.filter(c => c.scopeKey === def.key);
    if (!changes.length) continue;
    events.push({ t: 'sys', audience: 'scene', loc: def.thresholds[0]!.loc,
      text: `第二章世界日结算（第${changes[0]!.fromDay}～${w.day}日）：${changes.map(c =>
        `${def.labels[c.key] ?? WORLD_VAR_META[c.key].name}：${c.from}→${c.to}`).join('；')}。` });
  }
  for (const draft of plan.thresholds.filter(t => t.pass === 'day')) thresholdEvent(draft);
  projectLegacy(w, defs);
}

/** Call inside the same transaction as event append + world save. Retry/rollback is runtime-owned. */
export function materializeScopedWorldEvents(w: WorldState, events: readonly GameEvent[], ids: readonly number[]): void {
  if (events.length !== ids.length) throw Error('scope_batch_length_invalid');
  const entries = events.flatMap((event, i) => {
    const source = SOURCES.get(event);
    if (!source) return [];
    const id = ids[i]!;
    if (source.world !== w || event.presentation === true || !event.chapter2Change ||
      event.chapter2Change.scope !== source.scopeKey.slice(source.scopeKey.indexOf(':') + 1) ||
      !Number.isSafeInteger(id) || id <= 0) throw Error('scope_committed_source_invalid');
    return [{ key: source.scopeKey, id }];
  });
  if (!entries.length) return;
  const accounts = w.scopedWorld;
  if (!accounts) throw Error('scope_committed_accounts_missing');
  const scopes = { ...accounts.scopes };
  for (const { key, id } of entries) {
    const state = scopes[key];
    if (!state || (state.lastThresholdEventId !== undefined && id <= state.lastThresholdEventId)) throw Error('scope_event_cursor_regressed');
    scopes[key] = { ...state, lastThresholdEventId: id };
  }
  w.scopedWorld = { version: 1, scopes };
  markMetaChanged(w, 'scopedWorld');
}

/** Public member projection; server selects scope, clients only render labels/text. */
export function sectWorldLines(w: WorldState, sectId: string, defs = worldScopeDefinitions()): string[] {
  const key: WorldScopeKey = `sect:${sectId}`, def = defs[key];
  if (!def) return [];
  const values = worldScopeValues(w, key, defs);
  return def.variableKeys.map(variable => `${def.labels[variable]}：${values[variable]}`);
}
