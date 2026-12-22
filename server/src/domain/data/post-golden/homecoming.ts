/** PGX-RETURN-01: shared authored choices. No registration, IO or new economic balance. */
import type {PgxHeadPacket} from '../../sect-referral.ts';

export const PGX_HOMECOMING_POLICY='pgx-homecoming-v1' as const;
export const PGX_HOMECOMING_CHOICES=['sendoff','share','reserve','reconcile','close'] as const;
export type PgxHomecomingChoice=typeof PGX_HOMECOMING_CHOICES[number];
export type PgxHomecomingPhase='sendoff'|'choice'|'resolved';
export const homecomingPhase=(choice:PgxHomecomingChoice):PgxHomecomingPhase=>choice==='sendoff'?'sendoff':choice==='share'||choice==='reserve'?'choice':'resolved';

/** Existing course/commission awards remain their only economic settlement. These choices never mint another award. */
export const PGX_HOMECOMING_TERMS=Object.freeze({version:1,policyVersion:PGX_HOMECOMING_POLICY,stones:0,contribution:0,stamina:0,items:0,
  relationScore:0,relationDims:Object.freeze({})});
export const PGX_HOMECOMING_OPTIONS:Readonly<Record<PgxHomecomingChoice,{label:string;consequence:string}>>=Object.freeze({
  sendoff:{label:'当面告别，踏上远行',consequence:'记录本次送行；不改变宗籍、师承或已经取得的引荐。'},
  share:{label:'留下履历，共议往来',consequence:'锁定本次共享记录的选择；原任务报酬不再领取。'},
  reserve:{label:'说明顾虑，暂缓合作',consequence:'保留分歧；日后可凭新完成的合作委托补救，也可明确结束此议。'},
  reconcile:{label:'凭新履历，重新商议',consequence:'核验分歧之后新接并结清的合作委托，记录补救结果；不重复委托奖励。'},
  close:{label:'说明暂不继续，结束此议',consequence:'保留已完成履历与原选择，结束这次分歧；不会写成合作成功。'},
});
export type HomecomingSpeaker='mentor'|'officer'|'public';
export type HomecomingBasis='referral'|'course'|'commission'|'competition'|'choice';
export function homecomingText(head:PgxHeadPacket,choice:PgxHomecomingChoice,speaker:HomecomingSpeaker,basis:HomecomingBasis):string {
  const who=speaker==='mentor'?'师父':speaker==='officer'?'原宗执事':'公荐经办人';
  const record=basis==='course'?'已结业的课题':basis==='commission'?'已经结清的委托':basis==='competition'?'本人已结算的参赛记录':'已核验的记录';
  if(choice==='sendoff')return `${who}核过引荐，叮嘱你到${head.name}后按规矩办事。此去是进修与往来，原来的师承与宗籍照旧。你当面告别，送行记入本人的行历。`;
  if(choice==='share')return `${who}看过${record}，与你商定留下可供核对的底本，后续往来据此再谈。${head.text.returned}本次只登记选择，先前报酬已经结清。`;
  if(choice==='reserve')return `${who}看过${record}。你说明原来职责与远行安排之间的顾虑，双方暂缓进一步合作，保留分歧；没有把尚未做到的事写成承诺。以后可凭新办成的合作委托再议，也可以当面结束此议。`;
  if(choice==='reconcile')return `${who}核过你在分歧之后新接、并已实际结清的合作委托。双方据这份新履历重新商议，记下补救已经完成。旧的顾虑与当初选择仍保留，委托报酬不再发第二份。`;
  return `${who}听明你的决定，把这次合作议题记为结束。已做成的事照实保留，这次分歧没有被写成合作成功；原来的宗籍、师承和本领不变。`;
}
export const PGX_HOMECOMING_STATUS_TEXT=Object.freeze({
  not_started:'先办理真实引荐，送行才有依据。',
  departing:'引荐已经办妥，可向实际经办人当面告别。',
  travelling:'先完成远行与本人回报，回来再议后续往来。',
  awaiting_record:'可提交已经结清的课题、委托或本人赛果，说明今后的往来打算。',
  shared:'已留下本人履历，双方按记录商议后续往来。',
  disputed:'合作分歧保留中；补救需要此后新接并结清的真实委托，也可安全结束此议。',
  reconciled:'已凭新的合作履历完成补救，原选择和来源仍可核对。',
  closed:'此议已经结束，未把分歧写成成功。',
  recovery_only:'记录暂不可核验，原始内容保留；可沿已有安全路线返回，暂不补写经历。',
});
