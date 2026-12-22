/** Permanent rules-only entrants. No registration side effects; no LLM capability. */
import {PGX_WORLD_EVENTS} from '../post-golden/world-events.ts';
import type {NpcDef} from '../../types.ts';
import type {PgxHeadPacket} from '../../sect-referral.ts';
import {goldenBaseline} from '../ch3-golden.ts';
import {expandedGrowthOf} from '../expanded-growth.ts';
import {enemyUnit} from '../../battle/enemy.ts';
import type {CompetitionNpc} from '../../sect-competition/types.ts';
const names=['沈观澜','陆怀霜','苏照影','林望舒','顾停云','许听竹','唐知远','孟清和','白临川','裴书岚','叶归舟','秦疏桐','宋含章','江听雪','程映月','杜长风','温念初','方行简','柳照尘','钟知微','贺明溪','夏乘风','薛问舟','姜怀玉','谢听雨','周泊宁','石景行'];
export interface CompetitionEntrant {npc:NpcDef;stage:{version:1;realmId:'golden'|'nascent'|'spirit';layer:number};abilities:readonly string[]}
export function competitionEntrants(packet:PgxHeadPacket):CompetitionEntrant[]{
  const result:CompetitionEntrant[]=[];let index=0;
  for(const [r,realmId]of (['golden','nascent','spirit'] as const).entries())for(const [band,layer]of [3,6,9].entries())for(let i=0;i<3;i++){
    const id=packet.institution.id+'_entrant_'+r+'_'+band+'_'+i,name=names[index++]!,loc=packet.institution.departments.library!;
    result.push({npc:{key:id,name,tier:1,loc,home:loc,anchored:true,realm0:13+r*3+band,realmBaseline:{version:1,previousRealm0:0,growthPolicy:'story_hold'},desc:'常年在此研习的修士，只凭实际对阵记成绩，不承担裁判或经办职责。',lines:['胜负按这一场实际交手记。','先补足功课，再谈下一届。']},stage:{version:1,realmId,layer},abilities:i===0?['golden_breath','spell_firebolt']:i===1?['golden_breath','spell_aegis']:['spell_firebolt','spell_aegis']});
  }return result;
}
export function competitionEntrantUnit(entry:CompetitionEntrant):CompetitionNpc['unit']{
  const stage=entry.stage;let stats=goldenBaseline(stage.realmId==='golden'?stage.layer:9,'mid'),hp=stats.hp,mp=stats.mp,atk=stats.atk;
  if(stage.realmId!=='golden')for(const realm of ['nascent','spirit'] as const){
    const g=expandedGrowthOf(realm);hp=Math.round(hp*g.entryMul);mp=Math.round(mp*g.entryMul);atk+=g.entryAtk;
    const end=realm===stage.realmId?stage.layer:9;
    for(let n=1;n<end;n++){hp=Math.round(hp*g.layerMul);mp=Math.round(mp*g.layerMul);atk+=g.layerAtk;}
    if(realm===stage.realmId)break;
  }
  return {...enemyUnit({key:entry.npc.key,name:entry.npc.name,hp,atk}),id:entry.npc.key,mp,mpMax:mp,magic:mp,abilities:[...entry.abilities],def:0,res:0};
}
/** Adds only explicit programs/resources and permanent people. Copied heads use the same rules. */
export function withCompetitionContent(packet:PgxHeadPacket):PgxHeadPacket{
  const p=structuredClone(packet),org=p.institution.id,ids=[org+'_branch_meet',org+'_head_tournament','pgx_cross_sect_forum'];
  const programs=ids.map((id,i)=>({id:org+'_competition_'+i,kind:'guest' as const,requirement:{realm:i===2?'nascent' as const:'golden' as const,layer:1 as const},issuer:{role:'officer' as const,department:'office' as const},scopes:[{capability:'compete' as const,resourceId:id}],primaryStudy:false,rewardPolicyId:p.rewardPolicyId}));
  programs.push({id:org+'_competition_course_g',kind:'guest',requirement:{realm:'golden',layer:1},issuer:{role:'officer',department:'office'},scopes:[{capability:'study' as never,resourceId:org+'_course_g'}],primaryStudy:false,rewardPolicyId:p.rewardPolicyId});
  const m5=(['craft','team']as const).map(kind=>({id:org+'_'+kind+'_admission',kind:'guest' as const,requirement:{realm:'golden' as const,layer:kind==='team'?4 as const:1 as const},issuer:{role:'officer' as const,department:'office' as const},scopes:[{capability:'compete' as const,resourceId:org+'_'+kind},...(kind==='team'?[{capability:'enter' as const,resourceId:p.institution.departments.training!}]:[])],primaryStudy:false,rewardPolicyId:p.rewardPolicyId}));
  const quotas=PGX_WORLD_EVENTS.filter(e=>e.meta.eligibleInstitutions.includes(org)).map(e=>({id:org+'_'+e.template.id+'_quota',kind:'guest' as const,requirement:e.meta.minStage,issuer:{role:'officer' as const,department:'office' as const},scopes:[{capability:'commission' as const,resourceId:e.template.id+'_quota'}],primaryStudy:false,rewardPolicyId:p.rewardPolicyId}));
  p.institution={...p.institution,programs:[...p.institution.programs,...programs,...quotas,...m5]};
  p.resources=[...new Map([...p.resources,...[...programs,...quotas,...m5].flatMap(program=>program.scopes.map(scope=>({...scope,institutionId:org})))].map(row=>[JSON.stringify([row.institutionId,row.capability,row.resourceId]),row])).values()];
  for(const e of competitionEntrants(p)){
    p.npcs={...p.npcs,[e.npc.key]:e.npc};p.locations[e.npc.loc]!.npcs.push(e.npc.key);
    p.visibility=[...p.visibility,{version:1,contentId:e.npc.key,kind:'npc',minStage:{realm:e.stage.realmId,layer:e.stage.layer<=3?1:e.stage.layer<=6?4:7} as never,discovery:'story_receipt',sourceKey:'study_admitted',institutionId:org,permission:null,parentContentId:org,recoveryAnchorId:null}];
  }return p;
}
