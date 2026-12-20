import {memoInReadOnlyProjection} from '../domain/projection-scope.ts';
const knownStepsViewMemo=Symbol('pgx-known-steps-read-only');
﻿import {configurePgxExploration} from '../domain/post-golden-exploration.ts';
import {hiddenHostDefinitions,HIDDEN_CONTENTS} from './post-golden-extensions/hidden-host.ts';
import {PGX_CONTENT_PACKETS} from '../domain/post-golden-content.ts';
import {commitWorldObjectiveEvidence,commitPgxOrdinaryRecovery} from './post-golden-extensions/world.ts';
/** PGX ID-WIRE: authenticated reads and plans; the caller owns the original world transaction. */
import {withCompetitionContent} from '../domain/data/competitions/roster.ts';
import type {Player,WorldState,GameEvent,Action,LocationDef,NpcDef,ItemDef,ExitDir} from '../domain/types.ts';
import {LOCATIONS,NPCS,ITEMS} from '../domain/world-data.ts';
import {BASE_MAP_PLACEMENTS,type MapPlacement} from '../domain/data/map-groups.ts';
import {SECTS,sectAtLocation} from '../domain/data/sects.ts';
import {PGX_ENABLED,PGX_COMPETITIONS,PGX_COMPETITION_CRAFT,PGX_COMPETITION_TEAM,PGX_FORTUNE} from '../shared/config.ts';
import {PGX_HEAD_PACKETS} from '../domain/data/post-golden/index.ts';
import {PGX_PUBLIC_REFERRER} from '../domain/data/post-golden/referral.ts';
import {PGX_MATERIALS,PGX_BOOKS} from '../domain/data/post-golden/gear.ts';
import {authoredNpcDef,registerAuthoredNpc,unregisterAuthoredNpc} from '../domain/npc-registry.ts';
import {createPgxVisibilityCatalog} from '../domain/content-visibility.ts';
import {hasPgxRecoveryPlayers} from '../db/repositories/player-repo.ts';
import {createPgxRegistry,adaptFormalSect,parsePgxSourceReceiptRef,type PgxSourceReceiptRef,type PgxReceipt,type PgxIdentityRequest,type PgxInstitutionRegistry} from '../domain/sect-affiliation.ts';
import {planSectReferral,observePgxWorkflows,pgxStableId,parsePgxWorkflows,pgxStageMeets,pgxProviderPresent,pgxPaidWorkflow,type PgxHeadPacket,type PgxInstitutionContext,type PgxInstitutionPlan,type PgxObjectiveSignal,type PgxCost} from '../domain/sect-referral.ts';
import {resolvePgxAccess} from '../domain/sect-permissions.ts';
import {registerPgxContent,validatePgxContent,contentFor,pgxRegisteredProfile,pgxRegisteredArt,pgxRegisteredEnemy,pgxOutdoorEnabled,pgxInstitutionContentEnabled,type PgxContentPacket} from '../domain/post-golden-content.ts';
import {planSectCraft} from '../domain/sect-crafting.ts';
import {advancedArtAccess} from '../domain/arts.ts';
import {battleContent} from '../domain/battle/content.ts';
import {pendingArts} from '../domain/data/gongfa.ts';
import {itemCount} from '../domain/store.ts';
import {trainingRefusal,trainingPlacesFor} from '../domain/training-place.ts';
import {planSectTraining,PGX_MANUAL_REISSUE_COST,type PgxManualReissueEvidence} from '../domain/sect-training.ts';
import {planSectCooperation} from '../domain/sect-cooperation.ts';
import {planSectHomecoming,viewSectHomecoming,type PgxHomecomingEvidence} from '../domain/sect-homecoming.ts';
import {loadIdentity,loadAccount,loadStoryRun,loadReceipt,findRequest,findReceiptByBusinessKey,listStoryFacts,commitPgxPlan,pgxRequestDigest} from '../db/repositories/sect-affiliation-repo.ts';
import {advancedDisclosureAllowed,advancedLocationStage,pgxEntryRefusal} from '../domain/post-golden-disclosure.ts';
import {isRouteKnown,placeVisibleTo} from '../domain/map-cognition.ts';
import {type TransactionContext} from '../db/driver.ts';
import {SchoolDraftRepository} from '../db/repositories/ch3-school-draft-repo.ts';
import {isSectMember} from '../domain/sect-membership.ts';
import {selectedSectId} from '../domain/sect-account.ts';
import {playerStage} from '../domain/cultivation/player-stage.ts';
import {meetsStageRequirement} from '../domain/cultivation/stage-access.ts';
import {staminaOf,spendStamina,STAMINA_COST} from '../domain/stamina.ts';
import {addItem,removeItem,syncMissingStaticNpcs} from '../domain/store.ts';
import {hiddenAsleep} from '../domain/npc-schedule.ts';
import {configurePgxVisibility,resetPgxVisibility,pgxPermissionContext,withPgxVisibility,pgxContentVisibility} from './post-golden-visibility.ts';
import type {PgxView,PgxActionView,PgxSectionView} from '../shared/post-golden-view.ts';

let enabled=PGX_ENABLED,worldId='public',packets:readonly PgxHeadPacket[]=PGX_HEAD_PACKETS,hostReady=false,hostSignature:string|null=null;
let extraContent:readonly PgxContentPacket[]=[];
const addedLocations=new Map<string,LocationDef>(),addedNpcs=new Map<string,NpcDef>(),addedItems=new Map<string,ItemDef>();
const addedLinks:{from:string;direction:ExitDir;to:string}[]=[],addedPlacements:MapPlacement[]=[];
let fortuneEnabled=PGX_FORTUNE,competitionsEnabled=PGX_COMPETITIONS,craftEnabled=PGX_COMPETITION_CRAFT,teamEnabled=PGX_COMPETITION_TEAM;
export const pgxCompetitionFlags=()=>({fortuneEnabled,competitionsEnabled,craftEnabled,teamEnabled});
export const pgxCompetitionsEnabled=()=>enabled&&competitionsEnabled;
export const pgxCraftEnabled=()=>pgxCompetitionsEnabled()&&craftEnabled;
export const pgxTeamEnabled=()=>pgxCompetitionsEnabled()&&teamEnabled;
export const pgxFortuneEnabled=()=>enabled&&fortuneEnabled;
export const pgxEnabled=()=>enabled;
export const pgxWorldId=()=>worldId;
export const pgxPackets=()=>packets;
export const pgxContentPackets=()=>extraContent;
export const pgxEntryHandle=(player:Player,institutionId:string)=>pgxStableId('pgx_entry_',[worldId,player.id,institutionId]);
function assertOwnedDefinitions():void {
  for(const [id,def]of addedLocations)if(LOCATIONS[id]!==def)throw Error('pgx_location_collision');
  for(const [id,def]of addedNpcs)if(authoredNpcDef(id)!==def)throw Error('pgx_npc_collision');
  for(const [key,def]of addedItems)if(ITEMS[key]!==def)throw Error('pgx_item_collision');
}
/** Keep only definitions needed to read already-earned materials/manuals; gear belongs to CONTENT-WIRE. */
function prepareMinimalItems():void {
  for(const entry of [...PGX_MATERIALS,...PGX_BOOKS])if(ITEMS[entry.itemKey]&&!addedItems.has(entry.itemKey))throw Error('pgx_item_collision');
  for(const entry of [...PGX_MATERIALS,...PGX_BOOKS])if(!addedItems.has(entry.itemKey)){
    const def=structuredClone(entry.item);ITEMS[entry.itemKey]=def;addedItems.set(entry.itemKey,def);
  }
}
function removeHostDefinitions():void {
  // Remove only our current installation. Durable world NPCs, events and player records are untouched.
  for(const link of addedLinks)if(LOCATIONS[link.from]?.exits[link.direction]===link.to)delete LOCATIONS[link.from]!.exits[link.direction];
  addedLinks.length=0;
  const placements=BASE_MAP_PLACEMENTS as unknown as MapPlacement[];
  for(const row of addedPlacements){const at=placements.indexOf(row);if(at>=0)placements.splice(at,1);}addedPlacements.length=0;
  for(const def of addedNpcs.values())unregisterAuthoredNpc(def);addedNpcs.clear();
  for(const [id,def]of addedLocations)if(LOCATIONS[id]===def)delete LOCATIONS[id];addedLocations.clear();
  hostSignature=null;resetPgxVisibility();
}
function hostContents(heads:readonly PgxHeadPacket[],extra:readonly PgxContentPacket[]){return [...contentFor(heads,extra),...PGX_CONTENT_PACKETS.filter(p=>HIDDEN_CONTENTS.some(h=>h.institution.id===p.institutionId))];}
function validateHost(raw:readonly PgxHeadPacket[],content=extraContent):PgxInstitutionRegistry {
  const next=raw.map(withCompetitionContent),hidden=hiddenHostDefinitions();
  const locations:Record<string,LocationDef>={};
  for(const [id,def]of Object.entries(LOCATIONS))if(!addedLocations.has(id))locations[id]={...def,exits:{...def.exits}};
  for(const link of addedLinks)if(locations[link.from]?.exits[link.direction]===link.to)delete locations[link.from]!.exits[link.direction];
  const npcs=new Set(Object.keys(NPCS).filter(id=>!addedNpcs.has(id))),newNpcs=new Set<string>();
  for(const packet of next){
    for(const [id,def]of Object.entries(packet.locations)){if(id!==def.key||locations[id])throw Error('pgx_location_collision');locations[id]=structuredClone(def);}
    for(const [id,def]of Object.entries(packet.npcs)){if(id!==def.key||npcs.has(id)||newNpcs.has(id))throw Error('pgx_npc_collision');newNpcs.add(id);}
  }
  for(const [id,def]of Object.entries(hidden.locations)){if(locations[id])throw Error('pgx_location_collision');locations[id]=structuredClone(def);}
  for(const id of Object.keys(hidden.npcs)){if(npcs.has(id)||newNpcs.has(id))throw Error('pgx_npc_collision');newNpcs.add(id);}
  if(npcs.has(PGX_PUBLIC_REFERRER.key)||newNpcs.has(PGX_PUBLIC_REFERRER.key))throw Error('pgx_npc_collision');
  newNpcs.add(PGX_PUBLIC_REFERRER.key);for(const id of newNpcs)npcs.add(id);
  for(const packet of next)for(const link of packet.links){const from=locations[link.from];if(!from||!locations[link.to])throw Error('pgx_link_missing');
    if(from.exits[link.direction]&&from.exits[link.direction]!==link.to)throw Error('pgx_link_collision');from.exits[link.direction]=link.to;}
  for(const link of hidden.links){const from=locations[link.from];if(!from||!locations[link.to]||from.exits[link.direction]&&from.exits[link.direction]!==link.to)throw Error('pgx_hidden_link_collision');from.exits[link.direction]=link.to;}
  const branches=next.map(p=>{const old=SECTS[p.originSectId];if(!old)throw Error('pgx_origin_missing');const r=adaptFormalSect(old,p.institution.id,p.institution.lineageId);if(!r.ok)throw Error(r.reason);return r.value;});
  const result=createPgxRegistry([...branches,...next.map(p=>p.institution),...hidden.institutions],{locationIds:Object.keys(locations),npcIds:[...npcs],formalSectIds:Object.keys(SECTS),
    rewardPolicyIds:[...new Set([...next.map(p=>p.rewardPolicyId),'pgx_balance_v1'])],resources:[...next.flatMap(p=>p.resources),...hidden.resources]});
  if(!result.ok)throw Error('pgx_registry_'+result.reason);
  const catalog=createPgxVisibilityCatalog([...next.flatMap(p=>p.visibility),...hidden.visibility,...pgxContentVisibility(next,hostContents(next,content))],Object.fromEntries(Object.entries(locations).map(([id,l])=>[id,l.exits])),[...new Set([...next.map(p=>p.recoveryAnchorId),...hidden.anchors.map(a=>a.locationId)])]);
  if(!catalog.ok)throw Error('pgx_visibility_'+catalog.reason);return result.value;
}
function reconcileHost(nextEnabled:boolean,raw:readonly PgxHeadPacket[],content=extraContent):void {
  const next=raw.map(withCompetitionContent),hidden=hiddenHostDefinitions();
  assertOwnedDefinitions();
  const required=nextEnabled||hasPgxRecoveryPlayers(),signature=JSON.stringify(next);
  const registry=required?validateHost(raw,content):undefined;
  validatePgxContent(hostContents(next,content));
  prepareMinimalItems();
  if(!required){removeHostDefinitions();registerPgxContent(hostContents(next,content),false);configurePgxExploration(hostContents(next,content),false);return;}
  if(hostSignature!==signature){
    removeHostDefinitions();
    for(const packet of next){
      for(const [id,original]of Object.entries(packet.locations)){
        const def=structuredClone(original);LOCATIONS[id]=def;addedLocations.set(id,def);
        if(!BASE_MAP_PLACEMENTS.some(p=>p.locationId===id)){const row:MapPlacement={locationId:id,zone:'golden'};(BASE_MAP_PLACEMENTS as unknown as MapPlacement[]).push(row);addedPlacements.push(row);}
      }
      for(const def of Object.values(packet.npcs)){registerAuthoredNpc(structuredClone(def));addedNpcs.set(def.key,authoredNpcDef(def.key)!);}
    }
    for(const [id,original]of Object.entries(hidden.locations)){const def=structuredClone(original);LOCATIONS[id]=def;addedLocations.set(id,def);if(!BASE_MAP_PLACEMENTS.some(p=>p.locationId===id)){const row:MapPlacement={locationId:id,zone:'golden'};(BASE_MAP_PLACEMENTS as unknown as MapPlacement[]).push(row);addedPlacements.push(row);}}
    for(const def of Object.values(hidden.npcs)){registerAuthoredNpc(structuredClone(def));addedNpcs.set(def.key,authoredNpcDef(def.key)!);}
    for(const link of hidden.links){LOCATIONS[link.from]!.exits[link.direction]=link.to;addedLinks.push({...link});}
    registerAuthoredNpc(structuredClone(PGX_PUBLIC_REFERRER));addedNpcs.set(PGX_PUBLIC_REFERRER.key,authoredNpcDef(PGX_PUBLIC_REFERRER.key)!);
    for(const packet of next)for(const link of packet.links)if(LOCATIONS[link.from]!.exits[link.direction]!==link.to){LOCATIONS[link.from]!.exits[link.direction]=link.to;addedLinks.push({...link});}
    hostSignature=signature;
  }
  configurePgxVisibility({enabled:()=>enabled,competitionsEnabled:()=>enabled&&competitionsEnabled,worldId:()=>worldId,registry:registry!,packets:next,extraDefinitions:hidden.visibility,contentPackets:hostContents(next,content)});
  registerPgxContent(hostContents(next,content),nextEnabled);
  configurePgxExploration(hostContents(next,content),nextEnabled);
}
/** Called only after migrate(), before loading players/world. Module import itself performs no IO or registration. */
export function preparePgxHost():void {reconcileHost(enabled,packets);hostReady=true;}
/** Only configuration calls this. Client requests cannot change a host, target or institution registry. */
export function configurePostGolden(input:{enabled:boolean;fortuneEnabled?:boolean;competitionsEnabled?:boolean;craftEnabled?:boolean;teamEnabled?:boolean;worldId?:string;packets?:readonly PgxHeadPacket[];contentPackets?:readonly PgxContentPacket[]}):void{
  const nextWorld=input.worldId??worldId,nextPackets=input.packets??packets,nextEnabled=input.enabled===true;
  const nextContent=input.contentPackets??(input.packets?[]:extraContent);
  if(!/^[A-Za-z0-9_.:-]{1,100}$/.test(nextWorld))throw Error('invalid_world');
  if(hostReady)reconcileHost(nextEnabled,nextPackets,nextContent);
  enabled=nextEnabled;fortuneEnabled=input.fortuneEnabled??fortuneEnabled;competitionsEnabled=input.competitionsEnabled??competitionsEnabled;craftEnabled=input.craftEnabled??craftEnabled;teamEnabled=input.teamEnabled??teamEnabled;worldId=nextWorld;packets=nextPackets;extraContent=nextContent;
}
export function registerPgxWorld(world:WorldState):void{syncMissingStaticNpcs(world);}
function normalizeSourceRefs(refs:readonly PgxSourceReceiptRef[]):PgxSourceReceiptRef[]{
  // Decode the server-constructed shape once. Invalid values keep the original denial path.
  return refs.map(raw=>{const parsed=parsePgxSourceReceiptRef(raw);return parsed.ok?parsed.value:raw;});
}
export function pgxContext(player:Player,world:WorldState,packet:PgxHeadPacket,receiptId:string,nowUtc=Date.now()):PgxInstitutionContext{
  const formalSectId=isSectMember(player)?selectedSectId(player):null;
  const old=formalSectId?SECTS[formalSectId]:undefined,originProvider=old?{npcId:old.roles.officer,locationId:old.departments.office}:null;
  let mentor:PgxInstitutionContext['mentor']=null;
  if(formalSectId&&old){const repo=new SchoolDraftRepository();const record=repo.mentor(player,old),active=repo.effective(player.id);if(active&&active.sectId===formalSectId)mentor={id:active.id,npcId:active.mentorId,sectId:active.sectId,revision:record.revision,effective:true};}
  const presentNpcIds=Object.keys(NPCS).filter(id=>world.npc[id]?.loc===player.loc&&!world.npc[id]?.departed&&!hiddenAsleep(world,player,id));
  const items:Record<string,number>={};for(const i of player.items)items[i.name]=(items[i.name]??0)+i.n;
  const access=pgxPermissionContext(player,nowUtc);if(!access)throw Error('pgx_unavailable');
  const run=loadStoryRun(worldId,player.id,packet.institution.id)??null;
  const refs=new Set<string>();
  const wf=parsePgxWorkflows(player.flags.pgxWorkflows,worldId,player.id);
  if(wf.ok)for(const inst of Object.values(wf.value.institutions))for(const job of Object.values(inst.jobs)){
    refs.add(job.sourceReceiptId);if(job.completionReceiptId)refs.add(job.completionReceiptId);for(const p of job.progress)refs.add(p.receiptId);
  }
  if(run)for(const v of [run.referralTaskReceiptId,run.referralReceiptId,run.arrivalReceiptId,run.commissionReceiptId,run.returnReceiptId])if(v)refs.add(v);
  const extra=[...refs].map(id=>loadReceipt(worldId,player.id,id)).filter(r=>r!==undefined).map(r=>({id:r.id,worldId:r.worldId,ownerId:r.ownerId,institutionId:r.targetId,sealed:false}));
  access.sourceReceiptRefs=normalizeSourceRefs([...new Map([...access.sourceReceiptRefs,...extra].map(r=>[r.id,r])).values()]);
  const originAvailable=originProvider&&world.npc[originProvider.npcId]&&!world.npc[originProvider.npcId]?.departed;
  return {worldId,ownerId:player.id,nowUtc,worldDay:world.day,enabled,stage:playerStage(player),locationId:player.loc,visited:Object.keys(player.visited).filter(id=>(player.visited[id]??0)>0),
    busy:!!player.flags.battle||!!player.flags.journey||!!player.flags.secretRealm?.run,stones:player.stones,stamina:staminaOf(player,nowUtc),items,formalSectId,originProvider,mentor,
    publicReferralAllowed:!formalSectId||!originAvailable,presentNpcIds,access,
    identity:loadIdentity(worldId,player.id,packet.institution.id)??null,account:loadAccount(worldId,player.id,packet.institution.id)??null,
    storyRun:run,workflows:player.flags.pgxWorkflows,receiptId};
}
export function pgxReplay(player:Player,action:Action):PgxReceipt|undefined{
  const request=action.pgx!;const old=findRequest(worldId,player.id,request.requestId);if(!old)return undefined;
  if(old.digest!==pgxRequestDigest(action))throw Error('request_conflict');return loadReceipt(worldId,player.id,old.receiptId);
}
/** Exhaust private Repository pages; neither objective completion nor a view is a settled career. */
export function pgxHomecomingEvidence(ctx:PgxInstitutionContext,packet:PgxHeadPacket):PgxHomecomingEvidence {
  const facts:PgxHomecomingEvidence['facts'][number][]=[],receipts=new Map<string,PgxReceipt>();let cursor:string|null=null;
  do{const page=listStoryFacts(ctx.worldId,ctx.ownerId,packet.institution.id,cursor);facts.push(...page.items);cursor=page.nextCursor;}while(cursor);
  const refs=new Set(ctx.access.sourceReceiptRefs.filter(r=>r.institutionId===packet.institution.id&&!r.sealed).map(r=>r.id));
  for(const fact of facts){refs.add(fact.sourceReceiptId);if(fact.kind==='homecoming_recorded')refs.add(String(fact.payload.basisReceiptId));}
  const workflows=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);
  if(workflows.ok)for(const job of Object.values(workflows.value.institutions[packet.institution.id]?.jobs??{})){
    refs.add(job.sourceReceiptId);if(job.completionReceiptId)refs.add(job.completionReceiptId);
    if(job.status==='settled'&&(job.kind==='course'||job.kind==='commission')){
      const settled=findReceiptByBusinessKey(ctx.worldId,ctx.ownerId,`${job.kind}/${job.id}/${job.kind==='course'?'complete':'settle'}`);
      if(settled)receipts.set(settled.id,settled);
    }
  }
  for(const id of refs){const receipt=loadReceipt(ctx.worldId,ctx.ownerId,id);if(receipt)receipts.set(id,receipt);}
  const related=[...receipts.values()].filter(r=>r.targetId===packet.institution.id||r.kind==='competition'&&facts.some(f=>f.kind==='competition_result'&&f.sourceReceiptId===r.id&&r.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id)));
  ctx.access.sourceReceiptRefs=normalizeSourceRefs([...new Map([...ctx.access.sourceReceiptRefs,...related.map(r=>({id:r.id,worldId:r.worldId,ownerId:r.ownerId,institutionId:packet.institution.id,sealed:false}))].map(r=>[r.id,r])).values()]);
  return {version:1,worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:packet.institution.id,identityRevision:ctx.identity?.revision??0,capturedAtUtc:ctx.nowUtc,facts,receipts:related};
}
function preferredEntryPacket(player:Player):PgxHeadPacket|undefined {
  return isSectMember(player)?packets.find(p=>p.originSectId===selectedSectId(player)):packets[0];
}
/** The actual referrer gives directions to the first survey, without disclosing the unearned head map. */
function referralDirections(player:Player,packet:PgxHeadPacket,plan:PgxInstitutionPlan):void {
  const target=packet.referral.objectives[0]?.locationId;if(!target)return;
  const queue:{loc:string;routes:{from:string;direction:ExitDir;to:string}[]}[]=[{loc:player.loc,routes:[]}],seen=new Set([player.loc]);
  for(let i=0;i<queue.length;i++){
    const node=queue[i]!;
    if(node.loc===target){plan.discovery={places:[player.loc,...node.routes.map(r=>r.to)],routes:node.routes};return;}
    for(const [dir,to]of Object.entries(LOCATIONS[node.loc]?.exits??{})){
      if(!to||to.startsWith('pgx_')||seen.has(to))continue;
      const requirement=advancedLocationStage(to),sect=sectAtLocation(to);
      if(requirement&&!meetsStageRequirement(player,requirement)||sect&&(!isSectMember(player)||sect.id!==selectedSectId(player)))continue;
      seen.add(to);queue.push({loc:to,routes:[...node.routes,{from:node.loc,direction:dir as ExitDir,to}]});
    }
  }
}
export function planPgxIdentity(player:Player,world:WorldState,request:PgxIdentityRequest,receiptId:string,nowUtc=Date.now()):PgxInstitutionPlan{
  return planPgxIdentityForRead(player,world,request,receiptId,nowUtc);
}
/** Only a synchronous view can supply its already-read context; action callers always load afresh. */
function planPgxIdentityForRead(player:Player,world:WorldState,request:PgxIdentityRequest,receiptId:string,nowUtc:number,preview?:PgxInstitutionContext):PgxInstitutionPlan{
  const packet=packets.find(p=>p.institution.id===request.institutionId||pgxEntryHandle(player,p.institution.id)===request.institutionId);if(!packet)throw Error('unavailable');
  const run=preview?preview.storyRun:loadStoryRun(worldId,player.id,packet.institution.id),concealed=!run||run.state==='recalled';
  if(concealed){
    if(request.institutionId!==pgxEntryHandle(player,packet.institution.id)||!run&&packet!==preferredEntryPacket(player))throw Error('unavailable');
    if(!run&&(request.operation!=='referral_begin'||request.resourceId!=='pgx_referral_entry'))throw Error('unavailable');
    if(run&&(request.operation!=='lineage_read'||request.resourceId!==run.id))throw Error('unavailable');
    request={...request,institutionId:packet.institution.id,resourceId:request.operation==='referral_begin'?packet.referral.id:request.resourceId};
  }else if(request.institutionId!==packet.institution.id)throw Error('unavailable');
  const ctx=preview?{...preview,access:{...preview.access,sourceReceiptRefs:[...preview.access.sourceReceiptRefs]}}:pgxContext(player,world,packet,receiptId,nowUtc);
  if(request.expectedRevision!==(ctx.identity?.revision??0))throw Error('stale');
  if(['assessment_begin','study_begin','commission_begin'].includes(request.operation)){
    const definition=[...packet.assessments,...packet.courses,...packet.commissions].find(d=>d.id===request.resourceId);
    if(definition?.objectives.some(o=>o.action==='battle_win'&&(!o.enemyId||!o.profileSource||!pgxRegisteredProfile(o.enemyId,o.profileSource)||!pgxOutdoorEnabled(o.enemyId,o.profileSource))))throw Error('content_unavailable');
  }
  let manualEvidence:PgxManualReissueEvidence|undefined;
  if(request.operation==='study_reissue'){
    const workflows=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);
    const job=workflows.ok?workflows.value.institutions[packet.institution.id]?.jobs[request.resourceId??'']:undefined;
    const content=contentFor([packet],extraContent).find(p=>p.institutionId===packet.institution.id);
    const books=content?.items.filter(i=>i.kind==='book'&&i.sources.includes(request.resourceId??''))??[];
    const arts=books.length===1?content?.arts.filter(a=>a.bookId===books[0]!.id)??[]:[];
    const source=job?.status==='settled'?findReceiptByBusinessKey(ctx.worldId,ctx.ownerId,`course/${job.id}/complete`):undefined;
    if(source&&arts.length===1){
      ctx.access.sourceReceiptRefs=normalizeSourceRefs([...ctx.access.sourceReceiptRefs,{id:source.id,worldId:source.worldId,ownerId:source.ownerId,institutionId:source.targetId,sealed:false}]);
      manualEvidence={receipt:source,art:arts[0]!,learnedArts:player.arts??[]};
    }
  }
  if(request.operation==='craft_make'&&!pgxInstitutionContentEnabled(packet.institution.id))throw Error('feature_off');
  const result=request.operation==='craft_make'?planSectCraft(ctx,packet,request,contentFor([packet],extraContent).flatMap(p=>p.recipes)):
    request.operation==='homecoming'?planSectHomecoming(ctx,packet,request,pgxHomecomingEvidence(ctx,packet)):
    ['study_begin','study_complete','study_reissue'].includes(request.operation)?planSectTraining(ctx,packet,request,manualEvidence):['commission_begin','commission_settle'].includes(request.operation)?planSectCooperation(ctx,packet,request):planSectReferral(ctx,packet,request);
  if(!result.ok)throw Error(result.code);
  if(request.operation==='lineage_read')referralDirections(player,packet,result.plan);
  return result.plan;
}
export function pgxReceiptId(player:Player,requestId:string):string{return pgxStableId('pgxr_',[worldId,player.id,requestId]);}
/** Filter shared physical manuals by the authenticated, exact art permission (including copied institutions). */
export function pgxPendingArts(player:Player):ReturnType<typeof pendingArts>{
  const access=pgxPermissionContext(player);
  return pendingArts(player).filter(def=>{
    const art=pgxRegisteredArt(def.key);if(!art)return true;
    return !!access&&advancedArtAccess({art,intent:'learn',player,access,manualCount:itemCount(player,art.itemKey),quiet:true,enabled,content:battleContent()}).allowed;
  });
}
export function pgxSurveyOf(player:Player,world:WorldState,nowUtc:number):import('../domain/types.ts').GameState['pgxSurvey']{
  const wf=parsePgxWorkflows(player.flags.pgxWorkflows,worldId,player.id);if(!wf.ok||player.flags.battle||player.flags.journey)return undefined;
  for(const packet of packets){const job=Object.values(wf.value.institutions[packet.institution.id]?.jobs??{}).find(j=>j.status==='active'),objective=job?.objectives[job.progress.length];
    if(!job||objective?.action!=='search'||objective.locationId!==player.loc)continue;
    const ctx=pgxContext(player,world,packet,'pgxr_survey_preview',nowUtc),result=observePgxWorkflows(ctx,packet,{worldId,ownerId:player.id,eventId:wf.value.lastEventId+1,action:'search',locationId:player.loc,enemyId:null,profileSource:null,stage:playerStage(player)});
    if(result?.ok)return {ownerId:player.id,locationId:player.loc,jobId:job.id,objectiveId:objective.id,contentIds:[packet.institution.id,job.definitionId]};
  }
  return undefined;
}
export function applyPgxPlan(tx:TransactionContext,player:Player,plan:PgxInstitutionPlan,requestId:string,digest:string,eventIds:readonly number[],nowUtc=Date.now(),world?:WorldState):PgxReceipt{
  const before=loadIdentity(worldId,player.id,plan.institutionId)?.revision??0;
  const id=pgxReceiptId(player,requestId),receipt:PgxReceipt={version:1,id,worldId,ownerId:player.id,kind:'identity',targetId:plan.institutionId,requestId,requestDigest:digest,
    revisionBefore:before,revisionAfter:before+1,businessKey:plan.businessKey,committedAtUtc:nowUtc,worldEventIds:eventIds,
    effectRefs:[...plan.effects.grants.map(g=>({kind:'grant' as const,id:g.grant.id})),...plan.effects.entries.map(e=>({kind:'account' as const,id:e.id})),...plan.effects.facts.map(f=>({kind:'story_fact' as const,id:f.id}))]};
  const result=commitPgxPlan(tx,plan.expected,{version:1,worldId,ownerId:player.id,requestId,digest,aggregateInstitutionId:plan.institutionId},receipt,plan.effects);
  if(result.replay)return result.receipt;
  const nextStones=player.stones+plan.resourceDelta.stones;if(!Number.isSafeInteger(nextStones)||nextStones<0)throw Error('insufficient_resources');
  if(staminaOf(player,nowUtc)+plan.resourceDelta.stamina<0)throw Error('insufficient_resources');
  for(const item of plan.resourceDelta.items)if(!Number.isSafeInteger(item.delta)||item.delta<0&&(player.items.find(i=>i.name===item.itemKey)?.n??0)<-item.delta)throw Error('insufficient_resources');
  player.stones=nextStones;spendStamina(player,-plan.resourceDelta.stamina,nowUtc);
  for(const item of plan.resourceDelta.items)if(item.delta>0)addItem(player,item.itemKey,item.delta);else if(item.delta<0&&!removeItem(player,item.itemKey,-item.delta))throw Error('insufficient_resources');
  player.flags.pgxWorkflows=structuredClone(plan.workflows);
  if(world)commitPgxOrdinaryRecovery(tx,world,player,plan.institutionId,plan.businessKey);
  return result.receipt;
}

/** Only successful authoritative actions can create a progress receipt in their original transaction. */
export function commitPgxObservation(tx:TransactionContext,before:Player,player:Player,world:WorldState,action:Action,events:readonly GameEvent[],ids:readonly number[],nowUtc:number):boolean{
  const observed=commitWorldObjectiveEvidence(tx,before,player,world,action,events,ids,nowUtc);
  if(!player.flags.pgxWorkflows)return observed;
  const battleIndex=events.findIndex(e=>{
    const b=e.pgxBattle;if(!b||b.outcome!=='won'||e.t!=='unit_died'||e.actor!==player.id||e.presentation||e.beastKey!==b.templateId||b.profileSource!==e.loc)return false;
    const profile=pgxRegisteredProfile(b.templateId,b.profileSource);
    const prior=before.flags.battle;
    const source=prior?prior.meta.key===b.templateId&&prior.meta.pgxProfileSource===b.profileSource&&before.loc===e.loc:['fight','hunt'].includes(action.type)&&before.loc===e.loc;
    return source&&!!profile&&profile.stage.realm===b.stage.realmId&&profile.stage.layer===b.stage.layer;
  });
  const actionKind=action.type==='search'&&before.loc===player.loc&&!before.flags.battle&&!before.flags.journey&&staminaOf(before,nowUtc)-staminaOf(player,nowUtc)>=6?'search':
    battleIndex>=0?'battle_win':action.type==='move'&&before.loc!==player.loc?'move':null;
  if(!actionKind)return false;
  const index=actionKind==='battle_win'?battleIndex:events.findIndex(e=>e.actor===player.id&&e.loc===player.loc&&!e.presentation&&(actionKind!=='search'||e.pgxObjective!==undefined));
  const eventId=ids[index];if(!eventId)return false;
  const requestId='pgx_observe_'+String(eventId).padStart(12,'0'),receiptId=pgxReceiptId(player,requestId);
  for(const packet of packets){
    const ctx=pgxContext(player,world,packet,receiptId,nowUtc);
    const battle=actionKind==='battle_win'?events[index]!.pgxBattle:undefined;
    if(battle)ctx.locationId=battle.profileSource;
    const signal:PgxObjectiveSignal={worldId,ownerId:player.id,eventId,action:actionKind,locationId:battle?.profileSource??player.loc,enemyId:battle?.templateId??null,profileSource:battle?.profileSource??null,stage:playerStage(player),...(battle?{enemyStage:battle.stage}:{})};
    const result=observePgxWorkflows(ctx,packet,signal);if(!result?.ok)continue;
    applyPgxPlan(tx,player,result.plan,requestId,pgxRequestDigest({action:actionKind,eventId,worldId,ownerId:player.id}),[eventId],nowUtc);return true;
  }
  return false;
}

function recoveryBattleFor(ctx:PgxInstitutionContext,head:PgxHeadPacket):{templateId:string;profileSource:string}|undefined {
  if(ctx.enabled||!pgxStageMeets(ctx.stage,{realm:'golden',layer:1}))return undefined;
  const job=pgxPaidWorkflow(ctx,head),objective=job?.status==='active'?job.objectives[job.progress.length]:undefined;
  if(!job||job.kind==='referral'||!objective||objective.action!=='battle_win'||!objective.enemyId||!objective.profileSource
    ||objective.locationId!==objective.profileSource||!pgxStageMeets(ctx.stage,objective.minStage))return undefined;
  if(!resolvePgxAccess(ctx.access,head.institution.id,'enter',objective.locationId).allowed)return undefined;
  if((job.kind==='course'||job.kind==='commission')&&!resolvePgxAccess(ctx.access,head.institution.id,job.kind==='course'?'study':'commission',job.definitionId).allowed)return undefined;
  const packet=contentFor([head],extraContent).find(p=>p.institutionId===head.institution.id),profile=pgxRegisteredProfile(objective.enemyId,objective.profileSource);
  if(!packet?.publicOutdoor||!packet.outdoorLocationIds.includes(objective.locationId)||!profile
    ||profile.stage.realm!==objective.minStage.realm||profile.stage.layer!==objective.minStage.layer)return undefined;
  return {templateId:objective.enemyId,profileSource:objective.profileSource};
}
/** Server-owned, receipt-checked continuation of only the next paid outdoor battle while OFF. */
export function pgxRecoveryBattles(player:Player,world:WorldState,nowUtc=Date.now()):readonly {templateId:string;profileSource:string}[] {
  if(enabled||!player.flags.pgxWorkflows)return [];
  return packets.flatMap(packet=>{try{const battle=recoveryBattleFor(pgxContext(player,world,packet,'pgxr_recovery_preview',nowUtc),packet);return battle?[battle]:[];}catch{return [];}});
}
function template(request:Omit<PgxIdentityRequest,'requestId'>,label:string,costLines:readonly string[]=[]):PgxActionView{return {key:request.operation+'/'+request.resourceId+'/'+request.choiceId,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:request},confirmation:costLines.length?'cost':'none',costLines,consequenceLines:[]};}
function feeLines(cost:PgxCost):string[]{return [...(cost.stones?[`灵石 ${cost.stones}`]:[]),...(cost.contribution?[`本处贡献 ${cost.contribution}`]:[]),...(cost.stamina?[`精力 ${cost.stamina}`]:[]),...cost.items.map(i=>`${i.itemKey} ×${i.count}`)];}
/** Only the first step of an actually known, currently disclosed route is offered. */
function nextKnownStep(player:Player,target:string):{direction:ExitDir;to:string}|undefined {
  if(player.loc===target||!placeVisibleTo(player,target)||!advancedDisclosureAllowed(player,target))return undefined;
  const routes=memoInReadOnlyProjection(player,knownStepsViewMemo,()=>{
    const known=new Map<string,{direction:ExitDir;to:string}>(),queue=[player.loc],seen=new Set(queue);
    for(let i=0;i<queue.length;i++)for(const [dir,to]of Object.entries(LOCATIONS[queue[i]!]?.exits??{}))if(to&&!seen.has(to)&&isRouteKnown(player,queue[i]!,dir as ExitDir)&&placeVisibleTo(player,to)&&advancedDisclosureAllowed(player,to)){
      seen.add(to);queue.push(to);known.set(to,known.get(queue[i]!)??{direction:dir as ExitDir,to});
    }return known;
  });if(routes){if(player.loc===target||!placeVisibleTo(player,target)||!advancedDisclosureAllowed(player,target))return undefined;const step=routes.get(target);return step?{...step}:undefined;}
  if(player.loc===target||!placeVisibleTo(player,target)||!advancedDisclosureAllowed(player,target))return undefined;
  const queue:{loc:string;first?:{direction:ExitDir;to:string}}[]=[{loc:player.loc}],seen=new Set([player.loc]);
  for(let i=0;i<queue.length;i++){
    const node=queue[i]!;if(node.loc===target)return node.first;
    for(const [dir,to]of Object.entries(LOCATIONS[node.loc]?.exits??{}))if(to&&!seen.has(to)&&isRouteKnown(player,node.loc,dir as ExitDir)&&placeVisibleTo(player,to)&&advancedDisclosureAllowed(player,to)){
      seen.add(to);queue.push({loc:to,first:node.first??{direction:dir as ExitDir,to}});
    }
  }
}
export function pgxViewOf(player:Player,world:WorldState):PgxView|undefined{
  const sections:PgxSectionView[]=[],versions:string[]=[];
  if(!enabled&&!player.flags.pgxWorkflows&&!player.loc.startsWith('pgx_'))return undefined;
  if(!meetsStageRequirement(player,{realm:'golden',layer:1})&&!player.loc.startsWith('pgx_'))return undefined;
  const preferred=preferredEntryPacket(player);
  for(const packet of packets){
    if(packet!==preferred&&!loadStoryRun(worldId,player.id,packet.institution.id))continue;
    let ctx:PgxInstitutionContext;try{ctx=pgxContext(player,world,packet,'pgxr_view_preview');}catch{continue;}
    const run=ctx.storyRun,revision=ctx.identity?.revision??0,concealed=!run||run.state==='recalled',handle=pgxEntryHandle(player,packet.institution.id);
    const request=(operation:PgxIdentityRequest['operation'],resourceId:string|null,sourceReceiptId:string|null=null,choiceId:string|null=null)=>({version:1 as const,kind:'identity' as const,expectedRevision:revision,institutionId:concealed?handle:packet.institution.id,operation,
      resourceId:concealed&&operation==='referral_begin'?'pgx_referral_entry':resourceId,sourceReceiptId,choiceId});
    const actions:PgxActionView[]=[],detailLines:string[]=[];let guidanceTarget:string|null=null;
    const add=(q:ReturnType<typeof request>,label:string,cost:readonly string[]=[],knownService=false,present=true)=>{
      const r={...q,requestId:'pgx_view_request_000000'};
      const tryPlan=()=>{try{planPgxIdentityForRead(player,world,r,'pgxr_view_preview',ctx.nowUtc,ctx);return true;}catch{return false;}};
      if(present&&tryPlan())actions.push(template(q,label,cost));
      else if(knownService&&enabled){const action=template(q,label,cost);action.enabled=false;action.reason='办理条件尚不足，请核对费用和正在进行的事项。';actions.push(action);}
    };
    if(!run){if(packet!==preferred)continue;for(const entry of ['mentor','officer','public'])add(request('referral_begin',packet.referral.id,null,entry),'请教远行引荐');}
    else{
      if(run.state==='recalled')add(request('lineage_read',run.id),'查阅宗谱');if(run.state==='lineage_read'&&run.referralTaskReceiptId)add(request('referral_issue',run.id),'核领引荐');if(run.state==='referred'&&pgxProviderPresent(ctx,packet,{role:'officer',department:'office'}))add(request('arrival_register',run.id),'登记抵达');
      const parsedWorkflows=parsePgxWorkflows(player.flags.pgxWorkflows,worldId,player.id);
      const jobs=parsedWorkflows.ok?Object.values(parsedWorkflows.value.institutions[packet.institution.id]?.jobs??{}):[];
      const active=jobs.find(j=>j.status==='active'||j.status==='completed');
      if(active){
        const definition=[packet.referral,...packet.assessments,...packet.courses,...packet.commissions].find(d=>d.id===active.definitionId),objective=active.objectives[active.progress.length];
        detailLines.push(`当前事项：${definition?.name??'已登记事项'}；进度 ${active.progress.length}/${active.objectives.length}`);
        guidanceTarget=objective?.locationId??(active.kind==='referral'?(run.entry==='public'?packet.publicProvider.locationId:ctx.originProvider?.locationId??null):definition?packet.institution.departments[definition.provider.department]??null:null);
        if(objective)detailLines.push(`下一步：到${LOCATIONS[objective.locationId]?.name??'已知地点'}${objective.action==='search'?'调查核验':objective.action==='battle_win'?'完成与'+(pgxRegisteredEnemy(objective.enemyId??'')?.name??'指定对手')+'的实战':'亲自抵达'}。`);
        else detailLines.push('现场记录已齐，请回经办处提交凭据。');
        if(objective?.action==='search'&&player.loc===objective.locationId&&!ctx.busy)actions.push({key:'objective/'+active.id+'/'+objective.id,label:'调查当前课题',enabled:ctx.stamina>=6,reason:ctx.stamina>=6?null:'精力不足，请先歇息。',bodyTemplate:{type:'search'},confirmation:'none',costLines:['精力 6'],consequenceLines:['只记录本人现场调查，完成后仍须回经办处核验。']});
        if(objective?.action==='battle_win'&&player.loc===objective.locationId&&!ctx.busy&&objective.enemyId&&objective.profileSource&&(pgxOutdoorEnabled(objective.enemyId,objective.profileSource)||recoveryBattleFor(ctx,packet)?.templateId===objective.enemyId)){
          const enemy=pgxRegisteredEnemy(objective.enemyId),cost=STAMINA_COST.fight??0;
          if(enemy)actions.push({key:'objective/'+active.id+'/'+objective.id,label:'迎战'+enemy.name,enabled:ctx.stamina>=cost,reason:ctx.stamina>=cost?null:'精力不足，请先歇息。',bodyTemplate:{type:'fight',name:enemy.name},confirmation:'cost',costLines:[`精力 ${cost}`],consequenceLines:['会进入真实战斗；败退不算完成课题，战斗结果由原规则结算。']});
        }
      }else if(run.state==='referred')guidanceTarget=packet.institution.departments.office??null;
      else if(run.state==='arrived'||run.state==='admitted')guidanceTarget=packet.institution.departments.office??null;
      else if(run.state==='entrusted'||run.state==='returned')guidanceTarget=run.entry==='public'?packet.publicProvider.locationId:ctx.originProvider?.locationId??null;
      else if(run.state==='lineage_read')guidanceTarget=run.entry==='public'?packet.publicProvider.locationId:ctx.originProvider?.locationId??null;
      for(const j of jobs)if(j.status==='completed'){
        const op=j.kind==='referral'?'referral_prove':j.kind==='assessment'?'assessment_settle':j.kind==='course'?'study_complete':'commission_settle';
        add(request(op,j.kind==='course'||j.kind==='referral'?j.definitionId:j.id,j.completionReceiptId),'提交亲历凭据');
      }
      for(const d of packet.assessments)add(request('assessment_begin',d.id,null,d.id),d.name,feeLines(d.cost),false,pgxProviderPresent(ctx,packet,d.provider));
      for(const d of packet.courses)add(request('study_begin',d.id),d.name,feeLines(d.cost),d.available&&pgxStageMeets(ctx.stage,d.minStage)&&pgxProviderPresent(ctx,packet,d.provider)&&resolvePgxAccess(ctx.access,packet.institution.id,'study',d.id).allowed,pgxProviderPresent(ctx,packet,d.provider));
      for(const job of jobs.filter(j=>j.kind==='course'&&j.status==='settled')){
        const source=findReceiptByBusinessKey(ctx.worldId,ctx.ownerId,`course/${job.id}/complete`);
        if(source)add(request('study_reissue',job.definitionId,source.id),'补领原课程典籍',[`灵石 ${PGX_MANUAL_REISSUE_COST}`]);
      }
      for(const d of packet.commissions){if(d.rewardChoices.length)for(const choice of d.rewardChoices)add(request('commission_begin',d.id,null,choice.id),d.name+'·'+(choice.id==='contribution'?'贡献报酬':choice.items.map(i=>i.itemKey).join('、')),feeLines(d.cost),false,pgxProviderPresent(ctx,packet,d.provider));else add(request('commission_begin',d.id),d.name,feeLines(d.cost),false,pgxProviderPresent(ctx,packet,d.provider));}
      if(pgxInstitutionContentEnabled(packet.institution.id))for(const recipe of contentFor([packet],extraContent).flatMap(p=>p.recipes)){
        const known=pgxStageMeets(ctx.stage,recipe.minStage)&&ctx.locationId===packet.institution.departments[recipe.provider.department]&&ctx.presentNpcIds.includes(packet.institution.roles[recipe.provider.role]??'')&&resolvePgxAccess(ctx.access,packet.institution.id,'craft',recipe.id).allowed;
        add(request('craft_make',recipe.id),'委托制作'+recipe.output.itemKey,feeLines(recipe.cost),known,known);
      }
      for(const def of pgxPendingArts(player)){
        const art=pgxRegisteredArt(def.key);if(!art||art.institutionId!==packet.institution.id)continue;
        const quiet=!trainingRefusal(player,'quiet');
        detailLines.push('已取得'+art.itemKey+'与本人研习许可；须在静修处参悟，书册保留。');
        const cost=STAMINA_COST.learn??0;
        actions.push({key:'learn/'+art.id,label:'参悟'+def.name,enabled:quiet&&!ctx.busy&&ctx.stamina>=cost,reason:!quiet?'请先到酒肆客舍、破庙偏殿或原宗修炼室等静修处。':ctx.stamina<cost?'精力不足，请先歇息。':null,bodyTemplate:{type:'learn',name:art.id},confirmation:'cost',costLines:[`精力 ${cost}`],consequenceLines:['习成已获许可的本领；不会重复发放书册或课程报酬。']});
        if(!quiet&&!ctx.busy)for(const place of trainingPlacesFor(player,'quiet')){
          const step=nextKnownStep(player,place.loc);if(!step||pgxEntryRefusal(player,step.to))continue;
          const key='go/'+place.loc+'/'+player.loc;
          if(!actions.some(a=>a.key===key))actions.push({key,label:'前往'+place.name+'参悟 · 先到'+LOCATIONS[step.to]!.name,enabled:true,reason:null,bodyTemplate:{type:'move',dir:step.direction},confirmation:'none',costLines:[],consequenceLines:[]});break;
        }
      }
      for(const raw of ctx.access.grants){const g=raw as import('../domain/sect-affiliation.ts').PgxGrant;if(g.institutionId===packet.institution.id&&g.status==='active'){
        const name=g.kind==='study'?'研修许可':g.kind==='visitor'?'访学通行许可':g.kind==='commission'?'合作委托许可':'本项许可';
        const before=actions.length;add(request('program_leave',g.programId,null,'leave'),'结束'+name);
        if(actions.length>before){actions.at(-1)!.confirmation='leave';actions.at(-1)!.consequenceLines=[`结束${packet.name}的${name}；关联未交付事项将放弃，已扣费用不退。`,'本轮流程不会自动重发此许可；其他有效许可按其原范围保留。','已学本领、原宗籍和师承保留，可循已知安全路线离开。'];}
      }}
      if(run.commissionReceiptId)add(request('return_report',run.id,run.commissionReceiptId),'回报远行经历');
      for(const j of jobs)if(j.status==='active'||j.status==='completed')add(request('recover',j.id,null,'return'),'返回原路');
      if(!concealed){
        const home=viewSectHomecoming(ctx,packet,pgxHomecomingEvidence(ctx,packet));detailLines.push(home.text);
        const seen=new Set<string>();
        for(const candidate of home.actions){if(seen.has(candidate.choiceId))continue;seen.add(candidate.choiceId);
          const action=template(request('homecoming',run.id,candidate.sourceReceiptId,candidate.choiceId),candidate.label);
          action.confirmation='cost';action.consequenceLines=candidate.consequenceLines;actions.push(action);
        }
      }
    }
    if(!run&&!actions.length)continue;
    if(concealed)for(const a of actions)if(a.bodyTemplate.type==='pgx')a.key='referral/'+a.bodyTemplate.pgx.operation+'/'+a.bodyTemplate.pgx.choiceId;
    if(!concealed&&guidanceTarget&&player.loc!==guidanceTarget){
      detailLines.push(`待办地点：${LOCATIONS[guidanceTarget]?.name??'原经办处'}。`);
      const step=nextKnownStep(player,guidanceTarget);
      if(step&&!ctx.busy&&!pgxEntryRefusal(player,step.to))actions.push({key:'go/'+guidanceTarget+'/'+player.loc,label:'前往'+(LOCATIONS[guidanceTarget]?.name??'待办地点')+' · 先到'+LOCATIONS[step.to]!.name,enabled:true,reason:null,bodyTemplate:{type:'move',dir:step.direction},confirmation:'none',costLines:[],consequenceLines:[]});
      else if(!step)detailLines.push('请循已知地图前往；尚未走通的路线需逐段探索。');
    }
    if(!concealed&&run?.studyGrantId&&enabled){
      for(const department of ['office','library','forge','pills'] as const){
        const target=packet.institution.departments[department];if(!target||target===player.loc||!resolvePgxAccess(ctx.access,packet.institution.id,'enter',target).allowed)continue;
        const step=nextKnownStep(player,target);if(!step||ctx.busy||pgxEntryRefusal(player,step.to))continue;
        const key='go/'+target+'/'+player.loc;if(actions.some(a=>a.key===key))continue;
        actions.push({key,label:'前往'+LOCATIONS[target]!.name+' · 先到'+LOCATIONS[step.to]!.name,enabled:true,reason:null,bodyTemplate:{type:'move',dir:step.direction},confirmation:'none',costLines:[],consequenceLines:[]});
      }
    }
    versions.push((concealed?handle:packet.institution.id)+':'+revision+':'+player.loc+':'+Math.floor(ctx.stamina));
    sections.push({key:concealed?handle:packet.institution.id,kind:run?'institution':'referral',title:run&&run.state!=='recalled'?packet.name:'远行引荐',summary:run?packet.text.recall:'有人愿意核验你的行历，写一封引荐。',
      state:enabled?(run?'in_progress':'ready'):'recovery_only',stateText:enabled?'按本人行历继续':'可核对已办事项',detailLines:[...(ctx.account?[`本处可用贡献：${ctx.account.available}`,`累计贡献：${ctx.account.total}`]:[]),...detailLines],actions,clock:null,sourceReceiptId:run?.referralReceiptId??null});
  }
  return sections.length?{version:1,viewRevision:versions.join('|'),sections}:undefined;
}

