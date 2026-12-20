/** Explicit hidden author catalogue; import has no world/DB registration effects. */
import {WUXIANG_CONTENT} from '../../domain/data/hidden/wuxiang.ts';
import {GUICANG_CONTENT} from '../../domain/data/hidden/guicang.ts';
import type {LocationDef,NpcDef,ExitDir} from '../../domain/types.ts';
import type {PgxInstitutionConfig,PgxResourceBinding} from '../../domain/sect-affiliation.ts';
import type {PgxContentVisibilityDef} from '../../domain/content-visibility.ts';
export const HIDDEN_CONTENTS=[WUXIANG_CONTENT,GUICANG_CONTENT] as const;
const anchors=[{locationId:'shanlin',direction:'w' as ExitDir,back:'e' as ExitDir},{locationId:'wangyunpo',direction:'e' as ExitDir,back:'w' as ExitDir}];
export function hiddenHostDefinitions(){
  const locations:Record<string,LocationDef>={},npcs:Record<string,NpcDef>={},institutions:PgxInstitutionConfig[]=[],resources:PgxResourceBinding[]=[],visibility:PgxContentVisibilityDef[]=[],links:{from:string;direction:ExitDir;to:string}[]=[];
  for(const [index,content]of HIDDEN_CONTENTS.entries()){
    const org=content.institution.id,anchor=anchors[index]!,institution=structuredClone(content.institution);
    institution.departments={...institution.departments,forge:org+'_retreat',pills:org+'_gate'};
    institution.roles={...institution.roles,forger:org+'_keeper',pillVendor:org+'_guide'};
    institution.programs=[...institution.programs,{id:org+'_result_visit',kind:'guest',requirement:{realm:'golden',layer:7},issuer:{role:'officer',department:'office'},scopes:[{capability:'enter',resourceId:org+'_retreat'}],primaryStudy:false,rewardPolicyId:'pgx_balance_v1'}];
    institutions.push(institution);
    const bindings=institution.programs.flatMap(program=>program.scopes.map(scope=>({institutionId:org,...scope})));resources.push(...new Map(bindings.map(binding=>[JSON.stringify(binding),binding])).values());
    links.push({from:anchor.locationId,direction:anchor.direction,to:org+'_gate'});
    const name=org==='pgx_wuxiang'?'无相门':'归藏世家';
    visibility.push({version:1,contentId:org,kind:'institution',minStage:{realm:'golden',layer:7},discovery:'story_receipt',sourceKey:'fortune_clue',institutionId:org,permission:null,parentContentId:null,recoveryAnchorId:null});
    for(const [i,l]of content.locations.entries()){
      locations[l.id]={key:l.id,name:l.name,tag:'山',desc:'旧日查证与本人回执是这里往来的凭据。来路可退，后续各按实际行历办理。',npcs:content.npcs.filter(n=>n.locationId===l.id).map(n=>n.id),exits:i===0?{[anchor.back]:anchor.locationId,n:org+'_retreat'}:i===1?{s:org+'_gate',n:org+'_depth'}:{s:org+'_retreat'}};
      visibility.push({version:1,contentId:l.id,kind:'location',minStage:l.minStage as never,discovery:'place_known',sourceKey:l.id,institutionId:org,permission:{capability:'enter',resourceId:l.id},parentContentId:org,recoveryAnchorId:anchor.locationId});
    }
    for(const n of content.npcs){npcs[n.id]={key:n.id,name:n.name,tier:1,loc:n.locationId,home:n.locationId,anchored:true,desc:'只核验本人已经发生的亲历，依职责办理当前事项。',lines:['凭据核清后，再办下一件事。','原来的宗籍和师承，并不会因此改变。']};
      visibility.push({version:1,contentId:n.id,kind:'npc',minStage:{realm:'golden',layer:7},discovery:'place_known',sourceKey:n.locationId,institutionId:org,permission:{capability:'enter',resourceId:n.locationId},parentContentId:org,recoveryAnchorId:null});
    }
    visibility.push({version:1,contentId:content.trial.id,kind:'dungeon',minStage:{realm:'golden',layer:7},discovery:'story_receipt',sourceKey:'commission_completed',institutionId:org,permission:{capability:'dungeon',resourceId:content.trial.id},parentContentId:org,recoveryAnchorId:anchor.locationId});
  }
  return {locations,npcs,institutions,resources,visibility,links,anchors};
}
