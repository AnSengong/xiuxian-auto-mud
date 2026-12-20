/** PGX-MAP-WIRE-01: pure shared boundaries; Runtime supplies request-scoped private context. */
import type {Player,StageReq} from './types.ts';
import type {PgxVisibilityDecision} from './content-visibility.ts';
import {meetsStageRequirement} from './cultivation/stage-access.ts';
import {CH3_GOLDEN_MIN_LAYER,CH3_GOLDEN_MIN_FOUNDATION_LAYER} from './data/ch3-golden-region.ts';
import {NASCENT_MIN_LAYER} from './data/nascent-region.ts';
import {DEITY_MIN_LAYER} from './data/deity-region.ts';

type Oracle={decision:(p:Player,id:string)=>PgxVisibilityDecision|undefined;move:(p:Player,to:string)=>boolean;npc:(p:Player,id:string)=>boolean;publicEnter?:(p:Player,loc:string)=>boolean};
let oracle:Oracle|undefined;
/** The installed functions must remain pure; repositories are loaded before entering a projection. */
export function registerPgxDisclosureOracle(value:Oracle):void{oracle=value;}
/** Only the server's current published-activity transit permission; never a study/craft/award grant. */
export function pgxPublicVisitAllowed(p:Player,loc:string):boolean{return oracle?.publicEnter?.(p,loc)===true;}
const staticStageRequirements=new Map<string,StageReq>();
function stageRequirement(realm:StageReq['realm'],layer:number):StageReq{
  const key=realm+':'+layer,prior=staticStageRequirements.get(key);if(prior)return prior;
  const value=Object.freeze({realm,layer});if(staticStageRequirements.size>=64)staticStageRequirements.clear();staticStageRequirements.set(key,value);return value;
}
export function advancedLocationStage(id:string):StageReq|undefined{
  if(Object.hasOwn(CH3_GOLDEN_MIN_FOUNDATION_LAYER,id))return stageRequirement('foundation',CH3_GOLDEN_MIN_FOUNDATION_LAYER[id]!);
  if(Object.hasOwn(CH3_GOLDEN_MIN_LAYER,id))return stageRequirement('golden',CH3_GOLDEN_MIN_LAYER[id]!);
  if(Object.hasOwn(NASCENT_MIN_LAYER,id))return stageRequirement('nascent',NASCENT_MIN_LAYER[id]!);
  if(Object.hasOwn(DEITY_MIN_LAYER,id))return stageRequirement('spirit',DEITY_MIN_LAYER[id]!);
  return undefined;
}
export function advancedDisclosureAllowed(p:Player,id:string):boolean{
  if(p.loc===id)return true;
  const req=advancedLocationStage(id);if(req&&!meetsStageRequirement(p,req))return false;
  if(id.startsWith('pgx_')){const decision=oracle?.decision(p,id);return decision!==undefined&&decision.disclosure!=='hidden';}
  return true;
}
export function pgxNpcVisible(p:Player,id:string):boolean{return !id.startsWith('pgx_')||oracle?.npc(p,id)===true;}
export function pgxEntryRefusal(p:Player,to:string):string|null{
  if(!to.startsWith('pgx_')&&!p.loc.startsWith('pgx_'))return null;
  if(oracle?.move(p,to))return '';
  return '当前无法前往此处，请按已知线索或原路返回。';
}
