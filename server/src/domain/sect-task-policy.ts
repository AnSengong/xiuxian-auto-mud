import { SECT_DAILIES, SECT_WORK_DEPARTMENTS, type SectDailyKey } from './data/sect-economy.ts';
import { admitDualWindow, CH2_DUAL_WINDOWS, type DualWindowCounter } from './chapter2-quota.ts';
export function taskDepartment(key: SectDailyKey, progress: number) {
  const list = SECT_WORK_DEPARTMENTS[key]; return list[Math.min(progress, list.length - 1)]!;
}
export function taskMaterials(key: SectDailyKey): readonly string[] {
  const row = SECT_DAILIES[key]; return 'extraMaterial' in row ? [row.material, row.extraMaterial] : [row.material];
}
export function taskCredit(key: SectDailyKey): number {
  const row = SECT_DAILIES[key]; return 'completionCredit' in row ? row.completionCredit : 1;
}
/** Reserve all slots in a pure preview; commit only the returned final counter. */
export function taskQuota(counter: DualWindowCounter | undefined, worldDay: number, realDay: number, key: SectDailyKey) {
  const row = SECT_DAILIES[key], cost = 'quotaCost' in row ? row.quotaCost : 1;
  let result = admitDualWindow(counter, { worldDay, realDay }, CH2_DUAL_WINDOWS.dailyTask);
  for (let i = 1; i < cost && result.ok; i++) result = admitDualWindow(result.next, { worldDay, realDay }, CH2_DUAL_WINDOWS.dailyTask);
  return result;
}
