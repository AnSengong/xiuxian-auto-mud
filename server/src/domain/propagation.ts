/**
 * Information Propagation —— 「他知道了」 ⇒ 「他把这个消息带给了谁」（M5-C / T-055）。
 *
 * 依据：架构 §12（Information Propagation）· §9.4（Knowledge 契约）·
 * §14.1 红线（LOD 不影响演化次数）· D-057 / D-062（四层分层）·
 * 用户 2026-09-21 的 T-055 施工口径（§一 ~ §三十六）。
 *
 * ============================================================================
 * 一、四层不合并（本文件只负责第四层）
 * ============================================================================
 *
 * ```
 * Observation      「谁看见了？」             —— observation.ts（T-051）
 * Interpretation   「他实际看懂成了什么？」     —— perception.ts（T-052）
 * Knowledge        「他当前持有什么信念？」     —— facts.ts 的 NpcState.knowledge（T-050）
 * Propagation      「这个信念怎么被真实的人带到别人那里」 —— 本文件（T-055）
 * ```
 *
 * ★ 一句话记住本文件的全部内容：
 *
 * > **Information does not teleport.**
 * > **信息不瞬移** —— 它只能由**真的在同一个地点**的 NPC 带过去。
 *
 * ============================================================================
 * 二、传播的对象是 `NpcKnowledge`，**不是** `WorldFact`
 * ============================================================================
 *
 * 这是本模块最容易写错的一处，写成下面那样就全错了：
 *
 * ```
 * ✗  世界有一条事实 → 广播给所有 NPC          （那是"上帝视角"，铁律 8 / P3 明令禁止）
 * ✓  某个 NPC 手里有一条 Knowledge → 同地点的另一个 NPC 听到他那个版本
 * ```
 *
 * 所以**来源永远只有一处**：`knowledgeOf(world, sourceNpcId)`（T-050 的只读视图入口）。
 * 本文件**不 import** `evaluateFact` / `factDef()` / `data/facts.ts` ——
 * 它读不到世界真值，也就不可能"顺手把真相补给谁"（有源码守卫与变异探针钉着）。
 *
 * ⇒ 一条知识**传几手之后仍是那条知识**：`ref` 一个字节不变、`sourceEventId` 仍是
 * **原始**的那条 `world_events.id`。传播**不创造**新事实，也**绝不**给传播行为本身
 * 编一条假事件（用户 §七：要"传播行为事件"是另一个设计，本轮不混）。
 *
 * ============================================================================
 * 三、什么才算"一次可传播的接触"（v1：同地点）
 * ============================================================================
 *
 * ```
 * source 与 receiver **此刻在同一个地点** ⇒ 才可能发生一次传播机会
 * 跨地点                                  ⇒ 绝不传播（信息不会自己走）
 * ```
 *
 * 信息要跨地点，只能靠**持有它的 NPC 自己走过去**：`npc-move.ts` 让路人走动，
 * 他到了新地点之后，**下一个 tick** 才可能把这条消息说给那里的人听。
 * ⇒ 消息跨区天然带延迟，不需要任何"沿地图边扩散"的系统（那不是本项目的设计）。
 *
 * ★ **与观察者无关**（D-033 决策二 / 用户 §三）：本模块**不读**在线玩家、不读在线名单、
 * 不看"有没有人在场"。同一个 `(world seed, world state, tick)`，无论有没有人看着，
 * 传播结果**逐字节相同**。所以本文件里连 `player` 这个词（含注释）都不出现，
 * 且**不使用** `npc-lifecycle.isFrozen`（冻结 gate 的是"叙述"，不是"世界事实"）。
 *
 * ============================================================================
 * 四、挂载点：`tickClock`（逐 tick），**不挂** `persistBatch`
 * ============================================================================
 *
 * | 挂哪儿 | 它是什么 | 为什么 |
 * |---|---|---|
 * | `runtime.persistBatch` | 真实事件落库 → Observation | **不属于本层**：那是"谁看见了"（T-051） |
 * | **`world-tick.tickClock`** | 世界演化（已有 Knowledge → NPC 间社会传播） | ★ 本层。传播频率由**世界 tick** 决定 |
 *
 * ⇒ **一次 API 请求不会额外传播一次**：`tickClock` 只在世界 tick 上被调用
 * （行动路径与独立世界时钟路径各推进 1 tick 就各调用 1 次，`rest` 跨 3 tick 就 3 次）。
 * 本模块**不产出事件、不消耗随机数**，所以它对既有随机序列零扰动
 * （parity 仍 SAME：parity 世界里没有任何 Knowledge，本模块是**结构性空操作**）。
 *
 * ============================================================================
 * 五、每个地点每 tick 一条（预算），且选择必须**确定**
 * ============================================================================
 *
 * ```
 * 每 tick · 每地点 · 最多传播 1 条 Knowledge
 * ```
 *
 * 是 **per location**，不是"全世界一条"，也不是"每个 NPC 一条"。
 * 目的：防指数爆炸 / 保持可预测 / 让信息传播有时间感 / Alpha 性能。
 *
 * ## 候选三元组的全序（唯一口径，与遍历顺序无关）
 *
 * ```
 * ① location         升序（每个地点各自结算，互不占额度）
 * ② sourceNpcId      升序
 * ③ receiverNpcId    ★ T-187：**先讲给熟的** —— 对 source 的交情降序 → id 升序
 *                    （原来是纯 id 升序；T-187 把它换成"熟的优先"，见 `receiverOrderOf`）
 * ④ FactRef 规范化键  升序
 * ⑤ importance       降序（更值得说的先说）
 * ⑥ confidence       降序（更可信的先说）
 * ⑦ learnedAt        升序（先知道的先说 —— 老消息不会被新消息饿死）
 * ⑧ beliefKey        升序（最终 tie-break）
 * ```
 *
 * ⇒ **不掷骰、不 `Math.random`、不依赖 `Object.keys` 顺序、不看在线玩家**。
 * `TASKS.yaml` 的 T-055 原文提过"抽样走既有 `pickAt`"；用户 §十五 明确要求
 * "v1 如果稳定排序已经足够，优先不要引入随机" —— 本条**以用户 §十五 为准**（见 D-064 决策七）。
 *
 * ============================================================================
 * 六、五条准入判据 + 两条防回声（每一条都有定向断言）
 * ============================================================================
 *
 * | # | 判据 | 为什么 |
 * |---|---|---|
 * | 1 | 来源**真的持有**这条 Knowledge | 来源只有 `knowledgeOf()` 一个口子 |
 * | 2 | 来源的知识**没过期**（`nowTick - learnedAt < ttl`） | 忘了的事说不出来 |
 * | 3 | `confidence >= MIN_PROPAGATION_CONFIDENCE` | "我听说过，但自己都不太信，所以不继续往外讲" |
 * | 4 | `sourceType !== 'public'` | 天下皆知的事**不需要**占传播预算（T-051 已直达全体） |
 * | 5 | 必须有真实的 `sourceEventId` | `heard`/`rumor` 契约要求可追溯（不编来源） |
 * | 6 | **不传回它的直接来源** | 防 `A→B→A` 结构（用户 §十七） |
 * | 7 | receiver 手里**没有**"同来源同说法且不更弱"的一条 | 防"每 tick 原样刷新同一条"，让消息真正扩散 |
 *
 * 判据 6 只回答"**不要把这条消息再说给刚才告诉我的人**"：
 * 它用现成的 `sourceRef.kind === 'npc'`，**不另建传播 ancestry 图**。
 *
 * ============================================================================
 * 七、衰减 / importance / TTL（三条各自独立，**不互相传染**）
 * ============================================================================
 *
 * | 字段 | 规则 | 理由 |
 * |---|---|---|
 * | `confidence` | **每跳 × `PROPAGATION_DECAY`（0.6）**，且 0 ≤ v ≤ 1、恒 ≤ 来源 | 不能越传越可信（用户 §十） |
 * | `importance` | **原样沿用来源**（不衰减、不 ×0.6） | "这件事对持有者多重"不该因为多传一手而变轻（用户 §十一） |
 * | `ttl` | 新产生的 `heard`/`rumor` 取 `PROPAGATION_TTL_TICKS` | 二手消息会用完（`learnedAt + ttl` 起失效） |
 * | `perceived` | **原样沿用来源的说法** | v1 不做第二套"听说后怎么理解"（用户 §九 / §二十） |
 *
 * ★ **不给 `observed` 偷偷加短 TTL**：亲历的知识不因本模块获得寿命（用户 §十二）。
 *
 * ============================================================================
 * 七·补 ★ T-187：交情只改**两处**（落库与口吻都在别处）
 * ============================================================================
 *
 * | 改了什么 | 怎么改 | 依据 |
 * |---|---|---|
 * | 说给谁听 | `receiverOrderOf`：熟的优先（同熟按 id） | 闲话本来就在熟人圈里转 |
 * | 听者拿到多可信 | `incomingConfidenceOf`：`衰减值 × 信任系数(0.8~1.0)` | D-209：**永不超过来源** |
 * | 传成之后 | `recordTie(fam +1)` —— 只算**真写进去**的那次 | alignment：被判据 7 挡掉的不算 |
 *
 * ★ **信任系数不参与印证**：`mergeIncoming` 那一套一个字没动 —— 被折低的只是
 * "他第一次听到时有多信"，不是"这条消息值多少"（D-209 对齐 2026-10-02 第一条）。
 *
 * 于是 `observed 0.9 → heard 0.54 → rumor 0.324 → rumor 0.1944`，
 * 第 4 手起低于 `MIN_PROPAGATION_CONFIDENCE`（0.2）⇒ **链子自然停住**。
 *
 * ============================================================================
 * 八、确定性 / 边界（逐条都有断言）
 * ============================================================================
 *
 * - **无随机**：不掷骰（源码守卫 + 变异探针钉着）。
 * - **与遍历顺序无关**：NPC 一律排序后遍历；合并/淘汰的唯一规则在 `facts.ts`。
 * - **不越界**：只经 `learnKnowledge()` 写 `NpcState.knowledge` ——
 *   不写 `memory`、不动 `relation`、不改档位、不触发升格、不产出事件、不调 AI。
 * - **坏数据不扩散**：`knowledgeOf()` / `asKnowledge()` 已把非法项挡在外面。
 */

import type { FactRef, KnowledgeSource, NpcKnowledge, WorldState } from './types.ts';
import {
  factRefKey,
  isKnowledgeExpired,
  knowledgeKey,
  knowledgeOf,
  learnKnowledge,
  pruneExpiredKnowledge,
  isEngraved,
  isHearsay,
  asKnowledge
} from './facts.ts';
/* ★ T-193：NPC 作息（睡下的人不参与传话） */
import { isAsleep } from './npc-schedule.ts';
/* ★ T-187：交情（先讲给熟人听 · 按信任折可信度 · 传成了更熟一点） */
import {
  TIE_FAM_PER_TALK, receiverOrderOf, recordTie, trustFactorOf
} from './npc-ties.ts';

/* ============================================================================
 * 一、常量 —— **只写在这里一处**（不许在别处再抄一个 0.6 / 0.2 / 24）
 * ========================================================================== */

/**
 * **每跳的置信衰减**（架构 §12.1「每跳 ×0.6」）。
 *
 * `heard` 的 0.7 / `rumor` 的 0.4 是**另外两条渠道的基线**（"同地点的 Talk / Say
 * 点名到他 / 他人主动告知"，架构 §12.1），**不是** NPC→NPC 转述这条链；
 * 本轮走的是用户 §十 逐字给出的那条算术：`0.9 → 0.54 → 0.324 → …`
 * （见 D-064 决策二）。
 */
export const PROPAGATION_DECAY = 0.6;

/**
 * **低于它就"不再往外讲"**（用户 §十三）。
 *
 * 0.2 的来历：`0.9 → 0.54 → 0.324 → 0.1944`，第 4 手首次跌破 0.2 ⇒
 * 一条亲历消息在链子上最多走 **3 跳**（`observed → heard → rumor → rumor`）。
 * 知识**仍留在持有者心里**（只是不再传播）—— 这不是"忘"，是"不信，所以不传"。
 */
export const MIN_PROPAGATION_CONFIDENCE = 0.2;

/**
 * 新产生的 `heard` / `rumor` 的寿命（世界刻）。
 *
 * 取 24（= 2 个世界日）的理由与 `TRANSIENT_TTL_TICKS` 同一个量级：
 * 足以让一条二手消息被带到隔壁再传一手（NPC 走动是每次世界演化一次的），
 * 又不至于让十手之前的传闻在三天后仍然占着内存。
 *
 * ★ 它**只**加在传播产生的那两条上；`observed` / `canon` 类知识一个字节都不动。
 */
export const PROPAGATION_TTL_TICKS = 24;

/* ================= ★ T-186 / D-209：淡忘取代「ttl 到期整条删除」（AnSen 2026-10-02 同意推荐值） =================
 * 新传出去的消息**不再带 ttl**（上面那个常量只留给旧档里已经带了 ttl 的条目照旧到期）。
 * 改为逢世界日界结算一次淡忘：
 *   · 二手（heard / rumor / inferred）：每 KNOWLEDGE_FADE_TICKS 刻没被新来源印证 ⇒ 可信度 −FADE_STEP；
 *     跌到 PAST_FLOOR 及以下 ⇒ past（不删，只是不再影响决定）。3 个不同来源说过的 ⇒ 不淡忘；
 *   · 世界日常琐事（出处 world_daily、重要度 < DAILY_KEEP_IMPORTANCE；天下皆知的与亲眼看见的都算）：
 *     过 PUBLIC_DAILY_PAST_TICKS 刻 ⇒ past（它本来就在传闻页里，NPC 不必一直揣着）。机缘这类大事（≥ 0.7）一直记着；
 *   · 亲历（observed）与开局常识（world_seed / core_causal 等）：不淡忘。
 * 世界钟只在有人在线时走 ⇒ 空服冻结时也不淡忘（世界停了，记忆也停）。
 * 速度：二手消息（0.54）约 36 个世界日 ≈ 在线 18 小时淡成 past；三手（0.324）约 12 个世界日 ≈ 6 小时。 */

/** 多久结算一次（世界日界） */
export const KNOWLEDGE_FADE_CHECK_TICKS = 12;
/** 二手消息每这么多刻没被印证，就淡一档（12 个世界日 ≈ 在线 6 小时） */
export const KNOWLEDGE_FADE_TICKS = 144;
/** 淡一档减多少可信度 */
export const FADE_STEP = 0.08;
/** 可信度跌到它及以下 ⇒ past */
export const PAST_FLOOR = 0.3;
/** 世界日常琐事过多久转 past（7 个世界日） */
export const PUBLIC_DAILY_PAST_TICKS = 84;
/** 重要度到这一档的世界日事件（epic：机缘、大事）不随日常淡去 */
export const DAILY_KEEP_IMPORTANCE = 0.7;

/**
 * 可以进入传播候选的 `sourceType`（闭集）。
 *
 * `public` **刻意不在**里面：天下皆知的事 T-051 已经让每个 NPC 直接拿到了，
 * 再占传播预算等于白烧一条额度（用户 §十九）。
 * `inferred` 在里面：它是"从别的知识推出来的"，属于二手认知，转述时降为 `rumor`。
 */
export const PROPAGATION_SOURCE_TYPES: readonly KnowledgeSource[] = ['observed', 'heard', 'rumor', 'inferred'];

/* ============================================================================
 * 二、一次传播的产出与诊断
 * ========================================================================== */

/** 一次真实发生的传播（诊断 / 测试 / 性能基线用；它**不是**事件，不落库） */
export interface PropagationHit {
  /** 在哪儿发生的（也是 receiver 的 `learnedLoc`） */
  loc: string;
  sourceNpcId: string;
  receiverNpcId: string;
  /** 传播的**同一条**事实引用（`ref` 不因传播而改变） */
  ref: FactRef;
  /** receiver 拿到的那一档（`heard` / `rumor`；**不是**来源那一档） */
  sourceType: KnowledgeSource;
  /** receiver 拿到的置信（= 来源 × 0.6） */
  confidence: number;
  /** 原样沿用来源 */
  importance: number;
  /** 仍然是**原始**那条 `world_events.id` */
  sourceEventId: number;
}

/** 一次 `propagateKnowledge()` 的战报（纯诊断，不参与任何判定） */
export interface PropagationReport {
  /** 结算过的地方数（= 至少有 2 个 NPC 的地点；一个人传不了） */
  locations: number;
  /** 评估过的候选三元组数（性能基线用） */
  candidates: number;
  /** 实际传播了几条（= `hits.length`；每地点恒 ≤ 1） */
  propagated: number;
  /** 清掉了几条到期的知识（TTL 维护，不属于传播预算） */
  pruned: number;
  /**
   * ★ **PERF-P1**：被 TTL 维护改了 `knowledge` 的那些 NPC。
   *
   * 为什么要交出来：TTL 维护是**直接**改 `st.knowledge` 的（不走 `learnKnowledge`），
   * 所以"谁忘了"这件事只有这里知道。持久化层必须把它记账，否则会出现
   * "内存里他已经忘了，重启后那几条又回来了"。
   *
   * ⚠️ 记账落在**编排层**（`world-tick.tickClock`），不在本文件 —— 本文件有一条
   * "代码里连 `persistence` 这个词都不许出现"的结构守卫（`tests/propagation.test.ts`：
   * 传播与 NPC 档位无关）。所以这里只**如实报出 id**，不 import 持久化账本。
   */
  prunedNpcIds: string[];
  hits: PropagationHit[];
}

/* ============================================================================
 * 三、判据（导出是为了定向单测；业务侧只该调 `propagateKnowledge`）
 * ========================================================================== */

/**
 * **receiver 会拿到哪一档来源**（用户 §六 的演化规则，唯一实现）。
 *
 * ```
 * observed / public ⇒ heard    第一手（亲眼 / 天下皆知）经一次转述 ⇒ 听说
 * heard / rumor / inferred ⇒ rumor   已经不是第一手了 ⇒ 二手
 * ```
 *
 * ★ 两条禁令：① 不许让 `heard` 永远保持 `observed`（那会让二手来源伪装成亲历）；
 * ② 不许让 `rumor` 升回 `heard`（不能越传越"一手"）。
 */
export function recipientSourceTypeOf(sourceType: KnowledgeSource): KnowledgeSource {
  return sourceType === 'observed' || sourceType === 'public' ? 'heard' : 'rumor';
}

/**
 * 这条 Knowledge **能不能被拿出去说**。
 *
 * 逐条对应文件头 §六 的判据 2 / 3 / 4 / 5（判据 1 由"来源只有 `knowledgeOf()` 一个口子"保证）。
 */
export function isPropagationCandidate(k: NpcKnowledge, nowTick: number): boolean {
  if(k.origin?.source==='pledge_arrival')return false;
  /* ★ T-092：没有合法出处（旧知识）⇒ 不传（D-115 §3）。来源本来只经 `knowledgeOf()`
     取（它已滤掉旧知识），这里再挡一次是纵深防御：判据写在"能不能说"这一处最直白。 */
  if (k.origin === undefined) return false;
  /* ★ T-186：已经淡了的说不出来 */
  if (k.state === 'past') return false;
  /* ④ public 不占普通传播预算（T-051 已直达全体） */
  if (!PROPAGATION_SOURCE_TYPES.includes(k.sourceType)) return false;
  /* ② 忘了的事说不出来 */
  if (isKnowledgeExpired(k, nowTick)) return false;
  /* ③ 我自己都不太信，就不往外讲 */
  if (!(k.confidence >= MIN_PROPAGATION_CONFIDENCE)) return false;
  /* ⑤ `heard` / `rumor` 的契约要求可追溯：没有真实来源事件就不许转述 */
  if (typeof k.sourceEventId !== 'number' || !Number.isInteger(k.sourceEventId) || k.sourceEventId <= 0) {
    return false;
  }
  return true;
}

/**
 * 判据 6：**不把一条消息再说给刚才告诉我的人**（用户 §十七 的最小防回声）。
 *
 * 只读现成的 `sourceRef`，**不另建传播图**：`sourceRef.kind === 'npc'` 时它的 `id`
 * 就是"我直接从这里听来的"。所以 `A → B` 之后 `B → A` 会被这一条挡住。
 */
export function echoesBackToSource(k: NpcKnowledge, receiverNpcId: string): boolean {
  return k.sourceRef.kind === 'npc' && k.sourceRef.id === receiverNpcId;
}

/**
 * TTL 维护：把**已经到期**的知识从世界里清掉（架构 §12.2「到期即忘」）。
 *
 * - 边界复用 T-050 的 `isKnowledgeExpired`（`nowTick - learnedAt >= ttl` 起含该刻失效），
 *   **不另立一套口径**；
 * - 清空 ⇒ **删掉 `knowledge` 字段**（而不是留一个空数组）：`undefined` 才是"他什么都没学到"，
 *   `[]` 会把它变成"学过但为空"（与 `world-repo` 的往返纪律同一条）；
 * - 返回清掉的条数（诊断）。
 *
 * ⚠️ 它**不是**"传播"：不占每地点每 tick 的额度，也不改变任何 `observed` 知识的寿命。
 */
export function pruneExpiredKnowledgeInWorld(
  world: WorldState,
  nowTick: number = world.tick,
  /**
   * ★ PERF-P1：被改动过的 NPC id 收集到这里（可选，缺省不收集）。
   * 顺序与 `Object.keys(world.npc)` 一致，调用方（编排层）据此记账。
   */
  changedOut: string[] = []
): number {
  let removed = 0;
  for (const id of Object.keys(world.npc)) {
    const st = world.npc[id];
    if (!st || !Array.isArray(st.knowledge) || !st.knowledge.length) continue;
    /* ★ T-092：旧知识（无 origin）在迁移前**冻结** —— TTL 维护不删它（D-115 §3），
       否则 T-093 的迁移会拿到一份已被悄悄改过的存量。 */
    const kept = st.knowledge.filter((k) => k.origin === undefined || !isKnowledgeExpired(k, nowTick));
    if (kept.length === st.knowledge.length) continue;
    removed += st.knowledge.length - kept.length;
    if (kept.length) st.knowledge = kept;
    else delete st.knowledge;
    changedOut.push(id);                       /* ★ PERF-P1：他"忘了" ⇒ 那一行必须落盘 */
  }
  return removed;
}

/**
 * ★ **T-186 / D-209：淡忘结算**（逢世界日界一次；纯规则、不掷随机数）。
 *
 * 只改 `confidence` / `state` / `freshAt`，**不删任何一条**（删除只剩容量淘汰，且已淡的先走）。
 * 旧知识（无 origin）冻结不动（D-115 §3）。返回这一轮淡了几条（诊断）。
 */
export function fadeKnowledgeInWorld(
  world: WorldState,
  nowTick: number = world.tick,
  changedOut: string[] = []
): number {
  let faded = 0;
  for (const id of Object.keys(world.npc)) {
    const st = world.npc[id];
    if (!st || !Array.isArray(st.knowledge) || !st.knowledge.length) continue;
    let touched = false;
    const next = st.knowledge.map((k) => {
      if (k.origin === undefined || k.state === 'past') return k;
      if (isHearsay(k) && !isEngraved(k)) {
        const anchor = k.freshAt ?? k.learnedAt;
        if (nowTick - anchor < KNOWLEDGE_FADE_TICKS) return k;
        const confidence = Math.max(0, round4(k.confidence - FADE_STEP));
        touched = true; faded++;
        return confidence <= PAST_FLOOR + 1e-9
          ? { ...k, confidence, freshAt: nowTick, state: 'past' as const }
          : { ...k, confidence, freshAt: nowTick };
      }
      if ((k.sourceType === 'public' || k.sourceType === 'observed') && k.origin.source === 'world_daily'
        && k.importance < DAILY_KEEP_IMPORTANCE && nowTick - k.learnedAt >= PUBLIC_DAILY_PAST_TICKS) {
        touched = true; faded++;
        return { ...k, state: 'past' as const };
      }
      return k;
    });
    if (!touched) continue;
    st.knowledge = next;
    if (!changedOut.includes(id)) changedOut.push(id);
  }
  return faded;
}

/* ============================================================================
 * 四、内部工具
 * ========================================================================== */

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 与 `facts.ts` 的 `beliefKey` 同一个形状（那里不导出，这里不再造第二套语义） */
function beliefKey(k: NpcKnowledge): string {
  return knowledgeKey(k) + '|' + k.perceived;
}

/** 候选知识的全序（文件头 §五 的 ④~⑧）；纯函数、与数组顺序无关 */
function cmpCandidate(a: NpcKnowledge, b: NpcKnowledge): number {
  return cmpStr(factRefKey(a.ref), factRefKey(b.ref))
    || b.importance - a.importance
    || b.confidence - a.confidence
    || a.learnedAt - b.learnedAt
    || cmpStr(beliefKey(a), beliefKey(b));
}

/** 置信保留 4 位小数：可读、可断言、逐字节稳定（与 `observation.importanceOf` 同一条纪律） */
function round4(v: number): number {
  const r = Math.round(v * 10000) / 10000;
  return Math.max(0, Math.min(1, r));
}

/**
 * ★ **T-187：听者拿到这条消息时的可信度**（唯一口径，判据 7 与落库都读它）。
 *
 * 顺序写死：**先按跳数衰减，再按「听者有多信说者」打折**
 * ```
 * confidence = 来源 × PROPAGATION_DECAY × 信任系数(0.8~1.0)
 * ```
 *
 * 两条边界（都来自 D-209）：
 *  - **永不超过来源**（信任系数 ≤ 1）⇒ 消息不会越传越可信；
 *  - 信任系数**只折减首次可信度**，不改印证规则（`mergeIncoming` 那一套一个字没动）。
 */
export function incomingConfidenceOf(
  world: WorldState,
  receiverId: string,
  sourceId: string,
  k: NpcKnowledge
): number {
  return confidenceWithTrust(k, trustFactorOf(world, receiverId, sourceId));
}

/** 同一候选对内可复用信任系数；乘法顺序与最终四位舍入保持唯一口径。 */
function confidenceWithTrust(k: NpcKnowledge, trust: number): number {
  return round4(k.confidence * PROPAGATION_DECAY * trust);
}

/**
 * 来源此刻**能说出口**的知识（已按全序 ④~⑧ 排好）。
 *
 * ★ 读的是 `knowledgeOf()` —— **只读视图、唯一口子**。本函数拿不到
 * `FactRegistry` / `evaluateFact` / 别的 NPC 的知识，所以"来源自己不知道的事"
 * 在结构上不可能被说出来。
 */
export function speakableKnowledgeOf(world: WorldState, npcId: string, nowTick: number): NpcKnowledge[] {
  const out: NpcKnowledge[] = [];
  for (const k of knowledgeOf(world, npcId)) {
    if (isPropagationCandidate(k, nowTick)) out.push(k as NpcKnowledge);
  }
  out.sort(cmpCandidate);
  return out;
}

/**
 * receiver **会以哪个键**存下这条消息。
 *
 * ★ 判据 7 必须按**这个**键查，而不是按来源自己那条的 `knowledgeKey`：
 * 来源那条的 `sourceRef` 是 `self`（亲历）或"上一个人"，而 receiver 存下来时
 * `sourceRef` 会写成 `{kind:'npc', id: 来源}`。用错键的表现是：
 * A 每 tick 都把同一条**重新讲给 B 一遍**（B 那条被原地刷新，`learnedAt` 一直漂）
 * —— 正是用户 §十七 点名的"永不消失的 ping-pong"。这一条是那次实测的修正。
 */
function incomingKey(k: NpcKnowledge, sourceNpcId: string): string {
  return factRefKey(k.ref) + '|npc:' + sourceNpcId;
}

/**
 * receiver 手里**按"谁会以什么键存"**归集的置信上限：`incomingKey → max(confidence)`。
 *
 * 判据 7 的判据表。一次结算里每个 receiver 只建一遍（`O(K)`），
 * 于是内层候选循环是 `O(1)` 查表 —— 这是 500 NPC 时不做 `O(N³)` 的关键。
 */
function heldConfidenceIndex(world: WorldState, npcId: string): Map<string, number> {
  const idx = new Map<string, number>();
  const put = (key: string, v: number): void => {
    const prev = idx.get(key);
    if (prev === undefined || v > prev) idx.set(key, v);
  };
  /* ★ T-186：读**原始**列表（含已淡的）—— 亲见 / 天下皆知的事哪怕已经淡了，也算「知道」，旧闻不再被别人讲回来；
     二手消息淡了之后**不**进这张表 ⇒ 别人再提起，他会想起来（印证后醒过来）。旧知识（无 origin）仍不进。 */
  for (const raw of world.npc[npcId]?.knowledge ?? []) {
    const k = asKnowledge(raw, { requireOrigin: true });
    if (!k) continue;
    /* 亲眼见过（或天下皆知）的事 ⇒ 别人怎么说都不必再听（`|*` 通配，置信 1 必然挡住） */
    if ((k.sourceType === 'observed' && k.sourceRef.kind === 'self') || k.sourceType === 'public') {
      put(factRefKey(k.ref) + '|*', 1);
      continue;
    }
    if (k.state === 'past') continue;
    if (k.sourceRef.kind !== 'npc' || typeof k.sourceRef.id !== 'string' || k.sourceRef.id === '') continue;
    put(factRefKey(k.ref) + '|npc:' + k.sourceRef.id, k.confidence);
    /* ★ T-186：同一个说法已经从这些人那里听过（印证并进了这一条）⇒ 他们再来讲也不算新信息 */
    for (const from of k.heardFrom ?? []) put(factRefKey(k.ref) + '|npc:' + from, k.confidence);
  }
  return idx;
}

/** 同地点的人按 `npcId` **升序**（遍历顺序不得影响结果） */
function npcIdsByLocation(world: WorldState): Map<string, string[]> {
  const byLoc = new Map<string, string[]>();
  for (const id of Object.keys(world.npc).sort()) {
    const st = world.npc[id];
    if (!st) continue;
    if (isAsleep(world, id)) continue;            /* ★ T-193：睡下的人不说也不听 */
    const loc = st.loc;
    if (typeof loc !== 'string' || loc === '') continue;
    const bucket = byLoc.get(loc);
    if (bucket) bucket.push(id);
    else byLoc.set(loc, [id]);
  }
  return byLoc;
}

/* ============================================================================
 * 五、唯一入口
 * ========================================================================== */

/**
 * **T-055 唯一入口**：推进一个 tick 的信息传播（纯函数：只改传进来的 `world`，不碰 IO）。
 *
 * 流程（固定顺序，两步各自独立）：
 *
 * ```
 * ① TTL 维护：清掉到期的知识（不占传播额度）
 * ② 逐地点结算：每地点**至多 1 条**传播（取全序最小的那个合法三元组）
 * ```
 *
 * 它**不产出事件、不消耗随机数、不读在线玩家**。返回值只是战报。
 */
export function propagateKnowledge(world: WorldState): PropagationReport {
  const nowTick = typeof world.tick === 'number' && Number.isFinite(world.tick) ? world.tick : 0;
  /* ★ PERF-P1：把"谁因为 TTL 忘了东西"一并带出去（编排层据此记账） */
  const prunedNpcIds: string[] = [];
  const pruned = pruneExpiredKnowledgeInWorld(world, nowTick, prunedNpcIds);
  /* ★ T-186：逢世界日界结算淡忘（改动过的人同样经 prunedNpcIds 交回编排层记账） */
  if (nowTick > 0 && nowTick % KNOWLEDGE_FADE_CHECK_TICKS === 0) fadeKnowledgeInWorld(world, nowTick, prunedNpcIds);

  const byLoc = npcIdsByLocation(world);
  /* 地点升序 —— 额度是 per location，顺序只影响可复现性，不影响"各地点都能各传一条" */
  const locs = [...byLoc.keys()].sort();

  let candidates = 0;
  let locations = 0;
  const hits: PropagationHit[] = [];

  for (const loc of locs) {
    const ids = byLoc.get(loc)!;
    if (ids.length < 2) continue;                 /* 一个人传不了 */
    locations++;

    const held = new Map<string, Map<string, number>>();
    for (const r of ids) held.set(r, heldConfidenceIndex(world, r));

    /* source 升序 → receiver 升序 → 候选知识已按 ④~⑧ 排序
       ⇒ 第一个通过全部判据的三元组就是"全序最小"那一条 */
    let declared: { sourceNpcId: string; receiverNpcId: string; knowledge: NpcKnowledge } | null = null;

    for (const sourceNpcId of ids) {
      const speakable = speakableKnowledgeOf(world, sourceNpcId, nowTick);
      if (!speakable.length) continue;
      /* LW-PROP-OPT-01：键与可信度上界只依赖来源知识，不随听者变化。
         trustFactorOf ≤ 1，round4 单调 ⇒ 已持有值 ≥ 上界时无需再解析人格/信任。
         仍逐个计候选、保持原全序及来源专用键优先于通配键的语义。 */
      const prepared = speakable.map(k => ({
        k, key: incomingKey(k, sourceNpcId), wildcard: factRefKey(k.ref) + '|*',
        upper: confidenceWithTrust(k, 1)
      }));

      /* ★ T-187：先讲给**熟的**听（同熟按 id 升序 ⇒ 确定性；`receiverOrderOf` 已排除自己） */
      for (const receiverNpcId of receiverOrderOf(world, sourceNpcId, ids)) {
        const idx = held.get(receiverNpcId)!;
        let picked: NpcKnowledge | null = null;
        /* 只活到这一对候选扫描结束；成功落知识/关系后不跨地点或 tick 复用。 */
        let trust: number | undefined;

        for (const { k, key, wildcard, upper } of prepared) {
          candidates++;
          if (echoesBackToSource(k, receiverNpcId)) continue;   /* 判据 6：不回传给直接来源 */
          const existing = idx.get(key) ?? idx.get(wildcard);
          /* ★ T-187：与落库同一个口径（含信任折减），否则"判据说不新、却写了一条更低的" */
          if (existing !== undefined) {
            if (existing >= upper) continue;
            trust ??= trustFactorOf(world, receiverNpcId, sourceNpcId);
            if (existing >= confidenceWithTrust(k, trust)) continue; /* 判据 7：没有新信息，不刷新 */
          }
          picked = k;
          break;
        }

        if (picked) { declared = { sourceNpcId, receiverNpcId, knowledge: picked }; break; }
      }
      if (declared) break;
    }

    if (!declared) continue;
    const hit = hitOf(world, loc, declared.sourceNpcId, declared.receiverNpcId, declared.knowledge);
    if (applyPropagation(world, hit, declared.knowledge, nowTick)) {
      /* ★ T-187：真传成了（写进对方的知识）⇒ 这两人互相更熟一点。
         被任何判据挡掉的**不算** —— "没能说上话"不产生交情。 */
      recordTie(world, declared.sourceNpcId, declared.receiverNpcId, { fam: TIE_FAM_PER_TALK }, nowTick);
      hits.push(hit);
    }
  }

  return { locations, candidates, propagated: hits.length, pruned, prunedNpcIds, hits };
}

/** 由"被选中的那条来源知识"构造战报项（**不改写**来源的任何取值，只做映射） */
function hitOf(
  world: WorldState,
  loc: string,
  sourceNpcId: string,
  receiverNpcId: string,
  k: NpcKnowledge
): PropagationHit {
  return {
    loc,
    sourceNpcId,
    receiverNpcId,
    ref: { ...k.ref },
    sourceType: recipientSourceTypeOf(k.sourceType),
    /* ★ T-187：跳数衰减 × 信任折减（与判据 7 同一个 `incomingConfidenceOf`） */
    confidence: incomingConfidenceOf(world, receiverNpcId, sourceNpcId, k),
    importance: k.importance,
    sourceEventId: k.sourceEventId as number      /* 判据 5 已保证是正整数 */
  };
}

/**
 * 落一条传播结果 —— 走 `learnKnowledge()`（T-050 的**唯一**知识写入口）。
 *
 * 它只碰 `NpcState.knowledge` 一个字段：不产出事件、不写 memory、不动 relation、
 * 不改档位、不触发升格。
 */
function applyPropagation(
  world: WorldState,
  hit: PropagationHit,
  source: NpcKnowledge,
  nowTick: number
): boolean {
  return learnKnowledge(world, hit.receiverNpcId, {
    ref: { ...hit.ref },
    /* v1 **原样搬运**来源的说法：不做第二套"听说后怎么理解"（用户 §九 / §二十） */
    perceived: source.perceived,
    confidence: hit.confidence,
    /* importance 原样沿用来源（用户 §十一） */
    importance: hit.importance,
    sourceType: hit.sourceType,
    /* 来源指向**直接**告诉他的那个 NPC：回答"你从谁那儿听来的"（用户 §六） */
    sourceRef: { kind: 'npc', id: hit.sourceNpcId },
    sourceEventId: hit.sourceEventId,
    learnedAt: nowTick,
    /* 在哪知道的 = **实际传播发生的地点**（用户 §十二 / T-051 的 learnedLoc 语义） */
    learnedLoc: hit.loc,
    /* ★ T-186：不再带 ttl —— 二手消息改为按世界日慢慢淡忘（见 fadeKnowledgeInWorld），不再整条到期删除 */
    /* ★ T-092：出处原样随行（`aboutPlayer` 也跟着走 —— 听来的事迹仍只对本人可见） */
    ...(source.origin !== undefined ? { origin: { ...source.origin } } : {}),
    /* ★ T-095：话题原样随行（"他听说山里出了东西"与"他亲眼见到"是同一类话题） */
    ...(source.topic !== undefined ? { topic: source.topic } : {})
  });
}
