/** Configured hidden services: verified preparation, real visitor paths, paid return and crafting. */
import type {Action,GameState,GameEvent,Player,WorldState,ExitDir} from '../../domain/types.ts';
import type {HiddenServiceRequest} from '../../shared/post-golden-extension-request.ts';
import type {TransactionContext} from '../../db/driver.ts';
import type {PgxGrant,PgxAccountEntry,PgxIdentityRequest} from '../../domain/sect-affiliation.ts';
import {resolveInstitution,resolveInstitutionDuty} from '../../domain/sect-affiliation.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {HIDDEN_CONTENTS,hiddenHostDefinitions} from './hidden-host.ts';
import {fortuneSnapshot,fortuneFacts,fortuneAvailable} from './fortune.ts';
import {readSourceReceipt} from '../../db/repositories/hidden-fortune-repo.ts';
import {loadIdentity,loadAccount,pgxRequestDigest,type PgxStoryFact} from '../../db/repositories/sect-affiliation-repo.ts';
import {loadExtension,saveExtension} from '../../db/repositories/post-golden-extension-repo.ts';
import {pgxWorldId,pgxReceiptId,pgxFortuneEnabled,applyPgxPlan} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {performAction} from '../../domain/actions.ts';
import {staminaOf,spendStamina} from '../../domain/stamina.ts';
import {addItem,removeItem,itemCount} from '../../domain/store.ts';
import {playerStage} from '../../domain/cultivation/player-stage.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {hiddenAsleep} from '../../domain/npc-schedule.ts';
import {revealPlace,revealRoute} from '../../domain/map-cognition.ts';
import {LOCATIONS} from '../../domain/world-data.ts';
import {PGX_CRAFT_RECIPES} from '../../domain/data/post-golden/recipes.ts';
import {planSectCraft} from '../../domain/sect-crafting.ts';
import type {PgxInstitutionContext} from '../../domain/sect-referral.ts';
import type {PgxSectionView,PgxActionView} from '../../shared/post-golden-view.ts';
import {extensionFact,commitExtensionReceipt} from './common.ts';
import {fortuneId} from '../../domain/hidden-fortune.ts';
const hiddenHandle=(p:Player,org:string)=>fortuneId('pgx_hidden_entry',pgxWorldId(),p.id,org);
function present(p:Player,w:WorldState,npc:string,loc:string){return p.loc===loc&&w.npc[npc]?.loc===loc&&!w.npc[npc]?.departed&&!hiddenAsleep(w,p,npc);}
function contributionEntry(p:Player,org:string,requestId:string,amount:number,operation:'grant'|'spend'):PgxAccountEntry{
  const account=loadAccount(pgxWorldId(),p.id,org),available=account?.available??0,total=account?.total??0;
  if(operation==='spend'&&available<amount)throw Error('insufficient_contribution');
  return {version:1,id:'a_'+pgxReceiptId(p,requestId),worldId:pgxWorldId(),ownerId:p.id,institutionId:org,operation,source:'program',sourceReceiptId:pgxReceiptId(p,requestId),businessKey:'hidden_'+pgxReceiptId(p,requestId),amount,beforeAvailable:available,afterAvailable:available+(operation==='grant'?amount:-amount),beforeTotal:total,afterTotal:total+(operation==='grant'?amount:0)};
}
function reveal(p:Player,org:string,retreat=false){
  const host=hiddenHostDefinitions(),anchor=host.anchors[HIDDEN_CONTENTS.findIndex(h=>h.institution.id===org)]!;
  revealPlace(p,anchor.locationId,'quest');revealPlace(p,org+'_gate','quest');revealRoute(p,anchor.locationId,anchor.direction,'quest');revealRoute(p,org+'_gate',anchor.back,'quest');
  if(retreat){revealPlace(p,org+'_retreat','quest');revealRoute(p,org+'_gate','n','quest');revealRoute(p,org+'_retreat','s','quest');}
}
export function executeHiddenService(tx:TransactionContext,s:GameState,q:HiddenServiceRequest,action:Action,emit:(text:string|readonly GameEvent[])=>readonly number[]){
  if(!pgxFortuneEnabled())throw Error('feature_off');const p=s.player,now=s.now??Date.now(),content=HIDDEN_CONTENTS.find(c=>hiddenHandle(p,c.institution.id)===q.institutionId),access=pgxPermissionContext(p,now);
  if(!content||!access)throw Error('unavailable');const org=content.institution.id,institution=resolveInstitution(access.registry,org);if(!institution)throw Error('unavailable');
  if(q.expectedRevision!==(loadIdentity(pgxWorldId(),p.id,org)?.revision??0))throw Error('stale');
  if(p.flags.battle||p.flags.journey||p.flags.secretRealm?.run)throw Error('busy');
  const snapshot=fortuneSnapshot(p,now),chain=snapshot.chains.find(c=>c.chainId===content.fortune.chainId);if(!chain)throw Error('clue_required');
  const refs=fortuneFacts(p,org),id=pgxReceiptId(p,q.requestId);let facts:PgxStoryFact[]=[],entries:PgxAccountEntry[]=[],grants:{grant:PgxGrant;expectedRevision:null}[]=[],text='本次办理已保存。';
  const grant=(programId:string)=>{const program=institution.programs.find(pr=>pr.id===programId);if(!program||!meetsStageRequirement(p,program.requirement))throw Error('stage_denied');
    if(access.grants.some(raw=>(raw as PgxGrant).institutionId===org&&(raw as PgxGrant).programId===programId&&(raw as PgxGrant).status==='active'))throw Error('already_granted');
    grants.push({expectedRevision:null,grant:{version:1,id:'g_'+id,worldId:pgxWorldId(),ownerId:p.id,institutionId:org,programId,kind:program.kind,status:'active',revision:1,sourceReceiptId:id,issuedAtUtc:now,endedAtUtc:null,primaryStudy:false,scopes:program.scopes}});
  };
  if(q.op==='investigate'){
    if(!['preparing','failed'].includes(chain.phase))throw Error('invalid_phase');const investigation=content.disclosure.investigation.find(i=>i.id===q.resourceId);if(!investigation||refs.some(f=>f.id===investigation.id))throw Error('investigation_unavailable');
    const source=readSourceReceipt(pgxWorldId(),p.id,chain.sourceKey);if(source.status!=='valid'||p.loc!==source.value.locationId)throw Error('not_at_source');
    s.pgxContent={enabled:true,access};
    const before=staminaOf(p,now),result=performAction(s,{type:'search'});if(!result.ok||!s.acted||before-staminaOf(p,now)<6)throw Error('investigation_not_executed');
    const fact=extensionFact(p,org,'commission_completed',investigation.id,q.requestId,now,{programId:content.fortune.trialDefinitionId,outcome:'success'});
    const events=[...result.events,{t:'sys' as const,text:investigation.text,actor:p.id,loc:p.loc,audience:'self' as const,memo:true}];return commitExtensionReceipt(tx,p,org,action,now,emit(events),[fact]);
  }
  if(q.op==='visit'){
    const source=readSourceReceipt(pgxWorldId(),p.id,chain.sourceKey);if(source.status!=='valid'||p.loc!==source.value.locationId||!chain.preparedChoiceId||!content.fortune.preparations[0]!.requiredFactIds.every(id=>refs.some(ref=>ref.id===id)))throw Error('preparation_missing');
    grant(org+'_trial_visit');reveal(p,org);text='本人准备记录已核验，旧路的入口可以辨认了；沿已知路线前往山门，不在此处传送。';
  }else if(q.op==='result_visit'){
    if(chain.phase!=='passed'||!snapshot.trial||snapshot.trial.status!=='passed'||snapshot.trial.run.status!=='cleared'||!present(p,s.world,institution.roles.officer!,institution.departments.office!))throw Error('result_unproven');
    grant(org+'_result_visit');facts=[extensionFact(p,org,'commission_completed',org+'_trial_result',q.requestId,now,{programId:content.trial.id,outcome:'success'})];reveal(p,org,true);text='本人试炼回执已核验；沿山门内的原路到静舍，办理首次认可。';
  }else if(q.op==='followup'){
    const task=content.followups.find(task=>task.id===q.resourceId);if(!task||!meetsStageRequirement(p,task.minStage as never)||!resolvePgxAccess(access,org,'commission',task.id).allowed||!['recognized','completed'].includes(chain.phase))throw Error('followup_unavailable');
    const provider=task.action==='revisit'?institution.roles.librarian!:institution.roles.officer!;
    if(p.loc!==task.locationId||task.action==='revisit'&&!present(p,s.world,provider,task.locationId))throw Error('not_present');
    const counter=loadExtension<{day:number}>(pgxWorldId(),p.id,'hidden_daily',task.id);if(counter?.value.day===s.world.day)throw Error('daily_limit');
    if(staminaOf(p,now)<task.stamina)throw Error('insufficient_stamina');spendStamina(p,task.stamina,now);addItem(p,task.reward.itemKey,task.reward.n);entries=[contributionEntry(p,org,q.requestId,task.contribution,'grant')];
    facts=[extensionFact(p,org,'commission_completed',task.objectiveId,q.requestId,now,{programId:task.id,outcome:'success'})];saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'hidden_daily',id:task.id},counter?.revision??null,{day:s.world.day});text=task.text+'本次实际耗用与所得已登记。';
    if(meetsStageRequirement(p,{realm:'nascent',layer:1})){revealPlace(p,org+'_depth','quest');revealRoute(p,org+'_retreat','n','quest');revealRoute(p,org+'_depth','s','quest');}
  }else if(q.op==='study'){
    const study=content.advancedStudy;if(q.resourceId!==study.id||!meetsStageRequirement(p,study.minStage as never)||!['recognized','completed'].includes(chain.phase)||!refs.some(f=>f.id===content.fortune.revisitObjectiveId)||!resolvePgxAccess(access,org,'study',study.id).allowed||!present(p,s.world,institution.roles.librarian!,institution.departments.library!))throw Error('study_unavailable');
    const old=loadExtension(pgxWorldId(),p.id,'hidden_study',study.id);if(old)throw Error('already_studied');
    if(p.stones<study.stones||staminaOf(p,now)<study.stamina||study.items.some(i=>itemCount(p,i.itemKey)<i.n))throw Error('insufficient_resources');entries=[contributionEntry(p,org,q.requestId,study.contribution,'spend')];p.stones-=study.stones;spendStamina(p,study.stamina,now);for(const item of study.items)if(!removeItem(p,item.itemKey,item.n))throw Error('item_missing');addItem(p,study.itemKey,1);
    saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'hidden_study',id:study.id},null,{receiptId:id});facts=[extensionFact(p,org,'commission_completed',study.id,q.requestId,now,{programId:study.id,outcome:'success'})];text=study.itemKey+'已据本人实际研习记录交付；仍须持书在静处参悟。';
  }else if(q.op==='craft'){
    if(!['recognized','completed'].includes(chain.phase)||!content.craftIds.includes(q.resourceId))throw Error('craft_unavailable');
    const current:PgxInstitutionContext={worldId:pgxWorldId(),ownerId:p.id,nowUtc:now,worldDay:s.world.day,enabled:pgxFortuneEnabled(),stage:playerStage(p),locationId:p.loc,visited:Object.keys(p.visited),busy:false,stones:p.stones,stamina:staminaOf(p,now),items:Object.fromEntries(p.items.filter(i=>!i.quest).map(i=>[i.name,i.n])),formalSectId:null,originProvider:null,mentor:null,publicReferralAllowed:false,presentNpcIds:[...new Set(Object.values(institution.roles))].filter((npc):npc is string=>!!npc&&present(p,s.world,npc,p.loc)),access,identity:loadIdentity(pgxWorldId(),p.id,org)??null,account:loadAccount(pgxWorldId(),p.id,org)??null,storyRun:null,workflows:p.flags.pgxWorkflows,receiptId:id};
    const request:PgxIdentityRequest={version:1,kind:'identity',requestId:q.requestId,expectedRevision:q.expectedRevision,institutionId:org,operation:'craft_make',resourceId:q.resourceId,sourceReceiptId:null,choiceId:null};
    const plan=planSectCraft(current,{institution,rewardPolicyId:'pgx_balance_v1'},request,PGX_CRAFT_RECIPES);if(!plan.ok)throw Error(plan.code);return applyPgxPlan(tx,p,plan.plan,q.requestId,pgxRequestDigest(action),emit(plan.plan.text),now);
  }else if(q.op!=='visit')throw Error('invalid_operation');
  return commitExtensionReceipt(tx,p,org,action,now,emit(text),facts,{entries,grants});
}
export function hiddenServiceSections(p:Player,w:WorldState):PgxSectionView[]{
  if(!pgxFortuneEnabled()||!meetsStageRequirement(p,{realm:'golden',layer:1}))return [];const snap=fortuneSnapshot(p),access=pgxPermissionContext(p);if(!access)return [];const result:PgxSectionView[]=[];
  for(const content of HIDDEN_CONTENTS){const org=content.institution.id,chain=snap.chains.find(c=>c.chainId===content.fortune.chainId);if(!chain)continue;
    const refs=fortuneFacts(p,org),actions:PgxActionView[]=[],institution=resolveInstitution(access.registry,org)!;
    const add=(op:HiddenServiceRequest['op'],resourceId:string,label:string,cost:readonly string[]=[])=>actions.push({key:resourceId+'_'+op,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:{version:1,kind:'hidden_service',op,resourceId,institutionId:hiddenHandle(p,org),expectedRevision:loadIdentity(pgxWorldId(),p.id,org)?.revision??0}},confirmation:cost.length?'cost':'none',costLines:cost,consequenceLines:[]});
    if(['preparing','failed'].includes(chain.phase)){
      const source=readSourceReceipt(pgxWorldId(),p.id,chain.sourceKey);if(source.status==='valid'&&source.value.locationId===p.loc){for(const investigation of content.disclosure.investigation)if(!refs.some(f=>f.id===investigation.id))add('investigate',investigation.id,'现场查证：'+(investigation===content.disclosure.investigation[0]?'追索痕迹':'核对残物'),['按原细搜规则实际行动，消耗 6 精力与原行动时间。']);
        if(chain.preparedChoiceId&&meetsStageRequirement(p,{realm:'golden',layer:7})&&!resolvePgxAccess(access,org,'dungeon',content.trial.id).allowed)add('visit',content.trial.id,'辨认前往山门的旧路');}
    }
    if(chain.phase==='passed'&&p.loc===content.institution.departments.office&&!resolvePgxAccess(access,org,'enter',org+'_retreat').allowed)add('result_visit',content.trial.id,'核对试炼回执并前往静舍');
    if(['recognized','completed'].includes(chain.phase)){
      for(const task of content.followups)if(p.loc===task.locationId&&meetsStageRequirement(p,task.minStage as never)&&loadExtension<{day:number}>(pgxWorldId(),p.id,'hidden_daily',task.id)?.value.day!==w.day)add('followup',task.id,task.action==='revisit'?'办理本人回访':'查勘深处材料',['消耗 '+task.stamina+' 精力；本机构贡献 +'+task.contribution+'，'+task.reward.itemKey+' × '+task.reward.n+'，每世界日一次。']);
      const study=content.advancedStudy;if(p.loc===institution.departments.library&&meetsStageRequirement(p,study.minStage as never)&&!loadExtension(pgxWorldId(),p.id,'hidden_study',study.id))add('study',study.id,'领取进阶研习书册',[study.stones+' 下品灵石、'+study.contribution+' 本机构贡献、'+study.stamina+' 精力；'+study.items.map(i=>i.itemKey+' × '+i.n).join('、')]);
      for(const recipe of PGX_CRAFT_RECIPES.filter(r=>r.institutionId===org&&content.craftIds.includes(r.id)&&meetsStageRequirement(p,r.minStage))){const duty=resolveInstitutionDuty(access.registry,org,recipe.provider);if(duty&&p.loc===duty.locationId)add('craft',recipe.id,'委托制作'+recipe.output.itemKey,[recipe.cost.stones+' 下品灵石、'+recipe.cost.contribution+' 本机构贡献；'+recipe.cost.items.map(i=>i.itemKey+' × '+i.count).join('、')]);}
    }
    if(actions.length)result.push({key:org+'_services',kind:'fortune',title:'本人查证与往来',summary:'按已发生的本人机缘记录办理。',state:'in_progress',stateText:'可继续办理',detailLines:[],actions,clock:null,sourceReceiptId:chain.recognizedReceiptId});
  }return result;
}
