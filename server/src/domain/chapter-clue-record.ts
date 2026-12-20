/** C2-51b: three existing wishline clues; no automatic admission of future facts. */
export const CHAPTER_CLUE_SOURCES = [
  { factId: 'ch2_seal_funds_squeezed', node: 'wl_guard_2', line: 'guard', step: 2, choice: 3 },
  { factId: 'ch2_backhill_lamp_ritual', node: 'wl_see_2', line: 'see', step: 2, choice: 2 },
  { factId: 'ch2_zhenlingsha_from_alchemy', node: 'wl_path_3', line: 'path', step: 3, choice: 2 }
] as const;
export type ChapterClueId = typeof CHAPTER_CLUE_SOURCES[number]['factId'];
export interface ChapterClueReceipt { eventId: number; npcId: string; loc: string; tick: number; mode: 'choice' | 'review' }
/** Wishline is currently a single three-line record. Protection binds it to ONE origin sect, max three receipts. */
export interface ChapterClueRecord { version: 1; ownerId: string; sectId: string; receipts: Partial<Record<ChapterClueId, ChapterClueReceipt>>; blocked?: true }
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x) && [Object.prototype, null].includes(Object.getPrototypeOf(x));
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(x) && !['__proto__','constructor','prototype'].includes(x);
const integer = (x: unknown, min = 0): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
const sealed = (): ChapterClueRecord => ({ version: 1, ownerId: '', sectId: '', receipts: {}, blocked: true });
export function parseChapterClues(raw: unknown): ChapterClueRecord | undefined {
  if (raw === undefined) return;
  if (!object(raw) || raw.version !== 1 || !id(raw.ownerId) || !id(raw.sectId) || raw.blocked !== undefined || !object(raw.receipts) || Object.keys(raw.receipts).length > CHAPTER_CLUE_SOURCES.length || Object.keys(raw).some(k => !['version','ownerId','sectId','receipts'].includes(k))) return sealed();
  const receipts: ChapterClueRecord['receipts'] = {};
  const eventIds = new Set<number>();
  for (const [key, row] of Object.entries(raw.receipts)) {
    if (!CHAPTER_CLUE_SOURCES.some(s => s.factId === key) || !object(row) || Object.keys(row).some(k => !['eventId','npcId','loc','tick','mode'].includes(k)) || !integer(row.eventId, 1) || !id(row.npcId) || !id(row.loc) || !integer(row.tick) || !['choice','review'].includes(String(row.mode)) || eventIds.has(row.eventId)) return sealed();
    eventIds.add(row.eventId);
    receipts[key as ChapterClueId] = { eventId: row.eventId, npcId: row.npcId, loc: row.loc, tick: row.tick, mode: row.mode as ChapterClueReceipt['mode'] };
  }
  return { version: 1, ownerId: raw.ownerId, sectId: raw.sectId, receipts };
}
