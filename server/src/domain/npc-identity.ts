/**
 * NPC Identity + Personality（M5-B / T-046 + T-047）——
 * 「这个 NPC 到底是谁 / 长期是个什么样的人」的**正式契约与派生**。
 *
 * 依据：架构 §5.1（Identity / Personality / Runtime State 三分）· §5.2（确定性派生）·
 * §5.3（展示视图）· §5.6（快照权威）· §6（Personality）· D-048 / D-049 / D-051 / D-053。
 *
 * ## 一句话边界
 *
 * **会变的进 Runtime State（`NpcState`），不变的进 Identity / Personality（本模块）。**
 * 所以本模块产出的对象里**不许出现** `mood` / `loc` / `relation` / `memory` / `knowledge` /
 * `currentGoals` / `currentAttention` / 任何 `current*` —— 有两组**键白名单断言**钉着它。
 *
 * ## 两种解析：`identityOf()` 与 `personalityOf()`（同一个优先级形状）
 *
 * | NPC | Identity 从哪来 | Personality 从哪来 | 谁是权威 |
 * |---|---|---|---|
 * | 固定卡司（静态表那十位） | 静态 `NpcDef` 投影（姓名/出身/`tier0`） | 作者显式 → seed 派生 | 静态表 / `seed` |
 * | transient 路人 | 由 `seed` 确定性派生（**接口已接好**，生成归 T-048） | 由 `seed` 确定性派生 | `seed` |
 * | persistent（promote 之后） | `world.npcDefs[npcId].identity` | `world.npcDefs[npcId].personality` | **DB 快照** |
 *
 * 两者的**快照优先**都**现在就生效**：resolver 第一件事就是查 `world.npcDefs`。
 * 本轮**没有写入方**（promote 归 T-049），所以它恒为空、恒走生成器 ——
 * 但读取分支本身是被消费的（测试直接构造快照来验它），不是空壳。
 *
 * ★ **快照一旦存在，它就是权威**：词表 / 参数 / 生成器**升级都不得**让这个人换人换性格
 * （架构 §5.6）。`generatorVersion` / `personaVersion` 只进诊断，**不是**重生成开关。
 * 尤其**不许**出现"人格快照存在、但每次重启还按 seed 现算一遍"这种事。
 *
 * ★ **人格不落库的只有 transient**：tier0（背景路人）的人格由 seed 现算，零存储成本。
 * 固定卡司同样不落库（走作者定义或 seed 派生）—— 只有 promote 之后才 freeze 进快照。
 *
 * ## 与 `npc-registry` 的分工（不重叠）
 *
 * - `npcDefOf()` 回答"**定义 + 当前值**"（当前 tier / 修为 / 势力 / 职业），给规则层用；
 * - `identityOf()` / `personalityOf()` 回答"**他是谁 / 他是什么样的人**"，给展示、落库与 AI 用。
 * 两者都靠注册表这一处取缺省与作者定义，所以不会长出第二套默认档位、第二套词表。
 *
 * ⚠️ 固定卡司的**作者显式人格**由注册表投影（`NpcDef.personality`）；
 * 本轮十位卡司**一个都没写**（"不要为了人格重写固定 NPC 数据文件"），
 * 所以优先级里第 ② 层现在是**空的一层**，但它有真实的读取代码与定向断言（不是空壳）。
 */
import type {
  NpcIdentity, NpcPersonaDossier, NpcPersistentDef, NpcPersonality, NpcTier, WorldState
} from './types.ts';
import { npcDefOf, staticNpcDef } from './npc-registry.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { randomNpcBirthBinding } from './random-npc-scope.ts';
import { canSpawnTransient, spawnTickOf } from './npc-lifecycle.ts';
import {
  asPersonality, clonePersonality, generatePersonality, PERSONA_VERSION, STATIC_PERSONA_VERSION
} from './data/persona.ts';
/* ★ T-192：快照里的过往（可选；坏了只丢这一半，见 asPersistentDef） */
import { asPast } from './data/npc-past.ts';
/* ★ T-048：`spawnTransient` 要把人放进一张**真实的地图节点**里。
   经 `world-data` 直接取地图（那是地图的唯一定义处），不另造一份地点清单。 */
import { LOCATIONS } from './world-data.ts';
/* ★ PERF-P1：世界人口表变了（多了一个人）⇒ 账本要记一笔。
   注意 transient 本就不落库，那个判断在 `world-repo` 里（判据问注册表，**不在这里**）——
   这里只负责"世界状态动了"这一件事，不替持久化层做档位裁决。 */
import { markNpcChanged } from './persistence-change.ts';

/**
 * 身份生成器版本。
 *
 * ⚠️ 它**不是**"版本不一致就重新生成"的开关，而是**诊断线索**：
 * "这人的身份是 v1 生成器造的，现在是 v2"（架构 §5.6）。
 * 决定取值的一律是 DB 快照 —— 否则换一次生成器就会让所有"被记住的路人"集体换人。
 */
export const IDENTITY_VERSION = 1;

/**
 * 一个世界年等于多少刻。**契约常量，写死在这里**（12 月 × 30 日 × 12 时辰 = 4320）。
 *
 * 为什么值得一个常量：年龄是**派生量**（`age0 + 经过的年数`），而"年"必须有唯一定义。
 * 顺带给出量级感受：4320 刻 ≈ 现实 30 天（世界时钟 10 分钟 1 刻），
 * 也就是 Alpha 世界里几乎没人会老 —— 这是刻意的，改世界节奏时只需改这一个数。
 */
export const TICKS_PER_YEAR = 12 * 30 * 12;

/** 固定卡司的出生刻：开局就在，所以恒为 0 */
export const STATIC_BIRTH_TICK = 0;

/* ============================ 派生 ============================ */

/**
 * 解析一个 NPC 的**身份**。纯函数、无 IO。
 *
 * 返回 `null` 只有一种情况：静态表里没有它、世界里也没有它 —— 与 `npcDefOf` 同一口径。
 */
export function identityOf(world: WorldState, npcId: string): NpcIdentity | null {
  if (!npcId) return null;

  /* ① DB 快照优先 —— promote 之后它就是权威，此后**不再**由生成器重造（架构 §5.6） */
  const stored = storedIdentityOf(world, npcId);
  if (stored) return stored;

  const staticDef = staticNpcDef(npcId);
  const inWorld = world.npc[npcId] !== undefined;
  if (!staticDef && !inWorld) return null;

  /* 定义（含出身兜底）一律经注册表取 —— 缺省只在那里裁决一次 */
  const def = npcDefOf(world, npcId);
  if (!def) return null;

  const isStatic = staticDef !== null;
  return {
    npcId,
    /*
     * seed：固定卡司用 ('npc', id)，动态用 ('dynamic', id)。
     * ⚠️ 动态的 salt 必须与 `npc-registry.dynamicDef` 完全一致 ——
     * 那两处共用同一颗种子，所以"派生出的人"与"解析出的名字"永远是同一个（不出现两套姓名）。
     */
    seed: hashSeed(worldSeedOf(world), isStatic ? 'npc' : 'dynamic', npcId),
    /* 姓名复用注册表的解析结果（静态来自手写表、动态来自 seed 派生）—— 只有一处姓名的真相 */
    name: def.name,
    gender: def.gender,
    age0: def.age0,
    /*
     * 出生刻：固定卡司恒 0（开局就在）；路人取 T-073 的 `spawnTick`（生成那一刻）。
     * transient 不落库，所以这个字段只活在内存里 —— 与"重启后路人消失"的语义一致。
     * 缺省 0：**没写过就按"开局就在"处理**，绝不编一个负数或现在时刻（那会让年龄跳动）。
     */
    birthTick: isStatic ? STATIC_BIRTH_TICK : (spawnTickOf(world, npcId) ?? STATIC_BIRTH_TICK),
    origin: def.origin,
    occupation0: def.occupation0,
    faction0: def.faction0,
    realm0: world.npcRealmBaselines?.[npcId]?.identityRealm0 ?? def.realm0,
    /* ★ 出身分层：静态表那一位是**出身值**，绝不能取 `def.tier`（那是当前值，可能被运行时覆盖） */
    tier0: isStatic ? staticDef.tier : 0,
    generatorVersion: IDENTITY_VERSION
  };
}

/**
 * **当前**年龄 —— 派生量，不是一个存下来的字段。
 *
 * `age0 + floor((world.tick - birthTick) / TICKS_PER_YEAR)`。
 * 这样"世界往前走"就会让人变老，而 `identity.age0` / `birthTick` 一个字都不动
 * （Identity 不可变的直接体现；也是"把 age 放进 Identity"会立刻自相矛盾的原因）。
 *
 * 用 `Math.max(0, …)` 兜住"birthTick 在未来"的脏数据（保守取 0 年，不外推成负数年龄）。
 */
export function ageOf(world: WorldState, identity: NpcIdentity): number {
  const elapsed = world.tick - identity.birthTick;
  return identity.age0 + Math.max(0, Math.floor(elapsed / TICKS_PER_YEAR));
}

/* ============================ 展示视图 ============================ */

/**
 * 下发给客户端的 NPC 名片（架构 §5.3）。
 *
 * ⚠️ 铁律 6：前端不做任何计算，所以这里给的是**已经算好的成品**：
 * 年龄是派生的当前值、职业 / 势力 / 修为 / 分层是**当前值**（不是 `*0`）。
 * 内部字段（`seed` / `birthTick` / `generatorVersion`）一律不下发。
 */
export interface NpcPersonaView {
  id: string;
  name: string;
  /** 展示用性别档位（可能为 `'不明'` —— 作者未声明时的兜底） */
  gender: string;
  /** **当前**年龄（派生） */
  age: number;
  origin: string;
  /** **当前**职业（运行时 → 出身） */
  occupation: string;
  /** **当前**势力（运行时 → 出身） */
  faction: string;
  /** **当前**修为 */
  realm: number;
  /** **当前**分层 —— ★ 绝不是 `tier0` */
  tier: NpcTier;
}

/**
 * 拼一个下发给前端的 NPC 名片。`null` = 这个世界不认识这个 id（调用方判空）。
 *
 * 取值全部经注册表（当前值只有那一个真相）与 `identityOf`（身份），本函数只做拼装。
 */
export function personaView(world: WorldState, npcId: string): NpcPersonaView | null {
  const identity = identityOf(world, npcId);
  const def = npcDefOf(world, npcId);
  if (!identity || !def) return null;

  return {
    id: identity.npcId,
    name: identity.name,
    gender: identity.gender,
    age: ageOf(world, identity),
    origin: identity.origin,
    occupation: def.currentOccupation,
    faction: def.currentFaction,
    realm: def.realm,
    tier: def.tier
  };
}

/* ============================ 生成（transient 路人） ============================ */

/**
 * 动态（随机）NPC 的 id 前缀。
 *
 * 为什么必须有前缀：`world.npc` 是**一个**键空间，静态卡司的 id 是作者手写的
 * （`chaposhi` / `limubai`…），动态的必须一眼可分且**不可能撞上**。
 * 加一条源码级的假想兜底不现实，所以用命名空间 + 一条「固定 id 集合与生成 id 集合无交集」
 * 的定向断言钉住（tests/npc-spawn.test.ts）。
 */
export const TRANSIENT_ID_PREFIX = 't_';

/** 动态 NPC 的初始心情档位 —— 与 `store.newWorld()` 给静态卡司铺的值一致（不为路人另立一套手感） */
const SPAWN_MOOD = 50;

/* ---------------------------------------------------------------------------
 * ⚠️ 一条**没有写进 TASKS、但必须写死**的设计约束（已登记 D-055 决策三）
 *
 * 生成**绝不读 `state.player`**：与"有没有人在看"完全无关。
 *
 * 为什么：`tests/world-determinism.test.ts` 的世界指纹 `worldKey()` **包含
 * `Object.keys(w.npc)`** —— 于是"玩家在场才生成"会让同一份存档因观察者的存在与否
 * 长出不同的世界人口，直接踩 D-033 决策二那条红线（TASKS 里 T-048 的验收原文
 * "无玩家在场时不 spawn" 与它冲突，以红线为准，见 D-055 决策三）。
 * 它同时也是用户点名的那条性质的**最强形式**：同 progression ⇒ 同生成序列，
 * 与观察状态**逐字节**无关（而不是"随机数份额相同、人口可以不同"）。
 * 由 `tools/probe-t048-guard.cjs` 的 M4 变异（按玩家在场 gate）证明这条守卫真会红。
 * ------------------------------------------------------------------------- */

/**
 * 由 `(worldSeed, spawnTick, seq)` 派生**确定性**的 npcId —— 纯函数。
 *
 * 三个输入都是"世界自己的东西"，没有时间、没有全局随机、没有遍历顺序：
 *
 * | 输入 | 从哪来 | 为什么是它 |
 * |---|---|---|
 * | `worldSeed` | `worldSeedOf(world)` | 同一个"世界身份"下，生成的人永远相同（重启可复现） |
 * | `spawnTick` | 世界刻 | 什么时候出现的 ⇒ 决定出现的是谁 |
 * | `seq` | 本刻的第几次机会（0 起） | 一次演化里要放第二个人的话，靠它分叉 |
 *
 * ⚠️ 它**不读 `world.tick`**：传进来的 `spawnTick` 就是权威 ——
 * 否则"事后补生成"（T-049 重建骨架）会算出另一个 id。
 *
 * ⚠️ 撞号的处理见 `spawnTransient`：**拒绝，绝不覆盖**。
 */
export function transientIdOf(world: WorldState, spawnTick: number, seq: number): string {
  const h = hashSeed(worldSeedOf(world), 'spawn', spawnTick, seq);
  return TRANSIENT_ID_PREFIX + h.toString(16).padStart(8, '0');
}

/**
 * 让一个**生面孔**出现在 `loc` —— transient 的**唯一生成入口**。
 *
 * ## 谁调它
 *
 * 世界演化那条路（`world-tick.tickSpawn`，一次演化最多一次），以及测试 / 探针。
 * **不要**在别处再写一套"往 `w.npc` 里塞人"的代码：身份、人格、id、额度、`spawnTick`
 * 这五件事必须一起发生，散成两处必然漂移（T-071 收口 16 处的同一条教训）。
 *
 * ## 它不做什么（边界，逐条都是刻意的）
 *
 * - **不写身份 / 人格快照**（`world.npcDefs`）：transient 本来就允许被 TTL 回收，
 *   一进世界就落成"永久人口"会让 `MAX_TRANSIENT` 的上限形同虚设（架构 §5.6 / §7.1）。
 *   升格写快照是 **T-049** 的职责。
 * - **不自己造人格**：`personalityOf()` 由 `identity.seed` 派生，那是唯一口径；
 *   这里另掷一次骰子就会长出"第二套人格种子"（T-047 明令禁止）。
 * - **不写 `persistence` / `tier`**：注册表缺省就是 `'transient'` / `0`
 *   （`npc-registry.dynamicDef`）—— 写一遍等于让"当前值"有两个真相。
 * - **不设上限、不回收**：额度与 TTL 全部问 `npc-lifecycle`（T-073 的唯一接口）。
 *
 * ## 返回值
 *
 * 成功 ⇒ 新 NPC 的 id；被拒 ⇒ `null`。**被拒的四种情形**（都是"什么都不做"）：
 * ① 地点不是一张真实的地图节点（否则他会是个查不到路的幽灵）；
 * ② 额度用完（`canSpawnTransient`，T-073 的唯一裁决 —— 这里**不**复刻 `>= 24`）；
 * ③ id 撞号（同一 `(tick, seq)` 第二次调用，或极端哈希碰撞）—— 拒绝而**不覆盖**；
 * ④ `spawnTick` 不是有限数。
 */
export function spawnTransient(
  world: WorldState,
  loc: string,
  spawnTick: number,
  seq: number
): string | null {
  if (!loc || !LOCATIONS[loc]) return null;
  const binding = randomNpcBirthBinding(loc);
  if (binding === null) return null;
  if (!canSpawnTransient(world)) return null;
  if (!Number.isFinite(spawnTick)) return null;

  const id = transientIdOf(world, spawnTick, seq);
  /* 撞号 ⇒ 拒绝。**不覆盖**：覆盖会把一个人变成另一个人，而调用方以为只是"又生成了一次" */
  if (world.npc[id] !== undefined) return null;

  /*
   * Runtime 初始状态：只写**这个路人真正需要的**四项 + `spawnTick`。
   *
   * ★ `spawnTick` 是硬约束（用户点名）：`npc-lifecycle.shouldDespawn` 的判据是
   * `nowTick - spawnTick > TRANSIENT_TTL_TICKS`，而**没有 `spawnTick` 的 transient 会被
   * 保守地视为"不可回收"** ⇒ 每生成一个就永久泄漏一个名额，直到 `MAX_TRANSIENT` 满死。
   * 所以"生成了却不写 spawnTick"不是小瑕疵，是直接把上限机制打穿。
   *
   * 其余三项与静态卡司的骨架同值（`loc/mood/last/moved`），于是走动规则、台词轮换、
   * 快照渲染对他与对固定卡司完全一样 —— 不需要任何"如果是动态 NPC 就……"的分支。
   */
  world.npc[id] = { loc, mood: SPAWN_MOOD, last: -1, moved: 0, spawnTick, ...(binding ? { randomNpcBinding: binding } : {}) };
  markNpcChanged(world, id);                 /* ★ PERF-P1 */
  return id;
}

/* ============================ 人格 ============================ */

/**
 * 解析一个 NPC 的**人格**。纯函数、无 IO。**这是全仓唯一的人格入口。**
 *
 * 优先级（**唯一口径**，调用方一律不要再自己判）：
 *
 * | # | 来源 | 何时 | 谁是权威 |
 * |---|---|---|---|
 * | ① | `world.npcDefs[npcId].personality`（DB 快照） | 该 NPC 已 promote | **DB 快照**（此后词表升级也不会换性格） |
 * | ② | `NpcDef.personality`（作者显式写死） | 静态表里写了 | 静态表 |
 * | ③ | `generatePersonality(identity.seed)` | 其余全部（固定卡司缺省 + transient） | `seed` |
 * | ④ | `null` | 世界与静态表都不认识这个 id | —— |
 *
 * ## 为什么①必须先于③（一整段设计的分量都在这）
 *
 * 生成器是**会改的**（加一个 trait、调一次权重、换一张词表，同一个 seed 就会派生出不同性格）。
 * 若不落快照，某天调完词表重启服务器，**那些"被记住的路人"会集体换性格**，
 * 而玩家与他的关系、记忆、甚至 Quest 还在 —— 那是无法解释的状态漂移（架构 §5.6 / D-049 决策一）。
 *
 * ## 为什么返回的不是内部引用
 *
 * ①的两半都经 `asPersonality` 重建对象、②那一路由 `asPersonality` 顺带做**拷贝**，
 * ③每次现算 —— 三条都不会把"世界里的 / 静态表里的那个对象"直接交出去。
 * 调用方 mutate 返回值既改不到 `NPCS`，也改不到 `world.npcDefs`（有一条断言专门试这个）。
 */
export function personalityOf(world: WorldState, npcId: string): NpcPersonality | null {
  if (!npcId) return null;

  /* ① DB 快照优先 —— 与"世界里在不在"解耦（T-049 靠快照重建骨架） */
  const stored = storedPersonalityOf(world, npcId);
  if (stored) return stored;

  /* ② 认不认识这个人：不认识的 id 一律 null（与 identityOf 同一口径） */
  const identity = identityOf(world, npcId);
  if (!identity) return null;

  /*
   * ③ 作者显式人格（静态表里的那一份）。
   * ⚠️ 必须经 `asPersonality` 两道手续，缺一不可：
   *   · 校验 —— 作者写错了（拼错 trait / 个数越界）不该让它顺着世界扩散；
   *   · 拷贝 —— 否则调用方 mutate 返回值会**反写 world-data**（一个账本外的写入路径）。
   */
  const explicit = asPersonality(npcDefOf(world, npcId)?.personality);
  if (explicit) return explicit;

  /*
   * ④ 由**身份种子**确定性派生：同一个 NPC 永远是同一个性格，跨重启可复现。
   * 收 `identity.seed` 而不是 `world.seed` —— 于是即便此人已被 promote（seed 被快照冻结），
   * 重新派生的也仍是同一个人的人格（理由见 persona.ts 文件头）。
   */
  /*
   * ★ T-192 / D-208：**固定卡司的派生冻结在 v1 词表**（`STATIC_PERSONA_VERSION`）。
   * 词表扩了（v2），但镇上这十几个人的性格不该因此悄悄换掉 —— 与考核长老「显式写死，
   * 不被词表升级换掉」是同一个理由，只是不必逐个手写。路人用当前词表。
   */
  return generatePersonality(
    identity.seed,
    staticNpcDef(npcId) ? STATIC_PERSONA_VERSION : PERSONA_VERSION
  );
}

/* ============================ 快照与持久化契约 ============================ */

/**
 * 把"此刻派生出的"身份**定稿**成可 JSON 化的普通对象（T-049 落库用）。
 *
 * 为什么是**拷贝**而不是直接返回 `identityOf` 的结果：调用方（T-049）会把它写进
 * `world_meta`，将来读回来的是**另一份对象**。给一份拷贝，可以保证"落库的那一份"
 * 不会被后来的世界演化（比如瞬时的派生缓存）影响 —— identity 是"生成即定稿"的。
 */
export function snapshotIdentity(world: WorldState, npcId: string): NpcIdentity | null {
  const identity = identityOf(world, npcId);
  return identity ? { ...identity } : null;
}

/**
 * 把"此刻派生出的"人格**定稿**成可 JSON 化的普通对象（T-049 落库用）。
 *
 * ★ **一旦写进快照，它就是权威**：此后 `PERSONA_VERSION` 升级 / 改词表 / 调抽样口径，
 * 都**不得**让这个人换性格（架构 §5.6）。所以这一份必须是**拷贝**：
 * 落库那份与被派生的那份不能共享数组引用，否则将来某处 mutate 会同时改到两处。
 */
export function snapshotPersonality(world: WorldState, npcId: string): NpcPersonality | null {
  const persona = personalityOf(world, npcId);
  return persona ? clonePersonality(persona) : null;
}

/**
 * 把"此刻的"**整份人物定义**（身份 + 人格）定稿成一条快照 —— `world_meta` 的 `npcdef:<id>`。
 *
 * 谁调：**T-049** 的 `promoteNpcPersistence()`（`promotedAt` 传 `world.tick`）。
 *
 * 为什么 Identity 与 Personality 一起给：它们**同源**（都从 `identity.seed` 派生）、
 * **同命运**（都不许被生成器重造），promote 时**一次性冻结**才不会出现
 * "身份是旧的、人格是新的"这种自相矛盾的人（D-049 决策一 / 用户 2026-09-19 的硬约束）。
 */
export function snapshotPersistentDef(
  world: WorldState,
  npcId: string,
  promotedAt?: number
): NpcPersistentDef | null {
  const identity = snapshotIdentity(world, npcId);
  const personality = snapshotPersonality(world, npcId);
  if (!identity || !personality) return null;
  return {
    identity,
    personality,
    ...(typeof promotedAt === 'number' && Number.isFinite(promotedAt) ? { promotedAt } : {})
  };
}

/** 人物定义快照 → 文本（`world_meta` 的 `npcdef:<id>` 存的就是它） */
export function serializePersistentDef(def: NpcPersistentDef): string {
  return JSON.stringify(def);
}

/**
 * 文本 → 人物定义快照。**坏数据一律返回 `null`，绝不抛**。
 *
 * 口径与 `world-repo` 的 `parseJson()` / `runtimeOverride()` 的取值校验同一套：
 * 手改坏、类型不符、词表里已没有的取值，都可能出现；那时应当退化成"读不出来"
 * （⇒ 回落生成器），而不是把一整个 bootstrap 打断、或让半个假人格顺着世界扩散。
 *
 * ★ **整条记录一个判决**：`identity` 或 `personality` 任一半读不出来，整份就当不存在。
 * 理由：这是**同一个 promote 事务**写下的**同一条**记录，半个能读是坏数据的征兆；
 * 与其"身份信旧的、人格用新的"（那会造出一个人格与身份不匹配的人），不如整条重来 ——
 * 而且重来也**不会换人**：身份 seed 与姓名都由 `seed` 稳定派生，本就可复现。
 *
 * ⚠️ `generatorVersion` 两个都**只校验类型、不校验值**：旧快照版本号与当前不同是正常情况。
 */
export function parsePersistentDef(text: unknown): NpcPersistentDef | null {
  if (typeof text !== 'string' || text === '') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return asPersistentDef(raw);
}

/**
 * **已存人物定义快照**的读取入口（`world_meta` 的 `npcdef:<id>`）。
 *
 * 谁写：**T-049** 的 `promoteNpcPersistence()` —— 至今没有任何写入方。
 * 谁读：`identityOf()` / `personalityOf()` 的**第一优先来源**；以及直接调用方（测试 / 诊断）。
 * 何时成为权威：**快照存在的那一刻起**。
 */
export function storedPersistentDefOf(world: WorldState, npcId: string): NpcPersistentDef | null {
  const map = world.npcDefs;
  if (!map || !npcId) return null;
  return asPersistentDef(map[npcId]);
}

/** 已存快照里的**身份**那一半（没有快照 / 快照坏 ⇒ `null` ⇒ 回落生成器） */
export function storedIdentityOf(world: WorldState, npcId: string): NpcIdentity | null {
  return storedPersistentDefOf(world, npcId)?.identity ?? null;
}

/** 已存快照里的**人格**那一半。★ 它存在就压过词表 / 参数 / 生成器的一切变化 */
export function storedPersonalityOf(world: WorldState, npcId: string): NpcPersonality | null {
  return storedPersistentDefOf(world, npcId)?.personality ?? null;
}

/** 读取动态落户 NPC 的冻结人设档案（外貌/口吻/身世/执念）。无则返回 null。 */
export function dossierOf(world: WorldState, npcId: string): NpcPersonaDossier | null {
  const d = storedPersistentDefOf(world, npcId)?.dossier;
  return d ? { ...d } : null;
}

function asDossier(v: unknown): NpcPersonaDossier | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const appearance = o['appearance'];
  const speechStyle = o['speechStyle'];
  const backstory = o['backstory'];
  const obsession = o['obsession'];
  const source = o['source'];
  const seededAtTick = o['seededAtTick'];
  if (!isNonEmptyString(appearance) || appearance.length > 48) return null;
  if (!isNonEmptyString(speechStyle) || speechStyle.length > 36) return null;
  if (!isNonEmptyString(backstory) || backstory.length > 72) return null;
  if (!isNonEmptyString(obsession) || obsession.length > 48) return null;
  if (source !== 'ai' && source !== 'rule') return null;
  if (!isFiniteNumber(seededAtTick) || seededAtTick < 0) return null;
  return {
    appearance,
    speechStyle,
    backstory,
    obsession,
    source,
    seededAtTick: Math.trunc(seededAtTick)
  };
}

/* ============================ 校验 ============================ */

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v !== '';
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isTier(v: unknown): v is NpcTier {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

/**
 * 结构化读 + 取值校验：**不认识的形状当成"没有快照"**。
 *
 * 白名单是**显式列出来**的（不是 `as NpcIdentity` 一把梭）——
 * 于是"库里那份快照多带了 `currentRealm` 之类"这种事会当场被拒，
 * 而不是变成一个能通过类型检查的假 identity。
 */
function asIdentity(v: unknown): NpcIdentity | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;

  if (!isNonEmptyString(o['npcId'])) return null;
  if (!isFiniteNumber(o['seed'])) return null;
  if (!isNonEmptyString(o['name'])) return null;
  if (!isNonEmptyString(o['gender'])) return null;
  if (!isFiniteNumber(o['age0'])) return null;
  if (!isFiniteNumber(o['birthTick'])) return null;
  if (!isNonEmptyString(o['origin'])) return null;
  if (!isNonEmptyString(o['occupation0'])) return null;
  if (!isNonEmptyString(o['faction0'])) return null;
  if (!isFiniteNumber(o['realm0'])) return null;
  if (!isTier(o['tier0'])) return null;
  if (!isFiniteNumber(o['generatorVersion'])) return null;

  return {
    npcId: o['npcId'],
    seed: o['seed'],
    name: o['name'],
    gender: o['gender'],
    age0: o['age0'],
    birthTick: o['birthTick'],
    origin: o['origin'],
    occupation0: o['occupation0'],
    faction0: o['faction0'],
    realm0: o['realm0'],
    tier0: o['tier0'],
    generatorVersion: o['generatorVersion']
  };
}

/**
 * 整份人物定义快照的结构化读：**两半都必须成立**（理由见 `parsePersistentDef`）。
 *
 * 白名单同样显式列出：多带的字段（比如某个将来的 `cognition`）不会顺着库进世界，
 * 而是被丢掉 —— 这一层只认它认识的东西。
 *
 * ⚠️ `reason` / `sourceEventId`（T-049 的 provenance）只做**结构性**校验：
 *   · `reason` 非空字符串即可，**闭集校验在写入侧**（`npc-promotion`）——
 *     本文件不认识那张表，也不该认识（契约层不反向依赖规则层）；
 *   · `sourceEventId` 必须是**正整数**（`world_events` 的主键从 1 起），
 *     读不出来就当没有 —— 与"传闻指不回去就不写"同一条口径，**绝不编一个**。
 */
function asPersistentDef(v: unknown): NpcPersistentDef | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;

  const identity = asIdentity(o['identity']);
  if (!identity) return null;
  const personality = asPersonality(o['personality']);
  if (!personality) return null;

  const at = o['promotedAt'];
  const reason = o['reason'];
  const src = o['sourceEventId'];
  /*
   * ★ T-192：过往是**可选**的一半 —— T-192 之前的快照没有它；有但读不出来（被手改坏）也只丢这一半、
   * 回落派生（pastOf ②③），**不**连带判整份快照作废（那会让身份与人格一起被重造，代价不对等）。
   */
  const past = asPast(o['past']);
  const dossier = asDossier(o['dossier']);
  return {
    identity,
    personality,
    ...(past ? { past } : {}),
    ...(dossier ? { dossier } : {}),
    ...(isFiniteNumber(at) ? { promotedAt: at } : {}),
    ...(isNonEmptyString(reason) ? { reason } : {}),
    ...(isFiniteNumber(src) && src > 0 ? { sourceEventId: src } : {})
  };
}
