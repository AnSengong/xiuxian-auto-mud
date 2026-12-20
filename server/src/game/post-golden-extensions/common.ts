import type {Player,Action} from '../../domain/types.ts';
import type {TransactionContext} from '../../db/driver.ts';
import type {PgxReceipt} from '../../domain/sect-affiliation.ts';
import {commitPgxPlan,loadIdentity,loadAccount,pgxRequestDigest,pgxStoryFactId,type PgxStoryFact,type PgxCommitEffects} from '../../db/repositories/sect-affiliation-repo.ts';
import {pgxWorldId,pgxReceiptId} from '../post-golden-runtime.ts';
export function extensionFact(p:Player,institutionId:string,kind:PgxStoryFact['kind'],subjectId:string,requestId:string,now:number,payload:PgxStoryFact['payload']):PgxStoryFact{
  const f={version:1 as const,id:'',worldId:pgxWorldId(),ownerId:p.id,institutionId,kind,subjectId,sourceReceiptId:pgxReceiptId(p,requestId),createdAtUtc:now,audience:'self' as const,payload};f.id=pgxStoryFactId(f);return f;
}
export function commitExtensionReceipt(tx:TransactionContext,p:Player,institutionId:string,action:Action,now:number,eventIds:readonly number[],facts:readonly PgxStoryFact[]=[],extra?:Partial<PgxCommitEffects>):PgxReceipt{
  const request=action.pgx!,worldId=pgxWorldId(),identity=loadIdentity(worldId,p.id,institutionId),effects:PgxCommitEffects={grants:[],entries:[],storyRuns:[],facts,...extra};
  const effectRefs:PgxReceipt['effectRefs']=[...effects.facts.map(f=>({kind:'story_fact' as const,id:f.id})),...effects.grants.map(g=>({kind:'grant' as const,id:g.grant.id})),...effects.entries.map(e=>({kind:'account' as const,id:e.id}))];
  const digest=pgxRequestDigest(action),receipt:PgxReceipt={version:1,id:pgxReceiptId(p,request.requestId),worldId,ownerId:p.id,kind:'identity',targetId:institutionId,requestId:request.requestId,requestDigest:digest,revisionBefore:identity?.revision??0,revisionAfter:(identity?.revision??0)+1,businessKey:'pgxe_'+pgxReceiptId(p,request.requestId),committedAtUtc:now,worldEventIds:eventIds,effectRefs};
  return commitPgxPlan(tx,[{institutionId,identity:identity?.revision??null,...(effects.entries.length?{account:loadAccount(worldId,p.id,institutionId)?.revision??null}:{})}],{version:1,worldId,ownerId:p.id,requestId:request.requestId,digest,aggregateInstitutionId:institutionId},receipt,effects).receipt;
}
