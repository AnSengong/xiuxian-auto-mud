import {incidentPolicyForLedger} from '../../db/repositories/world-incident-repo.ts';
/** PGX regions join the original incident ledger and its original independent transaction. */
import type {Action,GameEvent,Player,WorldState} from '../../domain/types.ts';
import type {TransactionContext} from '../../db/driver.ts';
import type {PgxReceipt,PgxAccountEntry,PgxGrant} from '../../domain/sect-affiliation.ts';
import type {PgxIncidentRequest} from '../../shared/post-golden-extension-request.ts';
import type {PgxSectionView,PgxActionView} from '../../shared/post-golden-view.ts';
import {PGX_WORLD_EVENTS,type PgxWorldEventContent} from '../../domain/data/post-golden/world-events.ts';
import {createPgxIncidentCatalog,planIncidentSeed,planScheduledIncident,openedIncidentSeed,snapshotIncidentPolicy,restoreIncidentPolicy,admitPgxIncidentContribution,pgxIncidentDuty,type IncidentSeedPool,type IncidentSeedSource,type IncidentEvidence,type IncidentReceiptIndex} from '../../domain/world-incident/post-golden.ts';
import {contributionRefusal,tallyPhase,contributionLine} from '../../domain/world-incident/rules.ts';
import type {Contribution,ContributionKind} from '../../domain/world-incident/contracts.ts';
import {loadIncidentBook,loadIncidentLedger,openIncident,pgxIncidentTransaction,savePgxIncidentLedger,incidentTemplateForLedger,type IncidentLedger,type EvalContext} from '../../db/repositories/world-incident-repo.ts';
import {worldIncidentEnabled} from '../world-incident-runtime.ts';
import {pgxWorldId,pgxPackets,pgxEnabled,pgxReceiptId,pgxReplay} from '../post-golden-runtime.ts';
import {pgxPermissionContext} from '../post-golden-visibility.ts';
import {parsePgxWorkflows} from '../../domain/sect-referral.ts';
import {contentFor} from '../../domain/post-golden-content.ts';
import {pgxContentPackets} from '../post-golden-runtime.ts';
import {resolvePgxAccess} from '../../domain/sect-permissions.ts';
import {INCIDENT_PHASE_NAMES} from '../../domain/data/world-incident-lines.ts';
import {meetsStageRequirement} from '../../domain/cultivation/stage-access.ts';
import {loadExtension,saveExtension,pgxPlayerIds,recordPgxPublicFact,pgxPublicFactTruth} from '../../db/repositories/post-golden-extension-repo.ts';
import {loadPlayerById,savePlayerPreservingPresence} from '../../db/repositories/player-repo.ts';
import {appendEventsWithIds,ruleEventRow,publicFactRow} from '../../db/repositories/event-repo.ts';
import {listStoryFacts,loadReceipt,loadIdentity,loadAccount,commitPgxPlan,pgxRequestDigest,findReceiptByBusinessKey,type PgxStoryFact} from '../../db/repositories/sect-affiliation-repo.ts';
import {removeItem,itemCount} from '../../domain/store.ts';
import {spendStamina,staminaOf} from '../../domain/stamina.ts';
import {hiddenAsleep,headingHome} from '../../domain/npc-schedule.ts';
import {isEscorted} from '../../domain/escort.ts';
import {selectedSectId} from '../../domain/sect-account.ts';
import {isSectMember} from '../../domain/sect-membership.ts';
import {commitIncidentFortune} from './fortune.ts';
import {extensionFact,commitExtensionReceipt} from './common.ts';
const globalOwner='incident_scheduler';
const seedDoc=()=>loadExtension<{pool:IncidentSeedPool;sources:IncidentSeedSource[]}>(pgxWorldId(),globalOwner,'incidents','seeds');
const ctx=(world:WorldState,now:number):EvalContext=>({world,nowUtc:now,worldFrozen:false,offices:pgxPackets().map(p=>p.institution.departments.office!)});
const known=(p:Player,packet:PgxWorldEventContent)=>meetsStageRequirement(p,packet.meta.minStage)&&pgxPackets().some(h=>packet.meta.eligibleInstitutions.includes(h.institution.id));
function ownFacts(p:Player,org:string){const result:PgxStoryFact[]=[];let cursor:string|null=null;do{const page=listStoryFacts(pgxWorldId(),p.id,org,cursor);result.push(...page.items);cursor=page.nextCursor;}while(cursor);return result.filter(f=>loadReceipt(pgxWorldId(),p.id,f.sourceReceiptId)?.effectRefs.some(e=>e.kind==='story_fact'&&e.id===f.id));}
interface ReportEvidence {key:string;sourceReceiptId:string}
function reportEvidence(p:Player,org:string):ReportEvidence[]{
 const result:ReportEvidence[]=[],wf=parsePgxWorkflows(p.flags.pgxWorkflows,pgxWorldId(),p.id),h=pgxPackets().find(h=>h.institution.id===org);
 if(wf.ok&&h)for(const j of Object.values(wf.value.institutions[org]?.jobs??{}))if(j.kind==='commission'&&j.status==='settled'&&h.commissions.some(c=>c.id===j.definitionId)){
  const receipt=findReceiptByBusinessKey(pgxWorldId(),p.id,`commission/${j.id}/settle`);if(receipt?.kind==='identity'&&receipt.targetId===org)result.push({key:'completion:'+j.id,sourceReceiptId:receipt.id});
 }
 for(const f of ownFacts(p,org)){
  const competition=f.kind==='competition_result'&&['winner','advanced'].includes(String(f.payload.result));
  const dungeon=f.kind==='commission_completed'&&contentFor(pgxPackets().filter(h=>h.institution.id===org),pgxContentPackets()).some(c=>c.dungeonAuthors?.some(d=>d.id===f.subjectId));
  if(competition||dungeon)result.push({key:(competition?'competition:':'completion:')+f.subjectId,sourceReceiptId:f.sourceReceiptId});
 }
 return [...new Map(result.map(r=>[r.key,r])).values()];
}
const reportKey=(template:string,e:ReportEvidence)=>template+':'+e.key;
function packetOf(l:IncidentLedger){if(!l.pgxPolicy||l.pgxPolicy.worldId!==pgxWorldId())throw Error('incident_scope');const restored=incidentPolicyForLedger(l,pgxWorldId());if(!restored.ok)throw Error(restored.reason);return restored.packet;}
/** Read-only stage barrier also covers archived event projection and source details. */
export function pgxIncidentVisible(p:Player,templateId:string):boolean{const packet=PGX_WORLD_EVENTS.find(p=>p.template.id===templateId);return !packet||known(p,packet);}
/** Tick only; opening a panel does not call this. Original open owns book/seed atomicity. */
export function schedulePgxIncidents(world:WorldState,now:number,worldFrozen:boolean):boolean{
  if(!pgxEnabled()||!worldIncidentEnabled()||worldFrozen)return false;
  const doc=seedDoc();if(!doc)return false;const book=loadIncidentBook(),records=book.ids.map(id=>loadIncidentLedger(id)!.record),catalog=createPgxIncidentCatalog();
  // Report receipts belong to real owners, not to the scheduler. Resolve their owner from the seed document.
  const committed=doc.value.sources.filter(src=>{const owner=(src as IncidentSeedSource&{ownerId?:string}).ownerId;if(!owner)return false;const r=loadReceipt(src.worldId,owner,src.receiptId);return !!r&&src.eventIds.every(id=>r.worldEventIds.includes(id)&&publicFactRow(ruleEventRow(id)));});
  const eligible=pgxPlayerIds().map(loadPlayerById).filter(p=>p!==null);
  const nextId='pgx_pending_'+(book.seq+1),plan=planScheduledIncident({catalog,worldId:pgxWorldId(),incidentId:nextId,nowUtc:now,worldFrozen,enabled:worldIncidentEnabled(),pgxEnabled:pgxEnabled(),seeds:doc.value.pool.seeds,eligiblePlayers:eligible,records,rootCausesUsed:book.rootCausesUsed,startedToday:book.startedByDay[String(world.day)]??0,committedSources:committed});
  if(!plan.ok)return false;const packet=PGX_WORLD_EVENTS.find(p=>p.template.id===plan.seed.templateId)!;
  const opened=openIncident({templateId:packet.template.id,catalog,world,nowUtc:now,switchOn:true,triggerFactTrue:true,causeEventIds:[plan.seed.sourceEventId],rootCauseId:'pgx:'+plan.seed.id,hop:0,offices:ctx(world,now).offices,
    policyFor:id=>snapshotIncidentPolicy(pgxWorldId(),id,packet,plan.seed.id),onOpened:(tx,id)=>{
      if(!pgxPublicFactTruth(packet.template.triggerFact)||!committed.some(src=>src.receiptId===plan.seed.sourceReceiptId))throw Error('source_unproven');
      const current=seedDoc();if(!current||current.revision!==doc.revision)throw Error('stale_seed');saveExtension(tx,{worldId:pgxWorldId(),ownerId:globalOwner,kind:'incidents',id:'seeds'},doc.revision,{...doc.value,pool:openedIncidentSeed(doc.value.pool,plan.seed.id,id)});
    }});return opened.ok;
}
function receipt(tx:TransactionContext,p:Player,packet:PgxWorldEventContent,q:PgxIncidentRequest,a:Action,now:number,events:readonly number[],facts:readonly PgxStoryFact[]=[],entries:readonly PgxAccountEntry[]=[],grants:readonly {grant:PgxGrant;expectedRevision:null}[]=[]){
  const org=q.institutionId??packet.template.scope.id!,identity=loadIdentity(pgxWorldId(),p.id,org),account=loadAccount(pgxWorldId(),p.id,org),digest=pgxRequestDigest(a);
  const r:PgxReceipt={version:1,id:pgxReceiptId(p,q.requestId),worldId:pgxWorldId(),ownerId:p.id,kind:'incident',targetId:q.incidentId??packet.template.id,requestId:q.requestId,requestDigest:digest,revisionBefore:q.expectedRevision,revisionAfter:q.expectedRevision+1,businessKey:q.op==='claim'?'pgx_incident_claim_'+q.incidentId:q.op==='aftermath'?'pgx_incident_after_'+q.incidentId:'pgx_incident_'+pgxReceiptId(p,q.requestId),committedAtUtc:now,worldEventIds:events,effectRefs:[...facts.map(f=>({kind:'story_fact' as const,id:f.id})),...entries.map(e=>({kind:'account' as const,id:e.id})),...grants.map(g=>({kind:'grant' as const,id:g.grant.id}))]};
  return commitPgxPlan(tx,[{institutionId:org,identity:identity?.revision??null,...(entries.length?{account:account?.revision??null}:{})}],{version:1,worldId:pgxWorldId(),ownerId:p.id,requestId:q.requestId,digest,aggregateInstitutionId:null},r,{grants,entries,storyRuns:[],facts}).receipt;
}
export function executePgxIncident(p:Player,world:WorldState,q:PgxIncidentRequest,a:Action,now:number):{receipt:PgxReceipt;player:Player;events:GameEvent[];eventIds:readonly number[]}{
  return pgxIncidentTransaction(ctx(world,now),tx=>{
    const fresh=loadPlayerById(p.id);if(!fresh)throw Error('player_missing');const replay=pgxReplay(fresh,a);if(replay)return {receipt:replay,player:fresh,events:[],eventIds:[]};
    const configured=PGX_WORLD_EVENTS.find(p=>p.template.id===q.templateId);if(!configured)throw Error('unavailable');
    const ledger=q.incidentId?loadIncidentLedger(q.incidentId):undefined,packet=ledger?packetOf(ledger):configured;
    if(packet.template.id!==q.templateId||!known(fresh,packet))throw Error('unavailable');
    const events:GameEvent[]=[],eventIds:number[]=[];
    const emit=(text:string,publicEvent=false)=>{const e:GameEvent={t:'sys',text,actor:fresh.id,loc:fresh.loc,audience:publicEvent?'world':'self',memo:true};events.push(e);const ids=appendEventsWithIds(world,[e],{nowUtc:now}).ids;eventIds.push(...ids);return ids;};
    if(q.op==='report'||q.op==='authorize'){
      if(!pgxEnabled()||!worldIncidentEnabled())throw Error('feature_off');
      const head=pgxPackets().find(h=>h.institution.id===(q.institutionId??packet.template.scope.id));if(!head)throw Error('unknown_target');
      if(!packet.meta.eligibleInstitutions.includes(head.institution.id))throw Error('foreign_institution');
      if(fresh.loc!==head.institution.departments.office||!world.npc[head.institution.roles.officer! ]||world.npc[head.institution.roles.officer!]!.loc!==fresh.loc||hiddenAsleep(world,fresh,head.institution.roles.officer!))throw Error('not_present');
      if((loadIdentity(pgxWorldId(),fresh.id,head.institution.id)?.revision??0)!==q.expectedRevision)throw Error('stale');
      const fact=reportEvidence(fresh,head.institution.id).find(f=>f.sourceReceiptId===q.sourceReceiptId);
      if(!fact)throw Error('source_unproven');
      if(q.op==='authorize'){
        const access=pgxPermissionContext(fresh,now),program=access?.registry.institutions[head.institution.id]?.programs.find(pr=>pr.scopes.some(s=>s.capability==='commission'&&s.resourceId===packet.template.id+'_quota'));
        if(!access||!program||resolvePgxAccess(access,head.institution.id,'commission',packet.template.id+'_quota').allowed)throw Error('already_admitted');
        const grant:PgxGrant={version:1,id:'g_'+pgxReceiptId(fresh,q.requestId),worldId:pgxWorldId(),ownerId:fresh.id,institutionId:head.institution.id,programId:program.id,kind:'guest',status:'active',revision:1,sourceReceiptId:pgxReceiptId(fresh,q.requestId),issuedAtUtc:now,endedAtUtc:null,primaryStudy:false,scopes:program.scopes};
        const r=receipt(tx,fresh,packet,q,a,now,emit('本人合作履历已核验，可从本机构可用贡献交付配额；每次扣除 1 贡献。'),[],[],[{grant,expectedRevision:null}]);return {receipt:r,player:fresh,events,eventIds};
      }
      const key=reportKey(packet.template.id,fact);if(loadExtension(pgxWorldId(),fresh.id,'incident_report',key))throw Error('source_already_reported');
      const reportEvents=emit(packet.template.title+'：经办处已核验本人提交的实际行历，公开登记地区报告。',true),r=receipt(tx,fresh,packet,q,a,now,eventIds);
      const doc=seedDoc(),value=doc?.value??{pool:{version:1 as const,seeds:[]},sources:[]};
      const source:IncidentSeedSource&{ownerId:string}={worldId:pgxWorldId(),ownerId:fresh.id,templateId:packet.template.id,receiptId:r.id,factId:packet.template.triggerFact,seedKind:packet.meta.seedKind,publiclyDisclosed:true,eventIds:reportEvents,createdAtUtc:now,createdWorldDay:world.day};
      const plan=planIncidentSeed(value.pool,source,{enabled:worldIncidentEnabled(),pgxEnabled:pgxEnabled()});if(!plan.ok)throw Error(plan.reason);
      recordPgxPublicFact(tx,packet.template.triggerFact,world.tick);saveExtension(tx,{worldId:pgxWorldId(),ownerId:fresh.id,kind:'incident_report',id:key},null,{receiptId:r.id});
      if(!plan.replay)saveExtension(tx,{worldId:pgxWorldId(),ownerId:globalOwner,kind:'incidents',id:'seeds'},doc?.revision??null,{pool:plan.pool,sources:[...value.sources,source]});
      savePlayerPreservingPresence(fresh);return {receipt:r,player:fresh,events,eventIds};
    }
    if(q.institutionId&&!packet.meta.eligibleInstitutions.includes(q.institutionId))throw Error('foreign_institution');
    if(!ledger||ledger.record.incident.revision!==q.expectedRevision)throw Error('stale');const inc=ledger.record.incident,org=q.institutionId??packet.template.scope.id!;
    const existing=(q.op==='claim'||q.op==='aftermath')&&findReceiptByBusinessKey(pgxWorldId(),fresh.id,(q.op==='claim'?'pgx_incident_claim_':'pgx_incident_after_')+q.incidentId);
    if(existing){const r=receipt(tx,fresh,packet,q,a,now,[]);return {receipt:r,player:fresh,events:[],eventIds:[]};}
    if(q.op==='claim'){
      const settled=ledger.settlement,reward=settled?.rewards[fresh.id];if(inc.status!=='settled'||!settled||!reward)throw Error('no_reward');
      if(settled.claims[fresh.id])throw Error('already_claimed');fresh.stones+=reward.stones;const ids=emit(packet.template.title+'功勋已兑现：'+reward.stones+'下品灵石。');
      const fact=extensionFact(fresh,org,'incident_participated',inc.id,q.requestId,now,{templateId:inc.templateId,outcome:inc.outcome!,ownReceiptId:pgxReceiptId(fresh,q.requestId)}),r=receipt(tx,fresh,packet,q,a,now,eventIds,[fact]);
      savePgxIncidentLedger(tx,{...ledger,eventIds:[...ledger.eventIds,...ids],settlement:{...settled,claims:{...settled.claims,[fresh.id]:{requestId:q.requestId,at:now,eventId:ids[0]!,stones:reward.stones}}}});savePlayerPreservingPresence(fresh);return {receipt:r,player:fresh,events,eventIds};
    }
    if(!pgxEnabled()||!worldIncidentEnabled())throw Error('feature_off');
    if(q.op==='aftermath'){
      if(inc.status!=='settled'||!ledger.contributions.some(c=>c.actorKind==='player'&&c.actorId===fresh.id)||fresh.loc!==packet.aftermath.locationId)throw Error('aftermath_unavailable');
      if(staminaOf(fresh,now)<packet.aftermath.cost.stamina)throw Error('insufficient_resources');spendStamina(fresh,packet.aftermath.cost.stamina,now);
      const fact=extensionFact(fresh,org,'incident_participated',packet.aftermath.id,q.requestId,now,{templateId:inc.templateId,outcome:inc.outcome!,ownReceiptId:pgxReceiptId(fresh,q.requestId)}),r=receipt(tx,fresh,packet,q,a,now,emit('你在现场完成了'+packet.template.title+'的新余波查访；此次亲历已有独立回执。'),[fact]);
      const participation=Object.values(ledger.receipts).find(r=>r.actorId===fresh.id);if(!participation)throw Error('participation_source_missing');
      const prior=loadReceipt(pgxWorldId(),fresh.id,pgxReceiptId(fresh,participation.requestId));if(!prior||prior.kind!=='incident')throw Error('participation_source_missing');
      commitIncidentFortune(tx,{player:fresh,world,now},{requestId:q.requestId,incidentId:inc.id,objectiveId:packet.aftermath.id,objectiveKind:packet.aftermath.kind,participationReceiptId:prior.id,eventIds});
      savePlayerPreservingPresence(fresh);return {receipt:r,player:fresh,events,eventIds};
    }
    const kind=q.contributionKind!;if(fresh.flags.battle||fresh.flags.journey||fresh.flags.secretRealm?.run)throw Error('busy');const gate=contributionRefusal(ledger.record,kind,now);if(gate)throw Error(gate);
    const objective=packet.objectives.find(o=>o.kind===kind&&o.phase===inc.phase);if(!objective)throw Error('objective_unavailable');
    const access=pgxPermissionContext(fresh,now);if(!access)throw Error('unavailable');const who={worldId:pgxWorldId(),ownerId:fresh.id,player:fresh,knownTemplateIds:[packet.template.id],enabled:worldIncidentEnabled(),pgxEnabled:pgxEnabled(),nowUtc:now,access,locationId:fresh.loc};
    if(['confirm','clear','quota'].includes(kind)){
      if(!q.institutionId)throw Error('duty_required');const npcs=Object.fromEntries(Object.entries(world.npc).map(([id,n])=>[id,{locationId:n.loc,available:!n.departed&&!hiddenAsleep(world,fresh,id)&&!headingHome(world,id)&&!isEscorted(world,id)}]));
      const duty=pgxIncidentDuty(packet,who,inc.phase,kind,q.institutionId,npcs);if(!duty.ok)throw Error(duty.reason);
    }else if(fresh.loc!==objective.locationId)throw Error('not_present');
    const rule=packet.template.phases[inc.phase as 'investigation'|'preparation'|'confrontation'],window=ledger.record.windows[inc.phase]!,weight=rule.weights[kind];if(!weight)throw Error('kind_not_allowed');
    const points=tallyPhase(packet.template,inc.id,inc.phase as 'investigation'|'preparation'|'confrontation',window.openedAt,inc.phaseDeadlineUtc!,ledger.contributions).byActor['player:'+fresh.id]??0;
    if(points+weight>rule.actorCap||ledger.contributions.length>=400)throw Error('actor_cap_reached');
    const entries:PgxAccountEntry[]=[];let source=q.sourceReceiptId?loadReceipt(pgxWorldId(),fresh.id,q.sourceReceiptId):undefined,sourceKey='',occurred=now,sourceEvents:readonly number[]=[],battle:IncidentEvidence['battle']=null;
    const indexDoc=loadExtension<IncidentReceiptIndex>(pgxWorldId(),fresh.id,'incident_sources','used'),index=indexDoc?.value??{version:1 as const,uses:[]};
    if(['investigate','confirm','clear','combat'].includes(kind)){
      if(!source)throw Error('source_unproven');const proof=loadExtension<IncidentObjectiveProof>(pgxWorldId(),fresh.id,'incident_evidence',source.id)?.value;if(!proof||proof.incidentId!==inc.id||proof.phase!==inc.phase||!proof.kinds.includes(kind)||proof.locationId!==objective.locationId)throw Error('source_unproven');
      occurred=source.committedAtUtc;sourceEvents=proof.eventIds;sourceKey=source.businessKey;battle=proof.battle;
    }else{
      if(q.sourceReceiptId!==null)throw Error('unexpected_source');if(fresh.stones<objective.cost.stones||objective.cost.items.some(i=>itemCount(fresh,i.itemKey)<i.n))throw Error('insufficient_resources');
      fresh.stones-=objective.cost.stones;for(const item of objective.cost.items)if(!removeItem(fresh,item.itemKey,item.n))throw Error('insufficient_resources');
      if(kind==='quota'){const account=loadAccount(pgxWorldId(),fresh.id,org);if(!account||account.available<1)throw Error('insufficient_contribution');entries.push({version:1,id:'a_'+pgxReceiptId(fresh,q.requestId),worldId:pgxWorldId(),ownerId:fresh.id,institutionId:org,operation:'spend',source:'incident',sourceReceiptId:pgxReceiptId(fresh,q.requestId),businessKey:'quota_'+pgxReceiptId(fresh,q.requestId),amount:1,beforeAvailable:account.available,afterAvailable:account.available-1,beforeTotal:account.total,afterTotal:account.total});}
      sourceKey='pgx_incident_'+pgxReceiptId(fresh,q.requestId);sourceEvents=emit('你在'+packet.template.title+'现场交付了本次规定物资。');
    }
    const newId=pgxReceiptId(fresh,q.requestId),evidence:IncidentEvidence={version:1,worldId:pgxWorldId(),ownerId:fresh.id,incidentId:inc.id,phase:inc.phase,kind,receiptId:source?.id??newId,sourceKey,eventIds:sourceEvents,occurredAtUtc:occurred,locationId:objective.locationId,completedOnSite:true,battle,...(q.institutionId?{institutionId:q.institutionId}:{})};
    const admission=admitPgxIncidentContribution(packet,ledger.record,who,evidence,index,[{worldId:pgxWorldId(),ownerId:fresh.id,receiptId:evidence.receiptId,sourceKey,eventIds:sourceEvents}]);if(!admission.ok)throw Error(admission.reason);if(admission.replay)throw Error('source_already_used');
    const ids=emit(contributionLine(packet.template,kind,weight)),r=receipt(tx,fresh,packet,q,a,now,eventIds,[],entries),contribution:Contribution={incidentId:inc.id,actorKind:'player',actorId:fresh.id,...(isSectMember(fresh)?{sectId:selectedSectId(fresh)}:{}),phase:inc.phase,kind,amount:1,validatedAt:now,visibility:'self',sourceReceiptId:evidence.receiptId};
    saveExtension(tx,{worldId:pgxWorldId(),ownerId:fresh.id,kind:'incident_sources',id:'used'},indexDoc?.revision??null,admission.index);
    savePgxIncidentLedger(tx,{...ledger,contributions:[...ledger.contributions,contribution],receipts:{...ledger.receipts,[fresh.id+'|'+q.requestId]:{actorId:fresh.id,requestId:q.requestId,fingerprint:pgxRequestDigest(a),incidentId:inc.id,phase:inc.phase,kind,amount:1,points:weight,sourceReceiptId:evidence.receiptId,text:contributionLine(packet.template,kind,weight),at:now}},eventIds:[...ledger.eventIds,...eventIds]});savePlayerPreservingPresence(fresh);return {receipt:r,player:fresh,events,eventIds};
  });
}
interface IncidentObjectiveProof {version:1;receiptId:string;incidentId:string;phase:string;locationId:string;kinds:readonly ContributionKind[];eventIds:readonly number[];battle:IncidentEvidence['battle']}
function activeObjectiveLedgers(p:Player,location:string){return loadIncidentBook().ids.flatMap(id=>{const l=loadIncidentLedger(id);return l?.pgxPolicy?.worldId===pgxWorldId()&&l.record.incident.status==='active'&&known(p,packetOf(l))&&packetOf(l).objectives.some(o=>o.phase===l.record.incident.phase&&o.locationId===location)?[l]:[];});}
function objectiveProofSource(p:Player,l:IncidentLedger,kind:ContributionKind){const id=loadExtension<{receiptId:string}>(pgxWorldId(),p.id,'incident_latest',l.record.incident.id+':'+l.record.incident.phase+':'+kind)?.value.receiptId;if(!id)return;const proof=loadExtension<IncidentObjectiveProof>(pgxWorldId(),p.id,'incident_evidence',id)?.value,r=loadReceipt(pgxWorldId(),p.id,id);return proof&&proof.incidentId===l.record.incident.id&&proof.phase===l.record.incident.phase&&proof.kinds.includes(kind)&&r?r:undefined;}
function saveObjectiveProof(tx:TransactionContext,p:Player,l:IncidentLedger,requestId:string,now:number,ids:readonly number[],kinds:readonly ContributionKind[],battle:IncidentEvidence['battle']){
 const org=packetOf(l).template.scope.id!,a:Action={type:'pgx',pgx:{version:1,kind:'identity',operation:'chapter_support',requestId,expectedRevision:loadIdentity(pgxWorldId(),p.id,org)?.revision??0,institutionId:org,resourceId:null,sourceReceiptId:null,choiceId:null}},r=commitExtensionReceipt(tx,p,org,a,now,ids);
 const proof:IncidentObjectiveProof={version:1,receiptId:r.id,incidentId:l.record.incident.id,phase:l.record.incident.phase,locationId:p.loc,kinds,eventIds:ids,battle};saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'incident_evidence',id:r.id},null,proof);
 for(const kind of kinds){const key=l.record.incident.id+':'+l.record.incident.phase+':'+kind,old=loadExtension(pgxWorldId(),p.id,'incident_latest',key);saveExtension(tx,{worldId:pgxWorldId(),ownerId:p.id,kind:'incident_latest',id:key},old?.revision??null,{receiptId:r.id});}
}
/** Only a real paid action, in the active matching event window, creates a rule-owned proof document. */
export function commitWorldObjectiveEvidence(tx:TransactionContext,before:Player,p:Player,w:WorldState,a:Action,events:readonly GameEvent[],ids:readonly number[],now:number):boolean{
 if(!pgxEnabled()||!worldIncidentEnabled())return false;
 const battle=events.find(e=>e.actor===p.id&&e.pgxBattle?.outcome==='won'&&e.t==='unit_died'&&e.pgxBattle.profileSource===before.loc&&before.flags.battle?.meta.key===e.pgxBattle.templateId);
 const searched=a.type==='search'&&before.loc===p.loc&&!before.flags.battle&&!before.flags.journey&&staminaOf(before,now)-staminaOf(p,now)>=6;if(!searched&&!battle)return false;
 const ledgers=activeObjectiveLedgers(p,before.loc);if(!ledgers.length)return false;
 const eventIndex=events.findIndex(e=>e===battle||searched&&e.actor===p.id&&e.loc===p.loc&&!e.presentation);if(eventIndex<0||!ids[eventIndex])return false;
 let committed=false;for(const l of ledgers){const kinds=packetOf(l).objectives.filter(o=>o.phase===l.record.incident.phase&&o.locationId===before.loc&&(searched?['investigate','confirm','clear'].includes(o.kind):o.kind==='combat'&&o.battle?.enemyId===battle?.pgxBattle?.templateId&&o.battle?.profileSource===battle?.pgxBattle?.profileSource)).map(o=>o.kind);if(!kinds.length)continue;
  saveObjectiveProof(tx,p,l,'pgx_world_proof_'+String(ids[eventIndex]).padStart(12,'0'),now,[ids[eventIndex]!],kinds,battle?.pgxBattle?{enemyId:battle.pgxBattle.templateId,profileSource:battle.pgxBattle.profileSource}:null);committed=true;
 }return committed;
}
export function incidentSections(p:Player,w:WorldState):PgxSectionView[]{
  const result:PgxSectionView[]=[],now=Date.now();
  const action=(q:Omit<PgxIncidentRequest,'requestId'>,key:string,label:string,cost:readonly string[]=[]):PgxActionView=>({key,label,enabled:true,reason:null,bodyTemplate:{type:'pgx',pgx:q},confirmation:cost.length?'cost':'none',costLines:cost,consequenceLines:[]});
  if(pgxEnabled()&&worldIncidentEnabled())for(const packet of PGX_WORLD_EVENTS.filter(packet=>known(p,packet))){
    const head=pgxPackets().find(h=>packet.meta.eligibleInstitutions.includes(h.institution.id)&&p.loc===h.institution.departments.office);if(!head)continue;
    const sources=reportEvidence(p,head.institution.id),source=head.institution.id===packet.template.scope.id?sources.find(f=>!loadExtension(pgxWorldId(),p.id,'incident_report',reportKey(packet.template.id,f))):undefined;if(!sources.length)continue;const access=pgxPermissionContext(p,now),quotaSource=sources[0]!;
    if(access&&!resolvePgxAccess(access,head.institution.id,'commission',packet.template.id+'_quota').allowed)result.push({key:packet.template.id+'_authorize',kind:'incident',title:packet.template.title+'合作配额',summary:'凭本人真实合作履历核验，可从本机构可用贡献交付配额。',state:'ready',stateText:'待核验',detailLines:['每次实际交付扣除本机构 1 可用贡献；其他机构不代扣。'],actions:[action({version:1,kind:'incident',op:'authorize',expectedRevision:loadIdentity(pgxWorldId(),p.id,head.institution.id)?.revision??0,templateId:packet.template.id,incidentId:null,sourceReceiptId:quotaSource.sourceReceiptId,contributionKind:null,institutionId:head.institution.id},'authorize_'+packet.template.id,'核验本人合作配额')],clock:null,sourceReceiptId:quotaSource.sourceReceiptId});if(!source)continue;
    result.push({key:packet.template.id+'_report',kind:'incident',title:packet.template.title,summary:'经办处可核验本人行历后公开地区报告。',state:'ready',stateText:'可提交报告',detailLines:['报告不会立即开事件；统一调度仍受全服每日一件和同时一件限制。'],actions:[action({version:1,kind:'incident',op:'report',expectedRevision:loadIdentity(pgxWorldId(),p.id,head.institution.id)?.revision??0,templateId:packet.template.id,incidentId:null,sourceReceiptId:source.sourceReceiptId,contributionKind:null,institutionId:head.institution.id},'report_'+packet.template.id,'公开提交地区报告')],clock:null,sourceReceiptId:source.sourceReceiptId});
  }
  for(const id of loadIncidentBook().ids){const l=loadIncidentLedger(id);if(!l?.pgxPolicy||l.pgxPolicy.worldId!==pgxWorldId())continue;const packet=packetOf(l);if(!known(p,packet))continue;
    const i=l.record.incident,actions:PgxActionView[]=[],base={version:1 as const,kind:'incident' as const,expectedRevision:i.revision,templateId:i.templateId,incidentId:id,sourceReceiptId:null,contributionKind:null,institutionId:null};
    if(i.status==='settled'){
      if(l.settlement?.rewards[p.id]&&!l.settlement.claims[p.id])actions.push(action({...base,op:'claim'},id+'_claim','领取本次功勋'));
      if(pgxEnabled()&&worldIncidentEnabled()&&p.loc===packet.aftermath.locationId&&l.contributions.some(c=>c.actorId===p.id)&&!findReceiptByBusinessKey(pgxWorldId(),p.id,'pgx_incident_after_'+id))actions.push(action({...base,op:'aftermath'},id+'_aftermath','现场查访余波',['消耗 '+packet.aftermath.cost.stamina+' 精力；只登记本人本次新的查访。']));
    }else if(pgxEnabled()&&worldIncidentEnabled()&&i.phase!=='rumor'&&i.phase!=='settlement')for(const o of packet.objectives.filter(o=>o.phase===i.phase)){
      const duties=['confirm','clear','quota'].includes(o.kind),head=duties?pgxPackets().find(h=>packet.duties.find(d=>d.institutionId===h.institution.id)?.paths.some(path=>path.kind===o.kind&&path.phase===i.phase&&h.institution.departments[path.department]===p.loc)):undefined;
      if(duties?!head:p.loc!==o.locationId)continue;
      if(o.kind==='quota'&&(!pgxPermissionContext(p,now)||!resolvePgxAccess(pgxPermissionContext(p,now)!,head!.institution.id,'commission',packet.template.id+'_quota').allowed))continue;
      const org=head?.institution.id??base.institutionId,source=objectiveProofSource(p,l,o.kind);
      if(['investigate','confirm','clear','combat'].includes(o.kind)&&!source)continue;
      actions.push(action({...base,op:'contribute',institutionId:org,contributionKind:o.kind,sourceReceiptId:source?.id??null},id+'_'+o.kind,({investigate:'登记现场调查',confirm:'由职责人核实线索',clear:'登记现场清障',donate:'交付现场物资',repair:'交付修复物资',quota:'交付本机构配额',combat:'登记本人实战',relief:'交付救治物资'})[o.kind],[...o.cost.items.map(i=>i.itemKey+' × '+i.n),...(o.kind==='quota'?['本机构可用贡献 1']:[])]));
    }
    result.push({key:id,kind:'incident',title:packet.template.title,summary:i.status==='settled'?packet.template.lines.outcome[i.outcome!].public:packet.template.lines.enter[i.phase as Exclude<typeof i.phase,'settlement'>]?.public??'按实际进展办理。',state:i.status==='settled'?'completed':'in_progress',stateText:i.status==='settled'?'已收场':INCIDENT_PHASE_NAMES[i.phase],detailLines:[packet.recovery.ordinary,...(i.phase!=='rumor'&&i.phase!=='settlement'?[(()=>{const tally=tallyPhase(packet.template,id,i.phase as 'investigation',l.record.windows[i.phase]!.openedAt,i.phaseDeadlineUtc!,l.contributions);return '本阶段公共进度 '+tally.points+' / '+packet.template.phases[i.phase as 'investigation'].target+'；本人 '+(tally.byActor['player:'+p.id]??0)+' 点。';})()]:[])],actions,clock:i.phaseDeadlineUtc?{basis:'utc',label:'真实时间截止',remainingText:new Date(i.phaseDeadlineUtc).toISOString(),frozen:false}:null,sourceReceiptId:null});
  }return result;
}

export function commitPgxOrdinaryRecovery(tx:TransactionContext,w:WorldState,p:Player,org:string,businessKey:string):void{
 const wf=parsePgxWorkflows(p.flags.pgxWorkflows,pgxWorldId(),p.id),receipt=findReceiptByBusinessKey(pgxWorldId(),p.id,businessKey);
 if(!wf.ok||!receipt||receipt.targetId!==org||!Object.values(wf.value.institutions[org]?.jobs??{}).some(j=>j.kind==='commission'&&j.status==='settled'&&businessKey===`commission/${j.id}/settle`))return;
 for(const packet of PGX_WORLD_EVENTS.filter(packet=>packet.template.scope.id===org)){
  const damaged=['partial','failure'].some(key=>packet.template.consequences[key as 'partial'].facts.some(id=>w.storedFacts?.[id]?.truth));
  if(damaged&&!w.storedFacts?.[packet.template.id+'_recovering']?.truth){recordPgxPublicFact(tx,packet.template.id+'_recovering',w.tick);Object.assign(w.storedFacts??={},{[packet.template.id+'_recovering']:{truth:true,since:w.tick}});}
 }
}

/** A passed node from the authenticated original AdvancedRealm reducer is actual combat evidence. */
export function commitWorldDungeonEvidence(tx:TransactionContext,p:Player,w:WorldState,before:import('../../domain/secret-realm/advanced-types.ts').AdvancedRealmRun,after:import('../../domain/secret-realm/advanced-types.ts').AdvancedRealmRun,now:number,emit:(events:readonly GameEvent[])=>readonly number[]):void{
 if(!pgxEnabled()||!worldIncidentEnabled()||!before.battle)return;const node=before.snapshot.definition.nodes[before.at];
 if(node?.kind!=='battle'||before.snapshot.ownerId!==p.id||before.snapshot.worldId!==pgxWorldId()||after.operations.length!==before.operations.length+1||!after.receipts.some(r=>r.nodeId===node.id&&r.result==='passed')||before.receipts.some(r=>r.nodeId===node.id))return;
 const ledgers=activeObjectiveLedgers(p,before.snapshot.definition.entryLoc).filter(l=>packetOf(l).objectives.some(o=>o.phase===l.record.incident.phase&&o.kind==='combat'&&o.locationId===before.snapshot.definition.entryLoc&&o.battle?.enemyId===node.enemy.templateId&&o.battle.profileSource===node.enemy.profileSource));if(!ledgers.length)return;
 const event:GameEvent={t:'unit_died',text:'你在真实试炼中战胜了'+node.enemy.unit.name+'，本次交手可按现场记录核验。',actor:p.id,loc:before.snapshot.definition.entryLoc,audience:'self',pgxBattle:{templateId:node.enemy.templateId,profileSource:node.enemy.profileSource,stage:{version:1,realmId:node.enemy.stage.realm,layer:node.enemy.stage.layer},outcome:'won'}};
 const ids=emit([event]);if(!ids.length)throw Error('source_event_missing');for(const l of ledgers)saveObjectiveProof(tx,p,l,'pgx_world_dungeon_proof_'+String(ids[0]).padStart(12,'0'),now,ids,['combat'],{enemyId:node.enemy.templateId,profileSource:node.enemy.profileSource});
}
