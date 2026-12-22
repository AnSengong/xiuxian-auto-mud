/** PGX-HIDDEN-GUICANG-01. Data packet only; no NPC, map, permission or reward is registered on import. */
import type {FortuneDefinition} from '../../hidden-fortune.ts';
import type {AdvancedRealmDefinition,AdvancedEnemyProfile} from '../../secret-realm/advanced-types.ts';
import type {PgxInstitutionConfig,GrantScope} from '../../sect-affiliation.ts';
import {ABILITY_DEFS,STATUS_DEFS} from '../../battle/content.ts';
import {PGX_ABILITIES} from '../post-golden/arts.ts';
import {pgxEnemyProfile} from '../post-golden/enemies.ts';
import {freezePgxData} from '../post-golden/gear.ts';

const org='pgx_guicang',version='pgx-guicang-v1';
const zero={stones:0,items:[]};
const treatment={stones:0,stamina:0,items:[{itemKey:'疗伤丹',n:1},{itemKey:'聚气散',n:1}]};
function enemy(suffix:string):AdvancedEnemyProfile {
  const profile=pgxEnemyProfile(org+'_enemy_'+suffix,org+'_trial');
  if(!profile)throw Error('missing_guicang_profile:'+suffix);
  return structuredClone(profile);
}
const scopes:GrantScope[]=[
  ...['gate','retreat','depth'].map(p=>({capability:'enter' as const,resourceId:org+'_'+p})),
  {capability:'dungeon',resourceId:org+'_trial'},
  ...['art_restore','spell_mend'].map(p=>({capability:'study' as const,resourceId:org+'_'+p})),
  ...['return_g','return_n'].map(p=>({capability:'commission' as const,resourceId:org+'_'+p})),
  ...['gear_urn','gear_pendant','recipe_recovery'].map(p=>({capability:'craft' as const,resourceId:org+'_'+p}))
];
export const GUICANG_FORTUNE:FortuneDefinition=freezePgxData({
  version:1,chainId:'pgx_guicang_casket',contentVersion:version,institutionId:org,
  trialDefinitionId:org+'_trial',bookItemKey:org+'_book_restore',recognitionProgramId:org+'_guest',recognitionKind:'guest',recognitionScopes:scopes,
  preparations:[{id:org+'_gentle_treatment',requiredFactIds:[org+'_casket_verified',org+'_patient_verified'],
    requiredItems:[{itemKey:'疗伤丹',n:2},{itemKey:'聚气散',n:2}]}],revisitObjectiveId:org+'_return_g_revisit'
});

export const GUICANG_TRIAL:AdvancedRealmDefinition=freezePgxData({
  version:2,contentVersion:version,id:org+'_trial',institutionId:org,entryLoc:org+'_gate',minStage:{realm:'golden',layer:7},
  kind:'hidden',dailyLimit:1,
  // Of the frozen two pills of each kind, one is consumed at entry and one at the actual treatment node.
  entryCost:{stones:140,stamina:3,items:[{itemKey:'疗伤丹',n:1},{itemKey:'聚气散',n:1}]},stepStamina:2,maxRounds:60,
  nodes:[
    {id:org+'_read_symptoms',kind:'evidence',factId:org+'_trial_symptoms_read',reward:zero},
    {id:org+'_treatment',kind:'choice',reward:zero,choices:[
      {id:'stabilize_then_restore',cost:treatment,outcome:'advance',factId:org+'_patient_stabilized'},
      {id:'force_open_meridians',cost:treatment,outcome:'fail',factId:null}
    ]},
    {id:org+'_weasel',kind:'battle',enemy:enemy('weasel'),reward:zero},
    {id:org+'_vine',kind:'battle',enemy:enemy('vine'),reward:zero},
    {id:org+'_spring',kind:'spring',ratio:.30,reward:zero},
    {id:org+'_beast',kind:'battle',enemy:enemy('beast'),reward:zero},
    {id:org+'_warden',kind:'battle',enemy:enemy('warden'),reward:zero}
  ],
  abilities:structuredClone([...new Map([...ABILITY_DEFS,...PGX_ABILITIES].map(a=>[a.id,a])).values()]),
  statuses:structuredClone([...STATUS_DEFS]),consumables:{疗伤丹:{heal:40,mp:0},聚气散:{heal:0,mp:30}}
});

export const GUICANG_INSTITUTION:PgxInstitutionConfig=freezePgxData({
  version:1,id:org,kind:'hidden_family',lineageId:org,parentInstitutionId:null,formalSectId:null,
  revealReq:{realm:'golden',layer:7},departments:{office:org+'_gate',teaching:org+'_retreat',library:org+'_retreat'},
  roles:{officer:org+'_guide',lecturer:org+'_examiner',librarian:org+'_keeper'},
  programs:[
    {id:org+'_trial_visit',kind:'visitor',requirement:{realm:'golden',layer:7},issuer:{role:'officer',department:'office'},
      scopes:[{capability:'enter',resourceId:org+'_gate'},{capability:'dungeon',resourceId:org+'_trial'}],primaryStudy:false,rewardPolicyId:'pgx_balance_v1'},
    {id:GUICANG_FORTUNE.recognitionProgramId,kind:'guest',requirement:{realm:'golden',layer:7},issuer:{role:'librarian',department:'library'},
      scopes,primaryStudy:false,rewardPolicyId:'pgx_balance_v1'}
  ]
});

export const GUICANG_CONTENT=freezePgxData({
  version:1 as const,contentVersion:version,fortune:GUICANG_FORTUNE,trial:GUICANG_TRIAL,institution:GUICANG_INSTITUTION,
  resources:scopes.map(s=>({...s,institutionId:org})),
  disclosure:{
    clue:{title:'残匣求援',text:'你在路边扶起一名伤者。他托付一只残破药匣，请你查明药签与伤情，再寻能接手的人。后续考验需金丹后期。',audience:'self'},
    investigation:[
      {id:org+'_casket_verified',action:'search',locationBinding:'committed_source',text:'药签载的是先稳后补的旧方，匣中没有能强开经脉的烈药。'},
      {id:org+'_patient_verified',action:'search',locationBinding:'committed_source',text:'伤者气息时断时续，脉络却尚未闭死；须先稳住伤势，再补回亏空，不能强行冲脉。'}
    ],
    trial:{minStage:{realm:'golden',layer:7},requiredFactIds:GUICANG_FORTUNE.preparations[0]!.requiredFactIds,title:'归藏药境',
      intro:'沈识途核过药签，转述沈问石留下的要求：先按查证过的伤情用药，再独自护送药匣穿过药境。',
      costs:'灵石共140、入场精力3，每个新节点另耗2精力。疗伤丹与聚气散各需2：入场各用1，救治时各用1；战斗补药另备。',
      risk:'选错用药会实际消耗所选药物并结束本次试炼；败退或主动离境后需等24真实小时再试，线索、救助事实与原种子保留。',
      nodes:[
        {nodeId:org+'_read_symptoms',text:'残匣药签写着先稳后补，眼前伤患的脉象也与查证记录相合。'},
        {nodeId:org+'_treatment',text:'只可按已核验的两种方案择一，所用药物实际扣除。',choices:[
          {id:'stabilize_then_restore',label:'先稳住伤势，再补回亏空'},{id:'force_open_meridians',label:'强行冲开经脉，再压下伤势'}]},
        {nodeId:org+'_weasel',text:'啮匣灵鼬循药香扑来，先护住手中药匣。'},
        {nodeId:org+'_vine',text:'秽脉药藤攀上旧路，毒气藏在断枝之间。'},
        {nodeId:org+'_spring',text:'药泉旁可稍作调息，清点余药后继续护送。'},
        {nodeId:org+'_beast',text:'守藏灵兽挡住药架后的出口，不肯让药匣离开视线。'},
        {nodeId:org+'_warden',text:'药境古卫守着最后一道门，须亲自将药匣完整送过。'}
      ]},
    recognized:{text:'沈望舒收下药匣，按客卿往来登记你的名字，并交付《归藏养元经》。不必改姓，不立第二宗籍，也不另结师承。',
      bookId:org+'_book_restore',artId:org+'_art_restore',autoLearn:false,audience:'self'},
    recovery:{wrongChoice:'强行冲脉使伤势再起，所用药物已耗。回看药签与脉象，补齐药物，待24真实小时后按先稳后补的顺序再试。',
      preparationMissing:'先核验残匣与本人救助的伤情，再到公开药铺备齐疗伤丹、聚气散；无需本境首奖、家族血统或改姓。',
      defeated:'药匣已安全收回，救助与查证仍有记录。先补药调息、应对毒雾与重手，24真实小时后可按原线索复试。',
      paused:'残匣与救助记录仍为你保留，准备好后继续。',off:'药境暂歇；已有记录不变，可安全返程，原试炼恢复时不重收门票。'}
  },
  locations:[
    {id:org+'_gate',name:'归藏药庐',minStage:{realm:'golden',layer:7},requirement:'verified_preparation',returnBinding:'legal_visited_anchor'},
    {id:org+'_retreat',name:'续脉静室',minStage:{realm:'golden',layer:7},requirement:'recognized',returnBinding:'legal_visited_anchor'},
    {id:org+'_depth',name:'藏露药谷',minStage:{realm:'nascent',layer:1},requirement:'recognized',returnBinding:'legal_visited_anchor'}
  ],
  npcs:[
    {id:org+'_guide',name:'沈识途',tier:1,locationId:org+'_gate',role:'officer',department:'office',aiCapabilities:[]},
    {id:org+'_examiner',name:'沈问石',tier:1,locationId:org+'_retreat',role:'lecturer',department:'teaching',aiCapabilities:[]},
    {id:org+'_keeper',name:'沈望舒',tier:1,locationId:org+'_retreat',role:'librarian',department:'library',aiCapabilities:[]}
  ],
  followups:[
    {id:org+'_return_g',objectiveId:GUICANG_FORTUNE.revisitObjectiveId,minStage:{realm:'golden',layer:7},locationId:org+'_retreat',
      action:'revisit',text:'复查那名伤患的恢复记录，并为药匣重新验签。',requires:'recognition',stamina:8,contribution:12,
      reward:{contentId:org+'_mat_herb_silk',itemKey:'归藏药丝',n:2},quota:{perWorldDay:1,key:org+'_return_g'}},
    {id:org+'_return_n',objectiveId:org+'_jade_dew_survey',minStage:{realm:'nascent',layer:1},locationId:org+'_depth',
      action:'search',text:'逐株核验藏露药谷的药性，按记录采回可用玉露。',requires:'recognition',stamina:10,contribution:24,
      reward:{contentId:org+'_mat_jade_dew',itemKey:'归藏玉露',n:2},quota:{perWorldDay:1,key:org+'_return_n'}}
  ],
  advancedStudy:{id:org+'_spell_mend',bookId:org+'_book_mend',itemKey:'《接脉术》',minStage:{realm:'nascent',layer:1},
    requires:'recognition_and_return_receipts',contribution:144,stones:120,stamina:10,items:[{itemKey:'归藏玉露',n:2}],once:true},
  craftIds:[org+'_gear_urn',org+'_gear_pendant',org+'_recipe_recovery'],
  integration:{registered:false,minimumPlayers:1,changesFormalSect:false,changesMentor:false,trialVisitRequires:'committed_preparation',
    pending:['source_fact_commits','visitor_grant','map_projection','followup_transactions','craft_provider_binding','http_h5']}
});
