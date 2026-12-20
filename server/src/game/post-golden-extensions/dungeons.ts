const verifiedReadRuns=new WeakSet<object>();
﻿import {pgxBattleOptions} from './battle-view.ts';
import {commitWorldDungeonEvidence} from './world.ts';
import {randomInt} from 'node:crypto';
import type {Player,WorldState,Action,GameState,GameEvent} from '../../domain/types.ts';
import type {TransactionContext} from '../../db/driver.ts';
import {loadExtension,saveExtension} from '../../db/repositories/post-golden-extension-repo.ts';
import {PGX_DUNGEON_AUTHORS,buildPgxDungeon} from '../../domain/data/post-golden/dungeons.ts';
import {advancedRealmBattleContent,createAdvancedRealmRun,advanceAdvancedRealm,parseAdvancedRealmRun,type AdvancedRealmRun,type AdvancedEntrySeal,type AdvancedOperation} from '../../domain/secret-realm/advanced.ts';
import {playerUnit} from '../../domain/battle/attributes.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {staminaOf,spendStamina} from '../../domain/stamina.ts';
import {addItem,removeItem} from '../../domain/store.ts';
import {pgxWorldId,pgxReceiptId,pgxEnabled,pgxPackets,pgxContentPackets} from '../post-golden-runtime.ts';
import {contentFor} from '../../domain/post-golden-content.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {commitExtensionReceipt,extensionFact} from './common.ts';
import type {DungeonRequest} from '../../domain/post-golden-extension-action.ts';
import type {PgxActionView,PgxSectionView} from '../../shared/post-golden-view.ts';
import type {ExtensionTemplate} from '../../shared/post-golden-extension-view.ts';
interface RunRecord {run:AdvancedRealmRun;seal:AdvancedEntrySeal}
interface EntryHistory {day:number;count:number;cleared:boolean;lastRunId:string}
interface Active {runId:string;definitionId:string}
const authors=()=>contentFor(pgxPackets(),pgxContentPackets()).flatMap(p=>p.dungeonAuthors??[]);
function build(id:string,seed:number){
  const packet=contentFor(pgxPackets(),pgxContentPackets()).find(p=>p.dungeonAuthors?.some(d=>d.id===id));if(!packet)return;
  return buildPgxDungeon(id,seed,{authors:packet.dungeonAuthors!,profile:(enemy,source)=>packet.profiles.find(p=>p.templateId===enemy&&p.profileSource===source),drop:(enemy,source,roll)=>{
    const def=packet.enemies.find(e=>e.id===enemy);if(!def||!packet.profiles.some(p=>p.templateId===enemy&&p.profileSource===source))return;
    if(roll>=def.dropChance)return [];return def.materialIds.map(materialId=>{const item=packet.items.find(i=>i.id===materialId);if(!item)throw Error('missing_dungeon_material');return {materialId,itemKey:item.itemKey,n:def.dropQuantity};});
  }});
}
const load=<T>(p:Player,kind:string,id:string)=>loadExtension<T>(pgxWorldId(),p.id,kind,id);
export function activeDungeon(p:Player):Active|null{return load<Active|null>(p,'dungeon','active')?.value??null;}
function readRun(p:Player,id:string):RunRecord{
  const record=load<RunRecord>(p,'dungeon_run',id)?.value;if(!record)throw Error('run_missing');
  if(!verifiedReadRuns.has(record)){const parsed=parseAdvancedRealmRun(record.run,record.seal);if(!parsed.ok)throw Error('run_sealed');if(Object.isFrozen(record))verifiedReadRuns.add(record);}
  if(record.run.snapshot.worldId!==pgxWorldId()||record.run.snapshot.ownerId!==p.id||record.run.snapshot.id!==id)throw Error('run_scope');return record;
}
export function executeDungeon(tx:TransactionContext,s:GameState,q:DungeonRequest,action:Action,emit:(text:string|readonly GameEvent[])=>readonly number[]){
  const now=s.now??Date.now();
  const p=s.player,w=s.world,active=activeDungeon(p),historyDoc=load<EntryHistory>(p,'dungeon_history',q.definitionId),history=historyDoc?.value;
  let previousRun:AdvancedRealmRun|undefined;let result:ReturnType<typeof createAdvancedRealmRun>|ReturnType<typeof advanceAdvancedRealm>,seal:AdvancedEntrySeal;
  const access=pgxPermissionContext(p,now);if(!access)throw Error('pgx_unavailable');
  if(q.op==='enter'){
    if(active||p.hp<=1||p.flags.battle||p.flags.journey||p.flags.secretRealm?.run)throw Error('busy');
    if(q.expectedRevision!==(historyDoc?.revision??0))throw Error('stale');
    const content=build(q.definitionId,randomInt(0x100000000));if(!content||!pgxPackets().some(h=>h.institution.id===content.author.institutionId))throw Error('unavailable');
    const d=content.definition,grant=resolvePgxAccess(access,d.institutionId,'dungeon',d.id);if(!grant.allowed)throw Error(grant.code);
    const id=pgxReceiptId(p,q.requestId);
    result=createAdvancedRealmRun({snapshot:{worldId:pgxWorldId(),ownerId:p.id,entryReceiptId:id,id,seed:content.seed,entryAnchor:p.loc,day:w.day,grantId:grant.grantId,grantRevision:grant.grantRevision,definition:d,player:playerUnit(p,.5)},access,player:p,enabled:pgxEnabled(),busy:false,locationId:p.loc,runsToday:history?.day===w.day?history.count:0,alreadyCleared:history?.cleared??false,available:available(p,now)});
    if(!result.ok||!('seal'in result))throw Error(result.ok?'missing_seal':result.code);seal=result.seal;
    saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'dungeon_history',id:q.definitionId},historyDoc?.revision??null,{day:w.day,count:(history?.day===w.day?history.count:0)+1,cleared:history?.cleared??false,lastRunId:id});
  }else{
    if(!active||active.runId!==q.runId||active.definitionId!==q.definitionId)throw Error('run_scope');
    const stored=readRun(p,active.runId),run=stored.run;previousRun=run;seal=stored.seal;
    if(q.expectedRevision!==run.revision)throw Error('stale');
    if(q.op!=='leave'){
      const allowed=resolvePgxAccess(access,run.snapshot.definition.institutionId,'dungeon',run.snapshot.definition.id,{grantId:run.snapshot.grantId,grantRevision:run.snapshot.grantRevision});if(!allowed.allowed)throw Error(allowed.code);
    }
    const operation:AdvancedOperation=q.op==='leave'?{kind:'leave',revision:run.revision,reason:pgxEnabled()?'player':'feature_off'}:
      q.op==='use'?{kind:'use',revision:run.revision,itemKey:q.itemKey}:q.op==='step'?{kind:'step',revision:run.revision,nodeId:q.nodeId,...(q.choiceId?{choiceId:q.choiceId}:{})}:
      {kind:'battle',revision:run.revision,nodeId:q.nodeId,battleId:q.battleId,round:q.round,command:q.command};
    result=advanceAdvancedRealm({raw:run,seal,operation,enabled:pgxEnabled(),available:available(p,now)});if(!result.ok)throw Error(result.code);
  }
  const {run,delta}=result;
  p.stones-=delta.cost.stones;spendStamina(p,delta.cost.stamina,now);
  for(const item of delta.cost.items)if(!removeItem(p,item.itemKey,item.n))throw Error('item_missing');
  p.stones+=delta.reward.stones;for(const item of delta.reward.items)addItem(p,item.itemKey,item.n);
  p.hp=Math.max(1,Math.min(p.hpMax,run.player.hp));p.mp=Math.min(p.mpMax,run.player.mp);
  const runDoc=load<RunRecord>(p,'dungeon_run',run.snapshot.id),activeDoc=load<Active|null>(p,'dungeon','active');
  saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'dungeon_run',id:run.snapshot.id},runDoc?.revision??null,{run,seal});
  saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'dungeon',id:'active'},activeDoc?.revision??null,run.status==='active'?{runId:run.snapshot.id,definitionId:q.definitionId}:null);
  const facts=[];
  if(run.status==='cleared'){
    const h=load<EntryHistory>(p,'dungeon_history',q.definitionId)!;
    if(!h.value.cleared)facts.push(extensionFact(p,run.snapshot.definition.institutionId,'commission_completed',q.definitionId,q.requestId,now,{programId:q.definitionId,outcome:'success'}));
    saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'dungeon_history',id:q.definitionId},h.revision,{...h.value,cleared:true});
  }
  if(previousRun)commitWorldDungeonEvidence(tx,p,w,previousRun,run,now,emit);
  const title=authors().find(a=>a.id===q.definitionId)?.title??'试炼';
  const text=run.status==='cleared'?title+'已完成；实际所得与首次履历已登记。':run.status==='failed'?title+'本次未能完成，已得成果保留，可按入场次数重试。':run.status==='left'?title+'已结束本次实例，已得成果保留。':title+'：进度已保存。';
  return commitExtensionReceipt(tx,p,run.snapshot.definition.institutionId,action,now,emit(text),facts);
}
function available(p:Player,now:number){return {stones:p.stones,stamina:staminaOf(p,now),items:p.items.filter(i=>!i.quest&&i.n>0).map(i=>({itemKey:i.name,n:i.n}))};}
export function dungeonSections(p:Player,w:WorldState):PgxSectionView[]{
  const active=activeDungeon(p),access=pgxPermissionContext(p),sections:PgxSectionView[]=[];if(!access)return sections;
  if(active){
    const {run}=readRun(p,active.runId),d=run.snapshot.definition,node=d.nodes[run.at],content=build(d.id,run.snapshot.seed),text=content?.nodeText[node?.id??''];
    const actions:PgxActionView[]=[],base={version:1 as const,kind:'dungeon' as const,expectedRevision:run.revision,definitionId:d.id,runId:run.snapshot.id};
    const add=(label:string,body:ExtensionTemplate,confirmation:PgxActionView['confirmation']='none')=>actions.push({key:label,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:body},confirmation,costLines:confirmation==='cost'?['按入场时冻结规则支付本步实际消耗；继续节点消耗 2 精力。']:[],consequenceLines:confirmation==='leave'?['本次实例结束，已付入场消耗不退；已得成果保留。']:[]});
    if(pgxEnabled()){
      if(run.battle){for(const option of pgxBattleOptions(run.battle,advancedRealmBattleContent(d,node?.kind==='battle'?node.enemy:undefined))){add(option.command.t==='flee'?'撤离交战':option.label,{...base,op:'battle_cmd',nodeId:node!.id,battleId:run.battleId!,round:run.battle.round,command:option.command});const added=actions.at(-1)!;added.enabled=option.enabled;added.reason=option.reason;}
      }else if(node){
        if(node.kind==='choice')for(const choice of node.choices)add(text?.choices?.[choice.id]??choice.id,{...base,op:'step',nodeId:node.id,choiceId:choice.id},'cost');
        else add(node.kind==='battle'?'开始交战':'继续查验',{...base,op:'step',nodeId:node.id},'cost');
        for(const itemKey of Object.keys(d.consumables))if((run.player.items[itemKey]??0)>0)add('服用'+itemKey,{...base,op:'use',itemKey},'cost');
      }
    }
    if(!run.battle||!pgxEnabled())add('结束本次试炼',{...base,op:'leave'},'leave');
    sections.push({key:'dungeon_active',kind:'dungeon',title:content?.author.title??'试炼',summary:text?.title??'恢复原实例',state:'in_progress',stateText:run.battle?'交战中':'进行中',detailLines:[text?.text??'按原入场快照继续。',`气血 ${run.player.hp}/${run.player.hpMax}；法力 ${run.player.mp}/${run.player.mpMax}`,...(run.battle?[`${run.battle.enemy.name} 气血 ${run.battle.enemy.hp}/${run.battle.enemy.hpMax}；第 ${run.battle.round} 回合`]:[]),'已完成节点 '+run.receipts.length+' / '+d.nodes.length],actions,clock:null,sourceReceiptId:run.snapshot.entryReceiptId});return sections;
  }
  if(!pgxEnabled())return sections;
  for(const a of authors()){
    if(p.loc!==a.entryLoc)continue;const content=build(a.id,0)!;
    if(!meetsStageRequirement(p,content.definition.minStage)||!resolvePgxAccess(access,a.institutionId,'dungeon',a.id).allowed)continue;
    const h=load<EntryHistory>(p,'dungeon_history',a.id),used=h?.value.day===w.day?h.value.count:0,denied=used>=content.definition.dailyLimit||a.kind==='story'&&h?.value.cleared;
    sections.push({key:a.id,kind:'dungeon',title:a.title,summary:a.kind==='daily'?'常驻资源试炼':'查证旧事',state:denied?'paused':'ready',stateText:denied?'本次暂不能进入':'可入场',detailLines:[a.recovery,`今日已入场 ${used} / ${content.definition.dailyLimit}`],actions:[{key:a.id+'_enter',label:'进入'+a.title,enabled:!denied,reason:denied?'已达今日次数或剧情试炼已完成':null,bodyTemplate:{type:'pgx',pgx:{version:1,kind:'dungeon',op:'enter',expectedRevision:h?.revision??0,definitionId:a.id,runId:null}},confirmation:'cost',costLines:['入场：40 下品灵石、3 精力；每节点另耗 2 精力。'],consequenceLines:['失败不退入场消耗，已得成果保留；可主动退出。']}],clock:null,sourceReceiptId:null});
  }
  return sections;
}

