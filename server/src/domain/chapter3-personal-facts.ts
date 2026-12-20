import type { Player, WorldState } from './types.ts';
import { CHAPTER_COUPLING_ENABLED, CH3_TOURNAMENT_ENABLED, CH3_SCHOOL_ENABLED, CH3_CLINIC_ENABLED } from '../shared/config.ts';
import { parseDeeds } from './deeds.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { couplingRecordFor } from './chapter-coupling-record.ts';

export interface Chapter3HistoryFacts { ownerId:string;worldId:'shared';courseSectId?:string;clinicFulfilled?:true;tournamentSweep?:true; }
const history=new WeakMap<WorldState,{player:Player;facts:Chapter3HistoryFacts}>();
/** Scoped, synchronous, server-injected read projection. Never persisted or sent to another player. */
export function withChapter3History<T>(w:WorldState,p:Player,facts:Chapter3HistoryFacts,read:()=>T):T {
 const previous=history.get(w);history.set(w,{player:p,facts:structuredClone(facts)});
 try{return read();}finally{if(previous)history.set(w,previous);else history.delete(w);}
}

let enabled = CHAPTER_COUPLING_ENABLED;
export const chapterCouplingEnabled = (): boolean => enabled;
export function configureChapterCoupling(value: boolean): void { enabled = value; }

/** E36-style private projection. Public-claim deeds already prove a full sweep, not rank=1.
 * Expired display entries remain evidence; anonymous entries never become public here.
 * No repairs, awards, repository access or guesses from a player's current realm.
 */
export function chapter3PersonalStoryFact(w: WorldState, p: Player, factId: string): boolean {
  if (!enabled) return false;
  const scoped=history.get(w),facts=scoped?.player===p&&scoped.facts.ownerId===p.id&&scoped.facts.worldId==='shared'?scoped.facts:undefined;
  if(factId==='mentor_course_completed')return CH3_SCHOOL_ENABLED&&isSectMember(p)&&facts?.courseSectId===selectedSectId(p);
  if(factId==='clinic_help_fulfilled')return CH3_CLINIC_ENABLED&&facts?.clinicFulfilled===true;
  if(factId==='caravan_aid'){
   const r=couplingRecordFor(p),f=r?.facts.caravan_aid;
   return !!f&&Number.isSafeInteger(w.tick)&&f.committedTick<=w.tick;
  }
  if(!CH3_TOURNAMENT_ENABLED||factId!=='tournament_sweep')return false;
  return facts?.tournamentSweep===true||chapter3TournamentDeedFact(w,p);
}
/** Preserve the original C02 proof and wording for people whose own sect deed is still available. */
export function chapter3TournamentDeedFact(w:WorldState,p:Player):boolean {
  if(!enabled||!CH3_TOURNAMENT_ENABLED)return false;
  try {
    if (!Number.isSafeInteger(w.day) || w.day < 0 || !isSectMember(p)) return false;
    const sectId = selectedSectId(p);
    return parseDeeds({ version: 1, records: w.sectDeeds }).some(row => {
      if (row.kind !== 'regional_tournament_champion' || row.actorId !== p.id || row.sectId !== sectId || row.worldDay > w.day) return false;
      const key: unknown = JSON.parse(row.tournamentKey!);
      // commitTournament uses the existing shared-world tuple; never consume another world's record.
      return Array.isArray(key) && key.length === 3 && key[0] === 'shared'
        && typeof key[1] === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(key[1])
        && Number.isSafeInteger(key[2]) && key[2] >= 0 && key[2] <= Math.floor(row.worldDay / 7);
    });
  } catch { return false; }
}
