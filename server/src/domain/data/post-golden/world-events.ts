/** PGX-WORLD-CONTENT-01. Authored packets; registry, seeds, facts and live audience filtering stay with WORLD-RULE/WIRE. */
import {HEISHUI_SURGE} from '../world-incidents.ts';
import type {IncidentTemplate,ActionPhaseKey,LineSet} from '../world-incidents.ts';
import type {ContributionKind,PhaseResult,IncidentOutcome} from '../../world-incident/contracts.ts';
import type {PgxStageReq,PgxRole,PgxDepartment,GrantScope} from '../../sect-affiliation.ts';
import {freezePgxData} from './gear.ts';

export interface PgxIncidentMeta {
  version:1;templateId:'pgx_road_supply'|'pgx_seal_cooperation'|'pgx_sect_accord';minStage:PgxStageReq;
  discoveryContentId:string;publicFactPrefix:string;eligibleInstitutions:readonly string[];publicVisitorPath:true;
  seedKind:'route_report'|'seal_report'|'accord_report';
}
export interface PgxIncidentDutyBinding {version:1;templateId:string;institutionId:string;
  paths:readonly {phase:ActionPhaseKey;kind:ContributionKind;role:PgxRole;department:PgxDepartment;requiredScope:GrantScope|null}[]}
export interface PgxWorldEventContent {
  version:1;policyId:'pgx-world-inherited-v1';template:IncidentTemplate;meta:PgxIncidentMeta;duties:readonly PgxIncidentDutyBinding[];
  objectives:readonly {phase:ActionPhaseKey;kind:ContributionKind;locationId:string;requirement:string;
    battle:{enemyId:string;profileSource:string}|null;cost:{stones:number;items:readonly {itemKey:string;n:number}[]};consumes:'validated_receipt_once'}[];
  aftermath:{id:string;locationId:string;kind:'investigate'|'treat'|'revisit';requiresOwnParticipation:true;
    cost:{stones:number;stamina:number;items:readonly {itemKey:string;n:number}[]};ordinaryRecoveryForAbsentees:true;
    fortuneSource:{onlyNewObjectiveCompletion:true;ownerScoped:true;usesSharedRealDayPool:true;receiptFields:readonly string[]}};
  consumers:readonly {kind:string;requiredOwnReceipt:boolean;grantsPermission:false}[];
  recovery:{off:string;safePublic:string;ordinary:string};
  integration:{registered:false;numericSource:'HEISHUI_SURGE unchanged';pending:readonly string[]};
}
const institutions=['pgx_qingxuan','pgx_taixuan','pgx_danxia'];
const set=(publicText:string,sect=publicText):LineSet=>({public:publicText,sect});
const kinds:readonly ContributionKind[]=['investigate','confirm','clear','donate','repair','quota','combat','relief'];
interface Author {id:PgxIncidentMeta['templateId'];title:string;host:string;minStage:PgxStageReq;locationId:string;seedKind:PgxIncidentMeta['seedKind'];
  battle:{enemyId:string;profileSource:string};
  rumor:string;enter:Record<ActionPhaseKey,string>;result:Record<ActionPhaseKey,string>;outcome:Record<IncidentOutcome,string>;
  facts:Record<IncidentOutcome,string>;aftermathKind:PgxWorldEventContent['aftermath']['kind'];consumerKinds:readonly string[]}
function build(author:Author):PgxWorldEventContent {
  const result=Object.fromEntries((['investigation','preparation','confrontation'] as const).map(p=>[p,{
    met:set(author.result[p]+'，本阶段目标已完成。'),timed_out:set(author.result[p]+'尚未齐备，按实际提交记录收场。'),
    no_participation:set('本阶段无人提交有效记录，'+author.title+'依期推进。')
  } satisfies Record<PhaseResult,LineSet>])) as IncidentTemplate['lines']['result'];
  const template:IncidentTemplate={id:author.id,title:author.title,scope:{kind:'region',id:author.host},
    triggerFact:author.id+'_reported',rumorTicks:HEISHUI_SURGE.rumorTicks,
    phases:structuredClone(HEISHUI_SURGE.phases),npcCapPct:HEISHUI_SURGE.npcCapPct,merit:structuredClone(HEISHUI_SURGE.merit),
    consequences:Object.fromEntries((['success','partial','failure'] as const).map(outcome=>[outcome,{
      facts:[author.facts[outcome]],varDeltas:structuredClone(HEISHUI_SURGE.consequences[outcome].varDeltas)
    }])) as unknown as IncidentTemplate['consequences'],
    lines:{enter:{rumor:set(author.rumor),investigation:set(author.enter.investigation),preparation:set(author.enter.preparation),confrontation:set(author.enter.confrontation)},
      result,outcome:{success:set(author.outcome.success),partial:set(author.outcome.partial),failure:set(author.outcome.failure)},
      contributed:Object.fromEntries(kinds.map(kind=>[kind,'你的这次实际提交已核验，计入{points}点；同一回执不重复登记。'])) as unknown as Record<ContributionKind,string>,
      settled:{participated:'本次经核验的本人功勋为{points}，领取沿原回执办理。',absent:'本次没有你的有效参与记录，不生成个人功勋或资格。'}}};
  const duties:PgxIncidentDutyBinding[]=institutions.map(institutionId=>({version:1,templateId:author.id,institutionId,
    paths:[{phase:'investigation',kind:'investigate',role:'officer',department:'office',requiredScope:null},
      {phase:'investigation',kind:'confirm',role:'librarian',department:'library',requiredScope:null},
      {phase:'investigation',kind:'clear',role:'officer',department:'office',requiredScope:null},
      {phase:'preparation',kind:'donate',role:'officer',department:'office',requiredScope:null},
      {phase:'preparation',kind:'repair',role:'forger',department:'forge',requiredScope:null},
      {phase:'preparation',kind:'quota',role:'officer',department:'office',requiredScope:{capability:'commission',resourceId:author.id+'_quota'}},
      {phase:'confrontation',kind:'combat',role:'officer',department:'office',requiredScope:null},
      {phase:'confrontation',kind:'relief',role:'pillVendor',department:'pills',requiredScope:null}]}));
  return freezePgxData({version:1,policyId:'pgx-world-inherited-v1',template,
    meta:{version:1,templateId:author.id,minStage:author.minStage,discoveryContentId:author.id,publicFactPrefix:author.id,
      eligibleInstitutions:institutions,publicVisitorPath:true,seedKind:author.seedKind},duties,
    objectives:kinds.map(kind=>({phase:kind==='investigate'||kind==='confirm'||kind==='clear'?'investigation':kind==='donate'||kind==='repair'||kind==='quota'?'preparation':'confrontation',
      kind,locationId:author.locationId,requirement:kind==='combat'?'actual_matching_battle_receipt':kind==='quota'?'authorized_own_institution_account':
        kind==='investigate'||kind==='confirm'||kind==='clear'?'actual_on_site_investigation':'actual_personal_material_delivery',
      battle:kind==='combat'?author.battle:null,
      cost:{stones:0,items:kind==='donate'||kind==='repair'||kind==='relief'?[{itemKey:kind==='repair'?'灵矿砂':'泽灵苔',n:1}]:[]},consumes:'validated_receipt_once'})),
    aftermath:{id:author.id+'_aftermath',locationId:author.locationId,kind:author.aftermathKind,requiresOwnParticipation:true,
      cost:{stones:0,stamina:2,items:[]},ordinaryRecoveryForAbsentees:true,
      fortuneSource:{onlyNewObjectiveCompletion:true,ownerScoped:true,usesSharedRealDayPool:true,
        receiptFields:['worldId','ownerId','incidentId','objectiveId','completionRevision','actualResult']}},
    consumers:author.consumerKinds.map(kind=>({kind,requiredOwnReceipt:kind!=='public_world_consequence',grantsPermission:false})),
    recovery:{off:'不开新种子或新事件；既有UTC期限、结算和已定权益继续按原版本恢复。',
      safePublic:'远处有一场公共事务已经收场，往来的商旅正按实际情况安排后续。',
      ordinary:'失利后仍可办理普通修复委托；不永久封锁必经道路，也不要求先取得隐世机缘。'},
    integration:{registered:false,numericSource:'HEISHUI_SURGE unchanged',pending:['template_and_fact_registry','versioned_scheduler','stage_and_discovery_projection',
      'region_binding','validated_objective_receipts','combat_receipt_binding','quota_account_adapter','aftermath_transaction','http_h5']}});
}

export const PGX_WORLD_EVENTS:readonly PgxWorldEventContent[]=freezePgxData([
  build({id:'pgx_road_supply',title:'古道断供',host:'pgx_taixuan',minStage:{realm:'golden',layer:1},locationId:'pgx_taixuan_wild',seedKind:'route_report',
    battle:{enemyId:'pgx_taixuan_enemy_beetle',profileSource:'pgx_taixuan_wild'},
    rumor:'古道上的货队迟迟未到，沿路有人传回断供的消息。',
    enter:{investigation:'货队失联的原因尚待实地查证，路线与物资记录都可核验。',preparation:'护运与修路物资开始征集，所有提交按实物和原账登记。',confrontation:'护运队准备穿过险段，可实际助战或照料伤员。'},
    result:{investigation:'断供来路与沿线记录',preparation:'护运修路准备',confrontation:'险段护运行动'},
    outcome:{success:'古道供给恢复，货队重续往来，参与功劳按本人记录结算。',partial:'古道只能维持有限供给，沿线仍需修复与补给。',failure:'本次护运未能接续供给，普通修复委托继续受理。'},
    facts:{success:'pgx_road_supply_restored',partial:'pgx_road_supply_strained',failure:'pgx_road_supply_broken'},aftermathKind:'investigate',
    consumerKinds:['public_world_consequence','branch_return','route_commission','ch4_supply']}),
  build({id:'pgx_seal_cooperation',title:'联合封印',host:'pgx_qingxuan',minStage:{realm:'nascent',layer:1},locationId:'pgx_qingxuan_story',seedKind:'seal_report',
    battle:{enemyId:'pgx_qingxuan_enemy_warden',profileSource:'pgx_qingxuan_dungeon_story'},
    rumor:'旧封印的异动已有公用记录，几方正在核对是否需要联手修补。',
    enter:{investigation:'旧封印的裂隙与封材来源待查，现有结果不预作成败判断。',preparation:'封材、器具和救治物资开始筹集，各宗只按获准的本账出力。',confrontation:'修封行动已到关键处，守阵与救治分别记实际贡献。'},
    result:{investigation:'裂隙与封材核验',preparation:'联手修封准备',confrontation:'守阵修封行动'},
    outcome:{success:'旧封印完成修补，各方实际出力与后续维护一并入册。',partial:'裂隙暂被压住，仍须通过普通维护继续收拾余患。',failure:'本次修封失利，后续仍可按公开修复任务推进。'},
    facts:{success:'pgx_seal_cooperation_repaired',partial:'pgx_seal_cooperation_contained',failure:'pgx_seal_cooperation_failed'},aftermathKind:'investigate',
    consumerKinds:['public_world_consequence','head_return','ch4_origin','ch5_world']}),
  build({id:'pgx_sect_accord',title:'总宗决策',host:'pgx_danxia',minStage:{realm:'spirit',layer:1},locationId:'pgx_danxia_spirit',seedKind:'accord_report',
    battle:{enemyId:'pgx_danxia_enemy_heart',profileSource:'pgx_danxia_spirit'},
    rumor:'几方对后续处置各有意见，已提交的公用记录正在汇集。',
    enter:{investigation:'处置分歧尚未定论，先核对公开材料与各方实际诉求。',preparation:'处置所需物资与责任配额开始登记，访客可走公开援助路径。',confrontation:'联合处置进入执行阶段，争议不替代实际行动记录。'},
    result:{investigation:'各方材料与诉求核验',preparation:'处置物资与责任准备',confrontation:'联合处置行动'},
    outcome:{success:'几方达成处置约定，后续回访只引用已提交的公共结果。',partial:'几方仅形成临时安排，未尽事项留待正常委托继续处理。',failure:'本次未能形成有效约定，正常成长与旧章路径仍然开放。'},
    facts:{success:'pgx_sect_accord_agreed',partial:'pgx_sect_accord_provisional',failure:'pgx_sect_accord_failed'},aftermathKind:'revisit',
    consumerKinds:['public_world_consequence','head_stance','ch5_world']})
]);
