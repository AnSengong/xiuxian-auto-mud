/** PGX deterministic commissions. Runtime commits this entire plan with its request receipt. */
import type { PgxIdentityRequest, PgxParseResult, PgxStageReq } from './sect-affiliation.ts';
import { resolveInstitutionDuty } from './sect-affiliation.ts';
import { resolvePgxAccess } from './sect-permissions.ts';
import { parseCultivationStage } from './cultivation/stage.ts';
import { pgxGuard, pgxPay, pgxPlan, pgxStableId, pgxStageMeets, type PgxCost, type PgxHeadPacket, type PgxInstitutionContext, type PgxPlanResult } from './sect-referral.ts';

export interface PgxCraftRecipe {
  version:1; id:string; institutionId:string; kind:'gear'|'recovery'; minStage:PgxStageReq;
  provider:{role:'forger'|'pillVendor';department:'forge'|'pills'};
  cost:PgxCost; materialIds:readonly string[];
  output:{contentId:string|null;itemKey:string;count:1}; rewardPolicyId:string;
}
const key=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,191}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v);
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
function fields(v:unknown,keys:readonly string[]):v is Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const p=Object.getPrototypeOf(v),d=Object.getOwnPropertyDescriptors(v);
  return (p===Object.prototype||p===null)&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>d[k]&&'value'in d[k]!&&d[k]!.enumerable);
}
function list(v:unknown):v is unknown[]{if(!Array.isArray(v)||v.length>16||Reflect.ownKeys(v).length!==v.length+1)return false;const d=Object.getOwnPropertyDescriptors(v);return Array.from({length:v.length},(_,i)=>d[i]&&'value'in d[i]!).every(Boolean);}
/** Author validation is independent of the expansion switch. Permission and stage are checked at execution. */
export function parsePgxCraftRecipe(raw:unknown):PgxParseResult<PgxCraftRecipe>{
  try{
    if(!fields(raw,['version','id','institutionId','kind','minStage','provider','cost','materialIds','output','rewardPolicyId'])||raw.version!==1||!key(raw.id)||!key(raw.institutionId)||!key(raw.rewardPolicyId)||!['gear','recovery'].includes(String(raw.kind)))return{ok:false,reason:'invalid_recipe'};
    if(!fields(raw.minStage,['realm','layer'])||!['golden','nascent','spirit'].includes(String(raw.minStage.realm))||!parseCultivationStage({version:1,realmId:raw.minStage.realm,layer:raw.minStage.layer}))return{ok:false,reason:'invalid_recipe_stage'};
    if(!fields(raw.provider,['role','department'])||(raw.kind==='gear'?raw.provider.role!=='forger'||raw.provider.department!=='forge':raw.provider.role!=='pillVendor'||raw.provider.department!=='pills'))return{ok:false,reason:'invalid_recipe_provider'};
    if(!fields(raw.cost,['stones','contribution','stamina','items'])||!count(raw.cost.stones)||raw.cost.stones===0||!count(raw.cost.contribution)||raw.cost.contribution===0||raw.cost.stamina!==0||!list(raw.cost.items)||raw.cost.items.length===0)return{ok:false,reason:'invalid_recipe_cost'};
    const items=raw.cost.items;
    if(items.some(i=>!fields(i,['itemKey','count'])||typeof i.itemKey!=='string'||!i.itemKey||i.itemKey.length>120||!count(i.count)||i.count===0))return{ok:false,reason:'invalid_recipe_material'};
    const itemKeys=items.map(i=>(i as {itemKey:string}).itemKey);
    if(new Set(itemKeys).size!==items.length||!list(raw.materialIds)||raw.materialIds.length!==items.length||!raw.materialIds.every(key)||new Set(raw.materialIds).size!==items.length)return{ok:false,reason:'invalid_recipe_material'};
    if(!fields(raw.output,['contentId','itemKey','count'])||raw.output.count!==1||typeof raw.output.itemKey!=='string'||!raw.output.itemKey||raw.output.itemKey.length>120||itemKeys.includes(raw.output.itemKey))return{ok:false,reason:'invalid_recipe_output'};
    if(raw.kind==='gear'?raw.output.contentId!==raw.id:raw.output.contentId!==null||raw.output.itemKey!=='潮息散'||raw.minStage.realm!=='nascent'||raw.minStage.layer!==1)return{ok:false,reason:'invalid_recipe_output'};
    return{ok:true,value:structuredClone(raw) as unknown as PgxCraftRecipe};
  }catch{return{ok:false,reason:'invalid_recipe'};}
}

/**
 * Exactly one output per committed request. There is no random craft failure or unfinished paid job.
 * The caller must look up the authenticated request receipt before planning a retry, then atomically
 * commit resourceDelta, account entries, self fact and the receipt. A rejected plan never mutates ctx.
 */
export function planSectCraft(ctx:PgxInstitutionContext,head:Pick<PgxHeadPacket,'institution'|'rewardPolicyId'>,request:PgxIdentityRequest,recipes:readonly PgxCraftRecipe[]):PgxPlanResult{
  try{
    const guard=pgxGuard(ctx,head,request);if(guard)return guard;
    if(request.operation!=='craft_make'||request.sourceReceiptId!==null||request.choiceId!==null)return{ok:false,code:'invalid_craft_request'};
    const matches=recipes.filter(r=>r.id===request.resourceId&&r.institutionId===head.institution.id);
    if(matches.length!==1)return{ok:false,code:'unknown_recipe'};
    const parsed=parsePgxCraftRecipe(matches[0]);if(!parsed.ok)return{ok:false,code:parsed.reason};const recipe=parsed.value;
    if(recipe.rewardPolicyId!==head.rewardPolicyId)return{ok:false,code:'recipe_policy_mismatch'};
    if(!pgxStageMeets(ctx.stage,recipe.minStage))return{ok:false,code:'stage_required'};
    const duty=resolveInstitutionDuty(ctx.access.registry,head.institution.id,recipe.provider);
    if(!duty||ctx.locationId!==duty.locationId||!ctx.presentNpcIds.includes(duty.npcId))return{ok:false,code:'provider_unavailable'};
    if(!resolvePgxAccess(ctx.access,head.institution.id,'craft',recipe.id).allowed)return{ok:false,code:'permission_required'};
    if(recipe.cost.items.some(i=>!count(ctx.items[i.itemKey]??0))||!count(ctx.items[recipe.output.itemKey]??0)||!Number.isSafeInteger((ctx.items[recipe.output.itemKey]??0)+recipe.output.count))return{ok:false,code:'invalid_inventory'};
    const businessKey=pgxStableId('pgxcraft_',[ctx.worldId,ctx.ownerId,head.institution.id,recipe.id,recipe.version,request.requestId]);
    const plan=pgxPlan(ctx,head,businessKey,recipe.output.itemKey+'已按委托制成，材料与费用已结清。');
    if(!pgxPay(plan,ctx,recipe.cost))return{ok:false,code:'insufficient_resources'};
    plan.resourceDelta.items=[...plan.resourceDelta.items,{itemKey:recipe.output.itemKey,delta:recipe.output.count}];
    plan.contentIds=[head.institution.id,recipe.id];
    const kind='craft_completed' as const;
    plan.effects={...plan.effects,entries:plan.effects.entries.map(e=>({...e,source:'craft' as const})),facts:[{
      version:1,id:pgxStableId('pgxf_',[ctx.worldId,ctx.ownerId,kind,recipe.id,ctx.receiptId]),worldId:ctx.worldId,ownerId:ctx.ownerId,
      kind,subjectId:recipe.id,institutionId:head.institution.id,sourceReceiptId:ctx.receiptId,createdAtUtc:ctx.nowUtc,audience:'self',
      payload:{recipeId:recipe.id,outputItemKey:recipe.output.itemKey,count:recipe.output.count}
    }]};
    return{ok:true,plan};
  }catch(e){return{ok:false,code:e instanceof Error?e.message:'invalid_craft_plan'};}
}
