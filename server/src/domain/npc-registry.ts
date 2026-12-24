/**
 * 统一 NPC 注册表（M5-B / T-071）—— 全仓**唯一**把 `npcId` 解析成「定义」的地方。
 *
 * ## 为什么必须有它
 *
 * 静态表 `NPCS` 只认识作者手写的十个人。M5-B 起随机 NPC 会进 `w.npc`，
 * 而此前全仓有 **16 处**直接读静态表：**3 处用了非空断言**（`NPCS[id]!` —— 随机 NPC
 * 一进世界就把 `buildSnapshot` / `look` / `move` 打崩），**9 处是 `!def → continue|return`**
 * （随机 NPC 变成不走路、不做事、记不住关系的木头人）。见架构 §5.5。
 *
 * 只把这几处各打一个补丁不行：那样「缺省怎么取」会有 16 份实现，必然漂移。
 * 所以收成**一个**函数，由它统一裁决。
 *
 * ## 取值优先级（**唯一口径**，调用方一律不要再自己判）
 *
 *   ① `world.npc[id]` 的**运行时覆盖**：`tier` / `realm` / `currentFaction` / `currentOccupation` /
 *      `activity` / `persistence`（见 `runtimeOverride`；契约与落库归 T-072，T-046 接通了其中两项的回落）
 *   ② **出身初值**：静态表 `NpcDef`（固定卡司）或动态兜底（静态表外）。
 *      T-046 起 `realm0` / `faction0` / `occupation0` / `gender` / `age0` / `origin` 也在这里投影，
 *      且**缺省兜底只发生在本文件**（唯一的缺省裁决处，见 `DEFAULT_NPC_*`）
 *   ③ 静态表外、但世界里确实有它 ⇒ **不是 null**（见 `dynamicDef`）
 *   ④ 都没有 ⇒ `null`（调用方**必须判空**，不许再写 `!`）
 *
 * ⚠️ **身份快照层（`npcdef:<id>`）不在这里**：它由 `npc-identity.identityOf()` 读取
 * （快照存在即权威，架构 §5.6；写入方是 T-049）。本函数回答"定义 + 当前值"，
 * 身份那一层由 `identityOf` 在其上裁决 —— 两者分工不重叠，也就不存在两个"当前 tier 真相"。
 *
 * ## 为什么签名收 `world` 而不是只收 `npcId`
 *
 * 这是本 TASK 唯一必须做对的「未来兼容」决定：持久化的动态 NPC 的权威是
 * `world_meta` 的 `npcdef:<id>` 快照（架构 §5.6），而快照只能**从 world 拿到**。
 * 所以解析必须收 world —— 否则 T-049 恢复持久 NPC 那天，要回头改的是这 16 个调用方，
 * 而不是本文件一处。**恢复逻辑本身不在 T-071**：本轮只保证接口到得了那一天。
 *
 * ## 边界（如实登记）
 *
 * - 本文件是 `NPCS[...]` 直读在本仓库 `server/src` 的**唯一**残留处
 *   （`world-data.ts` 是定义处）—— 由 `tests/npc-registry.test.ts` 的源码守卫钉住。
 * - `staticNpcDef` 是给**没有世界上下文**的调用方用的静态子集。
 *   ⚠️ T-049 起它的用户已经很少了：`ai.canRemote` 与 `game/presenter` 都改成了
 *   world-aware（读**当前** tier），剩下的是 `npc-lifecycle.persistentDynamicCount`
 *   与 `npc-identity.identityOf`（它们要判"这个人是不是作者手写的那十位"，与 tier 无关）。
 *   **任何 tier 判断都不许再用它** —— 那是出身值，不是当前值（D-053 决策三 / D-056 决策九）。
 */
import type { NpcDef, NpcPersistentDef, NpcPersistence, NpcPersonality, NpcTier, WorldState } from './types.ts';
import { DISABLED_CONTENT_NPCS } from './data/content-npc-access.ts';
import { NPCS, SURNAMES, GIVEN } from './world-data.ts';
import {markWorldNpcFacade,isWorldNpcFacade,restoreWorldNpcFacade} from './npc-world-facades.ts';
import { hashSeed, pickSeeded, pickSeededUnique, worldSeedOf } from './store.ts';

/**
 * 解析后的 NPC —— 消费方（动作 / 规则 / 快照）看到的那一份。
 *
 * 形状 = **定义 + 当前运行时取值**：
 *   · 定义部分与静态表的 `NpcDef` 逐字段对应（少 `key` 与 `gold` —— 前者等于 `id`，
 *     后者当前无消费方），额外补上 `id`。字段名刻意与 `NpcDef` 一致，
 *     好处是「静态 NPC 经注册表拿到的东西与直接读表一模一样」可以被逐字段断言。
 *   · `tier` / `persistence` / `realm` / `activity` 是**当前值**（T-072）：
 *     运行时写过就用运行时，没写过才回落到出身初值。**当前值只从这里出**。
 */
export interface ResolvedNpc {
  id: string;
  name: string;
  /** **当前**分层（运行时覆盖 → 静态表 `tier` → 动态兜底 0） */
  tier: NpcTier;
  desc: string;
  /** 台词库。静态来自手写表；动态由**闭集模板**合成（见 `dynamicDef`） */
  lines: readonly string[];
  /** 出生地 / 默认所在地（走动规则的基准；`home` 缺省时以它为准） */
  loc: string;
  home?: string;
  roam?: boolean;
  /** 坐镇（D-133）：见 `NpcDef.anchored`。只来自静态表 */
  anchored?: boolean;
  /** ★ T-123：活动圈 —— 见 `NpcDef.trail`。只来自静态表（动态 NPC 恒无） */
  trail?: readonly string[];
  causal?: { waitingFor: string; patience: number };
  /**
   * **当前**持久化档位（T-072）。缺省口径：静态卡司 `'static'`、静态表外 `'transient'`；
   * `promoteNpcPersistence()` 之后由运行时写成 `'persistent'`（T-049）。
   */
  persistence: NpcPersistence;
  /**
   * **当前**修为档次。取值链（T-046 起）＝ **运行时 `NpcState.realm` → `realm0`**；
   * `realm0` 缺省 0（凡人）—— 此刻没有任何 `NpcDef` 声明过出身修为，
   * 所以 T-072 那批"realm === 0"的断言在 T-046 落地后**依然是 0**（行为零变化）。
   */
  realm: number;
  /** **当前**活动档位（T-072）。没写过就是 `undefined`（由本职行为表决定他在做什么） */
  activity?: string;

  /*
   * ---- T-046：身份（Identity）在注册表上的投影 ----
   *
   * ★ 命名规则（全仓适用）：带 `0` 后缀 = **出身初值**（只读、不可变）；
   *   不带后缀 / `current*` = **当前值**（运行时覆盖 → 出身回落）。
   *   这批字段的**唯一兜底处就是本文件**（`fromStatic` / `dynamicDef`）——
   *   于是 `npc-identity` 不需要再各兜一次，也就不会出现第二套默认档位。
   */
  /** 出身性别（闭集，缺省 `'不明'`） */
  gender: string;
  /** 出身年龄（岁）；**当前**年龄由 `npc-identity.ageOf()` 派生 */
  age0: number;
  /** 出身 / 来历（与会变的 `loc` 是两回事） */
  origin: string;
  /** **出身**职业。**当前**职业看 `currentOccupation` */
  occupation0: string;
  /** **出身**势力。**当前**势力看 `currentFaction` */
  faction0: string;
  /** **出身**修为（= 不可变的出生初值） */
  realm0: number;
  realmBaseline?: import('./data/npc-realm-baselines.ts').NpcRealmBaseline;
  /**
   * **当前**归属势力（T-072 立契约、T-046 接通回落）：
   * `NpcState.currentFaction` → `faction0`。
   * 与 `faction0` 是**两套字段**：改前者永远不动后者（Identity 不可反写）。
   */
  currentFaction: string;
  /** **当前**职业：`NpcState.currentOccupation` → `occupation0`。同上，与 `occupation0` 分家 */
  currentOccupation: string;
  /**
   * **当前**目标队列：`NpcState.currentGoals` → `[]`（T-072 立的契约，T-046 接通缺省口径）。
   *
   * 返回的是**拷贝** —— 调用方 mutate 它不该改到世界状态（当前值只有 `NpcState` 一个真相）。
   * 消费方是 M5-F 的 Quest 发布；**不是**人格里的 `coreDrives`（那是"生成即定稿"的那一半）。
   */
  currentGoals: string[];

  /*
   * ---- T-047：人格（Personality）在注册表上的投影 ----
   *
   * ⚠️ 这里**只有"作者显式写死的那一份"**，没有别的东西：
   *   · 固定卡司：`NpcDef.personality` 写了就是它，没写就是 `undefined`；
   *   · 动态 NPC：恒为 `undefined`（人格由 seed 派生，不走静态表）。
   *
   * 「快照优先 → 作者显式 → seed 派生」那条优先级**不在本文件**：
   * 它归 `npc-identity.personalityOf()` 一个口子。
   * 本字段只是"作者那一层的原料"，注册表不替它做裁决
   * （否则同一件事会有两处实现，正是 T-071 想消灭的那种漂移）。
   */
  /** 作者显式声明的人格；未声明 ⇒ `undefined`（⇒ 由 `personalityOf()` 按 seed 派生） */
  personality?: NpcPersonality;
}

/* ============================================================================
 * 出身初值的兜底档位（T-046）—— **唯一裁决处**
 *
 * 为什么放在注册表而不是 `npc-identity`：本文件的文件头写着"取值优先级是唯一口径，
 * 调用方一律不要再自己判"。出身字段的缺省同理只该有一处 —— 放这里，
 * `npc-identity` 直接消费**已兜底**的结果，就不会长出第二套默认档位。
 *
 * ★ 现有十位固定卡司**一个字都没改**（全部走这里的兜底），这是刻意的：
 * 用户明确要求"不要为了 Identity 重写固定 NPC 数据文件"。
 * ========================================================================== */

/** 作者未声明性别时的档位。刻意取**中性值**而不是按 seed 掷骰 —— 性别是设定，不该随机 */
export const DEFAULT_NPC_GENDER = '不明';
/** 作者未声明出身年龄时的档位（岁） */
export const DEFAULT_NPC_AGE0 = 30;
/** 作者未声明"出身 / 来历"时的档位 */
export const DEFAULT_NPC_ORIGIN = '不详';
/** 作者未声明出身职业时的档位 */
export const DEFAULT_NPC_OCCUPATION = '百姓';
/** 作者未声明出身势力时的档位 */
export const DEFAULT_NPC_FACTION = '无门无派';
/** 作者未声明出身修为时的档位（0 = 凡人） */
export const DEFAULT_NPC_REALM0 = 0;

/* ================= 动态兜底用的闭集（不是剧情内容，是"还没被写的人"的占位） ================= */

/** 静态表外的人，说明栏只有这一句 —— 真实身份归 T-046，人格归 T-047 */
const DYNAMIC_DESC = '生面孔。你在这镇上没见过此人。';

const ENCOUNTER_OCCUPATION_FLAVOR: Readonly<Record<string, { desc: string; lines: readonly string[] }>> = {
  游方散修: {
    desc: '风尘仆仆的游方散修，腰间悬着旧玉佩与灵符，眼神沉静。',
    lines: ['"四海为家，难得在这小地方又撞见故人。"', '"山外风声紧得很，道友行走也多加留神。"', '"修行一道，一半靠打坐，一半靠见识。"']
  },
  行脚游商: {
    desc: '挑着货箱的行脚游商，走南闯北，消息灵通得很。',
    lines: ['"巧了，咱们竟又碰上了！近来可顺当？"', '"这几处地界的行情一日三变，我多走两步也能多听些风声。"', '"买卖不在大小，交情才是长久的本钱。"']
  },
  采药客: {
    desc: '背着竹编药篓的采药客，衣袖间带着淡淡草木苦香。',
    lines: ['"前日山里露水重，好些嫩草都冒了头。"', '"多亏上回照应，这一带的山径我走得熟，往后有事尽管开口。"', '"采药讲究时机，错过了这一茬，就得等明年了。"']
  },
  受伤修士: {
    desc: '脸色仍带几分苍白的修士，气息已稳下许多，眉宇间仍有戒色。',
    lines: ['"伤势好了大半，欠你的这份人情我记着。"', '"江湖险恶，能信得过的人不多，道友算一个。"', '"等我把旧伤彻底调理利索，还要再往山外走一遭。"']
  },
  邪修: {
    desc: '周身隐有阴冷灵气的黑袍修士，眼神晦暗难明。',
    lines: ['"哼，冤家路窄，倒真能在这儿再遇上你。"', '"别多管闲事，各走各的道对谁都好。"', '"正邪不过胜败二字，早晚咱们还得再较量一回。"']
  },
  山贼: {
    desc: '满脸风霜、眼神凶悍的绿林汉子，手总有意无意按在腰刀上。',
    lines: ['"怎么，上回的事还没算清？"', '"在这片地界晃悠，招子最好放亮些。"', '"老子记性好得很，谁给过脸、谁砸过场，一笔都忘不了。"']
  },
  宗门使者: {
    desc: '衣冠整肃的宗门使者，举止有度，似带着公干在外奔走。',
    lines: ['"道友别来无恙，前番际会至今记忆犹新。"', '"宗门差事繁杂，我也只能在各处镇甸短暂歇脚。"', '"若日后有机缘上山，不妨报我名号一叙。"']
  }
};

/**
 * 动态 NPC 的兜底台词（**闭集**，全部是通用寒暄）。
 *
 * 为什么必须有：`NpcDef.lines` 在静态表里是**必填**，而动态 NPC 没有手写台词 ——
 * 不兜底的话，「对随机路人说话」会直接掉进 `talk` 的「无人可谈」分支。
 * T-047 的 persona（`speechStyle` / `occupation`）落地后，这里换成模板合成。
 */
const DYNAMIC_LINES: readonly string[] = [
  '"……"',
  '"你有事？"',
  '"这镇上近来不太太平。"',
  '"我不常来这边。"',
  '"路还长，早些歇着吧。"'
];

/** 兜底台词取几条（T-071 的要求是 2~4 句） */
const DYNAMIC_LINE_COUNT = 3;

/* ================= 解析 ================= */

/** ③ 静态表条目 → 解析结果。定义字段一一对应，不做任何加工（等价性靠测试钉住） */
function fromStatic(id: string): ResolvedNpc {
  const def = NPCS[id]!;
  const realm0 = def.realm0 ?? DEFAULT_NPC_REALM0;
  const faction0 = def.faction0 ?? DEFAULT_NPC_FACTION;
  const occupation0 = def.occupation0 ?? DEFAULT_NPC_OCCUPATION;
  // LW-RUNTIME-PERF-03：每次仍返回新对象，顺序赋值避免反复展开临时对象。
  // 字段插入顺序与原投影一致；不缓存静态表或运行时覆盖。
  const out: Partial<ResolvedNpc> = {
    id,
    name: def.name,
    tier: def.tier,
    desc: def.desc,
    lines: def.lines,
    loc: def.loc
  };
  if (def.home !== undefined) out.home = def.home;
  if (def.roam !== undefined) out.roam = def.roam;
  if (def.anchored !== undefined) out.anchored = def.anchored;
  if (def.trail !== undefined) out.trail = def.trail;
  if (def.causal !== undefined) out.causal = def.causal;
  if (def.personality !== undefined) out.personality = def.personality;
  out.persistence = 'static';
  out.realm = realm0;
  out.gender = def.gender ?? DEFAULT_NPC_GENDER;
  out.age0 = def.age0 ?? DEFAULT_NPC_AGE0;
  out.origin = def.origin ?? DEFAULT_NPC_ORIGIN;
  out.occupation0 = occupation0;
  out.faction0 = faction0;
  out.realm0 = realm0;
  if (def.realmBaseline) out.realmBaseline = def.realmBaseline;
  out.currentFaction = faction0;
  out.currentOccupation = occupation0;
  out.currentGoals = [];
  return out as ResolvedNpc;
}

/**
 * ① 运行时覆盖：`world.npc[id]` 上的「当前值」。
 *
 * ⚠️ `NpcState` 的 `tier` / `persistence` / `realm` / `activity` 是 **T-072** 的字段。
 * 这里用**结构化读**（读到且合法才算覆盖）而不是在本地类型上硬编字段：
 *   · 读不到 = 没有覆盖 ⇒ 回落出身初值，行为与现状逐字节一致（parity SAME）；
 *   · Repo 把这些列读回来之后自动生效，注册表**不需要**再跟着改一次。
 * 合法性判据与 `world-repo` 的读取校验**同一套口径**：坏值当成"没写过"，
 * 免得库里一个越界的 5 分层顺着世界扩散成"当前分层"。
 */
interface RuntimeOverride {
  tier?: NpcTier;
  persistence?: NpcPersistence;
  realm?: number;
  activity?: string;
  currentFaction?: string;
  currentOccupation?: string;
  currentGoals?: string[];
}

function validTier(value: unknown): NpcTier | undefined {
  return value === 0 || value === 1 || value === 2 || value === 3 ? value : undefined;
}

function validPersistence(value: unknown): NpcPersistence | undefined {
  return value === 'static' || value === 'transient' || value === 'persistent' ? value : undefined;
}

/** 单字段只读投影：与完整定义共用合法覆盖判据，不创建其他字段或缓存状态。 */
export function npcTierOf(world: WorldState, id: string): NpcTier | null {
  if (!id) return null;
  const def = NPCS[id], state = world.npc[id];
  if (!def && state === undefined) return null;
  return validTier(state?.tier) ?? (def ? def.tier : 0);
}

export function npcPersistenceOf(world: WorldState, id: string): NpcPersistence | null {
  if (!id) return null;
  const def = NPCS[id], state = world.npc[id];
  if (!def && state === undefined) return null;
  return validPersistence(state?.persistence) ?? (def ? 'static' : 'transient');
}

function runtimeOverride(world: WorldState, id: string): RuntimeOverride {
  const st = world.npc[id] as
    | {
        tier?: unknown; persistence?: unknown; realm?: unknown; activity?: unknown;
        currentFaction?: unknown; currentOccupation?: unknown; currentGoals?: unknown;
      }
    | undefined;
  if (!st) return {};

  const out: RuntimeOverride = {};
  const t = validTier(st.tier);
  if (t !== undefined) out.tier = t;
  const p = validPersistence(st.persistence);
  if (p !== undefined) out.persistence = p;
  const realm = st.realm;
  if (typeof realm === 'number' && Number.isFinite(realm)) out.realm = realm;
  if (typeof st.activity === 'string' && st.activity !== '') out.activity = st.activity;
  /* T-046：T-072 立下契约、但当时**没有消费方**的两个字段，本轮接通回落链 */
  if (typeof st.currentFaction === 'string' && st.currentFaction !== '') {
    out.currentFaction = st.currentFaction;
  }
  if (typeof st.currentOccupation === 'string' && st.currentOccupation !== '') {
    out.currentOccupation = st.currentOccupation;
  }
  if (Array.isArray(st.currentGoals)) {
    /* 拷一份：当前值只有 `NpcState` 一个真相，调用方 mutate 解析结果不该改到世界 */
    out.currentGoals = st.currentGoals.filter((x): x is string => typeof x === 'string');
  }
  return out;
}

/**
 * ④ 动态兜底：静态表外、但世界里确实有它。
 *
 * ⚠️ 它**不是**「随机 NPC 生成」（生成时机 / 数量 / 上限归 T-048 与 T-073），
 * 也**不是**人格（T-047）。它只做一件事：让**已经存在于世界里**的人
 * 看得见、谈得上、记得住，而不是让 16 个调用方崩掉或把 TA 当空气。
 *
 * 姓名由 `world.seed` **确定性派生**：同一个 seed 永远派生出同一个人 ——
 * 这是「重启后还是他」的前提（架构 §5.6）。真正由种子派生的身份层是 T-046 的
 * `identityOf`；它落地后本函数退化为第 ④ 层的兜底（T-046 排在 T-071 之后）。
 *
 * tier 取 0：与 `ai.canRemote` 的口径一致 —— **新 NPC 默认按 tier0 对待**，
 * 想够格必须先显式升格，而不是先接上 AI 再补门槛。
 */
function dynamicName(world: WorldState, id: string, seed: number): string {
  return world.npcDefs?.[id]?.identity?.name ?? (pickSeeded(SURNAMES, seed, 'surname') + pickSeeded(GIVEN, seed, 'given'));
}

/** Name-only projection uses the same authority as npcDefOf without generating unused dialogue. */
export function npcNameOf(world: WorldState, id: string): string | null {
  if (!id) return null;
  const def = NPCS[id];
  if (!def && world.npc[id] === undefined) return null;
  return def ? def.name : world.npcDefs?.[id]?.identity?.name ?? dynamicName(world, id, hashSeed(worldSeedOf(world), 'dynamic', id));
}

function dynamicDef(world: WorldState, id: string): ResolvedNpc {
  const seed = hashSeed(worldSeedOf(world), 'dynamic', id);
  const frozen = world.npcDefs?.[id]?.identity;
  const occupation0 = frozen?.occupation0 ?? DEFAULT_NPC_OCCUPATION;
  const flavor = id.startsWith('enc_') ? ENCOUNTER_OCCUPATION_FLAVOR[occupation0] : undefined;
  const isEncounterNpc = id.startsWith('enc_');
  return {
    id,
    name: dynamicName(world, id, seed),
    tier: frozen?.tier0 ?? 0,
    desc: flavor?.desc ?? DYNAMIC_DESC,
    lines: flavor?.lines ?? pickSeededUnique(DYNAMIC_LINES, seed, DYNAMIC_LINE_COUNT, 'line'),
    loc: world.npc[id]?.loc ?? '',
    /* 静态表外的人 = transient 档（架构 §7 三档语义）；升格后由运行时改写 */
    persistence: 'transient',
    realm: frozen?.realm0 ?? DEFAULT_NPC_REALM0,
    gender: frozen?.gender ?? DEFAULT_NPC_GENDER,
    age0: frozen?.age0 ?? DEFAULT_NPC_AGE0,
    origin: frozen?.origin ?? world.npc[id]?.randomNpcBinding?.origin ?? DEFAULT_NPC_ORIGIN,
    ...(world.npc[id]?.randomNpcBinding
      ? { home: world.npc[id]!.randomNpcBinding!.birthLocation, roam: true }
      : isEncounterNpc
        ? { roam: true }
        : {}),
    occupation0,
    faction0: frozen?.faction0 ?? DEFAULT_NPC_FACTION,
    realm0: frozen?.realm0 ?? DEFAULT_NPC_REALM0,
    currentFaction: frozen?.faction0 ?? DEFAULT_NPC_FACTION,
    currentOccupation: occupation0,
    currentGoals: []
  };
}

/**
 * 解析一个 npcId → 它此刻的定义。**纯函数、无 IO**。
 *
 * 返回 `null` 只有一种情况：静态表里没有它，且世界里也没有它 ——
 * 也就是「这个 id 谁都不认识」。调用方据此判空（**不要**再写 `!`）。
 */
export function npcDefOf(world: WorldState, npcId: string): ResolvedNpc | null {
  if (!npcId || DISABLED_CONTENT_NPCS.has(npcId)) return null;

  const staticDef = NPCS[npcId];
  const inWorld = world.npc[npcId] !== undefined;
  if (!staticDef && !inWorld) return null;

  /* ② 出身初值：固定卡司走静态表投影，其余走动态兜底。
     ★ 身份**快照**（`npcdef:<id>`）不在这里 —— 它归 `npc-identity.identityOf()`；
     本函数的契约是"定义 + 当前值"，调用方（动作 / 规则 / 快照）要的正是这个。 */
  const base = staticDef ? fromStatic(npcId) : dynamicDef(world, npcId);

  /* ① 运行时覆盖压在最上面 —— 「当前值只有一个真相」就靠这一处收口：
     规则层（npc-move / npc-action / talk …）与将来的 AI eligibility / Simulation LOD
     都必须问本函数，**不许**自己去读 `NpcState` 或静态表。 */
  // base是本次调用新建的对象；覆盖不改变旧键顺序，且不会写回定义表或世界。
  return Object.assign(base, runtimeOverride(world, npcId));
}

/** 这个世界认不认识这个 id（= `npcDefOf` 非空）。给"存在性判断"一个说人话的名字。 */
export function hasNpc(world: WorldState, npcId: string): boolean {
  return npcDefOf(world, npcId) !== null;
}

/**
 * **当前某个地点可见的 NPC**（已解析）—— 枚举入口。
 *
 * 顺序沿用 `world.npc` 的键顺序（与本文件之外的 `store.npcsAt` 同一顺序），
 * 于是把列表拼进事件文本时，输出与旧实现逐字节一致。
 */
export function npcDefsAt(world: WorldState, loc: string): ResolvedNpc[] {
  const out: ResolvedNpc[] = [];
  for (const id of Object.keys(world.npc)) {
    if (world.npc[id]!.loc !== loc) continue;
    const def = npcDefOf(world, id);
    if (def) out.push(def);
  }
  return out;
}

/**
 * **静态固定卡司**的解析（无世界上下文时用）。
 *
 * 它只认作者手写的那十个人 —— 拿不到 `world`，就看不到运行时 tier 覆盖，
 * 也解析不出动态 NPC（一律返回 `null`）。当前只有两处需要：
 * ★ **T-049 已经把那笔账还了**：world 顺着
 * `polishBatch → selectPolishTargets → polishKindOf → canRemote` 一路传下去，
 * AI 侧不再有任何"没有 world 就按出身 tier 判"的地方。
 *
 * ⚠️ 本函数**只回答"是不是固定卡司"**（存在性 + 静态投影），
 * **不是一个 tier 查询口** —— 问"他此刻哪一档"一律用 `npcDefOf(world, id).tier`。
 */
export function staticNpcDef(npcId: string): ResolvedNpc | null {
  return NPCS[npcId] ? fromStatic(npcId) : null;
}

/** The raw authored (static) definition of an ID, or undefined. Direct `NPCS[` indexing stays confined to this module (T-071);
 * identity checks that compare against the authored fields (persisted-identity conflicts, mentor registration) read it here.
 * Own keys only: a saved key such as `constructor` is never mistaken for an author. */
export function authoredNpcDef(npcId: string): NpcDef | undefined {
  return Object.hasOwn(NPCS, npcId) ? NPCS[npcId] : undefined;
}

/** An old durable identity cannot be replaced by a newly configured static author.
 * Realm baselines have an explicit migration contract; current tier/location/realm are runtime values. */
export function assertPersistedNpcAuthor(seed:number,snapshot:NpcPersistentDef,def:NpcDef,identityRealm0?:number):void {
  const i=snapshot.identity;
  const same=i.npcId===def.key && i.seed===hashSeed(seed,'npc',def.key) && i.birthTick===0
    && i.name===def.name && i.tier0===def.tier
    && i.gender===(def.gender??DEFAULT_NPC_GENDER) && i.age0===(def.age0??DEFAULT_NPC_AGE0)
    && i.origin===(def.origin??DEFAULT_NPC_ORIGIN)
    && i.occupation0===(def.occupation0??DEFAULT_NPC_OCCUPATION)
    && i.faction0===(def.faction0??DEFAULT_NPC_FACTION)
    && [def.realm0??DEFAULT_NPC_REALM0,def.realmBaseline?.previousRealm0,identityRealm0].includes(i.realm0);
  if(!same)throw Error('persistent_npc_identity_conflict:'+def.key);
}

/** Validate before any registry mutation. Facades can be projected for different isolated worlds;
 * their caller must first prove that the current world's durable identity belongs to this author. */
export function assertAuthoredNpcRegistration(def:NpcDef,options:{worldScoped?:boolean}={}):void {
  if(!def.key||!def.name||!def.loc)throw Error('invalid_authored_npc');
  const old=NPCS[def.key];
  if(old&&options.worldScoped&&!isWorldNpcFacade(def.key))throw Error('authored_npc_identity_conflict:'+def.key);
  if(old && !(options.worldScoped&&isWorldNpcFacade(def.key)) && JSON.stringify(old)!==JSON.stringify(def))
    throw Error('authored_npc_identity_conflict:'+def.key);
}
/** Runtime installs an explicitly authored durable NPC definition after its profile is saved. */
export function registerAuthoredNpc(def:NpcDef,options:{worldScoped?:boolean}={}):void {
  assertAuthoredNpcRegistration(def,options);
  NPCS[def.key]={...def};if(options.worldScoped)markWorldNpcFacade(def.key);
}

/** A disabled optional content host may remove only its unchanged lookup definition; world rows stay intact. */
export function unregisterAuthoredNpc(def:NpcDef):void {
  const old=authoredNpcDef(def.key);if(!old)return;
  if(JSON.stringify(old)!==JSON.stringify(def))throw Error('authored_npc_identity_conflict:'+def.key);
  delete NPCS[def.key];
}

/** Keep lookup facades consistent with a caller's synchronous original world transaction. */
export function withAuthoredNpcRegistry<T>(definitions:readonly NpcDef[],commit:()=>T):T {
  if(commit.constructor.name==='AsyncFunction')throw Error('async_npc_registration');
  const keys=new Set<string>();
  for(const def of definitions){if(keys.has(def.key))throw Error('duplicate_npc_registration');keys.add(def.key);assertAuthoredNpcRegistration(def,{worldScoped:true});}
  const before=definitions.map(def=>({id:def.key,definition:NPCS[def.key],facade:isWorldNpcFacade(def.key)}));
  try{
    for(const def of definitions)registerAuthoredNpc(def,{worldScoped:true});
    const value=commit();
    if(value&&(typeof value==='object'||typeof value==='function')&&typeof (value as {then?:unknown}).then==='function')throw Error('async_npc_registration');
    return value;
  }catch(error){
    for(const saved of before){if(saved.definition)NPCS[saved.id]=saved.definition;else delete NPCS[saved.id];restoreWorldNpcFacade(saved.id,saved.facade);}
    throw error;
  }
}
