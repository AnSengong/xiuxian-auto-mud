/**
 * P0 copy only: no event, quest, knowledge or action is produced here.
 * Six distinct factual stems × five substantive endings = thirty lines per pool.
 * Names are filled exclusively from server-owned scene configuration.
 */
export const PLEDGE_REASON_CODES = [
  'willing', 'disabled', 'unauthorized', 'invalid_context', 'source_absent',
  'source_unavailable', 'source_ineligible', 'recipient_unavailable',
  'already_escorted', 'player_unavailable', 'player_busy', 'same_destination',
  'unknown_route', 'insufficient_stamina', 'asleep', 'returning_home', 'on_duty',
  'busy', 'social_reserved', 'relationship', 'daily_limit', 'quest_capacity',
] as const;

export type PledgeCopyReasonCode = typeof PLEDGE_REASON_CODES[number];

function pool(stems: readonly string[], endings: readonly string[]): readonly string[] {
  return Object.freeze(stems.flatMap(stem => endings.map(ending => stem + ending)));
}

const UNCONFIRMED = [
  '这回尚未定下同行。',
  '此刻没有新的同行约定。',
  '这次提议还不能作准。',
  '眼下还不能据此启程。',
  '这趟同行还没有成立。',
] as const;

const WILLING = [
  '是否同行，还等你确认。',
  '你若决定动身，再确认这次提议。',
  '此刻只是意愿，还需你确认这次行程。',
  '这番话只是提议，尚未启程。',
  '先由你确认，再看能否成行。',
] as const;

const REASON_STEMS: Readonly<Record<PledgeCopyReasonCode, readonly string[]>> = {
  willing: [
    '{source}愿意与你一道去{destination}。',
    '{source}有意陪你前往{destination}。',
    '提起去{destination}的事，{source}表示愿意同行。',
    '{source}愿同你一道往{destination}走一趟。',
    '这趟若能成行，{source}愿陪你走到{destination}。',
    '{source}愿意考虑与你结伴去{destination}。',
  ],
  disabled: [
    '眼下无法安排这次同行。',
    '这会儿不能受理同行提议。',
    '暂时无法议定这趟行程。',
    '目前还不能安排结伴出行。',
    '这次邀请暂时无法继续。',
    '此刻不能办理这趟同行。',
  ],
  unauthorized: [
    '这次同行不在可安排的范围内。',
    '眼下不能按这份提议安排同行。',
    '这次邀请不符合可同行的条件。',
    '这趟行程并未获得同行许可。',
    '目前不能为这份邀请安排结伴。',
    '这次提议尚无可用的同行安排。',
  ],
  invalid_context: [
    '这次邀请的对象或去处还需核清。',
    '同行的人与目的地尚不能对应。',
    '这份提议的来由暂时核对不上。',
    '眼下无法确认这次邀请的完整安排。',
    '这次同行所需的信息还不齐全。',
    '当前情形还不足以确认这份提议。',
  ],
  source_absent: [
    '眼下{source}不在你面前。',
    '此处见不到{source}，无法当面商量。',
    '你与{source}此刻不在同一处。',
    '这次邀请还未能当面交给{source}。',
    '目前无法在这里与{source}商量同行。',
    '需先与{source}见面，才能议这趟行程。',
  ],
  source_unavailable: [
    '此时无法与{source}商量这趟同行。',
    '{source}眼下无法回应这次邀请。',
    '目前不能请{source}安排结伴出行。',
    '{source}此刻不具备同行的条件。',
    '这会儿还不能让{source}参与这趟行程。',
    '当前无法向{source}确认同行意愿。',
  ],
  source_ineligible: [
    '{source}目前不能离开此处与你同行。',
    '这趟出行不符合{source}可同行的条件。',
    '{source}眼下不适合被安排结伴出行。',
    '当前不能请{source}随你离开。',
    '{source}此时不能参加这趟同行。',
    '这次邀请超出了{source}目前可同行的范围。',
  ],
  recipient_unavailable: [
    '眼下无法安排与{recipient}会面。',
    '{recipient}目前不具备可会面的条件。',
    '这趟去见{recipient}的行程暂不能成立。',
    '此刻不能把与{recipient}会面列入安排。',
    '目前无法确认{recipient}可接受这次到访。',
    '去见{recipient}的安排眼下还行不通。',
  ],
  already_escorted: [
    '{source}已经在一趟同行之中。',
    '{source}此刻已有同行行程。',
    '眼下{source}正处在同行途中。',
    '{source}已有的那趟同行还未结束。',
    '{source}目前已有同行安排，不能再开一趟。',
    '当前的同行尚未结束，{source}暂不能另接一趟。',
  ],
  player_unavailable: [
    '你眼下还不具备启程的条件。',
    '以你当前的状态，还不能安排这趟同行。',
    '这会儿你还无法结伴动身。',
    '当前还不能让你开始这段行程。',
    '你的现状暂不允许此次结伴出行。',
    '需先恢复可行动的状态，再议同行。',
  ],
  player_busy: [
    '你眼下还有未结束的行动。',
    '你正忙于别的事，暂不能另起行程。',
    '当前行动尚未结束，无法再安排同行。',
    '你此刻脱不开身，不能另行启程。',
    '需先结束手头行动，才能商量这趟同行。',
    '你仍有正在进行的安排，暂不便结伴离开。',
  ],
  same_destination: [
    '你已在这次提议的目的地。',
    '目的地就是脚下这里，无须另起行程。',
    '这次提议的去处与你现在的位置相同。',
    '既然已在目的地，这趟同行便无路可走。',
    '你所在之处正是这次邀请要去的地方。',
    '这段行程的起点与终点重合。',
  ],
  unknown_route: [
    '你还没有掌握通往{destination}的可行路线。',
    '眼下没有你已知的路线通往{destination}。',
    '去{destination}的路尚未核实清楚。',
    '目前还不能沿已知道路前往{destination}。',
    '你掌握的路线还不足以走完这趟行程。',
    '需先弄清通往{destination}的道路。',
  ],
  insufficient_stamina: [
    '你眼下的体力不足以走完这段路。',
    '这趟路程所需的体力尚不够。',
    '以你当前的体力，还不能开始这段同行。',
    '你需要先歇歇，才有体力走这趟路。',
    '走完眼前这条路线，还需要更多体力。',
    '目前的体力还支撑不起这次结伴出行。',
  ],
  asleep: [
    '{source}此刻正在休息，无法动身。',
    '{source}还睡着，眼下不便商量同行。',
    '目前正是{source}睡下的时候。',
    '{source}尚未醒来，不能安排启程。',
    '此时{source}仍在睡眠之中。',
    '需待{source}醒来，再议这趟行程。',
  ],
  returning_home: [
    '{source}眼下需要归家。',
    '{source}此刻有归家的安排。',
    '这会儿{source}得先回去。',
    '{source}目前须顾及归家的行程。',
    '此时{source}不便偏离归家安排。',
    '{source}正需返家，不能另走这一趟。',
  ],
  on_duty: [
    '{source}此刻正在当值，不能离开。',
    '{source}眼下有值守之责。',
    '这会儿{source}须留在职责所在。',
    '{source}尚在值勤，无法随你出行。',
    '当前职责使{source}不能离岗。',
    '{source}当值未毕，还不能动身。',
  ],
  busy: [
    '{source}眼下忙得脱不开身。',
    '{source}此刻还有手头事务。',
    '这会儿{source}无暇安排出行。',
    '{source}正在忙别的事。',
    '当前事务让{source}暂时走不开。',
    '{source}还需先处理眼前的忙碌。',
  ],
  social_reserved: [
    '{source}眼下另有会面安排。',
    '{source}此刻还要顾及另一场会面。',
    '已有的会面占住了{source}这段空闲。',
    '{source}目前不便离开既定会面。',
    '这会儿{source}须先顾及已有的相会安排。',
    '{source}尚有别的会面要照应。',
  ],
  relationship: [
    '{source}还不愿与你结伴走这一趟。',
    '对于与你同行，{source}仍有保留。',
    '{source}暂时不愿接受这次同行邀请。',
    '这次邀请未能让{source}放心同行。',
    '{source}眼下还不想与你一道出发。',
    '说到这趟同行，{source}目前并无意愿。',
  ],
  daily_limit: [
    '{source}今日与你可安排的同行已达上限。',
    '{source}今天不能再添与你的同类同行。',
    '依你与{source}今日的同行记录，暂不能再加这一趟。',
    '你与{source}本日的同类同行安排已经满额。',
    '今日你与{source}可确认的同类同行次数已用尽。',
    '按今日你与{source}已有的安排，不能再添这趟同行。',
  ],
  quest_capacity: [
    '你目前未了的委托已经太多。',
    '你的任务簿暂时容不下新的约定。',
    '眼下你承接的事情已满，无法再添同行。',
    '需先理清手中委托，才能记下新约定。',
    '你目前没有余量承接这次同行约定。',
    '任务簿的现有安排已满，这趟暂记不下。',
  ],
};

export const PLEDGE_REASON_LINES: Readonly<Record<PledgeCopyReasonCode, readonly string[]>> =
  Object.freeze(Object.fromEntries(PLEDGE_REASON_CODES.map(reason => [
    reason, pool(REASON_STEMS[reason], reason === 'willing' ? WILLING : UNCONFIRMED),
  ])) as Record<PledgeCopyReasonCode, readonly string[]>);

const NO_PROOF = [
  '此事还不能作准。',
  '眼下只能据实相告。',
  '不能只凭一句话认定成行。',
  '说到同行，还需有确实的结果。',
  '未见实据的事，先不下断语。',
];
const JOURNEY = [
  '后面的路还需一步步走。',
  '抵达后的情形尚待亲历。',
  '能否见到{recipient}，还要看抵达时的情形。',
  '这段行程尚未结束。',
  '眼下仍须顾好脚下的路。',
];
const COMPLETED = [
  '能说准的是那次一同到场。',
  '这件事只记同行到场的经过。',
  '至于别的事情，还得另据实情。',
  '这趟路的结果已经有了着落。',
  '那一段结伴而行已有确实的结果。',
];
const UNSUCCESSFUL = [
  '这回不能记作成功会面。',
  '不能据此说已经见过{recipient}。',
  '这件事只能按实际结果记下。',
  '关于见面，眼下没有成功的结论。',
  '后来的说法也只能依这次结果。',
];

export const PLEDGE_FACT_LINES = Object.freeze({
  arrival_fact: pool([
    '{source}与一位同行者一道来到{destination}。',
    '{source}随一位同行者抵达了{destination}。',
    '{source}和一位同行者一同到达{destination}。',
    '一位同行者与{source}结伴来到{destination}。',
    '{source}与一位同行者出现在{destination}，两人一同到场。',
    '{source}和一位同行者共同走到了{destination}。',
  ], [
    '{recipient}在场看到了两人。',
    '{recipient}就在现场，见到了两人共同到场。',
    '{recipient}亲眼见到了这次共同抵达。',
    '这次两人同来的经过被在场的{recipient}见到。',
    '{recipient}当场见到了这两位来客。',
  ]),
  none: pool([
    '这次同行还没有可确认的结果。',
    '关于这趟行程，我眼下没有确实的消息。',
    '这次邀约是否成行，目前还不能断定。',
    '我还无法确认这次同行的经过。',
    '眼下没有足以说明这趟行程的事实。',
    '这次同行的情况还须核清。',
  ], NO_PROOF),
  en_route: pool([
    '这次同行约定已成立，你与{source}已经启程。',
    '你与{source}已按约动身，正在前往{destination}。',
    '同行已开始，{source}正在与你一道赶路。',
    '这趟约定已经生效，你们正在去{destination}的路上。',
    '{source}已与你同行，眼下尚在途中。',
    '你与{source}已经开始这段前往{destination}的行程。',
  ], JOURNEY),
  arrived_companion: pool([
    '咱们那一趟一起到了{destination}。',
    '那次同行，我与你一道抵达了{destination}。',
    '你我同行到{destination}的那段路，确实走完了。',
    '先前约定的这趟路，咱们一起走到了{destination}。',
    '那回结伴出行，你与我都到了{destination}。',
    '说起那次同行，咱们的确一道抵达了{destination}。',
  ], COMPLETED),
  arrived_witness: pool([
    '我亲眼见到你与{source}一道来到{destination}。',
    '你和{source}一同抵达{destination}时，我就在场。',
    '那次你随{source}到了{destination}，我是见着了的。',
    '我见过你与{source}一起走进{destination}的情形。',
    '你与{source}共同到场的那一幕，我在{destination}见到了。',
    '我在{destination}亲眼看见过你和{source}一道到来。',
  ], [
    '我知道的就是眼前见过的这一幕。',
    '至于你们私下如何约定，我不能凭这件事断言。',
    '这只说明你们一同到场。',
    '别的内情，单凭到场还说不准。',
    '我所说的是那次亲见的经过。',
  ]),
  not_witnessed: pool([
    '你与{source}到了{destination}，但这次没有见到{recipient}。',
    '这趟虽抵达{destination}，与{recipient}的会面却没有成行。',
    '你们走到了目的地，这次未能见着{recipient}。',
    '{source}与你同行到了{destination}，此行未能与{recipient}见面。',
    '这段路已经走到{destination}，但未能完成与{recipient}的会面。',
    '到达{destination}是实情，此次未见到{recipient}也是实情。',
  ], UNSUCCESSFUL),
  aborted: pool([
    '这趟同行已经中止。',
    '你与{source}的这次同行已提前停下。',
    '这次结伴行程在途中结束了。',
    '先前约定的同行已经主动停下。',
    '这趟前往{destination}的同行已被中止。',
    '你与{source}没有再继续这次行程。',
  ], UNSUCCESSFUL),
  failed: pool([
    '这趟同行未能完成。',
    '你与{source}的这次行程没有走成。',
    '此次前往{destination}的同行以失败结束。',
    '先前的同行约定未能顺利履行。',
    '这次结伴而行没能完成预定行程。',
    '你与{source}没能走完这趟同行。',
  ], UNSUCCESSFUL),
  expired: pool([
    '这次同行约定已经过期。',
    '先前约定的期限已经过去。',
    '这趟同行未能在约定期限内完成。',
    '你与{source}的同行约定已经到期失效。',
    '这次前往{destination}的约定已逾期。',
    '先前这份同行约定的有效期限已尽。',
  ], UNSUCCESSFUL),
});

export const PLEDGE_REUNION_LINES = Object.freeze({
  arrived_witnessed: pool([
    '又见到你，便想起咱们一起到{destination}的那趟路。',
    '你我曾一道抵达{destination}，那次同行已有结果。',
    '说起先前的往来，咱们一起走到过{destination}。',
    '咱们先前同行至{destination}的事，确实发生过。',
    '再提那次同行，你我都曾到了{destination}。',
    '旧话提起，咱们曾把去{destination}的那段路走完。',
  ], COMPLETED),
  not_witnessed: pool([
    '上回咱们到了{destination}，却没见成{recipient}。',
    '再说那趟同行，抵达了地方，却没完成与{recipient}的会面。',
    '咱们先前去过{destination}，那次未能见着{recipient}。',
    '你还记得那趟路吧，到了{destination}却未见到{recipient}。',
    '旧事说来，那次结伴抵达后没能与{recipient}见面。',
    '先前与你同行的那一回，走到了地方，却未见到{recipient}。',
  ], UNSUCCESSFUL),
  aborted: pool([
    '先前咱们那趟同行，后来中止了。',
    '再见到你，想起上回同行是提前停下的。',
    '说起那次约定，咱们没有继续走下去。',
    '上回去{destination}的同行，途中便停了。',
    '旧话提起，咱们那趟同行已经中止。',
    '咱们先前同行的那段路，后来主动停下了。',
  ], UNSUCCESSFUL),
  failed: pool([
    '先前与你约的那趟同行，没能完成。',
    '再提上回同行，咱们未能走完那段路。',
    '你我先前那次同行，结果未能成行到底。',
    '上回去{destination}的约定，没能顺利履行。',
    '旧事说起，咱们那次同行以失败结束。',
    '那回结伴而行，最终未能完成行程。',
  ], UNSUCCESSFUL),
  expired: pool([
    '先前那趟同行约定，期限已经过去了。',
    '说起上回的约定，咱们未能在期限内走完。',
    '你我之前定下的那次同行，早已到期失效。',
    '再提那份同行约定，如今已是逾期的旧事。',
    '上回去{destination}的约定，已过了有效期限。',
    '先前那次同行，最终没能赶在期限内完成。',
  ], UNSUCCESSFUL),
});
