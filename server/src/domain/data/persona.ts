/**
 * NPC **人格**（Personality）—— 闭集词表 + 确定性生成器（M5-B / T-047）。
 *
 * 依据：架构 §6（Personality 七字段）· §5.2（确定性派生）· §5.6（快照权威）·
 * DECISIONS **D-049 决策二**（`coreDrives` / `coreFears` 命名）· **D-051** · **D-053**。
 *
 * ## 一句话边界
 *
 * **人格回答"他长期倾向于怎么想、怎么说话"，不回答"他现在想做什么"。**
 *
 * | 概念 | 回答什么 | 会不会变 | 在哪 |
 * |---|---|---|---|
 * | Identity | 他是谁 / 出生时是什么 | ❌ 生成即定稿 | `npc-identity.ts` |
 * | **Personality（本文件）** | 长期稳定的人格倾向 | ❌ 生成即定稿 | 这里 |
 * | Runtime State | 他现在处于什么状态 | ✅ | `NpcState`（`types.ts`） |
 *
 * 所以本文件里**不许**出现 `currentGoals` / `mood` / `loc` / `faction` / `occupation` /
 * `realm` / `tier` / `relation` / `memory` / `knowledge` —— 那些属于 Runtime / Relationship /
 * Memory / Knowledge，各有各的归属地：
 *
 * - 「当前目标」是 **`NpcState.currentGoals[]`**（可写、可清空），**不是** `coreDrives`；
 * - `coreDrives` / `coreFears` 是**稳定内驱**：他这辈子在意什么、怕什么 ——
 *   玩家骂他、抢他、女儿失踪、加入宗门，都不会让这两项重掷（人格默认不可变）。
 *   那些事件该去改的是 `currentGoals` / `relationship` / `memory` / `knowledge` / `mood`。
 *
 * ## 三条硬约束
 *
 * 1. **取值全部来自闭集**（本文件的七张表）。AI 将来只能"读人格去选词/润色"，
 *    **不能新增取值**，更不能写人格 —— 人格是规则层的资产，不是模型的输出。
 *    绝不允许出现"对话模型返回 `traits += brave`"这种东西。
 * 2. **只增不减**：往表里**加**一个取值是安全的（老 NPC 不会因此改变 —— 见"取名空间"一节）；
 *    **删**一个取值会让库里的快照变成非法值（`asPersonality` 会拒），
 *    于是那个 persistent NPC 会被迫换人格 —— 那正是 §5.6 / D-049 决策一禁止的事。
 *    真要删，必须先想清楚存量快照怎么办，并 `PERSONA_VERSION + 1`。
 * 3. **人格不是能力**：它不授予任何 Knowledge / 功法 / 修为。
 *    "厨子 + `curious` + `protect_family`" 合法；"厨子因为人格就会金丹剑法"不合法。
 *
 * ## 取名空间：为什么每个字段各带一个 namespace
 *
 * `pickSeeded(list, seed, salt)` 内部是 `hashSeed(seed, salt)` —— **纯函数、无消费顺序**。
 * 所以本文件给七个字段各分配一个固定 namespace（`personality:traits` …），
 * 而不是"顺着一个随机流依次取"。后果是一条用户点名的性质：
 *
 * > **以后给 Personality 新增一个字段，已有七个字段的结果一个都不动。**
 *
 * 否则每加一个取值池，全世界的路人都会集体换人格（而这在测试里极难发现）。
 * `tests/persona.test.ts` 有一条**定向断言**钉住这条性质。
 *
 * ## 与 Identity 共用一颗根种子
 *
 * `generatePersonality()` 收的是 **`NpcIdentity.seed`**（不是 `world.seed`）——
 * 身份与人格绑在同一颗根种子上。好处是：persistent NPC 的快照把 `identity.seed` 一起冻结了，
 * 于是即便"人格快照"某天读不出来，重新派生出的也仍是**这个人**的人格。
 */
import type { NpcPersonality } from '../types.ts';
import { pickSeeded, pickSeededUnique } from '../store.ts';

/**
 * 人格生成器 / 词表版本。**改词表或改抽样口径时必须 +1。**
 *
 * ⚠️ 与 `IDENTITY_VERSION` **分开**：两个生成器各改各的（改身份不该动人格的版本号）。
 *
 * ⚠️ 它**不是**"版本不一致就重新生成"的开关，而是**诊断线索**
 * （"这人是 v1 词表造的，现在是 v2"）。决定取值的一律是 **DB 快照**
 * （`npcdef:<id>`，架构 §5.6）。这条区别是整个快照设计的要害：
 * 若把它当开关，某天调一次词表重启，所有"被记住的路人"就会集体换人格，
 * 而玩家与他们的关系、记忆还在（D-049 决策一）。
 */
export const PERSONA_VERSION = 2;

/**
 * ★ **T-192 / D-208：固定卡司的派生口径冻结在 v1**。
 *
 * v2 只往七张表**末尾**追加取值（53 → 111）。但 `pickSeeded` 是「哈希落在表长里的哪一格」，
 * 表一变长，同一颗 seed 就会落到别的格子 —— 固定卡司（没有手写人格、也没有快照）会集体换性格。
 * 所以派生时按**版本**截取表的前 N 项：固定卡司用 v1 的长度（性格一位不动），路人用当前长度。
 */
export const STATIC_PERSONA_VERSION = 1;

/* ============================================================================
 * 一、七张闭集表
 *
 * 键一律用**英文 snake_case**（与 `ROOT.key` / `ActionType` / `NpcPersistence` 同一口径）：
 * 它是机器判定用的枚举值，会被写进 DB 快照、被将来的 AI 当作"只能从中挑"的候选集。
 * 中文只出现在注释里 —— Alpha 还没有消费方需要展示人格的中文名，
 * 就不先建一张映射表（空壳映射表迟早变成第二处漂移，见 D-045 决策二）。
 *
 * v1 规模刻意小（7 张表共 53 个取值）；★ v2（T-192 / D-208，AnSen 2026-10-02「太少了，多一些吧」）
 * 扩到 111 个，**只往末尾加**。每个版本各表的长度登记在 `POOL_SIZES_BY_VERSION`，
 * 派生时按版本截取 —— 于是扩表不会让老人换性格（见 `STATIC_PERSONA_VERSION`）。
 * ========================================================================== */

/** 秉性 / 性情（抽 2~3 个）。最"这个人是什么样"的一层 */
export const TRAIT_POOL: readonly string[] = [
  'cautious',        /* 谨慎：先看三分，再走一步 */
  'bold',            /* 胆大：先做了再说 */
  'patient',         /* 耐性：受得住慢 */
  'suspicious',      /* 多疑：先想"他图什么" */
  'curious',         /* 好奇：忍不住多问一句 */
  'stubborn',        /* 固执：认准了不回头 */
  'diligent',        /* 勤勉：手上的活不肯放下 */
  'indolent',        /* 懒散：能拖就拖 */
  'generous',        /* 慷慨：钱财看得轻 */
  'frugal',          /* 惜财：一个铜板也要过手 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'honest',             /* 老实：心里想什么脸上就是什么 */
  'shrewd',             /* 精明：账算得比谁都快 */
  'timid',              /* 胆小：风吹草动先缩脖子 */
  'proud',              /* 心气高：不肯低头 */
  'humble',             /* 谦和：总先说自己不行 */
  'gossipy',            /* 嘴碎：藏不住话 */
  'taciturn',           /* 寡言：三句问不出一句 */
  'sentimental',        /* 念旧：旧东西舍不得扔 */
  'pragmatic',          /* 务实：能吃饱的才算数 */
  'reckless',           /* 莽撞：想到就做 */
  'superstitious',      /* 信鬼神：出门看黄历 */
  'chivalrous',         /* 仗义：路见不平 */
  'grudging',           /* 记仇：一笔一笔都记着 */
  'carefree',           /* 乐天：天塌了先睡一觉 */
  'melancholy'          /* 多愁：看见落叶也叹气 */
];

/** 他在意什么（抽 1~2 个）。比 trait 更靠近"价值判断"的一层 */
export const VALUE_POOL: readonly string[] = [
  'family',          /* 亲眷 */
  'loyalty',         /* 信义 */
  'freedom',         /* 自在 */
  'wealth',          /* 财货 */
  'knowledge',       /* 学问 */
  'reputation',      /* 名声 */
  'safety',          /* 安稳 */
  'duty',            /* 本分 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'craft',              /* 手艺 */
  'propriety',          /* 规矩 */
  'friendship',         /* 交情 */
  'justice',            /* 公道 */
  'comfort',            /* 口腹安逸 */
  'homeland',           /* 故土 */
  'faith',              /* 神佛 */
  'gratitude'           /* 恩情 */
];

/** 待人处事的倾向（抽 1~2 个）。将来的 Intent 倾向权重看它 */
export const TENDENCY_POOL: readonly string[] = [
  'risk_averse',      /* 避风险 */
  'confrontational',  /* 迎面顶 */
  'indirect',         /* 绕着说 */
  'helpful',          /* 肯搭手 */
  'secretive',        /* 藏心事 */
  'deferential',      /* 让三分 */
  'opportunistic',    /* 见机行事 */
  'meticulous',       /* 事事较真 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'talebearer',         /* 爱传话 */
  'slow_to_trust',      /* 慢热：熟了才交底 */
  'meddlesome',         /* 爱管闲事 */
  'peacemaking',        /* 息事宁人 */
  'haggling',           /* 讨价还价 */
  'boastful',           /* 爱吹嘘 */
  'self_reliant',       /* 不求人 */
  'protective'          /* 护短 */
];

/** 性情档位（单值） */
export const TEMPERAMENT_POOL: readonly string[] = [
  'calm',            /* 平和 */
  'warm',            /* 温热 */
  'cold',            /* 冷淡 */
  'irritable',       /* 躁 */
  'sly',             /* 圆滑 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'cheerful',           /* 爽朗 */
  'gloomy',             /* 阴郁 */
  'mild',               /* 温吞 */
  'haughty',            /* 傲 */
  'restless'            /* 急 */
];

/** 说话方式档位（单值）。将来由它 + 职业合成动态 NPC 的台词 */
export const SPEECH_STYLE_POOL: readonly string[] = [
  'concise',         /* 简短 */
  'polite',          /* 客气 */
  'rustic',          /* 土白 */
  'scholarly',       /* 文绉绉 */
  'blunt',           /* 直冲 */
  'evasive',         /* 含糊 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'longwinded',         /* 絮叨 */
  'joking',             /* 打趣 */
  'sharp_tongued',      /* 刻薄 */
  'soft',               /* 软和 */
  'proverbial',         /* 爱说老话 */
  'halting'             /* 磕巴 */
];

/**
 * **稳定内驱**（抽 1~2 个）—— 他这辈子会在意的那几件事。
 *
 * ★ 与 `NpcState.currentGoals[]` 是**两回事**，不得混用（D-049 决策二）：
 * 一个人今天的目标会因为丢了女儿而变；他"在意什么"不会因此重掷。
 * M5-F 的 Quest 发布依赖**可写的当前目标**，而"从 seed 现算的人格"根本写不了 ——
 * 所以把 `coreDrives`（不可变）与 `currentGoals`（可写）分开，是 M5-F 接得上的前提。
 */
export const CORE_DRIVE_POOL: readonly string[] = [
  'protect_family',      /* 护住亲眷 */
  'seek_wealth',         /* 求财 */
  'pursue_cultivation',  /* 求道 */
  'gain_status',         /* 求出头 */
  'preserve_safety',     /* 求个安稳 */
  'repay_debt',          /* 还人情 */
  'seek_truth',          /* 探个真相 */
  'live_quietly',        /* 守着本分过日子 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'master_craft',       /* 把手艺做到头 */
  'find_someone',       /* 找一个人 */
  'return_home',        /* 回乡 */
  'clear_name',         /* 洗清名声 */
  'raise_children',     /* 把孩子拉扯大 */
  'see_the_world',      /* 出去看看 */
  'atone',              /* 赎一桩旧过 */
  'be_remembered'       /* 让人记住 */
];

/** **稳定恐惧**（抽 1~2 个）。与 `coreDrives` 对称 —— 都属于"生成即定稿"的那一半 */
export const CORE_FEAR_POOL: readonly string[] = [
  'death',                /* 死 */
  'poverty',              /* 穷 */
  'betrayal',             /* 被出卖 */
  'losing_family',        /* 失亲 */
  'authority',            /* 官面 */
  'supernatural_unknown', /* 说不清的那些东西 */
  'solitude',             /* 孤单 */
  'disgrace',             /* 丢脸 */
  /* ---- ★ v2（T-192 / D-208）：只往末尾加，不删不改序 ---- */
  'illness',            /* 病 */
  'old_age',            /* 老 */
  'being_forgotten',    /* 被人忘了 */
  'debt',               /* 欠债 */
  'war',                /* 兵祸 */
  'wild_beasts',        /* 山里的畜生 */
  'deep_water',         /* 深水 */
  'past_exposed'        /* 旧事被翻出来 */
];

/* ============================================================================
 * 二、抽样口径
 *
 * 单值字段各抽 1 个；列表字段各抽 min~max 个**互不相同**的。个数本身也是抽出来的
 * （`pickCount`），所以"2 个 trait 的人"和"3 个 trait 的人"都存在。
 * ========================================================================== */

/**
 * 每个字段的**固定 namespace**。新增字段必须新开一个，**不许复用**
 * （复用会让新字段与老字段抽到相关的值）。
 *
 * 这就是"新增字段不改变已有字段"的实现方式：本表只增不改。
 */
export const PERSONA_NAMESPACES = {
  traits: 'personality:traits',
  values: 'personality:values',
  tendencies: 'personality:tendencies',
  temperament: 'personality:temperament',
  speechStyle: 'personality:speechStyle',
  coreDrives: 'personality:coreDrives',
  coreFears: 'personality:coreFears'
} as const;

/** 秉性的抽取区间（架构 §6：traits 是 2~3 个） */
export const TRAIT_MIN = 2;
export const TRAIT_MAX = 3;
/** 其余列表字段抽 1~2 个：多了会变成"什么都沾一点"的糊人格 */
export const LIST_MIN = 1;
export const LIST_MAX = 2;

/** Personality 的**键白名单**（= 架构 §5.4 分类表那一行）。多一个 `goals` / 少一个版本号都算漂移 */
export const PERSONALITY_KEYS = [
  'traits', 'values', 'tendencies', 'temperament', 'speechStyle',
  'coreDrives', 'coreFears', 'generatorVersion'
] as const;

/**
 * 在 `[min, max]` 里**确定性地**取一个整数（闭区间）。
 *
 * 复用 `pickSeeded`（而不是自己 `hashSeed % n`）是为了让"抽样"只有一个实现：
 * 模运算在 2^32 上的偏置虽然可忽略，但两套口径迟早会漂。
 */
function pickCount(min: number, max: number, seed: number, salt: string): number {
  if (max <= min) return min;
  const choices: number[] = [];
  for (let n = min; n <= max; n++) choices.push(n);
  return pickSeeded(choices, seed, salt);
}

/** 列表字段的一次抽取：先定个数，再取**互不相同**的若干个 */
function drawList(pool: readonly string[], min: number, max: number, seed: number, ns: string): string[] {
  return pickSeededUnique(pool, seed, pickCount(min, max, seed, ns + ':count'), ns);
}

/* ============================================================================
 * 三、生成器
 * ========================================================================== */

/**
 * 由**身份种子**派生人格 —— 纯函数：同 seed 永远同一个人格，不碰 `Math.random`。
 *
 * 消费的随机量只有"七组 (seed, salt)"，**没有顺序依赖**：
 * 新增字段只是多一组 namespace，已有字段的结果一位都不动（见文件头"取名空间"）。
 *
 * @param identitySeed  `NpcIdentity.seed` —— **不是** `world.seed`（见文件头最后一节）
 */
export function generatePersonality(identitySeed: number, version: number = PERSONA_VERSION): NpcPersonality {
  /* 不认识的版本号 ⇒ 按当前版本（绝不抛：这是派生，不是校验） */
  const v = POOL_SIZES_BY_VERSION[version] ? version : PERSONA_VERSION;
  const n = POOL_SIZES_BY_VERSION[v]!;
  return {
    traits: drawList(TRAIT_POOL.slice(0, n.traits), TRAIT_MIN, TRAIT_MAX, identitySeed, PERSONA_NAMESPACES.traits),
    values: drawList(VALUE_POOL.slice(0, n.values), LIST_MIN, LIST_MAX, identitySeed, PERSONA_NAMESPACES.values),
    tendencies: drawList(TENDENCY_POOL.slice(0, n.tendencies), LIST_MIN, LIST_MAX, identitySeed, PERSONA_NAMESPACES.tendencies),
    temperament: pickSeeded(TEMPERAMENT_POOL.slice(0, n.temperament), identitySeed, PERSONA_NAMESPACES.temperament),
    speechStyle: pickSeeded(SPEECH_STYLE_POOL.slice(0, n.speechStyle), identitySeed, PERSONA_NAMESPACES.speechStyle),
    coreDrives: drawList(CORE_DRIVE_POOL.slice(0, n.coreDrives), LIST_MIN, LIST_MAX, identitySeed, PERSONA_NAMESPACES.coreDrives),
    coreFears: drawList(CORE_FEAR_POOL.slice(0, n.coreFears), LIST_MIN, LIST_MAX, identitySeed, PERSONA_NAMESPACES.coreFears),
    generatorVersion: v
  };
}

/** 各版本下七张表的长度（★ 只增不改：改了旧版本的长度，就等于改了按旧版本派生的那些人） */
export const POOL_SIZES_BY_VERSION: Readonly<Record<number, Readonly<Record<
  'traits' | 'values' | 'tendencies' | 'temperament' | 'speechStyle' | 'coreDrives' | 'coreFears', number
>>>> = {
  1: { traits: 10, values: 8, tendencies: 8, temperament: 5, speechStyle: 6, coreDrives: 8, coreFears: 8 },
  /* 写字面量、不写 `.length`：将来 v3 再往末尾加，v2 的长度必须仍是这几个数（有断言：当前版本 = 表长） */
  2: { traits: 25, values: 16, tendencies: 16, temperament: 10, speechStyle: 12, coreDrives: 16, coreFears: 16 }
};

/**
 * **拷贝**一份人格。
 *
 * 为什么必须有：`personalityOf()` 的"作者显式定义"那一路直接引用静态表里那个对象，
 * 调用方（将来的 AI / 展示层）mutate 返回值就会**反写 `world-data`** ——
 * 一个不存在于账本里的第二写入路径。所以对外一律给拷贝
 * （同 `npc-registry.runtimeOverride` 对 `currentGoals` 做拷贝的理由）。
 */
export function clonePersonality(p: NpcPersonality): NpcPersonality {
  return {
    traits: [...p.traits],
    values: [...p.values],
    tendencies: [...p.tendencies],
    temperament: p.temperament,
    speechStyle: p.speechStyle,
    coreDrives: [...p.coreDrives],
    coreFears: [...p.coreFears],
    generatorVersion: p.generatorVersion
  };
}

/* ============================================================================
 * 四、校验（闭集成员判定 + 整对象校验）
 *
 * 用途有二，**共用同一套判据**（不许各写一份）：
 *   ① 读快照（`npc-identity.asPersistentDef`）：库里的值可能是手改过的 / 旧版本残留的；
 *   ② 读作者显式人格（`NpcDef.personality`）：写错了不该顺着世界扩散。
 *
 * 口径与 `npc-registry.runtimeOverride` / `world-repo` 的取值校验一致：
 * **不认识的东西当成"没有"，绝不抛**。
 * ========================================================================== */

const TRAIT_SET = new Set<string>(TRAIT_POOL);
const VALUE_SET = new Set<string>(VALUE_POOL);
const TENDENCY_SET = new Set<string>(TENDENCY_POOL);
const TEMPERAMENT_SET = new Set<string>(TEMPERAMENT_POOL);
const SPEECH_STYLE_SET = new Set<string>(SPEECH_STYLE_POOL);
const CORE_DRIVE_SET = new Set<string>(CORE_DRIVE_POOL);
const CORE_FEAR_SET = new Set<string>(CORE_FEAR_POOL);

export function isNpcTrait(v: unknown): v is string {
  return typeof v === 'string' && TRAIT_SET.has(v);
}
export function isNpcValue(v: unknown): v is string {
  return typeof v === 'string' && VALUE_SET.has(v);
}
export function isNpcTendency(v: unknown): v is string {
  return typeof v === 'string' && TENDENCY_SET.has(v);
}
export function isNpcTemperament(v: unknown): v is string {
  return typeof v === 'string' && TEMPERAMENT_SET.has(v);
}
export function isNpcSpeechStyle(v: unknown): v is string {
  return typeof v === 'string' && SPEECH_STYLE_SET.has(v);
}
export function isNpcCoreDrive(v: unknown): v is string {
  return typeof v === 'string' && CORE_DRIVE_SET.has(v);
}
export function isNpcCoreFear(v: unknown): v is string {
  return typeof v === 'string' && CORE_FEAR_SET.has(v);
}

/**
 * 列表字段判据：**非空、在闭集内、不重复、个数在 `[min,max]` 内**。
 *
 * 为什么要卡"不重复"与"个数"：人格是给 AI 挑词用的候选集，
 * 三个都是 `cautious` 会退化成一个人格档位（而不是"这个人谨慎"）。
 */
function asList(v: unknown, isMember: (x: unknown) => boolean, min: number, max: number): string[] | null {
  if (!Array.isArray(v)) return null;
  if (v.length < min || v.length > max) return null;
  const out: string[] = [];
  for (const x of v) {
    if (!isMember(x)) return null;
    out.push(x);
  }
  return new Set(out).size === out.length ? out : null;
}

/**
 * 结构化读 + 取值校验：**不认识的形状当成"没有这个人格"**。
 *
 * 白名单是**显式列出来**的（不是 `as NpcPersonality` 一把梭）——
 * 于是"库里那份快照多带了 `currentGoals`"这种事会当场被拒，
 * 而不是变成一个能通过类型检查的假人格。
 *
 * ⚠️ `generatorVersion` **只校验类型、不校验值**：
 * 旧快照的版本号与当前 `PERSONA_VERSION` 不同**是正常情况**，
 * 它只是诊断线索；拿它当"重新生成"的开关会把 D-049 决策一推翻。
 */
export function asPersonality(v: unknown): NpcPersonality | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;

  const traits = asList(o['traits'], isNpcTrait, TRAIT_MIN, TRAIT_MAX);
  if (!traits) return null;
  const values = asList(o['values'], isNpcValue, LIST_MIN, LIST_MAX);
  if (!values) return null;
  const tendencies = asList(o['tendencies'], isNpcTendency, LIST_MIN, LIST_MAX);
  if (!tendencies) return null;
  const coreDrives = asList(o['coreDrives'], isNpcCoreDrive, LIST_MIN, LIST_MAX);
  if (!coreDrives) return null;
  const coreFears = asList(o['coreFears'], isNpcCoreFear, LIST_MIN, LIST_MAX);
  if (!coreFears) return null;

  if (!isNpcTemperament(o['temperament'])) return null;
  if (!isNpcSpeechStyle(o['speechStyle'])) return null;

  const version = o['generatorVersion'];
  if (typeof version !== 'number' || !Number.isFinite(version)) return null;

  return {
    traits,
    values,
    tendencies,
    temperament: o['temperament'],
    speechStyle: o['speechStyle'],
    coreDrives,
    coreFears,
    generatorVersion: version
  };
}
