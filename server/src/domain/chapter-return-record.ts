/** Two finite private chapter promises. No IO, inferred history, resources or AI. */
import {reputationObject as object,reputationId as id} from './sect-reputation-record.ts';
export type ReturnChapter='chapter4'|'chapter5';
export type ReturnPath='investigation'|'combat'|'negotiation'|'route'|'supply'|'pact';
export interface ChapterReturn {
 sectId:string|null;startedEventId:number;startedTick:number;
 reward?:{key:string;path:ReturnPath;sourceEventId:number;tick:number;state:'pending'|'claimed'|'ineligible';claimedEventId?:number;claimedTick?:number};
}
export interface ChapterReturns {version:1;chapter4?:ChapterReturn;chapter5?:ChapterReturn}
const keys=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).every(k=>allowed.includes(k));
const int=(v:unknown,min=0):v is number=>Number.isSafeInteger(v)&&Number(v)>=min;
export function parseChapterReturns(raw:unknown,owner:string):ChapterReturns|undefined {
 if(!object(raw)||!keys(raw,['version','chapter4','chapter5'])||raw.version!==1||!raw.chapter4&&!raw.chapter5)return;
 for(const chapter of ['chapter4','chapter5'] as const){
  const r=raw[chapter];if(r===undefined)continue;
  if(!object(r)||!keys(r,['sectId','startedEventId','startedTick','reward'])||r.sectId!==null&&!id(r.sectId)||!int(r.startedEventId,1)||!int(r.startedTick))return;
  if(r.reward===undefined)continue;const q=r.reward;
  if(!object(q)||!keys(q,['key','path','sourceEventId','tick','state','claimedEventId','claimedTick'])||q.key!==chapter+':'+owner
   ||typeof q.path!=='string'||!(chapter==='chapter4'?['investigation','combat','negotiation']:['route','supply','pact']).includes(q.path)
   ||!int(q.sourceEventId,r.startedEventId+1)||!int(q.tick,r.startedTick)||typeof q.state!=='string'||!['pending','claimed','ineligible'].includes(q.state))return;
  if(r.sectId===null?q.state!=='ineligible':q.state==='ineligible')return;
  if(q.state==='claimed'){if(!int(q.claimedEventId,q.sourceEventId)||!int(q.claimedTick,q.tick))return;}
  else if(q.claimedEventId!==undefined||q.claimedTick!==undefined)return;
 }
 return structuredClone(raw) as unknown as ChapterReturns;
}
