import { choiceOf } from './task-interaction.ts';
/**
 * NPC 的**关系与记忆**（T-028；记忆的分层归 T-053）。
 *
 * ## 关系是什么，不是什么
 *
 * **是**「这个 NPC 对**某个玩家**的持久认知」：一个态度档位 + 一堆"他做过什么"的由来。
 * **不是**一份全局好感值 —— 那会让"王掌柜待你熟"变成"王掌柜待所有人熟"。
 * 所以落点只能是 `NpcState.relation`（玩家 id → 分）与 `NpcState.memory`（有界列表），
 * 两列在 T-024 就建好了，本 TASK 只负责往里写。
 *
 * ## 三条纪律（每条都有对应的断言）
 *
 * 1. **记忆只记真实发生过的事。** 判据是**结构化事件**（档位 + 有没有 `actor` + 是不是在
 *    我眼前），**不匹配文案** —— 与 T-025 的世界变量规则同一条理由：文案随时会改，
 *    拿它当判据，改一次就静默失效。每条记忆还带 `eventId` 指回源头事件。
 * 2. **记忆有上界**，而且是两道：单层的总量（`MAX_EPISODIC_MEMORY = 12` /
 *    `MAX_CORE_MEMORY = 4`）与「同一玩家在同一 NPC 眼里的日配额」（`MAX_PER_PAIR_PER_DAY`）。
 *    后者不是优化而是**防刷**：玩家对着掌柜连按十次「谈」，不该把关系刷到"敬你"。
 * 3. **关系变化必须能指回事件。** 实现方式是结构性的：**分数只在写下记忆时变动**
 *    （`score` 与 `memory` 同批写、同一处代码），所以不存在"分数动了但没有由来"的状态。
 *    ★ T-053 之后这条保证落在 `recordMemory()` 的**返回值**上：它返回 `false`
 *    （去重 / 配额 / 没有真实 eventId）时，这里**一分数都不加**。
 *
 * ## 本文件与 `npc-memory.ts` 的分工（T-053 拆开）
 *
 * | 问题 | 归谁 |
 * |---|---|
 * | 「这条事件值不值得记、记什么句式、加多少分、算哪一层」 | **本文件**（世界规则 / 产品口径，见 `RULES`） |
 * | 「怎么存、上界多少、怎么去重与排序、core 满员怎么办」 | **`npc-memory.ts`**（存储纪律，唯一写入口 `recordMemory`） |
 *
 * ⇒ 本文件**不再直接碰** `state.memory.push/unshift` —— 全仓只有 `recordMemory` 一处能写它。
 *
 * ## 关系从「一个数」到「一个向量」（T-054）
 *
 * ```
 * NpcState.relation: Record<playerId, RelationVec>
 *                                   └─ { familiarity, trust, affinity, score, (预留四轴) }
 * ```
 *
 * 三条边界（每条都有定向断言与变异探针）：
 *
 * 1. **`score` 是唯一被分档/升格读的轴** ⇒ `relationBand()` / `impressionView()` /
 *    `npc-promotion.crossedRelationBand` 的**行为口径一个字都没改**（旧档数字照旧生效）。
 * 2. **四轴不许互相等价**：不同的事件影响**不同的轴**（见 `RelationRule.dims` 那张表）。
 * 3. **关系仍然只由规则改，且只在写下记忆时改** —— 本文件没有任何 `setTrust()` 之类的
 *    公开写入口，AI 也没有第二条路（它连这个模块都不许 import）。
 *
 * ## 它为什么挂在运行时而不是 `worldTick`
 *
 * 与 T-026 的传闻同一个理由：记忆要记 `eventId`，而事件的 id 要等落库才存在。
 * 见 `rumor.ts` 文件头与 D-035。
 */
import type {
  GameEvent, MemoryLayer, NpcRelation, NpcState, QuestOutcome, RelationAxis, RelationVec, WorldState
} from './types.ts';
import { RELATION_AXES } from './types.ts';
import { npcDefOf } from './npc-registry.ts';
/* ★ T-053：记忆的**唯一写入口**与上界。本文件只负责"该不该记 / 记什么 / 加多少分"，
   存储纪律（分层 · 上界 · 去重 · 排序 · core 满员降级）全在 npc-memory.ts。 */
import { TICKS_PER_DAY, recordMemory } from './npc-memory.ts';
/* ★ PERF-P1：`relation` 与 `memory` 同住 `world_npcs` 一行。
   记忆那一半已由 `recordMemory` 记账；**关系分那一半必须在这里自己记** ——
   否则"他对你的好感涨了、重启后又变回去"（且它正是 `relation_band` 升格判据的原料）。 */
import { markNpcChanged } from './persistence-change.ts';

/*
 * 兼容名转发（T-028 起的对外名字，含义未变）：
 *   · `MAX_MEMORY`         —— 现在叫 `MAX_EPISODIC_MEMORY`（记忆总量不再是一个数：12 episodic + 4 core）
 *   · `MAX_PER_PAIR_PER_DAY` —— 原样，配额口径一字未改
 * 既有测试（relations.test / m4.test）读的就是这两个名字，**不许删**。
 */
export { MAX_EPISODIC_MEMORY, MAX_MEMORY, MAX_PER_PAIR_PER_DAY } from './npc-memory.ts';

/** 好感度上下界。分档只需要一个方向感，越界反而会让存档积累无意义的大数 */
export const RELATION_MIN = -20;
export const RELATION_MAX = 20;

/**
 * `familiarity` 的下界（T-054）。
 *
 * ★ 为什么它**不**跟其余三轴一起用 `RELATION_MIN = -20`：「我们有多熟」**不可能为负** ——
 * 负的熟悉度没有语义，而一旦允许它出现，"熟不熟"迟早会被当成第二个好感度用。
 * 上界与其余三轴相同（20）。
 */
export const FAMILIARITY_MIN = 0;

/* ============================================================================
 * T-054：关系向量 —— 读取归一 / 夹取 / 序列化（**全仓唯一口径**）
 * ========================================================================== */

/** 把 `v` 夹进 `[lo, hi]`；`NaN` / `Infinity` / 非数字一律落回 `lo`（绝不进正式状态） */
function clamp(lo: number, hi: number, v: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * **关系向量的唯一归一与夹取实现。**
 *
 * - 缺的轴按 **0** 补齐（"没打过交道"就是 0，不是 undefined）；
 * - 越界 / `NaN` / `Infinity` **一律就地夹回**（`NaN` 落回该轴下界）；
 * - **预留四轴**（fear / debt / hostility / respect）只在传来有限数字时才带上 ——
 *   v1 没有任何写入方，带上它们只是为了让将来的升级**不必回头改这一处**。
 *
 * ⚠️ 调用方**不许自己 clamp**（用户 §二十五）：同一份数据在两个入口得到两个答案，
 * 是这类数值边界最典型的坏法。
 */
export function normalizeRelationVec(v: Partial<RelationVec> | undefined | null): RelationVec {
  const o = (v ?? {}) as Record<string, unknown>;
  const num = (k: string): number => {
    const x = o[k];
    return typeof x === 'number' ? x : 0;
  };
  const out: RelationVec = {
    familiarity: clamp(FAMILIARITY_MIN, RELATION_MAX, num('familiarity')),
    trust: clamp(RELATION_MIN, RELATION_MAX, num('trust')),
    affinity: clamp(RELATION_MIN, RELATION_MAX, num('affinity')),
    score: clamp(RELATION_MIN, RELATION_MAX, num('score'))
  };
  for (const k of ['fear', 'debt', 'hostility', 'respect'] as const) {
    const x = o[k];
    if (typeof x === 'number' && Number.isFinite(x)) out[k] = clamp(RELATION_MIN, RELATION_MAX, x);
  }
  return out;
}

/**
 * **旧存档 → `RelationVec` 的唯一兼容入口**（架构 §10.1，零迁移）。
 *
 * ```
 * 数字 n  → { familiarity: n, trust: n, affinity: n, score: n }   ← 旧玩家的关系**不重置**
 * 对象     → 逐轴读（缺的补 0，越界夹回）
 * 其余     → null（坏数据 —— 由调用方丢弃那一条，绝不拖垮载入）
 * ```
 *
 * ⚠️ 旧数字映射到 `familiarity` 时会**经过 `[0, 20]` 的夹取** ⇒ 负分（恶感）得到
 * `familiarity: 0`、而 `trust` / `affinity` / `score` 保留负值。这是**有意**的：
 * "他跟你结过怨"不该表现成"你俩负的熟悉度"（见 `FAMILIARITY_MIN`）。
 */
export function asRelationVec(v: unknown): RelationVec | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return normalizeRelationVec({ familiarity: v, trust: v, affinity: v, score: v });
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  /* 至少认出一个轴才当它是一条关系 —— 否则那是别的什么东西（手改库 / 未来格式） */
  const known = ['familiarity', 'trust', 'affinity', 'score'].some((k) => typeof o[k] === 'number');
  if (!known) return null;
  return normalizeRelationVec(o as Partial<RelationVec>);
}

/**
 * 读一列**关系**（`world_npcs.relation`）。
 *
 * | 情形 | 处置 |
 * |---|---|
 * | NULL / 空串 / 非对象 / 坏 JSON | **整列当成"没有关系" ⇒ `null`** |
 * | 某一条读不出来（坏值） | **丢掉那一条，其余照收** |
 * | 一条都没有 | 返回 `null`（而不是 `{}` —— "没记住任何人" ≠ "记住了但为空"） |
 */
export function parseRelationColumn(raw: unknown): NpcRelation | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim() === '') return null;
    try { parsed = JSON.parse(raw); } catch { return null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: NpcRelation = {};
  for (const [playerId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!playerId) continue;
    const vec = asRelationVec(value);
    if (vec) out[playerId] = vec;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * 一列关系 → 文本（`world_npcs.relation` 存的就是它）。
 *
 * **最后一道闸**（同 `serializeMemory` / `serializeKnowledge` 的口径）：
 * 逐项归一 + 夹取 ⇒ 库里永远不会出现非法项 / 越界值。
 * 空 ⇒ **`null`**（NULL 表示"他还没记住任何人"）。
 *
 * ⚠️ 键顺序**保持录入顺序**（不排序）：关系的写入顺序由事件批处理顺序决定，本身可复现；
 * 而排序会让"世界往返逐字节一致"这条断言（m4/relations 的往返用例）在一次例行 save 后失效。
 */
export function serializeRelation(rel: NpcRelation | undefined): string | null {
  if (!rel) return null;
  const out: NpcRelation = {};
  for (const [playerId, value] of Object.entries(rel)) {
    if (!playerId) continue;
    const vec = asRelationVec(value);
    if (vec) out[playerId] = vec;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/**
 * 一条认知规则：**什么档位的事件 + 谁在场 ⇒ 记什么、加多少分**。
 *
 * `directed` = 事件直接指向这个 NPC（`npcId` 命中），比"恰好在场"重一档。
 * 这张表就是全部规则 —— 不散落在 if 里，因为它是**产品口径**，将来一定要调。
 */
export interface RelationRule {
  /**
   * 这条规则产生的**认知类别**（`RelationHit.kind`）。
   *
   * ⚠️ 刻意**由规则自己声明**，而不是从 `kinds` / `match` / `directed` 反推（T-033 修）。
   * 反推的写法是 `r.kinds.includes('combat_start') ? 'violence' : (r.match ? 'trade' : …)`，
   * 它有两个坏处：① 给一条规则配多个档位时就会串档（例如"当众动手"既含 combat_start
   * 又含 unit_died，反推仍在，但一旦再加一档就没法表达了）；② 判据与含义分离 ——
   * 想知道这条规则算什么类别，得把一串条件在脑子里跑一遍。
   */
  kind: string;
  /** 事件档位 */
  kinds: readonly string[];
  /** 是否必须由 `npcId` 指向本 NPC（false = 只要人在我眼前就算我看见了） */
  directed: boolean;
  /** `score` 的增量（**T-028 的原值，一个字都没改** —— 分档/升格判据都读它） */
  delta: number;
  /**
   * ★ **T-054**：这条规则对**另外三个轴**的增量（缺省 = 都不动）。
   *
   * ⚠️ **不许"四维同涨同跌"**（用户 §十六 / §二十）：不同的事件必须影响**不同的轴**。
   * 本表当前的口径（每一条都能指着一条真实的结构化事件）：
   *
   * | 事件 | familiarity | trust | affinity | score |
   * |---|---|---|---|---|
   * | 搭话（`say`/`sys` 点名他） | +1 | · | · | +1 |
   * | 买卖 / 交易（`good` + 成交） | +1 | +1 | +1 | +1 |
   * | 共经大事（`epic` 点名他） | +2 | +2 | +1 | +2 |
   * | 碰壁（`bad` 点名他） | +1 | · | · | 0（**不扣好感**，他只是没带够钱） |
   * | 亲见他动手（`violence`，**只算打人**，T-098） | · | −2 | −2 | −2 |
   * | 旁观重头戏（`witness`） | +1 | · | · | +1 |
   *
   * ⚠️ 用户 §二十 还点了「欺骗 → trust 明显下降」「救助 → trust/affinity 明显提升」——
   * **本项目今天没有这两类结构化事件**，故**不接**（不许去 `text.includes('骗')` 里凑，
   * 那是匹配文案，改一次旁白就静默失效）。要接的那天，在这张表加一行即可。
   */
  dims?: Partial<Record<RelationAxis, number>>;
  /** 记忆句式（从 NPC 的视角说"他做过什么"） */
  what: string;
  /**
   * ★ **T-053**：这条规则产生的记忆属于哪一层（缺省 `episodic`）。
   *
   * ⚠️ **规则驱动，不是 AI 判断、也不是解析文案**（用户 §八）：`what.includes('救')` /
   * 正则扫自然语言一律禁止 —— 理由与 `kind` / `match` 那两条完全一样：文案一改就静默失效。
   * 所以"什么事不该忘"是**这张表里的一列**，属于产品口径，将来要调就改这里一处。
   *
   * | 层 | 判据（本项目当前真实存在的结构化事件） |
   * |---|---|
   * | `core` | ① **亲见他动手**（`combat_start` / `unit_died` —— 项目里唯一的「结怨 / 见血」来源）<br>② **被点名 + 重头戏**（`epic` 且 `npcId` 命中他本人） |
   *
   * ⚠️ 用户 §八 列出的候选里，`threat` / `promise` / `major_help` / `betrayal`
   * **在本项目里还没有对应的结构化事件** ⇒ 本轮**不接**，留作 future hook
   * （要接的那天，只需在这张表里给某一行加一个 `layer: 'core'` —— 不改任何调用方）。
   */
  layer?: MemoryLayer;
  /**
   * ★ **T-098**：只对"对手是人"的搏斗成立 —— 事件带 `foeKind: 'beast'`（打野兽 / 石傀）时本规则不命中。
   * 判据是结构化字段（服务端在 `runEncounter` 产出），不看文案。
   */
  personFoeOnly?: boolean;
  /**
   * 可选的文案判据。**这是例外，不是常态** —— 判据默认只用结构化字段
   * （档位 / `npcId` / `actor` / `loc`）。用到它的只有一个地方：
   * `buy` 与 `sell` 的成功事件都是 `good` 档，而 tier2 的「他待你熟络了些」**也是** `good` 档，
   * 三者结构上无从区分（真实踩过：不加这个判据，把道士变熟络记成了"他和我做过买卖"）。
   * 这与 T-025 的世界变量规则为买卖开的那一例是**同一笔账**，同样写在注释里。
   */
  match?: RegExp;
  /**
   * ★ **T-130：这条规则对同一名玩家、近一个世界日内最多计几次**（缺省 = 不限）。
   *
   * 为什么需要它（2026-09-28 真人试玩）：**"寒暄"一次就把人变"面熟"** ——
   * `say` / `sys` 点名他的规则每次交谈都 `familiarity +1`、`score +1`，
   * 而"面熟"的门槛只是 `score >= 1` ⇒ 点一下「交谈」就算认识，再点一下就能被托事。
   *
   * 取值 **1**（今天只有"寒暄"用它）：一天里点十次交谈，也只算"今天打过一次交道"。
   * ⚠️ 口径只在这里声明，执行在 `deriveRelations`（它拿得到 `NpcState.memory`）——
   * `classify` 是纯函数、看不到记忆，所以这个数只能顺着 `RelationHit` 传出去。
   */
  perDay?: number;
}

const RULES: readonly RelationRule[] = [
  /* ★ T-130：`perDay: 1` —— 同一天里反复搭话只算一次交道（"不要一点交谈就熟悉了"）。
     它与下面 `recordMemory` 的日配额**不是一回事**：日配额管"总共几条记忆"，
     这一条管"**这条规则**今天最多贡献几分"（买卖 / 共经大事仍照常每次计分）。 */
  { kind: 'direct', kinds: ['say', 'sys'], directed: true, delta: 1, dims: { familiarity: 1 }, what: '他和我搭过话。', perDay: 1 },
  {
    kind: 'trade', kinds: ['good'], directed: true, match: /你买下|卖给/, delta: 1,
    dims: { familiarity: 1, trust: 1, affinity: 1 }, what: '他和我做过买卖。'
  },
  /* ★ core：被点名 + 重头戏 —— "与他一同经过一件大事"是不该忘的（T-053） */
  {
    kind: 'direct', kinds: ['epic'], directed: true, delta: 2,
    dims: { familiarity: 2, trust: 2, affinity: 1 }, what: '他与我一同经过一件大事。', layer: 'core'
  },
  /* 碰壁只"更熟"，**不扣好感**（T-028 的既有口径）—— 所以 familiarity 动、其余三个都不动 */
  { kind: 'direct', kinds: ['bad'], directed: true, delta: 0, dims: { familiarity: 1 }, what: '他在我这儿碰了壁。' },
  /* 人在我眼前动了手 —— 这是唯一会掉好感的来源，也是"负 = 恶感"的落点。
     ★ 三个"信任 / 亲近 / 综合"一起掉，**而 familiarity 不动**（见过他动手不等于跟他更熟）。
     ★ core：见血 / 结怨（架构 §8.1 点名的"不应遗忘"之一）。档位文案**一个字都没改** ——
     既有断言（含"同刻同句去重后只掉 −2 到「提防你」"）逐字成立。 */
  /* ★ T-098：只算**打人**。打野兽 / 石傀不是"动手"—— 否则替猎户除掉他托付的异兽，
     他亲眼看着反倒 help +2 与这里 −2 相抵（D-121 §2 实测，D-122 裁决） */
  {
    kind: 'violence', kinds: ['combat_start', 'unit_died'], directed: false, delta: -2,
    dims: { trust: -2, affinity: -2 }, what: '他当着我的面动了手。', layer: 'core', personFoeOnly: true
  },
  { kind: 'witness', kinds: ['epic'], directed: false, delta: 1, dims: { familiarity: 1 }, what: '他在这儿碰上了一件不小的事。' }
];

/**
 * ★ **T-096：委托生命周期的关系规则**（按事件的结构化 `outcome` 判，只对**被点名的发布者**生效）。
 *
 * | 结果 | familiarity | trust | affinity | score | 记忆 |
 * |---|---|---|---|---|---|
 * | `quest_settled`（替他办成了） | +1 | +2 | +2 | +2 | **core**「他替我办成了托付的事。」 |
 * | `quest_lapsed`（接下后超时） | · | −1 | · | −1 | 「他应下的事没办成。」 |
 * | `quest_accepted` / `quest_closed` | — | — | — | — | 不记（应下一句话、事被别人了结，都不是"他做了什么"） |
 *
 * 这两条正是 T-054 注释里"救助 → trust/affinity 明显提升"那一行此前**没有结构化事件**的缺口。
 */
/** ★ T-096："替他办成了托付的事"那条核心记忆的句式（**唯一定义处**；道谢台词据它识别） */
export const HELP_MEMORY_WHAT = '他替我办成了托付的事。';

/**
 * ★ **T-133：举手之劳的句式**（`minor` 那一档用它）。
 *
 * 与 `HELP_MEMORY_WHAT` **分开**是有意的，不是偷懒：
 *   · 道谢台词（`topic-talk`）按**核心**那句识别 ⇒ 琐事不该让他点头哈腰；
 *   · 分层晋升（`npc-tier-promotion` 的 A 口径）读的也是 core memory ⇒ 琐事不该把人推上 tier2。
 */
export const HELP_MINOR_MEMORY_WHAT = '他替我办了件小事。';

const OUTCOME_RULES: Partial<Record<QuestOutcome, Omit<RelationRule, 'kinds' | 'directed'>>> = {
  quest_settled: {
    kind: 'help', delta: 2, dims: { familiarity: 1, trust: 2, affinity: 2 },
    what: HELP_MEMORY_WHAT, layer: 'core'
  },
  quest_lapsed: {
    kind: 'let_down', delta: -1, dims: { trust: -1 }, what: '他应下的事没办成。'
  }
};

/**
 * ★ **T-133：`minor` 档的结算规则** —— **不动任何关系轴**（`delta: 0`、`dims: {}`），
 * 只留一句 **episodic** 记忆（不设 `layer` ⇒ 不进 core）。
 *
 * 于是在 `deriveRelations` 里它照样会走 `recordMemory`，但 §四 那两行
 * （"`hit.delta !== 0 || dims 非空` 才改关系分"）**不成立** ⇒ 关系一个字节不动。
 */
const MINOR_SETTLED_RULE: Omit<RelationRule, 'kinds' | 'directed'> = {
  kind: 'help_minor', delta: 0, dims: {}, what: HELP_MINOR_MEMORY_WHAT
};

/**
 * ★ **T-133：这条委托结果事件该套哪条规则**（**唯一的分档处**）。
 *
 * 只有 `quest_settled` 分档；`quest_lapsed` / `quest_accepted` / `quest_closed` 一律走原规则。
 * 判据是事件上的批内字段 `questWeight`（由 `quest-proposal.questWeightOf` 在结算时算好）——
 * `classify` 是纯函数、**看不到委托对象**，所以分量必须随事件带过来。
 */
function outcomeRuleOf(e: GameEvent): Omit<RelationRule, 'kinds' | 'directed'> | undefined {
  if (e.outcome === undefined) return undefined;
  const base = OUTCOME_RULES[e.outcome];
  if (!base) return undefined;
  const choice = e.taskInteraction && choiceOf({ interaction: e.taskInteraction });
  if (e.outcome === 'quest_settled' && choice) return { ...base, delta: choice.relation.score, dims: choice.relation, what: choice.memory };
  if (e.outcome === 'quest_settled' && e.questWeight === 'minor') return MINOR_SETTLED_RULE;
  return base;
}

/**
 * 不受日配额的认知类别（★ C2-63 扩了 `wishline`）。
 *
 * 委托结果（一桩委托只结算 / 失约一次）与愿望线选择（每线每节点只选一次，玩家一天最多三次）
 * 都是**一次性的大事**，刷不了 —— 若与"寒暄"共用一个 NPC 的那几条日配额，
 * 会出现"玩家选了，他没记住"（H5 探针实测）；这条免配额与委托结果同一条理由。
 */
const OUTCOME_KINDS: ReadonlySet<string> = new Set(['help', 'help_minor', 'let_down', 'wishline']);

/** 一条被采纳的认知（规则判定的结果），也是单测的观测点 */
export interface RelationHit {
  npcId: string;
  about: string;
  kind: string;
  delta: number;
  what: string;
  /**
   * 这条记忆该进哪一层（T-053）。**由规则自己声明** —— 缺省 `episodic`。
   *
   * ⚠️ 刻意**不**从 `kind` / `kinds` 反推（与 T-033 给 `kind` 定下的纪律同一条）：
   * 反推的话，一旦某条规则同时含"该忘"与"不该忘"两种档位就没法表达了。
   */
  layer: MemoryLayer;
  /**
   * 这条认知对**三个关系轴**的增量（T-054）。**零增量不会出现在这里** ——
   * 于是"这条规则到底动了哪些轴"在调用方一眼可读（而不是 `+0` 一堆）。
   */
  dims: Partial<Record<RelationAxis, number>>;
  /**
   * ★ T-130：这条规则声明的"每天至多计几次"（`RelationRule.perDay` 的搬运）。
   * `= undefined` ⇒ 不限（绝大多数规则）；只有"寒暄"取 1。
   */
  perDay?: number;
}

/**
 * 判一条事件是否构成"我（npcId）对某个玩家的认知"。
 *
 * 返回 null 表示不值得记 —— **绝大多数事件都会走这一支**（日常、寒暄、环境偶发）。
 * 只记得住少数几件事，正是"记忆有上界"之外的另一半：**选择性**。
 */
export function classify(e: GameEvent, npcId: string, npcLoc: string): RelationHit | null {
  if(e.pledgePrivate)return null;
  // Proactive peer openings and recipe notices are not a player's successful conversation.
  if(e.sectPeerOpening || e.sectPeerNotice)return null;
  const about = e.actor;
  if (!about) return null;                    /* 没有"谁"，就谈不上"他做过什么" */
  const directed = e.npcId === npcId;
  /* ★ T-193：半夜被这名玩家叫醒（每晚至多一次，由 npc-schedule.wakeIfAsleep 保证）⇒ 亲近 −1，总分不动（AnSen：减得比较低） */
  if (e.nightWake === true) {
    return directed
      ? { npcId, about, kind: 'night_wake', delta: 0, what: '他半夜把我叫醒。', layer: 'episodic', dims: { affinity: -1 } }
      : null;
  }
  /*
   * ★ **T-188：他贴的告示是假的，我当场看穿了** ⇒ **信任** −1（总分 −1）。
   *
   * 判据**全结构化**（`e.noticeDebunked`），不解析文案 —— 与本文件第一条纪律同一条。
   * 只掉 `trust`：**亲近 / 好感都不动** —— 他没害我，只是"说的话不能信"，
   * 这个区分正是四轴存在的理由（不许四维同涨同跌，用户 §十六）。
   */
  if (e.noticeDebunked === true) {
    return directed
      ? { npcId, about, kind: 'notice_false', delta: -1, what: '他贴的告示是假的。', layer: 'episodic', dims: { trust: -1 } }
      : null;
  }
  /*
   * ★ **C2-63：非委托的当面选择**（愿望线）—— 结构化字段 `relationNote` 直接给增量。
   *
   * 与上面两条同一形状：判据**全结构化**、不解析文案；只对**被点名的那个 NPC**（`directed`）生效 ——
   * 连带（别的 NPC 听说了）由调用方各发一条点名事件（愿望线的 `others`），不在这里按位置扩散。
   */
  if (e.relationNote !== undefined) {
    if (!directed) return null;
    const n = e.relationNote;
    return {
      npcId, about, kind: 'wishline', delta: n.score, what: n.what,
      layer: n.layer ?? 'episodic', dims: nonZeroDims(n.dims)
    };
  }
  /*
   * ★ T-096：**委托生命周期事件只按结构化结果判**（`e.outcome`），不再落进下面那张通用表。
   * 这修掉了审计实测的两处错：接受 / 过期（`sys`）被记成"他和我搭过话"+1；结算（`good`）什么都不改。
   */
  if (e.outcome !== undefined) {
    if (!directed) return null;
    /* ★ T-133：按分量分档（`minor` ⇒ 不动关系轴，只记一句 episodic） */
    const r = outcomeRuleOf(e);
    if (!r) return null;
    return {
      npcId, about, kind: r.kind, delta: r.delta, what: r.what,
      layer: r.layer ?? 'episodic', dims: nonZeroDims(r.dims)
    };
  }
  /*
   * ⚠️ 隐私边界要按**对象**说清楚，不能一刀切"self 一律不记" —— 实测踩过：
   * `talk` 的首次见面白描带 `actor`，被归一化成 `self`，于是一刀切之后
   * 「他和我搭过话」**永远写不出来**（HTTP 探针连试 10 次才把它逼出来）。
   *
   * 正确的说法是：**`self` 是"别的玩家看不到"，而 NPC 本人从来不是"别的玩家"** ——
   * 他就是这番话的参与者。所以判据按"有没有点名到他"分：
   *   · 点名到他（`npcId` 命中）的 self 事件 ⇒ 这是他与我之间发生的事，他当然记得；
   *   · 没点名到他的 self 事件 ⇒ 别人的私事 / 环境白描 / 别的 NPC 的私语，一概不进他记忆。
   */
  if (e.audience === 'self' && !directed) return null;
  const witnessed = !directed && e.loc !== undefined && e.loc === npcLoc;

  for (const r of RULES) {
    if (r.directed !== directed) continue;
    if (!r.kinds.includes(e.t)) continue;
    if (!directed && !witnessed) continue;    /* 不在我眼前，我看不见 */
    if (r.match && !r.match.test(e.text)) continue;   /* 文案判据（唯一例外，见 RelationRule.match） */
    if (r.personFoeOnly && e.foeKind === 'beast') continue;   /* T-098：打的不是人 */
    /* 类别与层级都由规则自己声明（T-033 / T-053）—— 原来是从 kinds/match/directed 反推，会串档 */
    return {
      npcId, about, kind: r.kind, delta: r.delta, what: r.what,
      layer: r.layer ?? 'episodic',
      /* 只留下非零的轴：= 0 的增量不写进 hit，"动了哪些轴"一眼可读 */
      dims: nonZeroDims(r.dims),
      /* ★ T-130：把规则声明的日上限搬运出去（执行在 `deriveRelations`） */
      ...(r.perDay !== undefined ? { perDay: r.perDay } : {})
    };
  }
  return null;
}

/** 从规则的三轴增量里滤掉 0 / 非数字（`= 0` 不是"动了 0"，是"没动"） */
function nonZeroDims(dims: Partial<Record<RelationAxis, number>> | undefined): Partial<Record<RelationAxis, number>> {
  const out: Partial<Record<RelationAxis, number>> = {};
  if (!dims) return out;
  for (const axis of RELATION_AXES) {
    const v = dims[axis];
    if (typeof v === 'number' && Number.isFinite(v) && v !== 0) out[axis] = v;
  }
  return out;
}

/**
 * 关系分档的文字（服务端拼好下发，前端不自己算 —— 铁律 6）。
 *
 * ⚠️ 分档的语义要一句话说得清，否则会写出"−2 分还叫无甚往来"这种自相矛盾：
 *   **0 = 没打过交道；负分一律是"他对你存着戒心"；正分按深浅分三档。**
 * 所以 `0` 单独一档，负数从 −1 起就是「提防你」——
 * 这也是"负 = 恶感"这条契约（见 `NpcRelation`）在展示层的直接体现。
 */
export function relationBand(score: number): string {
  if (score >= 8) return '敬你';
  if (score >= 4) return '亲近';
  if (score >= 1) return '面熟';
  if (score === 0) return '无甚往来';
  if (score > -4) return '提防你';
  return '结怨';
}

/**
 * **读一个 NPC 对某玩家的关系向量**（T-054）—— 没有记录就是**零向量**，不是 `undefined`。
 *
 * ★ 为什么统一给零向量而不是两种空：调用方（分档 / 升格判据 / 将来 AI 的只读上下文）
 * 不必各自处理 `undefined`，也就不会出现"某个入口忘了兜底、于是 NaN 顺着世界扩散"。
 *
 * ⚠️ 返回值**经过归一与夹取**（`asRelationVec`）：哪怕世界里混进了旧形状的数字
 * 或越界值，读出来也是合法的 `RelationVec`。所以**升格判据读的是它**，
 * 而不是 `Object.values(st.relation)` 的原始值（T-054 修掉的那个静默失效点，见 `npc-promotion.ts`）。
 */
export function relationOf(st: NpcState, playerId: string): RelationVec {
  const vec = asRelationVec(st.relation?.[playerId]);
  return vec ?? normalizeRelationVec(null);
}

/**
 * 这个 NPC **记得的所有关系**（只读、逐条归一）。
 *
 * 供升格判据（T-049 的 `relation_band`）与将来的只读视图使用 ——
 * 它替调用方把"旧形状的数字 / 越界值"过一次 `asRelationVec`，
 * 于是**没有人需要再自己 `Number.isFinite(rawRelation)`**（那正是 T-054 修掉的坏法）。
 */
export function relationEntriesOf(st: NpcState): Array<[string, RelationVec]> {
  const rel = st.relation;
  if (!rel) return [];
  const out: Array<[string, RelationVec]> = [];
  for (const [playerId, value] of Object.entries(rel)) {
    const vec = asRelationVec(value);
    if (vec) out.push([playerId, vec]);
  }
  return out;
}

/**
 * 从一批事件里长出关系与记忆 —— **纯函数**：只改传进来的 `w`，不碰 IO（id 由调用方给）。
 *
 * ## 判据顺序（T-053 后写死）
 *
 * ```
 * ① 事件必须有**真实落库 id**（正整数）—— 否则这条事件整条跳过：不记记忆，也**不改关系分**
 * ② 逐 NPC 判「值不值得记」（`classify`：档位 + 有没有 actor + 是不是在我眼前）
 * ③ 交给唯一写入口 `recordMemory()`：分层 / 去重 / 日配额 / 上界 / 排序全部在它内部裁决
 * ④ **它返回 true 才改关系分** —— 「分数只在写下记忆时变动」这条结构保证（T-028）就落在这里
 * ```
 *
 * ⚠️ 第 ① 条是 T-053 的**行为收紧**（用户 §五）：从前拿不到 id 时会写一条**没有 eventId 的**
 * 记忆；现在**不写**。理由：记忆的全部意义就是"我亲历过**那件事**"，而
 * "那件事"在数据库里没有 id ⇒ 这条记忆无法回查，等于让 PRD §24 在数据层失效。
 * 一致性由 `tests/npc-memory.test.ts` 的定向用例钉着（含"无 eventId ⇒ 记忆与关系分都不动"）。
 *
 * 返回本次写下的记忆条数（诊断与断言用；也为将来做"NPC 今天记住了几件事"的观测留口）。
 */
/**
 * ★ **T-130：这个 NPC 眼里、近一个世界日内，关于这名玩家的同一条记忆有几条**。
 *
 * 供 `RelationRule.perDay` 用：声明了"每天至多计 N 次"的规则（今天只有"寒暄"），
 * 靠这条读数把"同一天反复搭话"挡在关系分之外。
 * ⚠️ 窗口口径与 `recordMemory` 的日配额**同一条**（`m.tick > now - TICKS_PER_DAY`）。
 */
function countRecentByWhat(st: NpcState, about: string, what: string, now: number): number {
  const list = st.memory;
  if (!Array.isArray(list) || !list.length) return 0;
  let n = 0;
  for (const m of list) {
    if (m.about !== about || m.what !== what) continue;
    if (typeof m.tick === 'number' && Number.isFinite(m.tick) && m.tick > now - TICKS_PER_DAY) n++;
  }
  return n;
}

export function deriveRelations(
  w: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[]
): number {
  let added = 0;

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;

    /*
     * ★ **T-057 纵深防御**：纯展示事件不进关系与记忆。
     * 它只因为有人在看才存在，让它进关系等于"观察者决定了 NPC 记得谁"（第一红线）。
     */
    if (e.presentation === true) continue;

    /* ① 没有真实事件 id ⇒ 整条事件跳过（禁止编 eventId = 0 / world.tick / 临时序号） */
    const rawId = ids[i];
    if (typeof rawId !== 'number' || !Number.isInteger(rawId) || rawId <= 0) continue;
    const eventId = rawId;

    for (const npcId of Object.keys(w.npc)) {
      const st = w.npc[npcId];
      /* 经注册表解析（T-071）：静态表之外的人也该记得"谁对我做过什么" */
      const def = npcDefOf(w, npcId);
      if (!st || !def) continue;

      const hit = classify(e, npcId, st.loc);
      if (!hit) continue;

      /*
       * ★ **T-130：日上限**（`RelationRule.perDay`）—— 近一个世界日已经记过同一条 ⇒ 这次不算。
       * "寒暄"取 1：一天里点十次交谈也只算打过一次交道。
       * ⚠️ 判据必须在 `recordMemory` **之前**：写进去之后再判就晚了（记忆已经落下了）。
       */
      if (hit.perDay !== undefined && countRecentByWhat(st, hit.about, hit.what, w.tick) >= hit.perDay) {
        continue;
      }

      /* ②③ 唯一写入口：分层 · 去重（同刻同句 / 同事件）· 日配额 · 上界 全在它内部 */
      const wrote = recordMemory(w, npcId, {
        about: hit.about,
        what: hit.what,
        tick: w.tick,
        eventId,
        layer: hit.layer
      }, OUTCOME_KINDS.has(hit.kind) ? Number.POSITIVE_INFINITY : undefined);   /* ★ T-096：委托结果不受日配额（一桩委托只结一次，刷不了） */
      if (!wrote) continue;

      /*
       * ④ 关系与记忆**同处写**：所以"关系变了但没有由来"这种状态写不出来。
       *
       * ★ T-054：改写的从"一个数"变成"一个向量"——
       *   · `score` 仍由 `hit.delta` 累加（**T-028 的原值，一个字都没改**）；
       *   · 另外三轴各自由规则自己的 `dims` 累加；
       *   · 越界 / `NaN` 由 `normalizeRelationVec` **统一夹回**，调用方（本函数）不自己 clamp。
       */
      if (hit.delta !== 0 || Object.keys(hit.dims).length > 0) {
        const cur = relationOf(st, hit.about);
        const rel = st.relation ?? (st.relation = {});
        rel[hit.about] = normalizeRelationVec({
          familiarity: cur.familiarity + (hit.dims.familiarity ?? 0),
          trust: cur.trust + (hit.dims.trust ?? 0),
          affinity: cur.affinity + (hit.dims.affinity ?? 0),
          score: cur.score + hit.delta
        });
        markNpcChanged(w, npcId);      /* ★ PERF-P1 */
      }
      added++;
    }
  }
  return added;
}

/**
 * 玩家视角的「他对我的印象」—— **展示视图，服务端拼好**（铁律 6）。
 *
 * ⚠️ 刻意**不下发分数**，只给档位文字与最近几条由来。
 * 理由写在 T-028 的 `known_gap` 里：「玩家能看到多少」是产品决策 ——
 * 全公开会让 NPC 显得像数值面板（"面熟 3/10"），全隐藏则玩家感受不到。
 * 现在的取法是**中间偏保守**：给感觉（档位）与证据（最近两条由来），不给数字。
 * 接线点见 `game/runtime.ts` 的 `buildSnapshot`；要调口径改这一个函数即可。
 */
export interface ImpressionView {
  npcId: string;
  /** 档位文字，如「面熟」 */
  band: string;
  /** 最近的几条由来（默认 2 条，按时间倒序） */
  memories: Array<{ when: string; what: string }>;
}

/**
 * 拼一个 NPC 对某玩家的印象视图。
 *
 * `when` 用**相对说法**而不是刻数 —— "刻"是内部单位，玩家没有这个概念。
 * （与 SNAPSHOT 的其余部分同一口径：下发的是"已经拼好、只差渲染"的形状。）
 */
export function impressionView(
  w: WorldState,
  npcId: string,
  playerId: string,
  maxMemories = 2
): ImpressionView | null {
  const st = w.npc[npcId];
  if (!st) return null;
  /* ★ T-054：分档口径**一个字都没改**，只是从向量里取 `score` 那一个轴 */
  const band = relationBand(relationOf(st, playerId).score);
  const memories = (st.memory ?? [])
    .filter((m) => m.about === playerId)
    .slice(0, Math.max(0, maxMemories))
    .map((m) => {
      const ago = Math.max(0, w.tick - m.tick);
      const when = ago === 0 ? '方才' : ago < TICKS_PER_DAY ? '今日' : ago < TICKS_PER_DAY * 3 ? '这几日' : '早些时候';
      return { when, what: m.what };
    });
  return { npcId, band, memories };
}
