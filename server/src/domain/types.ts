import type { JourneyRecord, StaminaRecord } from './stamina.ts';

/**
 * 领域层类型定义。
 * 注意：strip-types 不支持 enum / namespace，因此一律用字符串联合 + const 对象。
 */

/* ---------------- 事件 ---------------- */

/** 事件种类：决定前端渲染样式，不承载规则 */
export const EVENT_KINDS = [
  'sys', 'good', 'bad', 'say', 'epic',
  'move', 'chat', 'join', 'leave', 'combat',
  /*
   * ---- M3 扩展点（T-014 预置）----
   * 这几个档位当前同样只是**渲染用**的：语义事件（COMBAT_STARTED 等）要不要
   * 成为一等公民，由 T-018 的产品决策定。预置在此是为了让 T-015~T-018
   * 不必再回来改本文件 —— 否则 types.ts 会变成 4 个 TASK 的公共冲突点，
   * 并行就无从谈起。
   */
  'learn', 'equip', 'explore',
  'combat_start', 'combat_hit', 'damage', 'unit_died'
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * 事件可见范围（**组 A 修正的核心**）。
 *
 * 修的是同一个错误：把全局 id / 全局状态当成 per-player 的东西用。
 * 之前靠「有没有 loc」隐式决定可见性（`loc = ? OR loc IS NULL`），
 * 结果是不带 loc 的私密事件被广播全服。现在显式声明：
 *
 *  - `self`  由我的行为产生、只与我有关的叙述（我的动作结果、环顾白描、私密台词）。
 *            必须带 actor。别人看不到。
 *  - `scene` 发生在这个地点、**这里的人都感知得到**的事（NPC 走动、NPC 开口、
 *            别人进出、别人说话）。必须带 loc。
 *  - `world` 天下皆知的事（传闻级，例如"青衣客走了"）。可以没有 loc，所有人可见。
 */
export const EVENT_AUDIENCES = ['self', 'scene', 'world'] as const;
export type EventAudience = (typeof EVENT_AUDIENCES)[number];

/**
 * 事件的**结构化语义类别**（闭集）——「这条事件在世界里属于哪一类现象」（M5-C / T-052）。
 *
 * ## 为什么需要它（以及为什么必须是结构化的）
 *
 * 理解能力（T-052）要回答"这个 NPC 把这条事件看懂了成什么"。判断"他懂不懂"**只能**
 * 依据结构化字段 —— 拿 `event.text` 去做 `includes` / 正则是在**匹配文案**，
 * 改一次旁白就静默失效（T-025 / T-028 / T-051 各定过一次的同一条纪律）。
 *
 * 所以对"需要区分理解粒度"的事件，由**产出方**打一个语义标签；绝大多数事件**不打**，
 * 缺省即"没有可被误解的专业内容" ⇒ NPC 的知识就是事件原文（T-051 行为）。
 *
 * ## 三条边界
 *
 * 1. **不落库、只在批内有效**（同 `npcId` / `causeIndex`）：它是给"本批派生物"（理解能力）用的，
 *    `world_events` 没有这一列，也不该有 —— 它是**输入**，不是世界事实。
 * 2. **不是 taxonomy**：这是"新事件按需打的标签"，不是"给所有旧事件补一套分类"。
 *    加一个新类别 = 在下面加一个字符串 + 在 `data/perception.ts` 补一行 ——
 *    **不改任何调用方**（与 `EVENT_KINDS` / `SEMANTIC` 词表同一条"闭集只增"纪律）。
 * 3. **它不决定谁能读懂**：`kind` 只说"这是什么"，"谁够格读懂"是 `data/perception.ts`
 *    那张**规则表**的事。事件不得自带权限策略（否则产出方就能给自己开后门）。
 */
export const SEMANTIC_KINDS = [
  'cultivation_learn', /* 习得 / 得授一门功法 */
  'technique_cast',    /* 施展术法、剑诀之类的"手上功夫" */
  'breakthrough',      /* 突破境界 */
  'forge',             /* 锻造、器物 */
  'alchemy',           /* 炼丹、配药 */
  'trade'              /* 交易、买卖 */
] as const;
export type SemanticKind = (typeof SEMANTIC_KINDS)[number];

/**
 * 事件携带的**具体名称**（`techniqueId / itemId / factionId` 这一类概念的统一形状）。
 *
 * ★ 两个字段的分工是**硬约束**（由 T-052 的断言与变异探针钉着）：
 *
 * | 字段 | 谁能看到 | 说明 |
 * |---|---|---|
 * | `id` | **谁也看不到** | 内部标识（`qingming_sword`）。**永不许进 `perceived`** —— 泄漏内部 id = 把实现细节当世界观 |
 * | `label` | 只有"够格"的 NPC | 展示名（`青冥剑诀`）。不够格的 NPC **必须降级表达**，读不到它 |
 */
export interface EventNameRef {
  /** 内部 id（英文 snake_case）。**绝不进 perceived** */
  id: string;
  /** 展示名（中文）。只有够格者才允许把它读进自己的 `perceived` */
  label: string;
}

/**
 * 事件的**语义标签**（见 `SEMANTIC_KINDS` 的说明）。
 *
 * `name` 可选的语义：有些现象有"具体名称"（哪一门功法、哪一件器物），有些没有
 * （"有人在打斗"没有名字）。没有名字时，够格的人只能说得出"是哪一路"，
 * 说不出"是哪一门" —— 这正是理解粒度的第二档。
 */
export interface EventSemantic {
  kind: SemanticKind;
  name?: EventNameRef;
}

/* ============================================================================
 * World Evolution 的结构化契约（M5-D / T-056）
 *
 * ★ 这是**最小结构化扩展**，不是万能 Event Schema（用户 §六 明令）。
 *   它只服务一件事：让"世界状态为什么会变"在**事件上**可被结构化回查 ——
 *   而不必去正则匹配 `text`（那正是 T-025 / T-028 / T-051 各自定过一次的纪律）。
 *
 * ★ 边界与 `npcId` / `causeIndex` / `semantic` **完全一致**：
 *   **批内有效、不落库**（`world_events` 没有这一列）。落库后的可追溯性由
 *   `text`（人类可读的原因）与 `cause_event_id`（指向产生它的那条原因事件）承担。
 * ========================================================================== */

/**
 * 触发世界演化的**规则 id 闭集**。
 *
 * 加一条规则 = 在这里加一个字符串 + 在 `world-evolution.ts` 的规则表加一行 ——
 * 与 `EVENT_KINDS` / `SEMANTIC_KINDS` 同一条"闭集只增"纪律。
 *
 * `world.threshold` 是**跨档转换**专用（它不是周期规则，而是"数值变化"与
 * "状态变化"分开的那个落点，见 `WorldEvolutionTrace.transition`）。
 */
export const WORLD_EVOLUTION_RULES = [
  'blackwind.supply',      /* 黑风寨·补给 / 消耗（含最小补给反馈，合并成一次净变化） */
  'blackwind.morale',      /* 黑风寨·士气（短缺 -1 / 充足 +1 / 常态回归） */
  'blackwind.strength',    /* 黑风寨·人马招募与离散 + 实力趋近 + 成势投射 */
  'blackwind.routeRecovery',
  'zhen.supplyDemand',     /* 青石镇·供需（粮价压力的升 / 落） */
  'world.threshold'        /* 世界变量**跨档**产生的状态转换（离散、去重） */
] as const;
export type WorldEvolutionRuleId = (typeof WORLD_EVOLUTION_RULES)[number];

/**
 * 触发一次演化的**结构化原因**（闭集）。
 *
 * ⚠️ 它是"为什么变"的**机器可读**说法；`text` 才是给玩家读的那句话。
 * 两者分开，是为了让"改一次文案就静默失效"这类坑在结构上写不出来。
 */
export const WORLD_EVOLUTION_REASONS = [
  'cycle_trade',        /* 商路通 + 粮价压力不高 ⇒ 行商往来，寨子得到补给 */
  'cycle_plunder',      /* 黑风寨已成气候 ⇒ 劫道所得（也是"成势投射"的同一条判据） */
  'cycle_consume',      /* 人马吃用：按当前人马档消耗物资 */
  'cycle_mountain_supply',
  'morale_shortage',    /* 缺粮 ⇒ 士气下降 */
  'morale_supplied',    /* 补给充足 ⇒ 士气回升 */
  'morale_regress',     /* 供需平稳 ⇒ 士气朝常态回归 */
  'recruit_open',       /* 物资与士气俱足 ⇒ 招募 */
  'disband',            /* 既缺粮又士气低落 ⇒ 离散 */
  'power_approach',     /* 实力朝 (人马 + 士气) / 2 靠近，每周期至多 1 */
  'power_project',      /* 成势 ⇒ 把压力投射到官道与镇上 */
  'route_calm',
  'pressure_rise',      /* 商路 / 繁荣恶化 ⇒ 粮价压力上升 */
  'pressure_ease',      /* 商路 / 繁荣恢复 ⇒ 粮价压力回落 */
  'band_crossed'        /* 数值跨过档位边界（"状态变化"那一半） */
] as const;
export type WorldEvolutionReason = (typeof WORLD_EVOLUTION_REASONS)[number];

/**
 * 一条演化事件的**结构化原因**（见 `WORLD_EVOLUTION_RULES` 的说明）。
 *
 * 它回答四个问题（用户 §六 点名的那几项）：
 *   ① 哪条规则（`ruleId`）② 第几个周期实例（`cycle`）③ 在哪个地区（`region`）
 *   ④ 造成了什么净变化（`delta`）/ 什么档位转换（`transition`）。
 *   时间（`tick`）与旧值 / 新值由 `transition` 与调用时的 `world.tick` 承担。
 */
export interface WorldEvolutionTrace {
  ruleId: WorldEvolutionRuleId;
  /** 周期实例：第几个世界日边界（= 边界 tick / `EVOLUTION_PERIOD`；`world.threshold` 用当前 tick） */
  cycle: number;
  /** 作用地区（固定配置，关联已有 Location —— 见 `world-evolution.ts` 的 `REGIONS`） */
  region: string;
  reason: WorldEvolutionReason;
  /** 这条规则造成的真实净变化（合并、取整及夹取后的after-before；只列真正变的键） */
  delta: Partial<Record<WorldVarKey, number>>;
  /**
   * ★ **「数值变化」与「状态变化」分开的落点**（用户 §五）：
   * 只有 `ruleId === 'world.threshold'` 时填 —— 它表达一次**真正的跨档**，
   * 而不是"每 tick 都重复触发一次"。
   */
  transition?: {
    key: WorldVarKey;
    from: number;
    to: number;
    fromBand: string;
    toBand: string;
  };
}

/**
 * 世界演化的**持久化状态**（`world_meta` 的 `world_evolution` 键）。
 *
 * 只放**不可重建**的东西（用户 §十二）：
 *  - `through`：已消费到的周期边界 —— 丢了会让"重启"重放或跳过周期；
 *  - `bands`：迟滞状态机的当前档位 —— **不可由数值重建**（同一数值在迟滞区间内
 *    有两个合法档位），所以必须记下来。
 *
 * ⛔ 这里**没有** `active` / `sleeping` / 候选队列 / 展示状态 —— 那些要么可派生、
 * 要么属于装配层（开与不开由 `WorldState.worldEvolution` 注入，**不落库**）。
 */
export interface WorldEvolutionState {
  /** 最近一段无袭扰期的起点。旧档首次观察后开始计时。 */
  routeCalmSince?: number;
  /** 这条演化线按哪一版规则跑（`lod.RULES_VERSION`）。不匹配 ⇒ 重锚（不回溯） */
  rulesVersion: number;
  /** 已消费到的周期边界（`world.tick` 的取值，恒为 `EVOLUTION_PERIOD` 的倍数；0 = 尚未消费） */
  through: number;
  /** 迟滞状态机：变量 key -> 档位名（缺键 = 还没判过 ⇒ 首次只登记、不产转换事件） */
  bands: Record<string, string>;
  /**
   * 上一次判档时各变量的**取值** —— 只为跨档事件里的 "old value" 服务
   * （用户 §六 要的"从多少变到多少"）。
   *
   * ⚠️ 它**不可重建**：跨档那一瞬间我们只知道"新值"与"旧档"，旧值只有记下来才有。
   * 与 `bands` 同属"不可重建状态"（用户 §十二 允许持久化 region/world evolution state）。
   *
   * 两个构造口（`anchorEvolutionState` / `parseEvolutionState`）**一定会填它** ⇒ 非可选。
   */
  lastValues: Record<string, number>;
}

/** Event = 世界实际发生了什么。与 Action（玩家想做什么）严格分离。 */
export interface GameEvent {
  /** Observation owner for legacy public NPC replies; does not change actor/audience. */
  talkActorId?: string;
  talkReply?: true;
  replySource?: 'rule'|'model'|'fallback';
  /** Server-only transient observation ID; never action authority or NPC memory. */
  talkTurnId?: string;
  /** Rule-authored life beat; Runtime links the assigned event ID in the same transaction. */
  npcLife?: { npcId:string;arc:number;beat:number;sectId?:string };
  /** Private P0 UI/echo; no relationship farming or public knowledge source. */
  pledgePrivate?: true;
  pledgeArrival?: import('./pledge-state.ts').PledgeArrival;
  /** Display-only recipient of an already-admitted arrival greeting; never an action or relationship fact. */
  arrivalGreetingFor?: string;
  /** Rule-owned source audit marker; never supplied by a client or AI. */
  schoolSourceId?:string;
  /** Internal rule marker for capturing observers of the reviewed two-NPC exchange. */
  npcSocialExchange?: true;
  /** Internal rule-only stage stamp; linked to real IDs in the same Runtime transaction. */
  npcDailyLife?: { episodeId: number; stage: 1 | 2 };
  backgroundKind?: string;
  /** Closed peer recipe notices are authoritative facts, not successful dialogue. */
  sectPeerNotice?: 'offer'|'declined'|'abandoned';
  sectPeerOpening?: import('../shared/sect-peer-view.ts').SectPeerOpening;
  /** Display protection only; manual SOC replies keep their existing relationship classification. */
  sectPeerRuleReply?: 'result'|'duty';
  /** Closed sect-peer duty event; runtime grants canonical self-knowledge only after Repository ID assignment. */
  sectPeerDuty?: { sectId:string;needId:string;phase:SectPeerNeed['phase'];goal:SectPeerNeed['goal'] };
  /** Rule-only references linked to real committed event IDs by runtime, inside its transaction. */
  realmRecord?: { noteId?: string; experienceId?: string; attemptSeq?: number };
  /** Private rule-authored disclosure metadata, persisted with the original event. */
  pgxDisclosure?:import('./content-visibility.ts').PgxDisclosureStamp;
  pgxObjective?:{jobId:string;objectiveId:string};
    /** Produced only by the actual registered enemy settlement, never by client input. */
    pgxBattle?:{templateId:string;profileSource:string;stage:import('./cultivation/stage.ts').CultivationStage;outcome:'won'};
  t: EventKind;
  text: string;
  /** 可见范围。省略时按「有 loc 即 scene，否则 self」推断（见 resolveAudience） */
  audience?: EventAudience;
  /** Server-authored announcement reach. Never accepted from player actions. */
  delivery?: import('./event-delivery.ts').EventDelivery;
  /** 事件归属地点，scene 事件必填 */
  loc?: string;
  /** 触发者玩家 id，self 事件必填 */
  actor?: string | null;
  /** 讲话者显示名（chat/say 用） */
  speaker?: string;
  /**
   * 这条事件与哪个 NPC 有关（T-028 引入）。
   *
   * 为什么需要它：NPC 的「关系与记忆」必须知道**是在跟谁互动**，
   * 而此前事件里唯一的线索是 `speaker`（显示名）—— 拿显示名反查 NPC 属于**文案匹配**，
   * 改个名字就静默失效（T-025 定过同一条纪律：判据只用结构化字段）。
   *
   * 只在**批次内**有意义：它不落库（`world_events` 没有这一列）。
   * 它是给「本批的派生物」用的 —— 关系与记忆在落库那一刻就把结论写进了
   * `world_npcs.relation / memory`（T-024 已加好列），所以引入它**零迁移**。
   */
  npcId?: string;
  /**
   * ★ **M7-03：这条击杀事件打的是哪个敌人**（`BEASTS[].key`，如 `'wolf_eyed'`）。
   *
   * 与 `npcId` / `causeIndex` 同一档 —— **批内有效、不落库**（`world_events` 没有这一列），
   * 只服务"**本次动作**里我击杀了谁"这一个问题（`quest-judges.killEnemyKey`）。
   *
   * 为什么**不**走 `semantic`（施工版原文是"给 `SEMANTIC_KINDS` 追加一项"）：
   * `semantic` 会进 `perception.perceiveEvent` → `observation` → **写 NPC 的知识与记忆**，
   * 那等于"为了叙事改世界事实"（M7 明令不做这个方向）。判据只需要本批的事件，
   * 批内字段正好是这个生命周期；**结构化程度不降**（仍是服务端产出的枚举 key，不是文本匹配）。
   * 取舍见 `DECISIONS.md` **D-106 ②**、规格 §1.1。
   *
   * ⚠️ 客户端**伪造不了**它：客户端能提交的只有 `Action`，而 `Action` 里没有这个字段。
   */
  beastKey?: string;
  /**
   * ★ **T-098：这场搏斗的对手是不是"人"** —— `'beast'` = 野兽 / 石傀这类非人对手。
   *
   * 与 `beastKey` 同一档：**批内有效、不落库**。由 `runEncounter` 给它产出的**全部**
   * `combat_start` / `unit_died`（含"玩家自己倒下"那条）打上；唯一读者是
   * `relations.classify` 的 `violence` 规则 ——「他当着我的面动了手」只对**打人**成立。
   *
   * ⚠️ 为什么不直接拿 `beastKey` 判：`beastKey` 只在**击杀**那条上有，且它是
   * `quest-judges.killEnemyKey` 的判据（"我击杀了谁"）—— 挂到开打 / 玩家倒下上会让那边误判。
   *
   * 缺省（字段不在）= 对手是人 / 未知 ⇒ 仍按既有 T-028 口径算"动手"（宁可记下，不漏记）。
   * 取舍见 `DECISIONS.md` **D-122**。
   */
  foeKind?: 'beast';
  /**
   * ★ **C2-63：非委托的当面选择**（愿望线等）—— 这条事件对**被点名的那个 NPC**（`npcId`）的关系增量。
   *
   * 结构化字段，`relations.classify` 直接读（与 `nightWake` / `noticeDebunked` 同一条纪律：
   * **不解析文案**、不看档位以外的任何东西）。只有该 NPC 是这条事件的当事人（`directed`）时才生效；
   * 「连带别人」由调用方各发一条点名事件，不在这里扩散。
   */
  relationNote?: {
    dims: Partial<Record<'familiarity' | 'trust' | 'affinity', number>>;
    score: number;
    what: string;
    layer?: 'episodic' | 'core';
  };
  /**
   * 因果链：这条事件由哪一条**已发生**的事件引起（对应 `world_events.id`）。
   *
   * 为什么是可选而不是必填：绝大多数事件没有因果上游（玩家「看」一眼不为什么）。
   * PRD §24-27 要求因果事件能指回 causeEventId —— **指不回去就留空**，
   * 而不是编一个出来（宁缺毋滥）。写入方归 T-026（传闻提纯）/ T-028（NPC 记忆）。
   */
  causeEventId?: number;
  /**
   * 因果链的**批内形态**：这条事件由**同一批**里第几条事件引起（下标从 0 起）。
   *
   * 为什么同一个意思要两个字段（T-025 引入，不是冗余）：
   * `world_events.id` 是自增主键，**事件在落库之前根本不知道自己 id**，
   * 而领域层（无 IO）恰恰在落库**之前**产出事件 —— 所以领域层只能用"本批第几条"
   * 来表达因果，由 `event-repo.appendEvents` 在写库那一刻解析成真实的
   * `cause_event_id`。**转换点只有那一处**（那里有说明）。
   *
   * 读库回来时用的是 `causeEventId`（真实 id）。两个字段都是可选的，
   * "指不回去就不填"这条纪律对两者同样成立。
   */
  causeIndex?: number;
  /**
   * 「我的行迹」标记（P3 / 真人试玩第二轮）：true = 与本人直接相关、值得长期回看的事
   * （初至某地、习得功法、突破境界、得物、死亡、主线推进……）。
   *
   * 设计取舍：**复用现有事件系统，不另建日志表** —— 只是给落库事件加一个可空标志，
   * 查询侧（`event-repo.memosOfPlayer`）按 `memo = 1 AND actor = ?` 过滤。
   * 普通聊天走 `chat_messages`、不产事件，天然不会混进来。
   *
   * 未来 NPC / AI 的长期记忆读「重要记忆 + 最近少量对话」时，读的就是这一档
   * —— 本轮只保证结构可用，不实现 AI Memory。
   */
  memo?: boolean;
  /**
   * ★ **T-177 / D-196：只记行迹、不上日志**（落库 `world_events.memo = 2`，**不新增列**）。
   *
   * AnSen 2026-10-01「一次点击只说一件事」：同一次动作推进了两条线（例：第一次跟王掌柜说话 =
   * 求仙·一 + 初入江湖·一），第二条起的横幅 / 旁白 / 奖励小结**照常记进「我的行迹」**，但不在日志里堆。
   * 只有 `advanceQuests` 会打它；它总是与 `memo: true` 同时出现（行迹查询按 `memo IN (1, 2)`）。
   * 前端日志按这个结构化字段跳过（与 `chat` 走聊天面板同一种分流），手记照读。
   */
  journalOnly?: true;
  /**
   * ★ **T-173：旁观描写 —— 只给旁人看，当事人自己不看**（落库列 `world_events.others_only`）。
   *
   * 「温知白静坐了片刻，神色像是得了什么好处」「温知白周身忽然鼓荡起一股气」「温知白与一头野猪撞上了」
   * 这类句子是 `scene` 级、带 `actor`，写给**同地点的别人**看的；当事人已经有自己那句「你……」。
   * 此前读侧只对当事人屏蔽 `join` / `leave`（T-033），于是自己的日志里会同时出现「你习得…」与
   * 「温知白静坐了片刻…」（2026-10-01 审查 P1-4）。
   *
   * 为什么是一个显式标记而不是"scene + actor ⇒ 当事人不看"：同形状里有**该给当事人看**的句子
   * （试炼胜利「石傀的关节一松…」、第二人称现场一幕「你回头时…」）。按形状推断会把它们一起吞掉。
   * ⚠️ 只影响**谁读得到**；NPC 观察 / 传闻 / 知识照旧读它（读的是批内事件，不经可见性过滤）。
   */
  othersOnly?: true;
  /**
   * 「对谁说」（P2 / 真人试玩第二轮）：说话类事件（chat / say）可选的交谈对象。
   * 与 `speaker` / `actor`（谁在说）相对，这三个字段回答「谁对谁说了什么」。
   *
   * `targetName` 由**服务端**解析成显示名下发（铁律 6：前端不查表拼文案）。
   * 省略 = 对附近所有人说（既有语义，行为不变）。
   */
  targetId?: string;
  targetType?: 'player' | 'npc';
  targetName?: string;
  /**
   * ★ **T-188：张贴告示的带外载荷**（结构化，不解析文案）。
   *
   * 与 `rumor.ts` 同一条纪律（D-034）：**事件在落库之前不知道自己的 id**，而告示
   * 必须指回一条真实事件 ⇒ 动作层只把"要贴什么"挂在事件上带出去，等 `persistBatch`
   * 拿到 id 之后，由 `notice.materializeNotices` 落地成 `world.notices`。
   *
   * ⚠️ 这里**只有族与槽位**（都来自世界闭集），**没有正文** —— 正文由模板现渲染，
   * 于是"玩家原话"连"挂在事件上"这一步都不存在。
   */
  notice?: { family: NoticeFamily; slot: NoticeSlot };
  /**
   * ★ **T-188：这张假告示被当场识破**（结构化判据，不解析文案）。
   *
   * 由 `notice.readNotices` 产出：`actor` = 张贴者、`npcId` = 识破的那位。
   * `relations.classify` 据此掉**信任**（照 T-193 `nightWake` 那个既有分支的写法）。
   */
  noticeDebunked?: boolean;
  /**
   * ★ **自由对话的带外载荷**（M5-F / T-081）—— 挂在**占位事件**上。
   *
   * ## 它为什么必须存在（而不是让 `game/` 层自己再算一遍规则台词）
   *
   * 领域层（`actions/talk.ts`）在产出占位白描时**已经**按既有规则选了台词
   * （`npcReply()` 会读并推进 `st.last`）—— 那次选择**有副作用**，不能重放第二次
   * （重放等于把台词轮换推两格）。AI 调用是**带外**的（`game/` 层、COMMIT 之后），
   * 拿不到那个结果，所以唯一正确的做法是：**把已经算好的兜底台词随事件带出来**。
   *
   * ⚠️ **不落库**（`world_events` 没有这一列）：与 `npcId` / `causeIndex` / `semantic`
   * 同一条边界 —— 它是"本批派生物"的输入，不是世界事实。
   */
  freeDialogue?: FreeDialoguePending;
  /** Final output of the free-dialogue runner (including fallback); never polish a second time. */
  dialogueFinal?: true;
  /**
   * ★ **Ambient Chat 的带外载荷**（T-087）—— 挂在**占位事件**上。
   *
   * 与 `freeDialogue` **刻意分开**（用户口径："Ambient Chat 与 T-081 tier2 freeDialogue 分开"）：
   *   · 认领判据不同：那个认 `tier === 2`，这个认**显式名单**（`AMBIENT_CHAT_NPCS`）；
   *   · 上界不同：这个的历史 / 知识 / 输出都更小（轻量闲聊）；
   *   · 出口不同：那个进 `dialogue-runner`，这个进 `ambient-runner`。
   *
   * 合成一个字段会怎样：runner 必须**再判一次**"这次到底走哪条"—— 同一个判据两处各判，
   * 正是本仓最容易漂移的形状（T-081 的 `freeDialogue` 也出于同一个理由没有做成开关）。
   *
   * ⚠️ **不落库**（`world_events` 的列固定为 `at/tick/kind/text/audience/actor/loc/speaker/cause_event_id/memo`）：
   * 它是"本批派生物"的输入，不是世界事实 —— 与 `freeDialogue` / `semantic` 同一条边界。
   */
  ambientChat?: AmbientChatPending;
  /** D-263 task wording only; batch-only, never an AI cognition/knowledge/summary source. */
  sectTaskVoice?: import('./sect-task-voice.ts').SectTaskVoicePending;
  /** C2-43b: batch-only protected expression marker; never a cognition/memory source. */
  sectVoice?: import('./sect-voice-context.ts').SectVoicePending;
  /** Produced only after the registered search handler succeeds at the bound place. */
  questInvestigation?: { questId: string; locId: string };
  /**
   * ★ **C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描的派发标记**（只在本批有效，**不落库**）。
   *
   * 领域层推白描时挂上它；`presenter.polishKindOf` 据此把这条 `sys`/`self` 事件放行到
   * `event_polish` 的个人子模板 `enc_brief` —— 且**只在 `loc` 进了名单**（`data/encounter-ai.ts`）时。
   * 名单外、AI 关、超预算、审核不过 ⇒ 一律保留规则原文。
   * 与 `ambientChat` / `fortuneTale` 同一条边界：它是"本批派生物"的输入，不是世界事实。
   */
  encounterBrief?: { id: string; loc: string };
  /**
   * ★ **C2-59b / D-CH2-M5-AI-CONTENT-01：山下旧识专线台词的派发标记**（只在本批有效，**不落库**）。
   *
   * 只有名单内的三位旧识（玄清子 / 周大眼 / 王掌柜）的开场台词会挂它 ⇒
   * `presenter.polishKindOf` 放行到 `event_polish` 的个人子模板 `reunion_voice`（每人每现实日 2 次）。
   * 名单外不挂 ⇒ 照旧走既有线（tier ≥ 2 的 `npc_dialogue`，tier ≤ 1 不润色）。
   */
  reunionVoice?: { npcId: string; scene: 'disciple_seen' | 'sect_ask' | 'old_times'; ownerId: string };
  /** Single Gateway receipt of a real successful talk; never inferred from prose. */
  questTalk?: { questId: string; npcId: string };
  /**
   * ★ **T-191 / D-210：机缘自述的带外投递**。他这一轮要讲自己撞上的那桩机缘，而装配层开着 `state.fortuneTale`
   * ⇒ 领域层只出占位白描 + 这个标记；`fortune-tale-runner` 随后补进**唯一一条**回答
   * （AI 文本 / 已生成过的回放 / 规则兜底，三选一）。⚠️ 不落库（同 `ambientChat`）。
   */
  fortuneTale?: FortuneTalePending;
  /**
   * **结构化语义标签**（M5-C / T-052 新增的**最小契约**，见 `EventSemantic`）。
   *
   * 只有"需要区分理解粒度"的事件才填（习得功法 / 施展术法 / 锻造 / 炼丹 / 交易 …）。
   * 不填 ⇒ 没有可被误解的专业内容 ⇒ 目击者拿到的就是事件原文（T-051 行为，逐字节不变）。
   *
   * ⚠️ **不落库**（`world_events` 没有这一列）：它是"本批派生物"（理解能力）的输入，
   * 不是世界事实。与 `npcId` / `causeIndex` 同一条边界。
   */
  semantic?: EventSemantic;
  /**
   * ★ **T-092：这条事件能不能形成 NPC 知识、以什么出处形成**（闭集 `KNOWLEDGE_ORIGIN_SOURCES`）。
   *
   * **缺省 = 不形成知识**（D-115 ③ 的缺省拒绝）。只由世界侧的少数生产点与 `performAction`
   * 的动作白名单打；玩家原话 / AI 文本 / 私密事件**永远不带**它。
   *
   * ⚠️ **不落库**（与 `npcId` / `semantic` 同一条边界）：它是"本批派生物"（感知）的输入，
   * 不是世界事实。落库后的出处由知识自己的 `origin` 承担。
   */
  knowledgeSource?: KnowledgeOriginSource;
  /**
   * ★ **T-095：这条事件属于哪一类处境**（闭集 `KNOWLEDGE_TOPICS`）。感知时写进知识，驱动话题台词。
   * ⚠️ **不落库**（与 `knowledgeSource` 同一条边界）。
   */
  topic?: KnowledgeTopic;
  /** ★ T-095 / T-096：这条事件属于哪一个事件实例（`IncidentRecord.id`）。**不落库** */
  incidentId?: string;
  /** ★ T-096：委托生命周期事件的结构化结果（关系规则只认它）。**不落库** */
  outcome?: QuestOutcome;
  taskInteraction?: import('./task-interaction.ts').TaskInteractionLock;
  /** ★ T-193：「他半夜被这名玩家叫醒」（关系规则据此记一笔亲近 −1；每晚至多一次）。**不落库**，与 `outcome` 同一类批内字段 */
  nightWake?: true;
  /** T-143：规则产出的章内交谈凭据，仅本批使用，不从 Action 读取。 */
  chapterBeat?: import('./data/chapter1.ts').ChapterBeat;
  /** 关键章内交谈（含拒绝）不插动态委托或 AI 回答；批内标记。 */
  chapterScene?: true;
  /**
   * ★ **T-133：这桩委托的分量**（`minor` = 举手之劳 / `major` = 真有分量）。
   *
   * 与 `outcome` 同一档：**批内有效、不落库**（`world_events` 没有这一列），
   * 由 `quest-proposal.settleCompletedQuests` 在产 `quest_settled` 事件时按
   * `threatTier` + 有没有 `defeat` 目标算出来；唯一读者是 `relations.classify`
   * 的 outcome 分支（决定"加不加交情"）。客户端**伪造不了** —— `Action` 里没有这个字段。
   */
  questWeight?: QuestWeight;
  /**
   * ★ T-096：**事件产生那一刻**在场的 NPC（升序 id）。有它时，感知的"目击"按它判，而不是按落库时的最终位置。
   *
   * 只用于产生在**本次移动之前**的事件（例如击杀动作里的"已了结"）：同一次演化里随后的移动
   * 会让最终位置与事发当刻不同（D-115 §四）。**不落库**。
   */
  presentAtEmission?: string[];
  /**
   * ★ **纯展示标记（M5-D / T-057）** —— `true` = 这条事件**只因为"有人在看"才存在**。
   *
   * ## 它要解决的那个真实缺陷
   *
   * T-057 开工前的只读实验证实过：固定 RNG、同一个 NPC 动作，
   * **有读者 → 1 条 Knowledge，无读者 → 0 条 Knowledge**。
   * 即"谁在看"会改变 NPC 知道什么，违反第一条红线：
   *
   * > **Player observation does not determine world truth.**
   *
   * 根因是两类东西共用了一条通道：
   *   ① **Domain Event**：世界真实发生的事实（NPC 打了铁、玩家做了买卖）；
   *   ② **Presentation Event**：为了让屏幕上有字而写的第二人称白描
   *      （"你回头时…"、"林子里的鸟突然全飞了。"、"他走了过来。"）。
   * ②只有在有读者时才产生 ⇒ 一旦它进了 `deriveObservation` / `deriveRelations`，
   * 观察者就间接改写了世界真值。
   *
   * ## 打了这个标记的事件会被怎么对待（唯一实现：`runtime.persistBatch` 的出口分流）
   *
   * | 去向 | 展示型（`presentation === true`） | 权威型 |
   * |---|---|---|
   * | `world_events` 表 | ❌ **不写** | ✅ 写 |
   * | **权威 eventId 序列** | ❌ **不占号** | ✅ 占号 |
   * | `deriveRumors` / `deriveRelations` / `deriveObservation` / `promoteEligible` | ❌ 不参与 | ✅ 参与 |
   * | `tickWorldVars`（世界变量） | ❌ 不参与（有防御性守卫） | ✅ 参与 |
   * | 玩家屏幕 | ✅ 走**独立的 presentation 通道** | ✅ 走事件流 |
   *
   * ## 为什么"不占号"是硬要求，而不是洁癖
   *
   * `world_events.id` 会以 `FactRef{kind:'event', id}` → `sourceEventId` 的形式进入
   * Knowledge / Memory / **升格快照**，并参与确定性 tie-break
   * （见 `propagation.cmpCandidate`、`npc-promotion.keyKnowledgeOf`）。
   * 只要展示事件占号，**"玩家在不在场"就会改变后续真实事件的数字 id** ——
   * 于是同一份存档会因为观察者不同而给出不同的排序、甚至不同的升格来源。
   * 所以 T-057 取的是**真分流**（用户 2026-09-21 裁决 2），不是"比较时删字段"。
   *
   * ⚠️ 展示事件**不跨重启**（内存 transport，不承诺刷新历史回放）——
   * 这一点与架构 §14.6 的口径一致：它是"响应表达"，不是世界事实。
   */
  presentation?: true;
  /**
   * ★ **世界演化的结构化原因**（M5-D / T-056）—— 只有 `world-evolution.ts` 产出的
   * 事件会带它（周期规则事件 / 跨档转换事件）。
   *
   * 原字段供批内规则派生；LW-4证据开关启用后仅存原事件内部收据，不下发客户端。
   * 历史追溯沿用原eventId／cause_event_id，并附可空evolution_trace（`causeIndex` 会在
   * `event-repo.appendEvents` 里被解析成真实 id）。
   *
   * ⚠️ 它**不决定**观察者能学到什么：`observation.ts` 的判据只用
   * `audience` / `loc` / `npcId` / `targetId` / `t` —— 于是"世界状态的具体数字"
   * 不会顺着这条通道灌进 NPC 的 Knowledge（用户 §七 的红线）。
   */
  worldEvolution?: WorldEvolutionTrace;
  /** C2-07：日结算/玩家影响的阈值事实，真实事件落库后再派生机会，不依赖演化开关。 */
  chapter2Change?: { key: import('./data/chapter2-world.ts').Chapter2VarKey; threshold: number; from: number; to: number; scope: string; kind: 'world_threshold' | 'faction_changed'; scopeKey?: import('./data/sect-world-scopes.ts').WorldScopeKey };
}

/** 推断/校验事件的可见范围，保证「self 有 actor、scene 有 loc」这条不变量成立 */
export function resolveAudience(e: GameEvent): EventAudience {
  if (e.audience) return e.audience;
  if (e.loc) return 'scene';
  if (e.actor) return 'self';
  return 'world';
}

/* ---------------- 属性定义 ---------------- */

export interface RootDef {
  key: string;
  name: string;
  desc: string;
  cult: number;  // 修行速度倍率
  hp: number;    // 气血倍率
  mp: number;    // 内力倍率
}

export interface BodyDef {
  key: string;
  name: string;
  desc: string;
  hp: number;    // 气血加值（可为负）
  mp: number;    // 内力加值
}

export interface OriginDef {
  key: string;
  name: string;
  desc: string;
  stone: number;
  items: string[];  // 形如 "干粮@2"
}

/**
 * ★ **一次带外自由对话的待办载荷**（M5-F / T-081）。
 *
 * 它由**领域层**在产出占位事件时挂上（那里已经算好了规则兜底台词），
 * 由**装配层**（`runtime.runAction`，COMMIT 之后）取出并交给 `game/dialogue-runner.ts`。
 *
 * ```
 * 领域层：  echo（玩家说了什么）+ sys 占位（他沉吟了一下）+ 本载荷
 * 装配层：  COMMIT 之后 → 带外请求（独立超时）→ 把**唯一一条** NPC 回答
 *           作为展示事件补进展示通道（成功 = AI 文本；失败/超时 = 规则兜底台词）
 * ```
 *
 * 三条纪律（与 `CognitionDispatch` 同构）：
 *   ① **不落库**：它是本批派生物的输入，不是世界事实；
 *   ② **异步段不读世界**：上下文在派发那一刻同步装配完（历史 / 知识 / 身份都是快照）；
 *   ③ **回答只进展示通道**：它不占权威 eventId、不进 Knowledge / 传闻 / 升格
 *      （AI 文本永不参与世界真值 —— AGENTS 铁律 3）。
 */
export interface FreeDialoguePending {
  /** Server-only transient observation ID; never action authority or NPC memory. */
  talkTurnId?: string;
  /** 玩家的**原话**（已 trim，非空才挂本载荷） */
  playerText: string;
  /** **规则兜底台词**（领域层已经选好的那一句，AI 失败 / 超时时用它） */
  ruleReply: string;
  /** 对话的历史键（`playerId|npcId`）—— 只用于"最近几轮"的确定性上界 */
  historyKey: string;
  /** ★ M8：规则层已经做好的社交决策（重要 NPC 同样有耐心；缺省 = 旧载荷形状） */
  social?: SocialCue;
  /**
   * ★ T-226：他上一轮由**规则层**说出口的那句（剧情台词，不经 AI）。runner 派发前把它记进历史，
   * 于是「按钮搭话听到一句 → 打字追问」时 AI 知道自己刚说了什么。缺省 = 上一轮已在历史里。
   */
  priorLine?: string;
  /** ★ T-228：他记得的「这次会面之前」聊过的几件（规则层渲染的短句，≤3 句；见 `chat-memo.chatMemoLinesFor`） */
  earlier?: string[];
}

/**
 * ★ **Ambient Chat 的带外载荷**（T-087）—— 挂在**占位白描**上（见 `GameEvent.ambientChat`）。
 *
 * 与 `FreeDialoguePending` 的三点结构差异，每一点都有理由：
 *
 * | 字段 | 为什么在这里 |
 * |---|---|
 * | `turn` / `maxTurns` | **轮次属于规则层**（`domain/ambient-chat.ts` 已经判好），装配层只搬运 —— 它不重算 |
 * | `closing` | "本轮之后收尾"是**本轮的属性**，不是 runner 的猜测（第 3 轮当场结束） |
 * | `historyKey` | 与 T-081 同一个键形状，于是两条链路共用同一个"最近几轮"历史桶 |
 *
 * ⚠️ 它**不含** `allowed_intents` / `allowed_places` 之类的东西 —— Ambient Chat 里
 * "AI 决定移动"在结构上写不出来（D-098 §4）。
 */
export interface AmbientChatPending {
  /** Server-only transient observation ID; never action authority or NPC memory. */
  talkTurnId?: string;
  /** 玩家的**原话**（已 trim，非空才挂本载荷） */
  playerText: string;
  /** **规则兜底台词**（领域层已经按社交决策写好的那一句，AI 失败 / 超时时用它） */
  ruleReply: string;
  /** 本轮是这个会话的第几次交互（1-based；★ M8：由 `domain/social.ts` 的会话判好） */
  turn: number;
  /**
   * 这个会话的**社交预算**（★ M8：取代 T-087 的固定 `AMBIENT_MAX_AI_TURNS = 3`）。
   * 随载荷带出只供对端约束语气；"什么时候结束"只由规则层判（收尾那一轮**不调 AI**）。
   */
  maxTurns: number;
  /** ★ M8：规则层已经做好的社交决策（AI 只负责把它说得像人） */
  social: SocialCue;
  /** 历史键（`playerId|npcId`）—— 与 `FreeDialoguePending.historyKey` 同形状 */
  historyKey: string;
  /** ★ T-230：他记得的「这次会面之前」聊过的几件（规则层渲染，≤ `CHAT_MEMO.maxLinesInAmbient` 句） */
  earlier?: string[];
}

/**
 * ★ **M8 社交决策的闭集**（`domain/social.ts` 的 `decideSocial` 是唯一产生者）。
 *
 * | 值 | 意思 |
 * |---|---|
 * | `CONTINUE` | 按钮交谈的寻常搭话（没有具体话题） |
 * | `ANSWER` | 正面回答这一问 |
 * | `DEFLECT` | 含糊带过 / 岔开（追问同一件事、陌生人打听私事） |
 * | `REFUSE` | 明说不谈（反复问同一句、出言不逊） |
 * | `ASK_BACK` | 回答之后反问一句（熟人更常见） |
 * | `REVEAL` | 多说一点他**知道**的事（关系够了才给；知道的范围仍由 Knowledge 决定） |
 * | `END_CONVERSATION` | 结束谈话 —— **规则层**的收尾句（这一轮不调 AI） |
 */
export type SocialDecision =
  | 'CONTINUE' | 'ANSWER' | 'DEFLECT' | 'REFUSE' | 'ASK_BACK' | 'REVEAL' | 'END_CONVERSATION';

/**
 * ★ **交给 AI 的社交提示**（M8）—— 只装"已经决定好的事"，全部是闭集或短词。
 *
 * AI 读它来决定**语气**，不读它来决定**能不能继续聊**（那一步在规则层已经做完）。
 * `END_CONVERSATION` 不会出现在这里：收尾那一轮根本不派发 AI。
 */
export interface SocialCue {
  decision: Exclude<SocialDecision, 'END_CONVERSATION'>;
  /** 剩余耐心的档位（不下发数字）：`high` 还愿意聊 · `mid` 一般 · `low` 快要走了 */
  patience: 'high' | 'mid' | 'low';
  /** 他此刻的本职（短词，来自 `data/social.ts`） */
  duty: string;
  /** 他与这名玩家的熟悉程度（由关系向量分档） */
  familiar: 'stranger' | 'acquaintance' | 'friend' | 'wary';
  /** 这一轮最多可以带几条他**自己知道**的事进 prompt（关系门槛；**不会**超过 Knowledge 本身） */
  knownLimit: number;
  /** ★ T-116：这一轮开场他**已经先说出口**的那句（规则层的招呼 / 提旧事；只在新会话第一轮）—— AI 接着往下说，不再重复 */
  opener?: string;
  /** ★ T-116：开场提起的那件旧事（关系记忆的固定句式 `what`）—— `about_you` 一定带上它 */
  recall?: string;
}

/* ---------------- 世界 ---------------- */

export type ExitDir = 'n' | 's' | 'e' | 'w';

export interface LocationDef {
  key: string;
  name: string;
  /** 场景标签：镇 / 野 / 界 / 山 —— 用于环境文本与可达性判断 */
  tag: string;
  desc: string;
  exits: Partial<Record<ExitDir, string>>;
  npcs: string[];
}

/**
 * NPC 分层（0 背景 / 1 模拟 / 2 重要 / 3 核心因果）。
 *
 * ⚠️ 它描述的是**当前**分层，不是恒定属性 —— 随机 NPC 升格为持久 NPC 时可能变化
 * （架构 §5.4 的分类表把 tier 归 Runtime State，**不归 Identity**）。
 * `NpcDef.tier` 只是**出身初值**；要问"这个 NPC 现在算哪一层"应当经统一注册表
 * （`npcDefOf`，M5-B / T-071），而不是直接读那张静态表 —— 随机 NPC 根本不在表里。
 * 可演进与持久化归 T-072。
 */
export type NpcTier = 0 | 1 | 2 | 3;
export interface SectPeerNeed {
  version:1;
  sectId:string;
  needId:string;
  goal:'duty_inquiry'|'tidy_shared_tools'|'sort_public_scrolls';
  phase:'duty'|'closing'|'rest';
  day:number;
}

/**
 * NPC 的**持久化档位**（架构 §7 三档生命周期 / D-045 决策七）。
 *
 * - `static`     —— 作者手写的固定卡司（静态表里那十个人）
 * - `transient`  —— 运行时产生的路人：只活内存，**不跨重启**
 * - `persistent` —— 命中升级条件后落库的 NPC（`promoteNpcPersistence()`，归 T-049）
 *
 * ⚠️ 它是**当前档位** ⇒ 属 Runtime State（见 `NpcState.persistence`），
 * **不放在**静态 `NpcDef` / Identity 里 —— 那里是"生成即定稿"的，而档位会升格。
 * 缺省口径（由 `npc-registry` 统一裁决）：静态表里的人 = `static`，其余 = `transient`。
 */
export type NpcPersistence = 'static' | 'transient' | 'persistent';

export interface NpcDef {
  /** C2-44 approved author baseline and sole growth owner; copied with the NPC definition. */
  realmBaseline?: import('./data/npc-realm-baselines.ts').NpcRealmBaseline;
  key: string;
  name: string;
  tier: NpcTier;
  loc: string;
  gold?: number;
  lines: string[];
  desc: string;
  /**
   * 归属地（默认取 `loc`）。**坐商与常驻者**靠它守住自家铺子：
   * 只在归属地与它的一跳邻居之间活动，且一旦离开就朝归属地走
   * （规则在 `world-tick.ts` 的 `tickNpcMove`）。留空即以 `loc` 为归属地。
   *
   * 加这条的原因：此前所有非 tier3 的 NPC 都做**无偏随机游走**，
   * 于是铁匠会漂到破庙去、摊子空着 —— 玩家买不成东西，
   * 而随机游走的返回时间是重尾的，靠"等"等不回来。
   */
  home?: string;
  /**
   * true = 真正流浪的（行商 / 游民 / 猎户）：不受归属地约束，全图随机走。
   * 「可遇不可求」本身就该是这类角色的手感。
   */
  roam?: boolean;
  /**
   * true = **坐镇**：待在归属地时**永不闲逛**，也不受理位置类 AI Intent（`actor_anchored`）。
   * 若被别的规则挪走，照常按 `HOME_RETURN_RATE` 往回走。
   *
   * 今天只给考核长老（D-133）：问心 → 入宗是**连着三次交谈**的仪式，
   * 而共享世界里**别的玩家的行动也在推他的演化**，闲逛速率只要 > 0 就可能把仪式打断
   * （M7-10 实测 29 局 2 次）。"低概率不在"对坐商是手感，对主持仪式的人是缺陷。
   */
  anchored?: boolean;
  /**
   * ★ **T-123：活动圈（轨迹限定）** —— 只在这些地点之间活动。
   *
   * 三个既有字段回答的是**别人怎么走**：`home` = 守着自家铺子（只在归属地与一跳邻居之间）、
   * `roam` = 全图乱走。`trail` 是第四种，**只给核心因果 NPC**：
   * "**只在这几个点之间按固定顺序轮转**"。
   *
   * ⚠️ 它与 `MOVE_RATE` 的随机闲逛**互不相干**：驱动者是因果线
   * （`world-tick.tickCausal` 的 `tickCausalTrail`），而 `tickNpcMove` 对 tier3
   * 本来就是 `continue`。所以"有没有 trail"不改变任何 tier0~2 的行为。
   *
   * ⚠️ **数组顺序即轮转顺序**（`index = floor(tick / 周期) % trail.length`）——
   * 不是装饰：它是"他此刻该在哪"的唯一口径，改顺序就改他的行程（测试钉着）。
   * `trail[0]` 必须与开场戏收束的落点一致（破庙）—— 否则收束后第一步就会"跳"。
   */
  trail?: readonly string[];
  /** 仅 tier3 核心因果 NPC 拥有 */
  causal?: { waitingFor: string; patience: number };
  /*
   * ---- M5-B（T-046）：**出身初值**（Identity 的静态来源）----
   *
   * 五个字段全部**可选**，且缺省由 `npc-registry` 统一兜底（唯一裁决处）：
   * 作者没写就取一个中性的常量档位，**绝不**由运行时反写（那条禁令见 `NpcState`）。
   * 现有十位固定卡司**一个字都没改** —— 它们全部走兜底（"不要为了 Identity 重写数据文件"）。
   */
  /** 性别档位（闭集：`'男'` / `'女'`；作者未声明时为 `'不明'`） */
  gender?: string;
  /** 出身年龄（岁）。当前年龄是派生量：`ageOf = age0 + floor((tick - birthTick) / TICKS_PER_YEAR)` */
  age0?: number;
  /** 出身（来历）。缺省 `'不详'` —— 它是**出身**，与会变的 `NpcState.loc` 是两回事 */
  origin?: string;
  /** 出身职业。当前职业看 `NpcState.currentOccupation`（回落链的最后一段才是它） */
  occupation0?: string;
  /** 出身势力。当前势力看 `NpcState.currentFaction`（同上） */
  faction0?: string;
  /** 出身修为（0 = 凡人）。当前修为看 `NpcState.realm`（同上） */
  realm0?: number;
  /*
   * ---- M5-B（T-047）：**作者显式人格** ----
   *
   * 可选，**现有十位固定卡司一个都没填**（缺省由 `npc-identity.personalityOf()` 按 seed 派生）。
   * 留这个口子的理由：作者要是想给某位卡司写死人格（例如李慕白就该是"冷 + 求道"），
   * 直接在静态表加一行即可，**不必改派生代码**；而解析优先级里它排在快照之后、生成器之前。
   *
   * ⚠️ 它**不是**"当前的他想干什么"—— 那是 `NpcState.currentGoals`（见 `NpcState`）。
   */
  personality?: NpcPersonality;
}

/**
 * NPC 的**身份（Identity）** —— 生成那一刻定稿，**永不改变**（架构 §5.1 / §5.4；M5-B / T-046）。
 *
 * ## 三类字段的判据（一句话）
 *
 * **会变的进 Runtime State（`NpcState`），不变的进这里。**
 * 所以本接口里**不许出现**任何 `current*` 语义的字段 —— 有一条**键白名单断言**钉着它。
 * `tier0` / `realm0` / `faction0` / `occupation0` 只是**出生初值**：
 * 要问"他现在算哪一层"，一律问 `npc-registry.npcDefOf()`（运行时 → 身份 → 静态表 → 动态兜底）。
 *
 * ## 谁派生、谁持久化
 *
 * - **固定卡司**：由静态表 `NpcDef` 投影（`seed = hashSeed(world.seed, 'npc', id)`、`birthTick = 0`）；
 * - **transient 路人**：由 `seed` 确定性派生（`seed = hashSeed(world.seed, 'dynamic', id)`），
 *   **seed 就是权威**，不落库；
 * - **persistent（promote 之后）**：**DB 快照是权威**（`world_meta` 的 `npcdef:<id>`，架构 §5.6）。
 *   快照一旦存在，就不再由生成器重造 —— 否则改一次词表，所有"被记住的路人"会集体换人。
 *   写入方是 **T-049**；本轮只把读取入口接好（见 `world.npcDefs`）。
 *
 * ⚠️ `generatorVersion` 是**诊断线索**（"这人的身份是 v1 生成器造的"），
 * **不是**"版本不一致就重新生成"的开关 —— 决定取值的一律是快照。
 */
export interface NpcIdentity {
  /** = `world.npc` 的键，也等于 `NpcDef.key` */
  npcId: string;
  /** 确定性派生的种子（同 seed + 同 npcId ⇒ 永远同一个人） */
  seed: number;
  name: string;
  gender: string;
  /** 出身年龄（岁）；当前年龄由 `ageOf()` 派生，不是本字段 */
  age0: number;
  /** 出现在世界里的世界刻。固定卡司恒为 0（开局就在） */
  birthTick: number;
  origin: string;
  occupation0: string;
  faction0: string;
  realm0: number;
  /** **出身**分层（当前分层看 `npcDefOf().tier`） */
  tier0: NpcTier;
  /** 身份生成器版本（诊断用，见本接口的说明） */
  generatorVersion: number;
}

/**
 * NPC 的**人格（Personality）** —— 长期稳定的人格倾向，**永不改变**（M5-B / T-047）。
 *
 * 依据架构 §6 + §5.4 分类表。字段名与数量**严格照抄架构**，不另造平行模型。
 *
 * ## 一句话边界
 *
 * **人格回答"他长期倾向于怎么想、怎么说话"，不回答"他现在想做什么"。**
 * 判据与 Identity 同一条（D-049 决策二）：
 *
 * > 会随时间或事件改变的 ⇒ Runtime；生成那一刻定下、之后永不改的 ⇒ Identity / Personality。
 *
 * 本接口里**不许出现** `goals` / `fears` / `currentGoals` / `mood` / `loc` / `faction` /
 * `relation` / `memory` / `knowledge` —— 有一条**键白名单断言**钉着它
 * （清单在 `domain/data/persona.ts` 的 `PERSONALITY_KEYS`）。
 *
 * ## 两处最容易写错的地方
 *
 * 1. **`coreDrives` ≠ `currentGoals`**：前者是"这辈子在意什么"（不可变、由 seed 派生），
 *    后者是"现在想干什么"（可写、可清空，`NpcState.currentGoals[]`）。
 *    把它俩混了，M5-F 的 Quest 发布就没有可写的地方（D-049 决策二）。
 * 2. **人格不等于能力 / 知识**：它不授予任何功法、修为、见闻。
 *    "厨子 + `curious` + `protect_family`"合法；"厨子因为人格就会金丹剑法"不合法。
 *
 * ## 谁派生、谁持久化
 *
 * - **transient 路人 / 固定卡司（作者未显式写人格时）**：由 `identity.seed` 确定性派生
 *   （`domain/data/persona.ts` 的 `generatePersonality`），**不落库**；
 * - **persistent（promote 之后）**：**DB 快照是权威** —— 一旦快照存在，
 *   词表 / 抽样口径升级都**不得**让这个人换人格（架构 §5.6 / D-049 决策一）。
 *   写入方是 **T-049**；T-047 只把读取路径接好。
 *
 * ## 取值全是闭集
 *
 * 每个字段的值必须来自 `domain/data/persona.ts` 的闭集表；AI 只能"读人格去选词"，
 * **不能新增取值、不能写人格** —— 未来的人格变更必须走规则层（如 Personality Evolution），
 * 那是独立设计，不在 T-047。
 */
export interface NpcPersonality {
  /** 秉性 2~3 个（`TRAIT_POOL` 闭集） */
  traits: string[];
  /** 他在意什么 1~2 个（`VALUE_POOL`） */
  values: string[];
  /** 处事倾向 1~2 个（`TENDENCY_POOL`） */
  tendencies: string[];
  /** 性情档位，单值（`TEMPERAMENT_POOL`） */
  temperament: string;
  /** 说话方式档位，单值（`SPEECH_STYLE_POOL`） */
  speechStyle: string;
  /** ★ **稳定内驱** 1~2 个（`CORE_DRIVE_POOL`）。**不是**"当前目标" */
  coreDrives: string[];
  /** ★ **稳定恐惧** 1~2 个（`CORE_FEAR_POOL`）。与 `coreDrives` 对称 */
  coreFears: string[];
  /** 人格生成器 / 词表版本（诊断用：**不是**"版本变了就重新生成"的开关） */
  generatorVersion: number;
}

/**
 * 一个 **persistent NPC 的整份人物定义快照**（`world_meta` 的 `npcdef:<id>`）。
 *
 * 为什么 Identity 与 Personality **装在同一条记录里**（而不是两张表 / 两个键前缀）：
 *
 * - **整体可恢复**：T-049 恢复一个持久 NPC 时只读一条记录，不会出现
 *   "身份读回来了、人格没读回来"的半个人；
 * - **一次冻结**：`promoteNpcPersistence()` 一次性定稿这两个**同源**（都从 seed 派生）
 *   又**同命运**（都不许被生成器重造）的东西，只有一个写入点；
 * - **唯一权威**：每个字段只有一个来源（`identity.*` 由 `identityOf` 负责、
 *   `personality.*` 由 `personalityOf` 负责），不存在第二份互相打架的快照。
 *
 * ⚠️ 两个版本号各自躺在自己那一半里（`identity.generatorVersion` / `personality.generatorVersion`），
 * 因为两个生成器是**各改各的**；都不参与"要不要重新生成"的判定（架构 §5.6）。
 */
export interface NpcPersonaDossier {
  /** 外貌白描（≤40字） */
  appearance: string;
  /** 说话口吻/习惯（≤30字） */
  speechStyle: string;
  /** 身世/前尘简述（≤60字） */
  backstory: string;
  /** 当下执念或所求（≤40字） */
  obsession: string;
  /** 来源：ai（大模型深化）或 rule（规则确定性兜底） */
  source: 'ai' | 'rule';
  /** 生成时的世界刻 */
  seededAtTick: number;
}

export interface NpcPersistentDef {
  identity: NpcIdentity;
  personality: NpcPersonality;
  /**
   * ★ T-192：升格那一刻定稿的**过往**。可选 —— T-192 之前的快照没有它，读不出来就回落派生
   * （`npc-past.pastOf`），不让整份快照作废。
   */
  past?: NpcPast;
  /**
   * 独立项目：动态落户人物的冻结人设档案（外貌、口吻、身世、执念）。
   * 可选字段；损坏或缺失时自动忽略，不影响 identity 与 personality。
   */
  dossier?: NpcPersonaDossier;
  /** promote 发生的世界刻（诊断 / 排查用；不参与任何取值判定） */
  promotedAt?: number;
  /**
   * **为什么这个世界记住了他** —— 升级理由，取值来自 `domain/npc-promotion.ts` 的闭集
   * `PROMOTE_REASONS`（`important_event` / `relation_band` / …）。
   *
   * ⚠️ 只记**一个标量**，不是因果图：完整的 Causality 归 M5-C 之后的 Knowledge / Core Memory，
   * 本条只回答"他当初为什么被留下"这一个问题（用户 2026-09-19 点名的 provenance）。
   * 本级校验只查"非空字符串" —— 闭集校验在**写入侧**（`promoteNpcPersistence`），
   * 免得 `types.ts` 反向依赖 domain 的规则模块。
   */
  reason?: string;
  /**
   * 触发这次升级的**那条真实事件**的 id（`world_events` 主键）。
   *
   * ⚠️ **可以缺**，而且确实会缺：`relation_band` 的来源是**多天累积**，不是单条事件 ——
   * 那时**不编一个** id 出来（与"传闻必须能指回 causeEventId"同一条诚实口径：
   * 指不回去就留空，绝不造一个假的）。
   */
  sourceEventId?: number;
}

/**
 * ★ **T-192：NPC 的过往**（D-208）—— 「他从哪来、经过什么」。与人格同一种东西：**生成即定稿**、
 * 只描述、不授予任何能力 / 数值 / 知识。
 *
 * 来源三档（`npc-past.pastOf`）：升格快照 → 固定卡司手写（`data/npc-past.ts` 的 `FIXED_CAST_PASTS`）
 * → 按 `identity.seed` 从闭集套件 `PAST_SUITES` 里挑一套。全部是纯文本、零 AI。
 */
export interface NpcPast {
  /** 出自哪一套（套件 id，或 `fixed:<npcId>`）—— 诊断与将来引用用 */
  suite: string;
  /** 早年做过什么（旧行当 / 旧身份，几个字）。**不是**当前职业（那是 `occupation0`，规则在读它） */
  former: string;
  /** 身世（第三人称、省主语，一两句）—— 人物卡与 AI 视图读它 */
  bio: string;
  /** 一件旧事（第三人称）—— 将来的机缘自述 / 传闻 / 话题可以引用 */
  oldEvent: string;
  /** 被问起从前时他自己怎么说（第一人称，带引号） */
  tell: string;
  /** 口头禅（带引号） */
  catchphrase: string;
  /** 一个小习惯（白描） */
  quirk: string;
}

/**
 * ★ **T-191 / D-210：一桩机缘的自述账**（规则事实，不含任何 AI 文本）。
 */
export interface FortuneTale {
  npcId: string;
  /** 这桩机缘之后的修为档次（同一人每桩机缘 +1 ⇒ `npcId:realm` 唯一） */
  realm: number;
  /** 机缘种类（`npc-fortune.FORTUNE_KINDS` 的 key） */
  kind: string;
  /** 撞上机缘时他在哪（地点 key） */
  loc: string;
  day: number;
  tick: number;
  /** 已听他讲过的玩家 id（每人只讲一次；有上界） */
  heard: string[];
}

/** `GameEvent.fortuneTale` 的载荷：派发需要的全部输入（runner 不再回查世界判"这次讲哪桩"） */
export interface FortuneTalePending {
  /** 账键 `npcId:realm` —— 也是「至多一次 AI」的幂等键 */
  key: string;
  /** 规则兜底（已按他的性情选好口吻） */
  ruleReply: string;
}

/** 装备槽（T-016 使用）。槽位是契约，故在 T-014 先定稿 */
/* ★ C2-93 / D-286：第四个槽「法宝」（与饰品独立，D-283） */
export const EQUIP_SLOTS = ['weapon', 'armor', 'accessory', 'treasure'] as const;
export type EquipSlot = (typeof EQUIP_SLOTS)[number];

/**
 * ★ C2-98：结构化境界要求（功法 / 法术 / 装备共用）。
 *
 * 为什么不用一个数字：炼气 1~9 与筑基、金丹不是同一条尺，`realm` 必须显式写出来，
 * 否则「筑基一层」会被误读成「炼气十层」。旧档没有 `cultivation` 时只能表达炼气，
 * 由 `cultivation/stage-access.ts` 统一降级判断，不在数据里猜。
 */
export interface StageReq {
  /** Includes configuration anchors; eligibility still requires stage-access validation. */
  realm: Exclude<import('./cultivation/stage.ts').CanonicalStage['realmId'], 'mortal'>;
  layer: number;
}

export interface ItemDef {
  key: string;
  /** C2-15：旧物品缺省为凡品；品阶属于静态定义，不写入堆叠存档。 */
  grade?: import('./data/item-grades.ts').ItemGrade;
  realmPill?: import('./data/realm-pills.ts').RealmPillEffect;
  type: 'weapon' | 'use' | 'mat';
  /** 可装备到哪个槽；缺省表示不可装备（T-016 使用） */
  slot?: EquipSlot;
  atk?: number;
  /**
   * 减伤值（护具用）。**契约在此预置，数据与结算归 T-029** ——
   * 与 T-014 预置 `slot` 是同一套做法：契约不能等到实现那天再改，
   * 否则 T-029 会同时动 `types.ts` 和 `world-data.ts`，把并行边界打掉。
   */
  def?: number;
  heal?: number;
  mp?: number;
  food?: number;
  /**
   * ★ **M7-02：冲关类丹药的判据**（闭集，目前只允许 `'qi'`）。
   *
   * 为什么不是"按物品名字判"：`use` 必须区分「普通丹药」与「凡人冲关」，
   * 而按名字判会把一条规则挂在**文案**上 —— 改个名字就静默失效（T-025 起反复钉过的口径）。
   * 这里只登记"这一类丹药是什么"；**条件与后果全在 `actions/use.ts` 的规则层**。
   */
  gate?: 'qi';
  /**
   * ★ MAP-COG-2：这一支物品是**区域简图**（值 = `data/region-maps.ts` 里的图 id）。
   *
   * 与 `gate` 同一种做法：结构化字段说"这东西是什么"，后果与判据全在 `actions/use` 的规则层 ——
   * 没有一条是按物品名字分支的。展开一次记下图上所载；图上所载已尽知时不消耗。
   */
  regionMap?: string;
  /** ★ C2-93 / D-286：法抗（法衣 / 饰品用；只减法术伤害） */
  res?: number;
  /** ★ C2-93：法宝蓄的灵力（交手时多出这么多灵力可用；不改灵力上限、不是回灵药） */
  mpBonus?: number;
  /** ★ C2-93：交手中能拿它做什么 —— 指向 battle/content.ts 的能力 id（符箓 = 用掉；法宝 = 催动） */
  battle?: string;
  /** ★ C2-98：装备 / 佩戴所需境界；缺省 = 不限。兑换与装备动作共用一个判据。 */
  realmReq?: StageReq;
  price?: number;
  desc: string;
}

/* ---------------- 玩家 ---------------- */

export interface ItemStack {
  name: string;
  n: number;
  quest?: { questId: string; role: 'delivery' | 'fetch' };
  /** 独立项目：唯一关键道具实例 id（普通可堆叠物品省略）。 */
  instanceId?: string;
  /** 独立项目：关键道具来源履历（tick + reason + 可选原主/地点）。 */
  chronicle?: Array<{ tick: number; reason: string; from?: string; loc?: string }>;
}

/* ============================================================================
 * 动态任务（M5-F / T-065）
 *
 * ★ **为什么它不在 `Player.quests` 里** —— 这是本 TASK 最容易写坏的一处：
 *
 * ```
 * Player.quests: Record<string, number>     ← 既有主线（questline.ts）
 *   p.quests['qiuxian'] = stage              ← 存的是**阶段号（number）**
 *   questline.stageOf(p) 直接读它、返回 number
 * ```
 *
 * 把结构化的任务对象塞进同一个 map，会让它**同时装 number 与对象** ——
 * 于是 `stageOf()` 会在某个玩家身上返回一个对象，"主线推进到第几级"这件事
 * 从"永远是个数字"退化成"要看运气"。所以动态任务走**独立可选字段**
 * （`PlayerFlags.questLog`，落在既有的 `flags` JSON 列里 ⇒ **零迁移**）。
 * 决策与理由见 D-079。
 * ========================================================================== */

/**
 * ★ T-096：委托**已了结**的原因（D-115 §4 的多人结局）。
 *   · `resolved_by_other` —— 事件被别人解决了（先到先得，其余人不补偿、不惩罚）；
 *   · `resolved_by_self_unaccepted` —— 是我解决的，但我当时没接下这桩委托。
 */
export type QuestClosedReason = 'resolved_by_other' | 'resolved_by_self_unaccepted';

/**
 * ★ T-096：委托生命周期事件的**结构化结果**（批内字段，不落库）。关系规则只按它判，不解析文案；
 * 于是"接下 / 了结"不再被误记成"他和我搭过话"，"办成"与"失约"各有自己的规则。
 */
export const QUEST_OUTCOMES = ['quest_accepted', 'quest_settled', 'quest_lapsed', 'quest_closed'] as const;
export type QuestOutcome = (typeof QUEST_OUTCOMES)[number];

/**
 * ★ **T-133：一桩委托的"分量"**（批内字段，不落库）——
 * 它决定**办成之后他会不会更认你这个人**，而不只是"记下了这件事"。
 *
 * | 值 | 判据（委托自己的结构化字段，见 `quest-proposal.questWeightOf`） | 事后 |
 * |---|---|---|
 * | `minor` | `threatTier === 'TRIVIAL'` 且目标里没有 `defeat` | 只留一句 **episodic** 记忆，关系轴**一分不动** |
 * | `major` | 其余（`NORMAL` 以上，或含 `defeat` 真动了手） | 保持既有口径：`familiarity +1`、`score +2`、`trust/affinity +2`、写 **core** 记忆 |
 *
 * 用户口径（2026-09-28）：「做完一些相关的任务还能增加熟悉程度……**但不是所有的任务都会增加**」——
 * 跑腿传话叫"举手之劳"，替他除害 / 跑一趟远的才叫交情。
 * ⚠️ 与 `QuestOutcome` 分开而不是给它加值：`outcome` 是**闭集**（前端标签 / 守卫都按名引用），
 * 多一个"分量"维度只该多一个字段，不该把 4 值闭集翻倍成 8 值。
 */
export const QUEST_WEIGHTS = ['minor', 'major'] as const;
export type QuestWeight = (typeof QUEST_WEIGHTS)[number];

/** 一条任务目标（闭集 `kind` + 结构化引用；**不是自由文本**） */
export interface QuestObjective {
  kind: string;
  /** `talk` = npcId；`get` = `ITEMS` 的键 */
  targetId?: string;
  /** `go` / `observe` 的地点 */
  locId?: string;
  /** `discover` 引用的事实 */
  factId?: string;
  count?: number;
  /**
   * ★ T-096：`defeat` 目标绑定的**事件实例**（`IncidentRecord.id`）。`targetId` 是那头异兽的 key。
   * 只有击败**这一次**出没的那一头才算数 —— 旧实例的委托不会被新实例误完成。
   */
  incidentId?: string;
  /**
   * ★ T-096：`defeat` 目标**在接下之后**被达成的世界刻（事件型判据的打点）。
   * 只由结算扫描在本批见到"本人击败了这一只"时写；先击败后接下永远写不上。
   */
  metTick?: number;
}

/**
 * 玩家任务簿里的一条**动态任务**（T-065 的 `applyQuestProposal()` 是它唯一的产生者）。
 *
 * ⚠️ 三个字段是**审计锚点**，缺一个都会让"这条任务从哪来"说不清：
 *   · `fingerprint` —— 提案指纹（**幂等判据**：同指纹的任务不许建第二条）；
 *   · `issuerNpcId` —— 谁发布的（世界长出来的任务必须指得回人）；
 *   · `createdAtTick` —— 哪个世界刻建的。
 *
 * ⚠️ `rewardTags` 是**实际发出的**那几个（已经过 Budget 裁剪），**不是**提案请求的那一串
 * —— 把"请求"当"已发"存下来，审计时会以为玩家拿到了他根本没拿到的奖励。
 */
export interface PlayerQuest {
  pledge?: import('./pledge-state.ts').PledgeRecord;
  interaction?: import('./task-interaction.ts').TaskInteractionLock;
  /** AIQ-07: rule-owned two-stage private commission; AI contributes prose only. */
  combination?: {
    recipeId: string; revision: number; family: 'npc_commission' | 'field_inquiry' | 'field_hunt' | 'item_delivery' | 'item_fetch' | 'escort_meet'; opportunityKey: string; targetId: string;
    title: string; stepTexts: string[]; stage: 0 | 1 | 2; targetTalks: number; issuerTalks: number;
    /** C2-52d: absent retains legacy rendezvous semantics. */
    escort?: { npcId: string; status: 'travelling' | 'arrived' | 'lost' };
    /** Absent: accepted legacy handover; 1: exact entrusted instance required. */
    handoverVersion?: 1;
    peer?: import('./sect-peer-lock.ts').PeerCommissionLock;
  };
  /** = `fingerprint`（确定性 id，不用随机数） */
  id: string;
  questType: string;
  issuerNpcId: string;
  premise: string;
  motivation: string;
  objectives: QuestObjective[];
  involvedNpcIds: string[];
  involvedLocations: string[];
  /** 实际发出的奖励 tag（来自静态表 ∩ Budget） */
  rewardTags: string[];
  /**
   * 提案声明的 Mainline Hook（T-068 的 Bridge 候选）。
   *
   * ⚠️ 它是 **Hook id**，**不是章节号** —— 任务永远无法指定"进入第几章"：
   * "哪一章"由 `mainline.STAGE_HOOKS` 那张写死的绑定表决定（见 `mainline.ts`）。
   * 可选 ⇒ 旧档（T-065 时期建的动态任务没有这个字段）读出来是 `undefined`，
   * 语义是"它不参与主线"，与"声明了空数组"是同一件事（解析侧都归一成 `[]`）。
   */
  mainlineHooks?: string[];
  threatTier: string;
  createdAtTick: number;
  /** 提案指纹（幂等判据） */
  fingerprint: string;
  /**
   * ★ 这条任务在哪个**世界日**演化成了 Bridge（T-068）。
   *
   * 「每个世界日 ≤ 1 条 Bridge」的配额判据读的就是它：
   *   · `undefined` = 还没 Bridge 过；
   *   · 数值 = 那条 Bridge 发生的 `world.day`（**世界日，不是墙钟**）。
   *
   * 为什么放在**任务上**而不是新开一个 `flags` 字段：① 它就是"这条任务的属性"
   * （rollback 口径也是"Bridge 是 Quest 的一个可空标记"）；② 配额因此可以从
   * `questLog` **推导**出来 ⇒ 不再多一个需要单独登记白名单的持久化字段；
   * ③ 重启后它随任务簿一起回来，配额判定天然正确。
   */
  bridgedDay?: number;
  /**
   * ★ **玩家"接下"这桩事的刻**（T-080）。
   *
   * ```
   * undefined = 只是被当面**委托**了（offered）—— 面板上显示为"可接下"
   * 数值      = 玩家明确应下了（accepted）—— 从此才参与完成判定与结算
   * ```
   *
   * ★ 为什么发布与接受必须是两件事（用户 2026-09-23 点名）：
   * T-076 的发布是**世界机会 ⇒ NPC 当面交代**，那是**NPC 的意图**；
   * 而"我接下了"是**玩家的意图**。把两者合成一件事，就等于
   * "NPC 一开口，任务自动挂在我身上" —— 那不是委托，那是摊派。
   * 于是：**发布只落 `offered`；只有 `quest_accept` 动作能写这个字段。**
   */
  acceptedTick?: number;
  /**
   * ★ **到期刻**（T-078）—— 建任务时由 `expiryCondition.ticks` 换算成**绝对世界刻**。
   *
   * 为什么存绝对值而不是"剩余刻数"：世界刻一直在走，存相对值的话每次读都要
   * "现在几点"才能解释它，重启 / 回放 / 视图三处迟早算出三个答案。
   * 绝对值只有一个解释方式。
   */
  expiresAt?: number;
  /**
   * ★ **奖励兑现的刻**（T-078）—— **唯一发放点**写它，它是"已发"的幂等闩。
   *
   * ⚠️ 语义变更登记（D-087）：T-065 时期是"**创建即发**"，`rewardTags` 的注释写着
   * "实际发出的奖励 tag"。T-078 起 `rewardTags` 变成**创建时锁定、完成时兑现**，
   * 这个字段就是"到底发了没有"的唯一判据（不再从 `rewardTags` 推）。
   */
  settledTick?: number;
  /**
   * ★ **判定失效的刻**（T-078）—— 到刻而目标未达成 ⇒ 零奖励、零副作用。
   *
   * 惰性写：只有真的有一条到期任务被判定过才会出现这个键（旧档读出来是 `undefined`，
   * 语义 = "还在进行中"）。它是诊断锚点，**不是**失效判据本身（判据是 `expiresAt <= tick`）。
   */
  expiredTick?: number;
  /**
   * ★ T-096：**已了结**（事件被解决而这条委托没有由我完成）的世界刻与原因。
   * 与 `expiredTick` 不同：了结不是失约 —— 不扣信任、不发奖励，只是"用不着了"。
   */
  closedTick?: number;
  closedReason?: QuestClosedReason;
  terminalReason?: 'declined' | 'abandoned';
}

/**
 * 玩家**正式知识**（M5-F / T-067）—— 「这名玩家已经确认知道的事实」。
 *
 * ## 它是什么
 *
 * 动态世界产生的经历（**真实完成**一条任务、或任何正式规则路径）可以给玩家留下
 * **一条结构化知识**；主线 Hook 判据读的就是它（`requires: {factId, minConfidence}`）。
 *
 * ## ★ 四样东西**绝不能**混成一个结构（本 TASK 的核心边界）
 *
 * | 名字 | 回答的问题 | 住在哪 |
 * |---|---|---|
 * | `NpcState.knowledge`（`NpcKnowledge`） | **某个 NPC** 认为世界是什么样 | `world_npcs.knowledge`（世界库） |
 * | **`PlayerFlags.knowledge`（本类型）** | **这名玩家**已经获得什么**正式**知识 | `players.flags`（玩家库） |
 * | `PlayerFlags.questLog`（`PlayerQuest`） | 他手上有哪些**动态任务** | `players.flags` |
 * | `Player.quests`（`Record<string, number>`） | 既有**主线**走到第几级 | `players.quests` |
 *
 * ★ **形状为什么与 `NpcKnowledge` 逐字段相同**（`TASKS.yaml` 的原文要求"复用与 NPC 相同的
 * Knowledge 结构"）：形状复用 ⇒ 校验口径（`facts.asKnowledge`）、存储身份
 * （`facts.knowledgeKey`）、有界淘汰（`facts.capKnowledge`）全部**只有一份实现**，
 * 没有第二套平行规则。**但存储与语义是分开的**：
 *
 * - 存储分开：NPC 的住世界库的 `world_npcs`，玩家的住玩家库的 `players.flags`；
 * - 语义分开：NPC 的知识**可以是错的、二手的、自相矛盾的**（那是"他认为"）；
 *   玩家的正式知识是**已经确认**的事，主线判据只按 `ref + confidence` 读它。
 *   ⇒ 玩家知识**不参与** NPC 的传播 / 观测 / 升格任何一条链路（有源码守卫钉着）。
 *
 * ⚠️ `ttl` 字段对本类型**无意义**（玩家知识没有 prune 路径，主线里程碑不该过期）；
 * 它跟着形状存在，但没有任何代码读它。真要做"遗忘"，必须是独立 TASK。
 */
export type PlayerKnowledge = NpcKnowledge;

/** ★ T-228：对话摘要的一条（键名刻意短：每名玩家至多 24 × 4 条，跟着 flags 一起落库） */
export interface ChatMemoEntry {
  /** 话题键（闭集，见 `data/chat-memo.ts`） */
  k: string;
  /** 聊过几回（1 ~ `CHAT_MEMO.maxCount`） */
  n: number;
  /** 最近一次的世界刻 */
  at: number;
  /** 最近一次他没细说（岔开 / 婉拒 / 收尾 / 沉默）⇒ 1 */
  h?: 1;
}

/**
 * ★ 地图认知的得知来源（闭集；只作留痕与诊断，不参与任何判据）。
 *   · `arrive`     走到的（真实走通的那一步 / 回程）
 *   · `explore`    观察 / 探索自己发现的岔路
 *   · `directions` 有人当面指路（结构化问路的事实）
 *   · `quest`      任务 / 委托发布或推进时点到过的地名（写实一份，之后任务没了仍保留）
 *   · `map`        照着买来的区域简图认下的（MAP-COG-2：图上画到哪儿，才知道到哪儿）
 */
export type MapRevealCause = 'arrive' | 'explore' | 'directions' | 'quest' | 'map';

/**
 * ★ **首期「地图认知与逐步发现」的玩家侧状态**（2026-10-06）。
 *
 * | 名字 | 回答的问题 | 住在哪 |
 * |---|---|---|
 * | `Player.visited` | **实际到访**过几次 | `players.visited` 列 |
 * | `Player.flags.mapKnowledge`（本类型） | **知道名字 / 知道走法** | `players.flags` JSON |
 * | `location-danger.locationRefusal` | **允许不允许进入** | 规则（配置） |
 *
 * ⇒ 三者分开：认知只决定"名字可不可见"，绝不改变到访、赶路与门禁。
 * 落点是既有的 `flags` JSON 列（**零迁移**：不动 schema / driver）；写侧唯一入口
 * 见 `domain/map-cognition.ts`（`revealPlace` / `revealRoute`），只在动作成功之后调用。
 * 读取白名单见 `player-repo`（漏登记 = 重启后走通的路与看过的名字全忘）。
 */
export interface MapKnowledge {
  /** 已知名称的地点 → 得知来源 */
  places?: Record<string, MapRevealCause>;
  /** 已知走法的方向出口（键 `from>dir`）→ 得知来源 */
  routes?: Record<string, MapRevealCause>;
}

/** 独立项目：五维性情权重（玩家与 NPC 共用，0~100 整数）。 */
export interface PersonalityWeights {
  caution: number;
  greed: number;
  aggression: number;
  loyalty: number;
  orderliness: number;
}
export const PERSONALITY_WEIGHT_KEYS = ['caution', 'greed', 'aggression', 'loyalty', 'orderliness'] as const;
export type PersonalityWeightKey = (typeof PERSONALITY_WEIGHT_KEYS)[number];

/** 独立项目：持久状态词条（复用 battle StatusMods 的字段形状，但通过类型结构内联避免循环 import）。 */
export interface PlayerStatusMods {
  atkPct?: number;
  magicPct?: number;
  defFlat?: number;
  resFlat?: number;
  eva?: number;
  flee?: number;
  dmgTaken?: number;
}
export interface PlayerStatus {
  id: string;
  name: string;
  source: string;
  mods: PlayerStatusMods;
  expireTick?: number;
  clearCondition?: string;
  appliedTick?: number;
}

export interface PlayerFlags {
  /** Private operational snapshots. Unknown/corrupt versions are retained for recovery, never silently reset. */
  pgxForge?: {version:1;worldId:string};
  pgxWorkflows?: unknown;
  /** Cache only; party_members is the authority for membership. */
  partyId?: string;
  /** LGE B01: validated by alchemyRecord; unknown saves never grant access. */
  alchemy?: unknown;
  pendingCompanionOffer?: import('./pledge-state.ts').CompanionOffer;
  companionContext?: import('./npc-cn-intent/companion.ts').CompanionContext;
  /** Public activity accounts: invalid historical JSON is preserved, never grants rights. */
  visitorActivities?: unknown;
  /** Quarantined invalid visitor battle; no automatic resource restoration. */
  visitorRecovery?: unknown;
  /** 第一章买卖的持久化提交版本（旧档从0开始，不补发奖励）。 */
  tradeRevision?: number;
  met: Record<string, number>;
  talked: Record<string, number>;
  taught?: boolean;
  /** C2-09b: registered, learned main cultivation art; absent legacy saves use the highest multiplier. */
  mainArt?: string;
  /** C2-03: optional private container; mainline progress remains only in quests.ch2. */
  chapter2?: import('./chapter2.ts').Chapter2Flags;
  /** Preserve malformed/future chapter data unchanged; domain readers seal it without resetting rewards. */
  chapter4?: unknown;
  /** STORY-THREAD-B2：主线之桥个人线头账（读取走 `story-bridge.parseBridgeLedger`，库里的值不可信） */
  storyBridge?: unknown;
  /** STORY-THREAD-B7：支线账本（`domain/side-thread.ts` 解析；畸形即丢） */
  sideThread?: unknown;
  chapter5?: unknown;
  /** Finite private chapter receipts; invalid/future raw saves are retained and sealed by domain readers. */
  chapterCoupling?: unknown;
  foundation?: import('./data/foundation.ts').FoundationRecord;
  /** CH3-GOLDEN-CORE-01：金丹品质等永久记录（见 cultivation/golden-record.ts） */
  goldenCore?: import('./cultivation/golden-record.ts').GoldenCoreRecord;
  /** Server-private high-realm history; retain malformed data so corruption cannot reset attempts. */
  expandedCultivation?: unknown;
  /** CH3-SPAR-01：切磋每日收益次数（见 spar-record.ts） */
  spar?: import('./spar-record.ts').SparRecord;
  /** CH3-SPAR-01 S-B：不接受镜像挑战（默认接受） */
  sparMirrorOff?: boolean;
  /** T-134：凡人武艺；独立于 arts，不开启修炼。没有新旧剧情版本分支。 */
  chapter1?: {
    martial?: 'shoushen_sanshi'; caseReported?: true;
    /** T-216：私人故事闭集；只选台词，不参与任务条件。 */
    mainBeasts?: true; mainBox?: true; hired?: true; seal?: true; withered?: true; caseDeep?: true;
    savedHunter?: true; tookBow?: true; drankWater?: true; firstCultivated?: true;
    shadowSeen?: number;
    farewellSender?: import('./chapter-story.ts').FarewellSender;
    farewellHeard?: Array<'wangzhanggui' | 'zhaotieshan' | 'chenyaoshi' | 'xuanqingzi'>;
    /** ★ T-176：守身三式的熟练（0 ~ MARTIAL_XP_MAX）；练到哪一式由它推出（`martialLevelOf`），不另存 */
    martialXp?: number;
    /** ★ T-180：问心第二问自己答的那一句（只记这次说过的话，不锁性格；回望里复述） */
    wish?: 'guard' | 'see' | 'path';
    /** ★ T-180：谁先把法给了你（李慕白口授 / 庙中老人口授 / 手抄）；只记第一次 */
    artFrom?: 'limubai' | 'elder' | 'book';
    /** T-201：口授与第一部真正习成分别记账，旧artFrom不推断历史。 */
    oralSource?: import('./data/chapter1.ts').OralSource;
    firstArt?: { key: string; source: import('./data/chapter1.ts').ArtFrom };
  };
  /** 与李慕白交谈过几次（他这条线的阶段判据） */
  limubai?: number;
  /**
   * 「我听过那段自述」—— **玩家私有知识，不是世界状态的副本**。
   *
   * ⚠️ 它曾被与 `limubaiPatience` / `limuLeft` 一起登记为"世界状态的派生副本、由 T-028 删掉"
   * （见 D-033 的注释与 STATUS）。T-028 施工时逐处读过代码，结论是**那条登记不准确**：
   * 另两个确实是副本（服务端**零读取**，已删），但**这一个不是** ——
   * `world-tick.ts` 的 `tickCausal` 把它当**一次性闸门**读（`!p.flags.limuSecret`）。
   * 删掉它，玩家只要与他同处一地就会**每次行动都重听一遍**那段自述：
   * 闸门里另一侧的 `st.patience <= LIMUBAI_SECRET_AT` 一旦成立就永久成立，条件再也不会变假。
   * 更正登记见 D-035。
   */
  limuSecret?: boolean;
  /**
   * 最近一次「计入繁荣度」的世界日（T-035 防刷）。
   *
   * 同一玩家每个世界日只有**第一次**有效交易贡献繁荣度；
   * 后续交易正常执行（物品与灵石照常变动），只是不再重复计入 ——
   * 治的是"买 1 个干粮卖回去、循环刷繁荣度"这条路。
   *
   * 读写在 `world-vars.ts` 的 `tickWorldVars`（规则层的一次性闸门）；
   * 落库走 `flags` JSON 列（零迁移），但 `player-repo` 的读取白名单必须同步登记，
   * 否则读盘后会丢（"写进去了、取回来没了"是最难查的那类）。
   */
  tradeDay?: number;
  /**
   * ★ **T-095：话题台词"只说一次"的账**：`npcId → 他上次对我说起的那条知识的来源事件 id`。
   * 同一件事只说一次；同一类事**再次发生**（新事件 id）会再说。读取白名单见 `player-repo`。
   */
  heardTopic?: Record<string, number>;
  /**
   * ★ **T-228 / D-250：对话摘要**：`npcId → 和他聊过的几件事`（闭集话题 + 次数 + 时刻 + 他当时是否没细说）。
   * 规则层记、**不存玩家原话**、会淡化会淘汰（配置见 `data/chat-memo.ts`）。读取白名单见 `player-repo`。
   */
  chatMemo?: Record<string, ChatMemoEntry[]>;
  /**
   * ★ **动态任务簿**（M5-F / T-065）—— `PlayerQuest[]`，**独立于 `Player.quests`**（见上）。
   *
   * 落点是**既有的 `flags` JSON 列**（`players.flags`）：
   *   · **零迁移**：不新增列、不动 `schema.sql`、不动 `driver.ts` 的 `REQUIRED_COLUMNS`；
   *   · **旧档兼容**：老存档读出来是 `undefined` ⇒ 语义"还没有任何动态任务"，
   *     与"有但是空的"是两回事（同 `relation` / `knowledge` 的惰性纪律）；
   *   · **白名单登记**：`player-repo` 逐字段重建 `flags`，漏一行就是
   *     "写进去了、取回来没了" —— 已同步登记，并有重启往返断言钉着。
   *
   * ⚠️ 为什么要住 `flags` 而不是 `Player` 顶层：顶层需要**新列**（那是一次 schema 变更，
   * 归另一个 TASK），而 `flags` 本来就是"玩家私有扩展数据"的正式落点
   * （`taught` / `tradeDay` / T-067 计划中的 `knowledge` 都在这里）。决策见 D-079。
   */
  questLog?: PlayerQuest[];
  questArchive?: string[];
  peerResultSaid?: Record<string, number>;
  peerInteraction?: import('../shared/sect-peer-view.ts').PeerInteraction;
  /**
   * ★ **玩家正式知识**（M5-F / T-067）—— `PlayerKnowledge[]`，主线 Hook 的判据来源。
   *
   * 落点同样是**既有的 `flags` JSON 列**（**零迁移**：不动 `schema.sql` / `driver.ts`）：
   *   · 旧档读出来是 `undefined` ⇒ 语义"他还没有任何正式知识"（与"有但是空的"是两回事）；
   *   · **唯一写入口**是 `mainline.grantPlayerKnowledge()` —— 校验 / 存储身份 / 有界淘汰
   *     全部复用 `facts.ts` 的同一条口径（`asKnowledge` / `knowledgeKey` / `capKnowledge`）；
   *   · `player-repo` 的读取白名单同步登记（漏一行就是"重启后知识凭空消失"）。
   *
   * ⚠️ **AI 永远不能直接写它**：AI 只能产出 QuestProposal，而写入只发生在
   * **规则判定"这条动态任务真的完成了"之后**（T-068 的 Bridge）。
   */
  knowledge?: PlayerKnowledge[];
  /**
   * ★ **T-121：待选的奇遇**（探索时遇上、还没拿主意）。只存 id 与遇上的时空；
   * 内容在 `data/encounters.ts`。去做别的耗时动作 ⇒ 按该奇遇的 `ignore` 了结（`domain/encounter.ts`）。
   * 读取白名单见 `player-repo`（漏登记 = 重启后待选的奇遇凭空消失）。
   */
  encounter?: PendingEncounter;
  /** ★ T-121：最近一次遇上奇遇的世界日（每人每世界日至多一次） */
  encounterDay?: number;
  /** ★ T-175：最近一次遇上奇遇的墙钟毫秒（生产路径的间隔判据；读取白名单见 player-repo） */
  encounterAt?: number;
  /** ★ T-121：各奇遇最近一次遇上的世界日（同一个奇遇的冷却） */
  encounterSeen?: Record<string, number>;
  /**
   * ★ **T-174a：精力**（玩家自己的时间）。没有记录 ⇒ 满格（存量角色零迁移）。
   * 数值与结算的唯一出处：`domain/stamina.ts`；读取白名单见 `player-repo`（漏登记 = 重启后精力回满 / 冷却失效）。
   */
  stamina?: StaminaRecord;
  /**
   * ★ **T-174d：在路上**（赶路的行程，墙钟）。有它 ⇒ 除了观察 / 说话 / 停下，别的动作一律拦住。
   * 到点的格子在下一次动作（含前端到点自动发的 `travel/step`）时结算。
   */
  journey?: JourneyRecord;
  /** ★ FLYING-SWORD-01：御剑术层次与各飞剑耐久（规则在 `domain/flying-sword.ts`；读档白名单见 player-repo · parseFlyingSword） */
  flyingSword?: import('./flying-sword.ts').FlyingSwordRecord;
  /** ★ C2-91 / D-285：进行中的战斗（一人一场；读档白名单见 player-repo · battle/session.parseBattleRecord） */
  battle?: import('./battle/session.ts').BattleRecord;
  /** ★ C2-93 / D-286：选好带进战斗的能力（≤ CARRY_LIMIT；没选过 = 按习得顺序取前几个） */
  battleCarry?: string[];
  /** D-BATTLE-DEFAULT-MANUAL-01：开打方式（auto 一键打完 / manual 逐回合）；没选过 = 逐回合 */
  battleMode?: 'auto' | 'manual';
  /**
   * ★ D-COMBAT-DEPTH-01：新号「首战教学」待办 —— 只有真实建号（routes/auth.ts rollUnique）才会置 true，老档 / 夹具没有。
   * 有它且没选过开打方式 ⇒ 第一场逐回合（battleModeOf）；第一次进 beginEncounter 即消耗（读档白名单见 player-repo）。
   */
  battleTeach?: boolean;
  /** ★ C2-25a / D-290：狩猎撞见的精英（离开此地即散；动手即散） */
  eliteSight?: { key: string; loc: string };
  /** ★ C2-80 / D-M3P-01：进行中的秘境实例 + 每世界日进入次数（读档白名单见 secret-realm/parse） */
  secretRealm?: import('./secret-realm/types.ts').SecretRealmFlags;
  /** ★ 委托告示栏进度（读取时逐项校验，见 commission-board.boardRecordOf） */
  board?: import('./commission-board.ts').BoardFlags;
  /**
   * ★ **T-181 / D-200：近况与当面感知的玩家侧账**（只收静态 NPC 的 id；坏值丢弃，见 `npc-life.parseLifeFlags`）。
   *   · `heard[npcId]`    —— 他的近况你听到第几拍（同一拍只说一次；初次见面记到当前拍，不拿旧闻招呼生人）；
   *   · `metAt[npcId]`    —— 上次当面说话的真实时刻（ms）：隔得够久，他先认出你「这两天没见」；
   *   · `disciple[npcId]` —— 入宗之后他已经见过你（「这身道袍……」只说一次）。
   */
  life?: {
    heard?: Record<string, number>; metAt?: Record<string, number>; disciple?: Record<string, true>;
    /** V2 exact actual disclosures, including separate private alternatives and historical recaps. */
    disclosed?: string[];
    /** ★ T-193：今晚（按世界日）已经叫醒过谁 —— 同一晚第二次不再扣亲近、不再念叨 */
    woke?: Record<string, number>;
  };
  /**
   * ★ **T-196 / D-216：选择卡**（`domain/offer.ts`）。读取白名单见 `player-repo`（漏登记 = 重启后卡片消失 / 「再说吧」当天又弹 / 应下的支线不认）。
   *   · `offer`        —— 此刻挂着的那张卡（只存「是哪件事」，文字每次从数据现取；委托卡不存，认任务簿）；
   *   · `offerLater`   —— 「再说吧 / 先不急」那天的世界日（当天不再提）；
   *   · `sideAccepted` —— 应下了的支线（第 1 级的判据）。
   */
  offer?: { kind: 'sideline' | 'newcomer'; key: string; npcId: string };
  offerLater?: Record<string, number>;
  sideAccepted?: Record<string, true>;
  /**
   * ★ **T-165：入世小传 / 外貌白描 / 口头禅**（掷命时生成一次，**纯展示**）。
   *
   * 落点同 `questLog`：既有 `flags` JSON 列（**零迁移**）；`player-repo` 读取白名单同步登记
   * （漏一行 = 重启后展示消失）。存量角色**不补发** —— 没有就是没有，
   * 与"有但是空的"是两回事（同 `relation` / `knowledge` 的惰性纪律）。
   */
  birth?: BirthFlavor;
  /** PLAYER-IDENTITY-01：冻结的入世资料，仅展示，无数值影响。 */
  demographics?: { gender: '男' | '女'; age: number };
  /**
   * ★ **T-166：命格**（隐藏属性 · 影子模式）。
   *
   * ⚠️ **生产规则层零读取** —— 修炼 / 奇遇率 / 战斗 / 试炼一律不看它（有源码守卫钉着）。
   * 落点同 `birth`：既有 `flags` JSON 列（**零迁移**）；`player-repo` 读取白名单同步登记。
   * 玩家端**不下发**（快照里没有它）—— 只有管理端对照页能看见。
   */
  fate?: Fate;
  /**
   * ★ 首期地图认知（见上 `MapKnowledge`）：知道名字的地点 / 知道走法的连接。
   * 与 `visited`（实际到访）、门禁（允许进入）分开；默认已知部分**不入库**（读时从配置与任务状态投影）。
   */
  mapKnowledge?: MapKnowledge;
  /** 独立项目：玩家五维性情权重（托管默认倾向与自动行动过滤；无则视为中性 50）。 */
  personalityWeights?: PersonalityWeights;
  /** 独立项目：最小持久状态层（来源/属性修正/到期刻/解除条件）。 */
  statuses?: PlayerStatus[];
  /** 独立项目：骨龄与寿元档案（混合流速：世界日 + 闭关/破境/奇遇流逝；延寿/损寿修正）。 */
  ageRecord?: import('./age-lifespan.ts').PlayerAgeRecord;
  /**
   * Phase 2 休眠扩展占位：只存不复用、不参与任何已实现公式、不喂进 Prompt。
   * 字段清单：lifespan、pill_toxicity、sanity_erosion、soul_strength、charisma、karma、aura_leak、
   * crafts（forging/formation/talisman/spirit_farming/beast_taming/appraisal）、speed/crit_rate/armor_pen/stealth。
   */
  dormant?: {
    lifespanUsed?: number; lifespanMax?: number;
    pillToxicity?: number; sanityErosion?: number;
    soulStrength?: number; charisma?: number; karma?: number; auraLeak?: number;
    crafts?: Partial<Record<'forging' | 'formation' | 'talisman' | 'spirit_farming' | 'beast_taming' | 'appraisal', number>>;
    speed?: number; critRate?: number; armorPen?: number; stealth?: number;
  };
}

/**
 * ★ T-166：命格（**隐藏属性 · 影子模式**）。
 *
 * ⚠️ **生产规则层零读取** —— 修炼 / 奇遇率 / 战斗 / 试炼一律不看它（有源码守卫钉着）；
 * 玩家端**不下发**（`snapshotOf` 里没有它）—— 只有管理端对照页能看见。
 */
export interface Fate {
  /** 悟性（1~100 整数） */
  insight: number;
  /** 道心（1~100 整数） */
  resolve: number;
  /** 神识（1~100 整数） */
  sense: number;
  /** 气运（1~100 整数） */
  luck: number;
  /** 总评档（由四项均值派生；闭集与阈值见 `data/fate.ts` 的 `FATE_GRADES` / `gradeOf`） */
  grade: string;
}

/** ★ T-165：掷命展示三件套（纯字符串，无任何数值含义） */
export interface BirthFlavor {
  /** 出身小传（按出身的池子，第二人称 1~2 句） */
  bio: string;
  /** 外貌白描（与出身 / 灵根 / 体质独立随机） */
  appearance: string;
  /** 口头禅（一句短话） */
  catchphrase: string;
}

/** ★ T-121：一个待选的奇遇（玩家私有） */
export interface PendingEncounter {
  id: string;
  /** 在哪遇上的（人不在这里了 ⇒ 视为已过去，静默清掉） */
  loc: string;
  /** 遇上的世界刻（结果抽签的盐之一：同一次奇遇怎么选都不能重抽） */
  tick: number;
}

/** 玩家私有状态。注意 root/body/origin 存 key 而非整个对象，便于落库。 */
export interface Player {
  /** New realms use this structured authority; old 0..9 consumers retain a bounded projection. */
  cultivation?: import('./cultivation/stage.ts').CultivationStage;
  id: string;
  token: string;
  /**
   * ★ T-159：登录邮箱（**规范化小写**，唯一）。
   *
   * 缺省 = 游客账号（`undefined`，不是空串）。与 `pass_hash` 同一条边界：
   * **哈希永不进 Player 对象 / 快照** —— 只有 `player-repo.loadAuthByEmail` 单独读它。
   */
  email?: string;
  name: string;
  root: string;
  body: string;
  origin: string;
  realm: number;
  cult: number;
  cultNeed: number;
  hp: number;
  hpMax: number;
  mp: number;
  mpMax: number;
  atk: number;
  stones: number;
  items: ItemStack[];
  flags: PlayerFlags;
  loc: string;
  online: boolean;
  /**
   * 已踏足的地点（组 A 修正）。
   * 之前「曾至」读的是全局 `WORLD.visited` → 新玩家会看到别人去过的地方标「曾至」。
   * 「我去过哪」本来就是玩家私有状态，必须存这里。
   */
  visited: Record<string, number>;
  /*
   * ---- M3 字段（T-014 预置：类型 + 建表 + 落库一次做齐）----
   * 读写方分别归 T-015 / T-016 / T-019，这里只保证「字段存在且能持久化」，
   * 使那三个 TASK 不必再动本文件与 Repository。
   */
  /** 已学功法 key。空数组 = 尚未得功法 —— 按 PRD §29 不得修炼（T-015） */
  arts: string[];
  /** 装备槽 -> 物品名；null 表示该槽空着（T-016） */
  equip: Record<EquipSlot, string | null>;
  /** 主线阶段：questKey -> 阶段号，0 或缺失表示未开始（T-019） */
  quests: Record<string, number>;
}

/**
 * 一条天下传闻（T-026）。
 *
 * ⚠️ `causeEventId` **必填**，这不是风格选择而是契约：PRD §24 要求
 * 「先发生事件，再产生叙事」——**没有来源的传闻就是编的**。
 * 设成必填之后，「凭空生成一条传闻」在类型上就写不出来了；
 * `undefined` 只可能来自历史遗留的脏数据，由 `world-repo.loadWorld` 丢弃。
 * 与之配套的规则在 `rumor.ts`：**指不回去就不生成**（宁缺毋滥）。
 */
export interface Rumor {
  day: number;
  text: string;
  /** 来源事件在 `world_events` 里的 id（真凭实据，可回查） */
  causeEventId: number;
}

/* ============================================================================
 * Relationship 的多维契约（M5-C / T-054，架构 §10）
 *
 * ★ 一句话：**关系不止一个好感度。**
 * 「认识很久但不信任」与「刚认识却一见如故」在单值模型里表达不出来 —— 前者要求
 * `familiarity` 高而 `trust` 低，后者正好相反。所以关系从"一个数"升级成一个**向量**。
 * ========================================================================== */

/** 三个**正式启用**的关系轴（闭集；`score` 不算"轴"，它是兼容旧系统的综合值，见下） */
export const RELATION_AXES = ['familiarity', 'trust', 'affinity'] as const;
export type RelationAxis = (typeof RELATION_AXES)[number];

/**
 * 一个 NPC 对**某个玩家**的关系向量（架构 §10.1）。
 *
 * | 轴 | 回答的问题 | 取值范围 |
 * |---|---|---|
 * | `familiarity` | 我们有多熟 | `[0, 20]`（熟不熟**不可能为负**） |
 * | `trust` | 我有多相信你 | `[-20, 20]` |
 * | `affinity` | 我对你情感上多亲近 | `[-20, 20]` |
 * | `score` | **兼容旧系统的综合关系值**（负 = 恶感） | `[-20, 20]` |
 *
 * ★ **四个轴不许互相等价**：`familiarity` 高完全可以伴着 `trust` 低（常见过、但不信他）。
 * 有一条定向断言钉着"陌生事件只影响该影响的那些轴"。
 *
 * ★ `score` 是**唯一**被 `relationBand()` 读的那一个 —— 分档口径（面熟 / 亲近 / 结怨）
 * 一个字都没变（T-028 的产品口径），这是"升级关系模型**不改变**既有展示与升格判据"的关键。
 *
 * ★ 取值范围与夹取**只有一处实现**（`relations.normalizeRelationVec`）：
 * 调用方一律不许自己 clamp（否则同一份数据在两个入口会得到两个答案）。
 * 越界 / `NaN` / `Infinity` 一律**就地夹回**，绝不许进正式状态。
 *
 * ★ **预留四轴**（`fear` / `debt` / `hostility` / `respect`）：本轮**只留字段位**，
 * 没有任何规则写它们、没有任何消费方读它们 —— 它们是"将来的语义位置"，
 * 不是"提前实现的玩法"（TASKS 的 out_of_scope）。
 */
export interface RelationVec {
  /** 熟不熟（`[0, 20]`） */
  familiarity: number;
  /** 信不信（`[-20, 20]`） */
  trust: number;
  /** 喜不喜欢 / 亲不亲近（`[-20, 20]`） */
  affinity: number;
  /** 既有单一好感分（`[-20, 20]`）；仍由规则累加，`relationBand()` 只读它 */
  score: number;
  /* ---- 预留（v1 不实现，只留可选字段位）---- */
  fear?: number;
  debt?: number;
  hostility?: number;
  respect?: number;
}

/**
 * NPC 对玩家的关系：玩家 **id** → 关系向量。
 *
 * ⚠️ **键永远是玩家 id**（T-054 的 v1 范围）：NPC→NPC 的关系图谱是**未来项**
 * （M5-C 复核已明确），本轮**没有**偷偷实现它 —— T-055 的传播也不会成为建立它的理由。
 *
 * ⚠️ **旧存档兼容**：本字段从前是 `Record<string, number>`（单值）。载入时遇到数字
 * 一律归一为 `{ familiarity: n, trust: n, affinity: n, score: n }`（架构 §10.1）——
 * 于是旧玩家的关系**既不丢分数、也不被重置**，而 `relationBand()` 与 `impressionView()`
 * 一行都不用改（它们读的是 `score`）。归一与校验的唯一实现在 `relations.asRelationVec`。
 */
export type NpcRelation = Record<string, RelationVec>;

/**
 * ★ **T-187：NPC 与 NPC 之间的交情**（一条）。
 *
 * 与 `NpcRelation`（NPC 对**玩家**的关系）是**两套**，互不读写：
 * 那边是"他怎么看你"（四轴，由玩家行为驱动），这边是"镇上的人彼此什么关系"
 * （两轴：`fam` 熟不熟 / `trust` 信不信，由**真实事件**驱动）。
 *
 * 三条纪律（与 relation / memory / knowledge 同一条）：
 *  - **只由真实事件形成**：没有事件就没有交情（有断言钉着）；
 *  - **可选 + 惰性写入 + `newWorld()` 不预置** ⇒ 空交情的世界字节与 T-187 之前完全一致；
 *  - 上限由 `domain/npc-ties.ts` 的 `TIE_MAX` 守（超了按最久未动淘汰），规则层不自己截。
 */
export interface NpcTie {
  /** 熟不熟（0 = 只是认得；越大越熟）。只由「真的说过话 / 真的一起经历过」累加 */
  fam: number;
  /** 信不信（**可为负**：信不过）。只由结构化冲突事件扣 */
  trust: number;
  /** 最近一次变动的世界刻 —— 淘汰与诊断都读它，不参与任何玩法判定 */
  lastTick: number;
}

/** NPC 之间的交情账：`npcId -> NpcTie`。唯一写入口 `domain/npc-ties.ts` 的 `recordTie()` */
export type NpcTies = Record<string, NpcTie>;

/**
 * 记忆的**层级**（M5-C / T-053，架构 §8.1）。
 *
 * ```
 * episodic  普通经历 —— 超过上界按「最旧的先淘汰」（FIFO）
 * core      不该遗忘的经历 —— **不参与 FIFO**，单独一条上界（4）
 * ```
 *
 * ★ 两层**同住一个数组**（`world_npcs.memory` 那一列），不是第二套存储 ——
 * 架构 §8.1 的四层表里，Short-term Conversation 不入这一列，Episodic / Core 都入。
 */
export const MEMORY_LAYERS = ['episodic', 'core'] as const;
export type MemoryLayer = (typeof MEMORY_LAYERS)[number];

/**
 * 一条 NPC 记忆 —— **只记「已经发生过的事」**，不记推测、不记 AI 编的话。
 * 上界（每个 NPC 最多记多少条）由 T-028 / T-053 守，这里是契约。
 *
 * ★ `memory`（「我经历过什么」）与 `NpcKnowledge`（「我相信什么」）是**两个系统**：
 * 传播来的听说/传闻进 Knowledge 而**不进** Memory —— 除非这个 NPC 本人真的参与了
 * 对应那条结构化事件（见 `domain/npc-memory.ts` 文件头）。
 */
export interface NpcMemory {
  /**
   * 层级（M5-C / T-053）。**可选**：
   *
   * - 缺省（`undefined`）**一律解释为 `'episodic'`** —— 于是 T-028 存下的旧档
   *   **一行都不用改写**（架构 §8.2 的零迁移口径）；
   * - 只有 `'core'` 会被显式写下来（episodic 不写这个键）—— 与
   *   `NpcState.relation` / `knowledge` 同一条"惰性字段"纪律：不写就是缺省语义，
   *   写了才说明它与缺省不同。
   */
  layer?: MemoryLayer;
  /** 与谁有关（玩家 id）。省略表示与某个玩家无关（环境 / 他人之间的事） */
  about?: string;
  /** 发生了什么（一句话，来自真实 Event） */
  what: string;
  /** 发生时的世界刻，便于排序与将来做衰减 */
  tick: number;
  /** 指向产生这条记忆的事件（`world_events.id`）—— 指不回去就不该记（PRD §24） */
  eventId?: number;
}

/* ============================================================================
 * Fact / Knowledge 契约（M5-C / T-050，架构 §9）
 *
 * 三样东西，别混：
 *
 * | 名字 | 回答的问题 | 属于谁 |
 * |---|---|---|
 * | `FactRef` + `FactValue` | **世界上这件事是不是真的** | 不属于任何人（世界真值） |
 * | `NpcKnowledge` | **这个 NPC 认为世界是什么样** | 属于那一个 NPC |
 * | `NpcMemory`（见上） | **这个 NPC 亲历过什么** | 属于那一个 NPC |
 *
 * ★ 三者可以互相矛盾，而且**必须允许**矛盾：
 * 世界真值是 `bandit_leader_fallen = true` 时，某个 NPC 心里仍可以是
 * 「寨主还活着」（confidence 0.9）。反过来也一样：全村都以为商路安全，
 * 而真值已经是 `route_unsafe = true`（谣言与真相不同步）。
 * ========================================================================== */

/** `FactRef` 的两种 kind（闭集）。`canon` = 登记过的稳定 id；`event` = 真实的 `world_events.id` */
export const FACT_REF_KINDS = ['canon', 'event'] as const;
export type FactRefKind = (typeof FACT_REF_KINDS)[number];

/**
 * **一条事实的引用** —— NPC / Quest / 主线引用事实时**只许**用这个结构。
 *
 * ```ts
 * type FactRef =
 *   | { kind: 'canon'; id: string }   // 登记在 data/facts.ts 的稳定 id（跨重启不变）
 *   | { kind: 'event'; id: number };  // 真实写入 world_events 之后拿到的 id
 * ```
 *
 * ## 为什么要分两种（而不是"每条事件都编一个事实"）
 *
 * 主线 Hook / Quest 的 `requiredKnownFacts` 需要一个**跨重启稳定**的引用点 ——
 * 那就是 `canon`；而 NPC 日常"看见 / 听说"的东西，天然对应的是**一条真实事件**
 * （`world_events.id`）—— 那就是 `event`。
 *
 * ⚠️ **不许给每条 `GameEvent` 再编一个影子 canon Fact**：那会造出第二套事实体系，
 * 而且"同一件事"会有两个 id（一个是事件、一个是影子事实），迟早对不上。
 *
 * ⚠️ `{ kind: 'event', id }` 里的 id 必须是**已经落库的真实事件 id**。
 * 域层只能校验形状（正整数）；"这个 id 在库里真的存在"由写入方保证 ——
 * 它手握 `appendEventsWithIds` 返回的那串 id（T-051 的挂载点就在那里）。
 * 绝不允许拿一个"还没落库、因此还没有 id"的事件来冒充。
 */
export type FactRef =
  | { kind: 'canon'; id: string }
  | { kind: 'event'; id: number };

/**
 * **世界真值**（架构 §9.2）—— 派生读模型，**不是第二份可变状态**。
 *
 * `truth: 'unknown'` 的语义是"本表不认识这个 factId"（不是 false！）。
 * 这两者必须分清：`false` 是"这件事不成立"（世界知道），
 * `'unknown'` 是"没人登记过这件事"（世界没这个说法）。
 */
export interface FactValue {
  factId: string;
  truth: boolean | 'unknown';
  /** 从哪一刻起为真（**只有 `stored` 事实才有** —— 见 `domain/facts.ts` 的 `evaluateFact`） */
  since?: number;
}

/** `stored` 事实在 `world_meta` 的 `fact:<id>` 键里存的东西 */
export interface FactStoredValue {
  truth: boolean;
  since?: number;
}

/** Knowledge 的五种来源（闭集，架构 §12.1）。confidence 的基线由来源决定，不在这里编码 */
export const KNOWLEDGE_SOURCES = ['observed', 'heard', 'rumor', 'inferred', 'public'] as const;
export type KnowledgeSource = (typeof KNOWLEDGE_SOURCES)[number];

/** Knowledge **来源**的闭集。`self` = 亲历（无 id）；其余必须指出"从谁 / 哪条来的" */
export const KNOWLEDGE_SOURCE_REF_KINDS = ['self', 'npc', 'event', 'canon', 'talk'] as const;
export type KnowledgeSourceRefKind = (typeof KNOWLEDGE_SOURCE_REF_KINDS)[number];

/**
 * 这条知识**从谁那儿来的**（provenance 的一半）。
 *
 * ⚠️ 为什么拆出来而不是塞进一个自由字符串：旧设计是 `source: string`，
 * 里面混着 `'self'` / `npcId` / `eventId` / `'canon'` 四种语义完全不同的东西 ——
 * 于是"这条知识是亲眼见的，还是听张三说的"在类型上就分不出来，
 * 而这两件事在"要不要继续传播 / 该不该相信"上的答案完全不同（D-055 复核 ②）。
 */
export interface KnowledgeSourceRef {
  kind: KnowledgeSourceRefKind;
  /** 非 `self` 的来源必须给出目标（npcId / 事件 id 的字符串形式 / factId / 说话者） */
  id?: string;
}

/**
 * ★ **T-092：知识的出处标记（闭集）** —— "这条知识是由哪一类**规则事件**形成的"。
 *
 * ## 它为什么存在（D-115 ①③④）
 *
 * 审计实测：玩家对 NPC 的**自由输入原话**被存成 NPC 知识、传播给别的 NPC、再进入
 * **另一名玩家**的 AI 对话载荷。修法是**缺省拒绝**：感知闸门只接受**显式**带了这个标记的事件；
 * 漏登记一个新入口的后果是"进不了知识"，而不是"泄漏"。
 *
 * | 值 | 生产点 |
 * |---|---|
 * | `world_seed` | `rumor.seedWorld`（开局三条世界事实） |
 * | `world_daily` | `npc-action.tickWorldEvents`（日级世界事件） |
 * | `npc_routine` | `npc-action.tickNpcAction`（NPC 本职行为） |
 * | `core_causal` | `world-tick.tickCausal` 的 world 级事件（李慕白收束 / 离场） |
 * | `world_evolution` | `world-evolution` 的周期规则与跨档事件 |
 * | `world_vars` | `world-vars` 的变量变化叙述 |
 * | `npc_intent` | `npc-intent` 的执行事件 |
 * | `player_deed` | `performAction` 按**动作白名单**统一打（见 `data/knowledge-sources.ts`） |
 * | `world_incident` | `domain/incident.ts`（T-095：山林异兽这类有唯一结局的世界事件） |
 *
 * ⚠️ **永远不在这张表里的**：玩家原话（回显 / 公开聊天）、AI 生成文本、`audience:'self'` 的私密事件。
 */
export const KNOWLEDGE_ORIGIN_SOURCES = [
  'world_seed',
  'world_daily',
  'npc_routine',
  'core_causal',
  'world_evolution',
  'world_vars',
  'npc_intent',
  'player_deed',
  'world_incident',    /* ★ T-095：世界事件记录（IncidentRecord）的出事 / 了结事件 */
  'sect_admission',    /* T-216：规则入门礼的第三人称公开摘要，仅姓名与宗门。 */
  /*
   * ★ T-188：**玩家张贴的告示**。
   *
   * ⚠️ 为什么它可以进这张表（T-092 的缺省拒绝不是"凡是玩家的都不许进"）：
   * 进表的判据是「**有没有可能夹带玩家原话**」，而不是"是不是玩家干的"。
   * 告示正文一律由 `data/notices.ts` 的闭集模板 + 结构化槽位生成（动作层**不读** `text`），
   * 于是它和 `world_daily` 那些一样，是"规则写的句子"。
   */
  'notice', 'pledge_arrival'
] as const;
export type KnowledgeOriginSource = (typeof KNOWLEDGE_ORIGIN_SOURCES)[number];

/**
 * ★ **T-095：知识的"话题"闭集** —— 这条知识说的是**哪一类处境**（结构化，不解析文案）。
 *
 * 它回答 NPC 台词层的一个问题："他此刻心里挂着什么事"。由事件的批内字段 `topic` 带进感知，
 * 写进知识；传播时原样随行。台词表（`data/topic-lines.ts`）按它取句。
 */
export const KNOWLEDGE_TOPICS = ['beast_threat', 'beast_threat_cleared', 'sect_admission'] as const;
export type KnowledgeTopic = (typeof KNOWLEDGE_TOPICS)[number];

/** ★ T-095：有唯一结局的世界事件的**种类**闭集（每种同时最多一个进行中的实例） */
export const INCIDENT_KINDS = ['shanlin_beast'] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

/**
 * ★ **T-095：一件世界事件的记录**（D-115 §4）—— 落 `world_meta` 的 `incident:<kind>` 键（新键零迁移）。
 *
 * 一个种类只有**一条当前记录**：进行中的那一次，或者最近一次已了结的那一次（带冷却）。
 * 实例 id 形如 `shanlin_beast#<startTick>`，**永不复用** ⇒ 旧委托与新实例绝不会误配。
 */
export interface IncidentRecord {
  taskConsequences?: string[];
  taskConsequenceTexts?: string[];
  id: string;
  kind: IncidentKind;
  state: 'active' | 'resolved';
  /** 第几次出现（1 起）—— 文案带序号，传闻按原文去重时才不会吞掉重复出现 */
  seq: number;
  startTick: number;
  resolvedTick?: number;
  /** 了结者（玩家 id）；只在 `resolved` 时有 */
  resolvedBy?: string;
  /** 这一刻之前不会再出现（`resolved` 时由了结方写） */
  cooldownUntil?: number;
  /**
   * ★ T-096：出事那条事件落库后的**真实 id**（`persistBatch` 回填）。委托机会只能指回真实事件，
   * 所以事件进行期间的"持续信号"靠它（没有它就不发机会 —— 指不回去就不发）。
   */
  startEventId?: number;
}

/**
 * ★ **T-092：一条 NPC 知识的出处**。只有两处能写：感知闸门（`observation.ts`）与存量迁移（T-093）；
 * 传播时原样随行。
 *
 * **判据是"有没有合法 origin"**，不是"有没有 `aboutPlayer`"（D-115 §3）：
 * 旧知识两者都没有，按后者判等于全部放行。
 */
export interface KnowledgeOrigin {
  pledgeArrival?: import('./pledge-state.ts').PledgeArrival;
  source: KnowledgeOriginSource;
  /**
   * 这条知识**关于哪名玩家**（来源事件的 `actor`）。
   * AI 载荷的唯一读口 `knowledgeVisibleTo` 据此只给**本人**看（涉及他人的公开事迹，
   * 要等有第三人称摘要之后再对其他玩家放开 —— 另立 TASK）。
   */
  aboutPlayer?: string;
}

/**
 * **一个 NPC 认为世界是什么样**（架构 §9.4 + M5-C 复核修订）。
 *
 * ## 一句话边界
 *
 * `NpcMemory` 记的是**他亲历过什么**（已发生的事，只增不减，指向 eventId）；
 * `NpcKnowledge` 记的是**他相信世界是什么样**（可以是二手、可以是错的、
 * 可以**自相矛盾**、可以过期遗忘）。**知识不是记忆**，两者不互相存。
 *
 * ## confidence 与 importance 是**两个正交维度**
 *
 * | 字段 | 回答 | 高值意味着 |
 * |---|---|---|
 * | `confidence` | 他**有多信**这件事 | 亲眼见 0.9 / 听说的 0.4 / 从别处推出的 0.3 |
 * | `importance` | 这件事**有多值得记住** | 关系到至亲 / 生死 / 主线 ⇒ 高 |
 *
 * 维度的正交性是**刻意**的，不是巧合：NPC 完全可能
 * 「不太相信（`confidence 0.3`）但极其在意（`importance 0.95`）」
 * —— 例如听说"黑风寨寨主其实已经死了"。**两者不许互相代替**：
 * 只留 confidence 会让"重要的低可信消息"先被淘汰掉，
 * 只留 importance 会让"随口一句传闻"和"亲眼所见"一样可信。
 *
 * ## 允许自相矛盾（**不许覆盖**）
 *
 * 同一条 `FactRef` 上可以并存多条 Knowledge（王掌柜说黑风寨在东官道、
 * 茶博士说黑风寨已经撤了）—— 两条都留着。"他此刻更信哪一条"由
 * `resolveBelief()` 现场算（确定性：confidence → learnedAt → sourceEventId → 规范化键），
 * **不是**靠写入时覆盖。存储身份 = `(FactRef, sourceRef)`：同源的新消息才算"更新同一条"，
 * **不同源的消息永远并存**。
 *
 * ## `sourceEventId` 的口径：**有则真实，无则为空，绝不编造**
 *
 * | sourceType | sourceEventId |
 * |---|---|
 * | `observed` / `heard` / `rumor` / `talk` | **必须填真实的 `world_events.id`** |
 * | `canon` / `public` / `inferred` | **可以为空**（本来就不存在唯一的来源事件） |
 *
 * 为了满足字段而编一个 id，等于让"可追溯"这句话在数据层失效 —— 那比留空坏得多。
 */
export interface NpcKnowledge {
  /** 这条知识说的是**哪件事实**（`canon` 稳定 id 或真实事件 id） */
  ref: FactRef;
  /**
   * 他**理解到的说法** —— 与真值可以不同，这是"理解错误"的落点（T-052 的产出）
   */
  perceived: string;
  /** 0~1：有多信。越界 / NaN / Infinity 一律**拒绝**（不许静默进正式知识） */
  confidence: number;
  /** 0~1：有多值得记住（与 confidence 正交）。`key_knowledge` 这条升格理由只读它（T-074） */
  importance: number;
  sourceType: KnowledgeSource;
  sourceRef: KnowledgeSourceRef;
  /** 真实来源事件的 `world_events.id` —— 有真实来源就必须填；不存在唯一来源时可以没有 */
  sourceEventId?: number;
  /** 得知时的世界刻（排序与 TTL 都靠它） */
  learnedAt: number;
  /** 在哪得知的（影响后续传播：只有会移动的 NPC 才把它带到下一个地点） */
  learnedLoc?: string;
  /** 传播剩余寿命（世界刻）。★ **它是 Knowledge 的寿命，不是事实的寿命**：事实可以仍然为真 */
  ttl?: number;
  /**
   * ★ **T-092：出处标记**。缺省 ⇒ **旧知识**（T-092 之前写下的）。
   *
   * 过渡期（迁移标记写入前，D-115 §3）：旧知识**原样加载、原样保存**，但 AI 载荷、传播、
   * 任务校验与升格判据一律看不到它；TTL 维护、容量淘汰、同键合并对它**冻结**。
   * 严格期（迁移标记写入后）：载入时缺 origin 的条目被拒。
   */
  origin?: KnowledgeOrigin;
  /** ★ T-095：这条知识说的是哪一类处境（闭集）；缺省 = 普通见闻，不驱动话题台词 */
  topic?: KnowledgeTopic;
  /**
   * ★ **T-186 / D-209：知识状态**（缺省 = 还在心上）。与 T-192 的 NPC 身世 `past` 无关（那是人物定义上的字段）。
   *   · `past`      —— 已经淡了：二手消息久未被印证、或天下事过了 7 个世界日。**不删**，但不再影响任何决定
   *                    （`knowledgeOf` 不给 ⇒ 不外传、不进 AI 视图、不算「知道」），容量淘汰时最先走；
   *   · `corrected` —— 亲眼见到后覆盖了先前听来的说法（这一条是亲历版本）。
   */
  /** ★ T-188：`doubted` 存疑 —— 听来的说法被**亲眼见到的相反事实**推翻（假告示被识破）；同 `asKnowledge` 校验，不另开字段 */
  state?: 'past' | 'corrected' | 'doubted';
  /**
   * ★ T-186：这同一个说法**先后从哪些人那里听到过**（含最初的来源，去重，≤4）。
   * 只在第二个来源印证时才写；≥3 ⇒「刻进脑子」，不再淡忘。
   */
  heardFrom?: string[];
  /** ★ T-186：最近一次被新来源印证（或淡忘结算一档）的世界刻 —— 淡忘按它计时；缺省 = `learnedAt` */
  freshAt?: number;
}

/**
 * **只读知识视图** —— 未来的 `CognitionView` / `quest_proposal` 上下文**只许**拿这个。
 *
 * ★ 为什么单独立一个类型：AgentView 是"喂给 AI 的东西"，而 AI **绝不能**拿到
 * `FactRegistry` / `evaluateFact()` / 整个世界的事实表 ——
 * 那不是"上下文丰富"，那是**上帝视角**（架构 §P3 / 铁律 8）。
 * 视图只包含**该 NPC 自己确实拥有的那几条**，且是只读的。
 */
export type NpcKnowledgeView = Readonly<NpcKnowledge>;

/* ============================================================================
 * QuestOpportunity 契约（M5-D / T-058，架构 §19.0）
 *
 * ★ 一句话：**它是「世界里长出了一个值得做点什么的处境」这个信号，不是任务、不是事件。**
 * 它**不生成目标**、**不反写世界**、**不接 AI** —— 声明"这里有事"的原料，
 * 由 M5-F 的 QuestProposal 去消费（T-058 只做信号）。
 *
 * ★ 与 Event / Action 的边界：
 *   · 它不是 Event：不落 `world_events`、不占权威 id、不进 Observation / Promotion /
 *     World Evolution（否则"机会存在"就会反过来改变世界真值）。
 *   · 它不是 Action：**没有任何执行入口** —— 本类型上没有"执行"语义。
 * ========================================================================== */

/**
 * QuestOpportunity 的**来源类别**（闭集）。
 *
 * 加一类 = 在这里加一个字符串 + 在 `quest-opportunity.ts` 的检测表加一行 ——
 * 与 `WORLD_EVOLUTION_RULES` / `SEMANTIC_KINDS` 同一条"闭集只增"纪律。
 *
 * ⚠️ `goal_blocked`（"当前 Goal 无法继续"）**刻意不在本版闭集里**：
 *   今天没有 Goal 状态机、也没有 Goal 的持久 writer（架构 §19.0 明说"留未来类型扩展位，
 *   本期恒不触发、不为第五类来源新建 Goal 引擎"）。它到 M5-F 有了 Goal 之后再进这张表。
 */
export const QUEST_OPPORTUNITY_KINDS = [
  'knowledge_changed', /* 某个 NPC 的 Knowledge 变了（含 T-055 传播学到的新知识） */
  'world_threshold',   /* 世界变量**跨档**（T-056 的 world.threshold 事件） */
  'faction_changed',   /* 势力 / 地区状态变化（T-056 的周期规则事件改动了势力量） */
  'relation_band',     /* 某 NPC 与某玩家的关系**跨档**（读 `score` 轴，阈值单一来源） */
  'incident'           /* ★ T-096：有唯一结局的世界事件正在进行（发布者 = 事件点名的发现者） */
] as const;
export type QuestOpportunityKind = (typeof QUEST_OPPORTUNITY_KINDS)[number];

/**
 * 一条 QuestOpportunity 信号（架构 §19.0 的**最小契约**，逐字段照抄）。
 *
 * ## 四条硬约束
 *
 * 1. **`relatedEventId` 必须是真实的正整数** —— "指不回去就不发"（与传闻必须指回
 *    `causeEventId` 是同一条诚实口径）。它可以是**本轮**的事件 id，也可以是
 *    一条**历史**真实事件 id（传播学到的新知识引用的是原事件）。
 * 2. **`key` 是规范化的稳定串**：`kind | 规范 FactRef（没有则真实 EventRef）| issuer`。
 *    ★ **绝不用 `text` 构造 key** —— 改一次文案就静默改变去重身份（T-025 那条纪律）。
 * 3. **`importance` 由规则表赋值**（0..1），**不来自任何文本或 AI**。
 * 4. **TTL 是硬的**：`now >= expiresAt` 即失效（`expiresAt = createdAt + TTL_TICKS`）。
 *
 * ⚠️ 它**没有** `targetNpcId` / `reward` / `title` / `description` 这类字段 ——
 * 那些属于 M5-F 的 QuestProposal，不是本版信号。不许提前把它们塞进来。
 */
export interface QuestOpportunity {
  /** 规范化稳定键（同键不重复接纳、并充当冷却账本的身份） */
  key: string;
  kind: QuestOpportunityKind;
  /** 机会的**来源 NPC**（缺省 = 世界级机会，如变量跨档 / 势力变化） */
  sourceNpcId?: string;
  /** 发生地（已有 Location；缺省 = 与地点无关） */
  location?: string;
  /** 这条信号说的是**哪件事实**（canon 稳定 id 或真实 event id） */
  relatedFact?: FactRef;
  /** **真实**原因事件 id（`world_events` 主键；指不回去就不发） */
  relatedEventId: number;
  /** 0..1，**规则表**赋值 */
  importance: number;
  /** 产生时的世界刻 */
  createdAt: number;
  /** 失效刻：`now >= expiresAt` ⇒ 失效（含该刻） */
  expiresAt: number;
}

/* ============================================================================
 * ★ SOC（Social Event Orchestrator）：NPC 之间的「正在发生的社会场景」
 * ==========================================================================
 *
 * 它是什么、不是什么（先写死边界）：
 *
 * ```
 * ✅ 是：一条**结构化的世界状态** —— 「某地的两个 NPC 正因为某件真实事件在互动」
 * ✅ 是：由**规则层**（世界演化 + 世界状态）产生的，零 LLM
 * ❌ 不是：对白（对白是它的**表现层**，玩家真正看见时才生成，见 game/social-scene-*）
 * ❌ 不是：任务（它是任务的上游：世界事件 → 场景 → 机会 → 玩家介入 → 委托）
 * ❌ 不是：第二套 Knowledge / Relationship / Memory —— 一个字段都不新建
 * ```
 *
 * 落点是 `world_meta` 的 `social_scenes` 键（**零 DDL**，同 `incident:<kind>` /
 * `quest_opportunities` 的做法）；形状与序列化的唯一口径在 `domain/social-scene.ts`。
 */

/**
 * 触发类别（**闭集，第一版只有四类** —— 用户口径：不要扩展更多类型）。
 *
 * | trigger | 结构化来源（唯一） | 场景话题 |
 * |---|---|---|
 * | `SHORTAGE` | 世界变量跨进短缺档（物资 `shortage` / 粮价 `high`） | `supply` |
 * | `DANGER` | 跨进不安全档（`unsafe` / `thin` / `weak`）或事件实例进行中 | `danger` |
 * | `RUMOR` | T-055 传播命中（他刚听说了什么） | `rumor` |
 * | `CONFLICT` | 短缺 / 危险档下**买卖双方同处一地**（行当对立 ⇒ 议价争执） | `price` |
 *
 * ⚠️ **不是随机抽两个 NPC 聊天**：每一条都必须指回一个真实的结构化变化
 * （`sourceEventId` 必须是真实事件 id —— "指不回去就不发"）。
 */
export const SOCIAL_SCENE_TRIGGERS = ['SHORTAGE', 'DANGER', 'RUMOR', 'CONFLICT'] as const;
export type SocialSceneTrigger = (typeof SOCIAL_SCENE_TRIGGERS)[number];

/** 场景话题（闭集）——驱动规则台词与"玩家问到点子上"的判据，**不解析文案** */
export const SOCIAL_SCENE_TOPICS = ['supply', 'price', 'danger', 'rumor'] as const;
export type SocialSceneTopic = (typeof SOCIAL_SCENE_TOPICS)[number];

/**
 * 一个**正在进行**的社会场景（有生命周期）。
 *
 * 三条纪律：
 *   ① `sourceEventId` 必须是**真实**事件 id（指不回去就不发）；
 *   ② `factText` 是那条事件的**规则原文的截断**（它不是世界真值，只是"他们说的是这件事"）；
 *   ③ `actors` 是**同一地点**的两个 NPC（id 升序，确定性）——不同地点的人不可能在同一场景里。
 */
/* ============================================================================
 * ★ T-188：玩家张贴的告示（镇口告示栏）
 * ========================================================================== */

/**
 * 告示的**四族**（闭集）。
 *
 * ⚠️ 只有 `warn`（示警）在**断言一件事实**（"某处有某物"），所以**只有它可能有真假**；
 * 其余三族是在**提请求**（寻物 / 悬赏 / 招人），请求本身没有真假。
 *
 * ⇒ 这就是「AnSen：告示能写假话」的准确落点：**假在槽位与世界不符**，
 * 而不是假在文字（文字是服务端模板写的，玩家一个字都没输入）。见 D-313。
 */
export type NoticeFamily = 'find' | 'bounty' | 'warn' | 'recruit';

/** 告示的结构化槽位（全部来自世界闭集，参加假的判定与传播链展示） */
export interface NoticeSlot {
  /** `find`：物品名（取自 `ITEMS`） */
  item?: string;
  /** `bounty` / `warn`：野物名（取自 `BEASTS`） */
  foe?: string;
  /** `warn`：地点 key（取自 `LOCATIONS`） */
  place?: string;
}

/**
 * **一张告示**（世界共享，不是玩家的私有账）。
 *
 * ⚠️ 为什么整个告示都不带"玩家想说的话"：`post_notice` 动作**不读** `text`，
 * 正文一律由 `data/notices.ts` 的闭集模板渲染 —— 于是它不可能成为
 * T-092 那条泄漏链（玩家原话 → NPC 知识 → 另一名玩家的 AI 载荷）的载体。
 */
export interface Notice {
  /** 告示 id（`<tick>:<playerId>` —— 同一刻同一人只可能有一张） */
  id: string;
  /** 张贴者 */
  playerId: string;
  family: NoticeFamily;
  /** ★ 服务端渲染好的正文（零玩家原话） */
  text: string;
  slot: NoticeSlot;
  /** 贴出那一刻那条 `world_events` 的主键 —— 知识与传播链的源头 */
  sourceEventId: number;
  /** 张贴时的世界刻 */
  postedAt: number;
  /** 到期世界刻（到期后从世界消失，但**已经形成的知识照常存在**） */
  expiresAt: number;
}

export interface SocialScene {
  /** 实例 id：`<trigger>#<createdAt>#<loc>` —— 同一刻同一地同一 trigger 只可能有一个 */
  id: string;
  trigger: SocialSceneTrigger;
  topic: SocialSceneTopic;
  /** 场景发生地（真实 Location） */
  loc: string;
  /** 这件事的**来源事件**（`world_events` 主键；真实、可回查） */
  sourceEventId: number;
  /** 来源事件的规则原文（截断 ≤ `SCENE_FACT_MAX_CHARS`）——"他们正在说的那件事" */
  factText: string;
  /** 同地点的两名（至多 `MAX_SCENE_ACTORS` 名）在场 NPC，**id 升序** */
  actors: string[];
  /** 产生时的世界刻 */
  createdAt: number;
  /** 失效刻：`now >= expiresAt` ⇒ 失效（含该刻；没人看见的自然过期，0 token） */
  expiresAt: number;
  /** `active` = 正在进行；`expired` = 已过期（只在同一条记录里出现一次，随后被清掉） */
  status: 'active' | 'expired';
  /**
   * 第一次被**玩家真正看到**的世界刻（缺省 = 还没有人看见）。
   *
   * 它是「Lazy Generation」的结构化账：**没有它就不该有任何对白生成**——
   * 而它只会由 `game/` 层在"玩家与场景同处一地并执行了动作"时写下。
   */
  materializedAt?: number;
}

/**
 * NPC 的**运行时状态** —— 架构 §5.4 把 NPC 的一切分成三类，这是第三类：
 *
 * | 类别 | 判据 | 落点 |
 * |---|---|---|
 * | Identity | 生成那一刻定下，**永不改**（npcId / seed / name / 出身职业与势力 / 初值 realm0·tier0） | 静态表或 `npcdef:<id>` |
 * | Personality | 同样**永不改**，由 seed 派生（traits / values / speechStyle / coreDrives …） | 由 seed 现算，不落库 |
 * | **Runtime State** | **会随时间或事件改变** | 本接口 ⇒ `world_npcs` |
 *
 * ⇒ 判据一句话：**会变的放这里，不变的别放这里。**
 * "当前分层 / 当前修为 / 当前职业 / 当前归属 / 当前目标"这类字段将来要加，加在这一侧，
 * **不要加进 identity** —— 那里放当前值会立刻自相矛盾（架构 §5.1 的修订记录）。
 */
export interface NpcState {
  loc: string;
  mood: number;
  /** 上次说过的台词下标，-1 表示还没说过 */
  last: number;
  moved: number;
  /**
   * 仅 tier3 核心 NPC 使用：是否已经「走了」。
   * **必须放在世界状态里**：他走不走是世界事实，不是某个玩家的记忆。
   * 之前用玩家私有 flag 判重，导致每个玩家各触发一次、世界事件重复写入。
   */
  departed?: boolean;
  /** 独立项目：显式生命周期（active / departed / dead / missing），死亡或离场 NPC 不再出现在现场。 */
  lifeStatus?: 'active' | 'departed' | 'dead' | 'missing';
  /** 独立项目：五维性情权重（无则派生中性值；不改变既有定性人格）。 */
  weights?: PersonalityWeights;
  /**
   * 仅 tier3 核心 NPC 使用：因果耐心值。
   * 刻意放在世界状态里而非静态数据里 —— 静态数据被运行时改写会让
   * 「重开一局」继承上一局的残留（legacy 的实现有此隐患，此处修正）。
   */
  patience?: number;
  /*
   * ---- M4 字段（T-024 预置：类型 + 建表 + 落库一次做齐）----
   * 读写方归 T-028（关系与记忆），这里只保证「字段存在且能持久化」。
   *
   * 为什么是**可选**，而不是像 tick/day 那样必有初值（三条理由，都成立）：
   *  ① 语义：undefined = 「这个 NPC 还没记住任何人」，比空对象更准确；
   *  ② 一致：与同文件里的 `patience` / `departed` 是同一套做法（只在需要时写）；
   *  ③ 务实且可验证：若让 `newWorld()` 给每个 NPC 都塞上这两个字段，
   *     世界快照的字节就变了，`tools/parity-check.ts` 的哈希会**无谓漂移** ——
   *     而「本次重构行为零变化」这句话就不再是字节级可验证的了。
   *
   * ★ 这不是只针对这两个字段的一次性理由：**本接口今后所有新字段都按同一口径**
   * （可选 + 惰性写入 + `newWorld()` 不预置）。另一条好处是旧档不必重写任何一行 ——
   * 字段读出来是 `undefined` 就表示"还没有"，而不是"有但是空的"。
   */
  /** 关系：玩家 id -> 好感度 */
  relation?: NpcRelation;
  /** 记忆：最近若干条「谁做过什么」（有上界，由 T-028 守） */
  memory?: NpcMemory[];

  /*
   * ---- M5-C（T-050）：他**认为世界是什么样** ----
   *
   * ★ **不是 `memory`**：`memory` 记"我亲历过什么"（已发生、指回 eventId）；
   * `knowledge` 记"我信什么"（可以是二手 / 错的 / 自相矛盾的 / 会过期的）。
   * 两者不互相存：Chat Log 也不许当知识用（架构 §8.1 铁律）。
   *
   * ★ 与 relation / memory **同一条惰性纪律**：可选 + 只在学到东西时才写 +
   * `newWorld()` 不预置 ⇒ 空知识的世界字节与 M5-B 之前完全一致（parity 不漂）。
   * 读侧一律用 `domain/facts.ts` 的 `knowledgeOf()`（`undefined` ⇒ `[]`）。
   */
  /** 他认为世界是什么样（★ T-186：上界 `NPC_KNOWLEDGE_MAX = 30`，日常见闻另限 6 格；超出先淘汰已淡的，再按 importance） */
  knowledge?: NpcKnowledge[];

  /*
   * ---- ★ T-187：他与其他 NPC 之间的交情 ----
   *
   * 与 relation / memory / knowledge 同一条惰性纪律：可选 + 只在有事件时才写 +
   * `newWorld()` 不预置 ⇒ 没有交情往来的世界字节与 T-187 之前**逐字节相同**（parity 不漂）。
   *
   * ⚠️ **不预置"同镇初始相识"**：那是**静态底子**（由 `npc-ties.ts` 纯函数现算，
   * 不落库），不是这里的一条记录 —— 否则新世界的字节会变，parity 基线就得整批重录。
   * 读侧一律走 `famOf()` / `trustOf()`（底子 + 记录），不要直接读这个字段。
   */
  /** 交情：对方 npcId -> 一条交情（上限 `TIE_MAX = 8`，按 `lastTick` 最久未动者淘汰） */
  ties?: NpcTies;

  /*
   * ---- M5-B（T-072）：Runtime State 的契约与渐进持久化 ----
   *
   * 全部**可选 + 惰性写入 + `newWorld()` 不预置** —— 与上面 relation / memory 同一条纪律，
   * 理由也同一条：预置会让世界快照的字节变化，`tools/parity-check.ts` 的哈希无谓漂移。
   *
   * ★ **权威规则（不许出现第二个「当前值」真相）**：
   *   这里是**当前值**的家。静态表里的 `tier`、以及 `NpcDef` / Identity 里的
   *   `tier0` / `realm0` / `faction0` / `occupation0`，**只表示出身初值**。
   *   要问"他现在算哪一层 / 哪个修为"，一律经 `npc-registry` 的 `npcDefOf()`
   *   （取值顺序：运行时 → 身份 → 静态表 → 动态兜底），**不要**在别处自己判 ——
   *   否则就会长出第二个"当前 tier"。
   * ★ **反向禁令**：运行时变化**绝不反写**静态定义 / Identity —— 那两处是"生成即定稿"的。
   *   改 `currentFaction` 不影响 `faction0`，这正是它们分成两套字段的原因。
   *
   * 落库：`tier` / `persistence` / `realm` / `activity` 四列本轮已加（`world_npcs`）；
   * CH2-M4-B1 adds currentOccupation/currentGoals/sectPeerNeed persistence for configured peers.
   * C2-09e persists currentFaction too; rule writes use npc-runtime-identity, absent values retain birth fallback.
   */
  /** 当前分层（缺省 = 静态表的 `tier`；T-046 起是 `identity.tier0`）。目前只有 T-049 会写它 */
  tier?: NpcTier;
  /** 当前持久化档位（缺省 = 静态卡司 `static`，其余 `transient`）—— T-049 升格后写 `persistent` */
  persistence?: NpcPersistence;
  /** 当前修为档次（缺省 = 0；T-046 的 `identity.realm0` 落地后改由它回落） */
  realm?: number;
  /** 当前归属（缺省 = `identity.faction0`）。★ 与 Identity 的 `faction0` 是两套字段，互不干扰 */
  currentFaction?: string;
  /** 当前职业（缺省 = `identity.occupation0`）。★ 同上 */
  currentOccupation?: string;
  /**
   * 当前目标队列（缺省 = 空数组）。**可写的运行时状态，不是人格** ——
   * 人格里的 `coreDrives` / `coreFears` 才属于"生成即定稿"那一半（架构 §6）。
   * M5-F 的 Quest 发布依赖它可写，所以它必须在这里，而不是从 seed 现算。
   */
  currentGoals?: string[];
  sectPeerNeed?: SectPeerNeed;
  /** C2-97b birthplace/activity scope; no sect membership or service authority. */
  randomNpcBinding?: import('./random-npc-scope.ts').RandomNpcBinding;
  /** 当前在做什么（活动档位，如 `'守铺'` | `'行路'` | `'歇'`；缺省 = 由本职行为表决定） */
  activity?: string;
  /**
   * 出生刻（**仅 transient 使用**，M5-B / T-073）。
   *
   * ⚠️ 它是**内存字段，`world_npcs` 刻意没有这一列** —— 因为 transient 本来就不落库
   * （架构 §7.1：只活在 `WORLD.npc`，重启即消失）。所以它既不需要迁移，
   * 也不该进 `saveWorld`（写了也无处可放）。
   *
   * 谁写：T-048 的 `spawnTransient()`（生成那一刻）。谁读：`npc-lifecycle` 的 TTL 判据
   * （`shouldDespawn`，架构 §7.4）。
   * 缺省 `undefined` = 「没写过出生刻」⇒ 保守**不回收**（绝不把"不知道"当成"过期了"）。
   */
  spawnTick?: number;
}

/* ---------------- 世界变量 ---------------- */

/**
 * 世界变量的**键清单**（PRD §24-27：世界变量**只准少数几个**）。
 *
 * 放 `types.ts` 而不是数据文件里，是照 T-014 的做法：**键清单属于契约**
 * （它决定 `WorldState` 的形状），所以一次冻结 —— 这样 T-025 只加规则，
 * 不必回来改本文件，也就不会与其它并行 TASK 抢同一个文件。
 *
 * 三处分工（别混）：
 *   键     -> 本文件（契约，T-024 冻结）
 *   初值 / 中文名 / 上下界 -> `domain/data/world-vars.ts`（数据）
 *   演化规则 -> `domain/world-vars.ts`（规则，T-025）
 */
export const WORLD_VAR_KEYS = [
  'zhen_safety',        // 青石镇·安全度
  'zhen_prosperity',    // 青石镇·繁荣度
  'bandit_power',       // 黑风寨·实力
  'route_safety',       // 商路·安全度
  'qingyun_anomaly',    // 青云山·异常度
  /*
   * ---- M5-D（T-056）：势力 / 地区状态的最小子集 ----
   *
   * 依据架构 §13.1：v1 **保留原有五变量**，只补四个有界量。青石镇治安**复用
   * `zhen_safety`**（不复制第二份权威），`bandit_power` **仍是既有权威变量**
   * （新规则只是让它朝人马/士气给出的目标缓慢靠近，绝不另存一个"实力"）。
   *
   * ⚠️ 它们是**同一套 0~100 有界量**（`data/world-vars.ts` 的元数据与夹取一个字没改），
   * 所以加它们**不新增任何机制**，只是多四个被同一套规则框架驱动的键。
   */
  'bandit_men',         // 黑风寨·人马
  'bandit_supply',      // 黑风寨·物资
  'bandit_morale',      // 黑风寨·士气
  'zhen_food_pressure', // 青石镇·粮价压力
  'qingyun_spirit',     // C2-07：青云灵气
  'market_material_price', // 坊市灵材价，50为基准
  'sect_faction_balance'   // 两派声势，50为中性
] as const;
export type WorldVarKey = (typeof WORLD_VAR_KEYS)[number];

/** 全部世界变量。0~100 有界（上下界见 `domain/data/world-vars.ts`） */
export type WorldVarMap = Record<WorldVarKey, number>;

/** 世界共享状态（全局一份，非按玩家隔离） */
export interface WorldState {
  /** Boot-authenticated mentor life projection; switch is host-owned, not persisted as permission. */
  mentorLife?: {enabled:true;profiles:Record<string,import('./ch3-mentor-life.ts').MentorLifeProfile>};
  /** Reviewed rule-only Zhao/Wang exchange; switch is Runtime-owned and never persisted. */
  npcSocialExchange?: import('./living-world/social-exchange.ts').SocialLedger;
  npcSocialExchangeEnabled?: boolean;
  npcDailyLife?: import('./npc-daily-ledger.ts').DailyStorage;
  /** Explicitly hosted NPCs share the original Intent quota, persisted in world_meta. */
  npcIntentQuota?: import('./npc-intent-quota.ts').PersistentIntentQuota;
  /** Host permission only; never persisted or inherited from another NPC capability. */
  npcDailyLifeEnabled?: boolean;
  backgroundEvents?: import('./background-events.ts').BackgroundAccount;
  sectFacilities?: import('./sect-construction.ts').SectFacilities;
  /** C2-48a: private scoped deed ledger; public snapshots use deeds-view whitelist. */
  sectDeeds?: import('./deeds.ts').DeedLedger;
  /** C2-65b: committed investigation, disposition and maintenance receipts, scoped by sect. */
  storyCloseout?: import('./story-closeout.ts').StoryCloseoutLedger;
  sectFacilityAccounts?: Record<string, import('./sect-construction.ts').SectFacilities>;
  /** C2-07：日结算游标与阈值观察值，world_meta KV持久化，不按玩家复制。 */
  chapter2Clock?: import('./data/chapter2-world.ts').Chapter2Clock;
  /** C2-47a: shared configured sect/region accounts. Flat vars are original-owner aliases. */
  scopedWorld?: import('./sect-world-state.ts').ScopedWorldAccounts;
  /** C2-62: per-sect seal pressure / critical progress / per-player contribution (phase itself lives in scopedWorld). */
  seal?: import('./seal/types.ts').SealLedger;
  sectRumors?: import('./sect-rumor.ts').SectRumorAccounts;
  /** C2-46: per-sect weekly bulletin cursor + last issues (display only; no numeric side effects). */
  sectBulletins?: import('./sect-bulletin.ts').SectBulletinAccounts;
  /** SITUATION-v2: 势力关系 + 府衙告示账（`situation_v1` 键；开关 `situationOn` 关着时不建）。 */
  situation?: import('./situation.ts').SituationState;
  /**
   * 世界种子（M5-B / T-044）。随机 NPC 的身份与性格由它**确定性派生** ——
   * 同一个种子永远造出同一个人（架构 §5.3 / D-049）。
   *
   * 为什么**可选**：M0~M5-A 存下的旧档没有这个键，语义是"用默认种子"
   * （`store.DEFAULT_WORLD_SEED`）—— 与 `NpcState.relation` 是同一条可选理由，
   * 而"可选"也让存量档不必重写任何一行。
   *
   * 落库走 `world_meta` 的 `seed` 键（**零迁移**，同 `var:<key>` 的做法）。
   * ⚠️ `tools/parity-check.ts` 的 snapshot **不含它**，所以加这个字段不漂移哈希。
   *
   * ★ **权威边界**：seed 只对 **transient（随机路人）** 的身份/性格有权威。
   * 一旦某个 NPC 被 promote 成持久 NPC，权威移交 DB 快照（`npcdef:<id>`，架构 §5.6）——
   * 此后**不再**由 seed 重造他。否则调整一次生成器 / 词表，重启就会让
   * 所有"被记住的路人"集体换性格，而玩家与他们的关系、记忆仍在（T-049 落地）。
   */
  seed?: number;
  /**
   * ★ **世界演化游标（M5-D / T-057）** —— "这条世界线一共跑过几次 `worldTick`"。
   *
   * ## 为什么不能拿 `tick` 顶替它（两套时间语义，别混）
   *
   * | 量 | 谁推进 | 用于什么 |
   * |---|---|---|
   * | `tick` | `advanceTime`（**每个 tick** +1；`rest(3)` 就是 +3） | TTL / Knowledge 寿命 / 传播频率 / 耐心 |
   * | `evolutionSeq` | `worldTick` 入口（**每次演化** +1） | NPC movement / action 的 RNG 逻辑槽位 |
   *
   * `rest(3)` 会让 `tick += 3` 而 `evolutionSeq += 1`；0 耗时动作（`look` / `say` / `buy`）
   * **两者都不加**。而 `npc-move` 的 `MOVE_RATE` / `HOME_RETURN_RATE` 单位是
   * **每次世界演化**（D-031 踩过的坑：拿 tick 当次数算会差 6 倍）——
   * 用 `tick` 当随机槽位会让 `rest` 一次顶三次走动机会，那是行为错误而不是风格问题。
   *
   * ## 三条纪律
   *
   * 1. **不预置进 `newWorld()`**（读侧一律 `evolutionSeqOf(world)` = `?? 0`）——
   *    与 `relation` / `memory` / `knowledge` / `npcSpawn` 同一条惰性纪律：
   *    预置字段会让世界快照的字节无谓变化。
   * 2. **必须跨重启持久化**（`world_meta` 的 `sim_clock` 键，与 `rulesVersion` 同一条记录）——
   *    否则每次重启 RNG 逻辑槽位就从 0 重来，同一个 NPC 的走动计划会被重放。
   * 3. **`rulesVersion` 升级时归零，且只归零一次**：见 `domain/lod.ts` 的 `rulesVersionOf`
   *    与 `world-repo.loadWorld` —— 升级锚点写回库之后，下一次重启读到的是**当前版本**，
   *    于是游标从那一刻继续，不会每次启动都清空。
   */
  evolutionSeq?: number;
  tick: number;
  day: number;
  hour: number;
  npc: Record<string, NpcState>;
  /**
   * 天下传闻（T-026 起**由真实事件提纯**）。
   * 每条都带 `causeEventId` 指回它的源头事件 —— 类型层面就写不出"没有来源的传闻"。
   */
  rumors: Rumor[];
  seeded: boolean;
  /**
   * 世界变量（M4 / PRD §24-27）。
   *
   * 落库走 `world_meta` 的 **key-value（`var:<key>`）—— 零迁移**：
   * `world_meta` 本来就是通用 KV 表，加键不需要动 schema，也不需要补列。
   * 旧档（M0~M3 存下的世界）没有这些键 → 载入时补初值，见 world-repo 的 `loadWorld`。
   */
  vars: WorldVarMap;
  /**
   * **持久化动态 NPC 的整份人物定义快照**（M5-B / T-046 立契约、T-047 扩为 Identity + Personality；
   * 架构 §5.6）。
   *
   * 落点是 `world_meta` 的 `npcdef:<id>` 键（**零迁移** —— 那张表本来就是通用 KV，
   * 同 `seed` 与 `var:<key>` 的做法）。键 = npcId，值 = `NpcPersistentDef` 的普通对象
   * （`{ identity, personality }`）。
   *
   * ★ **T-047 的那次演进（有意为之，已登记 D-054）**：T-046 时值只有 `NpcIdentity`；
   * 现在装 `{ identity, personality }` —— 理由是用户点名的"一个人物定义要**整体**可恢复、
   * 且 promote 时**一次性**冻结身份 + 人格"。当时**库里一行都没写过**（T-046 有断言钉着
   * `npcdef:*` 键数为 0），所以这次改形状**不需要任何迁移**。
   *
   * ## 谁写、谁读、什么时候成为权威（用户明确要求写死）
   *
   * | 问题 | 答案 |
   * |---|---|
   * | **谁写** | **T-049** 的 `promoteNpcPersistence()` —— 至今**没有任何写入方** |
   * | **谁读** | `npc-identity.identityOf()` / `personalityOf()` 的**最高优先来源** |
   * | **何时成为权威** | **快照存在的那一刻起**。此后改词表 / 调权重都不会让这个 NPC 换人换性格 |
   *
   * ⚠️ 为什么**不加进 `newWorld()`**、也不在本轮接 repo 读写：没有写入方时，
   * 任何"顺手读写一遍"都只是空跑（D-045 决策二反对空壳的同一条理由）。
   * 它是**读取侧契约**：被两个 resolver 读、被测试直接构造验证 —— 写入随 T-049 落地。
   * 可选 ⇒ 旧档读出 `undefined`、parity 的哈希不受影响。
   */
  npcDefs?: Record<string, NpcPersistentDef>;
  /**
   * **本世界要不要自己长出「生面孔」**（transient 随机路人）—— M5-B / T-048。
   *
   * ⚠️ **可选，且 `newWorld()` 不预置**（`undefined` = 关闭）。这条不是洁癖：
   *
   * 1. `tools/parity-check.ts` 的哈希把**整个 `w.npc`** 喂了进去，而生成会往 `w.npc` 里加人 ⇒
   *    若默认开启，"本次改动行为零变化"立刻失效，而且是真的变了（不是哈希无谓漂移）。
   * 2. 因此**开关的开合是装配层的决定**（`shared/config.ts` 的 `NPC_SPAWN` → `runtime.bootstrap`
   *    注入），domain 层只认这个字段。域层不许读 `process.env`（domain 无 IO）。
   * 3. 关闭时 `tickSpawn` 是**纯 no-op**：不改世界、不产出事件、**连一个随机数都不掷**
   *    （生成用 sub-seed 派生，见 `world-tick.tickSpawn`）。
   *
   * 可选 ⇒ 旧档读出 `undefined`（= 关）、parity 的字节级证据不受影响。
   */
  npcSpawn?: boolean;
  /**
   * **本世界要不要跑周期性的「世界演化」规则**（M5-D / T-056）。
   *
   * ⚠️ **可选，且 `newWorld()` 不预置**（`undefined` = 关）。理由与 `npcSpawn`
   * **逐字相同**（不是"为了 parity 好看"，而是"这是个部署决定"）：
   *
   * 1. `tools/parity-check.ts` 把 `performAction` 的**返回事件**整个喂进哈希，
   *    而演化会在周期边界上产出权威事件 ⇒ 若默认开启，"本次改动行为零变化"当场失效；
   * 2. 于是开关的**唯一开合点**是装配层（`shared/config.ts` 的 `WORLD_EVOLUTION`
   *    → `runtime.bootstrap` 注入），domain 层只认这个字段（域层不读 env）；
   * 3. 关着时 `tickWorldEvolution` 是**纯 no-op**：不改世界、不产事件、连状态都不建。
   *
   * ★ 它**不落库**（用户 §十二：不许增加 active boolean 的**持久化**）：
   * 落盘会让"这台机器开不开演化"跟着存档走，同一个档换个部署方式读出来行为就变了。
   *
   * ⚠️ 与 `npcSpawn` 唯一的语义差别：这个开关的**默认部署姿势是开**
   * （`WORLD_EVOLUTION !== '0'`）—— 世界演化是核心模拟，不是可选的观赏参数。
   * 于是真进程（`bootstrap`）默认就在演化，而 parity 探针（`newWorld()` 直连）
   * 仍然拿到"原样"的世界，两条线各自成立。
   */
  worldEvolution?: boolean;
  /** SITUATION-v2：局势层开关 —— 与 `worldEvolution` 同一条纪律：部署决定、不落库、`newWorld()` 不预置、关着时 `tickSituation` 纯 no-op。 */
  situationOn?: boolean;
  /** 运行时从已提交事件账同步，供官道日规则读取。 */
  routeBlockadeActive?: true;
  /**
   * ★ T-179 / D-198：**NPC 机缘开关** —— 与 `worldEvolution` 同一条纪律：部署决定、不落库、`newWorld()` 不预置
   * （⇒ parity 探针路径上 `tickNpcFortune` 是纯 no-op）。装配层默认开（`NPC_FORTUNE=0` 关）。
   */
  npcFortune?: boolean;
  /**
   * ★ T-193 / D-210：**NPC 作息开关** —— 与 `npcFortune` 同一条纪律：部署决定、不落库、`newWorld()` 不预置
   * （⇒ parity 探针与纯领域测试里作息恒不生效）。装配层默认开（`NPC_SCHEDULE=0` 关）。
   * 「睡没睡」不存：由世界时辰 + 这个人 + 他在不在落脚点当场算（`npc-schedule.isAsleep`）。
   */
  npcSchedule?: boolean;
  /** 独立活世界开关：持续的 NPC 随机生活循环（不落库、`newWorld()` 不预置）。 */
  npcRandomLife?: boolean;
  /** 模块化活世界 NPC 插件生态总开关（装配层注入、不落库、`newWorld()` 不预置）。 */
  livingNpcEcosystem?: boolean;
  /** 被环境变量单独关闭的活世界 NPC 插件 ID 列表（装配层注入、不落库）。 */
  livingNpcDisabledPlugins?: readonly string[];
  /** 轻量 NPC 实体账本（灵石档/伤势/持有物/商铺供货，落盘于 world_meta['living_npc_entities']，惰性写入）。 */
  livingNpcEntities?: Record<string, import('./living-npc/contracts.ts').NpcEntityRecord>;
  /** 活世界二期生态状态（NPC 间冲突调停 / 寿终衣钵承接 / 缺料悬赏，落盘于 world_meta['living_npc_stage2']，惰性写入）。 */
  livingNpcStage2?: import('./living-npc/contracts.ts').LivingNpcStage2State;
  /** 活世界三期生态状态（节令雅集 / 师徒脉络 / 市井风闻网，落盘于 world_meta['living_npc_stage3']，惰性写入）。 */
  livingNpcStage3?: import('./living-npc/contracts.ts').LivingNpcStage3State;
  /** Runtime assembly enables peer life on every boot; pure unassembled worlds remain inert. Not persisted. */
  sectPeerLife?: boolean;
  /**
   * **世界演化的持久化状态**（M5-D / T-056）—— 周期游标 + 迟滞档位。
   *
   * 落点是 `world_meta` 的 `world_evolution` 键（**零迁移** —— 那张表本来就是通用 KV，
   * 同 `seed` / `var:<key>` / `npcdef:<id>` / `fact:<id>` / `sim_clock` 的做法）。
   * 形状与序列化的**唯一口径**在 `domain/world-evolution.ts`（`parseEvolutionState`）。
   *
   * ★ **可选，且 `newWorld()` 不预置**（`undefined` = 还没跑过演化）——
   * 与 `npcDefs` / `storedFacts` / `evolutionSeq` 同一条惰性纪律：
   * 预置会让世界快照的字节无谓变化。
   *
   * ⚠️ **只有不可重建的状态在这里**（用户 §十二）：周期游标（丢了会重放/跳过周期）
   * 与迟滞档位（同一数值在迟滞区间内有两个合法档位，所以推不出来）。
   */
  evolutionState?: WorldEvolutionState;
  /**
   * ★ **T-095：有唯一结局的世界事件**（`kind → 当前记录`）。落 `world_meta` 的 `incident:<kind>` 键。
   * **可选，且 `newWorld()` 不预置**（与 `evolutionState` / `storedFacts` 同一条惰性纪律）。
   */
  incidents?: Partial<Record<IncidentKind, IncidentRecord>>;
  /**
   * **少数必须跨重启的世界真值**（M5-C / T-050，`FactDef.kind === 'stored'`）。
   *
   * 落点是 `world_meta` 的 `fact:<id>` 键（**零迁移** —— 那张表本来就是通用 KV，
   * 同 `seed` / `var:<key>` / `npcdef:<id>` 的做法）。这张表**不是**"世界真值表"：
   * `canon` 在代码里、`derived` 每次现算，只有 `stored` 这一种需要落盘。
   *
   * ★ **可选，且 `newWorld()` 不预置**（`undefined` = 一件都还没记过）——
   * 与 `npcDefs` / `npcSpawn` 同一条理由：预置字段会让世界快照的字节无谓变化。
   *
   * ⚠️ 本 TASK 只提供**读写原语**（`domain/facts.ts` 的 `setStoredFact`）；
   * 真正的写入方是将来那些"世界发生了不可逆的事"的规则（M5-D / M5-F）。
   * 到那时它会与 `npcDefs` 一样：**KV 只增不删**、坏值一律当成没记过。
   */
  storedFacts?: Record<string, FactStoredValue>;
  /**
   * ★ **T-188：告示栏上当前的告示**（玩家张贴）。
   *
   * 落点是 `world_meta` 的 `notices` 键（**零迁移** —— 与 `incident:<kind>` /
   * `quest_opportunities` / `social_scenes` 同一套 KV 做法）。形状与序列化的唯一口径
   * 在 `domain/notice.ts`。
   *
   * ★ **可选，且 `newWorld()` 不预置**（与其他几条同一条惰性纪律）：贴第一张之前，
   * 世界快照与 T-188 之前**逐字节相同**（parity 不漂）。**栏上没有告示时删掉这个字段**。
   */
  notices?: Notice[];
  /**
   * **QuestOpportunity 队列**（M5-D / T-058，架构 §19.0）。
   *
   * 落点是 `world_meta` 的 `quest_opportunities` 键（**零迁移** —— 那张表本来就是通用 KV，
   * 同 `seed` / `var:<key>` / `npcdef:<id>` / `fact:<id>` / `sim_clock` / `world_evolution` 的做法）。
   * 形状与序列化的**唯一口径**在 `domain/quest-opportunity.ts`。
   *
   * ★ **可选，且 `newWorld()` 不预置**（`undefined` = 还没有任何机会）——
   * 与 `npcDefs` / `storedFacts` / `evolutionState` 同一条惰性纪律：
   * 预置会让世界快照的字节无谓变化。**队列空时删掉这个字段**（不留空数组）。
   *
   * ⚠️ 它是**信号**，不是世界真值：本字段的存在**不改变**任何 Fact / Knowledge /
   * Memory / Relation / Promotion，也**不作为 simulation wake 依据**（架构 §19.0）。
   */
  questOpportunities?: QuestOpportunity[];
  /**
   * **机会的去重 / 冷却账本**（T-058）：`key -> 上次被接纳的世界刻`。
   *
   * 与队列同键落库（`quest_opportunities_ledger`）。两条用途：
   *   · **去重**：同一个 key 在队列里**不重复、也不刷新 TTL**；
   *   · **冷却**：`now - lastAcceptedAt < COOLDOWN_TICKS` 期间**不再接纳**同键 ——
   *     且**禁止淘汰未过期去重项来绕过冷却**（架构 §19.0）。
   *
   * 上界 `MAX_DEDUPE_LEDGER = 128`（只装"仍有效"的键：`now - lastAcceptedAt < TTL`，
   * 到期清理；满额时**拒绝新键**，不驱逐现存项）。
   */
  opportunityLedger?: Record<string, number>;
  /**
   * ★ **SOC：正在进行的社会场景**（NPC 之间因为真实世界事件正在发生的互动）。
   *
   * 落点是 `world_meta` 的 `social_scenes` 键（**零迁移** —— 那张表本来就是通用 KV，
   * 同 `incident:<kind>` / `quest_opportunities` 的做法）。形状与序列化的**唯一口径**
   * 在 `domain/social-scene.ts`。
   *
   * ★ **可选，且 `newWorld()` 不预置**（`undefined` = 还没有任何场景）——
   * 与 `incidents` / `evolutionState` / `questOpportunities` 同一条惰性纪律：
   * 预置会让世界快照的字节无谓变化（parity 不漂）。**场景清空时删掉这个字段**。
   *
   * ⚠️ 它是**世界状态**（不是信号）：玩家看没看见它，都会照常产生与过期。
   * 但**对白**（昂贵的表现层）只在真有玩家看见时才生成 —— 见 `SocialScene.materializedAt`。
   */
  socialScenes?: SocialScene[];
  /**
   * ★ **T-181 / D-200：NPC 近况线**（`world_meta` 的 `npc_life` 键，零 DDL）。
   * `day` = 已结算到的**现实日**（北京时间零点换日）；`beat[npcId]` = 他的故事走到第几拍。
   * 惰性：装配层第一次结算时才建（`newWorld()` 不预置 ⇒ parity 路径字节不变）。
   */
  npcLife?: import('./npc-life-schema.ts').NpcLifeLedger;
  /**
   * ★ **T-191 / D-210：机缘自述账**（`world_meta` 的 `fortune_tales` 键）—— 每桩机缘一条，键 `npcId:realm`。
   * 只记**规则事实**（谁、哪种机缘、在哪、到了第几层）与「哪些玩家听过」；**AI 文本不在这里**
   * （它是展示，住在 `fortune-tale-repo`，见 D-210）。可选、惰性：没有机缘的世界没有这个键。
   */
  fortuneTales?: Record<string, FortuneTale>;
  /** Durable, versioned baseline adoption audit; separate from immutable Identity. */
  sectPeerGrowth?: import('./sect-peer-growth.ts').PeerGrowthLedger;
  npcRealmBaselines?: import('./npc-realm-baseline.ts').NpcRealmAdoptions;
}

export interface GameState {
  pgxExtension?: {ownerId:string;execute:(request:import('./post-golden-extension-action.ts').PgxExtensionRequest)=>ActionResult};
  pgxIdentity?: {ownerId:string;execute:(request:import('./sect-affiliation.ts').PgxIdentityRequest)=>ActionResult};
    pgxContent?:{enabled:boolean;access:import('./sect-permissions.ts').PgxAccessContext|null;recoveryBattles?:readonly {templateId:string;profileSource:string}[]};
  pgxExploration?:{branch:'ordinary';tableSize:number;spentTime:number};
  pgxSurvey?:{ownerId:string;locationId:string;jobId:string;objectiveId:string;contentIds:readonly string[]};
  worldIncidentContext?: import('./world-incident/visibility.ts').IncidentPublicContext;
  alchemyEnabled?: boolean;
  pledgeEnabled?: boolean;
  pledgeOfferId?: () => string;
  pledgeRecipes?: readonly import('./data/companion-pledges.ts').CompanionRecipe[];
  pledgeHandled?: boolean;
  pledgeReadOnly?: boolean;
  pledgeAction?: (action: Action, events: GameEvent[]) => string | undefined;
  causalContext?:import('./ch3-causal-runtime.ts').CausalActionContext;
  causalMutation?:import('./ch3-causal-runtime.ts').CausalRequest;
  mentorReturn?:import('./ch3-mentor-return.ts').MentorReturnRequest;
  schoolContext?:import('./ch3-school-runtime.ts').SchoolContext;
  schoolMutation?:import('./ch3-school-runtime.ts').SchoolMutation;
  schoolGuidance?:import('./ch3-school-runtime.ts').SchoolGuidancePending;
  schoolHandled?:boolean;
  tournamentContext?:import('./ch3-tournament-runtime.ts').TournamentContext;
  tournamentDisabled?:boolean;
  tournamentDisabledExit?:{venue:string;anchor:string};
  tournamentMutation?:import('./ch3-tournament-runtime.ts').TournamentMutation;
  clinicContext?:import('./ch3-clinic-runtime.ts').ClinicContext;
  clinicMutation?:import('./ch3-clinic-runtime.ts').ClinicMutation;
  clinicHandled?:boolean;
  privateWorldContext?: import('./private-world-instances.ts').PrivateWorldControlContext;
  /** LW-5 per-action server context, never in public events. */
  privateCreationContext?: import('./private-creations.ts').CreationContext;
  publicationContext?: import('./public-creations.ts').PublicationContext;
  player: Player;
  world: WorldState;
  /** LW-2 server-only, per-action metadata; absence keeps original dialogue behavior. */
  newsSources?: import('./living-world/news.ts').NewsSources;
  /** LW-3 rule-only read of this player's persisted task history. */
  causalReplyEnabled?: boolean;
  /** Suppress unrelated quest publication/AI dispatch for an answered LW-3 inquiry. */
  causalReplyHandled?: boolean;
  /**
   * ★ **自由对话是否可用**（M5-F / T-081）—— 由**装配层**注入（与 `peers` 同一条纪律：
   * 领域层不做 IO、也不读 env，所以"AI 到底开没开"只能由 `runAction` 告诉它）。
   *
   * 语义：
   *   · `true`  ⇒ `talk` 在**有自由输入**时产出占位白描 + `FreeDialoguePending`，
   *                真正的回答由带外 runner 补进展示通道；
   *   · 缺省 / `false` ⇒ 完全走既有的规则路径（**逐字节不变**）。
   *
   * 于是"AI 关闭时走规则路径"这件事，在 `talk` 里就是一行判据，而不是一次猜测。
   */
  freeDialogue?: boolean;
  /** Rules may acknowledge a reply to a just-delivered NPC question in this session. */
  answeringNpcQuestion?: boolean;
  /** Pure life follow-up selection injected by Runtime; no model/IO in domain. */
  lifeReplyFor?: (npcId:string,question:string)=>{line:string;view?:import('./npc-life-layer.ts').LifeView;resolved?:true}|null;
  /**
   * ★ **Ambient Chat 是否可用**（T-087）—— 同样由**装配层**注入的一个布尔。
   *
   * 语义（与 `freeDialogue` 逐条对齐，但**判据完全不同**）：
   *   · `true`  ⇒ `talk` 在**有自由输入**、且社交决策不是收尾 / 碰壁时
   *                产出占位白描 + `AmbientChatPending`（★ M8：会话与耐心在 `domain/social.ts`，
   *                与本布尔**无关** —— AI 关着时同一套耐心照样生效，只是台词走规则）；
   *                收尾 / 结束后再搭话 ⇒ 走**规则**路径（0 次 AI）；
   *   · 缺省 / `false` ⇒ 完全走既有的规则路径（**逐字节不变**）。
   *
   * ⚠️ 它**不是** `freeDialogue` 的别名：那个是 `tier === 2`，这个是 `AMBIENT_CHAT_NPCS` 名单。
   * 两个都为真的情形在结构上不存在（名单只收 tier ≤ 1，且有断言钉着）。
   */
  ambientChat?: boolean;
  /**
   * ★ **T-191 / D-210：机缘自述能不能走 AI**（装配层判：AI 可用 且 `FORTUNE_TALE` 没被关）。
   * 缺省 / `false` ⇒ 机缘自述只出规则台词（与 AI 关闭时逐字节相同）。parity 走的 `performAction` 不注入它。
   */
  fortuneTale?: boolean;
  /**
   * 同地点其他在线玩家的最小视图（P2 / 真人试玩第二轮）。
   *
   * 为什么放这里：`say` 要校验「对某位玩家说话」的目标**在场**，
   * 而玩家在线数据在数据库里 —— domain 无 IO，所以由 runtime 在
   * **仅当 say 携带玩家目标**时注入（见 `game/runtime.ts` 的 runAction），
   * 其他动作永远不碰它。形状刻意只有 id/name 两个公开字段（同 RealmView 的隐私口径）。
   */
  peers?: Array<{ id: string; name: string }>;
  /**
   * ★ **T-174a / T-174d：此刻的墙钟毫秒**（由 runtime 注入；领域层不读时钟）。
   * 有值 ⇒ 精力与赶路路程生效；没有 ⇒ 整套惰性（parity 探针与历史用例不注入 ⇒ 行为逐字节不变）。
   * 与 `freeDialogue` / `ambientChat` 同一条纪律：能力由装配层注入，领域层只认这一个值。
   */
  now?: number;
  /**
   * ★ **T-174b：本次动作「成立」了**（由 `afterAction` 写下；Gateway 据此扣精力）。
   * 真实时间模型下动作不再推进世界时辰，「推进了时辰」不能再当「做成了」的判据 —— 改用这个显式标记
   * （所有成立的动作本来就都走 `afterAction`）。瞬时字段：每次动作新建的 GameState 上才有。
   */
  acted?: boolean;
  /** ★ T-177：见 `TickState.inConversation`（`talk` 写、`tickAmbient` 读；瞬时字段） */
  inConversation?: boolean;
  /**
   * ★ AUC-01-B：拍卖动作的可信上下文（由装配层注入；领域层只认这一个值）。
   * 没有它 ⇒ Gateway 一律 `auction_unavailable`，绝不出现"回执说成功、其实没落库"。
   */
  auctionContext?: { enabled: boolean; ownerId: string };
  partyContext?: { enabled: boolean; ownerId: string; instanceLocked?: boolean };
}

/**
 * 世界演化所需的最小输入：**世界必须有，玩家上下文可选**（T-024 / D-033）。
 *
 * 为什么需要这个类型：M4 起世界由**独立定时器**推进，而定时器没有玩家上下文 ——
 * 也**不该**有（世界只演化一次，与在线人数无关；否则 NPC 走动速率会随在线人数倍增）。
 * 把 `player` 声明成可选，就是把这条设计写进类型里，而不是靠注释和自觉。
 *
 * 注意：`GameState` 天然满足本类型（player 必填可赋给可选），
 * 所以玩家行动那条路径**照旧传 `GameState` 即可**，不需要任何适配层。
 */
export interface TickState {
  world: WorldState;
  player?: Player;
  /**
   * ★ T-177 / D-196：**此刻玩家在交谈**（`talk` 在调 `afterAction` 之前写下；瞬时字段）。
   * 为真 ⇒ 环境白描（「井里传出回声」）这一拍**不上屏** —— 一次点击只说一件事。
   * 随机数照旧先掷（`tickAmbient` 的「先掷完，再判」），所以随机流不因它位移。
   */
  inConversation?: boolean;
}

/* ---------------- Action 契约 ---------------- */

export const ACTION_TYPES = [
  'pgx',
  'world_incident_contribute', 'world_incident_claim',
  'sect_inner','sect_master','sect_lesson','sect_aid','sect_guidance',
  'look', 'move', 'talk', 'cultivate', 'rest', 'use', 'buy', 'hunt', 'say',
  /*
   * ---- M3 扩展点（T-014 预置）----
   * 与 EVENT_KINDS 同理：一次性把 M3 会用到的动作类型全部登记，
   * 避免 types.ts 成为多个 TASK 的公共冲突点。
   *
   * 尚未实现的那几个此刻**没有 handler**，请求会拿到
   * `{ ok: false, error: 'not_implemented' }` —— 注意它**不是** unknown_action，
   * 且不推进世界时间。实现方：learn→T-015；equip/unequip/sell→T-016；
   * explore/search→T-017；fight→T-018。
   */
  'learn', 'equip', 'unequip', 'sell', 'explore', 'search', 'fight',
  /*
   * ★ **AnSen 2026-10-08：丢弃（扔掉就没了）**。`name` = 物品名。
   *
   * 补的是这个口子：本仓此前**没有**让物品离开背包的路子（`sell` 要有买家、`use` 要能用），
   * 于是"不想留的东西"只能一直躺着。语义由 AnSen 定死：**扔了就没了、不落地、不给钱**。
   * 实现见 `actions/drop.ts`（0 耗时、只扔手里的、装备中的不扔）。
   */
  'drop',
  /* ★ C2-91 / D-285：交手中出一招（name = attack|defend|flee|auto|ability，ability 带 id；必带 battleId + turn） */
  'visitor_spar',
  'battle_cmd',
  /* ★ C2-93：战前选带哪几招（name = 能力 id，再点一次取下） */
  'battle_carry',
  /* ★ C2-92：开打方式（name = auto | manual） */
  'battle_mode',
  /*
   * ★ M5-F / T-080：**接下委托**。
   *
   * 它是"发布 ≠ 接受"这条区分的落点（用户 2026-09-23 点名：不能把 NPC 的自动发布
   * 说成"玩家已接任务"）。`id` = 任务 id（= 指纹）；写 `PlayerQuest.acceptedTick`。
   */
  'quest_accept',
  'quest_abandon',
  /*
   * ★ **D1 / T-239：婉拒一条还没接下的委托**（AnSen 2026-10-07 选方案 A）。
   * `id` = **具体那一条**委托的 id（= 指纹）—— 服务端**不取"任务簿第一条"**；
   * 已接受 / 已办成 / 已被了结一律拒绝（走同一个 `questStateOf()`）；重复婉拒幂等、零写入。
   * 见 `actions/quest.ts` 的 `doDecline` 与 `quest-proposal.questDeclineOutcome`。
   */
  'quest_decline',
  /*
   * ★ T-121：**对待选的奇遇拿主意**。`id` = 选项序号（"0" / "1" / "2"），复用既有字段、路由层零改动。
   */
  'encounter',
  /*
   * ★ T-162 / D-186：**闭关**（连续打坐，至多 3 时辰）—— 见 `actions/meditate.ts`。
   * ★ T-163 / D-186：**赶路**（沿去过的路一段一段走，`id` = 目的地）—— 见 `actions/travel.ts`。
   */
  'meditate', 'travel',
  /*
   * ★ **C2-52d / D-…（AnSen 2026-10-09 批）：护送「真跟随」的起手动作**。
   * `id` = 被护送的 NPC；`name` = 目的地地点 key。走 `performAction` + `registerAction`
   * （见 `actions/escort.ts`）；**不复用 `talk`** —— 动作语义要显式（与 `drop` 同一条纪律）。
   * 语义：在玩家自己的**行程**（`flags.journey`）上挂 `escort` ⇒ 每走一格把他一起挪过去。
   */
  'escort_start', 'pledge_confirm', 'pledge_cancel',
  /* ★ T-176 / D-195：**练武**（守身三式攒熟练，练成一式加一点攻伐 / 气血）—— 见 `actions/practice.ts` */
  'practice',
  /* ★ T-196 / D-216：**对选择卡拿主意**（支线 / 初入江湖 / 委托）。`id` = 选项序号 —— 见 `actions/offer.ts` */
  'offer', 'breakthrough', 'realm_read', 'realm_calm', 'sect_exchange', 'realm_exchange', 'main_art',
  /* ★ CH3-GOLDEN-CORE-01：请陈药师炼制 / 向本宗丹房以贡献兑换结丹与渡劫物品 —— 见 `cultivation/golden-acquire.ts` */
  'golden_craft', 'golden_exchange', 'golden_guardian', 'golden_permit',
  'alchemy_learn', 'alchemy_craft',
  /* ★ CH3-SPAR-01：与同门 / 长老切磋（含压境）—— 见 `spar-action.ts` */
  'spar',
  /* ★ C2-11d / D-310：请教冲关方法（传功讲师 / 藏经阁管事）· 推进三升四 / 六升七经历 —— 见 `actions/breakthrough.ts` */
  'realm_ask', 'realm_experience',
  'stone_exchange', 'sect_join', 'sect_task', 'sect_work', 'sect_promote', 'sect_stipend', 'sect_duty', 'deed_name', 'sect_donate', 'sect_harvest', 'enhance', 'sect_settle', 'sect_settle_lesson', 'sect_study',
  /* ★ FLYING-SWORD-01：铁匠铺炼飞剑 / 修补（id = 铁匠，name = 飞剑物品名）—— 见 `actions/sword-forge.ts` */
  'sword_forge', 'sword_repair',
  /* ★ FLYING-SWORD-01：第一层任务线「钓剑·寻鞘」（id = 钓剑翁 / 无鞘，name = begin / draw / claim）—— 见 `actions/sword-quest.ts` */
  'sword_quest',
  /*
   * ★ T-188：**张贴告示**（镇口告示栏）。
   * `name` = 四族之一（`find` 寻物 / `bounty` 悬赏 / `warn` 示警 / `recruit` 招人）；
   * `id`   = **结构化槽位**（物品名 / 野物名 / 地点 key，闭集校验）。
   * ⚠️ 本动作**刻意不读 `text`** —— 告示正文全由服务端模板生成，玩家原话零进入（D-313）。
   */
  'private_world_create', 'private_world_start', 'private_world_enter', 'private_world_stop',
  'creation_save',
  'creation_publish',
  'creation_withdraw',
  'post_notice',
  /*
   * ★ C2-80 / D-M3P-01：**秘境**（规则在 secret-realm/rules.ts）。
   * `secret_enter` id = 秘境 key · `secret_step` id = 实例 id、name = 当前节点下标（过时即拒）· `secret_leave`。
   */
  'secret_enter', 'secret_step', 'secret_leave',
  /* ★ C2-85「秘境采集」交付（id = 勤务周期号）· C2-84 丹房以材换丹（id = 丹房管事，name = 丹名，text = 限购凭据） */
  'sect_realm_order', 'sect_pill_recipe',
  /* ★ C2-62 后山压封印（无参数：宗门 / 地点 / 档位 / 对手全由服务端定） */
  'seal_suppress',
  /** C2-60b: reviewed story node and closed choice; text = content version. */
  'story_choose', 'story_closeout',
  /* ★ 委托告示栏（遗墟委托告示）：id = 告示栏 id、name = 槽位、text = 领取凭据 —— 见 commission-board.ts / actions/board.ts */
  'tournament',
  'clinic_service',
  'causal',
  'board_accept', 'board_submit', 'board_abandon',
  /*
   * ★ AUC-01-B：一口价寄售的三个意图（`text` = 闭集凭据 JSON）。
   * Gateway 只产出冻结计划；真正的同事务结算在 `game/auction-runtime.ts`。
   */
  'auction_list', 'auction_buy', 'auction_cancel',
  /*
   * ★ AUC-02-C：竞价入口（`text` = 闭集凭据 JSON）。
   * 开拍只产计划；出价带 revision 与价格，权威判定仍在持久事务里。
   */
  'auction_bid_open', 'auction_bid',
  'fair_enter','fair_leave','fair_consign','fair_withdraw','fair_proxy','fair_bid',
  'party_create', 'party_invite', 'party_accept', 'party_decline', 'party_revoke', 'party_leave', 'party_dismiss', 'party_disband', 'party_round', 'party_exit', 'party_ready', 'party_enter', 'party_next', 'party_reward'
] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

/** Action = 玩家试图做什么 */
export interface Action {
  /** Server-only transient observation ID; never action authority or NPC memory. */
  talkTurnId?: string;
  pgx?: import('./sect-affiliation.ts').PgxIdentityRequest|import('./post-golden-extension-action.ts').PgxExtensionRequest;
  offerId?: string;
  causal?:import('./ch3-causal-runtime.ts').CausalRequest;
  tournament?:import('./ch3-tournament-runtime.ts').TournamentRequest;
  clinic?:import('./ch3-clinic.ts').WorkRequest;
  privateWorld?: import('./private-world-instances.ts').ControlInput;
  creation?: import('./private-creations.ts').CreationSave;
  publication?: import('./public-creations.ts').PublishInput | import('./public-creations.ts').WithdrawInput;
  tradeRevision?: number;
  type: ActionType;
  /** E73: displayed unit price, compared with the current server quote; never used as the debit. */
  quotedPrice?: number;
  /** sell 专用：同种物品出售数量；省略时沿用一件。 */
  quantity?: number;
  dir?: ExitDir;
  id?: string;
  name?: string;
  text?: string;
  /**
   * 交谈对象（P2 / 真人试玩第二轮）。仅 `say` 消费：
   *   - 省略 = 对附近所有人说（既有语义，行为不变）
   *   - target=player = 对某位同地点玩家说（附近聊天仍是同地点可见，不做私聊）
   *   - 对 NPC 说话走 `talk`（1 耗时），携带 `id`（NPC id）+ `text`（自由输入），
   *     不占用这两个字段 —— talk 的 `id` 语义不变。
   * 平铺而非嵌套对象，与 dir/id/name/text 的既有风格一致。
   */
  targetId?: string;
  targetType?: 'player' | 'npc';
  /** ★ C2-91：`battle_cmd` 专用 —— 哪一场、第几回合（防重复出招 / 旧页面串场） */
  battleId?: string;
  turn?: number;
  /**
   * ★ **T-188：张贴告示**（与 `GameEvent.notice` 同形，便于一眼看出这两处是对着的）。
   *
   * ⚠️ **刻意不用 `text`**：告示正文由 `data/notices.ts` 的模板渲染。
   * 玩家在这里能决定的只有「哪一族 + 槽位填什么」，而槽位全部来自世界闭集。
   */
  notice?: { family: NoticeFamily; slot: NoticeSlot };
}

/** 统一返回结构：UI 只消费 events，不再自行计算 */
export interface ActionResult {
  pgxReceipt?: import('./sect-affiliation.ts').PgxReceipt;
  worldIncidentPlan?: import('./actions/world-incident.ts').ContributionPlan;
  worldIncidentClaimPlan?: import('./actions/world-incident.ts').IncidentClaimPlan;
  partyPlan?: import('./actions/party.ts').PartyPlan;
  partyBattlePlan?: import('./actions/party-battle.ts').PartyBattlePlan;
  privateWorldPlan?: import('./private-world-instances.ts').ControlPlan;
  privateCreationMutation?: import('./private-creations.ts').CreationPlan;
  publicationMutation?: import('./public-creations.ts').PublicationPlan;
  /** AUC-01-A：上架动作产出的冻结计划；由 AUC-01-B 的运行时在事务内持久化。 */
  auctionListingPlan?: import('./auction/listings.ts').AuctionListPlan;
  /** AUC-01-B：购买/撤销的冻结计划；价格与归属由事务从挂单行复核。 */
  auctionPurchasePlan?: import('./auction/purchase.ts').AuctionPurchasePlan;
  auctionCancelPlan?: import('./auction/purchase.ts').AuctionCancelPlan;
  /** AUC-02-C：竞价开拍/出价的冻结计划；价格与托管由持久事务复核。 */
  auctionBidOpenPlan?: import('./actions/auction.ts').AuctionBidOpenPlan;
  auctionBidPlacePlan?: import('./actions/auction.ts').AuctionBidPlacePlan;
  auctionFairPlan?: import('../shared/auction-fair-contract.ts').FairPlan;
  ok: boolean;
  error?: string;
  events: GameEvent[];
}

/**
 * 附近玩家的展示视图（M2）。
 * **刻意只暴露公开字段** —— 别人的气血、内力、背包、灵石都不该被看到。
 */
export interface RealmView {
  id: string;
  name: string;
  realm: number;
  realmName: string;
}
