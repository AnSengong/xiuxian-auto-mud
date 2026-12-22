/** PGX-HIDDEN-WUXIANG-01. Versioned content only; registration and committed facts belong to FORTUNE-WIRE. */
import type {FortuneDefinition} from '../../hidden-fortune.ts';
import type {AdvancedRealmDefinition,AdvancedEnemyProfile} from '../../secret-realm/advanced-types.ts';
import type {PgxInstitutionConfig,GrantScope} from '../../sect-affiliation.ts';
import {ABILITY_DEFS,STATUS_DEFS} from '../../battle/content.ts';
import {PGX_ABILITIES} from '../post-golden/arts.ts';
import {pgxEnemyProfile} from '../post-golden/enemies.ts';
import {freezePgxData} from '../post-golden/gear.ts';

const org='pgx_wuxiang',version='pgx-wuxiang-v1';
const zero={stones:0,items:[]};
const noCost={stones:0,stamina:0,items:[]};
function enemy(suffix:string):AdvancedEnemyProfile {
  const profile=pgxEnemyProfile(org+'_enemy_'+suffix,org+'_trial');
  if(!profile)throw Error('missing_wuxiang_profile:'+suffix);
  return structuredClone(profile);
}
const scopes:GrantScope[]=[
  ...['gate','retreat','depth'].map(p=>({capability:'enter' as const,resourceId:org+'_'+p})),
  {capability:'dungeon',resourceId:org+'_trial'},
  ...['art_clarity','spell_purge'].map(p=>({capability:'study' as const,resourceId:org+'_'+p})),
  ...['return_g','return_n'].map(p=>({capability:'commission' as const,resourceId:org+'_'+p})),
  ...['gear_mirror','gear_boots','recipe_recovery'].map(p=>({capability:'craft' as const,resourceId:org+'_'+p}))
];

export const WUXIANG_FORTUNE:FortuneDefinition=freezePgxData({
  version:1,chainId:'pgx_wuxiang_lamp',contentVersion:version,institutionId:org,
  trialDefinitionId:org+'_trial',bookItemKey:org+'_book_clarity',recognitionProgramId:org+'_inheritance',
  recognitionKind:'inheritance',recognitionScopes:scopes,
  preparations:[{id:org+'_steady_lamp',requiredFactIds:[org+'_trace_verified',org+'_wick_verified'],
    requiredItems:[{itemKey:'疗伤丹',n:2},{itemKey:'聚气散',n:2}]}],
  revisitObjectiveId:org+'_return_g_revisit'
});

export const WUXIANG_TRIAL:AdvancedRealmDefinition=freezePgxData({
  version:2,contentVersion:version,id:org+'_trial',institutionId:org,entryLoc:org+'_gate',
  minStage:{realm:'golden',layer:7},kind:'hidden',dailyLimit:1,
  entryCost:{stones:140,stamina:3,items:[{itemKey:'疗伤丹',n:2},{itemKey:'聚气散',n:2}]},stepStamina:2,maxRounds:60,
  nodes:[
    {id:org+'_read_wick',kind:'evidence',factId:org+'_trial_wick_read',reward:zero},
    {id:org+'_choose_path',kind:'choice',reward:zero,choices:[
      {id:'follow_soot',cost:noCost,outcome:'advance',factId:org+'_true_path'},
      {id:'chase_bright_reflection',cost:noCost,outcome:'fail',factId:null}
    ]},
    {id:org+'_moth',kind:'battle',enemy:enemy('moth'),reward:zero},
    {id:org+'_fox',kind:'battle',enemy:enemy('fox'),reward:zero},
    {id:org+'_spring',kind:'spring',ratio:.30,reward:zero},
    {id:org+'_shade',kind:'battle',enemy:enemy('shade'),reward:zero},
    {id:org+'_keeper',kind:'battle',enemy:enemy('keeper'),reward:zero}
  ],
  // Clone before deep-freezing: importing this packet must not freeze the shared battle registry.
  abilities:structuredClone([...new Map([...ABILITY_DEFS,...PGX_ABILITIES].map(a=>[a.id,a])).values()]),
  statuses:structuredClone([...STATUS_DEFS]),consumables:{疗伤丹:{heal:40,mp:0},聚气散:{heal:0,mp:30}}
});

export const WUXIANG_INSTITUTION:PgxInstitutionConfig=freezePgxData({
  version:1,id:org,kind:'hidden_sect',lineageId:org,parentInstitutionId:null,formalSectId:null,
  revealReq:{realm:'golden',layer:7},departments:{office:org+'_gate',teaching:org+'_retreat',library:org+'_retreat'},
  roles:{officer:org+'_guide',lecturer:org+'_examiner',librarian:org+'_keeper'},
  programs:[
    {id:org+'_trial_visit',kind:'visitor',requirement:{realm:'golden',layer:7},issuer:{role:'officer',department:'office'},
      scopes:[{capability:'enter',resourceId:org+'_gate'},{capability:'dungeon',resourceId:org+'_trial'}],primaryStudy:false,rewardPolicyId:'pgx_balance_v1'},
    {id:WUXIANG_FORTUNE.recognitionProgramId,kind:'inheritance',requirement:{realm:'golden',layer:7},
      issuer:{role:'librarian',department:'library'},scopes,primaryStudy:false,rewardPolicyId:'pgx_balance_v1'}
  ]
});

export const WUXIANG_CONTENT=freezePgxData({
  version:1 as const,contentVersion:version,fortune:WUXIANG_FORTUNE,trial:WUXIANG_TRIAL,institution:WUXIANG_INSTITUTION,
  resources:scopes.map(s=>({...s,institutionId:org})),
  // These are server-authored disclosure groups, never an unconditional client catalogue.
  disclosure:{
    clue:{title:'孤灯旧痕',text:'路边留着一点未被雨水冲净的灯灰，旁边的脚印却朝相反方向去了。后续考验需金丹后期。',audience:'self'},
    investigation:[
      {id:org+'_trace_verified',action:'search',locationBinding:'committed_source',text:'脚印到水边便断了，灯灰却沿背风处延续；亮处的倒影不是来路。'},
      {id:org+'_wick_verified',action:'search',locationBinding:'committed_source',text:'拾起的旧灯芯裹着同样的细灰，烧痕向内收拢。沿灯灰查证，别追逐水上的亮影。'}
    ],
    trial:{minStage:{realm:'golden',layer:7},requiredFactIds:WUXIANG_FORTUNE.preparations[0]!.requiredFactIds,
      title:'无相试境',intro:'白砚指着旧灯芯，转述空持留给守灯人的问题：愿不愿意守到最后？此行独自入境，认路须凭查证，守灯须凭自身本事。',
      costs:'入场共140灵石、3精力、疗伤丹2颗、聚气散2份；其中100灵石用于护灯准备。每个新节点另耗2精力。',
      risk:'败退或主动离境后需等24真实小时再试；线索与原种子保留，已用物资不返还。关闭功能挂起原试炼，不收第二次门票。',
      nodes:[
        {nodeId:org+'_read_wick',text:'灯芯烧痕朝内，地上暗灰延向背风处；水上亮影没有留下脚印。'},
        {nodeId:org+'_choose_path',text:'孤灯照出两条路。',choices:[{id:'follow_soot',label:'循灯灰走向背风处'},{id:'chase_bright_reflection',label:'追逐水上的明亮倒影'}]},
        {nodeId:org+'_moth',text:'负灯蛾扑向灯焰，须护住这点光。'},
        {nodeId:org+'_fox',text:'照影狐在灯圈外游走，雾气将自己的影子折成数重。'},
        {nodeId:org+'_spring',text:'石罅有清泉，能暂歇调息，灯火却不能久搁。'},
        {nodeId:org+'_shade',text:'试灯幻身学着你的站姿抬手，想让你先放下孤灯。'},
        {nodeId:org+'_keeper',text:'无相灯守横在尽头。灯仍在你手中，这最后一关也须亲自过去。'}
      ]},
    recognized:{text:'明静接过仍燃着的孤灯，将《明照心法》交到你手里。承法只记这一段经历，不改原宗籍与师承。',
      bookId:org+'_book_clarity',artId:org+'_art_clarity',autoLearn:false,audience:'self'},
    recovery:{wrongChoice:'亮影散了，旧灯芯仍在。回看灯灰与烧痕，待24真实小时后沿查证过的路再试。',
      preparationMissing:'先核验灯灰与旧灯芯，备齐公开药铺可买的疗伤丹、聚气散；不需要先取得本境的装备或材料。',
      defeated:'灯焰被逼暗了。先补足药物、调息并练熟护持招式，再按重手预兆防御；24真实小时后可沿原线索复试。',
      paused:'旧灯芯与你的查证仍在，准备好后可继续。',off:'山路暂歇；已有线索与试炼记录保留，可安全返程。'}
  },
  locations:[
    {id:org+'_gate',name:'无相山门',minStage:{realm:'golden',layer:7},requirement:'verified_preparation',returnBinding:'legal_visited_anchor'},
    {id:org+'_retreat',name:'守灯静舍',minStage:{realm:'golden',layer:7},requirement:'recognized',returnBinding:'legal_visited_anchor'},
    {id:org+'_depth',name:'照妄石径',minStage:{realm:'nascent',layer:1},requirement:'recognized',returnBinding:'legal_visited_anchor'}
  ],
  npcs:[
    {id:org+'_guide',name:'白砚',tier:1,locationId:org+'_gate',role:'officer',department:'office',aiCapabilities:[]},
    {id:org+'_examiner',name:'空持',tier:1,locationId:org+'_retreat',role:'lecturer',department:'teaching',aiCapabilities:[]},
    {id:org+'_keeper',name:'明静',tier:1,locationId:org+'_retreat',role:'librarian',department:'library',aiCapabilities:[]}
  ],
  followups:[
    {id:org+'_return_g',objectiveId:WUXIANG_FORTUNE.revisitObjectiveId,minStage:{realm:'golden',layer:7},locationId:org+'_retreat',
      action:'revisit',text:'替明静核验旧灯芯与灯灰，带回本次守灯的实录。',requires:'recognition',stamina:8,contribution:12,
      reward:{contentId:org+'_mat_lamp_ash',itemKey:'无相灯灰',n:2},quota:{perWorldDay:1,key:org+'_return_g'}},
    {id:org+'_return_n',objectiveId:org+'_mirror_sand_survey',minStage:{realm:'nascent',layer:1},locationId:org+'_depth',
      action:'search',text:'沿照妄石径查明镜砂淤积的位置，将可用镜砂筛出。',requires:'recognition',stamina:10,contribution:24,
      reward:{contentId:org+'_mat_mirror_sand',itemKey:'照妄镜砂',n:2},quota:{perWorldDay:1,key:org+'_return_n'}}
  ],
  advancedStudy:{id:org+'_spell_purge',bookId:org+'_book_purge',itemKey:'《照妄术》',minStage:{realm:'nascent',layer:1},
    requires:'recognition_and_return_receipts',contribution:144,stones:120,stamina:10,items:[{itemKey:'照妄镜砂',n:2}],once:true},
  craftIds:[org+'_gear_mirror',org+'_gear_boots',org+'_recipe_recovery'],
  integration:{registered:false,minimumPlayers:1,changesFormalSect:false,changesMentor:false,trialVisitRequires:'committed_preparation',
    pending:['source_fact_commits','visitor_grant','map_projection','followup_transactions','craft_provider_binding','http_h5']}
});
