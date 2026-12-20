/** C2-05: durable pre-request reservations in existing world_meta, zero schema migration.
 * One bounded row per owner: current+previous **real day** (C2-04b / D-265); failed/in-flight calls consume quota.
 * A process restart cannot restore spent quota. clearWorld() removes the same ledger.
 * v1 ledgers were keyed by world day; they are dropped on first touch (no refund, no carry-over).
 */
import { getDb } from '../driver.ts';
import type { AiBudgetReservation } from '../../game/ai-budget.ts';
import { LivingWorldBudgetError } from '../../game/ai-budget.ts';
import { reserveLwBudget, settleLwBudget } from '../../domain/living-world/budget-policy.ts';
import type { LwBudgetState } from '../../domain/living-world/contracts.ts';
import { reserveChatAdjudicationWithinTransaction } from './npc-chat-adjudication-repo.ts';

interface DayCount { total: number; kinds: Record<string, number>; templates: Record<string, number>; npcs?: Record<string, number> }
interface Ledger {
  livingWorld?: LwBudgetState;
  latest: number;
  days: Record<string, DayCount>;
  lifetime: Record<string, number>;
  /** Per-instance counters carry the real day they were first used, so they prune with the day window.
   * `once` marks (C2-11d / D-310 `oncePerInstance`) are never pruned: bounded by the rule-owned instance count. */
  instances: Record<string, { day: number; n: number; once?: true }>;
}
function count(v: unknown): number {
  if (!Number.isSafeInteger(v) || Number(v) < 0) throw new Error('ai_budget_corrupt');
  return Number(v);
}
export function aiBudgetLedgerKey(owner: string): string {
  return 'ai:budget:v2:' + encodeURIComponent(owner);
}
const legacyLedgerKey = (owner: string): string => 'ai:budget:v1:' + encodeURIComponent(owner);

/** The new paid adjudicator must fail closed on any damaged retained shared counters.
 * Existing call kinds keep their established ledger compatibility behavior. */
function validSharedCountersForAdjudication(value: unknown): boolean {
  const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const integer = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const counters = (v: unknown): v is Record<string, number> => record(v) && Object.values(v).every(integer);
  if (!record(value) || !integer(value.latest) || !record(value.days) || !counters(value.lifetime) || !record(value.instances)) return false;
  const days = Object.entries(value.days);
  if (!days.length || days.length > 2 || !Object.hasOwn(value.days, String(value.latest))) return false;
  for (const [key, d] of days) {
    if (!/^(0|[1-9][0-9]*)$/.test(key) || !integer(Number(key)) || Number(key) < value.latest - 1 || Number(key) > value.latest ||
      !record(d) || !integer(d.total) || !counters(d.kinds) || !counters(d.templates) ||
      d.npcs !== undefined && !counters(d.npcs) || Object.values(d.kinds).reduce((a, b) => a + b, 0) !== d.total) return false;
  }
  return Object.values(value.instances).every(v => record(v) && integer(v.day) && integer(v.n) &&
    (v.once === undefined || v.once === true));
}

export function reserveAiBudget(r: AiBudgetReservation): boolean {
  const db = getDb();
  try { db.exec('BEGIN IMMEDIATE'); }
  catch(error) {
    const code=error&&typeof error==='object'?(error as {errcode?:unknown}).errcode:undefined;
    // No transaction or reservation exists yet. A busy adjudicator must stay unadmitted.
    if((r.kind==='npc_chat_adjudication'||r.chatAdjudication!==undefined)&&(code===5||code===6))return false;
    throw error;
  }
  try {
    db.prepare('DELETE FROM world_meta WHERE key = ?').run(legacyLedgerKey(r.owner));
    const key = aiBudgetLedgerKey(r.owner);
    const row = db.prepare('SELECT value FROM world_meta WHERE key = ?').get(key) as { value: string } | undefined;
    const parsed = row ? JSON.parse(row.value) as Partial<Ledger> : undefined;
    if (row && (r.kind === 'npc_chat_adjudication' || r.chatAdjudication !== undefined) && !validSharedCountersForAdjudication(parsed)) {
      throw Error('ai_budget_corrupt');
    }
    const ledger: Ledger = {
      latest: parsed?.latest ?? r.day, days: parsed?.days ?? {},
      lifetime: parsed?.lifetime ?? {}, instances: parsed?.instances ?? {},
      ...(parsed?.livingWorld !== undefined ? { livingWorld: parsed.livingWorld } : {})
    };
    let nextLivingWorld: LwBudgetState | undefined;
    if (r.livingWorld) {
      if (r.owner !== 'shared' || r.scope !== 'shared' || r.kind !== 'cognition'
        || r.livingWorld.day !== r.day || r.livingWorld.npcId !== r.npcId) {
        throw new LivingWorldBudgetError('scope_denied');
      }
      const reserved = reserveLwBudget(ledger.livingWorld, r.livingWorld);
      if (!reserved.ok) throw new LivingWorldBudgetError(reserved.reason);
      nextLivingWorld = reserved.value.state;
    }
    count(ledger.latest);
    if (r.livingWorld && r.day < ledger.latest) throw new LivingWorldBudgetError('clock_rollback');
    if ((r.kind === 'npc_chat_adjudication' || r.chatAdjudication) && r.day < ledger.latest) {
      db.exec('ROLLBACK'); return false;
    }
    if (r.day < ledger.latest - 1) { db.exec('COMMIT'); return false; }
    ledger.latest = Math.max(ledger.latest, r.day);
    for (const day of Object.keys(ledger.days)) {
      if (Number(day) < ledger.latest - 1) delete ledger.days[day];
    }
    for (const [id, rec] of Object.entries(ledger.instances)) {
      if (rec?.once === true) continue;
      if (count(rec?.day) < ledger.latest - 1) delete ledger.instances[id];
    }
    const day = ledger.days[String(r.day)] ?? { total: 0, kinds: {}, templates: {} };
    const total = count(day.total);
    const used = count(day.kinds[r.kind] ?? 0);
    const npcKey = r.npcId ? r.kind + ':' + r.npcId : '';
    const npcUsed = npcKey ? count(day.npcs?.[npcKey] ?? 0) : 0;
    const template = r.subtemplate ? r.subtemplate + (r.instanceId ? ':' + r.instanceId : '') : '';
    /* 三种模板计数口径（互斥）：一生 / 每实例（不分日）/ 每现实日 */
    /* oncePerInstance（D-310）：日上限按子模板整体计（不带实例），另有「每实例一次」的第二道闸 */
    const dayTemplate = r.oncePerInstance ? (r.subtemplate ?? '') : template;
    const templateCount = r.lifetime ? count(ledger.lifetime[r.subtemplate ?? ''] ?? 0)
      : r.perInstance ? count(ledger.instances[template]?.n ?? 0)
      : count(day.templates[dayTemplate] ?? 0);
    const instanceUsed = r.oncePerInstance && template ? count(ledger.instances[template]?.n ?? 0) : 0;
    if (total >= r.totalLimit || used >= r.limit
      || (r.npcLimit !== undefined && npcUsed >= r.npcLimit)
      || (r.templateLimit !== undefined && templateCount >= r.templateLimit)
      || (r.oncePerInstance && instanceUsed >= 1)) { db.exec('COMMIT'); return false; }
    if (r.kind === 'npc_chat_adjudication' || r.chatAdjudication !== undefined) {
      const chat = reserveChatAdjudicationWithinTransaction(r);
      if (!chat.admitted) {
        // Crash recovery must persist its seal even though this new call is denied.
        // Original shared counts have not been incremented at this point.
        db.exec(chat.commitRecovery ? 'COMMIT' : 'ROLLBACK'); return false;
      }
    }
    day.total = total + 1;
    day.kinds[r.kind] = used + 1;
    if (npcKey) { day.npcs ??= {}; day.npcs[npcKey] = npcUsed + 1; }
    if (r.lifetime && r.subtemplate) ledger.lifetime[r.subtemplate] = templateCount + 1;
    else if (r.perInstance && template) ledger.instances[template] = { day: ledger.instances[template]?.day ?? r.day, n: templateCount + 1 };
    else if (dayTemplate) day.templates[dayTemplate] = templateCount + 1;
    if (r.oncePerInstance && template) ledger.instances[template] = { day: r.day, n: instanceUsed + 1, once: true };
    ledger.days[String(r.day)] = day;
    if (nextLivingWorld) ledger.livingWorld = nextLivingWorld;
    db.prepare('INSERT INTO world_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(ledger));
    db.exec('COMMIT');
    return true;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Token settlement shares the same row/transaction; ordinary counters never refund. */
export function settleLivingWorldAiBudget(id: string, input: number | null, output: number | null): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const key = aiBudgetLedgerKey('shared');
    const row = db.prepare('SELECT value FROM world_meta WHERE key = ?').get(key) as { value: string } | undefined;
    const ledger = row ? JSON.parse(row.value) as Ledger : undefined;
    if (!ledger?.livingWorld) throw new LivingWorldBudgetError('budget_unavailable');
    const settled = settleLwBudget(ledger.livingWorld, id, input, output);
    if (!settled.ok) throw new LivingWorldBudgetError(settled.reason);
    ledger.livingWorld = settled.value;
    db.prepare('UPDATE world_meta SET value = ? WHERE key = ?').run(JSON.stringify(ledger), key);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Detached read for admission diagnostics and restart recovery. */
export function livingWorldBudgetSnapshot(): LwBudgetState | undefined {
  const row = getDb().prepare('SELECT value FROM world_meta WHERE key = ?').get(aiBudgetLedgerKey('shared')) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as Ledger).livingWorld : undefined;
}
