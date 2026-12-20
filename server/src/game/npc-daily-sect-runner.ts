/** Autonomous world transaction only. The rule event itself is the scroll-closing action. */
import type {GameEvent,WorldState} from '../domain/types.ts';
import {dailyLedger} from '../domain/npc-daily-ledger.ts';
import {maintainDailyLife,selectDailyCandidates,reserveDailyCandidate,dailyActorBlock,dailySectId} from '../domain/npc-daily-rules.ts';
import {sectDailyStage} from '../domain/npc-daily-sect.ts';
import {sectPickleSource} from '../domain/npc-daily-sources.ts';
import {npcDefOf} from '../domain/npc-registry.ts';
import {ruleEventRow} from '../db/repositories/event-repo.ts';
import {currentTransactionContext} from '../db/driver.ts';
import {dailyEventScope} from './npc-daily-commit.ts';

export function tickSectDaily(w:WorldState,events:GameEvent[],owners:ReadonlySet<string>):void {
  if(w.npcDailyLifeEnabled!==true)return;
  currentTransactionContext();maintainDailyLife(w,owners);
  const validSource=(sectId:string)=>{
    const source=sectPickleSource(w,sectId);if(!source)return true;
    const row=ruleEventRow(source.id);
    return !!row&&row.text===source.text&&row.kind==='sys'&&row.audience==='self'&&row.actor===source.actor&&row.tick<=w.tick;
  };
  for(const c of selectDailyCandidates(w,owners)){
    const sect=dailySectId(c.circle);if(!sect)continue;
    if(c.kind==='canteen_exchange'&&(w.hour<9||!validSource(sect)))continue;
    reserveDailyCandidate(w,c,owners);
  }
  for(const e of dailyLedger(w.npcDailyLife)?.active??[]){
    const sect=dailySectId(e.circle);
    if(!sect||e.phase==='yielded'||e.actors.some(id=>dailyActorBlock(w,id,owners)))continue;
    if(e.kind==='canteen_exchange'&&!validSource(sect))continue;
    const prior=e.eventIds.at(-1),row=prior?ruleEventRow(prior):undefined;
    if(prior&&(!row||row.tick>=w.tick))continue;
    const stage=e.eventIds.length===0?1:2,line=sectDailyStage(w,e,stage);
    events.push({t:line.t,text:line.text,npcId:line.id,speaker:npcDefOf(w,line.id)!.name,
      loc:e.loc,...dailyEventScope(e),dialogueFinal:true,npcDailyLife:{episodeId:e.id,stage}});
  }
}
