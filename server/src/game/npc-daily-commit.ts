/** Transaction-only bridge. Observers are captured once, from the just-committed batch. */
import type {GameEvent,WorldState} from '../domain/types.ts';
import {dailyLedger} from '../domain/npc-daily-ledger.ts';
import {recordDailyStage,recordDailyWitness,dailySectId} from '../domain/npc-daily-rules.ts';
import {currentTransactionContext} from '../db/driver.ts';
import {ruleEventRow} from '../db/repositories/event-repo.ts';
import {listPlayersAt,loadPlayerById} from '../db/repositories/player-repo.ts';
import type {DailyCandidate} from '../domain/npc-daily-ledger.ts';

/** Internal sect audit rows never enter public scene replay; current members use guarded projections. */
export function dailyEventScope(c:Pick<DailyCandidate,'circle'>):Pick<GameEvent,'audience'|'actor'> {
  return c.circle==='town'?{audience:'scene',actor:'npc-daily-town'}:{audience:'self',actor:'npc-daily-sect:'+dailySectId(c.circle)};
}

/** Keep event/ID alignment while excluding this capability from general AI/Knowledge consumers. */
export function withoutDailyFacts(authoritative:GameEvent[],ids:number[]):{authoritative:GameEvent[];ids:number[]} {
  if(!authoritative.some(e=>e.npcDailyLife))return{authoritative,ids};
  const keep=authoritative.map((e,i)=>({e,id:ids[i]!})).filter(x=>!x.e.npcDailyLife);
  return{authoritative:keep.map(x=>x.e),ids:keep.map(x=>x.id)};
}

export function recordDailyBatch(w:WorldState,batch:{authoritative:readonly GameEvent[];ids:readonly number[]},
  owners:ReadonlySet<string>=new Set()):void {
  for(let i=0;i<batch.authoritative.length;i++){
    const e=batch.authoritative[i]!,stamp=e.npcDailyLife;if(!stamp)continue;
    currentTransactionContext(); // Reject a caller attempting to attach facts after COMMIT.
    const id=batch.ids[i],episode=dailyLedger(w.npcDailyLife)?.active.find(a=>a.id===stamp.episodeId);
    const row=id===undefined?null:ruleEventRow(id);
    const scope=episode?dailyEventScope(episode):undefined;
    if(Object.keys(stamp).sort().join(',')!=='episodeId,stage' || !episode || !row
      || Object.keys(e).some(k=>!['t','text','audience','actor','loc','npcId','speaker','npcDailyLife','dialogueFinal'].includes(k))
      || !['say','sys'].includes(e.t) || e.audience!==scope?.audience || e.actor!==scope?.actor || e.loc!==episode.loc || e.npcId!==episode.actors[stamp.stage-1]
      || row.tick!==w.tick || row.loc!==e.loc || row.actor!==(scope?.actor??null) || row.audience!==scope?.audience || row.text!==e.text || row.kind!==e.t
      || row.speaker!==(e.speaker??null)
      || !recordDailyStage(w,stamp.episodeId,id!,stamp.stage,owners))throw Error('npc_daily_stage_commit_rejected');
    for(const observer of listPlayersAt(e.loc,'')){
      const p=loadPlayerById(observer.id);if(p)recordDailyWitness(w,p,id!);
    }
  }
}
