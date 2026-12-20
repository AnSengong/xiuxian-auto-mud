import { ITEMS } from './world-data.ts';
import type { ItemStack } from './types.ts';
import { parseRealmRecords, type RealmRecords } from './realm-records.ts';
import { realmPill } from './data/realm-pills.ts';
import { parseStoneWallet, type StoneWallet } from './stone-wallet.ts';
import { parseSectEconomyRecord, type SectEconomyRecord } from './sect-economy-record.ts';
import { DEFAULT_SECT_ID } from './data/sects.ts';
import { parseStoryRecord, type StoryRecord } from './story-record.ts';
import { parseArenaRecord } from './sect-arena.ts';
import { parseChapterClues, type ChapterClueRecord } from './chapter-clue-record.ts';
import type { ArenaRecord } from './data/sect-arena.ts';
export interface BreakthroughReceipt {
  cultivationKind?: 'foundation';
  policyVersion?: string;
  eventId?: number;
  seq: number; realm: number; at: number; success: boolean;
  mode: 'forced' | 'normal' | 'perfect'; loss: number; ganwuBefore: number; ganwuAfter: number;
  pills: string[]; text: string;
}
export interface PillSupport { name: string; remaining: number }

/** C2-03 / CH2-M0: persistence only; no eligibility, reward or migration. */
export const CHAPTER2_RANKS = ['registered', 'outer', 'inner', 'true'] as const;
export const CHAPTER2_PILL_GRADES = ['mortal', 'low', 'mid'] as const;
export type Chapter2Choice = 1 | 2 | 3;
export interface Chapter2Flags {
  /** C2-74: opaque invalid records survive saves; grants no gameplay rights. */
  observation?: unknown;
  /** C2-51b: finite private wishline clue receipts, bound to their origin sect. */
  clues?: ChapterClueRecord;
  /** C2-60b: private choice histories, separated by sect. No copied numeric progress. */
  story?: StoryRecord;
  sectId?: string;
  accounts?: Record<string, import('./sect-account.ts').SectAccount>;
  wallet?: StoneWallet;
  economy?: SectEconomyRecord;
  records?: RealmRecords;
  sect?: {
    /** 记名 / 外门 / 内门 / 真传。Parsing never grants a rank. */
    rank?: (typeof CHAPTER2_RANKS)[number];
    contribAvail?: number; contribTotal?: number;
    dutyCount?: number; dutyWindowStart?: number; lastStipendDay?: number;
    /** ★ C2-64 外门小比：本宗账里的届记录（round + 已交手对手）；坏档整份丢弃 = 视为未参赛 */
    arena?: ArenaRecord;
    /** E71: high-water paid round. Invalid data survives parsing and seals this reward. */
    arenaContributionRound?: unknown;
  };
  realmEvents?: { l3?: true; l6?: true; l9?: true };
  /** Ordered choice history for three nodes; mainline remains p.quests.ch2. */
  wishline?: { guard?: Chapter2Choice[]; see?: Chapter2Choice[]; path?: Chapter2Choice[] };
  breakthrough?: {
    ganwu?: number; demon?: boolean; streak?: number;
    /** World tick at cooldown expiry, not a wall-clock timestamp. */
    cooldownUntil?: number;
    cooldownUntilMs?: number; attemptSeq?: number; receipt?: BreakthroughReceipt;
    clear?: PillSupport; cultivation?: PillSupport;
    pill?: (typeof CHAPTER2_PILL_GRADES)[number]; eventBonus?: number;
  };
  /** Registered equipment name -> enhancement level (1..3). */
  enhance?: Record<string, number>;
  /** M3+ run record reserved; parsing creates no instance or actual inventory. */
  realmRuns?: {
    instanceId?: string; seed?: number; loot?: ItemStack[];
    day?: number; count?: number; tokens?: number;
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null ? value as Record<string, unknown> : undefined;
}
const own = (v: Record<string, unknown>, key: string): unknown => Object.hasOwn(v, key) ? v[key] : undefined;
const integer = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const finiteRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const nonempty = (v: object): boolean => Object.keys(v).length > 0;

/** Single read parser: drops unknown keys, malformed fields and empty groups; input untouched. */
export function parseChapter2(raw: unknown): Chapter2Flags | undefined {
  const value = record(raw);
  if (!value) return undefined;
  const result: Chapter2Flags = {};
  if(Object.hasOwn(value,'observation'))result.observation=own(value,'observation');
  const clues = parseChapterClues(own(value, 'clues')); if (clues) result.clues = clues;
  const story = parseStoryRecord(own(value, 'story')); if (story) result.story = story;
  const sectId = own(value, 'sectId');
  if (typeof sectId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(sectId)) result.sectId = sectId;
  const accounts = record(own(value, 'accounts'));
  if (accounts && Object.keys(accounts).length <= 32) {
    result.accounts = {};
    for (const [id, raw] of Object.entries(accounts)) {
      // `__proto__` passes the id pattern but, used as a key, would replace the table's prototype instead of adding an account.
      const a = record(raw); if (!a || id === '__proto__' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) continue;
      const parsed = parseChapter2({ sect: own(a, 'sect'), economy: own(a, 'economy') });
      const reputation=Object.getOwnPropertyDescriptor(a,'reputation');
      if (parsed || reputation&&'value' in reputation) result.accounts[id] = { ...(parsed?.sect ? { sect: parsed.sect } : {}), ...(parsed?.economy ? { economy: parsed.economy } : {}),
        ...(reputation&&'value' in reputation?{reputation:reputation.value}:{}) };
    }
    if (!Object.keys(result.accounts).length) delete result.accounts;
  }
  const wallet = parseStoneWallet(own(value, 'wallet')); if (wallet) result.wallet = wallet;
  const economy = parseSectEconomyRecord(own(value, 'economy')); if (economy) result.economy = economy;
  const records = parseRealmRecords(own(value, 'records'));
  if (records) result.records = records;
  const sect = record(own(value, 'sect'));
  if (sect) {
    const out: NonNullable<Chapter2Flags['sect']> = {};
    const rank = own(sect, 'rank');
    if (CHAPTER2_RANKS.includes(rank as typeof CHAPTER2_RANKS[number])) out.rank = rank as typeof CHAPTER2_RANKS[number];
    for (const key of ['contribAvail', 'contribTotal', 'dutyCount', 'dutyWindowStart', 'lastStipendDay'] as const) {
      const n = own(sect, key);
      if (integer(n)) out[key] = n;
    }
    const arena = parseArenaRecord(own(sect, 'arena'));
    if (arena) out.arena = arena;
    if (Object.hasOwn(sect, 'arenaContributionRound')) out.arenaContributionRound = own(sect, 'arenaContributionRound');
    if (nonempty(out)) result.sect = out;
  }
  const events = record(own(value, 'realmEvents'));
  if (events) {
    const out: NonNullable<Chapter2Flags['realmEvents']> = {};
    for (const key of ['l3', 'l6', 'l9'] as const) if (own(events, key) === true) out[key] = true;
    if (nonempty(out)) result.realmEvents = out;
  }
  const wishes = record(own(value, 'wishline'));
  if (wishes) {
    const out: NonNullable<Chapter2Flags['wishline']> = {};
    for (const key of ['guard', 'see', 'path'] as const) {
      const choices = own(wishes, key);
      // Never filter/truncate history: that would shift choices onto different nodes.
      if (Array.isArray(choices) && choices.length > 0 && choices.length <= 3 &&
          Array.from(choices).every(c => c === 1 || c === 2 || c === 3)) out[key] = choices.slice() as Chapter2Choice[];
    }
    if (nonempty(out)) result.wishline = out;
  }
  const breakthrough = record(own(value, 'breakthrough'));
  if (breakthrough) {
    const out: NonNullable<Chapter2Flags['breakthrough']> = {};
    const ganwu = own(breakthrough, 'ganwu');
    if (finiteRange(ganwu, 0, 100)) out.ganwu = ganwu;
    const demon = own(breakthrough, 'demon');
    if (typeof demon === 'boolean') out.demon = demon;
    for (const key of ['streak', 'cooldownUntil', 'cooldownUntilMs', 'attemptSeq'] as const) {
      const n = own(breakthrough, key);
      if (integer(n)) out[key] = n;
    }
    const pill = own(breakthrough, 'pill');
    if (CHAPTER2_PILL_GRADES.includes(pill as typeof CHAPTER2_PILL_GRADES[number])) out.pill = pill as typeof CHAPTER2_PILL_GRADES[number];
    const bonus = own(breakthrough, 'eventBonus');
    if (finiteRange(bonus, 0, 1)) out.eventBonus = bonus;
    for (const key of ['clear', 'cultivation'] as const) {
      const s = record(own(breakthrough, key));
      const def = s && typeof s.name === 'string' ? realmPill(s.name) : undefined;
      if (s && def?.realmPill?.kind === key && integer(s.remaining, def.realmPill.uses) && s.remaining > 0)
        out[key] = { name: s.name as string, remaining: s.remaining };
    }
    const receipt = record(own(breakthrough, 'receipt'));
    if (receipt && integer(receipt.seq) && receipt.seq > 0 && receipt.seq === out.attemptSeq &&
        integer(receipt.realm, receipt.cultivationKind === 'foundation' ? 9 : 8) && receipt.realm >= 1 && integer(receipt.at) && typeof receipt.success === 'boolean' &&
        (receipt.cultivationKind !== 'foundation' || (receipt.realm === 9 && receipt.success === true && receipt.mode === 'perfect' && receipt.loss === 0 && Array.isArray(receipt.pills) && receipt.pills.length === 0 && typeof receipt.policyVersion === 'string' && receipt.policyVersion.length > 0 && receipt.policyVersion.length <= 100)) &&
        ['forced', 'normal', 'perfect'].includes(String(receipt.mode)) && integer(receipt.loss) &&
        finiteRange(receipt.ganwuBefore, 0, 100) && finiteRange(receipt.ganwuAfter, 0, 100) &&
        Array.isArray(receipt.pills) && receipt.pills.length <= 2 && receipt.pills.every(n => typeof n === 'string' &&
          ['breakthrough', 'protect'].includes(realmPill(n)?.realmPill?.kind ?? '')) &&
        typeof receipt.text === 'string' && receipt.text.length > 0 && receipt.text.length <= 1000) {
      out.receipt = { seq: receipt.seq, realm: receipt.realm, at: receipt.at, success: receipt.success,
        mode: receipt.mode as BreakthroughReceipt['mode'], loss: receipt.loss, ganwuBefore: receipt.ganwuBefore,
        ganwuAfter: receipt.ganwuAfter, pills: receipt.pills.slice() as string[], text: receipt.text };
      if (integer(receipt.eventId) && receipt.eventId > 0) out.receipt.eventId = receipt.eventId;
      if (receipt.cultivationKind === 'foundation') { out.receipt.cultivationKind = 'foundation'; out.receipt.policyVersion = receipt.policyVersion as string; }
    }
    if (nonempty(out)) result.breakthrough = out;
  }
  const enhance = record(own(value, 'enhance'));
  if (enhance) {
    const out: Record<string, number> = {};
    for (const [name, level] of Object.entries(enhance)) {
      if (Object.hasOwn(ITEMS, name) && ITEMS[name]?.slot && integer(level, 3) && level >= 1) out[name] = level;
    }
    if (nonempty(out)) result.enhance = out;
  }
  const runs = record(own(value, 'realmRuns'));
  if (runs) {
    const out: NonNullable<Chapter2Flags['realmRuns']> = {};
    const id = own(runs, 'instanceId');
    if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) out.instanceId = id;
    const seed = own(runs, 'seed');
    if (integer(seed, 0xffffffff)) out.seed = seed;
    for (const key of ['day', 'count', 'tokens'] as const) {
      const n = own(runs, key);
      if (integer(n)) out[key] = n;
    }
    const loot = own(runs, 'loot');
    if (Array.isArray(loot)) {
      const valid: ItemStack[] = [];
      for (const entry of loot) {
        const item = record(entry);
        if (!item) continue;
        const name = own(item, 'name'), n = own(item, 'n');
        if (typeof name === 'string' && Object.hasOwn(ITEMS, name) && integer(n) && n > 0) valid.push({ name, n });
      }
      if (valid.length) out.loot = valid;
    }
    if (nonempty(out)) result.realmRuns = out;
  }
  const originalAccount = result.accounts?.[DEFAULT_SECT_ID];
  if (originalAccount) { result.sect = originalAccount.sect; result.economy = originalAccount.economy; }
  return nonempty(result) ? result : undefined;
}
