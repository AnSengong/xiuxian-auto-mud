/** Closed, bounded rule ledger. No prose, AI output, inventory or old-story cursors. */
export const DAILY_LIFE_KEY = 'npc_daily_life_v1';
export const DAILY_KINDS = ['herb_observation', 'canteen_exchange', 'scroll_closing'] as const;
export type DailyKind = typeof DAILY_KINDS[number];
export type DailyStop = 'disabled' | 'expired' | 'binding_changed' | 'unavailable' | 'interrupted_twice' | 'clock_reversed';
export interface DailyCandidate {
  kind: DailyKind; circle: string; actors: [string] | [string, string]; loc: string; binding: string;
}
export interface DailyEpisode extends DailyCandidate {
  id: number; started: number; deadline: number;
  phase: 'reserved' | 'interacting' | 'yielded'; resumes: 0 | 1;
  eventIds: number[];
}
export interface DailyReceipt extends DailyCandidate {
  id: number; at: number; outcome: 'completed' | DailyStop; eventIds: number[];
}
export interface DailyLedger {
  version: 1; serial: number; clock: number; cursor: number; eventHighWater: number;
  /** Permanent per-circle high water, independent of recent receipt eviction. */
  attempts: { circle: string; day: number }[];
  active: DailyEpisode[]; receipts: DailyReceipt[];
  witnesses: { playerId: string; eventIds: number[] }[];
}
export interface BlockedDailyLedger { blocked: true; reason: 'invalid' | 'future'; raw: string }
export type DailyStorage = DailyLedger | BlockedDailyLedger;

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string) => Object.keys(v).sort().join(',') === keys.split(' ').sort().join(',');
const nat = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const ident = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_:-]{1,128}$/.test(v);
const ids = (v: unknown, max: number): v is number[] => Array.isArray(v) && v.length <= max && new Set(v).size === v.length && v.every(n => nat(n) && n > 0);
const stops: readonly string[] = ['completed','disabled','expired','binding_changed','unavailable','interrupted_twice','clock_reversed'];
const baseKeys = 'kind circle actors loc binding id';
function base(v: Record<string, unknown>): boolean {
  return DAILY_KINDS.includes(v.kind as DailyKind) && ident(v.circle) && ident(v.loc)
    && Array.isArray(v.actors) && v.actors.length === (v.kind === 'scroll_closing' ? 1 : 2) && v.actors.every(ident) && new Set(v.actors).size === v.actors.length
    && typeof v.binding === 'string' && /^[A-Za-z0-9_:|,-]{1,1024}$/.test(v.binding) && nat(v.id) && v.id > 0;
}
/** Missing means no history; invalid/future means sealed raw storage, never an empty replayable ledger. */
export function parseDailyLedger(raw: string | undefined): DailyStorage | undefined {
  if (raw === undefined) return undefined;
  const fail = (reason: BlockedDailyLedger['reason'] = 'invalid'): BlockedDailyLedger => ({ blocked: true, reason, raw });
  if (raw.length > 262144) return fail();
  let v: unknown; try { v = JSON.parse(raw); } catch { return fail(); }
  if (!object(v)) return fail();
  if (typeof v.version === 'number' && v.version > 1) return fail('future');
  if (v.version !== 1 || !exact(v,'version serial clock cursor eventHighWater attempts active receipts witnesses')
    || !nat(v.serial) || !nat(v.clock) || !nat(v.cursor) || !nat(v.eventHighWater)
    || !Array.isArray(v.attempts) || v.attempts.length > 64
    || !Array.isArray(v.active) || v.active.length > 2
    || !Array.isArray(v.receipts) || v.receipts.length > 256
    || !Array.isArray(v.witnesses) || v.witnesses.length > 128) return fail();
  const circles = new Set<string>(), actors = new Set<string>(), episodeIds = new Set<number>(), eventIds = new Set<number>();
  for (const a of v.attempts) {
    if (!object(a) || !exact(a,'circle day') || !ident(a.circle) || !nat(a.day) || a.day < 1
      || a.day > Math.floor(v.clock / 12) + 1 || circles.has(a.circle)) return fail();
    circles.add(a.circle);
  }
  for (const a of v.active) {
    if (!object(a) || !exact(a,baseKeys+' started deadline phase resumes eventIds') || !base(a)
      || !nat(a.started) || !nat(a.deadline) || a.deadline !== a.started + 4 || a.started > v.clock
      || !['reserved','interacting','yielded'].includes(String(a.phase)) || ![0,1].includes(Number(a.resumes))
      || typeof a.resumes !== 'number' || !ids(a.eventIds,a.kind === 'scroll_closing' ? 0 : 1) || (a.phase === 'reserved' && a.eventIds.length)
      || (a.phase === 'interacting' && !a.eventIds.length)) return fail();
    for (const actor of a.actors as string[]) { if (actors.has(actor)) return fail(); actors.add(actor); }
  }
  const counts = new Map<string,number>();
  for (const a of v.receipts) {
    if (!object(a) || !exact(a,baseKeys+' at outcome eventIds') || !base(a) || !nat(a.at) || a.at > v.clock
      || !stops.includes(String(a.outcome)) || !ids(a.eventIds,a.kind === 'scroll_closing' ? 1 : 2)
      || (a.outcome === 'completed' && a.eventIds.length !== (a.kind === 'scroll_closing' ? 1 : 2))) return fail();
    for (const actor of a.actors as string[]) {
      const count = (counts.get(actor) ?? 0) + 1; if (count > 4) return fail(); counts.set(actor,count);
    }
  }
  for (const a of [...v.active, ...v.receipts] as Array<DailyEpisode | DailyReceipt>) {
    const attempt = (v.attempts as DailyLedger['attempts']).find(row => row.circle === a.circle);
    if (a.id > v.serial || episodeIds.has(a.id) || !attempt
      || ('started' in a && attempt.day < Math.floor(a.started / 12) + 1)) return fail();
    episodeIds.add(a.id);
    for (const id of a.eventIds) { if (eventIds.has(id) || id > v.eventHighWater) return fail(); eventIds.add(id); }
  }
  const players = new Set<string>();
  for (const a of v.witnesses) {
    if (!object(a) || !exact(a,'playerId eventIds') || !ident(a.playerId) || !ids(a.eventIds,32)
      || a.eventIds.some(id => id > Number(v.eventHighWater)) || players.has(a.playerId)) return fail();
    players.add(a.playerId);
  }
  return v as unknown as DailyLedger;
}
export function serializeDailyLedger(value: DailyStorage | undefined): string | undefined {
  if (!value) return undefined;
  if ('blocked' in value) return value.raw;
  const raw = JSON.stringify(value), parsed = parseDailyLedger(raw);
  if (!parsed || 'blocked' in parsed) throw new Error('invalid npc daily life ledger');
  return raw;
}
export function dailyLedger(value: DailyStorage | undefined): DailyLedger | undefined {
  return value && !('blocked' in value) ? value : undefined;
}
