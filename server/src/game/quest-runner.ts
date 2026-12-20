import { canAbandonHandover } from '../domain/quest-proposal.ts';
export { ENTRUST_MIN_FAMILIARITY, ENTRUST_CHANCE_ACQUAINTANCE, ENTRUST_CHANCE_FRIEND, issuerWillEntrust, hasUnfinishedQuestFrom } from '../domain/quest-entrust.ts';
import { ENTRUST_MIN_FAMILIARITY, ENTRUST_CHANCE_ACQUAINTANCE, ENTRUST_CHANCE_FRIEND, issuerWillEntrust, hasUnfinishedQuestFrom } from '../domain/quest-entrust.ts';
import { configuredSectPeer } from '../domain/data/sects.ts';
import {peerQuestControls} from '../domain/sect-peer-interaction.ts';
import { commissionStoryPrefix } from '../domain/chapter-story.ts';
/**
 * 任务发布编排（T-076）—— **世界长出的机会** ⇒ **NPC 当面发布** ⇒ 玩家任务簿 / 任务视图。
 *
 * 依据：`TASKS.yaml` 的 **T-076**（用户 2026-09-23 裁决：F-2 之后接"动态任务**接入**"，
 * 选 ① = 接到**玩家可感知**的那一端）· 上游 T-058（机会信号）/ T-064（提案契约 + Validator）/
 * T-065（`applyQuestProposal` 唯一产生者）/ T-066（Reward Budget）/ T-067（玩家知识）/
 * T-068（Bridge）。取舍见 `DECISIONS` **D-086**。
 *
 * ============================================================================
 * 一、它接的那根断线（T-058~T-069 全部 `out_of_scope` 的部分）
 * ============================================================================
 *
 * M5-F 把"引擎"造齐了：机会检测（T-058）· 提案契约与十一项校验（T-064）·
 * 唯一落地口（T-065）· 奖励封顶（T-066）· 完成判定与 Bridge（T-068）。
 * 但**一根电路都没接**（各 TASK 的 evidence 明写"未接线"）：
 *
 * ```
 * 世界机会（world.questOpportunities）──► ✗ 无消费者 ⇒ 任务永远不会诞生
 * ```
 *
 * 本模块就是那个消费者，而且**只走规则路径**（用户口径：AI 关闭时也必须走得通）：
 *
 * ```
 * opportunitiesOf(world)                     ← 只读世界已有的机会（T-058 产出）
 *   → 选发布者（必须在**玩家当前所在地**，确定性取 id 最小者）
 *   → 规则派生一份 QuestProposal（模板 + 静态表，零随机、零墙钟、零 AI）
 *   → applyQuestProposal()                    ← T-065 唯一产生者（十一项校验 + Budget 裁剪）
 *   → 产出「NPC 当面交代」的权威事件（self + memo）
 * ```
 *
 * ⛔ **它不做**：不生成剧情文案（`premise`/`motivation` 是**模板文本**，来自静态表）·
 * 不调 LLM（本文件不 import 任何 `ai*`）· 不写世界（只写玩家 + 产出事件）·
 * 不自己往 `questLog` 里塞东西（唯一写入口是 `applyQuestProposal`）。
 *
 * ============================================================================
 * 二、为什么"发布给谁"是**确定的**（本模块最要紧的一条设计）
 * ============================================================================
 *
 * `QuestOpportunity` 是**世界级**的，契约里**没有玩家字段**（`types.ts` §QuestOpportunity）。
 * 所以"这条机会该发给谁"不能从机会本身读出来。本模块的答案是一条**结构性**规则：
 *
 * > **机会 + 当面 = 一次发布。**
 * > 发布者是**玩家此刻所在地**的当值 NPC；玩家与他在同一处 ⇒ 这段机会就落到这名玩家头上。
 *
 * 于是收件人**不需要新契约**（不加 `playerId`），而且完全确定：
 * 同一个世界状态 + 同一个玩家位置 ⇒ 同一条任务、同一个发布者、同一串字节。
 * （机会是世界的，是否落到我头上取决于**我在不在场** —— 与 `talk` / `buy` 那条既有口径一致。）
 *
 * ============================================================================
 * 三、模板（v1：四类机会 → 一项目标，全部取自 SUPPORTED_OBJECTIVE_KINDS）
 * ============================================================================
 *
 * | 机会 kind | 发布者 | 目标 | 奖励 tag | 类型 / 档位 |
 * |---|---|---|---|---|
 * | `world_threshold` | 当值 NPC | `go(机会地点)`，已去过则改去**未去过的邻处** | `knowledge_note` + `stones_minor` | `investigate` / `NORMAL` |
 * | `faction_changed` | 当值 NPC | 同上 | `stones_minor` + `reputation_rise` | `investigate` / `NORMAL` |
 * | `knowledge_changed` | **知情的那位**（`sourceNpcId`，且须在场）；否则当值 NPC | 未与他说过话 ⇒ `talk(他)`；说过 ⇒ `discover(canon 事实)` | `knowledge_note` | `investigate` / `TRIVIAL` |
 * | `relation_band` | **关系跨档的那位**（须在场）；否则当值 NPC | `talk(另一位还没谈过的当值 NPC)` | `relation_warmth` | `persuade` / `TRIVIAL` |
 *
 * 三条硬规则（每条都有定向断言）：
 *
 * 1. **目标必须"还没做过"**：`go` 只挑玩家**没去过**的地点（先看机会地点，再看它的邻处，
 *    按 `(n,s,e,w)` 稳定顺序）；`talk` 只挑**还没谈过**的 NPC。挑不到 ⇒ **不发**（"空白牌"）。
 *    另有一道兜底：派生前再问一次 `isObjectiveSatisfied()`，已满足就不发 ——
 *    免得世界里长出一条**出生即完成**的任务（结算语义归 T-078）。
 * 2. **奖励只取"任何档位都被允许"的 tag**：叙事类（`knowledge_note` / `relation_warmth` /
 *    `reputation_rise`，power 0）与 `stones_minor`（power 1 ≤ 最小 `powerCap` = 2）。
 *    高资源（`item_fine` / `stones_major`）与修为档（`cult_*`）留给 T-078 的档位设计。
 * 3. **不碰 Canon 秘密 / 不挂 Hook / 不引 `direct_conflict`**：`mainlineHooks: []` ·
 *    `possibleConsequences` 里绝不出现 `direct_conflict`（否则 `OVERWHELMING` 档会被
 *    `band_participable` 正当拒绝）· 不引用 `visibility: 'secret'` 的事实。
 *
 * ★ **奖励时机（T-078 起改变，登记在 D-087）**：发布**只锁定**奖励
 * （`applyQuestProposal` 已不再发放），真正的发放点是 `settleQuestRewards()` ——
 * 它要求"**玩家接下 + 目标全达成 + 未过期 + 未发过**"四条同时成立。
 *
 * ★ **发布 ≠ 接受（T-080）**：本模块产出的任务一律是 `offered`
 * （**不写** `acceptedTick`）；"我接下了"只能由 `quest_accept` 动作写。
 *
 * ============================================================================
 * 四、与 AI 的边界（用户口径：不要把这一轮说成"AI 自动生成任务"）
 * ============================================================================
 *
 * 本轮**不接**"②让 AI 生产任务"：`kind: 'quest_proposal'` 仍挂在
 * `domain/ai-view.ts` 的 `VIEW_UNIMPLEMENTED_KINDS`，**没有任何调用方**（T-076 不碰它）。
 * 本模块产出的一切都是**模板文本 + 静态表**，AI 关闭时逐字节相同（AI 在这条路上根本不存在）。
 */
import type {
  ExitDir, GameEvent, IncidentKind, IncidentRecord, Player, PlayerQuest, QuestClosedReason, QuestObjective, WorldState
} from '../domain/types.ts';
import { INCIDENT_KINDS } from '../domain/types.ts';
/* ★ T-096：世界事件 ⇒ 委托（发布者、目标、文案都从事件记录与内容表取） */
import { activeIncident, incidentKindOf } from '../domain/incident.ts';
import { INCIDENTS } from '../domain/data/incidents.ts';
import { opportunitiesOf } from '../domain/quest-opportunity.ts';
import type { QuestOpportunity } from '../domain/types.ts';
import {
  applyQuestProposal, entrustedRecently, incidentClosedReasonOf, isObjectiveSatisfied, questStateOf, recentLetDownFrom, rewardTextOf, validateQuestProposal,
  type QuestProposal, type QuestState
} from '../domain/quest-proposal.ts';
import { npcDefsAt, npcDefOf } from '../domain/npc-registry.ts';
import { LOCATIONS, SHICHEN } from '../domain/world-data.ts';
import { WORLD_TICK_MS } from '../shared/config.ts';
/* ★ 本轮修复：选择卡的**委托卡**要带上"接受前该知道的时限" —— 与任务面板 / 核对弹窗同一份文案口径。
   `offerViewForSnapshot` 是那份文案的填入口（domain 层不读 env，所以换算分钟这一步留在装配层）。 */
import { offerViewOf, pendingCommissionOf, type OfferView } from '../domain/offer.ts';
import { commissionInvalidReason, lockCommissionQuest, type CommissionOffer } from './npc-commission.ts';
import { offerSectErrand } from '../domain/sect-errand.ts';
/* ★ T-128：「生人不托」与"他自己也听说过"的判据（与进门反应 / M8 社交同一套分档；知识只经按查看者过滤的读口） */
import { familiarityOf } from '../domain/social.ts';
import { relationOf } from '../domain/relations.ts';
/* ★ T-130：「今天他想不想开口」的确定性概率 —— 用仓内同一个哈希，不碰 Math.random */
import { hashSeed, worldSeedOf } from '../domain/store.ts';
import { asFactRef, knowledgeVisibleTo, sameFactRef } from '../domain/facts.ts';

/* ============================================================================
 * 一、常量（全是"口径"，不是旋钮）
 * ========================================================================== */

/**
 * 能当发布者的分层区间：**tier1 ~ tier2**（掌柜 / 药师 / 铁匠 / 老道士 / 猎户）。
 *
 * · 为什么排除 **tier0**：他们是**背景板**（茶博士、乞儿、樵夫、货郎）—— 让他们发布任务
 *   会让"委托"这件事掉价，而且他们本来就不承载因果（架构 §14.2）。
 * · 为什么排除 **tier3**（核心因果 NPC）：李慕白有**专属脚本线**（T-063 的认知接入、
 *   F-2 刚收口的开场戏收束）—— 把他当成通用布告栏会与他的台词 / 离场语义打架
 *   （实测：`newWorld()` 里他就在酒肆，若不排除，他就是酒肆 id 最小的那个"发布者"）。
 */
const PUBLISHER_MIN_TIER = 1;
const PUBLISHER_MAX_TIER = 2;

/**
 * ★ **T-128：宗门里的三位不发规则委托**（接引弟子 / 考核执事 / 考核长老）。
 *
 * 他们守着入宗考核：托一个还没入门的人下山跑腿，题材上说不通
 * （2026-09-27 真人试玩实测：江砚托凡人去镇中心找茶博士）。他们的台词与脚本不受影响。
 */
const SECT_STAFF: ReadonlySet<string> = new Set(['yinjie_dizi', 'kaohe_zhishi', 'kaohe_zhanglao']);

/**
 * ★ **T-128：规则委托接下之后的期限**（刻）。24 → 72。
 *
 * 每个动作都推 1 个时辰 ⇒ 24 刻 ≈ 24 次动作 ≈ 现实里 3~5 分钟（2026-09-27 真人试玩实测：
 * 江砚那件第 28 刻接下、第 52 刻到期，中间只过了 3 分钟），玩家顺手去打几只野物就过期了。
 * 上限仍受 `MAX_EXPIRY_TICKS`（96）夹着。
 */
/* ★ T-174c → T-175：时钟改成 2.5 分钟一刻之后回到 **72**（≈ 3 小时；144 刻会是 6 小时，太长）。
   上限 `MAX_EXPIRY_TICKS` 仍是 192（放得下）。 */
export const RULE_QUEST_EXPIRY_TICKS = 72;

/* ============================================================================
 * 二、发布者选择（**纯读、确定性**）
 * ========================================================================== */

/** 此刻站在 `loc`、够格发布任务的 NPC（按 **id 升序** —— 结果不许依赖 `Object.keys` 顺序） */
function publishersAt(world: WorldState, loc: string): ReturnType<typeof npcDefsAt> {
  return npcDefsAt(world, loc)
    .filter((d) => d.tier >= PUBLISHER_MIN_TIER && d.tier <= PUBLISHER_MAX_TIER
      && world.npc[d.id]?.departed !== true
      && !SECT_STAFF.has(d.id) && !configuredSectPeer(d.id))                                   /* ★ T-128 */
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * ★ **T-130：要熟到这个数，他才把事托给你**（T-128 的"生人不托"**收紧**）。
 *
 * T-128 的门槛是"面熟"（`familiarityOf === 'acquaintance'`，即 `score >= 1`），
 * 而点一次交谈就写一条"他和我搭过话"（`score +1`）；再加上寒暄每天只计一次
 * （`relations.ts` 的 `perDay: 1`）⇒ **熟悉度一天最多 +1、最快第三个世界日**才够格。
 * 病灶（2026-09-28 真人试玩）：10:26:15 第一次点王掌柜、10:26:18 第二次就被托了事。
 *
 * ⚠️ 提防你的人不托：`wary` **单独判**（碰壁 `bad` 也会加熟悉度，只看 `familiarity` 会漏）。
 * ⚠️ 买卖 / 共经大事 / 替他办成事照常每次加分："一起做过事"比"多搭几次话"更算数。
 * 病灶（2026-09-27 真人试玩）：第一次开口，NPC 就把"有件事，想请你去办"塞过来 ——
 *
 * ⚠️ 世界事件（`incident`，例如山林异兽）**不走这条**：出了事、谁撞上都会求一声 ——
 * 那是发布端按机会 kind 单独放行的（见 `publishQuestsForPlayer`）。
 * AI 支线在 runtime 的派发条件里也调它（生人不花那一次模型调用）。
 */


/** ★ T-130：够格之后，他**今天会不会开口**（按世界日掷一次的确定性概率，见 `entrustRollPasses`） */





/**
 * ★ **T-130：「今天他想不想开口」** —— 主动托付是**低概率**的，且**按世界日掷一次**。
 *
 * 为什么不是"每次交谈掷一次"：那样连点五次交谈 ≈ 100% 出委托，概率形同虚设。
 * 种子含 `world.day` ⇒ **同一个人同一天的结果恒定**（连点刷不出来），换一天才可能变；
 * 与仓内其它随机一样用 `hashSeed`（纯函数 ⇒ parity 不受影响），**不碰 `Math.random`**。
 *
 * ⚠️ 世界事件（`incident`）**不走这条**：出了事，谁撞上都会求一声（见 `publishQuestsForPlayer`）。
 */
export function entrustRollPasses(world: WorldState, player: Player, issuerId: string): boolean {
  const st = world.npc[issuerId];
  if (!st) return false;
  const rate = familiarityOf(relationOf(st, player.id)) === 'friend'
    ? ENTRUST_CHANCE_FRIEND
    : ENTRUST_CHANCE_ACQUAINTANCE;
  const day = typeof world.day === 'number' && Number.isFinite(world.day) ? Math.trunc(world.day) : 0;
  const r = (hashSeed(worldSeedOf(world), 'entrust', player.id, issuerId, day) >>> 0) / 0x100000000;
  return r < rate;
}

/* ============================================================================
 * ★ T-148：**"玩家主动提出帮忙 ⇒ 免掷"**（用户 2026-09-29 裁决：**一天一次**）
 * ============================================================================
 *
 * ## 病灶
 * `entrustRollPasses` 是**按世界日掷一次**的（种子含 `world.day`）⇒ 同一天里你怎么说、
 * 说几次，结果完全一样。于是最坏情况是：
 *
 * > 玩家："要不我替你去看看？" —— NPC 照常答一句别的，**什么也没发生**。
 *
 * 玩家做了这件功能**专为它而设**的动作，却可能因为"今天掷点没过"而彻底没反应。
 *
 * ## 修法（最小切片）
 * 给派发条件加**第二条入口**：这一轮玩家**有自由发言** ⇒ 免掷（**只**绕开 `entrustRollPasses`）。
 * 其余闸门**一个都不放宽**：`sideQuestCovers`（名单 / tier ≥ 1 / 在世）·
 * `aiSideQuestCooling`（12 刻 / 失约 36 刻）· `issuerWillEntrust`（熟悉度 ≥ 3 且非 wary）照旧。
 * ⇒「生人说一句"我替你去办"就有委托」**在结构上不成立**。
 *
 * ⚠️ 免掷**也不**绕过"拒写"：它只决定"这一次值不值得花一次调用"，之后仍是 T-144 的对端机会判定
 * → 三道收窄 → `applyQuestProposal` 的全部落地闸门。「随便说一句必有委托」同样不成立。
 *
 * ## 为什么必须有**额度**（最容易漏掉的一点）
 * 掷点的确定性**正是**"连点交谈刷不出来"的机制。若免掷只看"有没有打字"，连点 5 次交谈
 * = 5 次模型调用。所以：**同一名玩家 × 同一位发布者，一个世界日至多免掷一次**。
 *
 * ⚠️ 额度真正管的是**"反复失败"**而不是"成功"：一旦真产出委托并**落地**，`entrustedRecently`
 * 立刻为真 ⇒ `aiSideQuestCooling` 接管，今天不再派发。会反复触发的是**模型拒写**（`declined`）
 * 那一支 —— 闲聊十次就是十次白调用，额度挡的正是它。
 *
 * ## 两条纪律
 *   · **确定性**：只用 `world.day` ＋ 内存账，不碰 `Math.random`、**不消耗世界随机数**
 *     （⇒ 世界 RNG 序列不变）；
 *   · **零新状态**：账住模块内存（`WeakMap<WorldState, …>`），**重启后重置** ——
 *     与下面 `takeQuestRefusalLine` 的"一天一次"账、T-130 的提及账是同一条取舍（见 D-169 §六）。
 * ========================================================================== */

/** 免掷额度账：`playerId|issuerId` → 上次用掉免掷的**世界日**。WeakMap 按世界隔离，换世界即清零。 */
const VOLUNTEER_LEDGER = new WeakMap<WorldState, Map<string, number>>();

/** 免掷额度键（**唯一一处**拼键的地方 —— 读与写都必须经它，否则查了 A 记了 B） */
function volunteerKeyOf(playerId: string, issuerId: string): string {
  return playerId + '|' + issuerId;
}

/**
 * 这一轮**能不能**免掷（**纯读**，不记账）。
 *
 * 三条：**有自由发言**（按钮交谈 / 空白 ⇒ `false`）· **发布者在世** · **今天的额度还没用**。
 *
 * ⚠️ 判据里**没有**关键词 / 正则 ——"玩家是不是真的在提出帮忙"由**对端**在 `quest_proposal`
 * 里判（T-144 的 `opportunity.player_says`）；规则层只回答"这一次值不值得花调用"与"额度还在不在"。
 */
export function volunteerEntrustAvailable(
  world: WorldState,
  player: Player,
  issuerId: string,
  playerText?: string
): boolean {
  if (playerText === undefined || playerText.trim() === '') return false;
  /* ⚠️ 在世这一条**必须在本函数里自己判**（不能靠调用方先过 `sideQuestCovers`）：
     上面那句 doc 写的就是三条，实现少一条就是"文档与代码不符" —— 而这类不符
     正是本仓最贵的一类缺陷（读文档的人会据此推出错的结论）。 */
  const st = world.npc[issuerId];
  if (!st || st.departed === true) return false;
  const day = typeof world.day === 'number' && Number.isFinite(world.day) ? Math.trunc(world.day) : 0;
  return VOLUNTEER_LEDGER.get(world)?.get(volunteerKeyOf(player.id, issuerId)) !== day;
}

/**
 * 把这一次免掷记进账（**唯一写入口**）。
 *
 * ⚠️ 调用方**只在真的靠它放行时**才调 —— 掷点本来就过的那些**不占额度**
 * （否则"他今天本来就想开口"会被误记成"你用掉了免掷"）。
 */
export function markVolunteerEntrustUsed(world: WorldState, player: Player, issuerId: string): void {
  let ledger = VOLUNTEER_LEDGER.get(world);
  if (!ledger) { ledger = new Map(); VOLUNTEER_LEDGER.set(world, ledger); }
  const day = typeof world.day === 'number' && Number.isFinite(world.day) ? Math.trunc(world.day) : 0;
  ledger.set(volunteerKeyOf(player.id, issuerId), day);
}

/**
 * ★ T-128：这名玩家**手上还没了结**的委托里，"去找某人谈一谈"指着的那些人。
 * 同一个人只挂一件 —— 否则会出现三件委托都让你去找货郎、谈一次就一起了结（2026-09-27 实测）。
 * "没了结"的口径与 `hasUnfinishedQuestFrom` 相同。
 */
function pendingTalkTargets(world: WorldState, player: Player): ReadonlySet<string> {
  const out = new Set<string>();
  for (const q of player?.flags?.questLog ?? []) {
    if (!q || q.settledTick !== undefined || q.expiredTick !== undefined || q.closedTick !== undefined) continue;
    if (incidentClosedReasonOf(world, player, q) !== null) continue;
    for (const o of q.objectives) if (o.kind === 'talk' && typeof o.targetId === 'string') out.add(o.targetId);
  }
  return out;
}

/**
 * 这条机会由谁发布（**当面**规则）：
 *   · ★ **T-080：正在跟他说话的人优先** —— 玩家点了 `talk {id}` 时，`onlyIssuerId`
 *     就是那位 NPC；他不是够格的发布者 ⇒ **不发**（"你找错人了"是正常结果，
 *     而不是"随便找个人把委托塞给你"）；
 *   · `relation_band` / `knowledge_changed` 带 `sourceNpcId` ⇒ **他本人在场就由他发布**
 *     （"他知道这件事 / 他与你关系刚变了"比"随便找个当值的"更有因果）；
 *   · 否则（以及他不在场时）⇒ 玩家所在地**当值 NPC 里 id 最小的那位**；
 *   · 一个够格的都没有 ⇒ `null`（**不发**）。
 *
 * ⚠️ `onlyIssuerId` 的语义是**收窄**而不是替换：它只可能让发布**更少**，
 * 不可能让一个不够格的人发布（那个人仍要过 `publishersAt` 的 tier / 在世判据）。
 */
function pickPublisher(
  world: WorldState,
  player: Player,
  opp: QuestOpportunity,
  onlyIssuerId?: string
) {
  const here = publishersAt(world, player.loc);
  if (!here.length) return null;
  if (onlyIssuerId !== undefined) {
    return here.find((d) => d.id === onlyIssuerId) ?? null;
  }
  const src = opp.sourceNpcId;
  if (src) {
    const hit = here.find((d) => d.id === src);
    if (hit) return hit;
  }
  return here[0]!;
}

/* ============================================================================
 * 三、目标模板（只挑"还没做过"的事）
 * ========================================================================== */

/**
 * ★ T-096：这条 `incident` 机会指着的**仍在进行**的事件实例（按出事事件的真实 id 对上）。
 * 实例已了结 / 换了新一次 / 对不上 ⇒ `null`（这条机会本轮不发）。
 */
function incidentForOpportunity(
  world: WorldState,
  opp: QuestOpportunity
): { rec: IncidentRecord; def: (typeof INCIDENTS)[IncidentKind] } | null {
  if (opp.kind !== 'incident') return null;
  for (const kind of [...INCIDENT_KINDS].sort()) {
    const rec = activeIncident(world, kind);
    if (rec && rec.startEventId === opp.relatedEventId) return { rec, def: INCIDENTS[kind] };
  }
  return null;
}

/** 按 `(n,s,e,w)` 稳定顺序，从 `from` 出发找第一个**玩家没去过**的落点 */
function unvisitedNearby(player: Player, from: string): string | null {
  const here = LOCATIONS[from];
  if (!here) return null;
  const dirs = Object.keys(here.exits).sort();
  for (const d of dirs) {
    const to = here.exits[d as ExitDir];
    if (to && LOCATIONS[to] && (player.visited?.[to] ?? 0) <= 0) return to;
  }
  return null;
}

/**
 * ★ **这个 NPC 现在谈得到吗**（F-5 收口的第二半：委托的**可完成性**）。
 *
 * 三条判据，缺一不可：
 *   ① **在册**（注册表解析得出来）—— 不在册的 id `talk` 只会回"无人可谈"；
 *   ② **没有离场**（`departed !== true`）—— 离场后 `talk` 永远只回"他往哪去了"，
 *      这种委托**永远做不完**（而且不像过期那样有终点）；
 *   ③ **落脚点是有效地点** —— 否则玩家永远无法与他同处一地。
 *
 * ⚠️ 它**不判**"他离我多远"：走去别处找人是正常的玩法（李慕白收束后就在破庙，
 * 那条"与李慕白谈一谈"是**可达**的）。
 */
export function talkTargetAvailable(world: WorldState, npcId: string): boolean {
  if (!npcDefOf(world, npcId)) return false;
  const st = world.npc[npcId];
  if (!st || st.departed === true) return false;
  return typeof st.loc === 'string' && !!LOCATIONS[st.loc];
}

/**
 * 这条机会派给这名玩家的**目标**（`null` = 没有合适的模板 ⇒ 不发）。
 *
 * 三种模板，全部落在 `SUPPORTED_OBJECTIVE_KINDS` 里（`deliver` 会被 T-064 确定性拒）：
 *   · `go`：去一个**没去过**的地方（机会地点优先，其次它的邻处）；
 *   · `talk`：跟一个**没谈过**的人说句话（`relation_band` 用"另一位当值 NPC"，
 *     `knowledge_changed` 用"知情的那位"）；
 *   · `discover`：查明一件 canon 事实（只有"已经跟知情人谈过"时才会用到）。
 */
function objectivesFor(
  world: WorldState,
  player: Player,
  opp: QuestOpportunity,
  publisher: { id: string }
): QuestObjective[] | null {
  if (opp.kind === 'incident') {
    /* ★ T-096：只由事件点名的发现者发布；实例必须仍在进行、且就是这条机会指着的那一次 */
    const hit = incidentForOpportunity(world, opp);
    if (!hit || hit.def.discoverer !== publisher.id) return null;
    return [{ kind: 'defeat', targetId: hit.def.beast.key, incidentId: hit.rec.id }];
  }

  /* ★ T-128：同一个人只挂一件"去找他谈一谈" */
  const busyTargets = pendingTalkTargets(world, player);

  if (opp.kind === 'relation_band') {
    /* 关系跨了档 ⇒ 他托你给"第三个人"带句话（换个人，免得目标出生即完成） */
    const other = publishersAt(world, player.loc)
      .find((d) => d.id !== publisher.id && (player.flags.talked[d.id] ?? 0) <= 0 && !busyTargets.has(d.id));
    return other ? [{ kind: 'talk', targetId: other.id }] : null;
  }

  if (opp.kind === 'knowledge_changed') {
    const src = opp.sourceNpcId;
    /* ① 跟知情人还没谈过 **且他还谈得到** ⇒ 去谈（可完成、且不是出生即完成）
       ★ F-5 收口：`talkTargetAvailable` 这条判据必须在这里 —— 否则会发布出
       "与一个已经离场的人谈一谈"这种**永远做不完**的委托（实测疑似）。
       ★ T-128：已经有一件没了结的委托指着他 ⇒ 不再派第二件去找同一个人 */
    if (src && talkTargetAvailable(world, src) && (player.flags.talked[src] ?? 0) <= 0 && !busyTargets.has(src)) {
      return [{ kind: 'talk', targetId: src }];
    }
    /* ② 谈过了 / **他不可达** ⇒ 若这个机会指向一条 canon 事实，就派"查明它" */
    if (opp.relatedFact?.kind === 'canon') return [{ kind: 'discover', factId: opp.relatedFact.id }];
    return null;
  }

  /* `world_threshold` / `faction_changed`：去机会地点看看；去过就换一个没去过的邻处 */
  let base = opp.location && LOCATIONS[opp.location] ? opp.location : null;
  if (!base) base = LOCATIONS[player.loc] ? player.loc : null;
  if (!base) return null;
  if ((player.visited?.[base] ?? 0) <= 0) return [{ kind: 'go', locId: base }];
  const nxt = unvisitedNearby(player, base);
  return nxt ? [{ kind: 'go', locId: nxt }] : null;
}

/* ============================================================================
 * 四、规则派生提案（**模板文本 + 静态表**，零随机 / 零墙钟 / 零 AI）
 * ========================================================================== */

/** 一张小表：机会 kind → 类型 / 档位 / 奖励 / 后果。**只在闭集内取值**（T-064 会再校一遍） */
const RECIPE: Record<
  QuestOpportunity['kind'],
  { questType: string; threatTier: string; rewards: string[]; consequences: string[] }
> = {
  world_threshold: {
    questType: 'investigate', threatTier: 'NORMAL',
    rewards: ['knowledge_note', 'stones_minor'], consequences: ['world_var_shift']
  },
  faction_changed: {
    questType: 'investigate', threatTier: 'NORMAL',
    rewards: ['stones_minor', 'reputation_rise'], consequences: ['reputation_gain']
  },
  knowledge_changed: {
    questType: 'investigate', threatTier: 'TRIVIAL',
    rewards: ['knowledge_note'], consequences: ['knowledge_gain']
  },
  relation_band: {
    questType: 'persuade', threatTier: 'TRIVIAL',
    rewards: ['relation_warmth'], consequences: ['relation_shift']
  },
  /* ★ T-096：进行中的世界事件 ⇒ 发现者托你去了结它（正面战斗 ⇒ 如实标 `direct_conflict`） */
  incident: {
    questType: 'find', threatTier: 'NORMAL',
    rewards: ['stones_minor', 'relation_warmth'], consequences: ['direct_conflict', 'world_var_shift', 'relation_shift']
  }
};

/** 模板文本（**确定性**：只由静态表里的名字拼出来，不含数字、不含 AI） */
function textsOf(
  world: WorldState,
  player: Player,
  opp: QuestOpportunity,
  publisher: { id: string; name: string },
  objectives: readonly QuestObjective[]
): { premise: string; motivation: string } {
  const locName = (id: string | undefined): string =>
    (id && LOCATIONS[id] ? LOCATIONS[id]!.name : '那边');
  const nameOf = (id: string | undefined): string => {
    if (!id) return '他';
    return npcDefOf(world, id)?.name ?? id;
  };
  const first = objectives[0]!;
  switch (opp.kind) {
    case 'incident': {
      /* ★ T-096：前因写实（不是通用模板句）—— 玩家拿到委托时就知道为什么 */
      const hit = incidentForOpportunity(world, opp);
      const beast = hit ? hit.def.beast.name : '那东西';
      return {
        premise: locName(opp.location) + '里进了个东西，吃羊不吐骨头，爪印比狼大一圈 —— 有人说是一头' + beast + '。',
        motivation: publisher.name + '说：我这条腿追不上它。你若撞上，替我把它收拾了。'
      };
    }
    case 'world_threshold':
      return {
        premise: locName(opp.location) + '近日不太平，镇上传得厉害，却没几个人真去看过。',
        motivation: publisher.name + '说：你替我走一趟，回来把见着的告诉我。'
      };
    case 'faction_changed':
      return {
        premise: locName(opp.location) + '那边的风向变了，寨里与外头都在看。',
        motivation: publisher.name + '说：去露个面，别让人以为青石镇没人了。'
      };
    case 'knowledge_changed': {
      /*
       * ★ T-128：把事说清楚，而且**前后对得上**。
       *
       * 这类机会的意思是"**某人**（`sourceNpcId`，也就是要去找的那位）新听到了一件事"。
       * 旧文案写成"有件事传到了**发布者**耳朵里，他不愿在人前多说" —— 听到消息的其实是被找的人，
       * 而且到底是什么事一个字都没说（2026-09-27 真人试玩：五件委托全是这一句）。
       *
       * 现在：发布者**自己也听说过**同一件事 ⇒ 引**他自己听到的那句**；没听说过 ⇒ 只说
       * "某某像是听到了什么风声"，**不替他编内容**（总则 §9：不能因为服务端知道，就让所有 NPC 都知道）。
       * 他的知识只经 `knowledgeVisibleTo` 读 —— 别的玩家的事迹不会从这里漏出来。
       */
      if (first.kind === 'talk') {
        const who = nameOf(first.targetId);
        const heard = heardLineOf(world, player, publisher.id, opp);
        return heard
          ? {
              premise: publisher.name + '也听人说起：「' + heard + '」—— ' + who + '那边像是知道得更多。',
              motivation: publisher.name + '说：你去同' + who + '问一声，回头告诉我是真是假。'
            }
          : {
              premise: who + '近来像是听到了什么风声，逢人欲言又止。',
              motivation: publisher.name + '说：你去同' + who + '问一声，他嘴松。'
            };
      }
      return {
        premise: '有件旧事一直没个说法，' + publisher.name + '想让你亲自去认一认。',
        motivation: publisher.name + '说：看清楚了再回来，别听风就是雨。'
      };
    }
    default:
      return {
        premise: publisher.name + '待你比先前近了些，说话也不再绕弯。',
        motivation: publisher.name + '说：替我捎句话给' + nameOf(first.targetId)
          + '，就说这事我知道了。'
      };
  }
}

/** ★ T-128：委托里引一句"他听到的话"最多引多长（premise 整体上限是 `MAX_TEXT_LEN` = 200） */
const HEARD_MAX_CHARS = 40;

/**
 * ★ T-128：**发布者自己**关于这条机会所指那件事的说法（他的当前信念，`perceived` 原句）；他没听说过 ⇒ `null`。
 *
 * 只经 `knowledgeVisibleTo(…, player.id)` 读：旧知识（无出处）与**别的玩家**的事迹一律读不到。
 * 同一件事他有几种说法时，取他最信的那一条（confidence 高 → 听得晚 → 键小，与 `resolveBelief` 同序）。
 */
function heardLineOf(world: WorldState, player: Player, publisherId: string, opp: QuestOpportunity): string | null {
  const ref = opp.relatedFact ? asFactRef(opp.relatedFact) : null;
  if (!ref) return null;
  const mine = knowledgeVisibleTo(world, publisherId, player.id)
    .filter((k) => { const r = asFactRef((k as { ref?: unknown }).ref); return !!r && sameFactRef(r, ref); })
    .sort((a, b) => (b.confidence - a.confidence) || (b.learnedAt - a.learnedAt));
  const said = mine[0]?.perceived?.trim().replace(/[。！？…]+$/u, '');
  if (!said) return null;
  return said.length > HEARD_MAX_CHARS ? said.slice(0, HEARD_MAX_CHARS) + '……' : said;
}

/**
 * 把一条机会**派生成提案**（`unknown` 形状，交由 T-064 的 Validator 把关）。
 *
 * 返回 `null` ⇒ 这条机会本轮**不发**（三种原因：没有合适目标 / 目标已满足 / 数据越界）。
 * ⚠️ 这里**不自己判合法性**：越界（比如名字没登记）就交给 `applyQuestProposal` 拒 ——
 * "只有一处校验"才是这套契约的地基。
 */
function deriveRuleProposal(
  world: WorldState,
  player: Player,
  opp: QuestOpportunity,
  publisher: { id: string; name: string }
): Record<string, unknown> | null {
  const objectives = objectivesFor(world, player, opp, publisher);
  if (!objectives) return null;
  /* ★ 兜底：目标**已经满足** ⇒ 不发（免得世界里长出一条出生即完成的任务） */
  if (objectives.every((o) => isObjectiveSatisfied(player, o))) return null;

  const recipe = RECIPE[opp.kind];
  const { premise, motivation } = textsOf(world, player, opp, publisher, objectives);
  const involvedLocations = [...new Set(
    objectives.map((o) => o.locId).filter((x): x is string => typeof x === 'string')
  )];
  return {
    questType: recipe.questType,
    issuerNpcId: publisher.id,
    premise: commissionStoryPrefix(player, objectives[0]?.locId ?? opp.location ?? '') + premise,
    motivation,
    /* 规则派生的提案**不引用前提事实**：免得撞上 `issuer_knows_required` / `unknown_fact`
       （哪个 NPC 知道什么由知识系统管，本 TASK 不去猜） */
    requiredKnownFacts: [],
    objectives,
    involvedNpcIds: [...new Set([
      publisher.id,
      /* ★ T-096：只有 `talk` 目标的 targetId 是人；`defeat` 的 targetId 是野物 key（放进来会被判 unknown_npc） */
      ...objectives.filter((o) => o.kind === 'talk').map((o) => o.targetId).filter((x): x is string => typeof x === 'string')
    ])].sort(),
    involvedLocations: involvedLocations.length ? involvedLocations : [player.loc],
    possibleConsequences: recipe.consequences,
    allowedRewardTags: recipe.rewards,
    /* 不挂 Hook / 不写世界变量：Bridge 与世界效果各有归属（T-068 / 未来 TASK） */
    mainlineHooks: [],
    worldVarEffects: [],
    expiryCondition: { ticks: RULE_QUEST_EXPIRY_TICKS },               /* ★ T-128：24 → 72 */
    threatTier: recipe.threatTier,
    progressionBudget: { power: 2, narrative: 5 }
  };
}

/* ============================================================================
 * 五、发布（唯一入口）
 * ========================================================================== */

/** C4：复用规则目标派生，只读选择一条真实需求，不发布、不消费机会。 */
export function ruleSideQuestPlanOf(
  world: WorldState, player: Player, issuerId: string, allowedLocations: readonly string[]
): { opportunityKey: string; expiresAt: number; proposal: QuestProposal } | null {
  return ruleSideQuestPlansOf(world, player, issuerId, allowedLocations)[0] ?? null;
}

/** AIQ-07: all independently legal plans for this issuer; preview never consumes opportunities. */
export function ruleSideQuestPlansOf(
  world: WorldState, player: Player, issuerId: string, allowedLocations: readonly string[]
): Array<{ opportunityKey: string; expiresAt: number; proposal: QuestProposal }> {
  const plans: Array<{ opportunityKey: string; expiresAt: number; proposal: QuestProposal }> = [];
  const publisher = publishersAt(world, player.loc).find((d) => d.id === issuerId);
  if (!publisher) return plans;
  for (const opp of opportunitiesOf(world)) {
    if (opp.expiresAt <= world.tick || opp.kind === 'incident') continue;
    if (opp.sourceNpcId !== issuerId && opp.location !== world.npc[issuerId]?.loc) continue;
    const raw = deriveRuleProposal(world, player, opp, publisher);
    if (!raw) continue;
    const checked = validateQuestProposal(world, raw);
    if (!checked.ok || !checked.proposal || checked.proposal.objectives.length !== 1) continue;
    const proposal = checked.proposal;
    const objective = proposal.objectives[0]!;
    if (objective.kind !== 'go' && objective.kind !== 'talk') continue;
    if (objective.kind === 'go' && objective.locId === player.loc) continue;
    if (objective.kind === 'talk' && objective.targetId === issuerId) continue;
    if (objective.locId && !allowedLocations.includes(objective.locId)) continue;
    if (objective.kind === 'talk' && !allowedLocations.includes(world.npc[objective.targetId!]?.loc ?? '')) continue;
    if (hasUnfinishedQuestFrom(player, issuerId, world)) return [];
    // 文案只描述这一个判据；不要求报告、带话、护送或交物。
    proposal.premise = objective.kind === 'go'
      ? '到' + LOCATIONS[objective.locId!]!.name + '走一趟。'
      : '与' + (npcDefOf(world, objective.targetId!)?.name ?? objective.targetId) + '交谈一次。';
    proposal.motivation = '眼下有一件小事待了解，想请熟人帮忙。';
    plans.push({ opportunityKey: opp.key, expiresAt: opp.expiresAt, proposal });
  }
  return plans;
}

/**
 * ★ **C2-52c：野外除害的规则提案**（只有 `field_hunt` 这一族用它；纯函数，不发布、不消费机会）。
 *
 * AnSen 2026-10-08 定的口径：
 *   · **不走世界事件那条** —— 交出去的 objective 是 `{ kind:'defeat', targetId: beastKey }`、**不挂 `incidentId`**；
 *     完成判定读批内 `killEnemyKey`（「本人击杀该种怪」，客户端伪造不了，也不落库）；
 *   · **目标只取野外怪** —— 白名单由**调用方**挑好再传进来（`npc-commission.ts` 能 import
 *     `SIDEQUEST_ENEMY_KEYS` 而不引回路；本函数不认怪表，只认"给我一只怪 + 它的出没地"）。
 *
 * 除害的**由头**复用既有机会（`world_threshold` / `faction_changed` = "那一带不太平"）：
 * 类型 / 档位 / 奖励 / 后果全部从 `RECIPE` 表取（**不新造数值**），只把目标与地点换成除害那一条。
 */
export function ruleHuntProposalOf(
  world: WorldState,
  player: Player,
  opp: QuestOpportunity,
  publisher: { id: string; name: string },
  target: { key: string; name: string; loc: string }
): QuestProposal | null {
  if (opp.kind !== 'world_threshold' && opp.kind !== 'faction_changed') return null;
  const raw = deriveRuleProposal(world, player, opp, publisher);
  if (!raw) return null;
  const objectives: QuestObjective[] = [{ kind: 'defeat', targetId: target.key }];
  /* 兜底：目标已经满足 ⇒ 不发（免得世界里长出一条出生即完成的任务；与既有提案同一条纪律） */
  if (objectives.every((o) => isObjectiveSatisfied(player, o))) return null;
  const checked = validateQuestProposal(world, {
    ...raw,
    objectives,
    involvedNpcIds: [publisher.id],
    involvedLocations: [target.loc],
    premise: target.name + '那一带不太平，去把它了结。',
    motivation: '眼下有一件小事待了解，想请熟人帮忙。'
  });
  if (!checked.ok || !checked.proposal || checked.proposal.objectives.length !== 1) return null;
  return checked.proposal;
}

export interface QuestPublicationSkip {
  opportunityKey: string;
  reason:
    | 'expired'
    | 'no_publisher_here'
    /** ★ T-080：玩家正在跟**另一个人**说话，而这条机会的发布者不是他 */
    | 'wrong_publisher'
    | 'no_template'
    | 'already_satisfied'
    /** ★ T-083：这个人手上还有**他托付的、没处理完的事** ⇒ 不再刷单 */
    | 'issuer_backlog'
    /** ★ T-083：本次交谈**已经发过一条**了（一次交谈最多一条） */
    | 'per_talk_cap'
    /** ★ T-127：你近来放过这位发布者的鸽子（`recentLetDownFrom`）⇒ 他这阵子不托你 */
    | 'issuer_let_down'
    /** ★ T-128：你们还不熟（没到「面熟」）或他提防你 ⇒ 不托（世界事件 `incident` 除外） */
    | 'issuer_stranger'
    /** ★ T-130：够格，但**今天他没这个心思**（按世界日掷一次的确定性概率；世界事件除外） */
    | 'issuer_not_in_mood'
    /** ★ T-130：**今天他已经托过你一件**了（AI 写的与规则发的都算；世界事件不占额、也不受它管） */
    | 'issuer_daily_cap'
    /** ★ T-128：这次交谈已经推进了一级主线 / 支线 ⇒ 一次交谈只办一件要事，委托留到下回 */
    | 'line_advanced';
}

/**
 * ★ T-127：他本来有事可托、却因为你上回失约而不托你时，当面说的那一句（规则台词，AI 关着也看得见）。
 * 只说"你没办成"这件已经发生的事，不报数、不透露这回原本要托什么。
 */
export function letDownLineOf(name: string, what?: string): string {
  /* ★ T-128：点明是**哪一件**（真人试玩反馈：不说是哪件，玩家以为"时间还没到怎么就说我失约"） */
  const which = what ? '「' + what + '」那件事' : '的事';
  return '⟨' + name + '⟩ 上回托你' + which + '，你应下了，没办成。这回的事……我另找人吧。';
}

/**
 * ★ **T-144（复核稿 §三）：被既有闸门拦下时，他不沉默** —— 纯规则文案池，**不经 AI**。
 *
 * 依据（外部复核稿）：玩家明确表示"我去替你办"，而提案被"今天已经托过你一件"这类闸门挡下时，
 * 不能一个字都不说 —— 玩家会以为自己的话没被听见。
 *
 * ## ★ 核对源码后的收窄：只有**一处**注入点（与复核稿的设想不同）
 *
 * 复核稿说"在 `aiSideQuestCooling` 判定为被拦的那个分支里补一句"，并假定它返回一个结构。
 * 实测两条：
 *   · `aiSideQuestCooling()` 是**纯布尔谓词**（`entrustedRecently || recentLetDownFrom`），**没有结构可读**；
 *   · 它出现在两处，玩家体感完全不同：
 *
 * | 位置 | 玩家已经听到什么 | 要不要补 |
 * |---|---|---|
 * | **派发前**（`runtime` 的 AI 投递条件） | 这一轮的规则 / `npc_reply` 答话照常给（tier2 发布者**同时**是自由对话对象） | ❌ **不补** —— 补了就成"一次交谈两条 NPC 答话"（违反 `dialogue-runner` 文件头那条不变量） |
 * | **落地前**（`takeReady` 之后被丢） | 这一轮**没有任何一句**与这件事相关的话 | ✅ **补**（本函数的唯一用途） |
 *
 * ## 三条纪律
 *   · **纯文案**：不调 AI、不写世界、不改玩家（只写一个模块内存账本）；
 *   · **确定性**：取句用 `hashSeed`（种子含世界日）—— 不碰 `Math.random`；
 *   · **一个世界日至多一次**：连点交谈不会把这句话念成复读机
 *     （与 T-130 的提及账 / T-125 的进门反应同一条取舍：**重启后重置**，代价如实登记）。
 *
 * ⚠️ **失约那一路刻意不补**：规则模板路径已经在说 `letDownLineOf`（同一批里），补了就是重复。
 * 于是"关系较浅 / 关系中等"两池**不需要** —— 那两档要么本来就是 `npc_reply` 在答话（派发前），
 * 要么已经被失约那句覆盖（落地前剩下的一支只有"今天已托过"）。
 */
export const QUEST_REFUSAL_LINES = [
  '今日托付的事已经够你忙的了，这一件，且容后再说。',
  '你手头的事还没个着落，这个先放一放。'
] as const;

/** 拒绝台词的账本：`playerId|npcId` → 上次说出口的**世界日**。WeakMap 按世界隔离，换世界即清零。 */
const REFUSAL_LEDGER = new WeakMap<WorldState, Map<string, number>>();

/**
 * 取一句"这次先不托你"的缓冲台词（**一天至多一处**；该说时返回**带 `⟨名字⟩ ` 前缀**的整句）。
 *
 * @returns `null` = 这次不该说（失约那一路已有 `letDownLineOf`，或今天已经说过一次）
 */
export function takeQuestRefusalLine(
  world: WorldState,
  player: Player,
  issuerNpcId: string,
  issuerName: string
): string | null {
  /* 失约：同一批里 `publishQuestsForPlayer` 已经在说 `letDownLineOf` ⇒ 不重复 */
  if (recentLetDownFrom(world, player, issuerNpcId) !== null) return null;

  const day = typeof world.day === 'number' && Number.isFinite(world.day) ? Math.trunc(world.day) : 0;
  let ledger = REFUSAL_LEDGER.get(world);
  if (!ledger) { ledger = new Map(); REFUSAL_LEDGER.set(world, ledger); }
  const key = player.id + '|' + issuerNpcId;
  if (ledger.get(key) === day) return null;      /* 今天已经说过一次 */
  ledger.set(key, day);

  const n = QUEST_REFUSAL_LINES.length;
  const h = hashSeed(worldSeedOf(world), 'quest-refusal', player.id, issuerNpcId, day) >>> 0;
  return '⟨' + issuerName + '⟩ ' + QUEST_REFUSAL_LINES[h % n]!;
}

/**
 * ★ **一次交谈最多发布几条**（F-5 收口 / T-083）。
 *
 * 真人试玩实测的坏法：一次 `talk` 把世界里**累积的全部机会**一次性发布出去 ——
 * 同一个玄清子连发 8 条"与某某谈一谈"，几乎占满任务簿（`MAX_QUEST_LOG = 8`）。
 * 根因是"机会队列是无界的累积、而发布是无上限的消费"。
 *
 * 取 **1** 的理由：交谈是**一个回合的对话**，它承载得起的因果只有"他托你办一件事"；
 * 一次倒出 8 件不是委托，是摊派。
 */
export const MAX_PUBLISHES_PER_TALK = 1;

/**
 * ★ 这个人手上还有**没处理完**的委托吗（F-5 收口 / T-083）。
 *
 * "没处理完" = 处境在 `offered`（我没接下）或 `active`（我接了还没办成）——
 * **已完成 / 已过期 / 已结算**都不算：那些事已经了结，他当然可以再托新的。
 *
 * 为什么按**发布者**而不是按机会：任务簿是玩家的注意力，而"同一个人的未了之事"
 * 是玩家一眼能对上号的负担。按机会去重挡不住"同一人 × 8 条不同机会"这种刷法。
 */


export interface QuestPublicationResult {
  /** 本次**真的新写下**的任务（幂等命中不算） */
  published: PlayerQuest[];
  /** 幂等命中（同指纹已在任务簿里） */
  duplicates: number;
  /** 被 T-065 拒掉的原因（原样带出，便于日志与断言） */
  rejected: string[];
  /** 没发的机会与原因（诊断用，不参与判定） */
  skipped: QuestPublicationSkip[];
}

/**
 * ★ **把世界已有的机会，当面发布给这名玩家**（纯规则路径）。
 *
 * @param out 事件出口（调用方传自己那一批 —— 发布事件必须与本次动作**同一批**落库）
 *
 * 四条纪律：
 *  ① **只读世界 + 只写玩家**：`applyQuestProposal` 不写 `world`（T-065 的契约），
 *     本函数也不写（有定向断言：发布前后 `world` 逐字节相同）；
 *  ② **确定性**：机会按 `createdAt/key` 稳定序（`opportunitiesOf` 保证），发布者与目标
 *     都按 id 升序取 —— 结果不许依赖 `Object.keys` 顺序或网络时序；
 *  ③ **幂等**：同一条机会在同一玩家身上只会建一条任务（T-065 的指纹）——
 *     重复调用只会累加 `duplicates`，不会重复写事件；
 *  ④ ★ **有界消费（T-083）**：一次调用**最多发 `maxPublish` 条**，且发布者手上
 *     **还有未了之事**时不再发 —— 机会队列是无界累积的，消费端必须自己有闸
 *     （真人试玩实测：一次交谈倒出 8 条同类委托）。
 */
export function publishQuestsForPlayer(
  world: WorldState,
  player: Player,
  out: GameEvent[] = [],
  /**
   * ★ **T-080：只由这个人发布**（装配层在 `talk` 时把被搭话的那位传进来）。
   *
   * 缺省 = 既有的"当面规则"（`pickPublisher` 自己挑）。
   * 传了值 ⇒ 发布者必须**恰好是他**，否则这条机会本轮不发（原因 `wrong_publisher`）。
   * 用户口径：**委托是从人嘴里出来的**（"通过与 NPC 交谈获知"），
   * 不是路过自动掉进任务簿的。
   */
  onlyIssuerId?: string,
  /**
   * ★ **T-083：本次最多发几条**。缺省 `MAX_PUBLISHES_PER_TALK`（= 1），
   * 生产路径**永远用缺省**；显式放开只用于"同一批多条委托的文案唯一性"那类定向用例。
   */
  maxPublish: number = MAX_PUBLISHES_PER_TALK,
  /**
   * ★ **T-130：跳过"今天他想不想开口"的概率闸**（`entrustRollPasses`）。
   *
   * 生产路径**永远用缺省**（概率生效）；显式放开只用于定向用例与探针 ——
   * 与上面的 `maxPublish` 同一条纪律：测试钩子不许改变生产语义。
   * （概率本身另有一组用例证明；这里放行只是为了不让每个用例都去搜"哪一天掷得过"。）
   */
  opts: { forceEntrust?: boolean; skipSectErrand?: boolean } = {}
): QuestPublicationResult {
  const forceEntrust = opts.forceEntrust === true;
  const res: QuestPublicationResult = { published: [], duplicates: 0, rejected: [], skipped: [] };
  /*
   * ★ **AIQ-13：宗门差事**（同门 / 职事低概率托事）。挂在这里是因为它与世界机会无关、却同属「当面交谈时由这个人托事」：
   * 单一接线点不变（runtime 仍只调一次 `publishQuestsForPlayer`），不新增 runtime 分支。
   * 与下面的机会发布共用「这次交谈已推进主线 / 挂着选择卡就留到下回」的口径；成功即返回（一次交谈至多一件）。
   * `skipSectErrand` 只给定向用例（验证旧的按机会发布路径时关掉差事）；生产路径永远用缺省，与 `forceEntrust` 同一条纪律。
   */
  if (onlyIssuerId !== undefined && opts.skipSectErrand !== true && player.flags?.offer === undefined
      && !out.some((e) => e.t === 'epic' && e.audience === 'self' && e.actor === player.id && e.memo === true)) {
    const errand = offerSectErrand(world, player, onlyIssuerId, out, { forceRoll: forceEntrust });
    if (errand) { res.published.push(errand.quest); return res; }
  }
  const opps = opportunitiesOf(world);
  if (!opps.length) return res;
  const cap = Number.isFinite(maxPublish) && maxPublish > 0 ? Math.trunc(maxPublish) : 0;
  /* ★ T-127：同一位发布者的冷话一次调用只说一遍（他手上可能有好几条机会） */
  const letDownSaid = new Set<string>();
  /*
   * ★ T-128：**一次交谈只办一件要事** —— 这次交谈已经推进了一级主线 / 支线（本批里有属于这名玩家的
   * 开场 `epic`：`advanceLines` 每一级进门都写一条 self + memo 的 epic，有定向断言钉着）⇒ 委托留到下回。
   * 病灶（2026-09-27 真人试玩）：第一次跟赵铁山说话，同一个回应里挤着【旧账·一】、"有件事想请你去办"和他的回话。
   * 判据只看事件的**类型与归属**，不看文字。
   * ★ T-196：**挂着一张选择卡**（支线 / 初入江湖，`flags.offer`）也算 —— 他刚托过你一件事、你还没拿主意，不再塞第二件。
   */
  const lineAdvanced = player.flags?.offer !== undefined
    || out.some((e) => e.t === 'epic' && e.audience === 'self' && e.actor === player.id && e.memo === true);

  for (const opp of opps) {
    if (Number.isFinite(opp.expiresAt) && opp.expiresAt <= world.tick) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'expired' });
      continue;
    }
    if (lineAdvanced) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'line_advanced' });
      continue;
    }
    /* ★ T-083 闸门一：**一次交谈最多一条**（在挑发布者之前判，省掉后面全部开销） */
    if (res.published.length >= cap) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'per_talk_cap' });
      continue;
    }
    const publisher = pickPublisher(world, player, opp, onlyIssuerId);
    if (!publisher) {
      res.skipped.push({
        opportunityKey: opp.key,
        reason: onlyIssuerId !== undefined ? 'wrong_publisher' : 'no_publisher_here'
      });
      continue;
    }
    /* ★ T-083 闸门二：**他手上还有没处理完的事** ⇒ 不再往任务簿里堆 */
    if (hasUnfinishedQuestFrom(player, publisher.id, world)) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'issuer_backlog' });
      continue;
    }
    /*
     * ★ T-127 闸门三：**你近来放过他鸽子** ⇒ 这回不托你，并当面说一句。
     * 落地口 `applyQuestProposal` 里还有同一道闸（AI 支线也走那里）；这里先判，是为了让玩家
     * **看得见**他为什么不托 —— 只在"他本来有事可托"时才说（没有机会就没有这句）。
     * 走展示通道（`presentation`）：不占事件号、不进关系 / 传闻 / 观察 —— 失约本身已经由
     * `quest_lapsed` 记过信任了，这句话不能再记一遍。
     */
    const lapsed = recentLetDownFrom(world, player, publisher.id);
    if (lapsed) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'issuer_let_down' });
      if (!letDownSaid.has(publisher.id)) {
        letDownSaid.add(publisher.id);
        /* ★ T-128：点明是哪一件（取那件委托第一个目标的短文案，去掉"常在某处一带"那半句） */
        const first = lapsed.objectives[0];
        out.push({
          t: 'say',
          text: letDownLineOf(publisher.name, first ? objectiveTextOf(world, first).split('，')[0] : undefined),
          loc: player.loc,
          speaker: publisher.name,
          actor: player.id,
          audience: 'self',
          npcId: publisher.id,
          presentation: true
        });
      }
      continue;
    }
    /* ★ T-128 闸门四：**生人不托**（世界事件 `incident` 除外：出了事，谁撞上都会求一声） */
    if (opp.kind !== 'incident' && !issuerWillEntrust(world, player, publisher.id)) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'issuer_stranger' });
      continue;
    }
    /*
     * ★ **T-130 闸门五：低概率主动开口** —— 够格不等于今天就开口。
     * 按**世界日**掷一次（见 `entrustRollPasses`，确定性哈希）：连点交谈刷不出来，换一天才可能变。
     * 世界事件（`incident`）照旧不受它管 —— 出了事，谁撞上都会求一声。
     */
    if (opp.kind !== 'incident' && !forceEntrust && !entrustRollPasses(world, player, publisher.id)) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'issuer_not_in_mood' });
      continue;
    }
    /*
     * ★ **T-130 闸门六：同一个人一个世界日之内至多托一件**（AI 写的与规则发的都算）。
     * T-122 只拦住了 AI 那一条（2026-09-28 实测：玄清子刚给了一件 AI 委托，
     * 几分钟后又发一件规则委托）；这一道把它补齐 —— 规则侧现在也读 `entrustedRecently`。
     * ⚠️ 世界事件不占名额：山林异兽那类"出了事才来找你"不算他主动开口。
     */
    if (opp.kind !== 'incident' && entrustedRecently(world, player, publisher.id)) {
      res.skipped.push({ opportunityKey: opp.key, reason: 'issuer_daily_cap' });
      continue;
    }
    const raw = deriveRuleProposal(world, player, opp, publisher);
    if (!raw) {
      /* 两种原因都会走到这里：没有合适的目标 / 目标已经满足 —— 用 `isObjectiveSatisfied`
         再问一次，把"已经满足"单独标出来（诊断可读性） */
      const objs = objectivesFor(world, player, opp, publisher);
      res.skipped.push({
        opportunityKey: opp.key,
        reason: objs && objs.every((o) => isObjectiveSatisfied(player, o))
          ? 'already_satisfied'
          : 'no_template'
      });
      continue;
    }

    const applied = applyQuestProposal(world, player, raw);
    if (applied.duplicate) { res.duplicates++; continue; }
    if (!applied.ok || !applied.quest) {
      for (const r of applied.rejected) res.rejected.push(String(r));
      continue;
    }
    res.published.push(applied.quest);
    /*
     * ★ 事件文案里**必须带上具体目标**（不能只有模板 premise）。
     *
     * 为什么（实测踩到）：同一批里可能发布**多条**同模板的委托（不同机会 ⇒ 不同指纹 ⇒
     * 都是新任务），而模板 `premise` 对同一 kind + 同一发布者是**逐字相同**的。
     * 于是世界事件里会出现**多条文本相同、id 不同**的记录 —— 前端按 `id` 去重是没错的
     * （"不同 id 的相同文本必须保留"），但玩家/日志会看到同一句话被念三遍
     * （实测：`audit-p1-fixes` 的 P2-3 用例当场变红）。
     * 目标文案里含地点名 / 人名 / 物品名 ⇒ 只要两条委托不是同一条（指纹不同），文案就不同。
     */
    const ask = applied.quest.objectives.length
      ? '（' + objectiveTextOf(world, applied.quest.objectives[0]!) + '）'
      : '';
    out.push({
      t: 'say',
      text: '⟨' + publisher.name + '⟩ 有件事，想请你去办：' + applied.quest.premise + ask,
      loc: player.loc,
      speaker: publisher.name,
      actor: player.id,
      /* 这是**对他一个人说**的话（别人不必看到我的委托） */
      audience: 'self',
      npcId: publisher.id,
      /* 委托是要长期回看的事 ⇒ 进「我的行迹」 */
      memo: true
    });
  }
  return res;
}

/* ============================================================================
 * 五之二、★ **M7-07：AI 提案的落地口**（与上面的模板发布**同一条形态**）
 * ========================================================================== */

/**
 * 把一条**已经过三道收窄**的 AI 提案落成 `offered`。
 *
 * ## 为什么它住在这里，而不是在 `sidequest-ai-runner` 里
 *
 * 因为**事件文案只能有一处实现**。上面模板发布的那个 `say` 长什么样
 * （`⟨某某⟩ 有件事，想请你去办：…（目标）`、`audience:'self'`、`memo:true`），
 * 是 T-080 反复调出来的；AI 那条若另写一份，两条来源的委托迟早会长得不一样，
 * 而"玩家分不出哪条是 AI 写的"恰好是这一轮要的效果（§8 的对照实验）。
 *
 * ## 它**不**做什么
 *
 * - ❌ 不校验提案：三道收窄的①③在 `sidequest-context`，②与 Budget 在 `applyQuestProposal`
 *   内部（这里**再跑一遍**，是防御性重复，不是替代）。
 * - ❌ 不发奖励：`applyQuestProposal` 的 `paid` 恒 `false`，发放只归 `settleQuestRewards`。
 * - ❌ 不碰主线：`p.quests` 在本函数里一个字都不出现。
 */
export function publishAiSideQuest(
  world: WorldState,
  player: Player,
  proposal: QuestProposal,
  out: GameEvent[] = [],
  /**
   * 发布者的**显示名**。由装配层解析后传进来 —— `game/` 这一层不认识"谁是玄清子"，
   * 而 `quest-proposal` 里那几个检查只认 id。
   */
  issuerName?: string,
  commission?: CommissionOffer,
  now?: number
): QuestPublicationResult {
  const res: QuestPublicationResult = { published: [], duplicates: 0, rejected: [], skipped: [] };
  if (commission) {
    const invalid = Number.isSafeInteger(now) ? commissionInvalidReason(world, player, commission, now!) : 'invalid_context';
    if (invalid || world.npc[proposal.issuerNpcId]?.loc !== player.loc) {
      res.rejected.push(invalid ?? 'issuer_absent'); return res;
    }
    proposal = { ...commission.bundle.plan.source.proposal, premise: commission.text.premise };
  }
  const applied = applyQuestProposal(world, player, proposal);
  if (applied.duplicate) { res.duplicates++; return res; }
  if (!applied.ok || !applied.quest) {
    for (const r of applied.rejected) res.rejected.push(String(r));
    return res;
  }
  if (commission) {
    const locked = lockCommissionQuest(applied.quest, commission, player);
    const log = player.flags.questLog!;
    log[log.findIndex(q => q.id === locked.id)] = locked;
    applied.quest = locked;
  }
  res.published.push(applied.quest);

  const name = issuerName ?? applied.quest.issuerNpcId;
  const ask = applied.quest.objectives.length
    ? '（' + objectiveTextOf(world, applied.quest.objectives[0]!) + '）'
    : '';
  out.push({
    t: 'say',
    text: '⟨' + name + '⟩ 有件事，想请你去办：' + applied.quest.premise + ask,
    loc: player.loc,
    speaker: name,
    actor: player.id,
    audience: 'self',
    npcId: applied.quest.issuerNpcId,
    memo: true
  });
  return res;
}

/* ============================================================================
 * 六、任务视图（服务端拼好，前端**零计算** —— 铁律 6）
 * ========================================================================== */

export interface QuestObjectiveView {
  /** 已拼好的中文目标（前端直接渲染，不做任何查表或字符串拼接） */
  text: string;
  done: boolean;
}

export interface QuestView {
  handoverAbandon?: { text: string };
  peerControls?: import('../shared/sect-peer-view.ts').PeerQuestControls;
  id: string;
  questType: string;
  issuerNpcId: string;
  issuerName: string;
  premise: string;
  motivation: string;
  /**
   * **目标是否全达成**（既有口径，一字未改）。
   *
   * ⚠️ 它与 `state` 回答的是**两个不同的问题**，别把它们合成一个：
   *   · `status` = "这些目标达成了吗"（纯目标视角，与接没接下无关）；
   *   · `state`  = "这桩事现在处在哪一步"（offered / active / completed / expired）。
   * 合成一个的话，就会出现"未接下的委托显示 completed"这种把玩家看糊涂的显示。
   */
  status: 'active' | 'completed';
  /** ★ T-080：这桩事的处境（面板据此分组与决定"要不要显示接下按钮"） */
  state: QuestState;
  /** ★ T-080：玩家应下了吗（= `acceptedTick !== undefined`） */
  accepted: boolean;
  /** 进度（玩家面板要显示的"2/3"那类东西，由服务端算好） */
  progress: { done: number; total: number };
  objectives: QuestObjectiveView[];
  createdAtTick: number;
  /**
   * ★ T-078：**已接下的委托**的到期刻（缺省 = 不会过期 / 尚未应下）；面板据此显示"几刻之内"。
   *
   * ★ PT-02：**只有已接下才下发** —— 未接下的委托不计时（见 `isQuestExpired`），
   * 把它那个"发布刻 + 24"的绝对值显示成「时限 第 N 刻前」是误导
   * （玩家会以为自己在倒计时，而实际上那一刻什么都不发生）。
   */
  expiresAt?: number;
  /**
   * ★ T-128：同一个时限的**玩家口径**（"还剩 N 个时辰（第 D 日 X时前）" / "已到期"），服务端算好、前端照抄。
   * 面板原来只写"第 N 刻前"，可界面别处只显示"第 X 日 Y 时" —— 玩家换算不了还剩多久（2026-09-27 真人试玩）。
   */
  expiresText?: string;
  /** T-219：待接摘要的时限说明，不把提案的旧绝对到期刻当成倒计时。 */
  acceptanceDeadlineText?: string;
  /** T-219：期限判定与文案只在服务端，前端只显示和记已读。 */
  deadlineNotice?: { key: string; level: 'soon' | 'urgent' | 'expired'; text: string };
  /** ★ T-078：这条委托**锁定的**奖励说明（规则文本，来自静态表；不是 AI 文本） */
  rewardText: string;
  /**
   * ★ T-096：`state === 'closed'` 时的原因（服务端判好下发，前端只挑标签）：
   * `resolved_by_other` =「已被他人了结」 · `resolved_by_self_unaccepted` =「事已了结」。
   */
  closedReason?: QuestClosedReason;
}

/**
 * ★ T-103：「找某人谈」的**找人提示** —— 只说他的**归属地**，不说他此刻在哪。
 *
 * 为什么要有（M7-10 实测）：AI 支线点名「与村人·孟禾谈一谈」，目标文字里没有地点，
 * 玩家（探针）按远近把全图找了一遍，接下后 48 刻的时限被找人耗光 ⇒ 委托过期。
 *
 * 为什么是归属地而不是实时位置：实时位置 = 一个追踪器（玩家没理由知道），
 * 而归属地是镇上人人都知道的事（"孟禾是河湾村的"）；人偶尔不在家，
 * 现场的 `awayNotice` 会再指一个方向 —— 两层提示合起来就够找到人。
 * 流浪的人（`roam`）没有归属地，如实说"行踪不定"，不编一个地方。
 */
function whereaboutsHintOf(def: { loc: string; home?: string; roam?: boolean } | null): string {
  if (!def) return '';
  if (def.roam === true) return '，行踪不定';
  const home = LOCATIONS[def.home ?? def.loc];
  return home ? '，常在' + home.name + '一带' : '';
}

/** 单条目标的展示文案（唯一实现；五种 kind 各自一句，全部来自静态表的名字） */
function objectiveTextOf(world: WorldState, o: QuestObjective): string {
  const locName = (id: string | undefined): string =>
    (id && LOCATIONS[id] ? LOCATIONS[id]!.name : '那处');
  switch (o.kind) {
    case 'talk': {
      const def = npcDefOf(world, o.targetId ?? '');
      return '与' + (def?.name ?? o.targetId ?? '某人') + '谈一谈' + whereaboutsHintOf(def);
    }
    case 'go': return '前往' + locName(o.locId);
    case 'get': return '取得' + (o.targetId ?? '所需之物') + '×' + String(o.count ?? 1);
    case 'observe': return o.locId ? '在' + locName(o.locId) + '留意' : '留意周遭';
    case 'discover': return '弄清一件旧事（' + (o.factId ?? '未登记') + '）';
    case 'defeat': {
      /* ★ T-096 */
      const kind = o.incidentId ? incidentKindOf(o.incidentId) : null;
      return '击败' + (kind ? INCIDENTS[kind].beast.name : (o.targetId ?? '那东西'));
    }
    default: return '完成一件事';
  }
}

/**
 * ★ T-128：到期刻的**玩家口径**文案。一刻 = 一个时辰，每 12 刻换一日（与 `store.advanceTime` 同一换算）。
 * 到期那一刻本身已经算过期（`isQuestExpired` 是 `expiresAt <= tick`）⇒ 剩 0 刻就是"已到期"。
 */
export function expiresTextOf(world: WorldState, expiresAt: number): string {
  const left = expiresAt - world.tick;
  if (!(left > 0)) return '已到期';
  const h = world.hour + left;
  /* ★ T-174c：世界钟按真实时间走之后，「N 个时辰」对玩家不直观 ⇒ 补一句约几分钟（按 WORLD_TICK_MS 换算） */
  const min = Math.max(1, Math.ceil(left * WORLD_TICK_MS / 60000));
  return '还剩 ' + left + ' 个时辰（约 ' + min + ' 分钟 · 第 ' + (world.day + Math.floor(h / 12)) + ' 日 ' + SHICHEN[h % 12] + '时前）';
}

/**
 * ★ **T-219：还没接下的委托** —— 「确认接下后须在多长时间内办妥」（**唯一实现**）。
 *
 * ⚠️ 它**不是倒计时**（PT-02：未接下的委托不计时），而是"这份时限有多长"的说明 ——
 * 真正的倒计时从 `acceptQuest` 重锚那一刻才开始（`expiresTextOf` 负责那一段）。
 *
 * 抽成函数的原因：这段文案今天有**三个读口** —— 任务面板（`questLogViewOf`）、
 * 核对弹窗（同一条 `acceptanceDeadlineText` 字段）、以及**选择卡的委托分支**
 * （`offerViewForSnapshot`）。前两个必须逐字相同，第三个是新补上的；各写一份就会漂。
 */
export function acceptanceDeadlineTextOf(quest: Pick<PlayerQuest, 'expiresAt' | 'createdAtTick'>): string {
  const duration = quest.expiresAt === undefined ? undefined : Math.max(0, quest.expiresAt - quest.createdAtTick);
  return duration === undefined ? '这件委托没有到期时限。'
    : '确认接下后须在 ' + duration + ' 个时辰内办妥（按当前世界钟约 '
      + Math.max(1, Math.ceil(duration * WORLD_TICK_MS / 60000)) + ' 分钟）。期限从确认接下时开始。';
}

/**
 * 玩家任务簿的**只读展示视图**（目标 + 进度）。
 *
 * ⚠️ 目标是否达成一律问 `isObjectiveSatisfied()`（T-068 的**同一**原始判据）——
 * 本模块**不实现第二套完成判定**（源码守卫钉着：这里不出现 `visited[` / `talked[` 这类直读）。
 */
export function questLogViewOf(world: WorldState, player: Player): QuestView[] {
  const log = player.flags?.questLog;
  if (!Array.isArray(log) || !log.length) return [];
  return log.map((q) => {
    const objectives = q.combination ? q.combination.stepTexts.map((text, i) => ({ text, done: i < q.combination!.stage })) : q.objectives.map((o) => ({
      text: objectiveTextOf(world, o),
      done: isObjectiveSatisfied(player, o)
    }));
    const done = objectives.filter((x) => x.done).length;
    const v: QuestView = {
      id: q.id,
      questType: q.questType,
      issuerNpcId: q.issuerNpcId,
      issuerName: npcDefOf(world, q.issuerNpcId)?.name ?? q.issuerNpcId,
      premise: q.combination ? `${q.combination.title}：${q.premise}` : q.premise,
      motivation: q.motivation,
      status: objectives.length > 0 && done === objectives.length ? 'completed' : 'active',
      state: questStateOf(world, player, q),
      accepted: q.acceptedTick !== undefined,
      progress: { done, total: objectives.length },
      objectives,
      createdAtTick: q.createdAtTick,
      rewardText: rewardTextOf(Array.isArray(q.rewardTags) ? q.rewardTags : [])
    };
    const controls=peerQuestControls(world,player,q);if(controls)v.peerControls=controls;
    if(q.pledge){
      const stage=v.state==='expired'?'expired':q.pledge.stage;
      const labels={en_route:'正在同行',arrived_witnessed:'共同到场，已见到要见的人；未承诺商谈结果',
        not_witnessed:'共同抵达，但没有见到要见的人',aborted:'已主动放弃同行',failed:'同行中断',expired:'约定已过期'};
      v.motivation=labels[stage];v.rewardText='无物资报酬';
      v.objectives=[{text:q.combination!.stepTexts[0]!,done:stage==='arrived_witnessed'||stage==='not_witnessed'},
        {text:q.combination!.stepTexts[1]!,done:stage==='arrived_witnessed'}];
      v.progress={done:v.objectives.filter(o=>o.done).length,total:2};
      v.status=stage==='arrived_witnessed'?'completed':'active';
      if(stage==='en_route')v.handoverAbandon={text:'放弃后结束这一程同行，不发酬谢。'};
    }
    if (canAbandonHandover(world, player, q)) v.handoverAbandon = { text: '放弃后不发酬谢，本单任务物会归还；你自己的普通物品不受影响。' };
    /* ★ PT-02：时限只在**已接下**之后才有意义（未接下的委托不计时，见 `isQuestExpired`）——
       下发给前端的是**正在走的那个倒计时**，不是"发布刻 + 24"的残留值。 */
    if (q.expiresAt !== undefined && q.acceptedTick !== undefined) {
      v.expiresAt = q.expiresAt;
      v.expiresText = expiresTextOf(world, q.expiresAt);             /* ★ T-128 */
    }
    if (q.acceptedTick === undefined) v.acceptanceDeadlineText = acceptanceDeadlineTextOf(q);
    if (q.acceptedTick !== undefined && q.expiresAt !== undefined) {
      const left = q.expiresAt - world.tick;
      const level = v.state === 'expired' ? 'expired'
        : v.state === 'active' && left > 0 && left <= 1 ? 'urgent'
        : v.state === 'active' && left > 0 && left <= 3 ? 'soon' : undefined;
      if (level) v.deadlineNotice = {
        key: q.id + ':' + q.expiresAt + ':' + level,
        level,
        text: level === 'expired' ? '这件委托已到期，请查看任务记录。'
          : (level === 'urgent' ? '委托即将到期：' : '委托临近到期：') + v.expiresText
      };
    }
    /* ★ T-096：已了结的原因（写下的优先；没写下的现算 —— 快照即时可见） */
    const closedReason = incidentClosedReasonOf(world, player, q);
    if (v.state === 'closed' && closedReason !== null) v.closedReason = closedReason;
    return v;
  });
}

/**
 * ★ **选择卡进快照前的最后一手**：给**委托卡**补上「接受前该知道的时限」。
 *
 * 为什么由装配层补、而不是 `offerViewOf` 自己填：
 *   · 时限说明要把时辰换算成"约几分钟"（`WORLD_TICK_MS`）—— 那是 `shared/config` 的
 *     部署常量，domain 层不读 env（与 `expiresTextOf` 的既有分工一致）；
 *   · `offerViewOf` 的签名与输出被 parity / 定向用例守着，**不在这里改它的行为**。
 *
 * 边界：只有 `commission` 卡补；支线卡与护身法卡原样返回（视图字段缺省 ⇒ 前端不显示这一行）。
 * 委托在两次读取之间被别的路径处理掉（`pendingCommissionOf` 返回 null）⇒ 原样返回，
 * 下一次快照自然收卡（与 `dropStaleOffer` 的"静默收起"同一条口径）。
 */
export function offerViewForSnapshot(world: WorldState, player: Player): OfferView | null {
  const view = offerViewOf(world, player);
  if (!view || view.kind !== 'commission') return view;
  const q = pendingCommissionOf(world, player);
  return q ? { ...view, deadlineText: acceptanceDeadlineTextOf(q) } : view;
}
