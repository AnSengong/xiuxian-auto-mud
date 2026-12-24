/**
 * 前后端契约类型（与 server/src/domain/types.ts + runtime 的快照结构对齐）。
 * 改这里必须同步服务端，反之亦然。
 */

export type EventKind =
  | 'sys' | 'good' | 'bad' | 'say' | 'epic'
  | 'move' | 'chat' | 'join' | 'leave' | 'combat'
  /* M3 档位（T-014 预置）。T-018 起 combat_* / damage / unit_died 真正会被产出，
     前端必须能渲染它们 —— 拿到未知档位会掉样式，而不是报错。 */
  | 'learn' | 'equip' | 'explore'
  | 'combat_start' | 'combat_hit' | 'damage' | 'unit_died';

/** 事件可见范围（与服务端 types.ts 的 EventAudience 对齐） */
export type EventAudience = 'self' | 'scene' | 'world';

export interface GameEvent {
  talkActorId?: string;
  talkTurnId?: string;
  talkReply?: true;
  replySource?: 'rule'|'model'|'fallback';
  /** Server-classified arrival greeting for this player, not a client-derived relationship. */
  arrivalGreetingFor?: string;
  backgroundKind?: string;
  t: EventKind;
  text: string;
  /** ★ T-202：发生时的世界刻（动作响应与开场也带；见闻按它标时辰、排先后） */
  tick?: number;
  audience?: EventAudience;
  loc?: string;
  actor?: string | null;
  speaker?: string;
  /** 「我的行迹」标记（P3）：true = 与本人直接相关、值得长期回看（/events?scope=memo） */
  memo?: boolean;
  /** ★ T-177：只记行迹、不上日志（同次动作里第二条起推进的线）。日志按它跳过，手记照读 */
  journalOnly?: true;
  /** 「对谁说」（P2）：说话类事件可选的交谈对象（显示名由服务端拼好） */
  targetId?: string;
  targetType?: 'player' | 'npc';
  targetName?: string;
  /** 交谈对象（动作响应里的内存事件才有；落库回放的事件没有） */
  npcId?: string;
  /**
   * ★ T-168：「他在想」占位白描的标记（服务端 talk 的 AI 分支附带的载荷）。
   * 前端**只看它在不在**（判断这一条是不是占位、之后要等他的回答），不读其中任何字段。
   */
  freeDialogue?: unknown;
  ambientChat?: unknown;
}

/** 落库后的事件带 id / 时间戳 / 世界刻，供增量拉取 */
export interface StoredEvent extends GameEvent {
  id: number;
  at: number;
  tick: number;
  /**
   * 展示文本是否已由 AI 润色过（M5-A / T-040）。
   *
   * ⚠️ 服务端已经把 `text` 换成了润色后的版本（`COALESCE(polish_text, text)`），
   * 前端**不需要**做任何拼接。这个标志**只用于样式**（例如给润色过的句子加一层极淡的底），
   * **不参与任何逻辑判断** —— 前端不得据此改变渲染内容（铁律 6）。
   */
  polished?: boolean;
}

/**
 * ★ **展示事件（M5-D / T-057）** —— 与 `StoredEvent` 是**两个 id 空间**。
 *
 * 服务端把"世界真实发生的事"（Domain Event，落 `world_events`、占权威 id）与
 * "只为让屏幕上有字而写的白描"（Presentation Event）分成了两条流：
 *
 * | | 权威事件 | 展示事件（本类型） |
 * |---|---|---|
 * | id | `world_events.id`（进 Knowledge / Memory / 升格） | `pid`（**只**用于前端去重与游标） |
 * | 落库 | 是 | 否（内存通道，**不承诺刷新回放**） |
 * | 游标 | 按地点的 `eventCursor` | 按地点的 `presentationCursor` |
 *
 * ⚠️ **前端绝不许把 `pid` 当成事件 id 用**：它不是一个世界事实的引用，
 * 拿去喂 `eventCursor` 会永久漏掉真实事件。
 */
export interface PresentationItem {
  talkTurnId?: string;
  talkReply?: true;
  replySource?: 'rule'|'model'|'fallback';
  arrivalGreetingFor?: string;
  /** 展示事件的原 NPC，对象切换后仍按此归属。 */
  npcId?: string;
  /** 服务端全局单调的展示序号（**不是** `world_events.id`） */
  pid: number;
  t: EventKind;
  text: string;
  loc?: string;
  speaker?: string;
  at: number;
  tick: number;
  /** 已由 AI 润色（只用于样式，同 `StoredEvent.polished`） */
  polished?: boolean;
  /** 可见范围（服务端 `presentation.ts` 一直在发；T-168 用它认出「只对我说的那句回答」） */
  audience?: EventAudience;
}

/** 有界区间查询的分页结果；hasMore 在服务端用多读一条确定。 */
export interface EventPage {
  ok: boolean;
  events: StoredEvent[];
  loc: string;
  hasMore: boolean;
  nextAfter: number;
  limit: number;
}

export interface ItemStack {
  name: string;
  n: number;
  quest?: { questId: string; role: 'delivery' | 'fetch' };
}

export interface InventoryItemView extends ItemStack {
  /** Server-projected confirmation text for consumption with no recovery gain. */
  useWarning?: string;
  comparison?: import('../../../server/src/shared/scene-settlement.ts').EquipmentComparison;
  key?: string;
  custodyText?: string;
  equipmentLabel?: string;
  /** C2-15：由服务端解析；可选兼容旧快照。 */
  grade?: 'mortal' | 'low' | 'mid' | null;
  gradeName?: string;
  desc: string;
  category: string;
  equipped: boolean;
  actions: Array<{ label: string; disabled?: boolean; action: ActionBody }>;
}

/* ============================================================================
 * ★ T-077 / T-078 / T-080：动态任务面板的**展示视图**
 *
 * ⚠️ 服务端契约在 `server/src/game/quest-runner.ts` 的 `QuestView`（改这里必须同步那边）。
 * 前端**不做任何计算**：目标文案、进度、奖励说明、处境都直接渲染。
 * ========================================================================== */

/** 一条目标的展示形态 */
export interface QuestObjectiveView {
  /** 已拼好的中文目标（"前往镇中心"这类），前端直接显示 */
  text: string;
  done: boolean;
}

export interface QuestView {
  handoverAbandon?: { text: string };
  peerControls?: import('../../../server/src/shared/sect-peer-view.ts').PeerQuestControls;
  id: string;
  questType: string;
  issuerNpcId: string;
  /** 谁托你办（显示名，服务端解析） */
  issuerName: string;
  premise: string;
  motivation: string;
  /** 目标是否全达成（"这些事做完了吗"） */
  status: 'active' | 'completed';
  /** ★ 这桩事的处境（"处到哪一步了"）—— 面板据此分组与决定要不要显示"接下" */
  state: 'offered' | 'active' | 'completed' | 'expired' | 'closed';
  /** ★ 玩家应下了吗 */
  accepted: boolean;
  progress: { done: number; total: number };
  objectives: QuestObjectiveView[];
  createdAtTick: number;
  /** 到期刻（缺省 = 不会过期） */
  expiresAt?: number;
  /** ★ T-128：同一个时限的玩家口径（"还剩 N 个时辰（第 D 日 X时前）" / "已到期"），服务端拼好 */
  expiresText?: string;
  acceptanceDeadlineText?: string;
  deadlineNotice?: { key: string; level: 'soon' | 'urgent' | 'expired'; text: string };
  /** 锁定的奖励说明（规则文本，服务端拼好） */
  rewardText: string;
  /** ★ T-096：`state === 'closed'`（已了结）时的原因（服务端判好；前端只挑标签） */
  closedReason?: 'resolved_by_other' | 'resolved_by_self_unaccepted';
}

/**
 * ★ M7-09：**玩家引导的一行**（「我现在该做什么」）。
 *
 * ⚠️ 服务端契约在 `server/src/domain/questline.ts` 的 `QuestGuidance`（改这里必须同步那边）。
 * `stageTitle` 与 `hint` **全部来自服务端线表** —— 前端只渲染，一个字符都不拼
 * （`hint` 字面量出现在前端 = 契约破坏，由 `m7-09-guidance.test.ts` 扫描守卫）。
 */
export interface QuestGuidance {
  target?: { quickKeys?: string[]; npcId?: string; martial?: boolean; go?: string };
  purpose?: string;
  storyTag?: string;
  line: string;
  /** 线名（"求仙" / "回春堂的药单"） */
  title: string;
  /** 该做的那一级（已达阶段 + 1） */
  stage: number;
  /** 该级的名称（"酒肆传闻" / "得功法"） */
  stageTitle: string;
  /** 该级的 hint（服务端线表原文） */
  hint: string;
  /** ★ T-163：这一级要去的地点 id（服务端给；没有 ⇒ 不带这个键 ⇒ 不显示「前往」） */
  go?: string;
  /** ★ T-240：这条线此路已断（服务端判定；没断 ⇒ 不带这个键） */
  broken?: true;
}

/** 已学功法（服务端拼好的展示视图，前端不查表） */
export interface ArtView {
  main?: boolean;
  canSelectMain?: boolean;
  mainLabel?: string;
  key: string;
  name: string;
  grade: string;
  cult: number;
  desc: string;
}

/** 装备槽现状（含槽位中文名 —— 加一个槽位不该要改前端） */
export interface SlotView {
  slot: string;
  slotName: string;
  item: string | null;
}

/** 背包里可装备的东西（丹药与材料不会出现在这里） */
export interface EquipableView {
  name: string;
  n: number;
  slot: string;
  slotName: string;
  equipped: boolean;
}

export interface PlayerSnap {
  id: string;
  /** ★ T-159：已绑定邮箱（游客账号没有这个键，不是空串） */
  email?: string;
  /** ★ T-165：入世小传 / 外貌 / 口头禅（纯展示；存量角色没有这个键） */
  birth?: { bio: string; appearance: string; catchphrase: string };
  demographics?: { gender: '男' | '女'; age: number; ageLabel: string };
  age?: {
    birthAge: number;
    ageYears: number;
    ageMonthsRemainder: number;
    ageLabel: string;
    lifespanMax: number;
    remainingYears: number;
    ratio: number;
    lifeStage: string;
    lifeStageLabel: string;
    nearLimit: boolean;
    limitReached: boolean;
    bonusLifespanYears: number;
    pillExtendedYears: number;
    pillCapYears: number;
    eventMonths: number;
    worldMonths: number;
    worldYearsElapsed: number;
  };
  name: string;
  root: string;
  rootName: string;
  body: string;
  bodyName: string;
  origin: string;
  originName: string;
  realm: number;
  realmName: string;
  cult: number;
  cultNeed: number;
  hp: number;
  hpMax: number;
  mp: number;
  mpMax: number;
  mpName?: string;
  foundationView?: { label: string; lines: string[] } | null;
  breakthroughView?: BreakthroughView | null;
  cultivation?: import('../../../server/src/domain/cultivation/stage.ts').CultivationStage;
  foundationPreparation?: import('../../../server/src/shared/foundation-view.ts').FoundationPreparationView | null;
  /** CH3-SPAR-01：此处可切磋的同门 / 长老（服务端判好；功能关闭或非弟子 ⇒ null） */
  spar?: import('../../../server/src/shared/spar-view.ts').SparView | null;
  sectView?: import('../../../server/src/shared/sect-view.ts').SectView | null;
  /** 基础攻击（掷命 + 境界成长） */
  atk: number;
  /** 算上装备后的实际攻击 —— 界面展示用这个 */
  atkTotal: number;
  /** 服务端当前已佩装备的总防御；旧服务端未下发时不显示。 */
  defTotal?: number;
  stones: number;
  items: ItemStack[];
  inventoryView?: InventoryItemView[];
  loc: string;
  online: boolean;
  /** 我已踏足的地点（组 A 修正：原为全服口径） */
  visited: Record<string, number>;
  /** 已学功法 key */
  arts: string[];
  /** 主线阶段（T-019 使用） */
  quests: Record<string, number>;
  /** 装备槽原始映射：槽位 -> 物品名 */
  equip: Record<string, string | null>;
  /* ---- M3 面板的展示视图（T-020）：服务端拼好，前端只渲染 ---- */
  artsView: ArtView[];
  /** 已得授、尚未习成的功法 —— 面板据此显示「可参悟」 */
  /** ★ T-174b：`costLabel` 由服务端拼好（旧服务端没有 ⇒ 不显示） */
  pendingView: Array<{ key: string; name: string; grade: string; costLabel?: string }>;
  /** 由服务端判断资格；凡人武艺不属于 arts。 */
  chapterTalks: Array<{ line?: string; submission?: boolean; npcId: string; name: string; label: string; canTalk: boolean; reason: string; costLabel: string; detail: string }>;
  martialView: {
    name: string; desc: string; learned: boolean; canLearn: boolean;
    reason: string; actionName: string; actionLabel: string; costLabel: string;
    /** ★ T-176：练到哪一式（服务端拼好的一行字；没学过为空） */
    progress: string;
  };
  slots: SlotView[];
  equipables: EquipableView[];
}

export interface BreakthroughView {
  canCultivate: boolean;
  attemptSeq: number; canAttempt: boolean; reason: string; quiet: boolean; known: boolean; readiness: string;
  preparationHint: string;
  ganwu: number; demon: boolean; cooldownLeftSec: number; experienceComplete: boolean; experiencePending: boolean; experienceHint: string;
  clear: { name: string; remaining: number } | null; cultivation: { name: string; remaining: number } | null;
  receipt: { seq: number; realm: number; at: number; success: boolean; mode: string; loss: number;
    ganwuBefore: number; ganwuAfter: number; pills: string[]; text: string } | null;
  supplies: { name: string; n: number; kind: string; desc: string; canUse: boolean }[];
  topics: { id: string; name: string; learned: boolean; canRead: boolean }[];
  notes: { noteId: string; text: string; loc: string; npcId?: string; from?: string }[];
  /* ★ C2-11d / D-310：经历进度、缺项去处、跟前可请教的师长、经历记录（全部服务端拼好；旧服务端缺省） */
  experience?: { gate: 3 | 6 | 9; name: string; step: number; total: number; stepName: string; place: string; loc: string; atPlace: boolean;
    issuer?: string; ready: boolean; blocker: string; choices: { id: string; label: string }[] } | null;
  entries?: { key: string; label: string; place: string; loc: string; access: import('../../../server/src/shared/map-view.ts').MapAccess }[];
  teachers?: { role: 'lecturer' | 'librarian'; name: string }[];
  experiences?: { instanceId: string; gate: 3 | 6 | 9; completed: boolean; step: number; text: string }[];
}

/**
 * 「他对我的印象」—— 服务端**拼好的**展示视图（T-028 下发，T-033 前端才接上）。
 *
 * 口径（写在服务端 `relations.impressionView` 的注释里）：只给档位文字与最近几条由来，
 * **刻意不给分数** —— 全公开会让 NPC 像数值面板，全隐藏则玩家感受不到。
 * `when` 是服务端算好的相对说法（"方才 / 今日 / 这几日 / 早些时候"），不是刻数。
 */
export interface NpcImpression {
  npcId: string;
  /** 档位文字，如「面熟」 */
  band: string;
  memories: Array<{ when: string; what: string }>;
}

/**
 * ★ T-162：摊子的展示视图（服务端拼好，前端只渲染）。
 * 「买得起吗」「卖多少」都是服务端判好的 —— 前端不做减法、不查物品表、不硬编码货名。
 */
interface ShopGood {
  originalPrice?: number;
  priceLabel?: string;
  quotedPrice?: number;
  name: string;
  grade?: 'mortal' | 'low' | 'mid' | null;
  gradeName?: string;
  price: number;
  desc: string;
  canAfford: boolean;
}

interface ShopSell {
  name: string;
  grade?: 'mortal' | 'low' | 'mid' | null;
  gradeName?: string;
  n: number;
  price: number;
}

export interface ShopView {
  tradeRevision?: number;
  goods: ShopGood[];
  sells: ShopSell[];
  /** C2-22b：只收不卖的摊子（坊市收购商）的说明，服务端拼好 */
  note?: string;
}

export interface NpcView {
  /** Server-filtered current public life fact; never a future script. */
  recent?:string;
  activity?:string;
  dailyActivity?:string;
  topics?: Array<{ key: string; label: string; text: string }>;
  id: string;
  name: string;
  /** 既有公开外貌称呼，认识前后稳定；旧服务端可省略，不含隐藏身份。 */
  appearanceLabel?: string;
  tier: number;
  desc: string;
  /** 这个 NPC 对我的印象；理论上在场的都有，服务端返回 null 时前端跳过 */
  impression: NpcImpression | null;
  /** ★ T-162：他摆摊吗？摆 ⇒ 货单 + 我能卖什么；不摆 ⇒ null；旧服务端没有这个键 ⇒ undefined */
  shop?: ShopView | null;
  /** ★ T-179：因机缘修为高过出身 ⇒ 当前境界名（服务端判好；没有就不显示） */
  realmName?: string; growthLine?: string;
  /** ★ T-192：看得见的小习惯（过往的一部分）；旧服务端没有这个键 */
  quirk?: string;
  /** ★ T-193：他此刻睡下了 ⇒「睡下了」（服务端原值）；醒着 ⇒ 没有 */
  restLabel?: string;
  /** ★ UX-B7c：同行同门相熟时的加成一句（服务端拼好）；否则没有 */
  partyPerk?: string;
}

export interface PlayerView {
  id: string;
  name: string;
  realmName: string;
}

export interface MapNode {
  id: string;
  name: string;
  tag: string;
  here: boolean;
  near: boolean;
  visited: boolean;
  /** ★ T-163：去过、不相邻的地点，沿去过的路要走几段（服务端算好）；没有 ⇒ 不能一口气赶过去 */
  route?: number;
  /** ★ C2-24：跨区域时的车马报价（服务端算好；ok=false 时 reason 原样显示） */
  carriage?: { ok: boolean; reason?: string; cost: number; seconds: number; stamina: number };
  /** ★ FLYING-SWORD-01：跨区域时的御剑报价（服务端算好；ok=false 时 reason 原样显示；item＝报价时那把剑，提交原样带回） */
  sword?: { ok: boolean; reason?: string; item?: string; seconds?: number; stamina?: number; mp?: number; durabilityNote?: string };
}

/** ★ T-121：待选奇遇的展示视图（与服务端 `domain/encounter.EncounterView` 同形） */
export interface EncounterView {
  id: string;
  title: string;
  desc: string;
  choices: Array<{ index: number; text: string; hint: string; fight: boolean }>;
}

/** ★ T-196：选择卡的展示视图（与服务端 `domain/offer.OfferView` 同形） */
export interface OfferView {
  kind: 'sideline' | 'newcomer' | 'commission';
  issuerNpcId?: string;
  /**
   * ★ D1：委托卡专有 —— 卡上画着的那一条委托的 id。
   * 点「接下」发 `quest_accept { id }`、点「婉拒」发 `quest_decline { id }`
   * （**不再**用「执行时取任务簿第一条」的旧入口）。
   */
  questId?: string;
  title: string;
  text: string;
  choices: Array<{ index: number; text: string; hint: string }>;
  /**
   * ★ 本轮修复：**委托卡专有** —— 接受前该知道的时限说明（服务端拼好，与任务面板同一份口径）。
   * 缺省 ⇒ 不是委托卡（或旧服务端），不显示这一行。
   */
  deadlineText?: string;
}

/**
 * ★ T-162：**行事栏的一个按钮** —— 此刻、此地、此身能做的事（服务端排好序、写好文案）。
 * 前端只把它们摆成一排；点击时把 `action` **原样**交给 `POST /action`（不改、不猜）。
 * `urge` = 服务端建议现在做（排前、换色）；`danger` = 要动手。
 */
export interface QuickAction {
  key: string;
  label: string;
  hint: string;
  tone: 'normal' | 'urge' | 'danger';
  usePurpose?: 'recovery' | 'other';
  action: { type: string; name?: string; id?: string; text?: string };
}

/** ★ T-174a：精力（服务端按墙钟结算好；前端只摆） */
export interface StaminaView { cur: number; max: number; fullInSec: number;
  actions?: Record<string, { allowed: boolean; reason: string; remainingSec?: number }> }

/**
 * ★ T-174d：在路上的行程。前端只用**相对值**（`nextInMs` / `leftSec`）计时 ——
 * 不拿服务端的绝对时刻与本机时钟比（客户端时钟偏快会在到点前反复空发请求）。
 */
export interface JourneyView {
  path?: string[];
  to: string; toName: string; total: number; done: number;
  nextInMs: number; nextStepAt: number; arriveAt: number; leftSec: number;
  /** ★ FLYING-SWORD-01：车马 / 御剑（没有 ⇒ 步行）；前端只用它换行程标题 */
  mode?: 'carriage' | 'sword';
}

/** ★ T-182：「你不在时」（服务端 `domain/away.ts` 拼好；四个字段都是原样摆出的字符串） */
export interface AwayDigest {
  /** 这次回来的标识（前端据此记「已看过」） */
  id: string;
  /** 「你离开了 …」（如「约 2 天」） */
  gone: string;
  /** 如今的时辰文案 */
  clock: string;
  /** 这段时间的天下事（原文，按发生先后，最多 5 条） */
  items: string[];
}

export interface SchoolControl {key:string;label:string;enabled:boolean;reason?:string;confirm?:string;action:ActionBody;}
/** UX-B7a: inner assessment card (server read-only projection). */
export interface InnerAssessmentSnapshot {state:'choose'|'pending'|'passed'|'promoted';summary:string;paths:{key:string;name:string;where:string;how:string;mine:boolean;here:boolean;control?:SchoolControl;note?:string}[];steps?:{state:'done'|'on'|'todo';title:string;detail:string;foes?:{id:string;name:string;state:'won'|'lost'|'open'|'later'}[];go?:{loc:string;label:string}}[];confirm?:SchoolControl;withdraw?:SchoolControl;}
export interface SchoolSnapshot {sectName:string;rank:string;notice:string;teacherId?:string;inner:SchoolControl[];assessment?:InnerAssessmentSnapshot;mentors:{id:string;key:string;name:string;home:string;lines:string[];controls:SchoolControl[];life?:{at:string;location:string;teachingPlace:string;serviceNotice:string;stance:string;principles:string[];traits:string[];activity:string;relationships:{id:string;name:string;stance:string;topic:string}[];task?:{kind:string;name:string;notice:string;workPlaceName:string;publisherName:string}}}[];courses:{key:string;name:string;selected:boolean;status:string;control:SchoolControl}[];current?:{mentorId:string;name:string;status:string;controls:SchoolControl[]};}
export interface ClinicSnapshot {
 id:string;title:string;enabled:boolean;notice:string;status?:string;openingNpcId:string;canOpen:boolean;sourceEventId?:number;
 orders:{kind:'check_register'|'check_sign';title:string;instruction:string;state:string;revision:number;mine:boolean;canAccept:boolean;canAct:boolean;canWithdraw:boolean;place:string;op?:'accept'|'inspect'|'report'}[];
 receipts:{work:string;state:string;tick:number;eventId:number;sourceEventId:number}[];
 herbs:{material:string;state:'unknown'|'stale'|'known';eventId?:number}[];
}
export interface TournamentSnapshot {
 id:string;title:string;seasonNo:number;status:string;notice:string;venue:string;registrationLocation:string;registrationPlace:string;
 canRegister:boolean;registered?:string;withdrawn?:boolean;canWithdraw:boolean;divisions:{id:string;title:string;canRegister?:boolean;registrationPlace?:string}[];
 activeMatch?:{bout:number;score:string};
 referee?:{name:string;place:string};
 publications?:{seasonNo:number;text:string}[];
 mentorReview?:{mentorId:string;name:string;text:string;courseEventIds:number[];matchEventIds:number[]};
 matches:{npcId:string;name:string;locationId?:string;place:string;outcome:string;canStart:boolean}[];
 awards:{seasonNo:number;cult:number;contribution:number;title:string|null;rank?:number|null;canPublic:boolean;canContribution:boolean;publicClaimed:boolean;contributionClaimed:boolean}[];
 histories:{npcId:string;name:string;text:string}[];
}
export interface Snapshot {
  partyUi?: import('../../../server/src/shared/party-view.ts').PartyUiView;
  worldIncidentUi?: import('../../../server/src/shared/world-incident-view.ts').WorldIncidentUiView;
  chapter4Ui?: import('../../../server/src/shared/chapter4-view.ts').Chapter4View;
  chapter5Ui?: import('../../../server/src/shared/chapter5-view.ts').Chapter5View;
  alchemy?: import('../../../server/src/shared/alchemy-view.ts').AlchemyView | null;
  /** ★ AUC-01-D：坊市寄售（服务端拼好；功能关闭时没有这个键）。 */
  auction?: import('../../../server/src/shared/auction-view.ts').AuctionHallView;
  /** ★ FLYING-SWORD-01：御剑术 / 飞剑耐久 / 任务按钮 / 铁匠铺炼修（服务端拼好；开关关闭或与玩家无关时没有这个键）。 */
  flyingSword?: import('../../../server/src/shared/flying-sword-view.ts').FlyingSwordView;
  /** ★ AUC-02-E：竞价（只列 active；关闭时没有这个键）。 */
  auctionBids?: import('../../../server/src/shared/auction-view.ts').AuctionBidView;
  auctionFair?: import('../../../server/src/shared/auction-fair-view.ts').AuctionFairView;
 tournament?:TournamentSnapshot;
  clinic?:ClinicSnapshot;
  causal?:CausalSnapshot;
  school?:SchoolSnapshot;
  privateWorldsAvailable?:boolean;
  privateCreationsEnabled?: boolean;
  publicCreationsAvailable?: boolean;
  /** ★ PGX：金丹后总宗投影（关闭、无 Schema 或未装配时没有这个键）。 */
  pgx?: import('../../../server/src/shared/post-golden-view.ts').PgxView | null;
  story?: import('../../../server/src/shared/story-view.ts').StoryView | null;
  chapterClues?: Array<{ title: string; text: string }>;
  taskConfirmations?: Array<import('../../../server/src/shared/task-confirmation.ts').TaskConfirmationView>;
  deeds?: import('../../../server/src/shared/deeds-view.ts').DeedsView | null;
  ch1Affairs?: Array<import('../../../server/src/shared/ch1-ux.ts').Ch1Affair>;
  ch1Navigation?: Array<import('../../../server/src/shared/ch1-ux.ts').Ch1Navigation>;
  atlas?: import('../../../server/src/shared/map-view.ts').WorldAtlasView;
  training?: Record<'quiet' | 'martial', {
    allowed: boolean; current: { loc: string; name: string; desc: string } | null; reason: string;
    places: Array<{ loc: string; name: string; desc: string; locationName: string }>;
  }>;
  player: PlayerSnap;
  /** ★ T-174a（旧服务端没有这个键 ⇒ undefined） */
  stamina?: StaminaView;
  /** ★ T-174d：没在赶路 ⇒ null（旧服务端 ⇒ undefined） */
  journey?: JourneyView | null;
  /** 玩家私有待确认同行；仅展示服务端候选，不代表已建约或启程。 */
  companionOffer?: {
    offerId: string; sourceNpcId: string; recipientNpcId: string;
    destinationId: string; label: string; expiresAtMs: number;
  };
  escortOffers?: Array<{ questId: string; label: string; action: { type: 'escort_start'; id: string; name: string } }>;
  /** 委托告示栏（只有站在告示栏地点才有；服务端投影，前端只渲染） */
  commissionBoard?: import('../../../server/src/shared/board-view.ts').CommissionBoardView | null;
  escortCompanion?: { npcId: string; name: string };
  /** ★ C2-95：进行中的战斗（逐回合）；没在打 ⇒ null */
  battle?: BattleView | null;
  /** ★ C2-87：秘境（站在入口 ⇒ entrance；身在秘境 ⇒ run；都不是 ⇒ null；旧服务端 ⇒ undefined） */
  secretRealm?: SecretRealmView | null;
  /** ★ C2-95：战前准备（开打方式 / 携带 / 法力法抗法宝） */
  battlePrep?: BattlePrepView;
  world: { day: number; hour: number; tick: number; clock: string };
  /** ★ C2-23：danger 由服务端算好（档位 / 名称 / 建议境界 / 境界不够时 warn） */
  here: { loc: string; name: string; tag: string; desc: string; exits: Record<string, string>; danger?: { level: number; label: string; advice?: string; warn: boolean } };
  npcs: NpcView[];
  players: PlayerView[];
  /**
   * ★ T-077：**动态任务面板的展示视图**（服务端拼好，前端只渲染）。
   *
   * 与 `artsView` / `slots` 同一条纪律（铁律 6）：目标文案、进度、奖励说明、
   * 甚至"这桩事现在处在哪一步"都由服务端算好 —— 前端**一个字符都不拼**。
   */
  questView: QuestView[];
  /**
   * ★ T-188：**告示栏**（玩家张贴的告示 —— 族 / 正文 / 是不是你贴的 / 还能贴多久 / 经过了谁）。
   *
   * 服务端拼好，前端**只渲染**（铁律 6）。栏上没告示 ⇒ `[]`（旧服务端 ⇒ `undefined`，前端按"空"处理）。
   */
  /**
   * ⚠️ 形状**内联**而不是 `import(...)` server 的 `domain/notice.ts`：那个文件会把
   * 一整串 server 源码拉进 web 的类型检查，而它们依赖 `es2023` / `@types/node`
   * （web 的 tsconfig 里没有）⇒ 一堆与本次无关的红。形状在这里写死，两端对不上时
   * `server/src/game/runtime.ts` 的 `Snapshot.board` 会当场报错，仍有守卫。
   */
  board?: Array<{
    id: string;
    familyLabel: string;
    text: string;
    mine: boolean;
    expiresLabel: string;
    trace: Array<{ hop: number; npcId: string; name: string; fromId?: string; fromName?: string }>;
  }>;
  /**
   * ★ SITUATION-v2：青岚郡府告示（只在云集坊市有；其他地点 / 开关关着 / 旧服务端 ⇒ `null` 或缺省，前端不显示）。
   * 服务端拼好，前端只渲染。
   */
  yamenBulletin?: { title: string; issueLabel: string; lines: string[]; nextLabel: string } | null;
  /** ★ T-188：张贴入口（选项与此刻能不能贴全在服务端算好；旧服务端无此键 ⇒ 不显示入口） */
  noticeComposer?: {
    atBoard: boolean;
    canPost: boolean;
    hint: string;
    families: Array<{
      key: 'find' | 'bounty' | 'warn' | 'recruit';
      label: string;
      ready: boolean;
      slots: Array<{ key: 'item' | 'foe' | 'place'; label: string; options: Array<{ value: string; label: string }> }>;
    }>;
  };
  /**
   * ★ M7-09：**玩家引导**（主线与已接支线的「当前级名称 + hint」）。
   *
   * 与 `questView` 不是一回事：`questView` 是世界长出来的动态委托，
   * 这里是**固定线表**（《求仙》+ 五条人工支线）的"下一级做什么"。
   * 空数组 = 眼下没有该做的事（全线走完 / 还没接上支线），不是错误。
   */
  guidance: QuestGuidance[];
  /** ★ T-177：游历页只挂这一条（`guidance[].line`），其余在手记里；服务端挑，前端不排 */
  guidanceFocus?: string;
  /** ★ T-197：夜里睡着、你还没叫醒的人（不在 npcs 里）：门上那一句 + 按钮字（敲门 / 叫醒 = 对他发起交谈） */
  doors?: Array<{ npcId: string; line: string; label: string }>;
  /** ★ T-182：「你不在时」—— 离开够久再回来时服务端拼好的一张卡（没有 ⇒ 不带）；前端只摆 */
  away?: AwayDigest;
  /** 当前可用的消耗品（服务端下发，前端不硬编码） */
  usables: Array<{ name: string; n: number; desc: string }>;
  /**
   * 此地可战之物（T-018）。**只有名字与威胁档位** ——
   * 服务端刻意不下发气血/攻击，避免前端自己去比大小（铁律 6）。
   */
  foes: Array<{ name: string; threat: string }>;
  /** ★ T-162：行事栏（旧服务端没有这个键 ⇒ undefined ⇒ 前端当空） */
  quick?: QuickAction[];
  /**
   * ★ T-121：待选的奇遇（没有 ⇒ `null`；旧服务端没有这个键 ⇒ `undefined`）。
   * 只有文字与选项；点选项发 `{ type: 'encounter', id: String(index) }`，结算全在服务端。
   */
  encounter?: EncounterView | null;
  /** ★ T-196：选择卡（支线 / 初入江湖 / 委托）；点选项发 `{ type: 'offer', id: String(index) }` */
  offer?: OfferView | null;
  map: MapNode[];
  lastEventId: number;
  /**
   * ★ T-057：当前地点的**展示游标**（该地点缓冲里最新的 `pid`）。
   * 与 `lastEventId` 对称：换地点时用它对齐展示流，免得把旧白描一次性刷出来。
   */
  presentationCursor: number;
}

export interface ChatMessage {
  id: number;
  at: number;
  speaker: string;
  actor: string;
  loc: string;
  text: string;
  /** 「对谁说」（P2）：undefined = 对附近所有人说 */
  targetId?: string;
  targetType?: 'player' | 'npc';
  targetName?: string;
}

export interface GuestResult {
  ok: boolean;
  resumed: boolean;
  token: string;
  player: PlayerSnap;
  events: GameEvent[] | StoredEvent[];
}

/**
 * ★ T-159：邮箱账号的响应（注册 / 登录 / 绑定共用）。
 *
 * 与 `GuestResult` 同构（token / player / events），多一个 `resumed` 的兄弟 `bound`：
 * 已登录状态下走「注册」= **绑定当前角色**（不换角色、不带开场 events）。
 */
export interface AccountResult {
  ok: boolean;
  /** true = 回到既有角色（游客复归 / 邮箱登录） */
  resumed?: boolean;
  /** true = 给当前角色补绑邮箱（角色不变） */
  bound?: boolean;
  token: string;
  player: PlayerSnap;
  events?: GameEvent[] | StoredEvent[];
}

export interface ActionOutcome {
  pgxReceipt?: import('../../../server/src/domain/sect-affiliation.ts').PgxReceipt;
  sceneSettlement?: import('../../../server/src/shared/scene-settlement.ts').SceneSettlement;
  publicationReceipt?: import('../public-creations-contract.ts').PublicationReceipt;
  ch1RewardReceipt?: import('../../../server/src/shared/ch1-ux.ts').Ch1RewardReceipt;
  ok: boolean;
  error?: string;
  events: GameEvent[];
  /**
   * `events` 落库后拿到的真实 id（与服务端 ActionOutcome.eventIds 对齐）。
   *
   * 用于判断"客户端确实已经拿到手"的最大事件 id —— 动作响应只带本次动作**自己的**
   * 事件，绝不能据此把按地点的轮询游标直接推到全局 `snapshot.lastEventId`
   * （那会越过同地点里别人刚产生、尚未轮询到的事件，见审计 P1-02）。
   * 响应不带该字段时为 undefined，前端补拉整个未覆盖区间后再推进游标。
   */
  eventIds?: number[];
  /**
   * ★ T-057：本批的**展示事件**（独立 pid 空间）。
   * 与 `events` 分开发送是刻意的：`events[i]` 与 `eventIds[i]` 的逐位对应关系必须保住，
   * 而展示事件不占权威 id。
   */
  presentation?: PresentationItem[];
  snapshot: Snapshot;
}

export interface RumorsResult {
  ok: boolean;
  rumors: Array<{ day: number; text: string }>;
  /** 与 Snapshot.world 同构的**摘要**（服务端只发这几个字段，不再下发整个 WorldState） */
  clock: { day: number; hour: number; tick: number; clock: string };
}

/**
 * `/events` 的响应。★ T-057：多了一条**展示流**（`presentation` + `presentationCursor`）。
 *
 * 两条流共用一个响应是刻意的：一次轮询把"事实"与"眼前所见"都拿到，
 * 而各自推进各自的游标 —— 权威游标因此**永远**只由权威 id 推进。
 */
export interface EventsResult {
  ok: boolean;
  events: StoredEvent[];
  peerOpeningUpdate?: import('../../../server/src/shared/sect-peer-view.ts').PeerOpeningUpdate;
  sectVoiceUpdates?: Array<import('../../../server/src/shared/sect-voice-view.ts').SectVoiceUpdate>;
  loc: string;
  /** 请求带上的权威游标（服务端回显，便于排查） */
  cursor?: number;
  /** 展示流增量（`scope=self` / `memo` 时不给 —— 展示不承诺刷新回放） */
  presentation?: PresentationItem[];
  /** 该地点展示流的最新 pid（空缓冲 = 0） */
  presentationCursor?: number;
  hasMore?: boolean;
  nextAfter?: number;
  limit?: number;
}

export interface ActionBody {
  causal?:{requestId:string;clinicId:string;sourceEventId:number;policyVersion:string;op:'observe'|'accept_help'|'decline_help'|'withdraw_help'|'investigate_receipt'|'recheck_board'};
  tournament?:{tournamentId:string;seasonNo:number;requestId:string;op:'register'|'withdraw'|'start'|'claim';divisionId?:string;npcId?:string;kind?:'public'|'contribution'};
  clinic?:{requestId:string;clinicId:string;sourceEventId:number;work:'check_register'|'check_sign';op:'accept'|'inspect'|'report'|'withdraw';expectedRevision:number};
  /** ★ PGX：总宗办理的原请求（仅 type='pgx' 携带；requestId 由前端补一次）。 */
  pgx?: import('../../../server/src/domain/sect-affiliation.ts').PgxIdentityRequest|import('../../../server/src/shared/post-golden-extension-request.ts').PgxExtensionRequest;
  publication?: import('../public-creations-contract.ts').PublishInput | import('../public-creations-contract.ts').WithdrawInput;
  creation?: import('../private-creations-contract.ts').CreationSave;
  tradeRevision?: number;
  type: string;
  quotedPrice?: number;
  /** 同种物品的出售数量，价格与库存由服务端校验。 */
  quantity?: number;
  /** pledge_confirm / pledge_cancel 仅提交服务端候选标识。 */
  offerId?: string;
  dir?: string;
  id?: string;
  name?: string;
  text?: string;
  /** 「对谁说」（P2）：仅 say 消费；对 NPC 交谈走 talk {id, text} */
  targetId?: string;
  targetType?: string;
  /** ★ C2-91：battle_cmd 专用 —— 哪一场、第几回合（防重复出招） */
  battleId?: string;
  turn?: number;
  /** ★ T-188：post_notice 专用 —— 族 + 槽位（没有自由文本口） */
  notice?: { family: string; slot?: Record<string, string> };
}

/* ================= ★ C2-95 / D-287：逐回合战斗（服务端算好，前端原样渲染 —— 铁律 6） ================= */

export interface BattleOptionView {
  key: string;
  action: { name: string; id?: string };
  name: string;
  ok: boolean;
  reason?: string;
  mp?: number;
  cooldownLeft?: number;
  itemLeft?: number;
  source?: string;
  /** ★ D-COMBAT-DEPTH-01（同 server/domain/battle/session.ts）：命中率 %（满 100% 不下发）/ 必中 / 逃跑成功率 % / 五行克制加成 % */
  hit?: number;
  sure?: true;
  flee?: number;
  edge?: number;
}

/** ★ C2-98：守境台兑换（与 server/src/domain/secret-realm/view.ts 同形） */
export interface RealmExchangeView {
  item: string; name: string; desc: string; costText: string; ok: boolean; reason?: string;
  action: { type: 'realm_exchange'; id: string; name: string };
}
/** ★ C2-87 / D-M3P-01：秘境（与 server/src/domain/secret-realm/view.ts 同形；文案与能否点击都由服务端给） */
export interface RealmEntranceView {
  key: string; name: string; lore: string; levelText: string; dangerText: string; openText: string;
  dailyText: string; tokenText: string; costText: string; ok: boolean; reason?: string;
  action: { type: 'secret_enter'; id: string };
  exchange?: RealmExchangeView[];
}
export interface RealmNodeView { label: string; state: 'done' | 'current' | 'ahead'; tier?: string }
export interface RealmRunView {
  id: string; name: string; at: number; total: number; nodes: RealmNodeView[]; gotText: string; nextHint: string;
  inBattle: boolean; costText: string; step: { type: 'secret_step'; id: string; name: string }; leave: { type: 'secret_leave' };
  /** ★ C2-89：当前这一处是解谜 ⇒ 题面与作答按钮（答案不下发；有它时以作答代替「继续深入」） */
  riddle?: {
    q: string;
    options: Array<{ label: string; action: { type: 'secret_step'; id: string; name: string; text: string } }>;
    skip: { type: 'secret_step'; id: string; name: string; text: 'skip' };
  };
}
export interface SecretRealmView { entrance?: RealmEntranceView; run?: RealmRunView }

export interface BattleView {
  id: string;
  kind: string;
  turn: number;
  auto: boolean;
  autoInSec: number;
  autoHint: string;
  me: { hp: number; hpMax: number; mp: number; mpMax: number; shield: number; statuses: string[]; statusTurns?: { name: string; left: number }[] };
  foe: { name: string; hpPct: number; condition: string; shield: number; statuses: string[]; statusTurns?: { name: string; left: number }[]; elementText?: string; intent?: { text: string; hint?: string } };
  options: BattleOptionView[];
  /** ★ D-COMBAT-DEPTH-01：新号首战的教学提示（头几个回合） */
  tip?: string;
  roundHistory?: { turn: number; lines: { t: string; text: string }[] }[];
}

export interface BattlePrepView {
  mode: 'auto' | 'manual';
  modeLabel: string;
  modeAction: { type: 'battle_mode'; name: 'auto' | 'manual'; label: string };
  magic: number;
  res: number;
  treasure: string | null;
  limit: number;
  carried: number;
  abilities: Array<{ id: string; name: string; source: string; carried: boolean; mp?: number; cooldown?: number; desc: string; action: { type: 'battle_carry'; name: string }; canToggle: boolean }>;
}

export interface CausalSnapshot {enabled:boolean;clinicId:string;sourceEventId:number;policyVersion:string;status:string;options:{op:NonNullable<ActionBody['causal']>['op'];label:string;enabled:boolean}[];receipts:{eventId:number;rootEventId:number;tick:number;status:string}[];}
