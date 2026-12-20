/** Rule-owned opening source and read-only Knowledge projection. No SQL or NPC memory writes. */
import type { GameEvent, WorldState } from './types.ts';
import type { PublicClinicConfig } from './data/ch3-danxia-visitor.ts';
import { validatePublicClinic } from './data/ch3-danxia-visitor.ts';
import { knowledgeVisibleTo, isKnowledgeExpired } from './facts.ts';
import { clinicCanonical, clinicConfigRef, herbAnswer, openingBundle, validClinicClock, type Evidence, type OpeningNotice } from './ch3-clinic.ts';

export interface ClinicClock { worldId: string; tick: number; day: number; hour: number }
export interface ClinicHostContext extends ClinicClock {
  enabled: boolean; providerId: string; providerAt: string; available: boolean;
}
export interface ClinicOpeningPlan { clock: ClinicClock; event: GameEvent }
export interface ClinicSourceRecord {
  version: 1; notice: OpeningNotice; configRef: string; materials: readonly string[];
  /** Actual world_events row with display-only polish_text removed. */
  original: Record<string, unknown>;
}
export function clinicOpeningPlan(c: PublicClinicConfig, x: ClinicHostContext): ClinicOpeningPlan | null {
  validatePublicClinic(c);
  if (x.enabled !== true || x.available !== true || x.providerId !== c.staff.medical.id || x.providerAt !== c.service.id) return null;
  if (!validClinicClock(x)) return null;
  return { clock: { worldId: x.worldId, tick: x.tick, day: x.day, hour: x.hour }, event: {
    t: 'sys', audience: 'scene', loc: c.service.id, npcId: c.staff.medical.id, knowledgeSource: 'npc_routine',
    text: `${c.staff.medical.name}挂出第${x.day}日的接待准备单：核对药材登记、检查求助引导牌。登记目录列有${c.materials.join('、')}，仅作目录核对，不表示现货、到货或产地。`
  } };
}
export function clinicReceiptEvent(c: PublicClinicConfig, actorId: string, sourceEventId: number, work: 'check_register' | 'check_sign', state: string): GameEvent {
  const labels: Record<string, string> = { accepted: '已受理', inspected: '已现场检查', completed: '已交回核对结果', withdrawn: '已撤回' };
  if (!labels[state]) throw Error('invalid_clinic_receipt_state');
  return { t: 'sys', audience: 'self', actor: actorId, loc: state === 'inspected' && work === 'check_sign' ? c.outer.id : c.service.id, causeEventId: sourceEventId,
    text: `${c.work[work].title}：${labels[state]}。本次公共协助不改变资源、宗籍、内门或师承。` };
}
export function clinicExpiryEvent(c: PublicClinicConfig, sourceEventId: number): GameEvent {
  return { t: 'sys', audience: 'scene', loc: c.service.id, npcId: c.staff.medical.id, causeEventId: sourceEventId,
    knowledgeSource: 'npc_routine', text: '当日接待准备单已关闭，未完成的工作已到期；历史回执仍可由本人查看。' };
}
export function originalClinicEvent(row: Record<string, unknown>): Record<string, unknown> {
  const { polish_text: _display, ...original } = row;
  return original;
}
export function eventMatchesClinic(row: Record<string, unknown>, e: GameEvent, tick: number): boolean {
  return Number.isSafeInteger(row.id) && Number(row.id) > 0 && row.tick === tick && row.kind === e.t && row.text === e.text
    && row.audience === e.audience && row.loc === (e.loc ?? null) && row.actor === (e.actor ?? null)
    && row.speaker === (e.speaker ?? null) && row.cause_event_id === (e.causeEventId ?? null)
    && row.others_only === null && row.memo === null;
}
/** Called only after the original Event Repository has assigned an ID in the host transaction. */
export function captureClinicSource(c: PublicClinicConfig, plan: ClinicOpeningPlan, nativeRow: Record<string, unknown>): ClinicSourceRecord {
  const actual = clinicOpeningPlan(c, { ...plan.clock, enabled: true, available: true,
    providerId: c.staff.medical.id, providerAt: c.service.id });
  if (!actual || clinicCanonical(actual) !== clinicCanonical(plan) || !eventMatchesClinic(nativeRow, plan.event, plan.clock.tick)) throw Error('uncommitted_clinic_source');
  const n: OpeningNotice = { eventId: Number(nativeRow.id), ...plan.clock, clinicId: c.id, hostSectId: c.hostSectId,
    issuerId: c.staff.medical.id, locationId: c.service.id, kind: 'clinic_open' };
  openingBundle(c, n);
  return { version: 1, notice: n, configRef: clinicConfigRef(c), materials: [...c.materials], original: originalClinicEvent(nativeRow) };
}
export function parseClinicSource(c: PublicClinicConfig, raw: unknown): ClinicSourceRecord | null {
  try {
    if (!raw || typeof raw !== 'object') return null;
    const s = raw as ClinicSourceRecord;
    if (s.version !== 1 || s.configRef !== clinicConfigRef(c) || !s.notice || !s.original
      || clinicCanonical(s.materials) !== clinicCanonical(c.materials) || Object.keys(s).length !== 5) return null;
    const { worldId, tick, day, hour } = s.notice;
    const plan = clinicOpeningPlan(c, { worldId, tick, day, hour, enabled: true, available: true,
      providerId: s.notice.issuerId, providerAt: s.notice.locationId });
    if (!plan) return null;
    const rebuilt = captureClinicSource(c, plan, s.original);
    return clinicCanonical(rebuilt) === clinicCanonical(s) ? rebuilt : null;
  } catch { return null; }
}
export function clinicEvidence(
  c: PublicClinicConfig, world: WorldState, worldId: string, npcId: string, viewerId: string,
  source: (id: number) => ClinicSourceRecord | undefined
): Evidence[] {
  if (npcId !== c.staff.herbs.id || !viewerId) return [];
  const known = knowledgeVisibleTo(world, npcId, viewerId).filter(k => k.origin?.source === 'npc_routine'
    && k.origin.aboutPlayer === undefined && k.state !== 'doubted' && k.ref.kind === 'event' && k.ref.id === k.sourceEventId
    && Number.isSafeInteger(k.sourceEventId) && k.sourceEventId! > 0).sort((a, b) => b.sourceEventId! - a.sourceEventId!);
  const seen = new Set<number>(), evidence: Evidence[] = [];
  for (const k of known) {
    if (seen.size >= 3) break;
    if (seen.has(k.sourceEventId!)) continue;
    seen.add(k.sourceEventId!);
    const s = source(k.sourceEventId!);
    if (!s || s.notice.worldId !== worldId || !parseClinicSource(c, s) || s.notice.tick > k.learnedAt || k.learnedAt > world.tick) continue;
    const sourceExpiry = openingBundle(c, s.notice).expiresAt;
    const knowledgeExpiry = typeof k.ttl === 'number' ? k.learnedAt + k.ttl : sourceExpiry;
    // Retain only an expiry marker for stale evidence; never copy perceived text into the reply.
    for (const material of s.materials) evidence.push({ material, npcId, eventId: s.notice.eventId, eventTick: s.notice.tick,
      learnedAt: k.learnedAt, sourceMatched: true, sourceVisible: true, scope: 'public', state: 'known',
      expiresAt: Math.min(sourceExpiry, isKnowledgeExpired(k, world.tick) ? world.tick : knowledgeExpiry) });
    if (evidence.length >= 6) break;
  }
  return evidence;
}
export function clinicHerbAnswer(c: PublicClinicConfig, world: WorldState, worldId: string, npcId: string, viewerId: string,
  material: string, source: (id: number) => ClinicSourceRecord | undefined) {
  const answer = herbAnswer(c, npcId, viewerId, material, world.tick, clinicEvidence(c, world, worldId, npcId, viewerId, source));
  return answer.state === 'known' ? { ...answer, evidenceKind: 'public_register' as const, locationId: c.service.id } : answer;
}
