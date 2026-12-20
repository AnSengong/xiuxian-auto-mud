/** PGX-ARTS-RULE-01. New content validation only; existing GONGFA/learn are untouched. */
import type { AbilityDef, BattleContent } from './battle/types.ts';
import { validateContent } from './battle/engine.ts';
import type { GongfaDef } from './data/gongfa.ts';
import type { PlayerStageInput } from './cultivation/player-stage.ts';
import { meetsStageRequirement } from './cultivation/stage-access.ts';
import { parseCultivationStage } from './cultivation/stage.ts';
import { resolvePgxAccess, type PgxAccessContext } from './sect-permissions.ts';
import type { PgxStageReq } from './sect-affiliation.ts';

export interface AdvancedArt {
  id:string; institutionId:string; bookId:string; itemKey:string; minStage:PgxStageReq;
  gongfa:GongfaDef; ability:AbilityDef;
}
export type ArtIntent='learn'|'equip'|'cast'|'main';
export type ArtAccess={allowed:true}|{allowed:false;code:string};
const supportedEffects=new Set(['damage','heal','restore_mp','shield','status','dispel']);
const supportedStatuses=new Set(['step','burn','rally']);

/** Validate stored content independently of admission switches; runtime access is checked separately. */
function validArtStage(raw:unknown):boolean{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return false;
  const fields=Object.getOwnPropertyDescriptors(raw);
  if(Reflect.ownKeys(raw).length!==2||!fields.realm||!fields.layer||Object.values(fields).some(f=>!('value'in f)))return false;
  const stage=parseCultivationStage({version:1,realmId:fields.realm.value,layer:fields.layer.value});
  return !!stage&&['golden','nascent','spirit'].includes(stage.realmId);
}

/** Registered content is validated before use, including private source/book mappings. */
export function validateAdvancedArt(art:AdvancedArt,content:BattleContent):string[]{
  try{return validateArt(art,content);}catch{return['invalid_art'];}
}
function validateArt(art:AdvancedArt,content:BattleContent):string[]{
  const errors:string[]=[];
  if(!art||typeof art!=='object')return['invalid_art'];
  for(const field of ['id','institutionId','bookId','itemKey']as const)if(typeof art[field]!=='string'||!art[field].trim())errors.push('invalid_'+field);
  if(!validArtStage(art.minStage))errors.push('invalid_stage');
  const g=art.gongfa,a=art.ability;
  if(!g||!a)return[...errors,'missing_effect'];
  if(g.key!==art.id||g.source!=='manual'||g.book!==art.itemKey||g.realmReq?.realm!==art.minStage?.realm||g.realmReq?.layer!==art.minStage?.layer)errors.push('mapping_mismatch');
  if(g.element!==undefined||g.roots!==undefined)errors.push('root_restriction_not_supported');
  if([g.hp,g.mp,g.atk,g.flee].some(n=>n!==undefined&&n!==0))errors.push('permanent_bonus_not_supported');
  if(!Number.isFinite(g.cult)||g.cult<1||g.cult>2||(g.spell&&g.cult!==1))errors.push('invalid_cult');
  if(a.id!==art.id+'_cast'||a.source!==(g.spell?'spell':'art')||g.unlocks?.length!==1||g.unlocks[0]!==a.id)errors.push('ability_mapping_mismatch');
  if(!['self','enemy'].includes(a.target)||!Number.isSafeInteger(a.cost?.mp)||a.cost!.mp!<1||!Number.isSafeInteger(a.cooldown)||a.cooldown!<0||a.cooldown!>30)errors.push('invalid_ability_cost');
  if(a.cost?.item!==undefined)errors.push('art_item_cost_not_supported');
  if(!Array.isArray(a.effects)||a.effects.length<1||a.effects.length>3)errors.push('invalid_effects');
  else for(const effect of a.effects){
    if(!supportedEffects.has(effect.t))errors.push('unsupported_effect');
    if(effect.t==='status'&&!supportedStatuses.has(effect.id))errors.push('unsupported_status');
    if(effect.t==='damage'&&effect.kind==='fixed')errors.push('fixed_damage_not_supported');
    if(effect.t==='dispel'&&effect.category!=='debuff')errors.push('unsupported_dispel');
    for(const value of Object.values(effect))if(typeof value==='number'&&(!Number.isFinite(value)||value<0))errors.push('invalid_effect_number');
    if((effect.t==='shield'||effect.t==='status')&&(!Number.isSafeInteger(effect.rounds)||effect.rounds<1||effect.rounds>30))errors.push('invalid_effect_rounds');
  }
  const c:BattleContent={...content,abilities:new Map([[a.id,a]])};
  errors.push(...validateContent(c));
  return [...new Set(errors)];
}

/** Pure server admission: permission is needed to learn, never retroactively to retain learned art. */
export function advancedArtAccess(input:{art:AdvancedArt;intent:ArtIntent;player:PlayerStageInput&{id:string;arts:readonly string[]};
  access:PgxAccessContext;manualCount:number;quiet:boolean;enabled:boolean;content:BattleContent}):ArtAccess{
  const {art,player,access,intent}=input;
  if(!['learn','equip','cast','main'].includes(intent))return{allowed:false,code:'invalid_intent'};
  if(validateAdvancedArt(art,input.content).length)return{allowed:false,code:'invalid_art'};
  if(player.id!==access.ownerId)return{allowed:false,code:'owner_mismatch'};
  if(!meetsStageRequirement(player,art.minStage))return{allowed:false,code:'stage_denied'};
  if(intent!=='learn'){
    if(!player.arts.includes(art.id))return{allowed:false,code:'not_learned'};
    if(intent==='main'&&art.gongfa.spell)return{allowed:false,code:'spell_not_main'};
    return{allowed:true};
  }
  if(!input.enabled)return{allowed:false,code:'feature_off'};
  if(player.arts.includes(art.id))return{allowed:false,code:'already_learned'};
  const grant=resolvePgxAccess(access,art.institutionId,'study',art.id);
  if(!grant.allowed)return{allowed:false,code:grant.code};
  if(!Number.isSafeInteger(input.manualCount)||input.manualCount<1)return{allowed:false,code:'manual_missing'};
  if(!input.quiet)return{allowed:false,code:'quiet_required'};
  return{allowed:true};
}

/** Applying an authorised plan does not consume the book or add permanent attributes. Caller owns its transaction. */
export function planAdvancedArtLearn(input:Parameters<typeof advancedArtAccess>[0]):
  {ok:true;learned:readonly string[];consumeManual:0;permanentBonus:0}|{ok:false;code:string}{
  if(input.intent!=='learn')return{ok:false,code:'wrong_intent'};
  const allowed=advancedArtAccess(input);if(!allowed.allowed)return{ok:false,code:allowed.code};
  return{ok:true,learned:[...input.player.arts,input.art.id],consumeManual:0,permanentBonus:0};
}
