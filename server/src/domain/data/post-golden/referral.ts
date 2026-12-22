/** Author data factory shared by every head institution. No registration side effects. */
import type { ExitDir, LocationDef, NpcDef } from '../../types.ts';
import type { Capability, PgxStageReq, PgxResourceBinding, GrantScope } from '../../sect-affiliation.ts';
import type { PgxHeadPacket, PgxJobDefinition, PgxObjective } from '../../sect-referral.ts';
import type { PgxContentVisibilityDef } from '../../content-visibility.ts';
import { pgxItemById, PGX_BOOKS, PGX_GEAR, freezePgxData } from './gear.ts';
import { PGX_CRAFT_RECIPES } from './recipes.ts';

export const PGX_PUBLIC_REFERRER:NpcDef=freezePgxData({key:'pgx_public_referrer',name:'顾行简',tier:1,
  loc:'jiushi',home:'jiushi',anchored:true,gold:0,desc:'替行脚修士核验行历的引路人，不代任何宗门收入门墙。',
  lines:['金丹以后路还长。把亲自查过的事情带回来，我才好写这封引荐。','引荐只说明你的行历，宗籍与师承仍由你自己保有。','进修有进修的规矩，门墙有门墙的来历。']});
export const PGX_REWARD_POLICY='pgx_balance_v1';
export interface PgxHeadAuthor {
  id:string;name:string;originSectId:string;anchor:string;direction:ExitDir;
  people:readonly [string,string,string,string];
  places:readonly [string,string,string,string,string,string,string,string,string,string];
  theme:string;referralName:string;assessmentName:string;firstCommissionName:string;
  texts:PgxHeadPacket['text'];materialIds:readonly [string,string,string,string];
  commonEnemyId:string;bossId:string;
}
const STAGES:readonly PgxStageReq[]=[{realm:'golden',layer:1},{realm:'golden',layer:4},{realm:'nascent',layer:1},{realm:'spirit',layer:1}];
const OPPOSITE:Record<ExitDir,ExitDir>={n:'s',s:'n',e:'w',w:'e'};
const ZERO={stones:0,contribution:0,stamina:0,items:[]} as const;
export function buildPgxHead(a:PgxHeadAuthor):PgxHeadPacket {
  const id=a.id, loc=(part:string)=>id+'_'+part;
  const people=[loc('officer'),loc('librarian'),loc('forger'),loc('pillkeeper')];
  const parts=['gate','office','library','training','forge','pills','wild','depth','story','spirit'];
  const exits:Partial<Record<ExitDir,string>>[]=[{[OPPOSITE[a.direction]]:a.anchor,n:loc('office')},
    {s:loc('gate'),n:loc('library'),e:loc('forge'),w:loc('pills')},
    {s:loc('office'),n:loc('wild'),e:loc('training')},{w:loc('library')},{w:loc('office')},{e:loc('office')},
    {s:loc('library'),n:loc('depth')},{s:loc('wild'),n:loc('story')},{s:loc('depth'),n:loc('spirit')},{s:loc('story')}];
  const locations:Record<string,LocationDef>={};
  for(let i=0;i<parts.length;i++)locations[loc(parts[i]!)]= {key:loc(parts[i]!),name:a.places[i]!,tag:i<6?'山':'野',
    desc:a.theme+' '+a.places[i]+'处留着来往者的脚印，通行、研习与委托各按自己的簿册核验。',exits:exits[i]!,
    npcs:i===1?[people[0]!]:i===2?[people[1]!]:i===4?[people[2]!]:i===5?[people[3]!]:[]};
  const npcs:Record<string,NpcDef>={};
  const duties=['office','library','forge','pills'];
  for(let i=0;i<people.length;i++)npcs[people[i]!]={key:people[i]!,name:a.people[i]!,tier:1,loc:loc(duties[i]!),home:loc(duties[i]!),anchored:true,gold:0,
    desc:a.people[i]+'负责'+a.places[parts.indexOf(duties[i]!)]+'的日常事务；账本只记本人亲历的结果。',
    lines:['先把该办的手续与凭据核清，再说下一步。','这里的贡献记在本处，不能拿别处的账来抵。','规矩写得清楚，有据可查的事才会落账。']};
  const objective=(part:string,action:PgxObjective['action'],locationId:string,minStage:PgxStageReq,enemyId:string|null=null):PgxObjective=>
    ({id:loc(part),action,locationId,enemyId,profileSource:enemyId?locationId:null,minStage});
  const definition=(part:string,kind:PgxJobDefinition['kind'],name:string,minStage=STAGES[0]!):PgxJobDefinition=>
    ({version:1,id:loc(part),kind,name,minStage,available:true,provider:kind==='course'?{role:'librarian',department:'library'}:{role:'officer',department:'office'},
      cost:{...ZERO},baseActivityStamina:0,objectives:[],dailyLimit:null,rewards:[],contributionReward:0,rewardChoices:[],
      repeatable:false,programId:loc(kind==='course'?'study':kind==='assessment'||kind==='referral'?'visitor':'cooperation'),rewardPolicyId:PGX_REWARD_POLICY});
  const referral={...definition('referral','referral',a.referralName),objectives:[objective('referral_field','search',a.anchor,STAGES[0]!)]};
  const assessments:PgxJobDefinition[]=[{...definition('assessment_survey','assessment',a.assessmentName+'·实勘'),cost:{...ZERO,stamina:6},
    objectives:[objective('assessment_record','search',loc('training'),STAGES[0]!),objective('assessment_field','search',loc('wild'),STAGES[0]!)]},
    {...definition('assessment_practical','assessment',a.assessmentName+'·实战'),available:true,cost:{...ZERO,stamina:6},
      objectives:[objective('assessment_combat','battle_win',loc('wild'),STAGES[0]!,a.commonEnemyId)]}];
  const books=PGX_BOOKS.filter(x=>x.institutionId===id);
  const suffixes=['g','m','n','s'],stones=[60,90,120,160],contributions=[72,108,144,216],stamina=[6,8,10,12];
  const activityPlaces=['wild','depth','story','spirit'];
  const courses:PgxJobDefinition[]=suffixes.map((s,i)=>({...definition('course_'+s,'course',['基础研修','进阶研修','元婴研修','化神研习'][i]!,STAGES[i]!),available:true,
    cost:{stones:stones[i]!,contribution:contributions[i]!,stamina:stamina[i]!,items:i===3?[{itemKey:pgxItemById(a.materialIds[3])!.itemKey,count:2}]:[]},
    objectives:[objective('course_'+s+'_field','search',loc(activityPlaces[i]!),STAGES[i]!),...(i===3?[objective('course_s_combat','battle_win',loc('spirit'),STAGES[3]!,a.bossId)]:[])],
    rewards:i<3?[{itemKey:books.find(b=>b.sources.includes(loc('course_'+s)))!.itemKey,count:1}]:[]}));
  const supplies:PgxJobDefinition[]=suffixes.map((s,i)=>{const materialIndices=i===0?[0,1]:[i===1?2:3];
    return {...definition('supply_'+s,'commission',['两点巡查','三标核验','旧事取证','化神巡护'][i]!,STAGES[i]!),available:true,repeatable:true,dailyLimit:i===3?1:2,
      baseActivityStamina:6,cost:{...ZERO,stamina:[0,2,2,4][i]!},
      objectives:[objective('supply_'+s+(i===0?'_two_points':i===1?'_three_marks':'_survey'),'search',loc(activityPlaces[i]!),STAGES[i]!),
        ...(i===3?[objective('supply_s_combat','battle_win',loc('spirit'),STAGES[3]!,a.bossId)]:[])],
      rewardChoices:[...materialIndices.map(index=>({id:a.materialIds[index]!,items:[{itemKey:pgxItemById(a.materialIds[index]!)!.itemKey,count:2}],contribution:i===3?0:[12,18,24][i]!})),
        ...(i===3?[{id:'contribution',items:[],contribution:36}]:[])]};});
  const firstCommission={...definition('first_commission','commission',a.firstCommissionName),programId:loc('study'),
    objectives:[objective('first_dispatch','search',loc('forge'),STAGES[0]!),objective('first_route','search',a.anchor,STAGES[0]!)],
    contributionReward:12};
  const commissions=[firstCommission,...supplies];
  const scopes:GrantScope[]=[];
  const add=(capability:Capability,resourceId:string)=>scopes.push({capability,resourceId});
  parts.forEach(p=>add('enter',loc(p)));courses.forEach(d=>add('study',d.id));books.forEach(b=>add('study',b.artId!));
  commissions.forEach(d=>add('commission',d.id));PGX_GEAR.filter(g=>g.institutionId===id).forEach(g=>{add('craft',g.id);add('exchange',g.id);});
  PGX_CRAFT_RECIPES.filter(r=>r.institutionId===id&&r.kind==='recovery').forEach(r=>add('craft',r.id));
  add('dungeon',loc('dungeon_daily'));add('dungeon',loc('dungeon_story'));
  const visitorScope=scopes.filter(s=>s.capability==='enter'&&['gate','office','training','wild','library'].some(p=>s.resourceId===loc(p)));
  const cooperationScope=scopes.filter(s=>s.capability==='commission'&&supplies.some(d=>d.id===s.resourceId)||s.capability==='enter'&&['gate','office','library','wild','depth','story','spirit'].some(p=>s.resourceId===loc(p)));
  const programs=[{id:loc('visitor'),kind:'visitor' as const,requirement:STAGES[0]!,issuer:{role:'officer' as const,department:'office' as const},scopes:visitorScope,primaryStudy:false,rewardPolicyId:PGX_REWARD_POLICY},
    {id:loc('study'),kind:'study' as const,requirement:STAGES[0]!,issuer:{role:'librarian' as const,department:'library' as const},scopes,primaryStudy:true,rewardPolicyId:PGX_REWARD_POLICY},
    {id:loc('cooperation'),kind:'commission' as const,requirement:STAGES[0]!,issuer:{role:'officer' as const,department:'office' as const},scopes:cooperationScope,primaryStudy:false,rewardPolicyId:PGX_REWARD_POLICY}];
  const resources:PgxResourceBinding[]=scopes.map(s=>({institutionId:id,...s}));
  const visibility:PgxContentVisibilityDef[]=[{version:1,contentId:id,kind:'institution',minStage:STAGES[0]!,discovery:'story_receipt',sourceKey:'lineage_revealed',institutionId:id,permission:null,parentContentId:null,recoveryAnchorId:null},
    ...parts.map((p,i):PgxContentVisibilityDef=>({version:1,contentId:loc(p),kind:'location',minStage:STAGES[i<7?0:i===7?1:i===8?2:3]!,
      discovery:'place_known',sourceKey:loc(p),institutionId:id,permission:{capability:'enter',resourceId:loc(p)},parentContentId:id,recoveryAnchorId:a.anchor})),
    ...Object.values(npcs).map((n):PgxContentVisibilityDef=>({version:1,contentId:n.key,kind:'npc',minStage:STAGES[0]!,discovery:'place_known',sourceKey:n.loc,
      institutionId:id,permission:null,parentContentId:id,recoveryAnchorId:null})),
    ...[referral,...assessments,...courses,...commissions].map((d):PgxContentVisibilityDef=>({version:1,contentId:d.id,kind:'task',minStage:d.minStage,
      discovery:'place_known',sourceKey:d.kind==='referral'?a.anchor:loc(d.provider.department),institutionId:id,
      permission:d.kind==='course'?{capability:'study',resourceId:d.id}:d.kind==='commission'?{capability:'commission',resourceId:d.id}:null,parentContentId:id,recoveryAnchorId:null}))];
  return freezePgxData({version:1,definitionVersion:1,rewardPolicyId:PGX_REWARD_POLICY,name:a.name,originSectId:a.originSectId,
    institution:{version:1,id,kind:'head',lineageId:id,parentInstitutionId:null,formalSectId:null,revealReq:STAGES[0]!,
      departments:{office:loc('office'),library:loc('library'),training:loc('training'),forge:loc('forge'),pills:loc('pills')},
      roles:{officer:people[0]!,librarian:people[1]!,lecturer:people[1]!,forger:people[2]!,pillVendor:people[3]!},programs},
    locations,npcs,links:[{from:a.anchor,direction:a.direction,to:loc('gate')}],
    visibility,
    resources,referral,assessments,courses,commissions,firstCommissionId:firstCommission.id,visitorProgramId:loc('visitor'),studyProgramId:loc('study'),
    gateId:loc('gate'),recoveryAnchorId:a.anchor,cooperationProgramId:loc('cooperation'),publicProvider:{npcId:PGX_PUBLIC_REFERRER.key,locationId:PGX_PUBLIC_REFERRER.loc},text:a.texts});
}
