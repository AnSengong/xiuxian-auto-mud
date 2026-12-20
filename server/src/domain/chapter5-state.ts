import type {Player,WorldState} from './types.ts';
import {CHAPTER5 as C,CHAPTER5_CHOICES,type Chapter5Choice} from './data/chapter5.ts';
import {parseChapter4Record} from './chapter4-investigation.ts';
import {evaluateFact} from './facts.ts';
export interface Chapter5Record {
 version:1;ownerId:string;revision:number;stage:'started'|'chosen'|'active'|'defeated'|'won'|'resolved';choice:Chapter5Choice|null;attempts:number;battleId:string|null;
 basis:{investigation:boolean;combat:boolean;negotiation:boolean};startedDay:number;quotaClaimed:number;pactConsumed:boolean;reward:{key:string;amount:number}|null;sealed?:true;
}
const env=(globalThis as {process?:{env?:Record<string,string|undefined>}}).process?.env;
let enabled=env?.LGE_CHAPTER5==='1';
export const chapter5Enabled=()=>enabled;
export function configureChapter5(on:boolean){enabled=on;}
const integer=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
function object(raw:unknown,keys:readonly string[]):Record<string,unknown>|undefined{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))return;
 const ds=Object.getOwnPropertyDescriptors(raw),own=Reflect.ownKeys(raw);
 if(own.length!==keys.length||own.some(k=>typeof k!=='string'||!keys.includes(k))||keys.some(k=>!ds[k]||!('value' in ds[k]!)))return;
 return Object.fromEntries(keys.map(k=>[k,ds[k]!.value]));
}
const sealed=():Chapter5Record=>({version:1,ownerId:'',revision:0,stage:'started',choice:null,attempts:0,battleId:null,basis:{investigation:false,combat:false,negotiation:false},startedDay:0,quotaClaimed:0,pactConsumed:false,reward:null,sealed:true});
/** Invalid records remain present and untouched in storage, never re-open their reward path. */
export function parseChapter5(raw:unknown):Chapter5Record|undefined{
 if(raw===undefined)return;
 try{
  const r=object(raw,['version','ownerId','revision','stage','choice','attempts','battleId','basis','startedDay','quotaClaimed','pactConsumed','reward']);
  if(!r||r.version!==1||typeof r.ownerId!=='string'||!/^[a-zA-Z0-9_-]{1,120}$/.test(r.ownerId)||!integer(r.revision)||r.revision<1||r.revision>1000000||!integer(r.startedDay)||!integer(r.attempts)||r.attempts>C.maxAttempts||!integer(r.quotaClaimed)||typeof r.pactConsumed!=='boolean')return sealed();
  const basis=object(r.basis,['investigation','combat','negotiation']);if(!basis||Object.values(basis).some(v=>typeof v!=='boolean'))return sealed();
  if(!['started','chosen','active','defeated','won','resolved'].includes(String(r.stage)))return sealed();
  if(r.stage==='started'){if(r.choice!==null||r.attempts!==0||r.battleId!==null)return sealed();}
  else if(!CHAPTER5_CHOICES.includes(r.choice as Chapter5Choice))return sealed();
  if(r.stage==='chosen'){if(r.attempts!==0||r.battleId!==null)return sealed();}
  if(['active','defeated','won','resolved'].includes(String(r.stage))&&(r.attempts===0||r.battleId!=='ch5:'+r.ownerId+':'+r.attempts))return sealed();
  const reward=r.reward===null?null:object(r.reward,['key','amount']);
  if(r.stage==='resolved'?!reward||reward.key!=='chapter5:'+r.ownerId||reward.amount!==C.rewardLow:r.reward!==null||r.quotaClaimed!==0||r.pactConsumed)return sealed();
  const maximum=r.choice==='supply'?3+(basis.investigation?1:0):1;
  if(r.quotaClaimed>maximum||r.pactConsumed&&r.choice!=='pact')return sealed();
  return {...r,basis:{...basis},reward} as unknown as Chapter5Record;
 }catch{return sealed();}
}
export function chapter5Book(p:Player){const b=parseChapter5(p.flags.chapter5);return b?.sealed||b&&b.ownerId!==p.id?sealed():b;}
export function chapter5Basis(p:Player){const b=parseChapter4Record(p.flags.chapter4);return b&&!b.sealed&&b.ownerId===p.id&&b.reward&&b.facts.includes('ch4_resolved')?{investigation:b.revision===5,combat:b.combat?.stage==='won',negotiation:b.negotiation?.stage==='settled'}:undefined;}
/** Accepted cases retain return access OFF, including unclaimed entitlements and completed revisits. */
export function chapter5Pending(p:Player){const b=chapter5Book(p);return !!b&&!b.sealed;}
export function chapter5TrialCost(b:Chapter5Record){return b.choice&&b.basis[C.choices[b.choice].basis]?C.backedTrialLow:C.trialLow;}
/** Regional supply is a 0/1 rule projection from the committed public fact, not another mutable world counter. */
export function chapter5SupplyLevel(w:WorldState){return evaluateFact(w,'ch5_backed_supply').truth===true?1:0;}
export function chapter5Quota(b:Chapter5Record,w:WorldState){return b.stage==='resolved'?(b.choice==='supply'?2+(b.basis.investigation?1:0):0)+chapter5SupplyLevel(w):0;}
export function chapter5Fare(p:Player,to:string,cost:number,w?:WorldState){
 if(!w||!(p.loc.startsWith('dy_')||to.startsWith('dy_'))||evaluateFact(w,'ch5_backed_route').truth!==true)return cost;
 const b=chapter5Book(p),own=b&&!b.sealed&&b.stage==='resolved'&&b.choice==='route';return Math.max(1,cost-1-(own?1:0));
}
export function chapter5TrialPending(p:Player,name?:string){const b=chapter5Book(p);return !!b&&!b.sealed&&!!b.choice&&['chosen','defeated'].includes(b.stage)&&p.loc===C.trialLoc&&name===C.choices[b.choice].foeName;}
