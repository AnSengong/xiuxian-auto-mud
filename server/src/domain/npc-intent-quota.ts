import type {WorldState} from './types.ts';
import {markMetaChanged} from './persistence-change.ts';
import {id,record,uint} from './npc-simulation/shape.ts';
export const NPC_INTENT_DAILY_QUOTA=3;
export const NPC_INTENT_QUOTA_KEY='npc_intent_quota:v1';
export interface PersistentIntentQuota {version:1;day:number;used:Record<string,number>}
const transientQuotas=new WeakMap<WorldState,Map<string,{day:number;used:number}>>();
export function originalIntentQuotaUsed(w:WorldState,npcId:string):number {
  const durable=persistentIntentQuotaUsed(w,npcId);if(durable!==undefined)return durable;
  const old=transientQuotas.get(w)?.get(npcId);return old?.day===w.day?old.used:0;
}
export function chargeOriginalIntentQuota(w:WorldState,npcId:string):void {
  if(chargePersistentIntentQuota(w,npcId))return;
  let entries=transientQuotas.get(w);if(!entries){entries=new Map();transientQuotas.set(w,entries);}
  entries.set(npcId,{day:w.day,used:originalIntentQuotaUsed(w,npcId)+1});
}
/** The original Runtime may replace the World object on rollback. Preserve its legacy
 * in-memory quota while activating persistence; durable counts already live in the snapshot. */
export function withIntentQuotaRollback<T>(world:()=>WorldState,commit:()=>T):T {
  const entries=transientQuotas.get(world()),before=entries?new Map([...entries].map(([key,value])=>[key,{...value}])):undefined;
  try{return commit();}catch(error){if(before)transientQuotas.set(world(),before);else transientQuotas.delete(world());throw error;}
}
export function parseIntentQuota(value:unknown):PersistentIntentQuota {
  if(!record(value,['version','day','used'])||value.version!==1||!uint(value.day)||!record(value.used,[],Object.keys(value.used??{})))throw Error('invalid_intent_quota');
  const entries=Object.entries(value.used);
  if(entries.length>100||entries.some(([key,n])=>!id(key)||!uint(n,NPC_INTENT_DAILY_QUOTA)))throw Error('invalid_intent_quota');
  return structuredClone(value) as unknown as PersistentIntentQuota;
}
export function decodeIntentQuota(raw:string|undefined):PersistentIntentQuota|undefined {
  if(raw===undefined)return undefined;
  try{return parseIntentQuota(JSON.parse(raw));}catch{throw Error('intent_quota_storage_invalid');}
}
export function serializeIntentQuota(value:PersistentIntentQuota):string {return JSON.stringify(parseIntentQuota(value));}
export function persistentIntentQuotaUsed(w:WorldState,npcId:string):number|undefined {
  const q=w.npcIntentQuota;if(!q||!Object.hasOwn(q.used,npcId))return undefined;
  return w.day<q.day?NPC_INTENT_DAILY_QUOTA:w.day===q.day?q.used[npcId]:0;
}
/** Activate persistence for explicit actors; capture their existing original in-memory count.
 * Existing tracked actors are never removed/reset by reopening a host or changing its roster. */
export function activateIntentQuota(w:WorldState,ids:readonly string[]):void {
  if(!uint(w.day)||ids.some(key=>!id(key)))throw Error('invalid_intent_quota_activation');
  const old=w.npcIntentQuota;if(old){parseIntentQuota(old);if(w.day<old.day)throw Error('intent_quota_day_regression');}
  const used=Object.fromEntries(Object.keys(old?.used??{}).map(key=>[key,w.day===old!.day?old!.used[key]:0]));
  for(const key of ids)if(!Object.hasOwn(used,key))used[key]=originalIntentQuotaUsed(w,key);
  const next=parseIntentQuota({version:1,day:w.day,used});
  if(JSON.stringify(old)===JSON.stringify(next))return;
  w.npcIntentQuota=next;markMetaChanged(w,'npcIntentQuota');
}
/** Return false only for a legacy untracked actor. Never fall back on a malformed durable lane. */
export function chargePersistentIntentQuota(w:WorldState,npcId:string):boolean {
  const used=persistentIntentQuotaUsed(w,npcId);if(used===undefined)return false;
  if(used>=NPC_INTENT_DAILY_QUOTA)throw Error('intent_quota_exhausted');
  const old=w.npcIntentQuota!,next:PersistentIntentQuota={version:1,day:w.day,used:Object.fromEntries(Object.keys(old.used).map(key=>[key,w.day===old.day?old.used[key]:0]))};
  next.used[npcId]=used+1;w.npcIntentQuota=next;markMetaChanged(w,'npcIntentQuota');return true;
}
