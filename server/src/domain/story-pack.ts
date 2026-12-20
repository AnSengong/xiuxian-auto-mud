/** Authorable story contracts. Pure previews/plans only: no Gateway, IO, RNG,
 * persistence, Knowledge, relationships or shared-world settlement is performed.
 */
export type StoryPhase = 'before' | 'inquiry' | 'resolved';
export type StoryCondition =
  | { kind: 'fact'; id: string } | { kind: 'event'; id: string }
  | { kind: 'opening' } | { kind: 'realm'; level: 3 | 6 | 9 }
  | { kind: 'seal_resolved' } | { kind: 'participation' }
  | { kind: 'all' | 'any'; items: readonly StoryCondition[] }
  | { kind: 'at_least'; count: number; items: readonly StoryCondition[] };
export interface StoryChoice {
  id: string; label: string; outcome: Record<StoryPhase, string>;
  /** A choice may require evidence even when the surrounding event is public. */
  requires?: readonly StoryCondition[];
  lockedText?: string;
  /** Other configured people who must actually be present and awake for this choice. */
  witnesses?: readonly string[];
  grants: readonly string[];
  attitude?: { actor: string; axis: 'familiarity' | 'trust' | 'affinity'; direction: 'up' | 'down' };
  /** Interpretation only; runtime must revalidate before any shared request. */
  sharedRequest?: 'inquiry';
}
export interface StoryEvent {
  id: string; stage: number; title: string; actor: string; place: string;
  /** Explicit alternatives, e.g. approved realm finding receipts. No forced boss clear. */
  alternatePlaces?: readonly string[];
  requires: readonly StoryCondition[];
  scene: Record<StoryPhase, string>;
  choices: readonly StoryChoice[];
  echoes: readonly { event: string; choice: string; text: string }[];
  /**
   * STORY-THREAD-B2：玩家持有对应主线线头（`story-bridge`）时，预览里多一句回响。
   * 只是一句话：不加选项、不进历史、不给授予；没有线头的玩家看不到，选项数量与包版本不变。
   */
  bridgeEchoes?: readonly { bridge: string; text: string }[];
}
export interface StoryPack {
  id: string; version: number; title: string;
  actors: Readonly<Record<string, { name: string; binding: string }>>;
  places: Readonly<Record<string, { name: string; binding: string }>>;
  facts: Readonly<Record<string, { text: string; scope: 'personal' | 'sect_public' }>>;
  stages: readonly { id: number; title: string; minRealm: number; complete: StoryCondition;
    events: readonly string[]; milestone: string }[];
  events: readonly StoryEvent[];
  arcs: readonly { actor: string; events: readonly string[]; summary: string }[];
  ending: { aftercare: readonly string[]; hook: string; forbiddenReveals: readonly string[] };
}
export interface StoryBindings {
  sectId: string; actorIds: Readonly<Record<string, string>>; locationIds: Readonly<Record<string, string>>;
}
export interface StoryContext {
  memberSectId: string; stage: number; realm: number; loc: string; phase: StoryPhase;
  openingComplete: boolean; realmEvents: readonly (3 | 6 | 9)[];
  sealResolved: boolean; participation: boolean; blocked: boolean;
  knownFacts: readonly string[];
  /** STORY-THREAD-B2：本人已持有的主线线头 id（缺省 = 无）；只读，永远由服务端从个人账本填，不接受客户端 */
  knownBridges?: readonly string[];
  /** Per-player, per-sect committed choices; never accept these fields from a client. */
  history: Readonly<Record<string, string>>;
  presentActors: readonly string[]; awakeActors: readonly string[];
}
const idOk = (s: unknown): s is string => typeof s === 'string' && /^[a-z][a-z0-9_:-]{0,99}$/.test(s);
const phaseOk = (p: unknown): p is StoryPhase => p === 'before' || p === 'inquiry' || p === 'resolved';

export function storyConditionMet(c: StoryCondition, ctx: StoryContext): boolean {
  switch (c.kind) {
    case 'fact': return ctx.knownFacts.includes(c.id);
    case 'event': return Object.hasOwn(ctx.history, c.id);
    case 'opening': return ctx.openingComplete;
    case 'realm': return ctx.realm >= c.level && ctx.realmEvents.includes(c.level);
    case 'seal_resolved': return ctx.sealResolved;
    case 'participation': return ctx.participation;
    case 'all': return c.items.every(v => storyConditionMet(v, ctx));
    case 'any': return c.items.some(v => storyConditionMet(v, ctx));
    case 'at_least': return c.items.filter(v => storyConditionMet(v, ctx)).length >= c.count;
  }
}

/** Lint author content before runtime adopts it. Stage order is also a proof:
 * required facts/events must have an earlier, unconditional fixed source.
 */
export function validateStoryPack(pack: StoryPack): readonly string[] {
  const errors: string[] = [], events = new Map(pack.events.map(e => [e.id, e]));
  const fixedFacts = new Map<string, number>(), fixedEvents = new Set<string>();
  const reachable = (c: StoryCondition, stage: number): boolean => {
    if (c.kind === 'fact') return fixedFacts.has(c.id) && fixedFacts.get(c.id)! <= stage;
    if (c.kind === 'event') return fixedEvents.has(c.id) && events.get(c.id)!.stage <= stage;
    if (c.kind === 'all') return c.items.every(x => reachable(x, stage));
    if (c.kind === 'any') return c.items.some(x => reachable(x, stage));
    if (c.kind === 'at_least') return c.items.filter(x => reachable(x, stage)).length >= c.count;
    // External receipts are explicit adapter obligations, not inferred facts.
    return true;
  };
  for (let pass = 0; pass < pack.events.length; pass++) {
    for (const e of pack.events) if (!fixedEvents.has(e.id) && e.requires.every(c => reachable(c, e.stage))) {
      const available = e.choices.filter(c => (c.requires ?? []).every(r => reachable(r, e.stage)));
      if (!available.length) continue;
      fixedEvents.add(e.id);
      for (const id of available[0]?.grants ?? []) if (e.choices.every(c => c.grants.includes(id))) {
        fixedFacts.set(id, Math.min(fixedFacts.get(id) ?? Infinity, e.stage));
      }
    }
  }
  if (!idOk(pack.id) || !Number.isInteger(pack.version) || pack.version < 1) errors.push('pack_identity');
  if (events.size !== pack.events.length) errors.push('duplicate_event');
  const conditions = (c: StoryCondition, stage: number, origin: string, gate: boolean): void => {
    if (c.kind === 'fact') {
      if (!Object.hasOwn(pack.facts, c.id)) errors.push(origin + ':unknown_fact:' + c.id);
      if (!pack.events.some(e => e.stage <= stage && e.choices.some(v => v.grants.includes(c.id)))) errors.push(origin + ':missing_source:' + c.id);
      if (gate && (!fixedFacts.has(c.id) || fixedFacts.get(c.id)! > stage)) errors.push(origin + ':no_fixed_source:' + c.id);
    } else if (c.kind === 'event') {
      const e = events.get(c.id); if (!e || e.stage > stage || (gate && e.stage >= stage)) errors.push(origin + ':event_order:' + c.id);
    } else if (c.kind === 'all' || c.kind === 'any' || c.kind === 'at_least') {
      if (!c.items.length || (c.kind === 'at_least' && (!Number.isInteger(c.count) || c.count < 1 || c.count > c.items.length))) errors.push(origin + ':condition_count');
      for (const item of c.items) conditions(item, stage, origin, gate);
    }
  };
  const text = (s: string, origin: string): void => {
    if (!s.trim()) errors.push(origin + ':empty_text');
    for (const token of s.matchAll(/\{([^}]+)\}/g)) {
      const [kind, key] = token[1]!.split(':');
      if (!(kind === 'sect' && !key) && !(kind === 'actor' && key && Object.hasOwn(pack.actors, key)) &&
        !(kind === 'place' && key && Object.hasOwn(pack.places, key))) errors.push(origin + ':unknown_token:' + token[1]);
    }
  };
  if (pack.stages.length !== 10 || pack.stages.some((s, i) => s.id !== i + 1)) errors.push('ten_ordered_stages');
  for (const s of pack.stages) {
    if (!Number.isInteger(s.minRealm) || s.minRealm < 1 || s.minRealm > 9) errors.push('stage_realm:' + s.id);
    for (const id of s.events) if (events.get(id)?.stage !== s.id) errors.push('stage_event:' + id);
    conditions(s.complete, s.id, 'stage:' + s.id, false);
    if (!reachable(s.complete, s.id)) errors.push('unreachable_stage:' + s.id);
  }
  for (const e of pack.events) {
    if (!idOk(e.id) || !pack.stages.some(s => s.id === e.stage && s.events.includes(e.id))) errors.push('event_stage:' + e.id);
    if (!Object.hasOwn(pack.actors, e.actor) || !Object.hasOwn(pack.places, e.place) || e.alternatePlaces?.some(p => !Object.hasOwn(pack.places, p))) errors.push('event_binding:' + e.id);
    for (const c of e.requires) conditions(c, e.stage, e.id, true);
    if (e.choices.length !== 3 || new Set(e.choices.map(c => c.id)).size !== e.choices.length) errors.push('three_choices:' + e.id);
    for (const phase of ['before', 'inquiry', 'resolved'] as const) text(e.scene[phase], e.id + ':' + phase);
    for (const c of e.choices) {
      for (const requirement of c.requires ?? []) conditions(requirement, e.stage, e.id + ':' + c.id, true);
      for (const actor of c.witnesses ?? []) if (!Object.hasOwn(pack.actors, actor)) errors.push('unknown_witness:' + e.id + ':' + actor);
      if (c.lockedText) text(c.lockedText, e.id + ':' + c.id + ':locked');
      if (!idOk(c.id) || c.grants.some(id => !Object.hasOwn(pack.facts, id)) || (c.attitude && !Object.hasOwn(pack.actors, c.attitude.actor))) errors.push('choice_binding:' + e.id + ':' + c.id);
      for (const phase of ['before', 'inquiry', 'resolved'] as const) text(c.outcome[phase], e.id + ':' + c.id + ':' + phase);
    }
    for (const be of e.bridgeEchoes ?? []) {
      if (!/^bridge_[a-z0-9_]{1,48}$/.test(be.bridge)) errors.push('bridge_echo:' + e.id + ':' + be.bridge);
      text(be.text, e.id + ':bridge_echo');
    }
    for (const echo of e.echoes) {
      const prior = events.get(echo.event);
      if (!prior || prior.stage >= e.stage || !prior.choices.some(c => c.id === echo.choice)) errors.push('echo_order:' + e.id);
      text(echo.text, e.id + ':echo');
    }
  }
  for (const [id] of Object.entries(pack.facts)) if (!pack.events.some(e => e.choices.some(c => c.grants.includes(id)))) errors.push('unused_fact:' + id);
  for (const arc of pack.arcs) if (!Object.hasOwn(pack.actors, arc.actor) || arc.events.length !== 3 ||
    new Set(arc.events).size !== 3 || arc.events.some((id, i) => events.get(id)?.actor !== arc.actor ||
      (i > 0 && events.get(id)!.stage < events.get(arc.events[i - 1]!)!.stage))) errors.push('arc:' + arc.actor);
  for (const s of pack.ending.aftercare) text(s, 'ending'); text(pack.ending.hook, 'ending_hook');
  return errors;
}

/** Strict scope and real presence/location checks are shared by preview and plan.
 * Binding inputs must be produced by the server's configured sect/map resolvers.
 */
function eligible(pack: StoryPack, bindings: StoryBindings, ctx: StoryContext, eventId: string): StoryEvent | undefined {
  const e = pack.events.find(e => e.id === eventId), stage = e && pack.stages.find(s => s.id === e.stage);
  if (!e || !stage || !idOk(bindings.sectId) || bindings.sectId !== ctx.memberSectId || ctx.blocked ||
    !Number.isInteger(ctx.stage) || ctx.stage < e.stage || ctx.stage > 10 || ctx.realm < stage.minRealm || !phaseOk(ctx.phase) ||
    (ctx.phase === 'resolved') !== ctx.sealResolved || Object.hasOwn(ctx.history, e.id) ||
    !e.requires.every(c => storyConditionMet(c, ctx))) return;
  if (Object.entries(ctx.history).some(([id, choice]) => !pack.events.some(e => e.id === id && e.choices.some(c => c.id === choice)))) return;
  const actor = Object.hasOwn(bindings.actorIds, e.actor) ? bindings.actorIds[e.actor] : undefined;
  if (!actor || !ctx.presentActors.includes(actor) || !ctx.awakeActors.includes(actor)) return;
  const places = [e.place, ...(e.alternatePlaces ?? [])];
  if (!places.some(p => Object.hasOwn(bindings.locationIds, p) && bindings.locationIds[p] === ctx.loc)) return;
  return e;
}
function choiceReady(c:StoryChoice,b:StoryBindings,ctx:StoryContext):boolean {
 return (c.requires??[]).every(r=>storyConditionMet(r,ctx))&&(c.witnesses??[]).every(key=>{
  const id=b.actorIds[key];return !!id&&ctx.presentActors.includes(id)&&ctx.awakeActors.includes(id);
 });
}
export function storyEventPreview(pack: StoryPack, bindings: StoryBindings, ctx: StoryContext, eventId: string) {
  const e = eligible(pack, bindings, ctx, eventId); if (!e) return null;
  return { id: e.id, title: e.title, text: e.scene[ctx.phase],
    choices: e.choices.map(c => ({ id: c.id, label: c.label, enabled: choiceReady(c,bindings,ctx),
      ...(!choiceReady(c,bindings,ctx) ? { reason: c.lockedText ?? '请先核实这条选择需要的线索。' } : {}) })),
    echoes: [...(e.bridgeEchoes ?? []).filter(x => ctx.knownBridges?.includes(x.bridge)).map(x => x.text),
      ...e.echoes.filter(x => Object.hasOwn(ctx.history, x.event) && ctx.history[x.event] === x.choice).map(x => x.text)].slice(0, 2) };
}
export function planStoryChoice(pack: StoryPack, bindings: StoryBindings, ctx: StoryContext, eventId: string, choiceId: string) {
  const e = eligible(pack, bindings, ctx, eventId), c = e?.choices.find(c => c.id === choiceId);
  if (!e || !c || !choiceReady(c,bindings,ctx)) return null;
  return { packId: pack.id, packVersion: pack.version, sectId: bindings.sectId, eventId: e.id, choiceId: c.id,
    text: c.outcome[ctx.phase], grants: [...c.grants], ...(c.attitude ? { attitude: { ...c.attitude } } : {}),
    ...(c.sharedRequest && ctx.phase === 'before' ? { sharedRequest: c.sharedRequest } : {}) };
}
