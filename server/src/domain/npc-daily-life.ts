/** Read-only daily activity foundation. Execution/persistence is a separate P1B port. */
import type { Player, WorldState } from './types.ts';
import type { DailyActivityKind, DailyActivityView, DailyLifeProfile } from './npc-daily-life-schema.ts';
import { DAILY_ACTIVITY_LINES, QIER_AT_HERBALIST, TOWN_DAILY_LIFE } from './data/npc-daily-life.ts';
import { SECTS, type SectConfig } from './data/sects.ts';
import { validSectPeer } from './data/sect-peers.ts';
import { LOCATIONS } from './world-data.ts';
import { authoredNpcDef } from './npc-registry.ts';
import { isAsleep, headingHome } from './npc-schedule.ts';
import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { socialActorReserved, socialGoalOwnsNpc } from './living-world/social-reservation.ts';
import { dutyOf, npcHasActiveSocialSession } from './social.ts';
import { isSectMember } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { npcDutyOf } from './sect-duty-schedule.ts';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const templates = ['gardener', 'cook', 'helper', 'reader'];

function sectProfiles(sect: SectConfig): DailyLifeProfile[] {
  const cfg: unknown = sect.dailyLife;
  if (!record(cfg) || cfg.version !== 1 || Object.keys(cfg).some(k => !['version', 'profiles'].includes(k))
    || !Array.isArray(cfg.profiles) || cfg.profiles.length > 4 || !sect.life?.cast) return [];
  const result: DailyLifeProfile[] = [];
  for (const b of cfg.profiles) {
    if (!record(b) || Object.keys(b).some(k => !['castKey', 'template'].includes(k))
      || typeof b.castKey !== 'string' || !Object.hasOwn(sect.life.cast, b.castKey)
      || typeof b.template !== 'string' || !templates.includes(b.template)) return [];
    const npcId = sect.life.cast[b.castKey];
    if (!npcId || !Object.hasOwn(sect.npcs, npcId)) return [];
    let work: string, closing: string, home: string;
    if (b.template === 'gardener' || b.template === 'cook') {
      const isGarden = b.template === 'gardener';
      const department = isGarden ? 'garden' : 'canteen';
      // Binding to an author alias never overrides the existing duty owner.
      const shifts = (sect.duties ?? []).filter(s => isGarden ? s.role === 'gardener' : s.castKey === b.castKey);
      const cast = (sect.publicCast ?? []).filter(c => c.castKey === b.castKey);
      if (shifts.length !== 1 || shifts[0]!.duty !== department || shifts[0]!.rest !== department
        || (isGarden ? sect.roles.gardener !== npcId : cast.length !== 1 || cast[0]!.npcId !== npcId)) return [];
      const hours = shifts[0]!.hours;
      if (!hours.length || new Set(hours).size !== hours.length
        || hours.some(h => !Number.isInteger(h) || h < 0 || h > 11)) return [];
      work = closing = home = sect.departments[department];
    } else {
      const peers = (sect.peers ?? []).filter(p => p.npcId === npcId);
      const peer = peers[0];
      if (peers.length !== 1 || !peer || !validSectPeer(sect, peer)
        || peer.dutyGoal !== (b.template === 'helper' ? 'tidy_shared_tools' : 'sort_public_scrolls')
        || peer.day !== (b.template === 'helper' ? 'chores' : 'library')
        || peer.evening !== (b.template === 'helper' ? 'canteen' : 'chores') || peer.home !== 'chores') return [];
      work = sect.departments[peer.day]; closing = sect.departments[peer.evening]; home = sect.departments[peer.home];
    }
    const allowedLocations = [...new Set([work, closing, home])];
    if (allowedLocations.some(loc => !Object.hasOwn(sect.locations, loc) || !Object.hasOwn(LOCATIONS, loc))) return [];
    result.push({ npcId, template: b.template as DailyLifeProfile['template'], scope: 'sect', sectId: sect.id,
      work, closing, home, allowedLocations });
  }
  // Ambiguous author rows disable this configuration rather than arbitrarily choosing one.
  return new Set(result.map(p => p.npcId)).size === result.length
    && new Set(result.map(p => p.template)).size === result.length ? result : [];
}

/** Resolves configuration, not world state. No caching across a changed sect registry. */
export function dailyLifeProfiles(): DailyLifeProfile[] {
  const sects = Object.values(SECTS);
  const town: DailyLifeProfile[] = TOWN_DAILY_LIFE.filter(p => !!authoredNpcDef(p.npcId)
    && p.allowedLocations.every(loc => !!LOCATIONS[loc])
    && !sects.some(s => Object.hasOwn(s.npcs, p.npcId)))
    .map(p => ({ ...p, scope: 'town', allowedLocations: [...p.allowedLocations] }));
  const fromSects = sects.filter(s => SECTS[s.id] === s).flatMap(sectProfiles)
    .filter(p => sects.filter(s => Object.hasOwn(s.npcs, p.npcId)).length === 1);
  const all = [...town, ...fromSects];
  return all.filter(p => all.filter(other => other.npcId === p.npcId).length === 1);
}

function variant(day: number, npcId: string, kind: string): number {
  let hash = 2166136261;
  for (const ch of `${day}:${npcId}:${kind}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  return (hash >>> 0) % 3;
}

/**
 * Default OFF. Same-place rule view only; caller must also pass transient execution reservations.
 * This does not schedule an activity, allocate a receipt, move an NPC, or promise a completed fact.
 * No player-specific wake can turn the NPC into a shared-world daytime worker.
 */
export function dailyActivityFor(w: WorldState, p: Player, npcId: string, enabled = false,
  reservedNpcIds: ReadonlySet<string> = new Set()): DailyActivityView | undefined {
  if (enabled !== true || w.npcSchedule !== true || !Number.isSafeInteger(w.day) || w.day < 1
    || (w.npcDailyLife && 'blocked' in w.npcDailyLife)
    || !Number.isInteger(w.hour) || w.hour < 3 || w.hour > 11) return undefined;
  const profile = dailyLifeProfiles().find(row => row.npcId === npcId), st = w.npc[npcId];
  if (!profile || !st || st.departed || st.loc !== p.loc || !profile.allowedLocations.includes(st.loc)) return undefined;
  if (profile.scope === 'sect' && (!isSectMember(p) || selectedSectId(p) !== profile.sectId)) return undefined;
  if (profile.scope === 'sect') {
    const duty = npcDutyOf(w, npcId);
    if (!duty || duty.owner !== profile.sectId || !duty.onDuty || duty.target !== st.loc) return undefined;
  }
  if (reservedNpcIds.has(npcId) || isEscorted(w, npcId) || partyNpcReserved(w, npcId)
    || socialActorReserved(w, npcId) || socialGoalOwnsNpc(w, npcId)
    || npcHasActiveSocialSession(w, npcId) || isAsleep(w, npcId) || headingHome(w, npcId)) return undefined;
  const phase = w.hour < 9 ? 'work' : 'closing';
  // Between existing duty sites there is no claim that the target activity has started.
  if (profile.template !== 'wanderer' && st.loc !== profile[phase]) return undefined;
  const kind: DailyActivityKind = phase === 'closing' ? 'closing' : dutyOf(w, npcId).busy >= 2 ? 'busy' : 'work';
  const lines = profile.template === 'wanderer' && st.loc !== profile.work ? QIER_AT_HERBALIST : DAILY_ACTIVITY_LINES[profile.template][kind];
  return { npcId, kind, loc: st.loc, text: lines[variant(w.day, npcId, kind)]! };
}
