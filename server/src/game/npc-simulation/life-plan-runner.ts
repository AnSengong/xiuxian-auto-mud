import type {WorldState} from '../../domain/types.ts';
import type {CompiledConfiguration} from '../../domain/npc-simulation/validation.ts';
import type {RuleCandidate} from '../../domain/npc-simulation/contracts.ts';
import type {ActivityReceipt,SimulationLedger} from '../../domain/npc-simulation/lifecycle.ts';
import {parseLedger,liveActivity} from '../../domain/npc-simulation/state.ts';
import {lifeGrant,checkedLifeStep,parseLifePlanDraft,professionAllowsPlan,type LifePlanRecord} from '../../domain/npc-simulation/life-plan.ts';
import {createHash} from 'node:crypto';
import {LIFE_PLAN_DOMAINS} from '../../domain/data/npc-simulation/life-plan-grants.ts';
import {npcDefOf} from '../../domain/npc-registry.ts';
import {createWorldReadPort} from './read.ts';
import type {SimulationHostPort} from './host.ts';
import type {SimulationExecutionConfiguration} from './actions.ts';
import {prepareLivingWorldAi,waitForLivingWorldAiCapacity,admitLivingWorldAi,invokeLivingWorldAi,settleLivingWorldAi,type AiRequest,type AiResult} from '../ai-gateway.ts';

export async function requestLifePlan(req:AiRequest,id:string,current:()=>boolean):Promise<AiResult>{
  await prepareLivingWorldAi(req);
  if(!await waitForLivingWorldAiCapacity(current))return {ok:false,provider:'none',model:'',latencyMs:0,error:current()?'gateway_busy':'stale'};
  if(!current())return {ok:false,provider:'none',model:'',latencyMs:0,error:'stale'};
  const grant=admitLivingWorldAi(req,id);
  if(!grant.ok)return {ok:false,provider:'none',model:'',latencyMs:0,error:grant.reason};
  try{return await invokeLivingWorldAi(grant.value);}finally{settleLivingWorldAi(grant.value);}
}
/** Event-driven background worker. No network or await runs inside a world transaction. */
export function createLifePlanRunner(world:()=>WorldState,port:SimulationHostPort,setup:SimulationExecutionConfiguration,
  request:typeof requestLifePlan=requestLifePlan){
  let stopped=false,tail=Promise.resolve();
  const initialWorld=world();
  const enabled=()=>!stopped&&world()===initialWorld&&setup.lifePlans?.enabled()===true;
  function load(){const p=parseLedger(port.load());if(!p.ok)throw Error('invalid_life_plan_ledger');return p.value;}
  function write(fn:(l:SimulationLedger)=>SimulationLedger){port.atomic(()=>{const l=load();port.save(fn(l));});}
  function log(p:LifePlanRecord){console.info('[NPC_LIFE_PLAN]',JSON.stringify({id:p.id,npcId:p.npcId,rootEventId:p.rootEventId,
    tick:world().tick,status:p.status,reason:p.reason,cursor:p.cursor,title:p.draft?.title,steps:p.draft?.steps}));}
  function finish(id:string,status:LifePlanRecord['status'],reason:string,draft:LifePlanRecord['draft']=null){
    if(!enabled())return;
    write(l=>({...l,lifePlans:l.lifePlans?.map(p=>{
      if(p.id!==id||p.status!=='pending')return p;
      const next={...p,status,reason,draft};log(next);return next;
    })}));
  }
  function valid(c:CompiledConfiguration,p:LifePlanRecord){
    if(!enabled()||!lifeGrant(setup.lifePlans,c)||world().tick>p.expiresTick||world().tick<p.createdTick)return false;
    const read=createWorldReadPort(world,c,port.eventRow),s=read.snapshot(c.binding),row=port.eventRow(p.rootEventId);
    return !!(s.ok&&s.value.actorAt===p.at&&!s.value.departed&&!s.value.asleep&&!s.value.headingHome&&!s.value.strongOwners.length
      &&row&&row.loc===p.at&&row.tick===p.createdTick&&row.audience==='scene'
      &&load().lifePlans?.some(x=>x.id===p.id&&x.status==='pending'));
  }
  function observe(c:CompiledConfiguration,receipt:ActivityReceipt){
    if(!enabled())return;
    const completed=load().activities.find(x=>x.id===receipt.activityId);
    if(completed?.candidate.command.action==='perform_plan_step'){
      console.info('[NPC_LIFE_PLAN_EXECUTED]',JSON.stringify({npcId:c.binding.id,planId:completed.candidate.command.planId,
        stepIndex:completed.candidate.command.stepIndex,outcome:receipt.outcome,reason:completed.cancelReason,eventIds:receipt.eventIds,tick:receipt.worldTick}));return;
    }
    if(receipt.outcome!=='completed'||receipt.eventIds.length!==2)return;
    const grant=lifeGrant(setup.lifePlans,c);if(!grant)return;
    const l=load(),a=l.activities.find(x=>x.id===receipt.activityId);
    // AI output never triggers another paid call. Only a committed authored routine can start a proposal.
    if(!a||a.phase!=='completed'||a.candidate.command.action!=='perform_routine'||a.npcIds[0]!==c.binding.id)return;
    const root=port.eventRow(receipt.eventIds[0]),audit=port.eventRow(receipt.eventIds[1]);
    if(!root||root.audience!=='scene'||!audit||audit.actor!=='npc-rule-life:'+a.id+':'+a.phaseSeq
      ||audit.raw.cause_event_id!==root.id||audit.text!=='rule_life/perform_routine/completed')return;
    const previous=l.lifePlans?.find(p=>p.npcId===c.binding.id);
    if(previous&&(previous.rootEventId>=root.id||(['ready','pending'].includes(previous.status)&&previous.expiresTick>=world().tick)))return;
    const p:LifePlanRecord={id:'life_plan_'+root.id,npcId:c.binding.id,fingerprint:c.fingerprint,grantId:grant.grantId,
      rootEventId:root.id,rootAuditId:audit.id,rootActivityId:a.id,at:a.candidate.actorAt,createdTick:world().tick,expiresTick:world().tick+8,cursor:0,status:'pending',reason:'claimed',draft:null};
    write(l=>({...l,lifePlans:[...(l.lifePlans??[]).filter(x=>x.npcId!==p.npcId),p]}));
    const read=createWorldReadPort(world,c,port.eventRow),snapshot=read.snapshot(c.binding),def=npcDefOf(world(),c.binding.id);
    if(!snapshot.ok||!def){finish(p.id,'rejected','source_invalid');return;}
    const s=snapshot.value;
    const payload={task:'提出一个新的生活活动。只输出JSON，不用代码围栏。活动尚未执行。',
      domain:LIFE_PLAN_DOMAINS[c.profession.id],personality:read.personality(),at:p.at,completed:root.text,
      experience:s.recall.filter(m=>read.verifySource(c.binding.id,m.source).ok).map(m=>m.meaning).slice(0,3),
      relationshipBands:s.relationships.map(r=>({familiarity:r.familiarityBand,trust:r.trustBand})).slice(0,3),
      outputKeys:['title','motive','steps'],motiveValues:['work','habit','rest'],actionValues:grant.primitives,
      formatExample:{title:'活动名',motive:'work',steps:[{action:grant.primitives[0],text:'动作描写'}]},
      limits:'1至3步，全部原地独自进行，只动现有普通物件或身体。不得写其他人、数字、买卖、金钱、物品产出、授艺、任务、战斗、发现新事实。不要模仿刚完成的动作，设计职业性格合理的新细节。'};
    const req:AiRequest={kind:'cognition',purpose:'npc_life_plan',accounting:{scope:'shared',npcId:c.binding.id},
      planningAttribution:{grantId:grant.grantId,grantRevision:1,generation:1,configurationHash:createHash('sha256').update(c.fingerprint).digest('hex'),
        configurationRevision:c.revision,epoch:p.id,lifecycleSequence:root.id},
      view:{kind:'cognition',ruleText:JSON.stringify(payload),npc:{id:c.binding.id,name:def.name,tier:def.tier},loc:p.at,
        condition:'npc_life_plan',relatedEventId:root.id,knownFacts:[],memory:[],relationship:[],personality:read.personality(),
        allowedIntents:grant.primitives,allowedLocations:[p.at]},
      budget:{maxModelCalls:1,timeoutMs:10000,profile:'light',reasoning:'off',maxRetries:0,maxOutputTokens:500}};
    tail=tail.then(async()=>{
      if(!valid(c,p)){finish(p.id,'cancelled','stale_before_request');return;}
      const result=await request(req,p.id,()=>valid(c,p));
      if(!valid(c,p)){finish(p.id,'cancelled','stale_after_request');return;}
      let raw:unknown;try{raw=result.json??JSON.parse(result.text??'');}catch{raw=null;}
      const parsed=result.ok?parseLifePlanDraft(raw,grant.primitives):null;
      const draft=parsed&&professionAllowsPlan(parsed,c.profession.id)?parsed:null;
      console.info('[NPC_LIFE_PLAN_PROPOSAL]',JSON.stringify({id:p.id,npcId:p.npcId,accepted:!!draft,
        proposal:typeof result.text==='string'?result.text.slice(0,2048):raw,model:result.model,
        inputTokens:result.inputTokens,outputTokens:result.outputTokens,latencyMs:result.latencyMs}));
      finish(p.id,draft?'ready':'rejected',draft?'validated':result.ok?'invalid_proposal':String(result.error??'provider_failed'),draft);
    }).catch(()=>{try{finish(p.id,'rejected','runner_failed');}catch{/* Never block rule life. */}});
  }
  function candidate(c:CompiledConfiguration,fallback:RuleCandidate):RuleCandidate|null{
    if(!enabled()||['move_to','rest','exchange_known_fact'].includes(fallback.command.action))return null;
    const l=load(),p=l.lifePlans?.find(p=>p.npcId===c.binding.id&&p.status==='ready');if(!p)return null;
    const s=createWorldReadPort(world,c,port.eventRow).snapshot(c.binding);if(!s.ok)return null;
    const next:RuleCandidate={...fallback,id:p.id+'_'+p.cursor,capabilityId:'activity',goalId:null,
      command:{action:'perform_plan_step',planId:p.id,stepIndex:p.cursor},reasons:['reviewed_ai_life_plan'],
      sources:[{kind:'schedule',profileId:c.binding.id,configRevision:c.revision,worldDay:s.value.worldDay,hour:s.value.hour}]};
    if(!checkedLifeStep(setup.lifePlans,c,next,l,s.value)){
      write(l=>({...l,lifePlans:l.lifePlans?.map(x=>x.id===p.id?{...x,status:'cancelled',reason:'execution_scope_changed'}:x)}));return null;
    }
    if(l.activities.some(a=>liveActivity(a)&&a.npcIds.includes(c.binding.id)))return null;
    return next;
  }
  return {observe,candidate,stop(){stopped=true;},drain:()=>tail};
}
