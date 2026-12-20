/** Player forge production and its competition share one pure engine and Runtime transaction. */
import type {Player,WorldState,GameState,Action,GameEvent} from '../../domain/types.ts';
import type {ForgeRequest} from '../../shared/post-golden-forge-request.ts';
import type {PgxActionView,PgxSectionView} from '../../shared/post-golden-view.ts';
import type {PgxAccountEntry,PgxReceipt} from '../../domain/sect-affiliation.ts';
import {beginForge,workForge,abandonForge,readForgeWork,forgeResult,forgeStandings,type ForgeWork} from '../../domain/forging.ts';
import {FORGING_RULE} from '../../domain/data/forging.ts';
import {M5_AWARDS} from '../../domain/data/competitions/m5.ts';
import {contentFor} from '../../domain/post-golden-content.ts';
import {parsePgxCraftRecipe,type PgxCraftRecipe} from '../../domain/sect-crafting.ts';
import {pgxEnabled,pgxCraftEnabled,pgxPackets,pgxContentPackets,pgxWorldId,pgxReceiptId,pgxEntryHandle} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {hiddenAsleep,headingHome} from '../../domain/npc-schedule.ts';
import {isEscorted} from '../../domain/escort.ts';
import {itemCount,removeItem,addItem} from '../../domain/store.ts';
import {competitionHour,competitionEpoch} from '../../domain/sect-competition/policy.ts';
import {PGX_FORGE} from '../../shared/config.ts';
import type {TransactionContext} from '../../db/driver.ts';
import {loadExtension,saveExtension} from '../../db/repositories/post-golden-extension-repo.ts';
import {loadIdentity,loadAccount} from '../../db/repositories/sect-affiliation-repo.ts';
import {competitionEpochOf,ensureCompetitionEpoch} from '../../db/repositories/sect-competition-repo.ts';
import {commitExtensionReceipt,extensionFact} from './common.ts';
import {ownSources as m5AdmissionSources,admitCraftForForge} from './m5.ts';

type Template<T>=T extends unknown?Omit<T,'requestId'>:never;
let available=PGX_FORGE;
export function configureForging(value:boolean|null){available=value??PGX_FORGE;}
const on=()=>available&&pgxEnabled(),competitionOn=()=>on()&&pgxCraftEnabled();
interface Journal {active:ForgeWork|null;last:ForgeWork|null}
interface Saved {
 version:1;worldId:string;ownerId:string;institutionId:string;id:string;seasonNo:number;closeHour:number;
 recipe:PgxCraftRecipe;award:typeof M5_AWARDS.craft;works:readonly ForgeWork[];activeId:string|null;closed:boolean;claimed:boolean;
}
interface Ref {id:string;institutionId:string}
const hour=(w:WorldState)=>competitionHour({day:w.day,hour:w.hour,tick:w.tick});
const jScope=(p:Player)=>({worldId:pgxWorldId(),ownerId:p.id,kind:'forge_journal',id:'current'});
const cScope=(p:Player,id:string)=>({worldId:pgxWorldId(),ownerId:p.id,kind:'forge_competition',id});
function journal(p:Player){
 const d=loadExtension<Journal>(pgxWorldId(),p.id,'forge_journal','current');
 if(d){if(!d.value||!Object.hasOwn(d.value,'active')||!Object.hasOwn(d.value,'last'))throw Error('forge_journal_corrupt');
  for(const w of [d.value.active,d.value.last])if(w){readForgeWork(w);if(w.worldId!==pgxWorldId()||w.ownerId!==p.id)throw Error('forge_foreign_work');}
  if(d.value.active&&forgeResult(d.value.active).closed||d.value.last&&!forgeResult(d.value.last).closed)throw Error('forge_journal_corrupt');}
 return d;
}
function saved(p:Player,id:string){
 const d=loadExtension<Saved>(pgxWorldId(),p.id,'forge_competition',id);if(!d)throw Error('forge_run_missing');const v=d.value;
 const recipe=parsePgxCraftRecipe(v.recipe);
 if(v.version!==1||v.id!==id||v.worldId!==pgxWorldId()||v.ownerId!==p.id||!recipe.ok||recipe.value.kind!=='gear'||recipe.value.institutionId!==v.institutionId||!Number.isSafeInteger(v.seasonNo)||v.seasonNo<0||!Number.isSafeInteger(v.closeHour)||v.closeHour<0||typeof v.closed!=='boolean'||typeof v.claimed!=='boolean'||!Array.isArray(v.works)||v.works.length+Number(v.activeId!==null)>3||v.closed&&v.activeId!==null||v.claimed&&!v.closed||JSON.stringify(v.award)!==JSON.stringify(M5_AWARDS.craft))throw Error('forge_run_corrupt');
 const ids=new Set<string>();for(const w of v.works){readForgeWork(w);if(!forgeResult(w).closed||w.worldId!==v.worldId||w.ownerId!==p.id||w.institutionId!==v.institutionId||w.competitionId!==v.institutionId+'_craft'||w.seasonNo!==v.seasonNo||JSON.stringify(w.recipe)!==JSON.stringify(v.recipe)||ids.has(w.id))throw Error('forge_proof_corrupt');ids.add(w.id);}
 if(v.activeId!==null){const w=journal(p)?.value.active;if(!w||w.id!==v.activeId||w.institutionId!==v.institutionId||w.competitionId!==v.institutionId+'_craft'||w.seasonNo!==v.seasonNo||JSON.stringify(w.recipe)!==JSON.stringify(v.recipe)||ids.has(w.id))throw Error('forge_active_corrupt');}
 return d;
}
function ownIndex(p:Player){return loadExtension<Ref[]>(pgxWorldId(),p.id,'forge_index','runs');}
function packet(org:string){const h=pgxPackets().find(h=>h.institution.id===org);if(!h)throw Error('unknown_institution');return h;}
function recipes(org:string){const h=packet(org);return contentFor([h],pgxContentPackets())[0]!.recipes.filter(r=>r.kind==='gear'&&r.minStage.realm==='golden'&&r.minStage.layer===1);}
function craftAllowed(p:Player,org:string,resource:string,capability:'craft'|'compete'='craft'){
 const access=pgxPermissionContext(p);return !!access&&resolvePgxAccess(access,org,capability,resource).allowed;
}
function here(p:Player,w:WorldState,org:string,role:'forger'|'officer'){
 const h=packet(org),loc=h.institution.departments[role==='forger'?'forge':'office'],id=h.institution.roles[role],n=id?w.npc[id]:undefined;
 return !!loc&&!!id&&p.loc===loc&&!!n&&n.loc===loc&&!n.departed&&!hiddenAsleep(w,p,id)&&!headingHome(w,id)&&!isEscorted(w,id);
}
function free(p:Player){if(p.hp<=0||p.flags.battle||p.flags.journey||p.flags.secretRealm?.run)throw Error('busy');}
function canWork(p:Player,w:WorldState,org:string,recipe:PgxCraftRecipe){
 return on()&&here(p,w,org,'forger')&&meetsStageRequirement(p,recipe.minStage)&&craftAllowed(p,org,recipe.id)&&recipes(org).some(r=>JSON.stringify(r)===JSON.stringify(recipe));
}
function cycle(w:WorldState,org:string){const e=competitionEpochOf(pgxWorldId(),org+'_craft');return e===undefined||hour(w)<e?null:{no:Math.floor((hour(w)-e)/336),close:e+(Math.floor((hour(w)-e)/336)+1)*336};}
export function maintainForge(tx:TransactionContext,w:WorldState){
 if(competitionOn())for(const h of pgxPackets())ensureCompetitionEpoch(tx,pgxWorldId(),h.institution.id+'_craft',competitionEpoch({day:w.day,hour:w.hour,tick:w.tick}));
}
function costEntry(p:Player,org:string,receiptId:string,n:number,operation:'spend'|'grant'):PgxAccountEntry[] {
 if(!n)return [];const a=loadAccount(pgxWorldId(),p.id,org),beforeAvailable=a?.available??0,beforeTotal=a?.total??0;
 if(operation==='spend'&&beforeAvailable<n)throw Error('insufficient_contribution');
 return [{version:1,id:'a_'+receiptId,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,operation,source:operation==='spend'?'craft':'competition',sourceReceiptId:receiptId,businessKey:'forge_account_'+receiptId,amount:n,beforeAvailable,afterAvailable:beforeAvailable+(operation==='spend'?-n:n),beforeTotal,afterTotal:beforeTotal+(operation==='grant'?n:0)}];
}
function takeCost(p:Player,recipe:PgxCraftRecipe){
 if(!Number.isSafeInteger(p.stones)||p.stones<recipe.cost.stones||recipe.cost.items.some(i=>!Number.isSafeInteger(itemCount(p,i.itemKey))||itemCount(p,i.itemKey)<i.count))throw Error('insufficient_forge_materials');
 p.stones-=recipe.cost.stones;for(const i of recipe.cost.items)if(!removeItem(p,i.itemKey,i.count))throw Error('inventory_changed');
}
function refIndex(tx:TransactionContext,p:Player,ref:Ref){
 const d=ownIndex(p),old=d?.value??[],rows=old.filter(r=>!saved(p,r.id).value.claimed);if(rows.length>=128)throw Error('too_many_unclaimed_forge_runs');
 saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'forge_index',id:'runs'},d?.revision??null,[...rows,ref]);
}
function rosterScope(org:string,no:number){return {worldId:pgxWorldId(),ownerId:'forge_host',kind:'forge_roster',id:org+'_'+no};}
function ranking(p:Player,v:Saved):number|null {
 const rows=loadExtension<{ownerId:string;id:string}[]>(pgxWorldId(),'forge_host','forge_roster',v.institutionId+'_'+v.seasonNo)?.value??[];
 const candidates=rows.map(r=>loadExtension<Saved>(pgxWorldId(),r.ownerId,'forge_competition',r.id)?.value).filter((x):x is Saved=>!!x&&x.closed&&JSON.stringify(x.recipe)===JSON.stringify(v.recipe));
 for(const row of candidates)saved({...p,id:row.ownerId},row.id);
 return forgeStandings(candidates.map(r=>({ownerId:r.ownerId,works:r.works}))).find(r=>r.ownerId===p.id)?.rank??null;
}
export function executeForge(tx:TransactionContext,s:GameState,q:ForgeRequest,a:Action,emit:(text:string|readonly GameEvent[])=>readonly number[]):PgxReceipt {
 const p=s.player,h=pgxPackets().find(h=>h.institution.id===q.institutionId||pgxEntryHandle(p,h.institution.id)===q.institutionId);if(!h)throw Error('unknown_institution');const org=h.institution.id,receiptId=pgxReceiptId(p,q.requestId),now=s.now!;free(p);
 if(q.kind==='forge_competition'&&q.op==='admit'){
  if(!competitionOn())throw Error('forge_admission_unavailable');
  return admitCraftForForge(tx,s,{...q,kind:'craft_competition',institutionId:org},a,emit);
 }
 let j=journal(p),value:Journal=j?.value??{active:null,last:null},entries:PgxAccountEntry[]=[],facts:ReturnType<typeof extensionFact>[]=[],message='';
 const event=(text:string)=>{const n=emit(text)[0];if(!n)throw Error('event_missing');return 'event_'+n;};
 const begin=(recipe:PgxCraftRecipe,competitionId:string|null,seasonNo:number|null)=>{
  if(value.active)throw Error('forge_already_active');if(!canWork(p,s.world,org,recipe))throw Error('forge_unavailable');
  entries=costEntry(p,org,receiptId,recipe.cost.contribution,'spend');takeCost(p,recipe);
  return beginForge({id:'forge_'+receiptId,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,competitionId,seasonNo,recipe:structuredClone(recipe),startedReceiptId:receiptId,startedEventId:event('已按器谱投入本作材料与费用；工序由本人逐步完成。')});
 };
 const end=(w:ForgeWork)=>{
  const result=forgeResult(w);if(!result.closed)throw Error('forge_not_finished');value={active:null,last:w};
  if(result.produced){const count=itemCount(p,result.produced.itemKey);if(!Number.isSafeInteger(count)||!Number.isSafeInteger(count+1))throw Error('invalid_inventory');addItem(p,result.produced.itemKey,1);
   facts.push(extensionFact(p,org,'craft_completed',w.recipe.id,q.requestId,now,{recipeId:w.recipe.id,outputItemKey:result.produced.itemKey,count:1}));}
  message=result.outcome==='finished'?'本作精整，器物已收入背包。':result.outcome==='formed'?'本作成器，器物已收入背包。':'本作未成器，已投入的材料与费用不退。';
 };
 if(q.kind==='forging'){
  if((j?.revision??0)!==q.expectedRevision)throw Error('stale');
  if(q.op==='start'){const recipe=recipes(org).find(r=>r.id===q.recipeId);if(!recipe)throw Error('unknown_forge_recipe');value={...value,active:begin(recipe,null,null)};message='本作已开炉，请依器谱完成三道工序。';}
  else {const w=value.active;if(!w||w.id!==q.runId||w.institutionId!==org||w.competitionId!==null)throw Error('forge_foreign_work');
   if(q.op==='work'){if(!canWork(p,s.world,org,w.recipe))throw Error('forge_unavailable');const next=workForge(w,q.choiceId,receiptId,event('本人完成炼器工序，结果按器谱核对。'));if(forgeResult(next).closed)end(next);else{value={...value,active:next};message='本步已保存，请继续下一道工序。';}}
   else if(q.op==='abandon')end(abandonForge(w,receiptId,event('本人结束已付费作品；不退材料，不产出器物。')));else throw Error('invalid_forge_operation');
  }
 }else {
  if(q.op==='register'){
   const c=cycle(s.world,org);if(!competitionOn()||!c||!here(p,s.world,org,'officer')||!craftAllowed(p,org,org+'_craft','compete'))throw Error('forge_registration_unavailable');
   if((loadIdentity(pgxWorldId(),p.id,org)?.revision??0)!==q.expectedRevision)throw Error('stale');
   if(loadExtension(pgxWorldId(),p.id,'m5_craft_slot',org+'_'+c.no))throw Error('already_registered');
   const recipe=recipes(org)[0];if(!recipe||!craftAllowed(p,org,recipe.id)||!meetsStageRequirement(p,recipe.minStage))throw Error('forge_recipe_permission');
   const id='forge_comp_'+receiptId,run:Saved={version:1,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,id,seasonNo:c.no,closeHour:c.close,recipe:structuredClone(recipe),award:structuredClone(M5_AWARDS.craft),works:[],activeId:null,closed:false,claimed:false};
   saveExtension(tx,cScope(p,id),null,run);saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'m5_craft_slot',id:org+'_'+c.no},null,{id});refIndex(tx,p,{id,institutionId:org});
   const rs=rosterScope(org,c.no),old=loadExtension<{ownerId:string;id:string}[]>(rs.worldId,rs.ownerId,rs.kind,rs.id);if(old?.value.some(r=>r.ownerId===p.id)|| (old?.value.length??0)>=256)throw Error('forge_roster_full');saveExtension(tx,rs,old?.revision??null,[...(old?.value??[]),{ownerId:p.id,id}]);
   message='本届炼器三作已登记，与丹道共用本届技艺名额；到本机构器房亲手制作。';
  }else {
   if(!q.runId)throw Error('run_required');const d=saved(p,q.runId),run=structuredClone(d.value);if(run.institutionId!==org||d.revision!==q.expectedRevision)throw Error('stale_or_foreign_run');
   if(q.op==='begin'){
    if(!competitionOn()||hour(s.world)>=run.closeHour||run.closed||run.works.length>=3||run.activeId||!craftAllowed(p,org,org+'_craft','compete'))throw Error('forge_competition_closed');
    const w=begin(run.recipe,org+'_craft',run.seasonNo);value={...value,active:w};run.activeId=w.id;message='本届第 '+(run.works.length+1)+' 作已扣料开炉，失败也占一次。';
   }else if(q.op==='work'){
    const w=value.active;if(!competitionOn()||hour(s.world)>=run.closeHour||run.closed||!w||w.id!==run.activeId||!craftAllowed(p,org,org+'_craft','compete')||!canWork(p,s.world,org,run.recipe))throw Error('forge_competition_unavailable');
    const next=workForge(w,q.choiceId,receiptId,event('本届本人完成炼器工序；本步只执行一次。'));if(forgeResult(next).closed){end(next);run.works=[...run.works,next];run.activeId=null;if(run.works.length===3)run.closed=true;}else{value={...value,active:next};message='本届本步已保存，请继续下一道工序。';}
   }else if(q.op==='finish'){
    if(run.closed)throw Error('forge_competition_closed');
    if(run.activeId){const w=value.active;if(!w||w.id!==run.activeId)throw Error('forge_active_corrupt');const stopped=abandonForge(w,receiptId,event('本人封卷，未完成作品按失败计，材料费用保留实际消耗。'));end(stopped);run.works=[...run.works,stopped];run.activeId=null;}
    run.closed=true;message='本届已封卷，未开作次数不计成绩。';
   }else if(q.op==='claim'){
    if(!run.closed||run.claimed||!run.works.length)throw Error('no_actual_forge_award');const score=run.works.reduce((n,w)=>n+forgeResult(w).score,0),stones=run.award.participation.stones+score*run.award.perScore.stones,contribution=run.award.participation.contribution+score*run.award.perScore.contribution;
    if(!Number.isSafeInteger(p.stones+stones))throw Error('wallet_overflow');p.stones+=stones;entries=costEntry(p,org,receiptId,contribution,'grant');run.claimed=true;
    facts.push(extensionFact(p,org,'competition_result',run.id,q.requestId,now,{competitionId:org+'_craft',representingSectId:null,result:'participant'}));message='本人炼器成绩已兑现：'+stones+' 下品灵石、'+contribution+' 本机构贡献。';
   }else throw Error('invalid_forge_operation');
   saveExtension(tx,cScope(p,q.runId),d.revision,run);
  }
 }
 saveExtension(tx,jScope(p),j?.revision??null,value);p.flags.pgxForge={version:1,worldId:pgxWorldId()};
 return commitExtensionReceipt(tx,p,org,a,now,emit(message),facts,{entries});
}
const costLines=(r:PgxCraftRecipe)=>[r.cost.stones+' 下品灵石',r.cost.contribution+' 本机构贡献',...r.cost.items.map(i=>i.itemKey+' × '+i.count),'失败或主动结束不退投入。'];
export function forgeSections(p:Player,w:WorldState):PgxSectionView[]{
 if(!on()&&p.flags.pgxForge?.worldId!==pgxWorldId())return [];
 const sections:PgxSectionView[]=[],j=journal(p),active=j?.value.active;
 const action=(key:string,label:string,q:Template<ForgeRequest>,cost:readonly string[]=[]):PgxActionView=>({key,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:q as ForgeRequest},confirmation:cost.length?'cost':'none',costLines:cost,consequenceLines:[]});
 const section=(key:string,title:string,summary:string,actions:PgxActionView[],details:string[],state:PgxSectionView['state']='ready'):PgxSectionView=>({key,kind:'competition',title,summary,state,stateText:state==='in_progress'?'工序进行中':state==='recovery_only'?'仅可收尾':state==='completed'?'已封卷':'可办理',detailLines:details,actions,clock:null,sourceReceiptId:null});
 const workActions=(work:ForgeWork,base:Omit<ForgeRequest,'requestId'|'op'>,can:boolean)=>can?FORGING_RULE.phases[work.steps.length]!.choices.map(c=>action('forge_work_'+c.id,c.label,{...base,op:'work',choiceId:c.id})):[];
 if(on())for(const h of pgxPackets()){
  const org=h.institution.id,recipe=recipes(org)[0];if(!recipe)continue;
  if(!active&&canWork(p,w,org,recipe))sections.push(section(org+'_forge','亲手炼器：'+recipe.output.itemKey,'按本宗器谱亲手完成三道工序；本次是日常制作，不计赛事。',[action(org+'_forge_start','投入材料开始制作',{version:1,kind:'forging',op:'start',institutionId:org,runId:null,expectedRevision:j?.revision??0,recipeId:recipe.id},costLines(recipe))],FORGING_RULE.phases.map(p=>p.hint)));
  const c=cycle(w,org);if(competitionOn()&&c&&here(p,w,org,'officer')&&craftAllowed(p,org,recipe.id)&&!loadExtension(pgxWorldId(),p.id,'m5_craft_slot',org+'_'+c.no)){
   const admitted=craftAllowed(p,org,org+'_craft','compete'),sources=m5AdmissionSources(p,org),base={version:1 as const,kind:'forge_competition' as const,institutionId:org,runId:null,expectedRevision:loadIdentity(pgxWorldId(),p.id,org)?.revision??0};
   if(sources.length)sections.push(section(org+'_forge_competition',h.name+'炼器三作','丹道与炼器每届二选一；最多三作，按本人实际作品计分。',[action(org+'_forge_register',admitted?'报名本届炼器赛':'核验本人炼器赛资格',admitted?{...base,op:'register'}:{...base,op:'admit',sourceReceiptId:sources[0]!.sourceReceiptId})],['题目：'+recipe.output.itemKey,'成器 1 分，精整 2 分，失败 0 分；材料与费用由本人承担。','同届技艺奖励最高 180 下品灵石、36 本机构贡献。']));
  }
 }
 if(active&&active.competitionId===null){const base={version:1 as const,kind:'forging' as const,institutionId:pgxEntryHandle(p,active.institutionId),runId:active.id,expectedRevision:j!.revision},can=canWork(p,w,active.institutionId,active.recipe);
  sections.push(section(active.id,'亲手炼器：'+active.recipe.output.itemKey,'已完成 '+active.steps.length+' / 3 道工序。',[...workActions(active,base,can),action('forge_abandon','结束这件作品',{...base,op:'abandon'},['已投材料与费用不退；不产出器物。'])],[FORGING_RULE.phases[active.steps.length]!.hint,'继续地点：'+packet(active.institutionId).locations[packet(active.institutionId).institution.departments.forge!]!.name],can?'in_progress':'recovery_only'));
 }
 for(const ref of ownIndex(p)?.value??[]){const d=saved(p,ref.id),v=d.value;if(v.claimed)continue;
  const base={version:1 as const,kind:'forge_competition' as const,institutionId:pgxEntryHandle(p,v.institutionId),runId:v.id,expectedRevision:d.revision},actions:PgxActionView[]=[],can=competitionOn()&&hour(w)<v.closeHour&&craftAllowed(p,v.institutionId,v.institutionId+'_craft','compete')&&canWork(p,w,v.institutionId,v.recipe),score=v.works.reduce((n,w)=>n+forgeResult(w).score,0);
  if(!v.closed){if(v.activeId&&active)actions.push(...workActions(active,base,can));else if(!active&&can)actions.push(action('forge_comp_begin','投入下一作材料',{...base,op:'begin'},costLines(v.recipe)));actions.push(action('forge_comp_finish','结束本届炼器',{...base,op:'finish'},['未完成作品计失败，已投入材料与费用不退。']));}
  else if(v.works.length)actions.push(action('forge_comp_claim','领取本人炼器成绩',{...base,op:'claim'}));
  const rank=v.closed?ranking(p,v):null;
  sections.push(section(v.id,'炼器三作：'+v.recipe.output.itemKey,'已开作 '+(v.works.length+Number(v.activeId!==null))+' / 3，已封卷作品得分 '+score+'。',actions,[...(v.activeId&&active?[FORGING_RULE.phases[active.steps.length]!.hint]:[]),'器房：'+packet(v.institutionId).locations[packet(v.institutionId).institution.departments.forge!]!.name,'普通炼器、旧库存、交易与器房委托均不算本届作品。',...(rank!==null?['本届同题已封卷成绩暂列第 '+rank+'（同分并列）；本届结束后定序。']:[]),'成器与精整沿用原谱装备属性，不额外增强。'],v.closed?'completed':can?'in_progress':'recovery_only'));
 }
 if(j?.value.last?.competitionId===null){const last=j.value.last,result=forgeResult(last);sections.push(section('forge_last','最近炼器结果',result.outcome==='finished'?'精整成器':result.outcome==='formed'?'成器':'未成器',[],[last.recipe.output.itemKey,'已实际支付材料与费用；结果回执已保存。'],result.produced?'completed':'failed'));}
 return sections;
}
