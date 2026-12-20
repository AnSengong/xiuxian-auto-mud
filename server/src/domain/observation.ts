/**
 * Observation —— 「世界发生了什么」 → 「谁真的看到了」（M5-C / T-051）。
 *
 * 依据：架构 §11 / §12.1 / §4.2 · D-057（Knowledge 契约）· D-058（parity 口径）·
 * 用户 2026-09-20 的 T-051 口径。
 *
 * ## 这个模块回答的**唯一**问题
 *
 * > **他有没有看到这件事？**
 *
 * 它**不**回答"他看懂成了什么" —— 那是 T-052（理解能力）的产出。本模块构造出的
 * `perceived` 就是**事件原文**（规则层已经写好的那一句），一个字节都不改写、不解析、不猜；
 * 随后**立刻**把这条 base 交给唯一的理解原语 `interpretObservation()`（T-052），
 * 由那个模块决定"这一个 NPC 把它看懂成了什么"，本模块不再插手。
 * **两段分开**，正是"看到了"与"看懂了"分开落地的形式。
 *
 * ★ **Observation eligibility ≠ Interpretation capability**（用户 §一）：
 * 资格判定（`witnessRoleOf`）与理解能力**毫无关系** —— 看不懂的人照样形成知识，
 * 只是那条知识的 `perceived` 更粗。绝不因为"他看不懂"就判他"没观察到"。
 *
 * ## 它挂在哪儿（为什么必须是那里）
 *
 * `runtime.persistBatch()` 里、`appendEventsWithIds()` **之后**。
 * 唯一的理由：`FactRef{kind:'event', id}` 里的 id 必须是**真实落库的 `world_events.id`**，
 * 而"事件"与"它们的 id"同时在手的那一刻只有那一行之后（同 T-026 传闻 / T-028 关系）。
 * ⇒ **绝不**给尚未落库的事件编一个 id（编出来的来源 = 让"可追溯"这句话在数据层失效）。
 * 拿不到真实 id 的事件，本模块**直接跳过**（`ids[i]` 不是正整数 ⇒ `continue`）。
 *
 * ## 三条硬边界（各有定向断言钉着）
 *
 * 1. **世界发生了 ≠ 所有 NPC 都知道了。**
 *    在场 / 被点名 / 天下皆知 —— 三者之一才可能形成知识（见 `witnessRoleOf`）。
 * 2. **不传播。** A 在破庙看见了，酒馆里的 B 这一轮**不会**知道；
 *    "A 以后走到酒馆说给 B 听"归 T-055（Information Propagation）。
 * 3. **不写别的字段。** 只经 `learnKnowledge()` 碰 `NpcState.knowledge` 一个字段 ——
 *    不写 `memory`、不动 `relation`、不改 `persistence`、不产出事件、不掷随机数、不碰 IO。
 *
 * ## 判据只用**结构化字段**（`audience` / `loc` / `npcId` / `targetType` / `targetId` / `t`）
 *
 * 不匹配文案 —— 与 T-025（世界变量）/ T-028（关系与记忆）同一条纪律：
 * 文案随时会改，拿它当判据，改一次就静默失效。`text` 在本模块里**只有一个用途**：
 * 作为 `perceived` 的初值（原样搬运），以及"空文本不值得记"的判空。
 *
 * ## 确定性的两条要求（用户 §八）
 *
 * - **与玩家无关**：本模块不读玩家对象、不读在线名单 —— "有没有人在看"不改变 NPC 学到什么。
 *   （"玩家"这个概念的英文标识符在本文件里**一次都不出现**，由结构性守卫钉着 ——
 *     同 T-050 对 `evaluateFact` 收几个参数的做法。）
 * - **与遍历顺序无关**：NPC 一律**排序后**遍历；合并 / 淘汰的唯一规则在 `facts.ts`
 *   （`recordKnowledge` 按 `(FactRef, sourceRef)` 合并，`capKnowledge` 按规范化键排序），
 *   所以"换个顺序遍历"不会得到另一份知识。
 */
import { parsePledgeArrival } from './pledge-state.ts';
import type {
  EventKind, FactRef, GameEvent, KnowledgeOrigin, KnowledgeOriginSource, KnowledgeSource,
  KnowledgeSourceRef, NpcKnowledge, WorldState
} from './types.ts';
import { KNOWLEDGE_ORIGIN_SOURCES, resolveAudience } from './types.ts';
import {deliveryNpcEligible} from './event-delivery.ts';
/* ★ 唯一的知识写入口（T-050）。本模块**只**经它写 —— 不自己碰 `NpcState.knowledge`。 */
import { learnKnowledge } from './facts.ts';
/* ★ T-187：交情的唯一写入口（同场经历一件事 ⇒ 在场的人彼此更熟一点） */
import { TIE_FAM_PER_WITNESS, TIE_WITNESS_MAX, recordTie } from './npc-ties.ts';
/* ★ T-052：唯一的理解原语（Interpretation）。本模块**只**经它把"看见了"变成"看懂成什么" ——
   不在本文件里另写一套解释规则（Observation 一套 / Talk 一套 / Propagation 又一套，
   迟早三份漂移）。它只改 `perceived` 一个字段，provenance 一个字节都不动。 */
import { interpretObservation } from './perception.ts';

/* ============================================================================
 * 一、可信度基线（架构 §12.1 的取值，写死在这儿以免两处漂移）
 * ========================================================================== */

/** `observed` 的 confidence 基线（架构 §12.1：事件发生时他在现场 / 被点名） */
export const OBSERVED_CONFIDENCE = 0.9;
/** `public` 的 confidence 基线（架构 §12.1：world 级事件，天下皆知） */
export const PUBLIC_CONFIDENCE = 0.8;

/* ============================================================================
 * 二、importance —— **规则赋档**（不是 AI 一句话，也不是"理解能力"）
 * ========================================================================== */

/**
 * 事件档位 → 基础重要度。
 *
 * ⚠️ 这张表回答的是**「这档事值得记多少」**，不是"他看懂了多少"。
 * 所以它只看 `e.t`（结构化字段），不看文本、不看身份 —— 后者归 T-052。
 *
 * 类型是 `Record<EventKind, number>` 而不是 `Partial<...>`：`EVENT_KINDS` 一加新档位，
 * 这里**编译期就会报缺**（而不是运行期静默落到默认值）。这正是"档位是闭集"该有的样子。
 */
export const IMPORTANCE_BY_KIND: Record<EventKind, number> = {
  unit_died: 0.70,     /* 死人是世界级的事 */
  epic: 0.70,          /* 重头戏 */
  combat: 0.60,
  combat_start: 0.60,
  learn: 0.50,         /* 习得功法 */
  combat_hit: 0.45,
  damage: 0.45,
  bad: 0.40,
  good: 0.30,
  sys: 0.30,
  equip: 0.20,
  explore: 0.20,
  say: 0.20,
  chat: 0.15,
  move: 0.10,
  join: 0.10,
  leave: 0.10
};

/** 没登记过的档位（理论上不该有 —— `Record<EventKind, number>` 已强制全覆盖）时的兜底 */
export const DEFAULT_IMPORTANCE = 0.20;

/** 见证角色 —— 「他是怎么知道的」 */
export type WitnessRole = 'directed' | 'witness' | 'public';

/**
 * 角色 → 重要度加成。
 *
 * ★ 为什么重要度要随**角色**变（而不是所有目击者同一个值）：
 * "这件事跟我有多大关系"本身就是**结构化**信息 —— 被点名的人（这事就发生在他身上）
 * 当然比"恰好路过"的人更该记住；而"天下皆知"那一档离得最远。
 * 这就是 TASKS.yaml 的 T-051 验收原文「同一事件三类 NPC 的 importance 各不相同」
 * 的落法 —— 用的是"他与事件的关系"，**不是**"他能不能看懂"。
 */
export const ROLE_IMPORTANCE_BONUS: Record<WitnessRole, number> = {
  directed: 0.20,
  witness: 0.10,
  public: 0.00
};

/** 算一条知识的重要度：`基础档位 + 角色加成`，夹到 [0,1] 并保留两位小数（序列化稳定） */
export function importanceOf(kind: EventKind, role: WitnessRole): number {
  const base = IMPORTANCE_BY_KIND[kind] ?? DEFAULT_IMPORTANCE;
  const v = base + ROLE_IMPORTANCE_BONUS[role];
  return Math.max(0, Math.min(1, Math.round(v * 100) / 100));
}

/* ============================================================================
 * 三、判据：谁有资格观察这条事件
 * ========================================================================== */

/** 事件是否**点名**到这个 NPC：`npcId` 命中，或（对谁说）`targetType='npc'` 且 `targetId` 命中 */
function namedBy(e: GameEvent, npcId: string): boolean {
  if (e.npcId !== undefined && e.npcId === npcId) return true;
  return e.targetType === 'npc' && e.targetId !== undefined && e.targetId === npcId;
}

/**
 * 判"这个 NPC 有没有资格观察这条事件"，并给出**角色**。返回 `null` = 没资格（不写知识）。
 *
 * ```
 * directed  事件点名到他（e.npcId / targetId+targetType='npc'）
 * witness   事件有 loc，且他在那儿（st.loc === e.loc）—— 架构 §12.1 的 observed 判据
 * public    事件是 world 级（天下皆知）—— 无需在场即可达
 * ```
 *
 * ## 三条 audience 口径（用户 2026-09-20 拍板，写死在这里）
 *
 * | audience | 谁可以观察 | 为什么 |
 * |---|---|---|
 * | `self`  | **只有被明确点名的 NPC** | self 是"别的玩家看不到"，而 NPC 本人从来不是"别的玩家"（T-028 已定的口径） |
 * | `scene` | 被点名的人 ∪ **事件地点实际在场的人** | 现场的事，现场的人看得见 |
 * | `world` | **全体**（点名的 `directed` / 在场的 `witness` / 其余 `public`） | 天下皆知 —— 但**仍走这一条**正式路径，不是"所有秘密瞬间全世界都知道" |
 *
 * ## 两个保守处（宁可不写，也不猜）
 *
 * - `scene` 而事件**没有 loc** ⇒ 谁都"不在现场"（无法确定 witness）⇒ 只有被点名的人能观察；
 *   若连点名也没有，则**一条都不写**。
 * - 其余组合（例如 `self` 且没人被点名）⇒ 一律没资格。
 */
export function witnessRoleOf(e: GameEvent, npcId: string, npcLoc: string): WitnessRole | null {
  if(!deliveryNpcEligible(e,npcId))return null;
  if(e.knowledgeSource==='pledge_arrival')return resolveAudience(e)==='scene'&&!!parsePledgeArrival(e.pledgeArrival)
    &&e.loc===e.pledgeArrival!.destinationId&&e.presentAtEmission?.includes(npcId)?'witness':null;
  const directed = namedBy(e, npcId);
  const aud = resolveAudience(e);

  /* 私人事件：只有当事的那一位能观察（现场目击**不算** —— self 的本意就是"别人看不到"） */
  if (aud === 'self') return directed ? 'directed' : null;

  /* 在这里发生的：被点名的人优先（"这事就发生在他身上"） */
  if (directed) return 'directed';
  /* EVENT-SCOPE-READERS-01：开局事实对 NPC 一律是开局常识（与它投给玩家的范围无关），保持收窄前的全员 public。 */
  if (e.knowledgeSource === 'world_seed') return 'public';
  /* ★ T-096：事件自带"产生那一刻在场的人" ⇒ 以它为准（它产生在本次移动之前，最终位置可能已变） */
  if (Array.isArray(e.presentAtEmission)) {
    if (e.presentAtEmission.includes(npcId)) return 'witness';
  } else if (e.loc !== undefined && npcLoc === e.loc) {
    return 'witness';
  }

  /* 天下皆知：不需要在场。★ 只有 world 级事件能走这一支（public 不是后门） */
  if (aud === 'world') return 'public';

  return null;
}

/* ============================================================================
 * 四、把一条观察结果**拼成** NpcKnowledge（provenance 全部写全）
 * ========================================================================== */

/**
 * 拼一条"亲眼所见 / 天下皆知"的知识。
 *
 * | 字段 | 取值 | 依据 |
 * |---|---|---|
 * | `ref` | `{ kind:'event', id: 真实落库 id }` | 日常所见所得**就是**一条真实事件 —— 不给它编影子 canon Fact |
 * | `perceived` | **事件原文**（不改写） | T-051 只回答"看没看到"；"看懂成什么"由 T-052 紧接着改（**只改这一个字段**） |
 * | `confidence` | observed 0.9 / public 0.8 | 架构 §12.1 |
 * | `importance` | `importanceOf(kind, role)` | 规则赋档（见上） |
 * | `sourceType` | `observed` / `public` | 本 TASK **不产** `heard` / `rumor` / `inferred`（那些归 T-055 / T-052） |
 * | `sourceRef` | observed ⇒ `{kind:'self'}`（亲历）；public ⇒ `{kind:'event', id}` | "从哪来的"必须结构化 |
 * | `sourceEventId` | 真实落库 id（**永远填**，不编） | 有真实来源就必须可追溯（D-057 决策六） |
 * | `learnedAt` | 本批落库时世界的刻 | |
 * | `learnedLoc` | **观察者当时所在地点**（不是事件地点） | 它决定"他以后能把这话带到哪儿去"（T-055） |
 */
function observedKnowledge(
  e: GameEvent,
  eventId: number,
  npcLoc: string,
  role: WitnessRole,
  tick: number,
  origin: KnowledgeOrigin
): NpcKnowledge {
  const ref: FactRef = { kind: 'event', id: eventId };
  const isPublic = role === 'public';
  const sourceType: KnowledgeSource = isPublic ? 'public' : 'observed';
  /* `public` 的来源是"那条事件本身"；`observed` 是"我亲眼所见"（无 id —— 见 asSourceRef 的口径） */
  const sourceRef: KnowledgeSourceRef = isPublic
    ? { kind: 'event', id: String(eventId) }
    : { kind: 'self' };

  return {
    ref,
    perceived: e.text,
    confidence: isPublic ? PUBLIC_CONFIDENCE : OBSERVED_CONFIDENCE,
    importance: importanceOf(e.t, role),
    sourceType,
    sourceRef,
    sourceEventId: eventId,
    learnedAt: tick,
    /* ⚠️ 空串会被 `asKnowledge` 判非法（"在哪知道的"要么有个地名，要么就别写）——
       所以只在拿得到非空地点时才带这个字段。 */
    ...(npcLoc ? { learnedLoc: npcLoc } : {}),
    /* ★ T-092：出处随知识一起写下（传播时原样随行；AI 读口据 aboutPlayer 按查看者过滤） */
    origin: { ...origin },
    /* ★ T-095：话题随知识写下（闭集已由 asKnowledge 把关；缺省 = 普通见闻） */
    ...(e.topic !== undefined ? { topic: e.topic } : {})
  };
}

/**
 * ★ **T-092：这条事件能以什么出处形成知识**（`null` = 不能）。
 *
 * 两条都要成立：① 显式带了闭集内的 `knowledgeSource`；② 不是 `self` 私密事件。
 * `aboutPlayer` 取事件的 `actor`（玩家事迹由 `performAction` 白名单打标，actor 恒为本人）。
 */
export function knowledgeOriginOf(e: GameEvent): KnowledgeOrigin | null {
  const raw: unknown = e.knowledgeSource;
  if (typeof raw !== 'string' || !(KNOWLEDGE_ORIGIN_SOURCES as readonly string[]).includes(raw)) return null;
  const source = raw as KnowledgeOriginSource;
  if(source==='pledge_arrival'){
    const pledgeArrival=parsePledgeArrival(e.pledgeArrival);
    return pledgeArrival&&e.actor&&resolveAudience(e)==='scene'&&e.loc===pledgeArrival.destinationId
      &&e.presentAtEmission?.includes(pledgeArrival.recipientNpcId)?{source,aboutPlayer:e.actor,pledgeArrival}:null;
  }
  if (resolveAudience(e) === 'self') return null;
  // 名字公报是专门的第三人称公开摘要；不把私人的完整事迹随同开放。
  if (source === 'sect_admission') return ['world','scene'].includes(resolveAudience(e)) ? { source } : null;
  return typeof e.actor === 'string' && e.actor !== ''
    ? { source, aboutPlayer: e.actor }
    : { source };
}

/* ============================================================================
 * 五、候选集（PERF-P2）—— 「哪些 NPC **可能**有资格」的**保守超集**
 * ========================================================================== */

/*
 * ★ **PERF-P2 的唯一优化主题**：把"先对全体 fanout、再用 `witnessRoleOf` 过滤"
 * 改成"先按 **audience + location** 收窄候选集，再判资格"。
 *
 * ## 为什么这是**逐字节安全**的
 *
 * 下面三个函数只做一件事：给出一个**候选集**，它必须是
 * 「`witnessRoleOf` 可能返回非 null 的那些 NPC」的**超集**。
 * 权威判定**一个字都没搬** —— 仍然是循环体内的 `witnessRoleOf(e, npcId, st.loc)`
 * （`self` 私人 / `directed` 优先 / `public` 只对 world 级开放 这些口径**全部在原地**）。
 * 于是"资格"这件事仍然只有一处实现，本节的收窄**最坏**只会让循环多跑几个必然被判 null 的人，
 * **不可能**漏掉一个该写的人。
 *
 * ## 为什么值得收窄（before 数据）
 *
 * 收窄前：**每条事件 × 全体 NPC**。实测 500 NPC 上一次 `scene` 事件要判 500 次资格
 * 而真正在场的只有 ~55 人。收窄后：`scene` 只判**该地点的桶 + 被点名者**，
 * `self` 只判被点名者（**典型 0~2 人**），`world` 仍是全体（契约如此，见下）。
 *
 * ⚠️ `world` 级**必须**保持全体可达：那是 T-051 的契约（「天下皆知」），
 * 不是"可以被优化掉的一层过滤" —— 所以它照旧走 `npcIds`，一个都不少。
 */

/**
 * 事件**点名**到的 NPC id（升序、去重）。
 *
 * 判据与 `witnessRoleOf` 用的 `namedBy` **同源**：`e.npcId` 命中，或
 * （对谁说）`targetType === 'npc'` 且 `targetId` 命中。
 * 这里只多做一件 `namedBy` 不需要做的事：**确认这个 id 真的在世界里**（`world.npc`）。
 */
function directedIdsOf(world: WorldState, e: GameEvent): string[] {
  const named = e.npcId;
  let a: string | null = null;
  let b: string | null = null;
  if (typeof named === 'string' && named !== '' && world.npc[named] !== undefined) a = named;
  if (e.targetType === 'npc') {
    const t = e.targetId;
    if (typeof t === 'string' && t !== '' && t !== named && world.npc[t] !== undefined) b = t;
  }
  if (a === null) return b === null ? [] : [b];
  if (b === null) return [a];
  /* 两个都要 —— 保持**升序**（确定性；`namedBy` 的判据与顺序无关） */
  return a < b ? [a, b] : [b, a];
}

/** 两段**各自升序**的 id 归并去重（结果仍升序） */
function mergeSorted(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i]!;
    const y = b[j]!;
    if (x < y) { out.push(x); i++; } else if (x > y) { out.push(y); j++; } else { out.push(x); i++; j++; }
  }
  while (i < a.length) out.push(a[i++]!);
  while (j < b.length) out.push(b[j++]!);
  return out;
}

/**
 * 这条事件**可能**观察到的 NPC id（**升序**的保守超集；判资格仍由 `witnessRoleOf` 做）。
 *
 * ```
 * audience  候选集                          依据（= witnessRoleOf 的判据，见 §三）
 * self      被点名者                        私人事件只有当事的那一位
 * scene     被点名者 ∪ 事件地点的在场者      「现场的事，现场的人看得见」
 * world     全体                            「天下皆知」—— 契约，**不收窄**
 * ```
 *
 * 两处保守（与 `witnessRoleOf` 的两处保守**逐条对应**，宁可多判不可漏判）：
 * - `scene` 而事件**没有 loc** ⇒ 只有被点名者（无 loc 判不出"在场"）；
 * - `scene` 而该地点一个人都没有 ⇒ 只有被点名者。
 */
function candidateIdsOf(
  world: WorldState,
  e: GameEvent,
  npcIds: readonly string[],
  idsByLoc: ReadonlyMap<string, readonly string[]>
): readonly string[] {
  const aud = resolveAudience(e);
  /* ★ world 级契约：全体可达（T-051「天下皆知」）—— 这里**必须**不收窄。
     开局事实（world_seed）对 NPC 同此口径，与它投给玩家的地区范围无关（witnessRoleOf 同一支）。 */
  if (aud === 'world' || e.knowledgeSource === 'world_seed') return npcIds;

  const directed = directedIdsOf(world, e);
  if (aud === 'self') return directed;                    /* 私人事件：只有被点名的能观察 */
  /* ★ T-096：自带当刻在场名单 ⇒ 候选 = 被点名者 ∪ 名单（与 witnessRoleOf 同一口径） */
  if (Array.isArray(e.presentAtEmission)) {
    const listed = [...new Set(e.presentAtEmission)].filter((id) => world.npc[id] !== undefined).sort();
    if (!directed.length) return listed;
    return mergeSorted(listed, directed);
  }

  if (e.loc === undefined) return directed;               /* 无 loc ⇒ 判不出"在场" */
  const here = idsByLoc.get(e.loc);
  if (!here || !here.length) return directed;
  if (!directed.length) return here;                      /* 常见路径：直接用地点桶（已升序） */
  return mergeSorted(here, directed);
}

/* ============================================================================
 * 六、入口：一批事件 → 一批知识
 * ========================================================================== */

/**
 * 从一批**已落库**的事件里长出知识。**纯函数**：只改传进来的 `world`，不碰 IO。
 *
 * ⚠️ `ids[i]` 必须是 `events[i]` 落库后的**真实 id**（由 `appendEventsWithIds` 按序给出）。
 * 取不到（数组短了 / 0 / 负数 / 非整数）⇒ **这条事件整条跳过**：宁可不写，
 * 也不造一个假的事件引用来冒充事实来源。
 *
 * 返回**实际写入次数**（`learnKnowledge` 成功几次；同键覆盖也算一次）。
 * 它只作诊断用 —— 断言知识条数请用 `knowledgeOf()`。
 */
export function deriveObservation(
  world: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[]
): number {
  /* 无事件 ⇒ 立刻返回，**世界字节一个都不动**（有定向断言钉着） */
  if (!events.length) return 0;

  /* 排序遍历（用户 §八：NPC 列表遍历顺序变化不得改变结果）。
     合并 / 淘汰本身已是顺序无关的（`recordKnowledge` / `capKnowledge`），
     这里再排一次是**双保险** —— 免得将来有人加一条"依赖遍历顺序"的规则而不自知。 */
  const npcIds = Object.keys(world.npc).sort();
  if (!npcIds.length) return 0;

  /*
   * ★ **PERF-P2**：按地点分组的候选索引，**每次调用建一次**（O(总 NPC 数)，
   * 500 NPC 上约 0.05 ms —— 换来的是后面每条 scene 事件少判一个数量级的 NPC）。
   *
   * 桶内部**已是升序**（按 `npcIds` 的顺序 push）；没有地点的人不进索引
   * —— 他永远不可能是"在场的目击者"（`witnessRoleOf` 的判据是 `npcLoc === e.loc`，
   * 而 `undefined` 不与任何 `e.loc` 相等），但**被点名的**仍然由 `directed` 那一支带上。
   */
  const idsByLoc = new Map<string, string[]>();
  for (const npcId of npcIds) {
    const loc = world.npc[npcId]?.loc;
    if (typeof loc !== 'string') continue;
    const bucket = idsByLoc.get(loc);
    if (bucket) bucket.push(npcId);
    else idsByLoc.set(loc, [npcId]);
  }

  const tick = world.tick;
  let writes = 0;

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;

    /*
     * ★ **T-057 纵深防御**：纯展示事件**绝不**进 Observation（契约见 `types.ts` 的
     * `GameEvent.presentation`）。
     *
     * 权威过滤发生在 `runtime.persistBatch` 的分流处（那里才有"落库前"这个位置）；
     * 这里再挡一次是因为"写入点附近"是最便宜的一道闸：少写一条知识，
     * 比多写一条"因为有人在看才存在"的知识便宜得多。
     */
    if (e.presentation === true) continue;

    /*
     * ★★ **T-092：知识闸门 —— 缺省拒绝**（D-115 ①③）。
     *
     * 只有**显式**带了 `knowledgeSource`（闭集）的事件才可能形成知识；并且
     * `audience:'self'` 的私密事件**一律不形成**（玩家原话的回显、AI 回答、委托交代与结算、
     * 李慕白私语……都在这一档）。审计实测的泄漏链就断在这一行：
     * 玩家原话 → 被点名 NPC 的知识 → 传播 → 另一名玩家的 AI 载荷。
     */
    const origin = knowledgeOriginOf(e);
    if (!origin) continue;

    /* ① 没有真实事件 id ⇒ 不写（绝不编一个 id 冒充事实来源） */
    const rawId = ids[i];
    if (typeof rawId !== 'number' || !Number.isInteger(rawId) || rawId <= 0) continue;
    const eventId = rawId;

    /* ② perceived 是事件原文；空文本不构成一条知识（`asKnowledge` 也会拒，这里提前挡掉） */
    if (typeof e.text !== 'string' || e.text.trim() === '') continue;

    /*
     * ★ **PERF-P2**：先算**候选集**（保守超集，见 §五），再逐 NPC 判资格。
     *
     * 事件的量只在这里算一次 —— 原实现把 `resolveAudience(e)` 留在 `witnessRoleOf`
     * 里面，于是**每个 NPC 都要重算一次**（500 NPC × 每条事件 500 次）。
     * 现在它是 `candidateIdsOf` 的第一行，随即被用于收窄候选集本身。
     *
     * ⚠️ 判资格仍是下面那一行 `witnessRoleOf(...)` —— **一个字节都没搬**。
     * 候选集只是"少判几个必然没资格的人"，不可能判错（§五 有完整的超集论证）。
     */
    const candidates = candidateIdsOf(world, e, npcIds, idsByLoc);
    /* ★ T-187：这一条事件的「在场且真学到了」的人（同场经历的记账原料，纯本批内使用） */
    const witnesses: string[] = [];

    /* ③ 逐 NPC 判资格 —— 不在场、没被点名、也不是公开事件的，一条都不写 */
    for (const npcId of candidates) {
      const st = world.npc[npcId];
      if (!st) continue;
      const role = witnessRoleOf(e, npcId, st.loc);
      if (!role) continue;
      /*
       * ★ 两段式，且顺序写死（用户 §十一）：
       *   ① 「谁看见了」→ 构造 T-051 的 base（perceived = 事件原文、confidence/importance 按角色赋档）
       *   ② 「他看懂成了什么」→ 让**这一个 NPC** 把 base 理解一遍（T-052）
       *   ③ 写库（唯一入口）
       *
       * ⚠️ 第 ② 步**只能改 `perceived`**：provenance / confidence / importance 原样带过。
       * 第 ② 步返回 `null` 语义上的情形（事件没有结构化语义）时原样返回 base ——
       * **Interpretation failure ≠ Observation failure**：他至少知道自己看见了一件事。
       */
      const base = observedKnowledge(e, eventId, st.loc, role, tick, origin);
      const interpreted = interpretObservation(world, npcId, e, base);
      if (learnKnowledge(world, npcId, interpreted)) {
        writes++;
        /* ★ T-187：**同场**经历这一件事的人（他此刻确实在这个地点）记下来 —— 稍后互相熟一点 */
        if (typeof e.loc === 'string' && e.loc !== '' && st.loc === e.loc) witnesses.push(npcId);
      }
    }
    /* ★ T-187：一起在现场看过同一件事 ⇒ 他们彼此更熟一点（fam +1） */
    recordWitnessTies(world, witnesses, tick);
  }

  return writes;
}

/**
 * ★ **T-187：同场经历 ⇒ 交情**（`observation` 这一侧的唯一落点）。
 *
 * 判据只用结构化字段（`e.loc` + 他此刻的 `st.loc`）—— 不匹配文案，与全模块同一条纪律。
 *
 * 两条边界：
 *  - **只算真学到了的那几位**（`learnKnowledge` 返回 true）—— 没看懂 / 没记住 ⇒ 不算一起经历过；
 *  - 人数上限 `TIE_WITNESS_MAX`：现场几十个人时，这不是"一起经历一件小事"，
 *    而且两两记账是 O(N²)。取 **id 升序的前几位**（确定性，与遍历顺序无关）。
 */
function recordWitnessTies(world: WorldState, ids: readonly string[], nowTick: number): void {
  const uniq = [...new Set(ids)].sort();
  if (uniq.length < 2) return;
  const cap = uniq.slice(0, TIE_WITNESS_MAX);
  for (let i = 0; i < cap.length; i++) {
    for (let j = i + 1; j < cap.length; j++) {
      recordTie(world, cap[i]!, cap[j]!, { fam: TIE_FAM_PER_WITNESS }, nowTick);
    }
  }
}
