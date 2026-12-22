/**
 * **静态奖励表** —— 奖励的**唯一数值来源**（M5-F / T-066）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md`
 * **§22.2**（Narrative / Power 两分）· **§22.3**（"奖励数值来自**静态奖励表**，
 * 绝不来自 LLM 文本"）· `TASKS.yaml` 的 T-066。
 *
 * ============================================================================
 * 一、一句话
 * ============================================================================
 *
 * > **给什么、给多少，全在这张表里。** AI 能决定的只有"请求哪几个 tag"，
 * > 而且还要过 Budget 的封顶（§22.3）。
 *
 * 于是这几件事在**结构上**写不出来：
 *   · "AI 文本里写了 10000 灵石" ⇒ 表里根本没有"自定义数量"这个口子；
 *   · "给一件不存在的法宝" ⇒ `item` 字段只能填 `ITEMS` 里真实存在的键（有定向断言）；
 *   · "给一个表外奖励" ⇒ 键是 `RewardTag`（`data/canon.ts` 的闭集），插不进表外键。
 *
 * ============================================================================
 * 二、两分：Power 与 Narrative（§22.2，**这是本表最重要的列**）
 * ============================================================================
 *
 * | `kind` | 计入 `power` 吗 | 谁能给多少 |
 * |---|---|---|
 * | `power`（修为 / 灵石） | ✅ | **只能由 Progression Budget 封顶** |
 * | `item`（实物） | ✅（也占战力预算） | 同上 |
 * | `narrative`（见闻 / 人情 / 名声） | ❌（`power: 0`） | 可以很慷慨 |
 *
 * ★ `power` 这一列是 `rewardBudget().powerCap` 唯一度量的量。`narrative` 类
 * 一律 `power: 0`，因此**不受封顶影响** —— 这正是 §22.3「越级成功 ⇒ Narrative 拉满、
 * Power 仍按 powerCap 封顶」能同时成立的原因。
 *
 * ============================================================================
 * 三、数值口径（为什么是这几个数）
 * ============================================================================
 *
 * - **单次任务能给的修为总和 < 凡人→炼气一层的门槛（`REALM_COST[0] = 30`）**：
 *   `cult_minor(6) + cult_major(18) = 24`。于是「一次任务直接把你送进炼气」在数值上
 *   就不可能（T-066 的 acceptance 点名"炼气玩家不能靠一次越级任务直接筑基"，
 *   这一条比它更严：**连凡人→炼气都跨不过去**）。有定向断言钉着这个不等式。
 * - **灵石** 与 **物品** 走既有数据（`stones` / `ITEMS`），不新增货币、不新增资源维度。
 * - 数值**偏保守**是刻意的：Alpha 阶段"少给"不会毁掉手感，"多给"会。
 */
import type { RewardTag } from './canon.ts';
import { REWARD_TAGS } from './canon.ts';
/* ★ 实物奖励**只能是 `ITEMS` 里真实存在的键**：这里 import 它，是为了让
   "表里写了一件不存在的物品"在测试里可被断言（`tests/progression.test.ts` ㉓）。 */
import { ITEMS } from '../world-data.ts';

/** 奖励的**性质**（§22.2 的两分 + 实物） */
export type RewardKind = 'power' | 'narrative' | 'item';

export interface RewardSpec {
  /** 与表的键相同（便于在纯函数里带上身份，不必回头查表） */
  tag: RewardTag;
  kind: RewardKind;
  /** **战力点数**：`powerCap` 唯一度量的量。`narrative` 恒为 0 */
  power: number;
  /** 修为增量（走 `store.gainCult()`，那是全仓唯一的修为入口） */
  cult?: number;
  /** 灵石增量（走 `p.stones`，既有字段） */
  stones?: number;
  /** 物品名（**必须是 `ITEMS` 的键**） */
  item?: string;
}

/**
 * 静态奖励表本体。**加一条 = 加一行**（同时要在 `data/canon.ts` 的 `REWARD_TAGS` 加名字）。
 *
 * ⚠️ 类型是 `Record<RewardTag, RewardSpec>` —— 少写一个 tag **编译就过不去**，
 * 于是"闭集里声明了、表里却没有"这种半截状态在结构上不存在。
 */
export const REWARDS: Record<RewardTag, RewardSpec> = {
  /* ---- Power：修为（唯一的修为来源标签） ---- */
  cult_minor: { tag: 'cult_minor', kind: 'power', power: 1, cult: 6 },
  cult_major: { tag: 'cult_major', kind: 'power', power: 3, cult: 18 },

  /* ---- Power：灵石 ---- */
  stones_minor: { tag: 'stones_minor', kind: 'power', power: 1, stones: 10 },
  stones_major: { tag: 'stones_major', kind: 'power', power: 3, stones: 60 },

  /* ---- Power：实物（数值取自既有 ITEMS，不新造物品） ---- */
  item_common: { tag: 'item_common', kind: 'item', power: 1, item: '疗伤丹' },
  item_fine: { tag: 'item_fine', kind: 'item', power: 3, item: '铁叶甲' },

  /* ---- Narrative：见闻 / 人情 / 名声（可以很慷慨，且不占战力预算） ---- */
  knowledge_note: { tag: 'knowledge_note', kind: 'narrative', power: 0 },
  relation_warmth: { tag: 'relation_warmth', kind: 'narrative', power: 0 },
  reputation_rise: { tag: 'reputation_rise', kind: 'narrative', power: 0 }
};

/**
 * 表里全部 tag 的**稳定顺序**（按名字排序）。
 *
 * ★ 排序不是装饰：选奖励时的贪心顺序必须**与调用方传入的数组顺序无关**
 * （否则同一份请求会给出两种结果，幂等就废了）。
 */
export const REWARD_TAG_IDS: readonly RewardTag[] =
  (REWARD_TAGS as readonly RewardTag[]).slice().sort();

/** 按 tag 取规格；表外 tag ⇒ `undefined`（**绝不兜底造一个**） */
export function rewardSpecOf(tag: string): RewardSpec | undefined {
  return Object.prototype.hasOwnProperty.call(REWARDS, tag)
    ? REWARDS[tag as RewardTag]
    : undefined;
}

/**
 * 全表**单次任务**能给出的修为总量（= 所有 `cult` 之和）。
 *
 * ★ 它的用途是**把一条产品口径变成可断言的不等式**：
 *
 * ```
 * maxCultPerQuest() < REALM_COST[0]     ← 一次任务跨不过"凡人 → 炼气一层"
 * ```
 *
 * 于是"越级不能越级兑现"（T-066 的 acceptance）不是靠人记着，而是靠算术保证的。
 */
export function maxCultPerQuest(): number {
  let sum = 0;
  for (const t of REWARD_TAG_IDS) {
    const v = REWARDS[t].cult;
    if (typeof v === 'number') sum += v;
  }
  return sum;
}

/** 表里全部**实物**奖励（供"必须是真实物品"的断言遍历） */
export function rewardItems(): string[] {
  const out: string[] = [];
  for (const t of REWARD_TAG_IDS) {
    const it = REWARDS[t].item;
    if (typeof it === 'string') out.push(it);
  }
  return out;
}

/** 这件实物在 `ITEMS` 里真的存在吗（表自洽检查用） */
export function rewardItemExists(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(ITEMS, name);
}
