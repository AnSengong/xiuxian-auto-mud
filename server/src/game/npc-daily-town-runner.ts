/** Called only at the existing autonomous Runtime boundary, inside its transaction. */
import type {GameEvent,WorldState} from '../domain/types.ts';
import {dailyLedger} from '../domain/npc-daily-ledger.ts';
import {maintainDailyLife,reserveDailyCandidate,selectDailyCandidates,dailyActorBlock} from '../domain/npc-daily-rules.ts';
import {herbStageLine} from '../domain/npc-daily-town.ts';
import {herbLessonSource} from '../domain/npc-daily-sources.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {ruleEventRow,publicFactRow} from '../db/repositories/event-repo.ts';
import {currentTransactionContext} from '../db/driver.ts';
import {dailyEventScope} from './npc-daily-commit.ts';

export function tickTownDaily(w:WorldState,events:GameEvent[],owners:ReadonlySet<string>):void {
  if(w.npcDailyLifeEnabled!==true)return;
  currentTransactionContext();maintainDailyLife(w,owners);
  const source=herbLessonSource(w),row=source?ruleEventRow(source.id):undefined;
  if(source&&(!row||row.text!==source.text||row.kind!=='sys'||!publicFactRow(row)||row.tick>w.tick))return;
  let episode=dailyLedger(w.npcDailyLife)?.active.find(e=>e.circle==='town');
  if(!episode){
    if(w.hour<5||w.hour>=8)return;
    const candidate=selectDailyCandidates(w,owners).find(c=>c.circle==='town');
    if(candidate)episode=reserveDailyCandidate(w,candidate,owners);
  }
  if(!episode||episode.phase==='yielded'||episode.actors.some(id=>dailyActorBlock(w,id,owners)))return;
  const prior=episode.eventIds.at(-1),previous=prior?ruleEventRow(prior):undefined;
  if(prior&&(!previous||previous.tick>=w.tick))return;
  const stage=episode.eventIds.length===0?1:2,id=episode.actors[stage-1];
  events.push({t:'say',text:herbStageLine(episode,stage),speaker:npcDefOf(w,id)!.name,npcId:id,
    loc:episode.loc,...dailyEventScope(episode),dialogueFinal:true,npcDailyLife:{episodeId:episode.id,stage}});
}
