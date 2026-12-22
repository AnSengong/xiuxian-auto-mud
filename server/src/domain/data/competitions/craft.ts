import {ALCHEMY,type AlchemyRecipeDef} from '../alchemy.ts';
import {freezePgxData} from '../post-golden/gear.ts';
/** Grading is frozen by competition.md. The first topic and bounded award table are published by PGX-M5-BALANCE-01. */
export const CRAFT_GRADING=freezePgxData({version:1,kind:'alchemy_three_batches',maxBatches:3,
  scores:{failed:0,ordinary:1,fine:2},ties:'shared_rank',minimumActualBatches:1});
export interface CraftCompetitionPolicy {
  version:1;id:string;kind:'alchemy_three_batches';recipeId:string;recipeRevision:string;rewardPolicyId:string;recipeSnapshot?:AlchemyRecipeDef;
}
/** First published recovery topic; Runtime still requires both competition and original alchemy permissions. */
export const PUBLISHED_CRAFT_POLICIES:readonly CraftCompetitionPolicy[]=freezePgxData([{version:1,id:'pgx-craft-healing-v1',kind:'alchemy_three_batches',recipeId:'healing',recipeRevision:ALCHEMY.revision,recipeSnapshot:structuredClone(ALCHEMY.recipes.find(r=>r.id==='healing')!),rewardPolicyId:'pgx-m5-awards-v1'}]);
export const CRAFT_TOPIC_CANDIDATE=freezePgxData({recipeId:'healing',status:'published',reason:'原有疗伤丹三炉；按M5-v1受限奖表计本人实际成绩。'});
export const craftOpeningStatus=()=>({open:PUBLISHED_CRAFT_POLICIES.length>0,reason:'requires_runtime_switch' as const});
