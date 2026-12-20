/** New original settlements only. Never scans old history to issue resources. All IO is via Repositories. */
import type {Action,GameEvent,GameState,Player,WorldState} from '../domain/types.ts';
import {chapterCouplingEnabled,chapter3PersonalStoryFact} from '../domain/chapter3-personal-facts.ts';
import {withChapterCouplingFacts} from './chapter-coupling-integration.ts';
import {grantSectReputation,recordReputationStart} from '../domain/sect-reputation.ts';
import {couplingRecordFor} from '../domain/chapter-coupling-record.ts';
import {parseChapter4Record,chapter4Enabled} from '../domain/chapter4-investigation.ts';
import {chapter5Book,chapter5Enabled} from '../domain/chapter5-state.ts';
import {SchoolSupportRepository} from '../db/repositories/ch3-school-support-repo.ts';
import {CH3_SCHOOL_ENABLED,CH3_TOURNAMENT_ENABLED,CH3_CLINIC_ENABLED} from '../shared/config.ts';
import type {Outcome} from '../domain/ch3-clinic.ts';
import type {ReputationMilestone} from '../domain/data/chapter-coupling.ts';
type Append=(e:GameEvent)=>number;
export function settleClinicReputation(w:WorldState,p:Player,outcome:Outcome,eventId:number|undefined):GameEvent|undefined {
 const r=outcome.receipt;
 if(!chapterCouplingEnabled()||!CH3_CLINIC_ENABLED||outcome.replay||outcome.rejected||outcome.bundle.worldId!=='shared'||!r||r.actorId!==p.id||r.op!=='report'||r.state!=='completed'||!eventId)return;
 return grantSectReputation(p,w,'first_clinic',eventId,[outcome.bundle.clinicId,r.sourceEventId,r.work]);
}
/** Runs after the original producers and actual append; caller saves in the same world transaction. */
export function settleChapterReputation(s:GameState,before:Player,a:Action,events:readonly GameEvent[],ids:readonly number[],append:Append):boolean {
 if(!chapterCouplingEnabled())return false;
 const p=s.player,w=s.world,source=events.findIndex(e=>e.actor===p.id&&e.audience==='self'&&!e.presentation),sourceId=ids[source];let changed=false;
 const emit=(e:GameEvent|undefined)=>{if(e){append(e);changed=true;}};
 const old4=parseChapter4Record(before.flags.chapter4),now4=parseChapter4Record(p.flags.chapter4),old5=chapter5Book(before),now5=chapter5Book(p);
 if(sourceId&&chapter4Enabled()&&old4===undefined&&now4&&!now4.sealed)changed=recordReputationStart(p,w,'chapter4',sourceId)||changed;
 if(sourceId&&chapter5Enabled()&&old5===undefined&&now5&&!now5.sealed)changed=recordReputationStart(p,w,'chapter5',sourceId)||changed;
 if(sourceId&&chapter4Enabled()&&now4&&!now4.sealed&&now4.reward&&!old4?.sealed&&!old4?.reward)
  emit(grantSectReputation(p,w,'chapter4',sourceId,[now4.reward.key,now4.reward.path]));
 if(sourceId&&chapter5Enabled()&&now5&&!now5.sealed&&now5.stage==='resolved'&&now5.choice&&old5&&!old5.sealed&&old5.stage!=='resolved')
  emit(grantSectReputation(p,w,('chapter5_'+now5.choice) as ReputationMilestone,sourceId,[now5.reward!.key,now5.choice]));
 const m=s.tournamentMutation,entry=m?.season.entries.find(e=>e.playerId===p.id);
 if(CH3_TOURNAMENT_ENABLED&&m?.season.worldId==='shared'&&m.season.seasonNo===Math.floor(w.day/m.season.config.cycleDays)&&m.reward?.title==='champion'&&!m.reward.replay&&entry?.sectId&&entry.schedule.length
  &&entry.schedule.every(r=>r.result?.outcome==='player_won'&&r.result.realWin===true&&r.result.playedBouts>=2)){
  const index=events.findIndex(e=>e===m.deedEvent);
  if(ids[index])emit(grantSectReputation(p,w,('sweep:'+entry.divisionId) as ReputationMilestone,ids[index]!,[m.season.config.id,m.season.seasonNo,entry.divisionId],entry.sectId));
 }
 const completed=CH3_SCHOOL_ENABLED?s.schoolMutation?.lessons.find(x=>x.before?.completedTick===undefined&&x.after.completedTick!==undefined):undefined;
 if(completed&&withChapterCouplingFacts(w,p,()=>chapter3PersonalStoryFact(w,p,'mentor_course_completed'))){
  const event=new SchoolSupportRepository().sourceEvent(completed.after.fulfillId??completed.after.practiceId??'');
  if(event?.actor===p.id&&event.audience==='self')emit(grantSectReputation(p,w,'first_course',event.id,[completed.after.lessonKey,completed.after.acceptedTick,completed.after.completedTick!],completed.after.sectId));
 }
 const aid=couplingRecordFor(p)?.facts.caravan_aid;
 if(a.type==='encounter'&&aid&&!couplingRecordFor(before)?.facts.caravan_aid&&ids.includes(aid.sourceEventId)&&aid.sectId)
  emit(grantSectReputation(p,w,'caravan',aid.sourceEventId,[aid.encounterId,aid.originTick,aid.choice],aid.sectId));
 return changed;
}
