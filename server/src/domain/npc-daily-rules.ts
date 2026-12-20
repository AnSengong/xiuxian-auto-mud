/** P1B execution contracts. P2/P3 attach authored scenes and the existing movement owners. */
import type { Player, WorldState } from './types.ts';
import { dailyLifeProfiles } from './npc-daily-life.ts';
import { dailyLedger, type DailyCandidate, type DailyEpisode, type DailyLedger, type DailyReceipt, type DailyStop } from './npc-daily-ledger.ts';
import { markMetaChanged } from './persistence-change.ts';
import { npcDutyOf } from './sect-duty-schedule.ts';
import { isAsleep, headingHome } from './npc-schedule.ts';
import { dutyOf, npcHasActiveSocialSession } from './social.ts';
import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { socialActorReserved, socialGoalOwnsNpc } from './living-world/social-reservation.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { herbLessonSource, sectPickleSource } from './npc-daily-sources.ts';

export function dailyHour(w: WorldState): number | undefined {
  if (!Number.isSafeInteger(w.day) || w.day < 1 || !Number.isInteger(w.hour) || w.hour < 0 || w.hour > 11) return;
  const n = (w.day - 1) * 12 + w.hour;
  return Number.isSafeInteger(n + 4) ? n : undefined;
}
/** Strong owners always win. This grants no movement permission, including to an on-duty actor. */
export function dailyActorBlock(w: WorldState, id: string, owners: ReadonlySet<string> = new Set()): 'unavailable' | 'player' | undefined {
  const p = dailyLifeProfiles().find(p => p.npcId === id), n = w.npc[id];
  if (!p || !n || n.departed || w.npcSchedule !== true || w.hour < 3 || dailyHour(w) === undefined
    || !p.allowedLocations.includes(n.loc) || owners.has(id) || isEscorted(w,id) || partyNpcReserved(w,id)
    || socialActorReserved(w,id) || socialGoalOwnsNpc(w,id) || isAsleep(w,id) || headingHome(w,id)) return 'unavailable';
  const duty = npcDutyOf(w,id);
  if (p.scope === 'sect' && (!duty?.onDuty || duty.owner !== p.sectId || duty.target !== n.loc)) return 'unavailable';
  if (npcHasActiveSocialSession(w,id)) return 'player';
  if (dutyOf(w,id).busy >= 2) return 'unavailable';
  return undefined;
}
/** Closed pair definitions, resolved through the current configuration. No old wine-story duplication. */
export function dailyDefinitions(w?: WorldState): DailyCandidate[] {
  const profiles = dailyLifeProfiles(), out: DailyCandidate[] = [];
  for (const a of profiles) {
    if (a.template === 'reader' && a.sectId) {
      out.push({kind:'scroll_closing',circle:'routine:'+a.sectId,actors:[a.npcId],loc:a.work,
        binding:['v1',a.npcId,a.work,a.closing,a.home].join('|')});
    }
    const partner = a.template === 'wanderer' ? 'herbalist' : a.template === 'helper' ? 'cook' : undefined;
    if (!partner) continue;
    const b = profiles.find(p => p.template === partner && p.scope === a.scope && p.sectId === a.sectId);
    if (!b) continue;
    const loc = b.work;
    if (!a.allowedLocations.includes(loc)) continue;
    out.push({ kind: a.scope === 'town' ? 'herb_observation' : 'canteen_exchange', circle: a.sectId ? 'sect:'+a.sectId : 'town',
      actors: [a.npcId,b.npcId], loc,
      binding: ['v1',a.npcId,a.work,a.closing,a.home,b.npcId,b.work,b.closing,b.home].join('|')
        +(a.scope==='town'&&w&&herbLessonSource(w)?'|lesson:'+herbLessonSource(w)!.id:'')
        +(a.sectId&&w&&sectPickleSource(w,a.sectId)?'|pickle:'+sectPickleSource(w,a.sectId)!.id:'') });
  }
  return out;
}
function same(a: DailyCandidate, b: DailyCandidate): boolean {
  return a.kind === b.kind && a.circle === b.circle && a.loc === b.loc && a.binding === b.binding
    && a.actors[0] === b.actors[0] && a.actors[1] === b.actors[1];
}
function enabled(w: WorldState): boolean {
  return w.npcDailyLifeEnabled === true && !(w.npcDailyLife && 'blocked' in w.npcDailyLife) && dailyHour(w) !== undefined;
}
function atScene(w: WorldState, c: DailyCandidate, owners: ReadonlySet<string>): boolean {
  return (c.kind !== 'scroll_closing' || w.hour === 8) && c.actors.every(id => w.npc[id]?.loc === c.loc && dailyActorBlock(w,id,owners) === undefined);
}
function samePeriod(now:number, e:DailyEpisode):boolean {
  return Math.floor(now/12)===Math.floor(e.started/12) && (now%12<9)===(e.started%12<9);
}
export function dailyReservations(w: WorldState): ReadonlySet<string> {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w);
  if (!enabled(w) || now === undefined || !l || now < l.clock) return new Set();
  return new Set(l.active.filter(e => e.phase !== 'yielded' && now < e.deadline).flatMap(e => e.actors));
}
/** Pure and observer-independent: reading candidates never creates a ledger or consumes quota. */
export function selectDailyCandidates(w: WorldState, owners: ReadonlySet<string> = new Set()): DailyCandidate[] {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w);
  if (!enabled(w) || now === undefined || (l && (now < l.clock || l.active.length >= 2))) return [];
  const definitions = dailyDefinitions(w).sort((a,b) => a.circle.localeCompare(b.circle));
  const offset = (l?.cursor ?? 0) % Math.max(1,definitions.length);
  return [...definitions.slice(offset),...definitions.slice(0,offset)].filter(c =>
    !l?.attempts.some(a => a.circle === c.circle && a.day >= w.day)
    && !l?.active.some(a => a.actors.some(id => c.actors.includes(id))) && atScene(w,c,owners));
}
function changed(w: WorldState): void { markMetaChanged(w,'npcDailyLife'); }
/** Call inside the host transaction. A selected but stale attempt spends its circle's daily quota. */
export function reserveDailyCandidate(w: WorldState, candidate: DailyCandidate, owners: ReadonlySet<string> = new Set()): DailyEpisode | undefined {
  if (!enabled(w) || !dailyDefinitions(w).some(c => same(c,candidate))) return;
  const now = dailyHour(w)!;
  const l = dailyLedger(w.npcDailyLife) ?? { version:1,serial:0,clock:now,cursor:0,eventHighWater:0,attempts:[],active:[],receipts:[],witnesses:[] } satisfies DailyLedger;
  if (now < l.clock || l.active.length >= 2 || l.serial >= Number.MAX_SAFE_INTEGER || l.cursor >= Number.MAX_SAFE_INTEGER
    || l.attempts.some(a => a.circle === candidate.circle && a.day >= w.day)
    || l.active.some(a => a.actors.some(id => candidate.actors.includes(id)))) return;
  const prior = l.attempts.find(a => a.circle === candidate.circle);
  if (!prior && l.attempts.length >= 64) return; // Never evict idempotency high water.
  if (prior) prior.day = w.day; else l.attempts.push({circle:candidate.circle,day:w.day});
  l.clock = now; l.cursor++; w.npcDailyLife = l; changed(w);
  if (!atScene(w,candidate,owners)) return;
  const e: DailyEpisode = { ...structuredClone(candidate),id:++l.serial,started:now,deadline:now+4,phase:'reserved',resumes:0,eventIds:[] };
  l.active.push(e); return structuredClone(e);
}
function prune(l: DailyLedger, now: number): void {
  const counts = new Map<string,number>();
  l.receipts = l.receipts.filter(r => now - r.at < 24).reverse().filter(r => {
    if (r.actors.some(a => (counts.get(a) ?? 0) >= 4)) return false;
    r.actors.forEach(a => counts.set(a,(counts.get(a) ?? 0)+1)); return true;
  }).slice(0,256).reverse();
}
function finish(w: WorldState, e: DailyEpisode, outcome: DailyReceipt['outcome'], now: number): void {
  const l = dailyLedger(w.npcDailyLife)!;
  const { started:_started,deadline:_deadline,phase:_phase,resumes:_resumes,...base } = e;
  l.active = l.active.filter(a => a.id !== e.id);
  l.receipts.push({...base,at:now,outcome}); prune(l,now); changed(w);
}
/** No movement or event fabrication, including recovery after an empty-server gap. */
export function maintainDailyLife(w: WorldState, owners: ReadonlySet<string> = new Set()): void {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w); if (!l || now === undefined) return;
  const before = JSON.stringify(l), definitions = dailyDefinitions(w);
  for (const e of [...l.active]) {
    let stop: DailyStop | undefined;
    if (w.npcDailyLifeEnabled !== true) stop = 'disabled';
    else if (now < l.clock) stop = 'clock_reversed';
    else if (now >= e.deadline) stop = 'expired';
    else if (!definitions.some(c => same(c,e))) stop = 'binding_changed';
    else if (!samePeriod(now,e) || e.actors.some(id => w.npc[id]?.loc !== e.loc || dailyActorBlock(w,id,owners) === 'unavailable')) stop = 'unavailable';
    else if (e.actors.some(id => dailyActorBlock(w,id,owners) === 'player')) {
      if (e.phase !== 'yielded') {
        if (e.resumes) stop = 'interrupted_twice'; else e.phase = 'yielded';
      }
    } else if (e.phase === 'yielded') {
      e.resumes = 1; e.phase = e.eventIds.length ? 'interacting' : 'reserved';
    }
    if (stop) finish(w,e,stop,Math.max(now,l.clock));
  }
  // Keep the high water even after clock reversal, receipt eviction, OFF and restart.
  l.clock = Math.max(now,l.clock); prune(l,l.clock);
  if (JSON.stringify(l) !== before) changed(w);
}
/** A host may only commit an already-persisted scene event, in that same world transaction. */
export function recordDailyStage(w: WorldState, episodeId: number, eventId: number, stage: 1 | 2,
  owners: ReadonlySet<string> = new Set()): boolean {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w), e = l?.active.find(e => e.id === episodeId);
  if (!enabled(w) || !l || !e || now === undefined || now < l.clock || now >= e.deadline
    || e.phase === 'yielded' || !samePeriod(now,e) || ![1,2].includes(stage) || e.eventIds.length !== stage-1
    || !Number.isSafeInteger(eventId) || eventId <= l.eventHighWater || !dailyDefinitions(w).some(c => same(c,e)) || !atScene(w,e,owners)
    || [...l.active,...l.receipts].some(r => r.eventIds.includes(eventId))) return false;
  l.clock = now; l.eventHighWater = eventId; e.eventIds.push(eventId); e.phase = 'interacting'; changed(w);
  if (stage === (e.kind === 'scroll_closing' ? 1 : 2)) finish(w,e,'completed',now);
  return true;
}
/** Current membership is always rechecked, even for a previously witnessed receipt. */
export function dailySectId(circle:string):string|undefined {
  return /^(?:sect|routine):([a-z][a-z0-9_]*)$/.exec(circle)?.[1];
}
export function dailyVisibleTo(p: Player, c: Pick<DailyCandidate,'circle'>): boolean {
  return c.circle === 'town' || (!!dailySectId(c.circle) && isSectMember(p) && selectedSectId(p) === dailySectId(c.circle));
}
export function dailyReceiptsFor(w: WorldState, p: Player, npcId: string): readonly DailyReceipt[] {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w);
  if (!enabled(w) || !l || now === undefined || now < l.clock || w.npc[npcId]?.loc !== p.loc || w.npc[npcId]?.departed) return [];
  return l.receipts.filter(r => r.outcome === 'completed' && now-r.at < 24 && r.actors.includes(npcId)
    && dailyVisibleTo(p,r) && dailyDefinitions(w).some(c => same(c,r))).map(r => structuredClone(r));
}
/** Called only for observers delivered by the host's online same-place query. */
export function recordDailyWitness(w: WorldState, p: Player, eventId: number): boolean {
  const l = dailyLedger(w.npcDailyLife), now = dailyHour(w);
  const r = [...(l?.active ?? []),...(l?.receipts ?? [])].find(r => r.eventIds.includes(eventId));
  if (!enabled(w) || !l || !r || now === undefined || !p.online || p.loc !== r.loc || !dailyVisibleTo(p,r)
    || !/^[A-Za-z0-9_:-]{1,128}$/.test(p.id)) return false;
  // A later arrival cannot manufacture a witness from a historical receipt.
  const at = 'at' in r ? r.at : l.clock;
  if (at !== now) return false;
  const old = l.witnesses.find(a => a.playerId === p.id);
  if (old?.eventIds.includes(eventId)) return false;
  l.witnesses = l.witnesses.filter(a => a.playerId !== p.id);
  l.witnesses.push({playerId:p.id,eventIds:[...(old?.eventIds ?? []),eventId].slice(-32)});
  l.witnesses = l.witnesses.slice(-128); changed(w); return true;
}
