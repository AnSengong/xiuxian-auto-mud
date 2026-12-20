/** Actual source actions and the original fortune reducer/repository, inside Runtime's world transaction. */
import {pgxBattleOptions} from './battle-view.ts';
import type {Action,GameEvent,GameState,Player,WorldState} from '../../domain/types.ts';
import type {TransactionContext} from '../../db/driver.ts';
import {commitWorldObjectiveEvidence} from './world.ts';
import {advancedRealmBattleContent} from '../../domain/secret-realm/advanced.ts';
import {performAction} from '../../domain/actions.ts';
import {HIDDEN_CONTENTS,hiddenHostDefinitions} from './hidden-host.ts';
import {parseFortuneAction,planFortuneSource,planFortuneOperation,enterFortuneTrial,stepFortuneTrial,planFortuneRevisit,fortuneSourceKey,fortuneBusinessKey,fortuneId,type FortunePlan,type FortuneSource,type FortuneContext,type FortuneFactRef} from '../../domain/hidden-fortune.ts';
import type {FortuneRequest,FortuneAction} from '../../shared/post-golden-fortune-request.ts';
import {readFortuneSnapshot,readSourceReceipt,commitFortunePlan} from '../../db/repositories/hidden-fortune-repo.ts';
import {listStoryFacts,loadReceipt,pgxRequestDigest} from '../../db/repositories/sect-affiliation-repo.ts';
import {savePlayer} from '../../db/repositories/player-repo.ts';
import {pgxWorldId,pgxReceiptId,pgxEnabled,pgxFortuneEnabled,pgxPackets,pgxContentPackets,pgxSurveyOf} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {contentFor,PGX_CONTENT_PACKETS} from '../../domain/post-golden-content.ts';
import {PGX_BOOKS} from '../../domain/data/post-golden/gear.ts';
import {playerStage} from '../../domain/cultivation/player-stage.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {playerUnit} from '../../domain/battle/attributes.ts';
import {worldSeedOf} from '../../domain/store.ts';
import {staminaOf} from '../../domain/stamina.ts';
import {hiddenAsleep} from '../../domain/npc-schedule.ts';
import type {PgxReceipt} from '../../domain/sect-affiliation.ts';
import type {PgxSectionView,PgxActionView} from '../../shared/post-golden-view.ts';
import type {FortuneActionTemplate} from '../../shared/post-golden-extension-view.ts';
export function fortuneSnapshot(p:Player,now=Date.now()){return readFortuneSnapshot(pgxWorldId(),p.id,now);}
export function fortuneBusy(p:Player){const snap=fortuneSnapshot(p);return snap.trial?.status==='active';}
export function fortuneFacts(p:Player,org:string):FortuneFactRef[]{const result:FortuneFactRef[]=[];let cursor:string|null=null;do{const page=listStoryFacts(pgxWorldId(),p.id,org,cursor);for(const f of page.items){const r=loadReceipt(pgxWorldId(),p.id,f.sourceReceiptId);if(r?.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id))result.push({id:f.subjectId,worldId:f.worldId,ownerId:f.ownerId,sourceReceiptId:f.sourceReceiptId});}cursor=page.nextCursor;}while(cursor);return result;}
export function fortuneAvailable(p:Player,now:number){return {stones:p.stones,stamina:staminaOf(p,now),items:p.items.filter(i=>!i.quest&&i.n>0).map(i=>({itemKey:i.name,n:i.n}))};}
function itemNames(p:Player){return Object.fromEntries([...PGX_BOOKS.map(b=>[b.id,b.itemKey]),...p.items.map(i=>[i.name,i.name]),['疗伤丹','聚气散'].map(x=>[x,x])]);}
function commit(tx:TransactionContext,s:GameState,action:Action,plan:FortunePlan,ids:readonly number[]){
  const p=s.player,id=pgxReceiptId(p,plan.requestId),digest=pgxRequestDigest(action),effectRefs:PgxReceipt['effectRefs']=plan.effects.flatMap<PgxReceipt['effectRefs'][number]>(effect=>effect.kind==='fact'?[{kind:'story_fact' as const,id:effect.id}]:effect.kind==='recognition'?[{kind:'grant' as const,id:fortuneId('pgxfg',pgxWorldId(),p.id,effect.chainId,'recognition-v1')},{kind:'item' as const,id:effect.bookItemKey}]:[]);
  const receipt:PgxReceipt={version:1,id,worldId:pgxWorldId(),ownerId:p.id,kind:'fortune',targetId:plan.chain?.chainId??'pgx_fortune',requestId:plan.requestId,requestDigest:digest,revisionBefore:plan.expectedRevision,revisionAfter:plan.owner.revision,businessKey:fortuneBusinessKey(plan),committedAtUtc:s.now!,worldEventIds:ids,effectRefs};
  // The source action's ordinary effects must be visible to the repository in this same transaction.
  savePlayer(p);const result=commitFortunePlan(tx,{requestDigest:digest,receipt,plan,itemNames:itemNames(p)});if(result.player)Object.assign(p,result.player);return result.receipt;
}
export function executeFortune(tx:TransactionContext,s:GameState,q:FortuneRequest,raw:Action,emit:(events:string|readonly GameEvent[])=>readonly number[]):PgxReceipt{
  const parsed=parseFortuneAction(raw);if(!parsed.ok)throw Error(parsed.reason);const action=parsed.value,p=s.player,now=s.now??Date.now();s.now=now;
  const snapshot=fortuneSnapshot(p,now);if(snapshot.owner.revision!==q.expectedRevision)throw Error('stale');
  const content=HIDDEN_CONTENTS.find(c=>c.fortune.chainId===q.chainId),id=pgxReceiptId(p,q.requestId),events:GameEvent[]=[];
  const context:FortuneContext={worldId:pgxWorldId(),ownerId:p.id,nowUtc:now,stage:playerStage(p),flags:{pgxEnabled:pgxEnabled(),fortuneEnabled:pgxFortuneEnabled()},locationId:p.loc,busy:!!p.flags.battle||!!p.flags.journey||!!p.flags.secretRealm?.run,ordinaryEncounterPending:!!p.flags.encounter,ordinaryEncounterTriggered:false};
  let planned;
  if(q.operation==='source'){
    if(action.type!=='explore'&&action.type!=='search')throw Error('invalid_action');
    if(!Number.isSafeInteger(s.world.seed)||s.world.seed!<0||s.world.seed!>0xffffffff)throw Error('world_seed_invalid');
    const beforePlayer=structuredClone(p);const before={loc:p.loc,stamina:staminaOf(p,now),encounter:!!p.flags.encounter};
    s.pgxSurvey=action.type==='search'?pgxSurveyOf(p,s.world,now):undefined;
    s.pgxContent={enabled:pgxEnabled(),access:pgxPermissionContext(p,now)};
    const result=performAction(s,{type:action.type});if(!result.ok||!s.acted)throw Error(result.error??'source_not_executed');events.push(...result.events);
    const authoritative=events.filter(e=>!e.presentation),sourceEvents=emit(events),validEvents=sourceEvents.filter((_,i)=>authoritative[i]?.actor===p.id&&authoritative[i]?.loc===before.loc&&authoritative[i]?.audience==='self'&&['explore','sys','good'].includes(authoritative[i]!.t));
    if(!validEvents.length)throw Error('source_event_missing');commitWorldObjectiveEvidence(tx,beforePlayer,p,s.world,{type:action.type},authoritative,sourceEvents,now);
    const source:FortuneSource={version:1,kind:'exploration',worldId:pgxWorldId(),ownerId:p.id,sourceKey:'pending',sourceReceiptId:id,locationId:before.loc,occurredAtUtc:now,worldEventIds:validEvents,action:action.type,actionId:id,branch:s.pgxExploration?'ordinary':'chapter',tableSize:s.pgxExploration?.tableSize??0,spentTime:s.pgxExploration?.spentTime??0,spentStamina:Math.max(0,before.stamina-staminaOf(p,now)),allowed:!!s.pgxExploration};source.sourceKey=fortuneSourceKey(source);
    context.ordinaryEncounterTriggered=!before.encounter&&!!p.flags.encounter;context.locationId=before.loc;
    planned=planFortuneSource({snapshot,context,request:q,source,catalog:{locations:contentFor(pgxPackets(),pgxContentPackets()).flatMap(p=>(p.exploration??[]).filter(e=>e.fortuneSource).map(e=>({locationId:e.locationId,actions:['explore','search'] as const}))),objectives:[]},definitions:HIDDEN_CONTENTS.map(c=>c.fortune),worldSeed:worldSeedOf(s.world),receiptId:id});
    if(!planned.ok)throw Error(planned.code);return commit(tx,s,raw,planned.plan,sourceEvents);
  }
  if(!content)throw Error('unknown_chain');const facts=fortuneFacts(p,content.institution.id),access=pgxPermissionContext(p,now);if(!access)throw Error('unavailable');
  if(q.operation==='enter'){
    if(p.loc!==content.trial.entryLoc)throw Error('not_present');
    const anchor=hiddenHostDefinitions().anchors[HIDDEN_CONTENTS.indexOf(content)]!.locationId;
    planned=enterFortuneTrial({snapshot,context,request:q,receiptId:id,definition:content.trial,access,unit:playerUnit(p,.5),available:fortuneAvailable(p,now),facts,returnAnchor:anchor,legalReturnAnchors:Object.keys(p.visited).filter(id=>p.visited[id]!>0)});
  }else if(q.operation==='step'){
    const trial=snapshot.trial;
    if(action.type!=='battle_cmd'&&(!trial||!meetsStageRequirement(p,{realm:'golden',layer:7})))throw Error('stage_denied');
    planned=stepFortuneTrial({snapshot,context,action:action as FortuneAction,receiptId:id,available:fortuneAvailable(p,now)});
  }
  else if(q.operation==='revisit')planned=planFortuneRevisit({snapshot,context,request:q,receiptId:id,facts,locationId:content.followups[0]!.locationId});
  else{
    if(q.operation==='claim'){
      const provider=content.institution.roles.librarian!,loc=content.institution.departments.library!;if(p.loc!==loc||s.world.npc[provider]?.loc!==loc||s.world.npc[provider]?.departed||hiddenAsleep(s.world,p,provider))throw Error('not_present');
    }
    planned=planFortuneOperation({snapshot,context,request:q,receiptId:id,facts,available:fortuneAvailable(p,now),access});
  }
  if(!planned.ok)throw Error(planned.code);
  const text=q.operation==='claim'?content.disclosure.recognized.text:q.operation==='enter'?content.disclosure.trial.intro:planned.plan.outcome==='failed'?content.disclosure.recovery.defeated:'本人机缘行历已按实际进度保存。';
  return commit(tx,s,raw,planned.plan,emit(text));
}
export function fortuneSections(p:Player,w:WorldState):PgxSectionView[]{
  if(!meetsStageRequirement(p,{realm:'golden',layer:1}))return [];const snap=fortuneSnapshot(p),now=Date.now(),sections:PgxSectionView[]=[];
  const qbase={version:1 as const,kind:'fortune' as const,expectedRevision:snap.owner.revision,chainId:null,trialId:null,nodeId:null,choiceId:null};
  const make=(key:string,label:string,bodyTemplate:FortuneActionTemplate,cost:readonly string[]=[]):PgxActionView=>({key,label,enabled:true,reason:null,bodyTemplate,confirmation:cost.length?'cost':'none',costLines:cost,consequenceLines:[]});
  if(pgxFortuneEnabled()&&contentFor(pgxPackets(),pgxContentPackets()).some(packet=>packet.exploration?.some(e=>e.locationId===p.loc&&e.fortuneSource)))sections.push({key:'fortune_source',kind:'fortune',title:'沿途查访',summary:'按原探索规则搜寻；合格亲历才参与机缘判定。',state:'ready',stateText:'可探索',detailLines:['机缘只记本人已提交的实际行为，每个现实日共用机会次数。'],actions:[make('fortune_explore','四下探索',{type:'explore',pgx:{...qbase,operation:'source'}}),make('fortune_search','仔细搜寻',{type:'search',pgx:{...qbase,operation:'source'}},['按原细搜规则消耗精力与时间。'])],clock:null,sourceReceiptId:null});
  for(const chain of snap.chains){
    const content=HIDDEN_CONTENTS.find(c=>c.fortune.chainId===chain.chainId);if(!content)continue;const actions:PgxActionView[]=[],q={...qbase,chainId:chain.chainId},trial=snap.trial?.chainId===chain.chainId?snap.trial:null;
    const add=(operation:FortuneRequest['operation'],label:string,extra:Partial<FortuneRequest>={},cost:readonly string[]=[])=>actions.push(make(operation,label,{type:'pgx',pgx:{...q,operation,...extra}},cost));
    if(chain.phase==='clue'&&pgxFortuneEnabled())add('accept','追查这条线索');
    if(['preparing','failed'].includes(chain.phase)&&pgxFortuneEnabled()){
      if(!chain.preparedChoiceId)add('prepare','核对准备方案',{choiceId:content.fortune.preparations[0]!.id},['先完成两项本人现场查证，并备齐方案所需药品；此步不预扣试炼入场费用。']);
      if(chain.preparedChoiceId&&p.loc===content.trial.entryLoc&&now>=chain.retryAfterUtc)add('enter','进入真实试炼',{},[content.disclosure.trial.costs]);
      add('pause','暂存线索');
    }
    if(chain.phase==='paused'&&pgxFortuneEnabled())add('resume','继续查证');
    if(trial?.status==='suspended'&&pgxFortuneEnabled()&&p.loc===content.trial.entryLoc)add('resume','恢复原试炼',{trialId:trial.trialId});
    if(trial?.status==='active'&&chain.phase==='trial'){
      const run=trial.run,node=run.snapshot.definition.nodes[run.at]!,step={...q,operation:'step' as const,trialId:trial.trialId,nodeId:node.id};
      if(run.battle){for(const option of pgxBattleOptions(run.battle,advancedRealmBattleContent(run.snapshot.definition,node.kind==='battle'?node.enemy:undefined))){const body:FortuneActionTemplate={type:'battle_cmd',battleId:run.battleId!,turn:run.battle.round,name:option.command.t==='ability'?'ability':option.command.t,...(option.command.t==='ability'?{id:option.command.id}:{}),pgx:step};const added=make(option.key,option.command.t==='flee'?'撤出交战':option.label,body);added.enabled=option.enabled;added.reason=option.reason;actions.push(added);}
      }else if(pgxFortuneEnabled()){
        if(node.kind==='choice')for(const choice of node.choices){const authored=content.disclosure.trial.nodes.find(n=>n.nodeId===node.id);const choices=authored&&'choices'in authored?authored.choices??[]:[];actions.push(make(choice.id,choices.find(c=>c.id===choice.id)?.label??'选择此条路线',{type:'secret_step',id:trial.trialId,name:String(run.at),text:choice.id,pgx:{...step,choiceId:choice.id}},['按已查明的证据选择路线，错误方案会结束本次试炼。']));}
        else actions.push(make('step','继续试炼',{type:'secret_step',id:trial.trialId,name:String(run.at),pgx:step},['每个新节点消耗 2 精力。']));
        for(const item of Object.keys(run.snapshot.definition.consumables))if((run.player.items[item]??0)>0)actions.push(make('use_'+item,'服用'+item,{type:'use',name:item,pgx:step},['消耗自备药品 1 份。']));
      }
      add('leave',pgxFortuneEnabled()?'结束本次尝试':'安全返回',{trialId:trial.trialId},[pgxFortuneEnabled()?'本次入场消耗不退；24 真实小时后可沿原线索重试。':'保留原试炼与已付费用，恢复开放后可继续。']);
    }
    if(chain.phase==='passed'&&p.loc===content.institution.departments.library)add('claim','核验首次认可',{trialId:chain.activeTrialId});
    if(chain.phase==='recognized'&&p.loc===content.followups[0]!.locationId)add('revisit','核对本人回访记录');
    sections.push({key:chain.chainId,kind:'fortune',title:content.disclosure.clue.title,summary:content.disclosure.clue.text,state:chain.phase==='completed'?'completed':chain.phase==='failed'?'failed':chain.phase==='paused'?'paused':'in_progress',stateText:({clue:'线索待追查',preparing:'准备中',trial:'试炼中',failed:'本次未通过',passed:'待核验',recognized:'已获认可',completed:'回访已完成',paused:'已暂存'})[chain.phase],detailLines:[...(trial?[`气血 ${trial.run.player.hp}/${trial.run.player.hpMax}；法力 ${trial.run.player.mp}/${trial.run.player.mpMax}`,...(trial.run.battle?[`对手气血 ${trial.run.battle.enemy.hp}/${trial.run.battle.enemy.hpMax}`]:[])]:[]),...(chain.phase==='failed'?[content.disclosure.recovery.defeated]:[]),...(['recognized','completed'].includes(chain.phase)?['书册须在已知静处参悟，可前往悦来酒肆客舍；获得认可不会自动习得功法。']:[])],actions,clock:chain.retryAfterUtc>now?{basis:'utc',label:'可重试时间',remainingText:new Date(chain.retryAfterUtc).toISOString(),frozen:false}:null,sourceReceiptId:chain.recognizedReceiptId});
  }return sections;
}

export function commitIncidentFortune(tx:TransactionContext,s:GameState,input:{requestId:string;incidentId:string;objectiveId:string;objectiveKind:'investigate'|'treat'|'revisit';participationReceiptId:string;eventIds:readonly number[]}){
  if(!pgxFortuneEnabled())return;
  if(!Number.isSafeInteger(s.world.seed)||s.world.seed!<0||s.world.seed!>0xffffffff)throw Error('world_seed_invalid');
  const p=s.player,now=s.now!,snapshot=fortuneSnapshot(p,now),requestId=fortuneId('pgxfsreq',input.requestId,'aftermath'),id=pgxReceiptId(p,requestId);
  const q:FortuneRequest={version:1,kind:'fortune',operation:'source',requestId,expectedRevision:snapshot.owner.revision,chainId:null,trialId:null,nodeId:null,choiceId:null};
  const source:FortuneSource={version:1,kind:'incident',worldId:pgxWorldId(),ownerId:p.id,sourceKey:'pending',sourceReceiptId:id,locationId:p.loc,occurredAtUtc:now,worldEventIds:input.eventIds,incidentId:input.incidentId,objectiveId:input.objectiveId,objectiveKind:input.objectiveKind,completionRevision:1,participationReceiptId:input.participationReceiptId,completedOnSite:true,eventEnabled:true};source.sourceKey=fortuneSourceKey(source);
  const context:FortuneContext={worldId:pgxWorldId(),ownerId:p.id,nowUtc:now,stage:playerStage(p),flags:{pgxEnabled:pgxEnabled(),fortuneEnabled:pgxFortuneEnabled()},locationId:p.loc,busy:false,ordinaryEncounterPending:!!p.flags.encounter,ordinaryEncounterTriggered:false};
  const planned=planFortuneSource({snapshot,context,request:q,source,catalog:{locations:[],objectives:[{objectiveId:input.objectiveId,kind:input.objectiveKind,locationId:p.loc}]},definitions:HIDDEN_CONTENTS.map(c=>c.fortune),worldSeed:worldSeedOf(s.world),receiptId:id});if(!planned.ok)throw Error(planned.code);return commit(tx,s,{type:'pgx',pgx:q},planned.plan,input.eventIds);
}
