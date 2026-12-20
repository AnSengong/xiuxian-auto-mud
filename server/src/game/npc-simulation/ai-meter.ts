/** Trusted explicit QA assembly. No bootstrap/HTTP hook and no NPC permission issuance. */
import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname,isAbsolute,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {record,text,positive} from '../../domain/npc-simulation/shape.ts';
import {CHAT_ADJUDICATION_ASSETS as ENCODING_ASSETS} from '../../shared/npc-chat-adjudication-config.ts';
import {NPC_SIMULATION_QA_METER_BINDING as REVIEWED_BINDING} from '../../shared/config.ts';
import {getAiProvider,setAiProvider,setLivingWorldInputTokenMeter,setLivingWorldTokenPreparation} from '../ai-gateway.ts';
import {createLivingWorldMeterService,createAsyncPinnedWireCounter,isLivingWorldMeterProvider,type LivingWorldMeterConfig} from '../living-world-meter-service.ts';
import type {PinnedLocalWireCounter} from '../living-world-token-meter.ts';

export interface SimulationAiMeterConfig extends LivingWorldMeterConfig {
  kind:'npc_simulation_lw';
  trustBasis:'empirical_qa';
  reviewDecisionRef:string;
  maxAttempts:number;
  pinned:PinnedLocalWireCounter;
}
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hash=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
const reviewedScript=fileURLToPath(new URL(REVIEWED_BINDING.counterRelativePath,import.meta.url));
const reviewedScriptHash=REVIEWED_BINDING.counterSha256;
let installationPending=false;

async function checkedConfig(path:string):Promise<SimulationAiMeterConfig>{
  if(!isAbsolute(path))throw Error('invalid_meter_path');
  const bytes=await readFile(path);if(bytes.length>16384)throw Error('invalid_meter_config');
  const v:unknown=JSON.parse(bytes.toString('utf8'));
  if(!record(v,['schema','kind','trustBasis','reviewDecisionRef','maxAttempts','binding','pinned'])||v.schema!==1||v.kind!=='npc_simulation_lw'
    ||v.trustBasis!=='empirical_qa'||!text(v.reviewDecisionRef,160)||!positive(v.maxAttempts)||v.maxAttempts>12
    ||!record(v.binding,['certificateId','endpoint','resolvedModel','reasoningOff'])||!text(v.binding.certificateId,200)
    ||!v.binding.certificateId.startsWith('EMPIRICAL_QA_NOT_CALIBRATED:')||v.binding.resolvedModel!==REVIEWED_BINDING.model
    ||v.binding.endpoint!==REVIEWED_BINDING.endpoint
    ||!record(v.binding.reasoningOff,['key','value'])||v.binding.reasoningOff.key!=='reasoning_effort'||v.binding.reasoningOff.value!=='none'
    ||!record(v.pinned,['pythonPath','scriptPath','manifestPath','pythonSha256','scriptSha256','manifestSha256','modelRevision','tokenizerSha256','encoderSha256','tokenizersVersion']))throw Error('invalid_meter_config');
  const c=v as unknown as SimulationAiMeterConfig,p=c.pinned,a=ENCODING_ASSETS;
  if(p.modelRevision!==a.modelRevision||p.tokenizerSha256!==a.tokenizerSha256||p.encoderSha256!==a.encoderSha256||p.tokenizersVersion!==a.tokenizersVersion
    ||p.scriptSha256!==reviewedScriptHash||await realpath(p.scriptPath)!==await realpath(reviewedScript))throw Error('unreviewed_meter_assets');
  for(const [file,d]of [[p.pythonPath,p.pythonSha256],[p.scriptPath,p.scriptSha256],[p.manifestPath,p.manifestSha256]]){
    if(typeof file!=='string'||!isAbsolute(file)||!digest(d)||hash(await readFile(file))!==d)throw Error('meter_assets_changed');
  }
  const m=JSON.parse((await readFile(p.manifestPath)).toString('utf8'));
  if(!record(m,['schema','repository','revision','wireModels','assetRoot','encoder','sha256','tokenizersVersion','jinjaVersion','framing','servingBinding'])
    ||m.schema!==1||m.repository!==a.repository||m.revision!==a.modelRevision||m.encoder!==a.encoder||m.tokenizersVersion!==a.tokenizersVersion
    ||m.jinjaVersion!==a.jinjaVersion||JSON.stringify(m.wireModels)!==JSON.stringify([REVIEWED_BINDING.model])||m.framing!=='system_user_json_off_none_64_v1'
    ||m.servingBinding!=='UNVERIFIED'||typeof m.assetRoot!=='string'
    ||!record(m.sha256,['tokenizer.json','tokenizer_config.json','chat_template.jinja'])
    ||m.sha256['tokenizer.json']!==a.tokenizerSha256||m.sha256['tokenizer_config.json']!==a.tokenizerConfigSha256||m.sha256['chat_template.jinja']!==a.encoderSha256)throw Error('unreviewed_meter_manifest');
  const folder=await realpath(dirname(p.manifestPath)),root=await realpath(resolve(folder,m.assetRoot));
  const under=(base:string,target:string)=>{const r=relative(base,target);return r!== '..'&&!r.startsWith('..\\')&&!r.startsWith('../')&&!isAbsolute(r);};
  if(!under(folder,root))throw Error('meter_assets_escape');
  for(const [name,d]of Object.entries(m.sha256)){const file=await realpath(resolve(root,name));if(!under(root,file)||hash(await readFile(file))!==d)throw Error('meter_assets_changed');}
  return c;
}

/** Defaults off. Explicit QA opt-in is separate from NPC grants and never changes global routing. */
export async function installSimulationAiMeter(configPath:string,options?:{enabled?:boolean;empiricalQa?:boolean}){
  if(options?.enabled!==true)return {ok:false as const,reason:'disabled'};
  if(options.empiricalQa!==true)return {ok:false as const,reason:'empirical_opt_in_required'};
  const original=getAiProvider();
  if(!original)return {ok:false as const,reason:'provider_unavailable'};
  if(installationPending||isLivingWorldMeterProvider(original))return {ok:false as const,reason:'meter_owner_busy'};
  installationPending=true;
  try{
    const config=await checkedConfig(configPath);
    if(getAiProvider()!==original)return {ok:false as const,reason:'provider_changed'};
    const service=createLivingWorldMeterService(config,createAsyncPinnedWireCounter(config.pinned),{empiricalQa:true,maxAttempts:config.maxAttempts});
    const wrapped=service.wrap(original);let closed=false;
    setAiProvider(wrapped);
    setLivingWorldInputTokenMeter((req,p)=>p===wrapped?service.meter(req,p):null);
    setLivingWorldTokenPreparation((req,p)=>p===wrapped?service.prepare(req,p):Promise.resolve());
    return {ok:true as const,state:service.state,close(){if(closed)return;closed=true;service.close();if(getAiProvider()===wrapped){setLivingWorldInputTokenMeter(null);setLivingWorldTokenPreparation(null);setAiProvider(original);}}};
  }catch{return {ok:false as const,reason:'meter_configuration_unavailable'};}
  finally{installationPending=false;}
}
