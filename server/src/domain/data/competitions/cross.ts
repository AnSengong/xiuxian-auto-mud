/** PGX-COMP-CROSS-01. Pure authored configuration; live opponents are supplied by the server, never spawned here. */
import type {PgxCompetitionConfig,CompetitionRewardPolicy,CompetitionNpc,RewardBundle,AwardKind,PgxDivisionId} from '../../sect-competition/types.ts';
import {divisionForStage,validateCompetitionConfig} from '../../sect-competition/policy.ts';
import {freezePgxData} from '../post-golden/gear.ts';
export interface CrossCompetitionAuthor {hostInstitutionId:string;name:string;originSectIds:readonly string[];venueId:string;returnAnchorId:string;
  cohostInstitutionIds?:readonly string[];officials:PgxCompetitionConfig['officials'];qualificationRoutes:PgxCompetitionConfig['qualificationRoutes']}
export const CROSS_DIVISIONS:readonly PgxDivisionId[]=Object.freeze(["nascent_early","nascent_middle","nascent_late","spirit_early","spirit_middle","spirit_late"]);
export const CROSS_COMPETITION_AUTHORS:readonly CrossCompetitionAuthor[]=freezePgxData([
  ...[['pgx_qingxuan','青玄','qingyun'],['pgx_taixuan','太玄','cangling_sword'],['pgx_danxia','丹霞','danxia']].map(([host,name,origin])=>({
    hostInstitutionId:host!,name:name!+'跨宗论道',originSectIds:[origin!],venueId:host+'_library',returnAnchorId:host+'_gate',
    officials:{registration:{npcId:host+'_officer',locationId:host+'_office'},referee:{npcId:host+'_librarian',locationId:host+'_library'},
      medical:{npcId:host+'_pillkeeper',locationId:host+'_pills'},records:{npcId:host+'_librarian',locationId:host+'_library'}},
    qualificationRoutes:['pgx_qingxuan','pgx_taixuan','pgx_danxia'].map(source=>({id:source+'_study',sourceInstitutionId:source,allowIndependent:true,representingSectIds:['qingyun','cangling_sword','danxia']}))
  }))
]);
const bundle=(p:Partial<RewardBundle>={}):RewardBundle=>({low:0,cult:0,contribution:0,honor:0,items:{},qualification:null,...p});
/** Pool resolution uses authoritative stage and availability only; Unit numbers and NPC tier are never changed. */
export function bindCrossCompetition(author:CrossCompetitionAuthor,roster:readonly CompetitionNpc[]):{config:PgxCompetitionConfig;policy:CompetitionRewardPolicy}{
  if(!author.originSectIds.length||new Set(roster.map(n=>n.npcId)).size!==roster.length)throw Error('invalid_authored_pool');
  const staff=new Set(Object.values(author.officials).map(o=>o.npcId));
  const opponents:PgxCompetitionConfig['opponents'][number][]=[];
  for(const divisionId of CROSS_DIVISIONS){
    const eligible=roster.filter(n=>n.available&&!staff.has(n.npcId)&&divisionForStage(n.stage)===divisionId).sort((a,b)=>a.npcId<b.npcId?-1:a.npcId>b.npcId?1:0);
    if(eligible.length<3)throw Error('missing_opponents:'+divisionId);
    opponents.push(...eligible.slice(0,4).map((n,i)=>({npcId:n.npcId,divisionId,kind:i<3?'entrant' as const:'reserve' as const})));
  }
  const competitionId='pgx_cross_sect_forum';
  const config:PgxCompetitionConfig={version:1,policyVersion:'pgx-tournament-v3',competitionId,kind:'cross_forum',hostInstitutionId:author.hostInstitutionId,
    cohostInstitutionIds:author.cohostInstitutionIds??CROSS_COMPETITION_AUTHORS.filter(a=>a.hostInstitutionId!==author.hostInstitutionId).map(a=>a.hostInstitutionId),venueId:author.venueId,returnAnchorId:author.returnAnchorId,officials:structuredClone(author.officials),
    divisions:[...CROSS_DIVISIONS],qualificationRoutes:structuredClone(author.qualificationRoutes),
    seasonClock:{hoursPerDay:12,cycleHours:336,registrationAt:1,lockAt:84,playingAt:85,settleAt:252},
    rewardPolicyId:'pgx-pve-rewards-v1',opponentPoolId:competitionId+'_pool',visibilityContentId:competitionId,opponents};
  const rewards:Record<AwardKind,RewardBundle>={participation:bundle({low:60,contribution:12}),performance:bundle({low:40,contribution:8}),
    first_clear:bundle({low:100,contribution:20}),honor:bundle({honor:1}),
    qualification:bundle({qualification:{institutionId:author.hostInstitutionId,programId:author.hostInstitutionId+'_competition_course_g',
      scopes:[{capability:'study',resourceId:author.hostInstitutionId+'_course_g'}]}})};
  const policy:CompetitionRewardPolicy={version:1,id:config.rewardPolicyId,policyFamily:'pgx-pve-rewards-v1',
    divisions:Object.fromEntries(CROSS_DIVISIONS.map(d=>[d,structuredClone(rewards)]))};
  validateCompetitionConfig(config,policy);return freezePgxData({config,policy});
}
export const CROSS_COMPETITION_TEXT=freezePgxData({
  unstarted:'先凭本人有效履历办理资格，再到事务经办处登记；未获资格时可继续正常研修。',
  registered:'登记采用此刻的正式宗籍与境界档，本届不能临时换队或向上改档。',
  evidenceMissing:'经办人尚未查到本人的有效来源回执；姓名、信物和他人赛果都不能替代。',
  success:'本届实际交手成绩已记入本人赛果，请分别核对个人奖项、主办贡献和原分宗荣誉。',
  repeated:'原赛果和领取回执保留，重复办理不会再发一份。',
  failure:'没有夺冠也可回访和继续正常研修；未打完的对局不能写成胜利。',
  off:'本届按已锁快照安全收尾；已得权益可恢复领取，不重抽对手。',
  disclosure:{minimumRealm:'nascent',futureDivisions:'server_filtered',privateFields:['grantId','sourceReceiptId','qualificationReceiptId'],hiddenOrigin:'never_public'}
});

/** Host rotation is world-season based and independent of page reads / wall-clock. */
export function crossHostForSeason(seasonNo:number):CrossCompetitionAuthor {
  if(!Number.isSafeInteger(seasonNo)||seasonNo<0)throw Error('invalid_season');
  return CROSS_COMPETITION_AUTHORS[seasonNo%CROSS_COMPETITION_AUTHORS.length]!;
}
