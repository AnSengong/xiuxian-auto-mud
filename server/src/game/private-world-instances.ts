import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PrivateWorldInstanceRepository} from '../db/repositories/private-world-instance-repo.ts';
import {PrivateWorldHost} from './private-world-host.ts';
import {controlFingerprint, parsePrivateWorldControl, type ControlPlan, type ControlReceipt, type PrivateWorldControlContext, type PrivateWorldControlKind, type ControlInput} from '../domain/private-world-instances.ts';
import {LIVING_WORLD_INSTANCES_ENABLED} from '../shared/config.ts';
import {DB_FILE} from '../db/driver.ts';

// Bind every manifest to this exact server source snapshot. Never run an old manifest on arbitrary new code.
const source=fileURLToPath(new URL('../',import.meta.url)), hash=createHash('sha256');
function fingerprint(dir:string){for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const p=path.join(dir,e.name);if(e.isDirectory())fingerprint(p);else {hash.update(path.relative(source,p).replaceAll('\\','/'));hash.update(fs.readFileSync(p));}}}fingerprint(source);
export const PRIVATE_WORLD_TEMPLATE='lw7-'+hash.digest('hex').slice(0,40);
const repo=new PrivateWorldInstanceRepository();
let host:PrivateWorldHost|undefined;
const inFlight=new Map<string,{fingerprint:string;promise:Promise<ControlReceipt>}>();
function getHost(){return host??=new PrivateWorldHost({root:path.join(path.dirname(DB_FILE),'private-worlds'),enabled:()=>LIVING_WORLD_INSTANCES_ENABLED},repo);}
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
export function privateWorldsAvailable(ownerId:string){return LIVING_WORLD_INSTANCES_ENABLED||repo.listOwned(ownerId).length>0;}

function reconcile(ownerId:string){
  // No controller handoff or lock stealing. Only absence of BOTH our handle and any lock permits failure recovery.
  for(const row of repo.listOwned(ownerId)){
    if(['ready','provisioning'].includes(row.state)&&!host?.hasHost(row.instanceId)){
      const lock=path.join(path.dirname(DB_FILE),'private-worlds',row.instanceId,'host.lock');
      if(!fs.existsSync(lock))repo.transitionOwned(ownerId,row.instanceId,row.generation,'failed');
    }
  }
  for(const intent of repo.listPendingOwned(ownerId)){
    const row=repo.requireOwned(ownerId,intent.instanceId);
    if(row.generation===intent.targetGeneration && (intent.kind==='stop'?row.state==='stopped':row.state==='ready'&&!!host?.hasHost(row.instanceId)))repo.completeControlOwned(ownerId,intent.requestId,intent.fingerprint);
    else if(row.state==='failed'&&row.generation===(intent.kind==='start'?intent.targetGeneration:intent.expectedGeneration))repo.failControlOwned(ownerId,intent.requestId,intent.fingerprint);
  }
}
export function ownedPrivateWorlds(ownerId:string){
  reconcile(ownerId);
  return {enabled:LIVING_WORLD_INSTANCES_ENABLED,templateRevision:PRIVATE_WORLD_TEMPLATE,instances:repo.listOwned(ownerId).map(({instanceId,state,generation,templateRevision})=>({instanceId,state,generation,templateRevision}))};
}
export type InstancePlanner=(context:PrivateWorldControlContext,commit:(plan:ControlPlan)=>void)=>ControlPlan;
export async function controlPrivateWorld(ownerId:string,kind:PrivateWorldControlKind,raw:unknown,planner:InstancePlanner):Promise<ControlReceipt>{
  const parsed=parsePrivateWorldControl(kind,raw);if(!parsed.ok)throw Error(parsed.error);
  const input=parsed.input,canonical=controlFingerprint(kind,input),digest=sha(canonical),key=ownerId+':'+input.requestId;
  const active=inFlight.get(key);if(active){if(active.fingerprint!==digest)throw Error('request_conflict');return active.promise;}
  const promise=execute(ownerId,kind,input,canonical,digest,planner);inFlight.set(key,{fingerprint:digest,promise});
  try{return await promise;}finally{if(inFlight.get(key)?.promise===promise)inFlight.delete(key);}
}
async function execute(ownerId:string,kind:PrivateWorldControlKind,input:ControlInput,canonical:string,digest:string,planner:InstancePlanner):Promise<ControlReceipt>{
  reconcile(ownerId);
  const prior=repo.priorOwned(ownerId,input.requestId),pending=repo.pendingOwned(ownerId,input.requestId);
  if(prior&&prior.fingerprint!==digest||pending&&pending.fingerprint!==digest)throw Error('request_conflict');
  if(pending?.status==='failed')throw Error('host_failed');
  const manifest=input.instanceId?repo.findOwned(ownerId,input.instanceId):null;
  if(manifest && manifest.templateRevision!==PRIVATE_WORLD_TEMPLATE && kind!=='stop')throw Error('bad_request');
  let reserved:ControlReceipt|undefined;
  const plan=planner({trustedOwnerId:ownerId,enabled:LIVING_WORLD_INSTANCES_ENABLED,manifest,
    priorOperation:prior?{ownerId,kind,requestId:input.requestId,fingerprint:canonical,receipt:prior.receipt}:null,
    ...repo.counts(ownerId),newInstanceId:randomUUID(),now:Date.now(),allowedTemplateRevisions:[PRIVATE_WORLD_TEMPLATE]},plan=>{
    if(!plan.ok)return;
    if(plan.receipt.replayed)return;
    if(plan.mutation?.kind==='reserve')reserved=repo.commitReserveOwned(ownerId,input.requestId,digest,plan.mutation.manifest);
    else if(plan.mutation || kind==='enter'){
      repo.beginControlOwned(ownerId,{requestId:input.requestId,fingerprint:digest,kind:kind as 'start'|'stop'|'enter',instanceId:input.instanceId!,expectedGeneration:input.expectedGeneration!,targetGeneration:plan.receipt.generation});
      if(kind==='start')repo.transitionOwned(ownerId,input.instanceId!,input.expectedGeneration!,'provisioning',true);
    }
    else reserved=repo.recordOwned(ownerId,input.requestId,digest,plan.receipt);
  });
  if(!plan.ok)throw Error(plan.error);
  // Another controller may have committed the same key after our initial read.
  if(plan.receipt.replayed||reserved?.replayed||reserved&&kind!=='create'){
    // An enter receipt is admission, so its replay must still confirm this controller's live host.
    if(kind==='enter')await getHost().request(ownerId,input.instanceId!,input.expectedGeneration!,{method:'GET',path:'/world'});
    return reserved??plan.receipt;
  }
  if(kind==='create'){
    // Reservation is the durable create receipt. A historical replay never starts a host again.
    const receipt=reserved!;try{await getHost().start(ownerId,{instanceId:receipt.instanceId,expectedGeneration:receipt.generation});}catch{/* failed state remains; a NEW explicit start can recover the same instance. */}return receipt;
  }
  try{
    if(kind==='start')await getHost().start(ownerId,{instanceId:input.instanceId!,expectedGeneration:plan.receipt.generation});
    if(kind==='stop')await getHost().stop(ownerId,{instanceId:input.instanceId!,expectedGeneration:input.expectedGeneration!});
    if(kind==='enter')await getHost().request(ownerId,input.instanceId!,input.expectedGeneration!,{method:'GET',path:'/world'});
    return repo.completeControlOwned(ownerId,input.requestId,digest);
  }catch(error){reconcile(ownerId);throw error;}
}
export async function privateWorldRequest(ownerId:string,id:string,generation:number,request:{method:'GET'|'POST';path:string;body?:unknown}){
  const row=repo.requireOwned(ownerId,id);if(row.templateRevision!==PRIVATE_WORLD_TEMPLATE)throw Error('bad_request');
  return getHost().request(ownerId,id,generation,request);
}
export async function closePrivateWorlds(){await Promise.allSettled([...inFlight.values()].map(x=>x.promise));if(host)await host.close();}
/** Test/server diagnostics only; never part of an HTTP DTO. */
export function privateWorldExitRecords(){return host?[...host.exits]:[];}
