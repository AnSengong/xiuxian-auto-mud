/**
 * 理解能力（Perception / Interpretation）的**闭集规则表**（M5-C / T-052）。
 *
 * 依据：架构 §11（NPC 理解能力）· §9.4（Knowledge 契约）· D-057（provenance）·
 * D-059 / D-061（parity 口径）· 用户 2026-09-20 / 09-21 的 T-052 口径。
 *
 * ## 这个文件是什么（以及不是什么）
 *
 * 它是**纯数据 + 闭集判定**：不 import 任何规则模块、不读世界、不碰 IO。
 * 「怎么把一句话拼出来」的逻辑在 `domain/perception.ts`；本文件只回答
 * 「这一类现象，够格的人该说什么、不够格的人该说什么、谁算够格」。
 *
 * 与 `data/persona.ts`（人格七张表）· `data/facts.ts`（Canon 事实）同一条纪律：
 * **闭集只增不减**。往表里加一个 `kind` 是安全的；删一个会让存量文本无从解释。
 *
 * ## 为什么"看懂成什么"必须是静态句，而不是拼出来的
 *
 * 见 `world-data.ts` / `architecture §11`：理解能力**永不调 LLM**（铁律 8），
 * 否则 500 个 NPC 就是 500 次调用。所以每一个粒度档位对应**表里的一句现成话**。
 * 唯一的例外是 `{name}` 这一个槽位（见下）—— 它填的是**事件自己带来的展示名**，
 * 不是任何变形 / 摘要 / 改写。
 *
 * ## `{name}` 槽位的唯一用途
 *
 * 事件的语义标签可以带一个**具体名称**（`EventNameRef{id,label}`，例如 `青冥剑诀`）。
 * 只有"够格"的 NPC 才会走 `named` 那一档，于是：
 *
 * ```
 * 够格：'那人使的像是青冥剑诀。'        ← {name} 填的是 label
 * 不够格：'那人使的是一手术法，看不出是哪一路。'  ← 连 name 都不碰
 * ```
 *
 * ★ **`label` 之外的任何东西都不许进句子** —— 尤其 `EventNameRef.id`（内部标识）。
 * 「内部 id 泄漏成世界观」是被明令禁止的（用户 §七），由 `perception.test.ts` 的断言钉着。
 */
import type { SemanticKind } from '../types.ts';

/* ============================================================================
 * 一、能力层（NPC 侧）与理解粒度（产出侧）—— 两个不同的问题，别混
 * ========================================================================== */

/**
 * **能力层** —— 「这个 NPC 自己处在哪一档」（由**当前**修为 / 职业决定）。
 *
 * | 档 | 判据（`capabilityOf`） | 含义 |
 * |---|---|---|
 * | `generic` | 其余 | 普通感官层：看得见，但叫不出名堂 |
 * | `occupation_aware` | **当前**职业 ∈ `RECOGNIZING_OCCUPATIONS` | 行内人：认得本行的现象 |
 * | `cultivation_aware` | **当前**修为 >= `CULTIVATION_REALM_MIN` | 修士：认得修炼相关的现象 |
 *
 * ⚠️ **不是四层**：`specialized` 不是"能力层"，而是"这一次够格的人**确实读到了名称**"
 * 这个**结果**（见 `PERCEPTION_LEVELS`）。把两者混成一个字段，就会出现
 * "他是 SPECIALIZED 级的人"这种说不通的话 —— 修为 / 职业是**人**的属性，
 * 认出某个具体名字是**这一次理解**的属性。
 */
export const PERCEPTION_CAPABILITIES = ['generic', 'occupation_aware', 'cultivation_aware'] as const;
export type PerceptionCapability = (typeof PERCEPTION_CAPABILITIES)[number];

/**
 * **理解粒度** —— 「这一条 `perceived` 有多细」。
 *
 * 前三档与能力层同名（外行 / 行内 / 修士），第四档 `specialized` 表示
 * "**读到了事件携带的具体名称**"。它是 `capability` 的**下界提升**，不是新的人。
 */
export const PERCEPTION_LEVELS = [
  'generic', 'occupation_aware', 'cultivation_aware', 'specialized'
] as const;
export type PerceptionLevel = (typeof PERCEPTION_LEVELS)[number];

/**
 * 修为到哪一档算"修士"。
 *
 * `world-data.REALMS` 的下标口径：`0 = 凡人`、`1 = 炼气一层`。
 * 所以 1 = "入过道" —— 与 PRD §29「凡人 → 炼气」那道门是同一条线。
 */
export const CULTIVATION_REALM_MIN = 1;

/* ============================================================================
 * 二、职业族群（闭集）
 * ========================================================================== */

/**
 * 有"职业辨识力"的职业，按行当分组。
 *
 * ★ 为什么按行当分组而不是一个大集合：`gate.occupations` 要能表达
 * "铁匠懂锻造、药师懂丹药" —— 一个扁平集合会让铁匠也认得丹炉。
 *
 * ⚠️ 取值是**中文档位**（与 `NpcDef.occupation0` / `NpcState.currentOccupation` 同一套口径）：
 * 职业在这一层是"世界里的说法"，不是机器枚举 —— 与 `data/persona.ts` 刻意用英文
 * （那是给 AI 挑词的闭集）不同，这两种用途本就该用两种写法。
 */
export const TRADE_OCCUPATIONS = {
  /** 与炉火打交道的手艺人 */
  smith: ['铁匠', '工匠'],
  /** 与药石打交道的 */
  healer: ['药师', '丹师', '大夫'],
  /** 与买卖打交道的 */
  merchant: ['掌柜', '货郎', '商人', '茶博士']
} as const;

/**
 * 全部"够格认得本行现象"的职业（**排序后**，供 `capabilityOf` 判定）。
 *
 * ⚠️ 排序不是装饰：本仓库的确定性红线是"结果不得依赖 `Object.keys` 的插入顺序"
 * （T-073 / T-048 都踩过）。这里虽然只是做**成员判定**（顺序无关），
 * 但把它固定下来可以让"以后改成需要遍历"的那天不踩坑。
 */
export const RECOGNIZING_OCCUPATIONS: readonly string[] = [
  ...TRADE_OCCUPATIONS.smith,
  ...TRADE_OCCUPATIONS.healer,
  ...TRADE_OCCUPATIONS.merchant
].sort();

/* ============================================================================
 * 三、识别门槛与三档说法
 * ========================================================================== */

/**
 * 「谁够格认出这一类现象」。
 *
 * 两个条件之间是 **或**（满足其一即够格）：
 *  - `minRealm`：**当前**修为达到门槛（修士看得懂修炼的事）；
 *  - `occupations`：**当前**职业在集合内（行家看得懂本行的事）。
 *
 * 为什么是"或"而不是"且"：这两条回答的是**两群不同的人**
 * （"懂修炼的" 与 "懂这一行的"），要求同时满足会把两群人都挡在外面。
 *
 * ⚠️ 缺省（两个都缺）⇒ **没人够格** ⇒ 所有人只拿到 `outside`。
 * 那是一条合法的规则（"这件事谁都看不真切"），不是漏配。
 */
export interface RecognitionGate {
  minRealm?: number;
  occupations?: readonly string[];
}

/**
 * 某一类现象的**三档说法**（全部是静态句，闭集）。
 *
 * | 字段 | 谁拿到 | 出现具体名称吗 |
 * |---|---|---|
 * | `outside` | **不够格**的人 | ❌ 绝不 |
 * | `informed` | 够格、但事件**没给**名称 | ❌ 只知道是哪一路 |
 * | `named` | 够格、且事件**给了**名称 | ✅ 只有 `{name}` 一处，填 `label` |
 */
export interface DomainPerception {
  gate: RecognitionGate;
  /** 外行看到的：只描述**现象**，与专业名称无关 */
  outside: string;
  /** 够格但事件没给名称时的说法："看得出是哪一路，说不出是哪一门" */
  informed: string;
  /** 够格且事件给了名称时的说法。**必须恰好含一个 `{name}`**（有断言钉着） */
  named: string;
}

/** `named` 里唯一的占位符。填的是 `EventNameRef.label`，**永远不是 `id`** */
export const NAME_SLOT = '{name}';

/**
 * 规则表本体：**语义类别 → 三档说法 + 识别门槛**。
 *
 * 类型是 `Record<SemanticKind, DomainPerception>`（不是 `Partial<...>`）：
 * `SEMANTIC_KINDS` 一加新档位，这里**编译期就会报缺** —— 于是不会出现
 * "某类现象谁也解释不了"的静默空洞。这正是"闭集"该有的样子。
 */
export const PERCEPTION_TABLE: Record<SemanticKind, DomainPerception> = {
  cultivation_learn: {
    gate: { minRealm: CULTIVATION_REALM_MIN },
    outside: '那人静坐了许久，再睁眼时神色像是得了什么好处。',
    informed: '那人得了一门功法，正在引气入体。',
    named: '那人习成的功法是' + NAME_SLOT + '。'
  },
  technique_cast: {
    gate: { minRealm: CULTIVATION_REALM_MIN },
    outside: '那人抬手一挥，那边的东西就应声断了。',
    informed: '那人使的是一手术法，看不出是哪一路。',
    named: '那人使的像是' + NAME_SLOT + '。'
  },
  breakthrough: {
    gate: { minRealm: CULTIVATION_REALM_MIN },
    outside: '那人周身忽然鼓荡起一股气，隔着老远也觉得发闷。',
    informed: '有人在破境，气机走得很急。',
    named: '那人破的是' + NAME_SLOT + '这一关。'
  },
  forge: {
    gate: { occupations: TRADE_OCCUPATIONS.smith },
    outside: '那人对着一块料子敲打起来，火星四溅。',
    informed: '那是在打一件器物，火候还差着。',
    named: '那是在打' + NAME_SLOT + '。'
  },
  alchemy: {
    gate: { occupations: TRADE_OCCUPATIONS.healer },
    outside: '那人守着一炉东西，摆弄些草叶，气味很冲。',
    informed: '那是在煎药炼丹，药味绕了半条街。',
    named: '那炉里炼的是' + NAME_SLOT + '。'
  },
  trade: {
    gate: { occupations: TRADE_OCCUPATIONS.merchant },
    outside: '两个人在那儿递了几样东西，说了几句。',
    informed: '那是一桩买卖，价还没谈拢。',
    named: '他们过手的是' + NAME_SLOT + '。'
  }
};

/* ============================================================================
 * 四、闭集判定（解析侧复用，不抛）
 * ========================================================================== */

/** 这个 `kind` 登记过吗（**闭集判定**：不认识的语义标签一律走安全降级） */
export function isSemanticKind(v: unknown): v is SemanticKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(PERCEPTION_TABLE, v);
}

/**
 * 按 `kind` 取规则。**未登记 ⇒ `undefined`**（调用方据此安全降级到事件原文）。
 *
 * 为什么不直接 `PERCEPTION_TABLE[kind]`：`kind` 可能来自"库里读回来的 / 手写坏的"
 * 事件对象，用它直接索引会得到一个 `undefined` 并顺着往下炸 —— 本函数把
 * "不认识的形状当成没有"这条口径收在一处（同 `asKnowledge` / `runtimeOverride`）。
 */
export function perceptionDef(kind: unknown): DomainPerception | undefined {
  return isSemanticKind(kind) ? PERCEPTION_TABLE[kind] : undefined;
}

/**
 * 当前值 → 能力层。**全仓唯一的能力判定口径**（规则层不得再写第二份）。
 *
 * 两条判据用的是**当前值**（`npcDefOf().realm` / `.currentOccupation`），
 * **绝不是** `identity.realm0` / `occupation0` —— 出身是"出生时是什么"，
 * 而"此刻懂不懂"必须看此刻（T-046 / T-049 已钉死这条）。
 *
 * 修为优先于职业：一个既是铁匠又是修士的人，按 `cultivation_aware` 计
 * （他懂的东西是职业那一档的超集 —— 至少在本表的两道门槛下成立）。
 */
export function capabilityOf(realm: number, occupation: string): PerceptionCapability {
  if (typeof realm === 'number' && Number.isFinite(realm) && realm >= CULTIVATION_REALM_MIN) {
    return 'cultivation_aware';
  }
  if (typeof occupation === 'string' && RECOGNIZING_OCCUPATIONS.includes(occupation)) {
    return 'occupation_aware';
  }
  return 'generic';
}

/**
 * 这个（当前值）够不够格认出这一类现象。
 *
 * `occupations` 那一支**按当前职业**判 —— 出身职业（`occupation0`）不参与：
 * 一个人改行之后，"他现在懂不懂这一行"当然跟着现在走。
 */
export function passesGate(gate: RecognitionGate, realm: number, occupation: string): boolean {
  if (typeof gate.minRealm === 'number'
    && typeof realm === 'number' && Number.isFinite(realm) && realm >= gate.minRealm) {
    return true;
  }
  if (gate.occupations && typeof occupation === 'string' && gate.occupations.includes(occupation)) {
    return true;
  }
  return false;
}
