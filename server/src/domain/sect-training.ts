/** PGX-TRAINING-01. Paid, persisted courses; books are awarded once and never learned implicitly. */
import { parsePgxReceipt, type PgxIdentityRequest, type PgxReceipt } from './sect-affiliation.ts';
import type { AdvancedArt } from './arts.ts';
import { planManualReissue } from './advanced-training.ts';
import { parseCultivationStage } from './cultivation/stage.ts';
import { resolvePgxAccess } from './sect-permissions.ts';
import { parsePgxWorkflows, pgxBeginJob, pgxCompletedJob, pgxGuard, pgxHasReceipt, pgxPaidWorkflow, pgxPlan, pgxProviderPresent, pgxRewardJob, pgxSettleJob, pgxStageMeets,
  type PgxHeadPacket, type PgxInstitutionContext, type PgxPlanResult } from './sect-referral.ts';

/** Frozen recovery fee, shared by the rule and server-authored DTO. */
export const PGX_MANUAL_REISSUE_COST=20;
/** Repository settlement + registered course/book/art mapping + server-owned learned IDs. Never action input. */
export interface PgxManualReissueEvidence { receipt:PgxReceipt; art:AdvancedArt; learnedArts:readonly string[] }

function planReissue(ctx:PgxInstitutionContext,head:PgxHeadPacket,request:PgxIdentityRequest,evidence?:PgxManualReissueEvidence):PgxPlanResult {
  if(!evidence||request.choiceId!==null||!request.sourceReceiptId)return {ok:false,code:'invalid_source_receipt'};
  const fields=Object.getOwnPropertyDescriptors(evidence);
  if(Reflect.ownKeys(evidence).length!==3||!['receipt','art','learnedArts'].every(k=>fields[k]&&'value'in fields[k]!))return {ok:false,code:'invalid_source_receipt'};
  const read=parsePgxReceipt(fields.receipt!.value),wf=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);
  if(!read.ok||!wf.ok)return {ok:false,code:'invalid_source_receipt'};
  const receipt=read.value,def=head.courses.find(d=>d.id===request.resourceId),job=def&&wf.value.institutions[head.institution.id]?.jobs[def.id];
  if(!def||def.kind!=='course'||!job||job.kind!=='course'||job.status!=='settled'||job.definitionVersion!==head.definitionVersion
    ||job.progress.length!==job.objectives.length||!job.completionReceiptId
    ||!pgxHasReceipt(ctx,job.sourceReceiptId)||!pgxHasReceipt(ctx,job.completionReceiptId)||!job.progress.every(p=>pgxHasReceipt(ctx,p.receiptId))
    ||!pgxHasReceipt(ctx,receipt.id)||receipt.id!==request.sourceReceiptId||receipt.id===ctx.receiptId
    ||receipt.id===job.sourceReceiptId||receipt.id===job.completionReceiptId
    ||receipt.worldId!==ctx.worldId||receipt.ownerId!==ctx.ownerId||receipt.kind!=='identity'||receipt.targetId!==head.institution.id
    ||receipt.businessKey!==`course/${job.id}/complete`||receipt.revisionAfter!==job.revision||receipt.revisionAfter>(ctx.identity?.revision??0)
    ||receipt.committedAtUtc<job.createdAtUtc||receipt.committedAtUtc>ctx.nowUtc||receipt.worldEventIds.length===0
    ||!(job.cost.stones>0||job.cost.contribution>0||job.cost.stamina>0||job.cost.items.length>0))return {ok:false,code:'invalid_source_receipt'};
  // OFF recovery starts only after the original paid course and every source have been verified.
  const guard=pgxGuard(ctx,head,request,true);if(guard)return guard;
  if(!pgxStageMeets(ctx.stage,def.minStage))return {ok:false,code:'stage_required'};
  if(!pgxProviderPresent(ctx,head,def.provider))return {ok:false,code:'provider_unavailable'};
  if(!resolvePgxAccess(ctx.access,head.institution.id,'study',def.id).allowed)return {ok:false,code:'permission_required'};
  const art=fields.art!.value,learnedArts=fields.learnedArts!.value;
  if(!art||art.institutionId!==head.institution.id||!art.id||!art.bookId||!art.itemKey||art.gongfa?.key!==art.id
    ||art.gongfa.source!=='manual'||art.gongfa.book!==art.itemKey||def.rewardChoices.length!==0
    ||def.rewards.length!==1||def.rewards[0]!.itemKey!==art.itemKey||def.rewards[0]!.count!==1)return {ok:false,code:'invalid_manual_mapping'};
  if(!Array.isArray(learnedArts)||Reflect.ownKeys(learnedArts).length!==learnedArts.length+1)return {ok:false,code:'invalid_learned_arts'};
  const arts=Object.getOwnPropertyDescriptors(learnedArts);
  for(let i=0;i<learnedArts.length;i++)if(!arts[i]||!('value'in arts[i]!)||typeof arts[i]!.value!=='string')return {ok:false,code:'invalid_learned_arts'};
  const stage=parseCultivationStage(ctx.stage);if(!stage)return {ok:false,code:'stage_required'};
  const reissue=planManualReissue({art,access:ctx.access,player:{id:ctx.ownerId,realm:9,cultivation:stage,arts:learnedArts},
    receipt:{id:receipt.id,worldId:ctx.worldId,ownerId:ctx.ownerId,institutionId:head.institution.id,courseId:def.id,courseVersion:String(job.definitionVersion),artId:art.id,bookId:art.bookId,status:'completed'},
    manualCount:Object.hasOwn(ctx.items,art.itemKey)?ctx.items[art.itemKey]!:0,atOriginalIssuer:true,fee:PGX_MANUAL_REISSUE_COST,stones:ctx.stones});
  if(!reissue.ok)return reissue;
  const plan=pgxPlan(ctx,head,`reissue/${job.id}/${ctx.identity!.revision}`,`${art.itemKey}已按原结业凭据补领一册，收取${PGX_MANUAL_REISSUE_COST}灵石抄录费。`);
  plan.contentIds=[head.institution.id,def.id];
  plan.resourceDelta={stones:-reissue.stones,stamina:0,items:[{itemKey:reissue.itemKey,delta:1}]};
  return {ok:true,plan};
}

export function planSectTraining(ctx:PgxInstitutionContext,head:PgxHeadPacket,request:PgxIdentityRequest,evidence?:PgxManualReissueEvidence):PgxPlanResult {
  try {
    if(request.operation==='study_reissue')return planReissue(ctx,head,request,evidence);
    const guard=pgxGuard(ctx,head,request,request.operation==='study_complete'&&!!pgxPaidWorkflow(ctx,head,request.resourceId));if(guard)return guard;
    if(ctx.busy)return {ok:false,code:'busy'};
    if(request.operation!=='study_begin'&&request.operation!=='study_complete')return {ok:false,code:'unsupported_operation'};
    const def=head.courses.find(d=>d.id===request.resourceId);if(!def)return {ok:false,code:'unknown_course'};
    if(!pgxStageMeets(ctx.stage,def.minStage))return {ok:false,code:'stage_required'};
    if(!pgxProviderPresent(ctx,head,def.provider))return {ok:false,code:'provider_unavailable'};
    if(!resolvePgxAccess(ctx.access,head.institution.id,'study',def.id).allowed)return {ok:false,code:'permission_required'};
    const plan=pgxPlan(ctx,head,`course/${ctx.ownerId}/${def.id}/${request.operation}`,'');plan.contentIds=[head.institution.id,def.id];
    if(request.operation==='study_begin'){
      if(!def.available)return {ok:false,code:'course_unavailable'};
      const job=pgxBeginJob(plan,ctx,def,null);if(!job)return {ok:false,code:'cost_or_occupied_or_completed'};
      plan.businessKey=`course/${job.id}/begin`;plan.text=def.name+'已经报名，费用与课题已锁定。请完成本人实地课题，再回来核验。';return {ok:true,plan};
    }
    const job=pgxCompletedJob(ctx,head,def,request.sourceReceiptId);if(!job)return {ok:false,code:'objective_receipt_required'};
    plan.businessKey=`course/${job.id}/complete`;pgxSettleJob(plan,job);pgxRewardJob(plan,ctx,def,job);
    plan.text=def.rewards.length?def.name+'已核验，典籍已交付；还需亲自参悟才能学会。':def.name+'已核验，研习凭据已保留。';return {ok:true,plan};
  }catch(e){return {ok:false,code:e instanceof Error?e.message:'invalid_plan'};}
}
