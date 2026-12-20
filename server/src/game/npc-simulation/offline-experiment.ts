import os from 'node:os';import path from 'node:path';import fs from 'node:fs';import {createHash,randomUUID} from 'node:crypto';
import {DB_FILE} from '../../db/driver.ts';
import {readOfflineExperiment,saveOfflineExperiment} from '../../db/repositories/npc-simulation-offline-repo.ts';
import {readSimulationSave} from '../../db/repositories/npc-simulation-repo.ts';
import {loadWorld} from '../../db/repositories/world-repo.ts';
import {countOnlinePlayers} from '../../db/repositories/player-repo.ts';
import {advanceTime} from '../../domain/store.ts';
import {liveActivity,parseLedger} from '../../domain/npc-simulation/state.ts';
import {planOffline,finishOfflineStep,OFFLINE_BATCH_BOUNDARIES,processedUntilUtc,type OfflineState} from '../../domain/npc-simulation/offline.ts';
import {canonical,uint} from '../../domain/npc-simulation/shape.ts';
import {isCompiled} from '../../domain/npc-simulation/validation.ts';
import type {WorldState} from '../../domain/types.ts';
import type {SimulationExecutionConfiguration} from './actions.ts';
import type {SimulationHostPort} from './host.ts';
import {createSimulationHost} from './host.ts';
import {createSimulationClock} from './clock.ts';
import {createWorldReadPort} from './read.ts';
/** D-NPC-SIM-P5-01: separate, named offline experiment review. No tier-derived permission. */
const REVIEWED=new Set(['zhaotieshan','wangzhanggui','custom_npc_qingshi_villager','custom_npc_qingshi_grocer','qingyun_qingshi_patrol']);
export function assertOfflineIsolation():void {
  const root=fs.realpathSync(os.tmpdir()),db=fs.realpathSync(DB_FILE),relative=path.relative(root,db);
  if(process.env.NPC_SIM_OFFLINE_EXPERIMENT!=='1'||process.env.AI_ENABLED!=='0'||relative.startsWith('..')||path.isAbsolute(relative)
    ||!/^npc-sim-p5-[^\\/]+[\\/]isolated\.db$/.test(relative))throw Error('offline_isolation_required');
}
/** Experimental adapter, imported only by isolated tools/tests. It never calls evolveWorldOnce or starts a timer.
 * Ordinary world evolution, original random walking, real-day/auction settlement and LLM are excluded.
 * Only the reviewed rule modules run. Their actor/source/expiry/route/quota guards stay authoritative. */
export function createOfflineExperiment(world:()=>WorldState,port:SimulationHostPort,setup:SimulationExecutionConfiguration,
  options:{enabled?:boolean;tickMs:number;clockEnabled:()=>boolean}){
  assertOfflineIsolation();let enabled=options.enabled===true,inBoundary=false;
  if(!Number.isSafeInteger(options.tickMs)||options.tickMs<1||options.tickMs>86400000||setup.configurations.length<1||setup.configurations.length>5
    ||new Set(setup.configurations.map(c=>c.binding.id)).size!==setup.configurations.length
    ||setup.configurations.some(c=>!isCompiled(c)||!REVIEWED.has(c.binding.id)||c.revision!==2||!['T0','T1'].includes(c.binding.intelligence.product)
      ||c.binding.intelligence.aiGrantRequest!==null||!setup.authority.permissions(c).includes('rule_life')))throw Error('offline_review_required');
  const fingerprint=createHash('sha256').update(canonical(setup.configurations.map(c=>c.fingerprint).sort())).digest('hex');
  // Host calls reuse this one original SQLite transaction and its world snapshot, never nest BEGIN.
  const joined:SimulationHostPort={...port,atomic<T>(fn:()=>T):T{if(!inBoundary)throw Error('offline_boundary_required');return fn();}};
  const clock=createSimulationClock(world,joined,setup),host=createSimulationHost(joined,setup.authority);host.setEnabled(true);
  const reads=setup.configurations.map(c=>createWorldReadPort(world,c,port.eventRow));
  function guard(s?:OfflineState){
    assertOfflineIsolation();if(options.clockEnabled()||countOnlinePlayers()>0)throw Error('offline_online_owner');
    const saved=readSimulationSave();if(!saved)throw Error('offline_missing_simulation');
    if(loadWorld()?.tick!==world().tick)throw Error('offline_world_conflict');
    if(s&&(s.epoch!==saved.epoch||s.configuration!==fingerprint||s.tickMs!==options.tickMs||s.lastCommittedTick!==world().tick))throw Error('offline_version_or_world_changed');
    return saved;
  }
  function atomic<T>(fn:()=>T):T{return port.atomic(()=>{inBoundary=true;try{return fn();}finally{inBoundary=false;}});}
  function status(){const s=readOfflineExperiment();return s?{state:s,processedUntilUtc:processedUntilUtc(s)}:null;}
  function initialize(utc:number){if(!enabled)return {phase:'disabled' as const};return atomic(()=>{
    const saved=guard();if(!uint(utc))throw Error('invalid_offline_utc');const old=readOfflineExperiment();if(old){guard(old);return status();}
    const s:OfflineState={version:1,policyVersion:1,ruleVersion:1,epoch:saved.epoch,configuration:fingerprint,tickMs:options.tickMs,
      lastCommittedUtc:utc,lastCommittedTick:world().tick,carryMs:0,job:null};saveOfflineExperiment(null,s);return status();
  });}
  function start(now:number){if(!enabled)return {phase:'disabled' as const};return atomic(()=>{
    const old=readOfflineExperiment();if(!old)throw Error('offline_not_initialized');guard(old);
    if(old.job?.phase==='partial'){if(now!==old.job.targetUtc)throw Error('offline_job_pending');return status();}
    if(old.job&&now===old.lastCommittedUtc)return status();
    const job=planOffline(old,now,randomUUID()),next={...old,job,...(job.phase!=='partial'?{lastCommittedUtc:now,carryMs:job.nextCarryMs}:{})};
    saveOfflineExperiment(old,next);return status();
  });}
  function runBatch(maxBoundaries=OFFLINE_BATCH_BOUNDARIES,mode:'fine'|'boundary'='boundary'){
    if(!enabled)return {phase:'disabled' as const,boundaries:0};
    if(!Number.isSafeInteger(maxBoundaries)||maxBoundaries<1||maxBoundaries>OFFLINE_BATCH_BOUNDARIES||!['fine','boundary'].includes(mode))throw Error('invalid_offline_batch');
    let boundaries=0;
    while(boundaries<maxBoundaries){
      const old=readOfflineExperiment();if(!old)throw Error('offline_not_initialized');guard(old);if(old.job?.phase!=='partial')break;
      atomic(()=>{
        const s=readOfflineExperiment()!;guard(s);if(s.job?.phase!=='partial')throw Error('offline_job_changed');
        const parsed=parseLedger(port.load());if(!parsed.ok)throw Error('invalid_offline_lifecycle');
        let steps=1;const remaining=s.job.targetSteps-s.job.processedSteps;
        // The only proved skippable interval in v1: everyone asleep, no live work, before hour 3.
        // Awake stay receipts, due work, source expiry and each movement hop remain real boundaries.
        if(mode==='boundary'&&world().hour<2&&!parsed.value.activities.some(liveActivity)
          &&reads.every((r,i)=>{const snap=r.snapshot(setup.configurations[i].binding);return snap.ok&&snap.value.asleep;}))steps=Math.min(remaining,2-world().hour);
        advanceTime(world(),steps);clock.pulse();const compact=host.compact();if(!compact.ok)throw Error('offline_compaction_failed');
        saveOfflineExperiment(s,finishOfflineStep(s,steps));
      });boundaries++;
    }
    return {phase:readOfflineExperiment()!.job?.phase??'idle',boundaries,...status()!};
  }
  return {initialize,start,runBatch,status,setEnabled(value:boolean){enabled=value===true;}};
}
