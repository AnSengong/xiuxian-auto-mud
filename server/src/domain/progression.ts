/**
 * Progression / Reward Budget —— **AI 写得再精彩也不给超额战力**（M5-F / T-066）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md`
 * **§22.1–22.5**（奖励两分 / Progression Budget / Task Power Band / 低等级衰减）·
 * `TASKS.yaml` 的 T-066 · 决策见 `D-078`。
 *
 * ============================================================================
 * 一、硬原则（架构 §22.1，抄一遍是为了让它离实现足够近）
 * ============================================================================
 *
 * > **AI 可以生成任务剧情。AI 不得决定玩家成长值是多少。**
 *
 * 于是本模块的全部输出只有两样：**一个上界（`powerCap`）** 与
 * **一份白名单（`allowedTags`）** —— 具体数值全部来自静态表（`data/rewards.ts`）。
 *
 * ============================================================================
 * 二、三个概念，别混（这是本模块最容易写错的地方）
 * ============================================================================
 *
 * | 名字 | 回答的问题 | 谁算它 |
 * |---|---|---|
 * | **绝对档位** `threatTier` | 这条任务**本身**多难（`TRIVIAL` ~ `OVERWHELMING`） | 提案方（T-064 已校验闭集） |
 * | **相对档位** `PowerBand` | 这条任务**对这名玩家**来说多难（同样四档） | `powerBandOf(player, threatTier)` |
 * | **封顶** `powerCap` | 这名玩家**最多**能兑现多少战力 | `rewardBudget()`（由相对档位定） |
 *
 * ★ §22.4 的原话口径（本模块的 `powerBandOf` 就是它的实现）：
 *
 * ```
 * TRIVIAL       任务明显低于玩家  → 做、领 Narrative；Power 很低或 0
 * NORMAL        接近玩家          → 全部
 * DANGEROUS     略高于玩家        → 看 / 旁观 / 调查 / 外围参与 / 影响（正面战斗自担风险）
 * OVERWHELMING  明显高于当前能力  → 看 / 旁观 / 调查 / 外围参与 / 产生影响
 * ```
 *
 * ⚠️ **境界不足不是"禁止接受"**（§22.4 特别强调）：炼气三层遇到筑基级事件，
 * 照样可以偷听 / 调查 / 救普通人 / 传信 / 诱敌 / 设局 / 求援 / 拿 Knowledge /
 * 提前接触 Mainline Hook —— 只是**不能把它一次性兑现成战力**。
 *
 * ============================================================================
 * 三、本模块**不**做什么（T-066 的 out_of_scope）
 * ============================================================================
 *
 * - ❌ 不改既有 `cultivate` / `combat` 的数值口径（一个字都不动）。
 * - ❌ 不做装备 / 境界体系的扩展（不新增成长维度）。
 * - ❌ 不创建 Quest、不写 Player、不发奖励、不调 AI、不碰 DB。
 * - ❌ 不掷骰、不看时间：**纯函数**，同一输入永远同一输出。
 */
import type { Player } from './types.ts';
import { playerStage } from './cultivation/player-stage.ts';
import type { RewardTag, ThreatTier } from './data/canon.ts';
import { THREAT_TIERS } from './data/canon.ts';
import { REALMS } from './world-data.ts';
import { REWARDS, REWARD_TAG_IDS, rewardSpecOf } from './data/rewards.ts';

/* ============================================================================
 * 一、Band 的闭集（**名字的唯一来源是 `data/canon.ts`**，这里只换个说法）
 * ========================================================================== */

/** Power Band = 任务档位（`data/canon.ts` 的 `THREAT_TIERS`，架构 §20 `threatTier`） */
export type PowerBand = ThreatTier;

/** 四档（顺序即"由易到难"，**不许改顺序**：它同时是测试矩阵的轴） */
export const POWER_BANDS: readonly PowerBand[] = THREAT_TIERS;

export function isPowerBand(v: unknown): v is PowerBand {
  return typeof v === 'string' && (POWER_BANDS as readonly string[]).includes(v);
}

/**
 * 每一档**名义上对应的境界**（下标口径同 `REALMS`：0 = 凡人，1~9 = 炼气一~九层，10 = 筑基初期）。
 *
 * ⚠️ 它是"这条任务按世界设定大概是什么水准"，**不是**门槛 —— 用来推出**相对档位**。
 */
export const BAND_NOMINAL_REALM: Record<PowerBand, number> = {
  TRIVIAL: 0,
  NORMAL: 1,
  DANGEROUS: 5,
  OVERWHELMING: 9
};

/**
 * 相对档位的**松弛量**（境界差多少才算"明显"）。
 *
 * 取 2 的理由（与 `REALMS` 的粒度对齐）：`REALMS` 里炼气每层差 1，
 * 差 2 层已经是"一个层次"的差别；取 1 会把"炼气三层 vs 炼气四层"也判成明显高/低，
 * 那会让奖励抖动得很厉害。
 */
export const BAND_REALM_SLACK = 2;

/**
 * 各档的**战力上界**（`powerCap` 的**唯一数值来源**）。
 *
 * | 档 | cap | 为什么 |
 * |---|---|---|
 * | `TRIVIAL` | 2 | 低阶任务"修为 0 或极低"（§22.5） |
 * | `NORMAL` | 4 | 接近 ⇒ 正常兑现 |
 * | `DANGEROUS` | 5 | 略高 ⇒ 可以给得**稍多**，但正面战斗自担风险 |
 * | `OVERWHELMING` | 2 | §22.4：**不允许"领取全部战力奖励"** |
 *
 * ★ `OVERWHELMING` 的 cap 比 `DANGEROUS` **还低**是刻意的：越级成功换来的是
 * **叙事拉满**（Narrative tag 的 `power` 恒为 0，不受 cap 影响），不是战力。
 */
export const BAND_POWER_CAP: Record<PowerBand, number> = {
  TRIVIAL: 2,
  NORMAL: 4,
  DANGEROUS: 5,
  OVERWHELMING: 2
};

/* ============================================================================
 * 二、三张**分类清单**（改一条分类 = 改奖励手感，必须同时改断言）
 * ========================================================================== */

/** 纯叙事 tag（`power` 恒 0 ⇒ 不受任何 cap 影响，可以很慷慨） */
const NARRATIVE_TAGS: readonly RewardTag[] = [
  'knowledge_note', 'relation_warmth', 'reputation_rise'
];

/** **高阶资源** —— 低阶任务不掉（§22.5）。它是"阶层"而不是"数值"：数值由表给 */
const HIGH_TIER_TAGS: readonly RewardTag[] = ['item_fine', 'stones_major'];

/** **修为 tag** —— 本仓库唯一的修为入口是 `store.gainCult()`（T-065 会用它），这里只挑标签 */
const CULT_TAGS: readonly RewardTag[] = ['cult_minor', 'cult_major'];

/**
 * 各档 Band 的 tag 白名单（**Budget 是"收窄器"，永远不可能放宽**）。
 *
 * `NORMAL` / `DANGEROUS` 取全表：它们的区别在 `powerCap`，不在"能不能给"。
 */
const BAND_ALLOWED: Record<PowerBand, readonly RewardTag[]> = {
  TRIVIAL: [...NARRATIVE_TAGS, 'stones_minor', 'item_common'],
  NORMAL: REWARD_TAG_IDS,
  DANGEROUS: REWARD_TAG_IDS,
  OVERWHELMING: [...NARRATIVE_TAGS, 'stones_minor']
};

/* ============================================================================
 * 三、纯函数：境界口径 / 相对档位 / 预算
 * ========================================================================== */

/** 旧数字仍容错夹界；结构化阶段严格校验，首次筑基仅投影到旧九层任务预算。 */
export function realmIndexOf(player: Player): number {
  if (player?.cultivation) {
    const stage = playerStage(player);
    // Existing quest tables remain bounded to Qi; progression never increases legacy reward caps.
    return stage.realmId === 'foundation' ? 9 : stage.layer;
  }
  const r = player?.realm;
  const max = REALMS.length - 1;
  if (typeof r !== 'number' || !Number.isFinite(r)) return 0;
  return Math.max(0, Math.min(max, Math.trunc(r)));
}

/**
 * **相对档位**（§22.4 的四档，判决口径写死在这里一处）：
 *
 * ```
 * player.realm >= 名义境界 + SLACK   → TRIVIAL       （任务明显低于玩家）
 * player.realm >= 名义境界           → NORMAL        （接近玩家）
 * player.realm >= 名义境界 - SLACK   → DANGEROUS     （略高于玩家）
 * 否则                                → OVERWHELMING  （明显高于当前能力）
 * ```
 */
export function powerBandOf(player: Player, threatTier: ThreatTier): PowerBand {
  const tier: PowerBand = isPowerBand(threatTier) ? threatTier : 'NORMAL';
  const r = realmIndexOf(player);
  const nominal = BAND_NOMINAL_REALM[tier];
  if (r >= nominal + BAND_REALM_SLACK) return 'TRIVIAL';
  if (r >= nominal) return 'NORMAL';
  if (r >= nominal - BAND_REALM_SLACK) return 'DANGEROUS';
  return 'OVERWHELMING';
}

/** Budget 的形状（= 架构 §22.3 的返回值；T-064 的 `RewardBudgetConstraint` 与它结构兼容） */
export interface RewardBudget {
  /** 战力上界（`power` 之和不得超过它） */
  powerCap: number;
  /** 允许的 tag（**已经排序**，于是它的字节是稳定的） */
  allowedTags: RewardTag[];
  /** 本轮的**相对档位**（诊断 / 记日志用；它也决定了 cap） */
  band: PowerBand;
}

/**
 * ★★ **Progression Budget 的唯一实现**（纯函数：不写 world、不写 player、不掷骰、不 IO）。
 *
 * 三条收窄规则（**只删不加** —— 所以"Budget 是收窄器"这句话在代码里就是字面意思）：
 *
 * ```
 * ① 绝对档位是 TRIVIAL / NORMAL ⇒ 删掉高阶资源（item_fine / stones_major）   §22.5
 * ② 相对档位是 TRIVIAL（任务明显低于玩家）⇒ 删掉全部修为 tag               §22.5
 * ③ 玩家境界 ≥ 任务名义境界 + SLACK ⇒ 同样删掉修为 tag                     §22.5 的兜底
 * ```
 *
 * ★ 规则 ① 用的是**绝对档位**、②③ 用的是**相对档位与玩家境界** —— 两个轴各自成立，
 * 不是同一件事的两种写法（"低级任务不给高阶资源"与"高级玩家刷低级任务拿不到修为"
 * 是两条独立的产品口径）。
 */
export function rewardBudget(player: Player, band: PowerBand, threatTier: PowerBand): RewardBudget {
  const b: PowerBand = isPowerBand(band) ? band : 'TRIVIAL';
  const tier: PowerBand = isPowerBand(threatTier) ? threatTier : b;

  const tags = new Set<RewardTag>(BAND_ALLOWED[b]);

  /* ① 绝对低阶任务不掉高阶资源 */
  if (tier === 'TRIVIAL' || tier === 'NORMAL') {
    for (const t of HIGH_TIER_TAGS) tags.delete(t);
  }

  /* ② 任务明显低于玩家 ⇒ 修为奖励 0 */
  if (b === 'TRIVIAL') {
    for (const t of CULT_TAGS) tags.delete(t);
  }

  /* ③ 玩家境界明显高于任务档位 ⇒ 修为奖励 0（与 ② 同口径的兜底，挡的是"band 传错"这一类） */
  if (realmIndexOf(player) >= BAND_NOMINAL_REALM[tier] + BAND_REALM_SLACK) {
    for (const t of CULT_TAGS) tags.delete(t);
  }

  return {
    powerCap: BAND_POWER_CAP[b],
    /* 输出按 `REWARD_TAG_IDS` 的稳定顺序过滤 ⇒ 同一份 Budget 永远同一串字节 */
    allowedTags: REWARD_TAG_IDS.filter((t) => tags.has(t)),
    band: b
  };
}

/* ============================================================================
 * 四、纯函数：从"请求"到"真正给哪几个 tag"
 * ========================================================================== */

/**
 * ★★ **奖励裁剪的唯一实现**（纯函数）。
 *
 * ```
 * 候选 = 请求的 tag ∩ Budget 白名单 ∩ 静态表
 * 顺序 = power 升序 → tag 名升序        ← 确定性，与调用方传入顺序无关
 * 贪心 = 逐个尝试，累计 power 不超过 cap 就收下，否则跳过（继续看下一个）
 * ```
 *
 * ★ 为什么是"升序贪心"而不是"按请求顺序"：
 *   ① 请求数组的顺序不承载语义（T-064 的规范化已经把它排过序），依赖它等于把
 *      "顺序"偷偷变成规则；
 *   ② 升序贪心在同一个 cap 下能收下**更多** tag（叙事与小额奖励优先），
 *      这与 §22.3「Narrative 拉满」的意图一致。
 *
 * ⚠️ **它绝不返回表外的 tag**：候选集来自 `REWARD_TAG_IDS`（静态表的键）。
 */
export function selectRewardTags(
  requested: readonly string[],
  budget: RewardBudget
): RewardTag[] {
  const allowed = new Set<string>(budget.allowedTags);
  const want = new Set<string>(requested);
  const cands = REWARD_TAG_IDS
    .filter((t) => want.has(t) && allowed.has(t))
    .map((t) => REWARDS[t]);
  cands.sort((a, b) => (a.power - b.power) || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  let cum = 0;
  const picked: RewardTag[] = [];
  for (const s of cands) {
    if (cum + s.power > budget.powerCap) continue;
    cum += s.power;
    picked.push(s.tag);
  }
  /* 输出按名字排序（集合语义）：于是"给哪几个 tag"与"选它们的顺序"是两件事 */
  return picked.slice().sort();
}

/** 一次兑现的**具体产出**（纯数据；真正写 Player 的是 T-065） */
export interface RewardGrant {
  power: number;
  cult: number;
  stones: number;
  items: string[];
}

/**
 * 把 tag 列表算成**具体产出**（纯函数；**表外 tag 零产出**）。
 *
 * ★ 它是"奖励数值只来自静态表"的落点：本函数**只认表**，没有任何"按 tag 名猜数值"的分支。
 * 修为增量算出来后由 T-065 交给 `store.gainCult()` —— **本模块不碰 Player**。
 */
export function grantOf(tags: readonly string[]): RewardGrant {
  let power = 0;
  let cult = 0;
  let stones = 0;
  const items: string[] = [];
  for (const t of tags) {
    const s = rewardSpecOf(t);
    if (!s) continue;                             /* 表外 ⇒ 零产出（不兜底、不猜） */
    power += s.power;
    if (typeof s.cult === 'number') cult += s.cult;
    if (typeof s.stones === 'number') stones += s.stones;
    if (typeof s.item === 'string') items.push(s.item);
  }
  items.sort();
  return { power, cult, stones, items };
}
