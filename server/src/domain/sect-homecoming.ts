/** PGX-RETURN-01. Pure homecoming decisions; all effects belong to the caller's original world transaction. */
import type {GameEvent} from './types.ts';
import type {PgxReceipt,PgxIdentityRequest} from './sect-affiliation.ts';
import type {PgxStoryFact} from '../db/repositories/sect-affiliation-repo.ts';
import {parsePgxReceipt} from './sect-affiliation.ts';
import {resolvePgxAccess} from './sect-permissions.ts';
import {pgxGuard,pgxPlan,pgxHasReceipt,pgxStableId,parsePgxWorkflows,type PgxHeadPacket,type PgxInstitutionContext,type PgxInstitutionPlan,type PgxWorkflowJob} from './sect-referral.ts';
import {PGX_HOMECOMING_POLICY,PGX_HOMECOMING_CHOICES,PGX_HOMECOMING_OPTIONS,PGX_HOMECOMING_STATUS_TEXT,homecomingPhase,homecomingText,
  type PgxHomecomingChoice,type PgxHomecomingPhase,type HomecomingSpeaker,type HomecomingBasis} from './data/post-golden/homecoming.ts';

/** Authenticated complete institution facts and their Repository-verified receipts. Never accepted from Action payload. */
export interface PgxHomecomingEvidence {
  version:1;worldId:string;ownerId:string;institutionId:string;identityRevision:number;capturedAtUtc:number;
  receipts:readonly PgxReceipt[];facts:readonly PgxStoryFact[];
}
export interface PgxHomecomingPlan extends PgxInstitutionPlan {
  relationNotes:readonly {npcId:string;note:NonNullable<GameEvent['relationNote']>}[];
}
export type PgxHomecomingResult={ok:true;plan:PgxHomecomingPlan}|{ok:false;code:string};
export interface PgxHomecomingAction {choiceId:PgxHomecomingChoice;sourceReceiptId:string;label:string;consequenceLines:readonly string[]}
export interface PgxHomecomingView {
  version:1;state:keyof typeof PGX_HOMECOMING_STATUS_TEXT;text:string;actions:readonly PgxHomecomingAction[];
  records:readonly {phase:PgxHomecomingPhase;choice:PgxHomecomingChoice;sourceReceiptId:string;basisReceiptId:string}[];
  reason:string|null;
}
type HomeFact=PgxStoryFact&{kind:'homecoming_recorded';payload:{phase:PgxHomecomingPhase;choice:PgxHomecomingChoice;basisReceiptId:string;basisFactId:string|null;npcId:string;policyVersion:typeof PGX_HOMECOMING_POLICY}};
interface ReadEvidence {receipts:Map<string,PgxReceipt>;facts:readonly PgxStoryFact[];history:Map<PgxHomecomingPhase,HomeFact>}
interface Basis {kind:HomecomingBasis;receipt:PgxReceipt;fact:PgxStoryFact|null;job:PgxWorkflowJob|null;begin:PgxReceipt|null}
function insist(condition:unknown,code:string):asserts condition {if(!condition)throw Error(code);}
function object(raw:unknown,keys:readonly string[]):Record<string,unknown> {
  insist(raw&&typeof raw==='object'&&!Array.isArray(raw),'invalid_evidence');
  const proto=Object.getPrototypeOf(raw),d=Object.getOwnPropertyDescriptors(raw),names=Reflect.ownKeys(raw);
  insist((proto===Object.prototype||proto===null)&&names.length===keys.length&&names.every(k=>typeof k==='string'&&keys.includes(k)),'invalid_evidence');
  const out:Record<string,unknown>={};for(const k of keys){const f=d[k];insist(f&&'value'in f&&f.enumerable,'invalid_evidence');out[k]=f.value;}return out;
}
function array(raw:unknown):unknown[] {
  insist(Array.isArray(raw)&&Object.getPrototypeOf(raw)===Array.prototype,'invalid_evidence');
  const descriptors=Object.getOwnPropertyDescriptors(raw);insist(Reflect.ownKeys(raw).length===raw.length+1,'invalid_evidence');
  return Array.from({length:raw.length},(_,i)=>{const d=descriptors[String(i)];insist(d&&'value'in d&&d.enumerable,'invalid_evidence');return d.value;});
}
const id=(raw:unknown):raw is string=>typeof raw==='string'&&/^[\p{L}\p{N}_:.\-/《》·（）() ]{1,192}$/u.test(raw)&&!['__proto__','prototype','constructor'].includes(raw);
const uint=(raw:unknown):raw is number=>typeof raw==='number'&&Number.isSafeInteger(raw)&&raw>=0;
function factId(f:Pick<PgxStoryFact,'worldId'|'ownerId'|'kind'|'subjectId'|'sourceReceiptId'>):string{return pgxStableId('pgxf_',[f.worldId,f.ownerId,f.kind,f.subjectId,f.sourceReceiptId]);}
function readEvidence(ctx:PgxInstitutionContext,head:PgxHeadPacket,raw:unknown):ReadEvidence {
  const e=object(raw,['version','worldId','ownerId','institutionId','identityRevision','capturedAtUtc','receipts','facts']);
  insist(e.version===1&&e.worldId===ctx.worldId&&e.ownerId===ctx.ownerId&&e.institutionId===head.institution.id,'invalid_evidence');
  insist(e.identityRevision===(ctx.identity?.revision??0)&&e.capturedAtUtc===ctx.nowUtc,'stale_evidence');
  const receipts=new Map<string,PgxReceipt>();
  for(const rawReceipt of array(e.receipts)){
    const parsed=parsePgxReceipt(rawReceipt);insist(parsed.ok,'invalid_source');const receipt=parsed.value;
    insist(receipt.worldId===ctx.worldId&&receipt.ownerId===ctx.ownerId&&!receipts.has(receipt.id),'invalid_source');
    insist(receipt.committedAtUtc<=ctx.nowUtc,'source_from_future');
    if(receipt.kind==='identity')insist(receipt.targetId===head.institution.id&&receipt.revisionAfter<=(ctx.identity?.revision??0),'invalid_source');
    receipts.set(receipt.id,receipt);
  }
  const facts:PgxStoryFact[]=[],history=new Map<PgxHomecomingPhase,HomeFact>(),seen=new Set<string>();
  for(const rawFact of array(e.facts)){
    const f=object(rawFact,['version','id','worldId','ownerId','kind','subjectId','institutionId','sourceReceiptId','createdAtUtc','audience','payload']);
    insist(f.version===1&&f.worldId===ctx.worldId&&f.ownerId===ctx.ownerId&&f.institutionId===head.institution.id&&f.audience==='self','invalid_fact');
    insist(['id','kind','subjectId','sourceReceiptId'].every(k=>id(f[k]))&&uint(f.createdAtUtc)&&f.createdAtUtc<=ctx.nowUtc,'invalid_fact');
    const candidate=f as unknown as PgxStoryFact;insist(f.id===factId(candidate)&&!seen.has(candidate.id),'invalid_fact');seen.add(candidate.id);
    if(f.kind==='homecoming_recorded'){
      const p=object(f.payload,['phase','choice','basisReceiptId','basisFactId','npcId','policyVersion']);
      insist(typeof p.choice==='string'&&PGX_HOMECOMING_CHOICES.includes(p.choice as PgxHomecomingChoice)&&p.phase===homecomingPhase(p.choice as PgxHomecomingChoice),'invalid_homecoming');
      insist(p.policyVersion===PGX_HOMECOMING_POLICY&&id(p.basisReceiptId)&&(p.basisFactId===null||id(p.basisFactId))&&id(p.npcId),'invalid_homecoming');
      insist(f.subjectId===ctx.storyRun?.id&&!history.has(p.phase as PgxHomecomingPhase),'homecoming_conflict');
      history.set(p.phase as PgxHomecomingPhase,candidate as HomeFact);
    }
    facts.push(candidate);
  }
  const out={receipts,facts,history};
  for(const fact of history.values()){
    const source=sourceReceipt(ctx,head,out,fact.sourceReceiptId);insist(source.kind==='identity'&&source.businessKey===homecomingBusinessKey(ctx,head,fact.payload.phase),'invalid_homecoming');
    insist(fact.createdAtUtc===source.committedAtUtc&&source.effectRefs.some(r=>r.kind==='story_fact'&&r.id===fact.id),'invalid_homecoming');
    const basis=sourceReceipt(ctx,head,out,fact.payload.basisReceiptId);insist(basis.id!==source.id&&basis.committedAtUtc<=source.committedAtUtc,'invalid_homecoming');
    if(fact.payload.basisFactId!==null){const own=facts.find(f=>f.id===fact.payload.basisFactId);insist(own&&own.sourceReceiptId===basis.id&&basis.effectRefs.some(r=>r.kind==='story_fact'&&r.id===own.id),'invalid_homecoming');}
  }
  const choice=history.get('choice'),resolved=history.get('resolved');
  if(resolved){insist(choice?.payload.choice==='reserve','invalid_homecoming');const start=receipts.get(choice.sourceReceiptId)!,end=receipts.get(resolved.sourceReceiptId)!;
    insist(end.revisionBefore>=start.revisionAfter,'invalid_homecoming');
    if(resolved.payload.choice==='close')insist(resolved.payload.basisReceiptId===choice.sourceReceiptId&&resolved.payload.basisFactId===choice.id,'invalid_homecoming');
  }
  return out;
}
function sourceReceipt(ctx:PgxInstitutionContext,head:PgxHeadPacket,e:ReadEvidence,receiptId:string):PgxReceipt {
  const source=e.receipts.get(receiptId);insist(source&&pgxHasReceipt(ctx,receiptId)&&source.worldEventIds.length>0,'source_invalid');
  insist(source.kind==='competition'||source.targetId===head.institution.id,'source_invalid');return source;
}
function sourceFact(ctx:PgxInstitutionContext,head:PgxHeadPacket,e:ReadEvidence,kind:PgxStoryFact['kind'],receiptId:string,subjectId:string):PgxStoryFact {
  const source=sourceReceipt(ctx,head,e,receiptId),matches=e.facts.filter(f=>f.kind===kind&&f.sourceReceiptId===receiptId&&f.subjectId===subjectId);
  insist(matches.length===1&&matches[0]!.createdAtUtc===source.committedAtUtc&&source.effectRefs.some(r=>r.kind==='story_fact'&&r.id===matches[0]!.id),'source_fact_required');return matches[0]!;
}
function basisFor(ctx:PgxInstitutionContext,head:PgxHeadPacket,e:ReadEvidence,receiptId:string):Basis {
  const receipt=sourceReceipt(ctx,head,e,receiptId),parsed=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);insist(parsed.ok,'invalid_workflow');
  for(const job of Object.values(parsed.value.institutions[head.institution.id]?.jobs??{})){
    if(job.status!=='settled'||(job.kind!=='course'&&job.kind!=='commission'))continue;
    const key=job.kind==='course'?`course/${job.id}/complete`:`commission/${job.id}/settle`;
    if(receipt.kind!=='identity'||receipt.businessKey!==key)continue;
    const begin=sourceReceipt(ctx,head,e,job.sourceReceiptId),completion=job.completionReceiptId&&sourceReceipt(ctx,head,e,job.completionReceiptId);
    insist(begin.businessKey===`${job.kind}/${job.id}/begin`&&completion&&begin.revisionAfter<=completion.revisionBefore&&completion.revisionAfter<=receipt.revisionBefore,'source_order_invalid');
    insist(job.progress.length===job.objectives.length&&job.progress.at(-1)?.receiptId===completion.id,'source_order_invalid');
    const fact=e.facts.find(f=>f.kind==='commission_completed'&&f.subjectId===job.id&&f.sourceReceiptId===receipt.id)??null;
    if(fact){const p=object(fact.payload,['programId','outcome']);insist(p.outcome==='success'&&p.programId===head.studyProgramId&&receipt.effectRefs.some(r=>r.kind==='story_fact'&&r.id===fact.id),'source_fact_required');}
    return {kind:job.kind,receipt,fact,job,begin};
  }
  if(receipt.kind==='competition'){
    const matches=e.facts.filter(f=>f.kind==='competition_result'&&f.sourceReceiptId===receipt.id);insist(matches.length===1,'source_fact_required');const fact=matches[0]!,p=object(fact.payload,['competitionId','representingSectId','result']);
    insist(id(p.competitionId)&&(p.representingSectId===null||p.representingSectId===ctx.storyRun?.originSectId)&&['participant','advanced','winner'].includes(p.result as string),'source_fact_required');
    insist(receipt.targetId===p.competitionId&&receipt.effectRefs.some(r=>r.kind==='story_fact'&&r.id===fact.id),'source_fact_required');
    return {kind:'competition',receipt,fact,job:null,begin:null};
  }
  throw Error('completed_history_required');
}
function provider(ctx:PgxInstitutionContext,head:PgxHeadPacket):{npcId:string;kind:HomecomingSpeaker} {
  const run=ctx.storyRun!;
  if(run.originSectId!==null){
    insist(ctx.formalSectId===run.originSectId&&run.originSectId===head.originSectId,'origin_mismatch');
    if(ctx.mentor?.effective&&ctx.mentor.id===run.mentorContractId&&ctx.mentor.sectId===run.originSectId&&ctx.presentNpcIds.includes(ctx.mentor.npcId))return {npcId:ctx.mentor.npcId,kind:'mentor'};
    if(ctx.originProvider&&ctx.locationId===ctx.originProvider.locationId&&ctx.presentNpcIds.includes(ctx.originProvider.npcId))return {npcId:ctx.originProvider.npcId,kind:'officer'};
    insist(ctx.publicReferralAllowed,'provider_unavailable');
  }
  insist(ctx.locationId===head.publicProvider.locationId&&ctx.presentNpcIds.includes(head.publicProvider.npcId),'provider_unavailable');return {npcId:head.publicProvider.npcId,kind:'public'};
}
export function homecomingBusinessKey(ctx:Pick<PgxInstitutionContext,'worldId'|'ownerId'|'storyRun'>,head:PgxHeadPacket,phase:PgxHomecomingPhase):string {
  return `homecoming/${pgxStableId('pgxhc_',[ctx.worldId,ctx.ownerId,head.institution.id,ctx.storyRun?.id])}/${phase}`;
}
export function planSectHomecoming(ctx:PgxInstitutionContext,head:PgxHeadPacket,request:PgxIdentityRequest,evidence:PgxHomecomingEvidence):PgxHomecomingResult {
  try{
    const choice=request.choiceId;insist(request.operation==='homecoming'&&typeof choice==='string'&&PGX_HOMECOMING_CHOICES.includes(choice as PgxHomecomingChoice),'invalid_request');
    const action=choice as PgxHomecomingChoice,guard=pgxGuard(ctx,head,request,action!=='sendoff');if(guard&&!guard.ok)return guard;
    const run=ctx.storyRun;insist(run&&request.resourceId===run.id&&request.sourceReceiptId!==null,'story_required');
    const e=readEvidence(ctx,head,evidence),phase=homecomingPhase(action);insist(!e.history.has(phase),'already_committed');
    const at=provider(ctx,head);let basis:Basis;
    if(action==='sendoff'){
      insist(run.state==='referred'&&request.sourceReceiptId===run.referralReceiptId,'wrong_story_step');
      const source=sourceReceipt(ctx,head,e,request.sourceReceiptId),fact=sourceFact(ctx,head,e,'referral_earned',source.id,run.id),p=object(fact.payload,['entry','originSectId']);
      insist(source.kind==='identity'&&p.entry===run.entry&&p.originSectId===run.originSectId,'source_fact_required');
      insist(resolvePgxAccess(ctx.access,head.institution.id,'enter',head.gateId).allowed,'permission_required');basis={kind:'referral',receipt:source,fact,job:null,begin:null};
    }else{
      insist(run.state==='returned'&&run.returnReceiptId&&run.commissionReceiptId,'return_report_required');
      const returned=sourceFact(ctx,head,e,'branch_returned',run.returnReceiptId,run.id),p=object(returned.payload,['originSectId','commissionReceiptId']);
      insist(p.originSectId===run.originSectId&&p.commissionReceiptId===run.commissionReceiptId,'source_fact_required');
      if(action==='share'||action==='reserve')basis=basisFor(ctx,head,e,request.sourceReceiptId);
      else{
        const prior=e.history.get('choice');insist(prior?.payload.choice==='reserve','disagreement_required');
        const priorReceipt=sourceReceipt(ctx,head,e,prior.sourceReceiptId);
        if(action==='close'){insist(request.sourceReceiptId===prior.sourceReceiptId,'source_invalid');basis={kind:'choice',receipt:priorReceipt,fact:prior,job:null,begin:null};}
        else{basis=basisFor(ctx,head,e,request.sourceReceiptId);insist(basis.kind==='commission'&&basis.begin&&basis.begin.revisionBefore>=priorReceipt.revisionAfter,'new_cooperation_required');}
      }
    }
    const plan=pgxPlan(ctx,head,homecomingBusinessKey(ctx,head,phase),homecomingText(head,action,at.kind,basis.kind));
    const f:HomeFact={version:1,id:'',worldId:ctx.worldId,ownerId:ctx.ownerId,kind:'homecoming_recorded',subjectId:run.id,institutionId:head.institution.id,
      sourceReceiptId:ctx.receiptId,createdAtUtc:ctx.nowUtc,audience:'self',payload:{phase,choice:action,basisReceiptId:basis.receipt.id,basisFactId:basis.fact?.id??null,npcId:at.npcId,policyVersion:PGX_HOMECOMING_POLICY}};f.id=factId(f);
    plan.effects={...plan.effects,facts:[f]};
    return {ok:true,plan:{...plan,relationNotes:[{npcId:at.npcId,note:{dims:{},score:0,what:action==='sendoff'?'他凭已核验的引荐，当面告别。':action==='close'?'他说明暂不继续，结束这次合作议题。':action==='reserve'?'他带来真实履历，说明顾虑并暂缓合作。':action==='reconcile'?'他带来分歧之后新办成的委托记录，重新商议合作。':'他带来真实履历，留下核对底本并商议往来。'}}]}};
  }catch(error){return {ok:false,code:error instanceof Error?error.message:'invalid_homecoming'};}
}

/** UI candidates are validated by the exact same planner; viewing never commits a fact or relationship. */
export function viewSectHomecoming(ctx:PgxInstitutionContext,head:PgxHeadPacket,evidence:PgxHomecomingEvidence):PgxHomecomingView {
  try{
    const guard=pgxGuard(ctx,head,undefined,true);if(guard&&!guard.ok)throw Error(guard.code);
    const e=readEvidence(ctx,head,evidence),run=ctx.storyRun,choice=e.history.get('choice'),resolved=e.history.get('resolved');
    const state:PgxHomecomingView['state']=resolved?.payload.choice==='reconcile'?'reconciled':resolved?'closed':choice?.payload.choice==='share'?'shared':choice?'disputed':!run?'not_started':run.state==='returned'?'awaiting_record':run.state==='referred'?'departing':'travelling';
    const records=[...e.history.values()].map(f=>({phase:f.payload.phase,choice:f.payload.choice,sourceReceiptId:f.sourceReceiptId,basisReceiptId:f.payload.basisReceiptId}));
    // Every candidate uses the same speaker check. Preserve status/records when nobody can handle it here.
    try{provider(ctx,head);}catch{return {version:1,state,text:PGX_HOMECOMING_STATUS_TEXT[state],actions:[],records,reason:null};}
    const candidates:{choiceId:PgxHomecomingChoice;sourceReceiptId:string}[]=[];
    if(run?.referralReceiptId)candidates.push({choiceId:'sendoff',sourceReceiptId:run.referralReceiptId});
    for(const receipt of e.receipts.values())for(const choiceId of ['share','reserve','reconcile'] as const)candidates.push({choiceId,sourceReceiptId:receipt.id});
    if(choice)candidates.push({choiceId:'close',sourceReceiptId:choice.sourceReceiptId});
    const actions:PgxHomecomingAction[]=[];
    for(const candidate of candidates){
      const r=planSectHomecoming(ctx,head,{version:1,kind:'identity',requestId:'pgx_homecoming_view_request',expectedRevision:ctx.identity?.revision??0,institutionId:head.institution.id,
        operation:'homecoming',resourceId:run?.id??null,sourceReceiptId:candidate.sourceReceiptId,choiceId:candidate.choiceId},evidence);
      if(r.ok)actions.push({...candidate,label:PGX_HOMECOMING_OPTIONS[candidate.choiceId].label,consequenceLines:[PGX_HOMECOMING_OPTIONS[candidate.choiceId].consequence]});
    }
    return {version:1,state,text:PGX_HOMECOMING_STATUS_TEXT[state],actions,records,reason:null};
  }catch(error){return {version:1,state:'recovery_only',text:PGX_HOMECOMING_STATUS_TEXT.recovery_only,actions:[],records:[],reason:error instanceof Error?error.message:'invalid_homecoming'};}
}
