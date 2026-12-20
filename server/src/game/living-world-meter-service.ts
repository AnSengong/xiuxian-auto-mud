/** Server-only, explicitly calibrated installation. No serving-revision guarantee is implied. */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVerifiedLivingWorldInputTokenMeter } from './living-world-token-meter.ts';
import type { PinnedLocalWireCounter, VerifiedWireBinding } from './living-world-token-meter.ts';
import { getAiProvider, setAiProvider, setLivingWorldInputTokenMeter, setLivingWorldTokenPreparation } from './ai-gateway.ts';
import type { AiProvider, AiRequest, LivingWorldTokenInput } from './ai-gateway.ts';

export interface LivingWorldMeterConfig {
  schema: 1;
  trustBasis: 'calibrated_usage' | 'empirical_qa';
  binding: VerifiedWireBinding;
  pinned?: PinnedLocalWireCounter;
}
type Count = (input: Readonly<LivingWorldTokenInput>) => Promise<number | null>;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Async process keeps cold Python startup outside the Node event loop and physical AI slots. */
export function createAsyncPinnedWireCounter(options: PinnedLocalWireCounter): Count {
  const pinned = structuredClone(options);
  return async input => {
    try {
      if (Buffer.byteLength(input.finalBody, 'utf8') > 262144) return null;
      for (const [file, digest] of [[pinned.pythonPath, pinned.pythonSha256],
        [pinned.scriptPath, pinned.scriptSha256], [pinned.manifestPath, pinned.manifestSha256]]) {
        if (!isAbsolute(file!) || !/^[a-f0-9]{64}$/.test(digest!) || hash(await readFile(file!)) !== digest) return null;
      }
      const env: Record<string,string> = {};
      for (const key of ['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP']) if(process.env[key]) env[key]=process.env[key]!;
      return await new Promise<number|null>(resolve => {
        let stdout='', bytes=0, settled=false;
        const child=spawn(pinned.pythonPath,['-I','-B','-X','utf8',pinned.scriptPath,'--manifest',pinned.manifestPath],
          {env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
        const finish=(value:number|null) => {if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
        const timer=setTimeout(()=>{child.kill();finish(null);},2000);
        child.on('error',()=>finish(null));child.stdin.on('error',()=>{child.kill();finish(null);});
        child.stdout.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4096){child.kill();finish(null);}else stdout+=chunk.toString('utf8');});
        child.stderr.on('data',()=>{child.kill();finish(null);});
        child.on('close',(code,signal)=>{
          if(code!==0||signal){finish(null);return;}
          try {
            const r:unknown=JSON.parse(stdout);
            if(!r||typeof r!=='object'||Array.isArray(r)){finish(null);return;}
            const row=r as Record<string,unknown>;
            const keys=['ok','inputTokens','modelRevision','tokenizerSha256','encoderSha256','tokenizersVersion','wireSha256'];
            if(JSON.stringify(Object.keys(row).sort())!==JSON.stringify(keys.sort())||row.ok!==true
              ||row.modelRevision!==pinned.modelRevision||row.tokenizerSha256!==pinned.tokenizerSha256
              ||row.encoderSha256!==pinned.encoderSha256||row.tokenizersVersion!==pinned.tokenizersVersion
              ||row.wireSha256!==hash(input.finalBody)||typeof row.inputTokens!=='number'
              ||!Number.isSafeInteger(row.inputTokens)||row.inputTokens<0){finish(null);return;}
            finish(row.inputTokens);
          }catch{finish(null);}
        });
        child.stdin.end(input.finalBody,'utf8');
      });
    } catch {return null;}
  };
}

const wrappedMeters = new WeakSet<AiProvider>();
/** Avoid stacking independently owned meters, including the legacy startup installation. */
export function isLivingWorldMeterProvider(provider:AiProvider):boolean { return wrappedMeters.has(provider); }

export function createLivingWorldMeterService(config: LivingWorldMeterConfig, count: Count,
  options?:{empiricalQa:true;maxAttempts:number}) {
  const binding=structuredClone(config.binding);
  const empirical=config.trustBasis==='empirical_qa';
  if(config.schema!==1||(!empirical&&config.trustBasis!=='calibrated_usage')
    ||(empirical&&(!options?.empiricalQa||!Number.isSafeInteger(options.maxAttempts)||options.maxAttempts<1||options.maxAttempts>12))) throw new Error('meter_config_invalid');
  let disabledReason:string|null=null, measured=0, checked=0;
  let attempts=0;
  let generation=0;
  let cached:{provider:AiProvider; wireKey:string; bodyHash:string; tokens:number; expires:number}|null=null;
  const closedWire=createVerifiedLivingWorldInputTokenMeter(binding,()=>0);
  function entry(req:AiRequest,provider:AiProvider) {
    if(disabledReason||(empirical&&attempts>=options!.maxAttempts)||!cached||cached.provider!==provider||cached.expires<Date.now()
      ||closedWire(req,provider)===null)return null;
    const input=provider.livingWorldTokenInput?.(req);
    return input&&cached.wireKey===input.wireFingerprint&&cached.bodyHash===hash(input.finalBody)?cached:null;
  }
  const meter=(req:AiRequest,provider:AiProvider):number|null=>{try{return entry(req,provider)?.tokens??null;}catch{return null;}};
  async function prepare(req:AiRequest,provider:AiProvider):Promise<void> {
    const ownGeneration=++generation;
    cached=null;
    try {
      if(disabledReason||(empirical&&attempts>=options!.maxAttempts)||closedWire(req,provider)===null)return;
      const input=provider.livingWorldTokenInput?.(req);if(!input)return;
      const detached=Object.freeze({...input});
      const tokens=await count(detached);
      // Do not accept a count for settings changed while the worker was running.
      const current=provider.livingWorldTokenInput?.(req);
      if(disabledReason||generation!==ownGeneration||tokens===null||!Number.isSafeInteger(tokens)||tokens<0||!current
        ||current.wireFingerprint!==detached.wireFingerprint||current.finalBody!==detached.finalBody)return;
      cached={provider,wireKey:input.wireFingerprint,bodyHash:hash(input.finalBody),tokens,expires:Date.now()+10000};measured++;
    }catch{if(generation===ownGeneration)cached=null;}
  }
  function wrap(original:AiProvider):AiProvider {
    const wrapped:AiProvider={...original,async call(req) {
      if(!req.budget.livingWorldWireKey)return original.call(req);
      const expected=entry(req,wrapped);
      if(!expected)return {ok:false,provider:original.id,model:original.model,latencyMs:0,error:'token_measurement_unavailable'};
      cached=null;attempts++;
      const result=await original.call(req);
      // Closing an owner while its physical request is pending must suppress late delivery.
      if(disabledReason)return {...result,ok:false,text:undefined,json:undefined,error:'token_measurement_mismatch'};
      // Transport failures have no model response to reconcile. Empty HTTP-200
      // completions still carry Usage and must pass the same drift guard.
      if(!result.ok&&result.error!=='empty_text')return result;
      checked++;
      if(result.model===binding.resolvedModel&&result.returnedModel===binding.resolvedModel
        &&result.reasoningPresent===false&&(result.reasoningTokens===undefined||result.reasoningTokens===0)
        &&result.inputTokens===expected.tokens&&Number.isSafeInteger(result.outputTokens)
        &&result.outputTokens!>=0&&result.outputTokens!<=500)return result;
      disabledReason='token_measurement_mismatch';cached=null;
      return {...result,ok:false,text:undefined,json:undefined,error:disabledReason};
    }};
    wrappedMeters.add(wrapped);return wrapped;
  }
  return {prepare,meter,wrap,state:()=>({status:disabledReason?'disabled':'installed',disabledReason,
    trustBasis:config.trustBasis,servingRevision:'UNVERIFIED',measured,checked,attempts,
    exhausted:empirical&&attempts>=options!.maxAttempts}),
    close(){disabledReason='closed';cached=null;}};
}

/** Called after bootstrap, before HTTP. Default path is ignored server-local data. */
export async function installLivingWorldMeter(configPath=process.env.LIVING_WORLD_METER_CONFIG
  ??fileURLToPath(new URL('../../data/living-world-meter.json',import.meta.url))) {
  try {
    const bytes=await readFile(configPath);if(bytes.length>16384)throw Error('meter_config_invalid');
    const config=JSON.parse(bytes.toString('utf8')) as LivingWorldMeterConfig;
    if(!config.pinned||!config.binding?.certificateId||!config.binding.endpoint||!config.binding.resolvedModel)throw Error('meter_config_invalid');
    for(const [file,digest] of [[config.pinned.pythonPath,config.pinned.pythonSha256],
      [config.pinned.scriptPath,config.pinned.scriptSha256],[config.pinned.manifestPath,config.pinned.manifestSha256]]) {
      if(!isAbsolute(file!)||!/^[a-f0-9]{64}$/.test(digest!)||hash(await readFile(file!))!==digest)throw Error('meter_assets_unavailable');
    }
    const original=getAiProvider();if(!original)throw Error('ai_disabled');
    if(isLivingWorldMeterProvider(original))throw Error('meter_owner_busy');
    const service=createLivingWorldMeterService(config,createAsyncPinnedWireCounter(config.pinned));
    const wrapped=service.wrap(original);
    setAiProvider(wrapped);
    setLivingWorldInputTokenMeter((req,provider)=>provider===wrapped?service.meter(req,provider):null);
    setLivingWorldTokenPreparation((req,provider)=>provider===wrapped?service.prepare(req,provider):Promise.resolve());
    return {state:service.state,close(){service.close();if(getAiProvider()===wrapped){setLivingWorldInputTokenMeter(null);
      setLivingWorldTokenPreparation(null);setAiProvider(original);}}};
  } catch {
    return {state:()=>({status:'unavailable',disabledReason:'meter_configuration_unavailable',
      trustBasis:'calibrated_usage',servingRevision:'UNVERIFIED',measured:0,checked:0}),close(){}};
  }
}
