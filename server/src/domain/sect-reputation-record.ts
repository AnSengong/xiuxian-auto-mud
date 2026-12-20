/** Private, finite source metadata. No rewards, IO, migration or inferred history. */
import {REPUTATION_RULES,type ReputationMilestone} from './data/chapter-coupling.ts';
import {parseSectShopLimitRecord,type SectShopLimitRecord} from './sect-shop-limit.ts';
export interface ReputationReceipt {sourceEventId:number;sourceKey:string;tick:number;before:number;after:number}
export interface ReputationStart {sectId:string|null;sourceEventId:number;tick:number}
export interface ReputationClaims {
 version:1;accounts:Record<string,Partial<Record<ReputationMilestone,ReputationReceipt>>>;
 starts?:{chapter4?:ReputationStart;chapter5?:ReputationStart};
}
export const reputationObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
 &&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&Reflect.ownKeys(v).every(k=>typeof k==='string'
 &&Object.getOwnPropertyDescriptor(v,k)?.enumerable&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)!,'value'));
const keys=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).every(k=>allowed.includes(k));
export const reputationId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
const count=(v:unknown,min=0):v is number=>Number.isSafeInteger(v)&&Number(v)>=min;
const score=(v:unknown):v is number=>count(v)&&v<=REPUTATION_RULES.maximum;
export function parseReputationClaims(raw:unknown,owner:string):ReputationClaims|undefined {
 if(!reputationObject(raw)||!keys(raw,['version','accounts','starts'])||raw.version!==1||!reputationObject(raw.accounts)||Object.keys(raw.accounts).length>32)return;
 for(const [sid,account]of Object.entries(raw.accounts)){
  if(!reputationId(sid)||!reputationObject(account)||!Object.keys(account).length||!keys(account,Object.keys(REPUTATION_RULES.sources)))return;
  for(const [key,r]of Object.entries(account)){
   if(!reputationObject(r)||!keys(r,['sourceEventId','sourceKey','tick','before','after'])||!count(r.sourceEventId,1)||!count(r.tick)||!score(r.before)||!score(r.after)
    ||r.after!==Math.min(REPUTATION_RULES.maximum,r.before+REPUTATION_RULES.sources[key as ReputationMilestone])||typeof r.sourceKey!=='string'||r.sourceKey.length>600)return;
   let source;try{source=JSON.parse(r.sourceKey);}catch{return;}
   if(!Array.isArray(source)||source.length<4||source.length>8||source[0]!=='shared'||source[1]!==owner||source[2]!==key||source.slice(3).some(v=>!(typeof v==='string'&&v.length>0&&v.length<=160)&&!count(v)))return;
  }
 }
 if(raw.starts!==undefined){
  if(!reputationObject(raw.starts)||!keys(raw.starts,['chapter4','chapter5'])||!Object.keys(raw.starts).length)return;
  for(const v of Object.values(raw.starts))if(!reputationObject(v)||!keys(v,['sectId','sourceEventId','tick'])||v.sectId!==null&&!reputationId(v.sectId)||!count(v.sourceEventId,1)||!count(v.tick))return;
 }
 if(!Object.keys(raw.accounts).length&&!raw.starts)return;
 // Chapter resolutions and caravan are personal lifetime milestones, never duplicated across sects/choices.
 for(const group of [['caravan'],['chapter4'],['chapter5_route','chapter5_supply','chapter5_pact']]){
  if(Object.values(raw.accounts).reduce<number>((n,a)=>n+Object.keys(a as object).filter(k=>group.includes(k)).length,0)>1)return;
 }
 return structuredClone(raw) as unknown as ReputationClaims;
}
export function parseGuiyuanClaims(raw:unknown,owner:string):Record<string,SectShopLimitRecord>|undefined {
 if(!reputationObject(raw)||!Object.keys(raw).length||Object.keys(raw).length>32)return;
 for(const [sid,v]of Object.entries(raw)){
  if(!reputationObject(v)||!keys(v,['schemaVersion','playerId','sectId','window','usedBySku','seq','last'])||!reputationObject(v.usedBySku)||!keys(v.usedBySku,['guiyuan_lu'])
   ||!reputationObject(v.last)||!keys(v.last,['proof','seq','cost','atMs','usedAfter','remainingAfter','resetAtMs'])||!reputationObject(v.last.proof)
   ||!keys(v.last.proof,['playerId','sectId','sku','policyId','revision','window','expectedSeq']))return;
  const r=parseSectShopLimitRecord(v);
  if(!reputationId(sid)||r.kind!=='valid'||r.value.playerId!==owner||r.value.sectId!==sid||r.value.seq<1
   ||Object.keys(r.value.usedBySku).some(k=>k!=='guiyuan_lu')||Object.values(r.value.usedBySku).some(n=>n>1)
   ||r.value.last?.proof.policyId!=='coupling_guiyuan'||r.value.last.proof.revision!=='v1'||r.value.last.cost!==30||r.value.last.usedAfter!==1||r.value.last.remainingAfter!==0)return;
 }
 return structuredClone(raw) as Record<string,SectShopLimitRecord>;
}
