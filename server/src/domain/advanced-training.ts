/** PGX courses are separate resources from the arts they may teach. No action/registry side effects. */
import type { PgxStageReq } from './sect-affiliation.ts';
import { resolvePgxAccess, type PgxAccessContext } from './sect-permissions.ts';
import { parseStageReq,meetsStageRequirement } from './cultivation/stage-access.ts';
import type { PlayerStageInput } from './cultivation/player-stage.ts';
import type { AdvancedArt } from './arts.ts';

export interface TrainingCost {stones:number;contribution:number;stamina:number;materials:readonly {itemKey:string;n:number}[]}
export interface TrainingCourse {id:string;institutionId:string;version:string;minStage:PgxStageReq;locationId:string;issuerNpcId:string;
  artId:string|null;bookId:string|null;cost:TrainingCost}
export interface TrainingReceipt {id:string;worldId:string;ownerId:string;institutionId:string;courseId:string;courseVersion:string;
  artId:string|null;bookId:string|null;status:'completed'|'sealed'}
export interface TrainingResources {stones:number;contribution:number;stamina:number;items:Readonly<Record<string,number>>}
const positive=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
export function validateTrainingCourse(c:TrainingCourse):string[]{
  try{return validateCourse(c);}catch{return['invalid_course'];}
}
function validateCourse(c:TrainingCourse):string[]{
  if(!c||typeof c!=='object')return['invalid_course'];
  const out:string[]=[];
  for(const k of ['id','institutionId','version','locationId','issuerNpcId']as const)if(typeof c[k]!=='string'||!c[k])out.push('invalid_'+k);
  if(!parseStageReq(c.minStage).ok||!['golden','nascent','spirit'].includes(c.minStage?.realm))out.push('invalid_stage');
  if((c.artId===null)!==(c.bookId===null)||c.artId!==null&&(typeof c.artId!=='string'||!c.artId||typeof c.bookId!=='string'||!c.bookId))out.push('invalid_book_mapping');
  if(!c.cost||!positive(c.cost.stones)||!positive(c.cost.contribution)||!positive(c.cost.stamina)||!Array.isArray(c.cost.materials))out.push('invalid_cost');
  else if(c.cost.materials.some(m=>!m||typeof m.itemKey!=='string'||!m.itemKey||!positive(m.n))||new Set(c.cost.materials.map(m=>m.itemKey)).size!==c.cost.materials.length)out.push('invalid_materials');
  return out;
}
export function quoteTrainingCourse(input:{course:TrainingCourse;access:PgxAccessContext;player:PlayerStageInput&{id:string;loc:string};
  issuerNpcId:string;issuerPresent:boolean;enabled:boolean;busy:boolean;resources:TrainingResources;receipts:readonly TrainingReceipt[]}):
  {ok:true;cost:TrainingCost;courseVersion:string}|{ok:false;code:string}{
  const {course:c,access:a,player:p}=input;
  if(validateTrainingCourse(c).length)return{ok:false,code:'invalid_course'};
  if(a.ownerId!==p.id)return{ok:false,code:'owner_mismatch'};
  if(input.receipts.some(r=>r.worldId===a.worldId&&r.ownerId===a.ownerId&&r.institutionId===c.institutionId&&r.courseId===c.id&&r.status==='completed'))return{ok:false,code:'already_completed'};
  if(!input.enabled)return{ok:false,code:'feature_off'};
  if(!meetsStageRequirement(p,c.minStage))return{ok:false,code:'stage_denied'};
  const permission=resolvePgxAccess(a,c.institutionId,'study',c.id);if(!permission.allowed)return{ok:false,code:permission.code};
  if(p.loc!==c.locationId||!input.issuerPresent||input.issuerNpcId!==c.issuerNpcId)return{ok:false,code:'issuer_unavailable'};
  if(input.busy)return{ok:false,code:'busy'};
  const b=input.resources;
  if(![b.stones,b.contribution,b.stamina].every(n=>Number.isSafeInteger(n)&&n>=0)||b.stones<c.cost.stones||b.contribution<c.cost.contribution||b.stamina<c.cost.stamina||c.cost.materials.some(m=>!Number.isSafeInteger(b.items[m.itemKey])||(b.items[m.itemKey]??0)<m.n))return{ok:false,code:'insufficient_resources'};
  return{ok:true,cost:structuredClone(c.cost),courseVersion:c.version};
}
/** Reissue only the original earned manual, never another first award or permission. */
export function planManualReissue(input:{art:AdvancedArt;access:PgxAccessContext;player:PlayerStageInput&{id:string;arts:readonly string[]};
  receipt:TrainingReceipt;manualCount:number;atOriginalIssuer:boolean;fee:number;stones:number}):
  {ok:true;bookId:string;itemKey:string;n:1;stones:number;replayFirstAward:false}|{ok:false;code:string}{
  const {art,access:a,player:p,receipt:r}=input;
  if(p.id!==a.ownerId||r.worldId!==a.worldId||r.ownerId!==p.id||r.institutionId!==art.institutionId||r.status!=='completed'||r.artId!==art.id||r.bookId!==art.bookId)return{ok:false,code:'invalid_source_receipt'};
  if(!a.sourceReceiptRefs.some(s=>s.id===r.id&&s.worldId===a.worldId&&s.ownerId===p.id&&(!s.institutionId||s.institutionId===art.institutionId)&&!s.sealed))return{ok:false,code:'invalid_source_receipt'};
  if(p.arts.includes(art.id))return{ok:false,code:'already_learned'};
  if(input.manualCount!==0)return{ok:false,code:'already_held_or_invalid'};
  const permission=resolvePgxAccess(a,art.institutionId,'study',art.id);if(!permission.allowed)return{ok:false,code:permission.code};
  if(!meetsStageRequirement(p,art.minStage))return{ok:false,code:'stage_denied'};
  if(!input.atOriginalIssuer)return{ok:false,code:'issuer_unavailable'};
  if(!positive(input.fee)||!Number.isSafeInteger(input.stones)||input.stones<input.fee)return{ok:false,code:'insufficient_resources'};
  return{ok:true,bookId:art.bookId,itemKey:art.itemKey,n:1,stones:input.fee,replayFirstAward:false};
}
