import {getDb,currentTransactionContext} from '../driver.ts';
import {parseOffline,planOffline,finishOfflineStep,type OfflineState} from '../../domain/npc-simulation/offline.ts';
import {canonical} from '../../domain/npc-simulation/shape.ts';
export const NPC_OFFLINE_EXPERIMENT_KEY='npc_simulation:offline_experiment:v1';
export function readOfflineExperiment():OfflineState|null {
  const row=getDb().prepare('SELECT value FROM world_meta WHERE key=?').get(NPC_OFFLINE_EXPERIMENT_KEY) as {value:string}|undefined;
  return row?parseOffline(JSON.parse(row.value)):null;
}
/** Uses the enclosing original Runtime transaction. Never opens its own transaction. */
export function saveOfflineExperiment(before:OfflineState|null,next:OfflineState):void {
  currentTransactionContext();parseOffline(next);const actual=readOfflineExperiment();
  if(canonical(actual)!==canonical(before))throw Error('offline_write_conflict');
  if(before){
    if(next.epoch!==before.epoch||next.configuration!==before.configuration||next.tickMs!==before.tickMs
      ||next.lastCommittedUtc<before.lastCommittedUtc||next.lastCommittedTick<before.lastCommittedTick)throw Error('offline_state_regression');
    if(before.job?.phase==='partial'&&(next.job?.id!==before.job.id||next.job.processedSteps<before.job.processedSteps))throw Error('offline_job_regression');
    if(canonical(before)!==canonical(next)){
      if(before.job?.phase==='partial'){
        if(canonical(next)!==canonical(finishOfflineStep(before,next.lastCommittedTick-before.lastCommittedTick)))throw Error('invalid_offline_transition');
      }else{
        if(!next.job)throw Error('invalid_offline_transition');
        const job=planOffline(before,next.job.targetUtc,next.job.id);
        const expected={...before,job,...(job.phase!=='partial'?{lastCommittedUtc:job.targetUtc,carryMs:job.nextCarryMs}:{})};
        if(canonical(next)!==canonical(expected))throw Error('invalid_offline_transition');
      }
    }
    getDb().prepare('UPDATE world_meta SET value=? WHERE key=?').run(JSON.stringify(next),NPC_OFFLINE_EXPERIMENT_KEY);
  }else {if(next.job!==null||next.carryMs!==0)throw Error('invalid_offline_initial_state');getDb().prepare('INSERT INTO world_meta(key,value) VALUES (?,?)').run(NPC_OFFLINE_EXPERIMENT_KEY,JSON.stringify(next));}
}
