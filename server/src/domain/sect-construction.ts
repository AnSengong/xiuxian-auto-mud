import type { WorldState } from './types.ts';
import { FACILITIES, FACILITY_THRESHOLDS, type FacilityKey } from './data/sect-economy.ts';
import { validCount } from './sect-economy-record.ts';
import { markMetaChanged } from './persistence-change.ts';
import { DEFAULT_SECT_ID, sectConfig } from './data/sects.ts';
export interface FacilityState { level: number; points: number }
export type SectFacilities = Record<FacilityKey, FacilityState>;
export function freshFacilities(): SectFacilities {
  return { training: { level: 1, points: 0 }, vein: { level: 1, points: 0 }, field: { level: 1, points: 0 } };
}
export function facilityThresholds(id: string) { return sectConfig(id)?.rules?.thresholds ?? FACILITY_THRESHOLDS; }
export function parseFacilities(raw: unknown, id = DEFAULT_SECT_ID): SectFacilities {
  const out = freshFacilities();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(FACILITIES) as FacilityKey[]) {
    const v = (raw as Record<string, unknown>)[key] as FacilityState | undefined;
    if (v && validCount(v.level) && v.level >= 1 && v.level <= 5 && validCount(v.points) &&
        (v.level === 5 ? v.points === 0 : v.points < facilityThresholds(id)[v.level - 1]!)) out[key] = { level: v.level, points: v.points };
  }
  return out;
}
export function facilitiesOf(w: WorldState, id = DEFAULT_SECT_ID): SectFacilities { return (id === DEFAULT_SECT_ID ? w.sectFacilities : undefined) ?? w.sectFacilityAccounts?.[id] ?? freshFacilities(); }
export function constructionAfter(v: FacilityState, points: number, id = DEFAULT_SECT_ID): FacilityState {
  let level = v.level, balance = v.points + points;
  while (level < 5 && balance >= facilityThresholds(id)[level - 1]!) balance -= facilityThresholds(id)[level++ - 1]!;
  return { level, points: level === 5 ? 0 : balance };
}
export function addConstruction(w: WorldState, key: FacilityKey, points: number, id = DEFAULT_SECT_ID): void {
  const f = facilitiesOf(w, id); f[key] = constructionAfter(f[key], points, id);
  (w.sectFacilityAccounts ??= {})[id] = f;
  if (id === DEFAULT_SECT_ID) w.sectFacilities = f;
  markMetaChanged(w, 'sectFacilities');
}
/** Only completed cultivation cycles in the actual room benefit. */
export function sectMeditationMultiplier(w: WorldState, loc: string, id = DEFAULT_SECT_ID): number {
  return loc === sectConfig(id)?.departments.training ? 1 + facilitiesOf(w, id).training.level * 0.02 : 1;
}
export function serializeFacilityAccounts(w: WorldState): string {
  const accounts = { ...w.sectFacilityAccounts };
  if (w.sectFacilities) accounts[DEFAULT_SECT_ID] = w.sectFacilities;
  return JSON.stringify({ version: 2, accounts });
}
export function parseFacilityAccounts(raw: unknown): Record<string, SectFacilities> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { [DEFAULT_SECT_ID]: freshFacilities() };
  const v = raw as Record<string, unknown>;
  if (v.version !== 2) return { [DEFAULT_SECT_ID]: parseFacilities(raw) };
  const out: Record<string, SectFacilities> = {};
  if (v.accounts && typeof v.accounts === 'object' && !Array.isArray(v.accounts))
    for (const [id, f] of Object.entries(v.accounts)) if (id !== '__proto__' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) out[id] = parseFacilities(f, id);
  return out;
}
