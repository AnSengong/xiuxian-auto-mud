/** Optional narrative evidence only. No mutation of old chapter state, money, choices or basis. */
import {pgxStableId} from './sect-referral.ts';
import {chapter5Basis} from './chapter5-state.ts';
import {parseCultivationStage,compareCultivation} from './cultivation/stage.ts';
import {playerStage} from './cultivation/player-stage.ts';
import {NASCENT_DUTIES} from './data/nascent-npcs.ts';
import {CHAPTER5} from './data/chapter5.ts';
import {freezePgxData} from './data/post-golden/gear.ts';
import {requireThat,idOk,uint} from './sect-competition/policy.ts';
import type {PgxStoryFact} from '../db/repositories/sect-affiliation-repo.ts';
import type {Player} from './types.ts';
export type ChapterSupportKind='ch4_origin'|'ch4_escort'|'ch4_supply'|'ch4_hidden'|'ch5_origin'|'ch5_world'|'ch5_hidden';
const kinds:readonly ChapterSupportKind[]=['ch4_origin','ch4_escort','ch4_supply','ch4_hidden','ch5_origin','ch5_world','ch5_hidden'];
export const CHAPTER_SUPPORT_TEXT=freezePgxData({
  ch4_origin:{topic:'调阅封材来处',text:'已核对本人来处。下一步仍须查验账册、样本与证人，旁证不能替代调查。'},
  ch4_escort:{topic:'核对护送履历',text:'已核对本人准备与交手履历。守卫仍须亲自战胜，战后可向苏荫回报准备方式。'},
  ch4_supply:{topic:'提交物资往来旁证',text:'已核对本人物资往来。宗门信函及赎回材料仍照原规定，结案后可向陆衡回访。'},
  ch4_hidden:{topic:'核对所学方法',text:'你只私下提及所学辨识与调息方法；经手人的姓名仍须实际调查。'},
  ch5_origin:{topic:'陈明分宗立场',text:'来处与可回访经办人已有据可查，已选立场保持，仍可按原章办理。'},
  ch5_world:{topic:'回访局势与付出',text:'仅核对本人实际付出和已提交的公共结局，不更换已经选择的立场。'},
  ch5_hidden:{topic:'私下回访所学',text:'你以本人回访履历核对所学，只作私人回应，旧章奖赏照原回执一次办理。'}
});
export function chapterSupportDuty(kind:ChapterSupportKind){
  return kind.startsWith('ch4_')?NASCENT_DUTIES.intel:CHAPTER5.envoy;
}
interface SourceReceipt {id:string;worldId:string;ownerId:string;institutionId:string;sealed?:boolean}
export interface ChapterSupportRecord {businessKey:string;fact:PgxStoryFact}
/** Source and receipt must both be freshly read by Repository, never supplied by Action JSON. */
export function planChapterSupport(input:{worldId:string;player:Player;kind:ChapterSupportKind;requestId:string;receiptId:string;expectedRevision:number;currentRevision:number;
  nowUtc:number;source:PgxStoryFact;sourceReceipt:SourceReceipt;existing:readonly ChapterSupportRecord[];
  duty:{npcId:string;locationId:string;present:boolean;available:boolean}}){
  const {player:p,source:f,sourceReceipt:r,kind}=input;
  requireThat(kinds.includes(kind)&&[input.worldId,p.id,input.requestId,input.receiptId].every(idOk)&&input.receiptId!==r.id&&uint(input.nowUtc),'invalid_chapter_support');
  requireThat(f.version===1&&f.audience==='self'&&f.worldId===input.worldId&&f.ownerId===p.id&&idOk(f.id)&&
    r.id===f.sourceReceiptId&&r.worldId===f.worldId&&r.ownerId===p.id&&r.institutionId===f.institutionId&&!r.sealed,'chapter_source_required');
  let stage;try{stage=playerStage(p);}catch{throw Error('chapter_stage_required');}const chapter=kind.startsWith('ch4_')?4:5;
  requireThat(stage&&compareCultivation(stage,{version:1,realmId:chapter===4?'nascent':'spirit',layer:1})>=0,'chapter_stage_required');
  if(chapter===5)requireThat(chapter5Basis(p),'old_chapter_required');
  const commission=f.kind==='commission_completed'&&f.payload.outcome==='success',returned=f.kind==='branch_returned',
    headResult=f.kind==='competition_result'&&f.payload.competitionId===f.institutionId+'_head_tournament'&&['advanced','winner'].includes(String(f.payload.result)),
    incident=f.kind==='incident_participated'&&['success','partial','failure'].includes(String(f.payload.outcome))&&!!f.payload.ownReceiptId;
  const allowed=kind==='ch4_origin'?f.institutionId==='pgx_qingxuan'&&(commission||returned):
    kind==='ch4_escort'?(f.institutionId==='pgx_taixuan'&&commission)||headResult:
    kind==='ch4_supply'?(f.institutionId==='pgx_danxia'&&commission)||(incident&&f.payload.templateId==='pgx_road_supply'):
    kind==='ch4_hidden'?f.kind==='fortune_recognized'&&['pgx_wuxiang_lamp','pgx_guicang_casket'].includes(String(f.payload.chainId)):
    kind==='ch5_origin'?returned:
    kind==='ch5_world'?incident&&['pgx_seal_cooperation','pgx_sect_accord'].includes(String(f.payload.templateId)):
    f.kind==='fortune_revisited'&&['pgx_wuxiang_lamp','pgx_guicang_casket'].includes(String(f.payload.chainId));
  requireThat(allowed,'unsupported_chapter_fact');
  const businessKey=pgxStableId('chapter_support_',[input.worldId,p.id,chapter,kind,r.id]);
  const existing=input.existing.find(x=>x.businessKey===businessKey)?.fact;
  if(existing){requireThat(existing.worldId===input.worldId&&existing.ownerId===p.id&&existing.kind==='chapter_support'&&existing.payload.chapter===chapter&&existing.payload.supportKind===kind,'chapter_source_conflict');return {replay:true as const,businessKey,fact:existing,text:CHAPTER_SUPPORT_TEXT[kind],effects:[] as readonly never[]};}
  requireThat(input.expectedRevision===input.currentRevision&&uint(input.currentRevision),'stale_revision');
  const duty=chapterSupportDuty(kind);
  requireThat(input.duty.npcId===duty.npcId&&input.duty.locationId===duty.locationId&&p.loc===duty.locationId&&input.duty.present&&input.duty.available,'chapter_duty_unavailable');
  const factBase={version:1 as const,worldId:input.worldId,ownerId:p.id,kind:'chapter_support' as const,subjectId:'ch'+chapter,institutionId:f.institutionId,sourceReceiptId:input.receiptId,
    createdAtUtc:input.nowUtc,audience:'self' as const,payload:{chapter,supportKind:kind,sourceFactId:f.id}};
  const fact:PgxStoryFact={...factBase,id:pgxStableId('pgxf_',[factBase.worldId,factBase.ownerId,factBase.kind,factBase.subjectId,factBase.sourceReceiptId])};
  return freezePgxData({replay:false as const,businessKey,fact,text:CHAPTER_SUPPORT_TEXT[kind],effects:[] as readonly never[]});
}
/** Only public/private-safe text leaves this adapter. Source ids, orgs and old chapter answers stay server-side. */
export function chapterSupportView(input:{worldId:string;ownerId:string;facts:readonly PgxStoryFact[]}){
  return kinds.filter(k=>input.facts.some(f=>f.worldId===input.worldId&&f.ownerId===input.ownerId&&f.audience==='self'&&f.kind==='chapter_support'&&f.payload.supportKind===k))
    .map(kind=>({kind,...CHAPTER_SUPPORT_TEXT[kind]}));
}
