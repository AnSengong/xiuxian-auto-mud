import {record,uint,positive,canonical,frozen} from './shape.ts';
export const OFFLINE_WINDOW_MS=2*60*60*1000;
export const OFFLINE_MAX_STEPS=256;
export const OFFLINE_BATCH_BOUNDARIES=16;
export interface OfflineJob {
  readonly id:string;readonly targetUtc:number;readonly startTick:number;readonly targetSteps:number;
  readonly processedSteps:number;readonly requestedSteps:number;readonly cappedGapMs:number;readonly nextCarryMs:number;
  readonly phase:'partial'|'complete'|'capped';
}
export interface OfflineState {
  readonly version:1;readonly policyVersion:1;readonly ruleVersion:1;readonly epoch:string;
  readonly configuration:string;readonly tickMs:number;readonly lastCommittedUtc:number;
  readonly lastCommittedTick:number;readonly carryMs:number;readonly job:OfflineJob|null;
}
/** Two real hours, independent of world day or any AI budget day. Fractional ticks are retained. */
export function planOffline(s:OfflineState,now:number,id:string):OfflineJob {
  if(!uint(now)||now<s.lastCommittedUtc)throw Error('offline_clock_rewind');
  if(s.job?.phase==='partial')throw Error('offline_job_pending');
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error('invalid_offline_job_id');
  const elapsed=now-s.lastCommittedUtc,eligible=Math.min(elapsed,OFFLINE_WINDOW_MS),total=eligible+s.carryMs;
  const requestedSteps=Math.floor(total/s.tickMs),targetSteps=Math.min(requestedSteps,OFFLINE_MAX_STEPS);
  const nextCarryMs=requestedSteps>targetSteps?0:total%s.tickMs;
  const cappedGapMs=elapsed+s.carryMs-targetSteps*s.tickMs-nextCarryMs;
  if(!uint(s.lastCommittedTick+targetSteps))throw Error('offline_tick_overflow');
  return frozen({id,targetUtc:now,startTick:s.lastCommittedTick,targetSteps,processedSteps:0,requestedSteps,cappedGapMs,nextCarryMs,
    phase:targetSteps?'partial':cappedGapMs?'capped':'complete'});
}
export function finishOfflineStep(s:OfflineState,steps:number):OfflineState {
  const j=s.job;if(!j||j.phase!=='partial'||!positive(steps)||j.processedSteps+steps>j.targetSteps)throw Error('invalid_offline_step');
  const processedSteps=j.processedSteps+steps,done=processedSteps===j.targetSteps;
  return frozen({...s,lastCommittedTick:j.startTick+processedSteps,
    ...(done?{lastCommittedUtc:j.targetUtc,carryMs:j.nextCarryMs}:{}),
    job:{...j,processedSteps,phase:done?(j.cappedGapMs?'capped':'complete'):'partial'}});
}
export function parseOffline(raw:unknown):OfflineState {
  if(!record(raw,['version','policyVersion','ruleVersion','epoch','configuration','tickMs','lastCommittedUtc','lastCommittedTick','carryMs','job'])
    ||raw.version!==1||raw.policyVersion!==1||raw.ruleVersion!==1||typeof raw.epoch!=='string'||!/^[a-f0-9-]{36}$/.test(raw.epoch)
    ||typeof raw.configuration!=='string'||!/^[a-f0-9]{64}$/.test(raw.configuration)||!positive(raw.tickMs)||raw.tickMs>86400000
    ||!uint(raw.lastCommittedUtc)||!uint(raw.lastCommittedTick)||!uint(raw.carryMs)||raw.carryMs>=raw.tickMs)throw Error('invalid_offline_state');
  if(raw.job!==null){const j=raw.job;
    if(!record(j,['id','targetUtc','startTick','targetSteps','processedSteps','requestedSteps','cappedGapMs','nextCarryMs','phase'])
      ||typeof j.id!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(j.id)||!uint(j.targetUtc)||j.targetUtc<raw.lastCommittedUtc
      ||!uint(j.startTick)||!uint(j.targetSteps,OFFLINE_MAX_STEPS)||!uint(j.processedSteps)||j.processedSteps>j.targetSteps
      ||j.startTick+j.processedSteps!==raw.lastCommittedTick||!uint(j.requestedSteps)||j.requestedSteps<j.targetSteps
      ||!uint(j.cappedGapMs)||!uint(j.nextCarryMs)||j.nextCarryMs>=raw.tickMs||!['partial','complete','capped'].includes(String(j.phase))
      ||(j.phase==='partial')!==(j.processedSteps<j.targetSteps)
      ||(j.phase==='complete'&&j.cappedGapMs!==0)||(j.phase==='capped'&&j.cappedGapMs===0)
      ||(j.phase!=='partial'&&(raw.lastCommittedUtc!==j.targetUtc||raw.carryMs!==j.nextCarryMs)))throw Error('invalid_offline_job');
    if(j.phase==='partial'){
      const expected=planOffline({...raw as unknown as OfflineState,job:null,lastCommittedTick:j.startTick},j.targetUtc,j.id);
      if(canonical({...j,processedSteps:0})!==canonical(expected))throw Error('invalid_offline_plan');
    }
  }
  return frozen(raw as unknown as OfflineState);
}
export function processedUntilUtc(s:OfflineState):number {
  return s.job?.phase==='partial'?Math.max(s.lastCommittedUtc,s.lastCommittedUtc-s.carryMs+s.job.processedSteps*s.tickMs):s.lastCommittedUtc;
}
