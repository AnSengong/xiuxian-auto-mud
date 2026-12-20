import { pledgeArchiveReceipt } from './pledge-state.ts';
import type { PlayerQuest, Player } from './types.ts';
/** Active tasks and visible history have separate quotas. Fingerprints never expire. */
export const MAX_QUEST_HISTORY = 64;
export function terminalQuest(q: PlayerQuest): boolean {
  return q.settledTick !== undefined || q.expiredTick !== undefined || q.closedTick !== undefined;
}
export function retainQuestLog(log: PlayerQuest[]): PlayerQuest[] {
  const recent = new Set(log.filter(terminalQuest).slice(-MAX_QUEST_HISTORY));
  // Cooldown and once-per-day bridge checks still read the original task records.
  const latestLapse = new Map<string, PlayerQuest>();
  const latestEntrust = new Map<string, PlayerQuest>();
  const bridgeDay = log.reduce((latest, q) => Math.max(latest, q.bridgedDay ?? -1), -1);
  for (const q of log) if (q.acceptedTick !== undefined && q.expiredTick !== undefined && q.expiresAt !== undefined && q.expiredTick >= q.expiresAt) {
    const old = latestLapse.get(q.issuerNpcId);
    if (!old || old.expiredTick! <= q.expiredTick) latestLapse.set(q.issuerNpcId, q);
  }
  for (const q of log) if (!q.objectives?.some(o => o.kind === 'defeat' && o.incidentId)) {
    const old = latestEntrust.get(q.issuerNpcId);
    if (!old || old.createdAtTick <= q.createdAtTick) latestEntrust.set(q.issuerNpcId, q);
  }
  const latestPledge = new Map<string, PlayerQuest>();
  for (const q of log) if (q.pledge) latestPledge.set(q.pledge.recipeId, q);
  const protectedRecords = new Set([...latestLapse.values(), ...latestEntrust.values(), ...latestPledge.values()]);
  return log.filter(q => !terminalQuest(q) || recent.has(q) || protectedRecords.has(q) || (bridgeDay >= 0 && q.bridgedDay === bridgeDay));
}
export function parseQuestArchive(raw: unknown, rawLog?: unknown): string[] {
  const ids = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200) : [];
  const log = Array.isArray(rawLog) ? rawLog.filter(q => q && typeof q === 'object' && !Array.isArray(q) &&
    typeof q.fingerprint === 'string' && q.fingerprint.length > 0 && q.fingerprint.length <= 200 &&
    typeof q.issuerNpcId === 'string' && Number.isInteger(q.createdAtTick) &&
    Array.isArray(q.objectives) && q.objectives.every((o: unknown) => !!o && typeof o === 'object')) as PlayerQuest[] : [];
  const retained = new Set(retainQuestLog(log));
  for (const q of log.filter(q => !retained.has(q))) {
    if (q && typeof q === 'object' && typeof q.fingerprint === 'string' && terminalQuest(q)) ids.push(q.fingerprint, ...pledgeArchiveReceipt(q));
  }
  return [...new Set(ids)];
}
export function compactQuestHistory(p: Player): void {
  const log = p.flags.questLog; if (!log) return;
  const kept = retainQuestLog(log), removed = log.filter(q => !kept.includes(q));
  if (removed.length) {
    p.flags.questArchive = [...new Set([...(p.flags.questArchive ?? []), ...removed.flatMap(q => [q.fingerprint, ...pledgeArchiveReceipt(q)])])];
    p.flags.questLog = kept;
  }
}
