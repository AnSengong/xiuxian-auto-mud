/** PGX-SECT-TASKS-01. Exact grants, per-world-day reservations and own-instance settlement. */
import type { PgxIdentityRequest } from './sect-affiliation.ts';
import { resolvePgxAccess } from './sect-permissions.ts';
import { parsePgxWorkflows, pgxBeginJob, pgxCompletedJob, pgxGuard, pgxPaidWorkflow, pgxPlan, pgxProviderPresent, pgxRecordCommission, pgxRewardJob, pgxSettleJob, pgxStageMeets,
  type PgxHeadPacket, type PgxInstitutionContext, type PgxPlanResult } from './sect-referral.ts';

export function planSectCooperation(ctx:PgxInstitutionContext,head:PgxHeadPacket,request:PgxIdentityRequest):PgxPlanResult {
  try {
    const guard=pgxGuard(ctx,head,request,request.operation==='commission_settle'&&!!pgxPaidWorkflow(ctx,head,request.resourceId));if(guard)return guard;
    if(ctx.busy)return {ok:false,code:'busy'};
    if(request.operation!=='commission_begin'&&request.operation!=='commission_settle')return {ok:false,code:'unsupported_operation'};
    const wf=parsePgxWorkflows(ctx.workflows,ctx.worldId,ctx.ownerId);if(!wf.ok)return {ok:false,code:wf.reason};
    const existing=request.operation==='commission_settle'?Object.values(wf.value.institutions[head.institution.id]?.jobs??{}).find(j=>j.id===request.resourceId):undefined;
    const def=head.commissions.find(d=>d.id===(existing?.definitionId??request.resourceId));if(!def)return {ok:false,code:'unknown_commission'};
    if(!pgxStageMeets(ctx.stage,def.minStage))return {ok:false,code:'stage_required'};
    if(!pgxProviderPresent(ctx,head,def.provider))return {ok:false,code:'provider_unavailable'};
    if(!resolvePgxAccess(ctx.access,head.institution.id,'commission',def.id).allowed)return {ok:false,code:'permission_required'};
    if(def.id===head.firstCommissionId&&ctx.storyRun?.state!=='admitted')return {ok:false,code:'story_required'};
    const plan=pgxPlan(ctx,head,`commission/${ctx.ownerId}/${def.id}/${request.operation}`,'');plan.contentIds=[head.institution.id,def.id];
    if(request.operation==='commission_begin'){
      if(!def.available)return {ok:false,code:'commission_unavailable'};
      const job=pgxBeginJob(plan,ctx,def,request.choiceId);if(!job)return {ok:false,code:'cost_or_quota_or_occupied'};
      plan.businessKey=`commission/${job.id}/begin`;plan.text=def.name+'已登记，奖励选项与本日配额已锁定。请完成本人现场记录后回报。';return {ok:true,plan};
    }
    const job=pgxCompletedJob(ctx,head,def,request.sourceReceiptId);if(!job||job.id!==request.resourceId)return {ok:false,code:'objective_receipt_required'};
    plan.businessKey=`commission/${job.id}/settle`;pgxSettleJob(plan,job);pgxRewardJob(plan,ctx,def,job);
    if(def.id===head.firstCommissionId)pgxRecordCommission(plan,ctx,head,job);
    plan.text=def.name+'已据本人现场记录结清，物资与贡献只记入本机构账目。';return {ok:true,plan};
  }catch(e){return {ok:false,code:e instanceof Error?e.message:'invalid_plan'};}
}
