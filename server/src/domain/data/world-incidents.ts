/**
 * WORLD-01-B · 世界事件的**模板数据**（规则在 `domain/world-incident/rules.ts`，契约在 `domain/world-incident/contracts.ts`）。
 * 只有数据，没有规则、没有 IO、不接任何入口——所以它本身不会让游戏里多出事件。事件种子是**闭集**：只有登记在这里的模板才能开事件。
 *
 * 唯一的模板：`heishui_surge`（黑水泽妖潮）。V1.1 要求"先复用，不与现有封印 / 黑水泽故事重复计数"，所以：
 *   · 触发用既有的公开派生事实 `route_unsafe`（商路安全度 ≤ 30），不新增世界变量、不碰 `qingyun_anomaly`（它已被 T-095 山林异兽与封印占用）；
 *   · 地点用既有地区 `qinglan_marsh`（黑水泽外缘，`CH3_REGIONS`）；
 *   · 后果落在既有变量 `route_safety` / `zhen_prosperity` 上，事实 id 由 WORLD-01-F 登记进 `data/facts.ts`。
 *
 * 数值的来历（均为起点，节奏由后续叶标定）：
 *   · 窗口 72 / 72 / 48 真实小时：用户已定"行动窗口不停表、每阶段不少于 48 小时"（D-LGE-DECIDED-20261023）。
 *   · 目标分与个人上限：每阶段个人上限 < 目标，单人不能独自完成；个人上限 + NPC 可计上限 ≥ 目标，一名玩家配合规则 NPC 仍可完成，
 *     所以低在线的小世界不会被锁死，也不会靠一个人刷完。
 *   · `amount` 的单位由 WORLD-01-C 按回执种类折算；这里只规定单次贡献计入的上限（`amountCap`）。
 */
import type { ContributionKind, IncidentOutcome, IncidentScope, PhaseResult } from '../world-incident/contracts.ts';

export type ActionPhaseKey = 'investigation' | 'preparation' | 'confrontation';
export type EnterPhaseKey = 'rumor' | ActionPhaseKey;
export const HOUR_MS = 60 * 60 * 1000;

export interface RegionalParticipants {
  readonly sects: readonly string[];
  readonly supportRole: import('./sects.ts').SectRole;
  readonly witness?: { readonly sectId: string; readonly role: import('./sects.ts').SectRole; readonly signedText: string; readonly pendingText: string };
  readonly scopedVar?: { readonly key: import('./chapter2-world.ts').Chapter2VarKey; readonly deltas: Readonly<Record<IncidentOutcome, number>> };
}

export interface PhaseRule {
  /** 本阶段的 UTC 行动窗口（毫秒），不得短于 48 小时 */
  readonly windowMs: number;
  /** 达成目标所需分数 */
  readonly target: number;
  /** 每种贡献的单位分；本阶段允许的每一种贡献都必须有 */
  readonly weights: Readonly<Partial<Record<ContributionKind, number>>>;
  /** 单次贡献计入的 amount 上限 */
  readonly amountCap: Readonly<Partial<Record<ContributionKind, number>>>;
  /** 一个人在本阶段最多能贡献的分数 */
  readonly actorCap: number;
}
/** public = world 受众；sect = 各宗事务堂的 scene 受众（由接线叶逐宗展开） */
export interface LineSet { readonly public: string; readonly sect: string }
export interface IncidentConsequence { readonly facts: readonly string[]; readonly varDeltas: Readonly<Record<string, number>> }
/**
 * ★ 地区型事件的配置（凡俗一片地区里发生、只在这片地区登记与显示的世界事件，例如商路封锁、灵脉争夺）。
 * 规则代码只读这里，不按模板 id 写死分支：新增同类事件 = 写一份带 `regional` 的模板数据。
 *   · 只在 `region`（`announcementRegionLocations`）里的地点登记贡献、显示进度；已领功勋的人在别处也能看到自己的结算；
 *   · 只收 `acceptedKinds` 里的贡献，不接宗门职责路径，开局与各阶段公告不发各宗事务堂；
 *   · 开局源：世界演化里某个变量跨入某档的回执（落库时捕获，`maxAgeDays` 个世界日内有效；每次启动/开关打开后只认新的）；
 *   · 结算可改一对势力关系（有界，记入结算账、可复核）。
 */
export interface RegionalIncidentPolicy {
  readonly region: string;
  readonly participants?: RegionalParticipants;
  readonly acceptedKinds: readonly ContributionKind[];
  /** 不在本地区时拒收贡献的提示 */
  readonly wrongRegionText: string;
  readonly source: {
    /** key：世界变量名（WorldVarKey；这里用 string，本数据文件只依赖契约） */
    readonly region: string; readonly key: string; readonly toBand: string; readonly minTo: number;
    readonly maxAgeDays: number;
    /** world_meta 里记最近一次开局源的键（已上线模板保持原键，避免升级丢失） */
    readonly metaKey: string;
    /** 根因前缀：rootCauseId = 前缀 + ':' + 源事件 id */
    readonly rootPrefix: string;
  };
  readonly relation?: { readonly a: string; readonly b: string; readonly deltas: Readonly<Record<IncidentOutcome, number>> };
  /** 结算时的名册句（区域投递） */
  readonly settlementText: string;
  /** 进行中占用官道：世界演化的商路自然恢复暂停 */
  readonly occupiesRoute?: true;
  readonly ui: {
    readonly panelTitle: string;
    readonly panelNotice: string;
    readonly labels: Readonly<Partial<Record<ContributionKind, string>>>;
    readonly phaseNames: Readonly<Partial<Record<'rumor' | ActionPhaseKey | 'settlement', string>>>;
    readonly searchLabel: string;
    readonly missingEventHint: string;
  };
}
export interface IncidentTemplate {
  readonly id: string;
  readonly title: string;
  readonly scope: IncidentScope;
  /** 开事件的条件：一条已登记的公开派生事实为真 */
  readonly triggerFact: string;
  /** 异兆需要经过多少世界刻才算传开（世界冻结时不流逝） */
  readonly rumorTicks: number;
  readonly phases: Readonly<Record<ActionPhaseKey, PhaseRule>>;
  /** 规则 NPC 的贡献最多计入目标的百分之几（永远不替玩家完成） */
  readonly npcCapPct: number;
  /** 玩家作出有效贡献后，每阶段一次的规则支援。 */
  readonly npcSupport?: Readonly<Partial<Record<ActionPhaseKey, {
    readonly actorId: string; readonly kind: ContributionKind; readonly amount: number; readonly text: string;
  }>>>;
  readonly merit: { readonly perActorCap: number; readonly totalCap: number; readonly outcomePct: Readonly<Record<IncidentOutcome, number>> };
  /** 地区型事件的配置；没有它就是原「全服 + 各宗事务堂」口径（黑水泽妖潮、金丹后事件） */
  readonly regional?: RegionalIncidentPolicy;
  readonly consequences: Readonly<Record<IncidentOutcome, IncidentConsequence>>;
  /** AI_OFF 下的全部台词；AI 最多润色这些句子，不判定、不写数值 */
  readonly lines: {
    readonly enter: Readonly<Record<EnterPhaseKey, LineSet>>;
    readonly result: Readonly<Record<ActionPhaseKey, Readonly<Record<PhaseResult, LineSet>>>>;
    readonly outcome: Readonly<Record<IncidentOutcome, LineSet>>;
    readonly contributed: Readonly<Record<ContributionKind, string>>;
    readonly settled: { readonly participated: string; readonly absent: string };
  };
}

export const HEISHUI_SURGE: IncidentTemplate = Object.freeze({
  id: 'heishui_surge', title: '黑水泽妖潮', scope: Object.freeze({ kind: 'region' as const, id: 'qinglan_marsh' }),
  triggerFact: 'route_unsafe', rumorTicks: 12,
  phases: Object.freeze({
    investigation: Object.freeze({ windowMs: 72 * HOUR_MS, target: 6, weights: Object.freeze({ investigate: 1, confirm: 2, clear: 2 }), amountCap: Object.freeze({ investigate: 3, confirm: 3, clear: 3 }), actorCap: 4 }),
    preparation: Object.freeze({ windowMs: 72 * HOUR_MS, target: 8, weights: Object.freeze({ donate: 1, repair: 2, quota: 2 }), amountCap: Object.freeze({ donate: 4, repair: 4, quota: 4 }), actorCap: 5 }),
    confrontation: Object.freeze({ windowMs: 48 * HOUR_MS, target: 6, weights: Object.freeze({ combat: 2, relief: 1 }), amountCap: Object.freeze({ combat: 2, relief: 3 }), actorCap: 4 })
  }),
  npcCapPct: 50,
  merit: Object.freeze({ perActorCap: 12, totalCap: 60, outcomePct: Object.freeze({ success: 100, partial: 60, failure: 25 }) }),
  consequences: Object.freeze({
    success: Object.freeze({ facts: Object.freeze(['heishui_surge_repelled']), varDeltas: Object.freeze({ route_safety: 15, zhen_prosperity: 5 }) }),
    partial: Object.freeze({ facts: Object.freeze(['heishui_surge_contained']), varDeltas: Object.freeze({ route_safety: 5 }) }),
    failure: Object.freeze({ facts: Object.freeze(['heishui_surge_overrun']), varDeltas: Object.freeze({ route_safety: -10, zhen_prosperity: -5 }) })
  }),
  lines: Object.freeze({
    enter: Object.freeze({
      rumor: Object.freeze({ public: '官道上不太平，泽边传来异响，走镖的说黑水泽的水又黑了几分。', sect: '事务堂收到商队口信：黑水泽外缘近来有野物异动，尚未查实。' }),
      // 进入某阶段的台词不许预设上一阶段的结果（无人参与时上一阶段什么也没发生）：一律写中性的现状
      investigation: Object.freeze({ public: '黑水泽外缘的异动传开了，来路如何，还没人说得清。', sect: '事务堂张贴告示：招人去黑水泽外缘探查异动，线索按实报。' }),
      preparation: Object.freeze({ public: '泽岸的人家和商队开始备料设防，药材、符料和人手都在催。', sect: '事务堂告示：设防所需药材、符料和人手，按贡献登记。' }),
      confrontation: Object.freeze({ public: '妖潮压向泽岸，守不守得住，就看此刻。', sect: '事务堂告示：泽岸告急，能战者可前往助阵，亦可随队医治伤员。' })
    }),
    result: Object.freeze({
      investigation: Object.freeze({
        met: Object.freeze({ public: '泽边的异动查清了来路。', sect: '探查已有结果，线索入册。' }),
        timed_out: Object.freeze({ public: '泽边的异动只查到一半，来路仍有争议。', sect: '探查未竟，线索不全，期限已过。' }),
        no_participation: Object.freeze({ public: '没有人去查泽边的异动，消息渐渐冷了。', sect: '探查无人应招，告示已撤。' })
      }),
      preparation: Object.freeze({
        met: Object.freeze({ public: '泽岸的设防备齐了。', sect: '设防物料足额登记。' }),
        timed_out: Object.freeze({ public: '泽岸的设防只备了一部分。', sect: '设防物料不足，期限已过。' }),
        no_participation: Object.freeze({ public: '泽岸无人备料，设防仍是空的。', sect: '设防无人应招，物料账上是空的。' })
      }),
      confrontation: Object.freeze({
        met: Object.freeze({ public: '妖潮被挡在了泽岸之外。', sect: '泽岸守住了，参与者功劳入册。' }),
        timed_out: Object.freeze({ public: '守岸的人拼到了最后，妖潮没能击退。', sect: '泽岸之战未竟，期限已过。' }),
        no_participation: Object.freeze({ public: '没有人守岸，妖潮长驱而入。', sect: '泽岸无人应战。' })
      })
    }),
    outcome: Object.freeze({
      success: Object.freeze({ public: '黑水泽妖潮已被击退，官道重新有了人气。', sect: '此役告捷，事务堂记下各方功劳。' }),
      partial: Object.freeze({ public: '泽岸勉强保住，官道一带仍有损伤，商旅小心前行。', sect: '此役勉强了结，损失与功劳一并入册。' }),
      failure: Object.freeze({ public: '妖潮压垮了泽岸，官道一带更不太平。', sect: '此役失利，事务堂记下教训。' })
    }),
    contributed: Object.freeze({
      investigate: '你为探查添了线索，记 {points} 分。', confirm: '你核实了一条线索，记 {points} 分。', clear: '你完成援泽清障试炼，记 {points} 分。',
      donate: '你捐出了物料，记 {points} 分。', repair: '你修补了设防，记 {points} 分。', quota: '你交上了宗门配额，记 {points} 分。',
      combat: '你完成援泽实战试炼，记 {points} 分。', relief: '你救治了伤员，记 {points} 分。'
    }),
    settled: Object.freeze({ participated: '此役你的功劳已记入：功勋 {points}。', absent: '此役你未参与，不记功劳。' })
  })
});

export const ROUTE_BLOCKADE_ID = 'route_blockade_v1';
export const ROUTE_BLOCKADE_READY = 'route_blockade_ready';
export const ROUTE_BLOCKADE_RELATION = { a: 'qinglan_yamen', b: 'yunji_market' } as const;
export const ROUTE_BLOCKADE_RELATION_DELTAS = Object.freeze({ success: 6, partial: 2, failure: -4 });
const regionalLine = (text: string): LineSet => Object.freeze({ public: text, sect: text });

export const ROUTE_BLOCKADE: IncidentTemplate = Object.freeze({
  id: ROUTE_BLOCKADE_ID, title: '商路封锁', scope: Object.freeze({ kind: 'region' as const, id: 'qingshi' }),
  triggerFact: ROUTE_BLOCKADE_READY, rumorTicks: HEISHUI_SURGE.rumorTicks,
  phases: HEISHUI_SURGE.phases, npcCapPct: HEISHUI_SURGE.npcCapPct, merit: HEISHUI_SURGE.merit,
  regional: Object.freeze({
    region: 'qingshi',
    acceptedKinds: Object.freeze(['investigate', 'donate', 'repair', 'relief'] as const),
    wrongRegionText: '请到青石镇一带再办理这次接应。',
    source: Object.freeze({ region: 'zhen', key: 'zhen_food_pressure', toBand: 'high', minTo: 70, maxAgeDays: 7,
      metaKey: 'world_incident:route_blockade_source', rootPrefix: 'route_blockade' }),
    relation: Object.freeze({ ...ROUTE_BLOCKADE_RELATION, deltas: ROUTE_BLOCKADE_RELATION_DELTAS }),
    settlementText: '差房收存了官道接应名册，出力的人可以核对自己的功劳。',
    occupiesRoute: true as const,
    ui: Object.freeze({
      panelTitle: '天下告示 · 世界事件',
      panelNotice: '在青石镇一带可登记官道接应。',
      labels: Object.freeze({ investigate: '登记官道线索', donate: '捐助接应', repair: '交修车物料', relief: '交救护药物' }),
      phaseNames: Object.freeze({ confrontation: '接应' }),
      searchLabel: '细搜官道线索',
      missingEventHint: '尚无可登记的本人探索收获，请到南去官道细搜。'
    })
  }),
  npcSupport: Object.freeze({
    investigation: Object.freeze({ actorId: 'yamen_scouts', kind: 'investigate', amount: 2, text: '差役循着你们报的线索，补查了险段的车辙。' }),
    preparation: Object.freeze({ actorId: 'market_merchants', kind: 'donate', amount: 3, text: '坊市商户见有人接应，又凑来一批修车料。' }),
    confrontation: Object.freeze({ actorId: 'yamen_relief', kind: 'relief', amount: 2, text: '巡役带来担架，帮接应的人转运伤者。' })
  }),
  consequences: Object.freeze({
    success: Object.freeze({ facts: Object.freeze(['route_blockade_reopened']), varDeltas: Object.freeze({ route_safety: 6, zhen_prosperity: 2 }) }),
    partial: Object.freeze({ facts: Object.freeze(['route_blockade_limited']), varDeltas: Object.freeze({ route_safety: 2 }) }),
    failure: Object.freeze({ facts: Object.freeze(['route_blockade_held']), varDeltas: Object.freeze({ route_safety: -3, zhen_prosperity: -2 }) })
  }),
  lines: Object.freeze({
    enter: Object.freeze({
      rumor: regionalLine('粮铺前排起长队，听说运粮的货队困在了官道上。'),
      investigation: regionalLine('货队尚未回来，差役请熟路的人去看看车辙断在何处。'),
      preparation: regionalLine('官道上已在筹备接应，差役与商贩收集修车和救护的物资。'),
      confrontation: regionalLine('接应的人已到官道，伤者须先救治，货队还在等着脱困。')
    }),
    result: Object.freeze({
      investigation: Object.freeze({ met: regionalLine('货队停在何处已经查明。'), timed_out: regionalLine('只找到些断续车辙，货队下落仍待核实。'), no_participation: regionalLine('无人走过险段，商会还没拿到实地消息。') }),
      preparation: Object.freeze({ met: regionalLine('修车和接应物资已经备齐。'), timed_out: regionalLine('备下的物资只够接应一部分人。'), no_participation: regionalLine('无人送来接应物资，差役只能先到路口守候。') }),
      confrontation: Object.freeze({ met: regionalLine('接应的人已把伤者从险段带了出来。'), timed_out: regionalLine('有人脱困，剩下的人和货还在险段。'), no_participation: regionalLine('险段无人应援，货队没能脱困。') })
    }),
    outcome: Object.freeze({
      success: regionalLine('滞留的货队回来了，郡府与商会一同接续运粮。'),
      partial: regionalLine('部分货队已经回镇，余下货物仍须等人接应。'),
      failure: regionalLine('货队未能脱困，商会暂缓发货，郡府仍在查问。')
    }),
    contributed: Object.freeze({ ...HEISHUI_SURGE.lines.contributed,
      investigate: '你登记了官道上的真实线索，记 {points} 分。',
      donate: '你交付接应物资，记 {points} 分。',
      repair: '你交付修车物料，记 {points} 分。',
      relief: '你交付救护药物，记 {points} 分。'
    }),
    settled: HEISHUI_SURGE.lines.settled
  })
});

export const SPIRIT_VEIN_READY = 'spirit_vein_dispute_ready';
export const SPIRIT_VEIN_DISPUTE = Object.freeze({
  id: 'spirit_vein_dispute_v1', title: '灵脉争夺 · 两宗会勘', scope: Object.freeze({ kind: 'region', id: 'qingshi' }),
  triggerFact: SPIRIT_VEIN_READY, rumorTicks: 12,
  phases: Object.freeze({
    investigation: Object.freeze({ ...HEISHUI_SURGE.phases.investigation, windowMs: 48 * HOUR_MS, target: 4, actorCap: 3 }),
    preparation: Object.freeze({ ...HEISHUI_SURGE.phases.preparation, windowMs: 48 * HOUR_MS, target: 6, actorCap: 4 }),
    confrontation: Object.freeze({ ...HEISHUI_SURGE.phases.confrontation, windowMs: 48 * HOUR_MS, target: 4, actorCap: 3 })
  }),
  npcCapPct: 40, merit: HEISHUI_SURGE.merit,
  regional: Object.freeze({
    region: 'qingshi', acceptedKinds: Object.freeze(['investigate', 'repair', 'relief'] as const),
    wrongRegionText: '请到青石一带办理这次会勘。',
    source: Object.freeze({ region: 'zhen', key: 'zhen_prosperity', toBand: 'thriving', minTo: 55, maxAgeDays: 30,
      metaKey: 'world_incident:spirit_vein_dispute_source', rootPrefix: 'spirit_vein_dispute' }),
    relation: Object.freeze({ a: 'qingyun', b: 'cangling_sword', deltas: Object.freeze({ success: 8, partial: 2, failure: -5 }) }),
    participants: Object.freeze({
      sects: Object.freeze(['qingyun', 'cangling_sword']),
      supportRole: 'officer',
      witness: Object.freeze({ sectId: 'danxia', role: 'officer',
        signedText: '丹霞谷执事已核对封签与交接记录。', pendingText: '交接记录已留存，待丹霞谷执事复核。' }),
      scopedVar: Object.freeze({ key: 'qingyun_spirit', deltas: Object.freeze({ success: 4, partial: 1, failure: -3 }) })
    }),
    settlementText: '两宗分别收存会勘名册，参与弟子可核对自己的功劳。',
    ui: Object.freeze({
      panelTitle: '两宗会勘', panelNotice: '在册弟子可到青石办理会勘。',
      labels: Object.freeze({ investigate: '登记封签线索', repair: '交付会勘修材', relief: '交付救治药物' }),
      phaseNames: Object.freeze({ rumor: '抄单', investigation: '调查', preparation: '筹备', confrontation: '接应', settlement: '交割' }),
      searchLabel: '细搜官道路签', missingEventHint: '请到南去官道细搜，再提交本阶段的本人行迹。'
    })
  }),
  npcSupport: Object.freeze({
    investigation: Object.freeze({ actorId: 'sect_receipt_clerk', kind: 'investigate', amount: 1, text: '一位当事宗门同门核过封签，送来补录的线索。' }),
    preparation: Object.freeze({ actorId: 'sect_material_clerk', kind: 'repair', amount: 1, text: '一位当事宗门同门按名册送来了支架与修材。' }),
    confrontation: Object.freeze({ actorId: 'sect_recovery_clerk', kind: 'relief', amount: 1, text: '一位当事宗门同门备了担架，帮忙接应搬运人。' })
  }),
  consequences: Object.freeze({
    success: Object.freeze({ facts: Object.freeze(['spirit_vein_handover']), varDeltas: Object.freeze({}) }),
    partial: Object.freeze({ facts: Object.freeze(['spirit_vein_deferred']), varDeltas: Object.freeze({}) }),
    failure: Object.freeze({ facts: Object.freeze(['spirit_vein_withdrawn']), varDeltas: Object.freeze({}) })
  }),
  lines: Object.freeze({
    enter: Object.freeze({
      rumor: regionalLine('同一批护脉用料多了一张领料单，两宗约在青石会勘。'),
      investigation: regionalLine('两宗请在册弟子到官道核对封签与行迹。'),
      preparation: regionalLine('接应需用的支架和封签正在筹备。'),
      confrontation: regionalLine('搬运人仍在险段，请先接人，再核交货次序。')
    }),
    result: Object.freeze({
      investigation: Object.freeze({ met: regionalLine('封签和旧单都已找到。'), timed_out: regionalLine('部分封签已经核清。'), no_participation: regionalLine('两宗没有收到新的行迹。') }),
      preparation: Object.freeze({ met: regionalLine('支架与修材已经备齐。'), timed_out: regionalLine('只收到了部分修材。'), no_participation: regionalLine('名册还没收到修材。') }),
      confrontation: Object.freeze({ met: regionalLine('搬运人已平安撤出。'), timed_out: regionalLine('部分搬运人已经脱险。'), no_participation: regionalLine('险段等不到接应，交割仍须暂停。') })
    }),
    outcome: Object.freeze({
      success: regionalLine('两宗互认封签，照会勘簿依次领料。'),
      partial: regionalLine('人员已接回，两宗先领已核清的材料。'),
      failure: regionalLine('两份领料单没能核清，争议材料继续封存。')
    }),
    contributed: Object.freeze({ ...HEISHUI_SURGE.lines.contributed,
      investigate: '你登记了封签线索，记 {points} 分。',
      repair: '你交了会勘修材，记 {points} 分。',
      relief: '你交了救护药物，记 {points} 分。'
    }),
    settled: HEISHUI_SURGE.lines.settled
  })
} satisfies IncidentTemplate);

/** 事件种子白名单：只有登记在这里的模板才能开事件 */
export const WORLD_INCIDENT_TEMPLATES: Readonly<Record<string, IncidentTemplate>> = Object.freeze({
  [HEISHUI_SURGE.id]: HEISHUI_SURGE, [ROUTE_BLOCKADE.id]: ROUTE_BLOCKADE, [SPIRIT_VEIN_DISPUTE.id]: SPIRIT_VEIN_DISPUTE
});
export const incidentTemplateOf = (id: string): IncidentTemplate | undefined => (Object.hasOwn(WORLD_INCIDENT_TEMPLATES, id) ? WORLD_INCIDENT_TEMPLATES[id] : undefined);
