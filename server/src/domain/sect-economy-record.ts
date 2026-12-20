import { SECT_DAILIES, type SectDailyKey } from './data/sect-economy.ts';
import { parseDualWindowCounter, type DualWindowCounter } from './chapter2-quota.ts';
import { isSectLessonKey, type SectLessonKey } from './data/sect-lessons.ts';
import { parseSectShopLimitRecord } from './sect-shop-limit.ts';
/** AIQ-04 / D-301: locked at accept; execution uses the lock, so later recipe/config revisions never alter it. */
export interface QuestInstanceLock { id: string; rev: number; sect: string; steps: number; plan: string; reward: string }
export interface SectEconomyRecord {
  /** Opaque on disk: corrupt/future records must survive normal reads and saves. */
  purchaseLimit?: unknown;
  quota?: DualWindowCounter;
  seq?: number;
  task?: { seq: number; key: SectDailyKey; progress: number; recipe?: QuestInstanceLock };
  completed?: number;
  dutyPeriod?: number; dutyCount?: number; dutyClaimPeriod?: number;
  stipendDay?: number; stipendRemainder?: number;
  donationDay?: number; fieldPeriod?: number; mentorExchangeDay?: number;
  exchangeSeq?: number;
  receipt?: string;
  outerDay?: number;
  lessonSeq?: number;
  freeLesson?: SectLessonKey;
  settlement?: { stage: 0 | 1 | 2 | 3 };
}
export const validCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** Malformed locks are dropped (task reads as a legacy instance); a lock never names another plan or reward. */
export function parseQuestLock(raw: unknown, key: SectDailyKey): QuestInstanceLock | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>;
  if (typeof v.id !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(v.id) || !validCount(v.rev) || v.rev < 1 ||
      typeof v.sect !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(v.sect) || !validCount(v.steps) || v.steps < 1 || v.steps > 9 ||
      (key === 'garden_forge' && v.steps !== 4) || v.plan !== `sect_daily:${key}:${v.steps}` || v.reward !== `sect_daily:${key}`) return undefined;
  return { id: v.id, rev: v.rev, sect: v.sect, steps: v.steps, plan: v.plan, reward: v.reward };
}
export function parseSectEconomyRecord(raw: unknown): SectEconomyRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const v = raw as Record<string, unknown>, out: SectEconomyRecord = {};
  if (Object.hasOwn(v, 'purchaseLimit')) {
    const parsed = parseSectShopLimitRecord(v.purchaseLimit);
    out.purchaseLimit = parsed.kind === 'valid' ? parsed.value : v.purchaseLimit;
  }
  const settlement = v.settlement as Record<string, unknown> | undefined;
  if (settlement && typeof settlement === 'object' && !Array.isArray(settlement) && validCount(settlement.stage) && settlement.stage <= 3) out.settlement = { stage: settlement.stage as 0 | 1 | 2 | 3 };
  for (const k of ['seq', 'completed', 'dutyPeriod', 'dutyCount', 'dutyClaimPeriod', 'stipendDay', 'donationDay', 'fieldPeriod', 'mentorExchangeDay', 'exchangeSeq'] as const)
    if (Object.hasOwn(v, k) && validCount(v[k])) out[k] = v[k];
  if (validCount(v.stipendRemainder) && v.stipendRemainder < 200) out.stipendRemainder = v.stipendRemainder;
  const quota = parseDualWindowCounter(v.quota); if (quota) out.quota = quota;
  const t = v.task as Record<string, unknown> | undefined;
  if (t && typeof t.key === 'string' && Object.hasOwn(SECT_DAILIES, t.key) && validCount(t.seq) && t.seq > 0 && t.seq === out.seq && validCount(t.progress)) {
    const key = t.key as SectDailyKey, lock = parseQuestLock(t.recipe, key);
    if ((key !== 'garden_forge' || lock) && t.progress <= (lock?.steps ?? SECT_DAILIES[key].steps)) out.task = { seq: t.seq, key, progress: t.progress, ...(lock ? { recipe: lock } : {}) };
  }
  if (typeof v.receipt === 'string' && v.receipt.length <= 600) out.receipt = v.receipt;
  if (validCount(v.outerDay)) out.outerDay = v.outerDay;
  if (validCount(v.lessonSeq)) out.lessonSeq = v.lessonSeq;
  if (isSectLessonKey(v.freeLesson)) out.freeLesson = v.freeLesson;
  return Object.keys(out).length ? out : undefined;
}
