import {pgxItemByKey} from '../domain/data/post-golden/gear.ts';
/**
 * SIDEQUEST CONTEXT / 支线提案的**候选集合 + 三道收窄**（M7-07）。
 *
 * 依据：规格 `docs/M7-CHAPTER1-SPEC.md` **§8**（AI 支线白名单）。
 *
 * ============================================================================
 * 一、这个模块存在的唯一理由：把"AI 别乱来"变成**可断言的输入违约**
 * ============================================================================
 *
 * 只把白名单写进提示词，等于**靠模型自觉**：它照样会编出 `itemKey: '筑基丹'`，
 * 而校验只能事后拒绝 —— 拒得掉，但那是打地鼠，不是收窄。
 *
 * 这里换一种做法：视图**下发候选集合**（§8.1 的五张名单），校验**逐项核对集合**。
 * 于是越界不是"模型不听话"，而是一次**可被断言的违约**，并且能给出**具体理由**
 * （哪一个键、不在哪张名单里）—— 对抗样本要求 100% 被拒**且给出理由**，靠的就是它。
 *
 * ============================================================================
 * 二、三道收窄（规格 §8.2 —— **只删不加**）
 * ============================================================================
 *
 * ```
 * ① 目标必须在**本次下发的候选集合**内        ← 本模块 checkSideQuestRaw()
 * ② 过 QuestValidator 的 11 项 + Reward Budget ← domain/quest-proposal 的既有实现
 * ③ 支线专用上限：只允许叙事类标签 + stones_minor + item_common，禁用 cult_*
 * ```
 *
 * ⚠️ `applyQuestProposal()` 内部会**再跑一遍** ② 与 Budget，所以本模块的检查
 * **不是** ② 的替代，而是"在花掉一次调用之前，先把明显违法的挡掉"。
 * 两道都要留：少了本模块 ⇒ 违法提案会走到 ② 才被拒（能拒，但理由不具体）；
 * 少了 ② ⇒ 本模块漏一个字段就是一个洞。
 *
 * ============================================================================
 * 三、它**不做**什么
 * ============================================================================
 *
 * - ❌ 不写世界、不写玩家、不发奖励（本文件全是纯函数）。
 * - ❌ 不 import 任何 provider / gateway —— 它不认识 AI 的存在，只认识"一份原始 JSON"。
 * - ❌ 不新增 schema：产出仍然是一份 `QuestProposal`，落地仍然走 `applyQuestProposal`。
 */
import { enemiesForPlayer } from '../domain/enemy-catalog.ts';
import type { Player, WorldState } from '../domain/types.ts';
/* ★ T-144：截断**只复用**对话链路的那一个实现（本仓禁止第二套截断 —— 它会劈开代理对） */
import { truncateText } from './dialogue-context.ts';
import { npcViewOf, playerViewOf, type QuestProposalView } from '../domain/ai-view.ts';
import type { QuestProposal } from '../domain/quest-proposal.ts';
import { BEASTS, ITEMS, LOCATIONS, NPCS, REALMS } from '../domain/world-data.ts';
import { GONGFA } from '../domain/data/gongfa.ts';
import {
  CONSEQUENCE_TAGS, OBJECTIVE_KINDS, QUEST_TYPES, SUPPORTED_OBJECTIVE_KINDS, THREAT_TIERS
} from '../domain/data/canon.ts';
import {
  ENTRUST_PER_ISSUER_TICKS, MAX_OBJECTIVES, MAX_TEXT_LEN, entrustedRecently, recentLetDownFrom
} from '../domain/quest-proposal.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
/* ★ T-149：「有事在身」的判据读**机会队列的只读视图**（唯一读取口，不自己翻 `world.questOpportunities`） */
import { opportunitiesOf } from '../domain/quest-opportunity.ts';
import { hasUnfinishedQuestFrom, ruleSideQuestPlanOf, talkTargetAvailable } from './quest-runner.ts';
import { isObjectiveSatisfied, locationReachable, validateQuestProposal } from '../domain/quest-proposal.ts';

/* ============================================================================
 * 四、五张名单（规格 §8.1）
 * ========================================================================== */

/**
 * **可发布 NPC**（**显式名单** —— 规格 §8.1 原文 ＋ T-147 的一次显式扩编）。
 *
 * ⚠️ 为什么是**名单**而不是"tier2 就算"：铁律 8 的例外入口必须**显式**。
 * 把名单写成 tier 判据，等于把"tier2 可以调 LLM"这句改成规则 —— 那不是本次裁决要的东西
 * （与 `data/ambient-chat.ts` 的名单是同一条纪律，见 `ambient-runner` 的文件头）。
 *
 * ★ **T-147（用户 2026-09-29 裁决"扩"）**：加入 **`wangzhanggui`（王掌柜，tier 1）**。
 * 依据是 M7-07 的 TASK 原文**自己立的规矩**：
 * > 发布者默认只允许 tier2；**若要放开 tier1，必须按 D-098 的做法新开一张显式名单并登记
 * > DECISIONS —— 不能借这个口子放宽铁律 8**。
 * 本名单就是那张"显式名单"（**一行 = 一次评审**），铁律 8 **未被放宽**：
 * tier0 仍一律不放行（见 `SIDEQUEST_ISSUER_TIER_MIN`），名单里的人是**逐个点过名**的。
 *
 * ⚠️ 两条连带事实（见 **D-175**）：
 *   ① 王掌柜**同时**在 `AMBIENT_CHAT_NPCS` 里 ⇒ 对他自由交谈会**同时**走 `npc_ambient_chat`
 *      与 `quest_proposal` 两条链路（**一次交谈两次调用**），节奏由 `aiSideQuestCooling`
 *      ＋ T-148 的免掷额度兜着；
 *   ② 于是 tier1 也能发 AI 委托 ⇒ `npc-tier-promotion` 里那句"他要先晋升，才能发那条用来
 *      晋升他的委托"**不再成立**（该模块的注释已同步更正 —— A 入口本就只读 core memory，
 *      而 core memory 此前已可由**规则委托**产生，故这不是新增的循环，只是**多了一个来源**）。
 */
export const SIDEQUEST_ISSUERS = ['xuanqingzi', 'zhoudatyan', 'wangzhanggui'] as const;

/**
 * ★ **2026-10-15（用户批准）：高阶发布者** —— 第二张显式名单（一行 = 一次评审），上面三人名单**原样不动**（既有断言钉着）。
 * 起因：三位老发布者都是凡人，筑基及以上玩家被他们托"讨伐遗墟怪"设定上违和；高阶怪的活只能由宗门或同阶 / 更高的人发布。
 * 名单里是两位**非宗门职责**的筑基修士（韩照 筑基初 · 温书遥 筑基中，均 tier ≥ 1）；入选只是进入"可发布者"口径
 * （与旧三人同一套闸门：tier 下限 · 在世 · 在场 · 冷却），自由交谈的 AI 许可（`AMBIENT_CHAT_NPCS`）不随之放开。
 * ⚠️ 宗门职责人物（事务执事 / 传功讲师 / 藏经阁管事…）**不进这里**：`aiq-ai-fallback` 的既有守卫规定他们永不触达模型传输层；
 *    "宗门里发布"走告示栏（署名本宗事务执事，纯规则，见 `commission-board.publisherFor`）。
 */
export const SIDEQUEST_HIGH_ISSUERS = ['hanzhao', 'wenshuyao'] as const;

/** 在不在"可发布者"名单口径里（旧三人 ∪ 高阶名单）；tier / 在世等闸门另判 */
export function isSideQuestIssuerId(npcId: string): boolean {
  return (SIDEQUEST_ISSUERS as readonly string[]).includes(npcId) || (SIDEQUEST_HIGH_ISSUERS as readonly string[]).includes(npcId);
}

/**
 * 名单允许的**最低** tier（= 1）。
 *
 * T-147 之前这里是一条 `def.tier !== 2` 的**精确**判据 —— 它会把**刻意加进来的 tier1 成员**
 * 静默挡掉（名单独占，却判不动），所以必须放宽；但**不能**直接删掉：那等于让一次笔误
 * （把 tier0 的 Background 写进名单）就能违反铁律 8「tier0 纯规则、永不调 LLM」。
 * 保留一条**下限** ⇒ 名单是显式例外，但**不含 tier0**。
 */
export const SIDEQUEST_ISSUER_TIER_MIN = 1;

/** **可用地点**：13 个旧地点（规格 §8.1 原文；新宗门地点**不在**支线可用集里） */
export const SIDEQUEST_LOCATIONS = [
  'zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin',
  'pomeao', 'shanxia', 'dongyi', 'qinghedu', 'hewan', 'wangyunpo'
] as const;

/**
 * **可用敌人（历史基线）**：6 种（规格 §8.1 原文；试炼石傀与精英**不在**支线可用集里）。
 * ★ 2026-10-15：它不再是上限 —— 规则除害与给模型看的候选一律按玩家境界从 `domain/enemy-catalog` 动态取
 *   （将来的筑基 / 金丹及更高的怪登记了强度阶就自动进入）；这六种仍是第一章玩家的低阶候选，常量保留给既有断言与回退。
 */
export const SIDEQUEST_ENEMY_KEYS = [
  'wolf_eyed', 'wild_dog', 'boar_spirit', 'snake_stone', 'hawk_cliff', 'ape_guard'
] as const;

/**
 * **可用奖励标签**（规格 §8.1 原文的五条）。
 *
 * ★ 它同时就是 §8.2 的"支线专用上限"：`cult_minor` / `cult_major`（修为）、
 * `stones_major` / `item_fine`（超额）**根本不在这张表里** ⇒ "AI 定数值或奖励"
 * 在结构上写不出来。数值一律由规则层按静态表给（`data/rewards.ts`）。
 */
export const SIDEQUEST_REWARD_TAGS = [
  'knowledge_note', 'relation_warmth', 'reputation_rise', 'stones_minor', 'item_common'
] as const;

/** 支线只允许低威胁档（不给 `DANGEROUS` / `OVERWHELMING` 的支线） */
export const SIDEQUEST_THREAT_TIERS = ['TRIVIAL', 'NORMAL'] as const;

/** 一次支线最多几个目标（比主线契约的 8 更紧 —— 支线是插曲，不是工程） */
export const SIDEQUEST_MAX_OBJECTIVES = 1;
/** 支线文案上限（比 `MAX_TEXT_LEN` 紧） */
export const SIDEQUEST_MAX_TEXT_LEN = 120;

/**
 * 支线有效期（世界刻）。
 *
 * 由**规则层**给（模型写不出来）—— 支线是插曲，给玩家留够"回头再办"的余地；上限仍受 `MAX_EXPIRY_TICKS`(96) 夹着。
 * ★ T-128：48 → **72**（= 规则委托的 `RULE_QUEST_EXPIRY_TICKS`）。每个动作推 1 个时辰，48 刻在现实里也只有十来分钟
 * （2026-09-27 真人试玩：规则委托 24 刻 3 分钟就过期）；两类委托的期限对齐，玩家不必分辨是谁写的。
 */
/* ★ T-174c → T-175：与规则委托对齐，回到 **72**（时钟 2.5 分钟一刻 ⇒ ≈ 3 小时） */
export const SIDEQUEST_EXPIRY_TICKS = 72;

/**
 * **模型输出必须恰好是这些顶层键**（多一个 ⇒ 形状违约）。
 *
 * 为什么给"闭集"而不是"必需键的子集"：多出来的键意味着模型在**绕过契约**
 * 传别的东西（历史上有过 `"__proto__"` 这类样本），而它们会一路带进
 * `applyQuestProposal` 的 `readShape` —— 那里只读它认识的字段，于是多余的键
 * 会**静默存活**。这里直接一票否决，把"静默存活"变成"当场拒绝"。
 *
 * ⚠️ `issuerNpcId` **不在**这张表里：发布者由**服务端**决定（就是被搭话的那位），
 * 不让模型选 —— 否则它可以拿玄清子当幌子、挂到周大眼名下。
 */
export const SIDEQUEST_OUTPUT_KEYS = [
  'questType', 'premise', 'motivation', 'objectives', 'involvedLocations',
  'involvedNpcIds', 'possibleConsequences', 'allowedRewardTags', 'threatTier'
] as const;

/** 后果里**不许**出现的那一条（挂主线 —— 规格 §8.3 硬禁止） */
export const SIDEQUEST_FORBIDDEN_CONSEQUENCES = ['mainline_progress'] as const;

/**
 * **核心词屏蔽**（只作用于 `quest_proposal` 的**产出**）。
 *
 * ★ 开工指令修正③：**不禁止** AI 在正常对话里**提到**境界 / 功法 / 宗门；
 * 禁的是它把**没发生过的事**写成任务目标（"去宗门报到"、"你已入炼气"）。
 * 所以这张表的**作用域就是本模块**，不是全局词表。
 *
 * 三个来源**都从数据派生**（不硬编码）：
 *   · **核心功法名** ← `GONGFA` 的 `name`（今天 = 引气诀 / 抱元诀）；
 *   · **境界名** ← `REALMS`，**去掉第 0 项 `凡人`** —— "凡人"是这世界最普通的词，
 *     禁掉它会把"一个凡人的委托"这种正常句子也判死，而它并不构成"改境界";
 *   · **准入词** ← 这一小串是**宗门准入的表述**，M7 不许 AI 生成的任务碰它。
 */
export function sideQuestForbiddenWords(): string[] {
  const arts = Object.values(GONGFA).map((d) => d.name);
  const realms = REALMS.filter((r) => r !== '凡人');
  const gates = ['入宗', '入门弟子', '拜入', '考核', '试炼', '问心', '腰牌', '宗门身份'];
  return [...arts, ...realms, ...gates];
}

/**
 * 文案里有没有被屏蔽的核心词。
 *
 * @returns 命中的那个词（给理由用）；没有 ⇒ `null`
 */
export function sideQuestForbiddenWordIn(text: string): string | null {
  for (const w of sideQuestForbiddenWords()) {
    if (text.includes(w)) return w;
  }
  return null;
}

/* ============================================================================
 * 五、可用的物品键（`ITEMS` 全集 **减去信物与功法书**）
 * ========================================================================== */

/**
 * 支线可用物品：`ITEMS` 的全部键，**去掉两类**。
 *
 * 规格 §8.1 只写了"不含**信物**"（信物只在主线 / 脚本里流动）。这里**多去掉一类**
 * **功法书**，理由是硬约束而不是口味：§8.3 把「授予核心功法」列为硬禁止，
 * 而功法书键一旦进了候选集，模型就能把"拿到《抱元诀》"写成任务目标 ——
 * 那等于让支线**绕过 M7-02 立起来的那道门**（学功法是主线第 5 级的资格）。
 *
 * §8.2 明写三道收窄是「**只删不加**」⇒ 多删一类在授权范围内（见 D-115）。
 */
export function sideQuestItemKeys(): string[] {
  const tokens = new Set(['问心帖', '问心牌', '宗门腰牌']);
  const books = new Set(Object.values(GONGFA).flatMap((d) =>
    (d as { book?: string }).book !== undefined ? [(d as { book?: string }).book!] : []));
  return Object.keys(ITEMS).filter((k) => !tokens.has(k) && !books.has(k) && !pgxItemByKey(k));
}

/* ============================================================================
 * 六、发布者资格（装配层用；领域层不认识它）
 * ========================================================================== */

/**
 * 这位能不能作为 AI 支线的发布者。
 *
 * 三条：**在名单里** · **当前 tier ≥ `SIDEQUEST_ISSUER_TIER_MIN`(1)** · **在世**。
 * 第三条与 `ambientCovers` 同一条理由：给一个已经离场的人发委托，玩家找谁去？
 *
 * ⚠️ 中间那条**不再是 `tier === 2`**（★ T-147）：名单里已经有 tier1 的王掌柜，
 * 精确判据会把他**静默挡掉**（加了名单却没生效）。下限 1 仍把 tier0
 * （Background，铁律 8 禁调 LLM）挡在外面。
 */
export function sideQuestCovers(world: WorldState, npcId: string): boolean {
  if (!isSideQuestIssuerId(npcId)) return false;
  const def = npcDefOf(world, npcId);
  if (!def || def.tier < SIDEQUEST_ISSUER_TIER_MIN) return false;
  return world.npc[npcId]?.departed !== true;
}

/* ============================================================================
 * ★ T-149：**「有事在身」** —— 他**自己**有未了结的事，才托得动人
 * ============================================================================
 *
 * ## 病灶
 * T-147 之前，"发不发 AI 委托"只取决于：**跟谁说话 + 关系够不够 + 冷却 + 掷点/免掷**。
 * 里面**没有一条**问过"他手上到底有没有事" —— 于是模型可以为一个**什么都没发生**的人
 * 现编一件委托。这正是用户口径「**NPC 没有当前需求 ⇒ 不产生任务**」要堵的那道缝。
 *
 * ## 判据（**纯读**，用户 2026-09-29 裁决的口径）
 * 用户裁决「加闸门但用**机会队列**」。队列里的 `QuestOpportunity`（T-058）本身就是
 * "世界长出的任务需求"，而且它带两个可用字段（`types.ts`）：
 *   · `sourceNpcId` —— **这条机会就是他引起的**（他知道的事变了 / 他与你关系跨了档）；
 *   · `location`    —— **事发地**（缺省 = 与地点无关）。
 *
 * ⇒ 「他有事在身」= 队列里存在一条**未失效**的机会，且它
 *   **指向他本人**（`sourceNpcId === npcId`）**或落在他如今所在的地方**（`location === 他的 loc`）。
 *
 * ⚠️ **刻意收窄到"他"而不是"世上"**：用户点名的场景是「**NPC** 没有当前需求 ⇒ 不产生任务」。
 * 只判"队列非空"会让**世上别处出的事**也允许酒肆的掌柜来托你 —— 那是把"世界有事"错当"他有事"。
 * ⚠️ **代价如实登记**（见 **D-177**）：这条闸门在**新开局是冷的**（实测 day 1 与推进 6 个世界日
 * 后队列都是 0），所以它把 AI 委托整体推迟到"世界真的长出过一件事"之后。
 * ⚠️ **它与规则模板路径消费同一份队列**，两者关系见 D-177 §二：不是"谁优先"的新问题 ——
 * `runtime` 本来就是**一次交谈至多发布一条**（AI 落地 ⇒ 跳过规则），且两端共用
 * `entrustedRecently`（12 刻）⇒ 同一位发布者一个世界日至多一件。
 */
export function issuerHasMatter(world: WorldState, npcId: string): boolean {
  const list = opportunitiesOf(world);
  if (list.length === 0) return false;
  const now = typeof world.tick === 'number' && Number.isFinite(world.tick) ? Math.trunc(world.tick) : 0;
  const here = world.npc[npcId]?.loc;
  for (const o of list) {
    if (!o || o.expiresAt <= now) continue;          /* 过期即忘（与 pruneQuestOpportunities 同口径） */
    if (o.sourceNpcId === npcId) return true;        /* 这条机会就是他引起的 */
    if (here !== undefined && o.location === here) return true;   /* 事发地就是他现在待的地方 */
  }
  return false;
}

/**
 * ★ T-122：同一位发布者对同一名玩家，**一个世界日（12 刻）之内**给过委托（AI 或规则模板都算）⇒ 这期间不再请 AI 写新的。
 *
 * 病灶（2026-09-26 测试服实测）：AI 快起来以后，每跟玄清子 / 周大眼说一次话就落一条新 AI 委托 ——
 * 原有的三道上限（每人在途 1 条 · 每次交谈 1 条 · 任务簿 8 条）都**不管"同一个人隔多久再托你"**，
 * 于是聊天被"有件事，想请你去办"占满。
 *
 * 判据只读任务簿（`issuerNpcId` + `createdAtTick`）⇒ 零新状态、重启后天然正确。
 * 规则模板的发布（世界长出的机会，例如山林异兽的委托）**不受它限制** —— 它只收窄 AI 这一条。
 *
 * ★ T-127：**近来放过他鸽子**（`recentLetDownFrom`，3 个世界日）也算 —— 他不会托你，
 * 就别先花一次模型调用去写一条注定落不了地的委托（落地口 `applyQuestProposal` 里还有同一道闸）。
 * ⚠️ 落地前的复查也读本函数 ⇒ 这种情形在日志里记作 `issuer_cooldown`（一个名字管两种"这阵子别托"）。
 */
export const AI_SIDEQUEST_ISSUER_COOLDOWN_TICKS = ENTRUST_PER_ISSUER_TICKS;

/**
 * ★ **T-130：判据合并到 `domain/quest-proposal.entrustedRecently`**（口径只有一处）。
 *
 * T-122 原来在这里自己写了一遍"任务簿里同 issuer、12 刻之内"的循环；T-130 把
 * **规则侧**也接上了同一道闸（`publishQuestsForPlayer` 现在也读它），于是两处判据
 * 必须**逐字相同** —— 留两份迟早漂移（这正是本仓反复禁止的"第二套判据"）。
 * 行为不变：`ENTRUST_PER_ISSUER_TICKS === 12`，本函数就是它的别名。
 * ⚠️ T-130 顺带收窄了一处：**世界事件带来的委托（`defeat` + 事件实例）不再占名额** ——
 * 那是"出了事才来找你"，不该挡下同一个人今天的主动托付。
 */
export function aiSideQuestCooling(world: WorldState, player: Player, issuerId: string): boolean {
  return entrustedRecently(world, player, issuerId)
    || recentLetDownFrom(world, player, issuerId) !== null;
}

/* ============================================================================
 * 七、候选集合 → 视图（**只下发这些**）
 * ========================================================================== */

export interface SideQuestViewRequest {
  npcId: string;
  npcName: string;
  playerId: string;
  playerName: string;
  loc: string;
  /** 领域层 / 规则层给的那条**回退**提案的一句话（失败时用它） */
  rulePremise: string;
  /**
   * ★ **T-144：玩家这一轮的原话**（已 trim；按钮交谈 / 无自由输入 = 空串或缺省）。
   *
   * 它**只进载荷**、只供对端判断"这是不是一次可形成委托的自然机会"。
   * 规则层**不解析**这句话（"不许关键词 / 正则直接建任务"），判定权在对端，
   * 而"写不写、写什么"仍要过下面的候选集合与 `applyQuestProposal` 的十一项校验。
   *
   * 缺省（`undefined`）= 没有玩家表达 ⇒ 载荷与 T-144 之前**逐字节相同**，
   * 于是按钮交谈那条既有路径的行为一个字都不变。
   */
  playerText?: string;
}

/* ============================================================================
 * ★ T-144：**「自然机会」的判据与"拒写"契约**
 *
 * 病灶（用户 2026-09-29 口径）：AI 支线的派发**与玩家说了什么无关** ——
 * 只要跟够格的 NPC 搭话（再过一道按世界日掷的概率闸）就会请模型写一份委托，
 * 于是玩家体感是"NPC 时不时弹出一份通用委托"，而不是"我聊着聊着把事情聊出来了"。
 *
 * 修法（最小切片）：把**玩家的原话**带上线，并给出一条**可判定的拒写契约**——
 *   · 玩家表达了"我替你去办"的意愿 ⇒ 这才算一次**自然机会**（照写委托）；
 *   · 只是寒暄 / 问事 / 打探，或并未表示愿意替你办事 ⇒ **必须拒写**（`{decline:true}`）；
 *   · 没有玩家表达（按钮交谈）⇒ 不按此判，照旧代拟（既有行为逐字节不变）。
 *
 * ⚠️ 判据只有这一处（载荷文本 + 拒写形状）；规则层不解析玩家那句话。
 * ⚠️ "拒写"**不是拒绝**：它是一次**成功的、正确的**回答（对端说"这一轮没有机会"），
 * 所以它有自己的计数器（`declined`），不混进 `rejected`（那是"模型违约"）。
 * ========================================================================== */

/** 玩家原话带进载荷的上限（与对话链路的 `DIALOGUE_INPUT_MAX_CHARS` 同量级） */
export const SIDEQUEST_PLAYER_SAY_MAX_CHARS = 200;

/**
 * 「自然机会」的判定规则（**唯一一份**；改它必须同步 `quest-opportunity-chat` 套件）。
 *
 * ★ 2026-09-29 按外部复核稿（T-144 追加）补了**回指**要求，并各带一条"为什么必须写成这样"：
 *
 * | 追加要求 | 为什么措辞必须带上边界 |
 * |---|---|
 * | `premise` 第一句要**呼应玩家原话** | 否则委托读起来仍是"随机发布的通用委托"，体感不变 |
 * | "用一两句短话概括，**不要照抄原句**" | `SIDEQUEST_MAX_TEXT_LEN = 120`；照抄原句（可长到 200 字）会把 `premise` 顶过上限 ⇒ 整份提案被判 `text_too_long` **正当拒绝**——那是"照抄"这条指示自己招来的假拒绝 |
 * | "写不出自然呼应 ⇒ 改为拒写" | 给对端一条**自我校验**兜底：牵强拼凑本身就说明这不算机会 |
 *
 * ⚠️ **它只是提示层**：`involvedLocations` / `involvedNpcIds` 的**存在性由代码保证**，不靠这句话 ——
 * `checkSideQuestRaw` 判 `unknown_location` / `location_not_allowed` / `unknown_npc`，
 * `validateQuestProposal` 再判 `unknown_location` / `unknown_npc` / `locations_reachable`。
 * 这句话只降低"先编一个不存在的地名、再被拒一次"的**重试率**，它不是判据。
 * ⚠️ 判据只有这一处（载荷文本 + 拒写形状）；规则层不解析玩家那句话。
 * ⚠️ **载荷预算纪律（DECISIONS D-170）**：这段文本是**上线字节的大头**。D-170 执行①
 * （2026-09-29，删 `enemies` 死重 + 压缩本规则与 `brief`）后，最坏情况
 * （生产 `rulePremise` + 200 字玩家原话）载荷 = 4757 / 6000 bytes，余量 1243。
 * 再加提示词**先做减法**（删重复 / 删代码已保证的话），**不许调大上限**（`m7-07` F④ 的护栏）。
 */
export const SIDEQUEST_OPPORTUNITY_RULE =
  'player_says是对方刚说的话。非空时，明确愿意帮忙才写委托；'
  + '「要不我替你去看看？」属于明确愿意帮忙，即使带问号也应写。'
  + '寒暄、问消息、打探而没有帮忙意愿时，只输出when_none，不要解释原因。空串可代拟。'
  + '目标和前提已由规则定好，premise只从premise_variants中选；'
  + '对主动帮忙用「既然你愿意帮忙」回指，不要照抄原句，不添加新的事件。'
  + '写不出与帮忙意愿相符的委托才输出when_none；其余字段（含involvedNpcIds、involvedLocations）必须原样复制output_example。';

/**
 * 「这一轮没有可形成委托的自然机会」时，对端应当输出的**唯一形状**（闭集，1 个键）。
 *
 * 刻意**不并入** `SIDEQUEST_OUTPUT_KEYS`：那 9 个键是**一份委托**的形状，
 * 而这是"**没有**委托"的形状 —— 两者混在一起，`checkSideQuestRaw` 的键数闭集就不再是判据。
 */
export const SIDEQUEST_DECLINE_KEY = 'decline';

/** 确定性装配的规则载荷（**是"这次要写什么"，不是"世界长什么样"**） */
function briefOf(req: SideQuestViewRequest): string[] {
  return [
    '替一位镇上的长辈拟一份委托。',
    '发布者：' + req.npcName + '（' + req.npcId + '），在 ' + req.loc + '。',
    '他想托玩家办的事（规则层已定，你只是把它写成话）：' + req.rulePremise,
    '目标、地点、物品、奖励标签只许从 choose_from 里挑；不要写任何数字（屏蔽词见 limits.forbidden_words）。'
  ];
}

/**
 * `talk` 目标的候选：**静态卡司里、常驻在支线可用地点的那些人**（按键排序 ⇒ 确定性）。
 *
 * 校验侧（`checkSideQuestRaw`）认的是"世界上真实存在的 NPC"，比这里宽 ——
 * 这里只是**给模型看的名单**：不给名单，模型只能凭空编人名，编出来的必然 `target_not_in_candidates`。
 */
function talkTargetsOf(issuerNpcId: string): { id: string; name: string }[] {
  const locs = new Set<string>(SIDEQUEST_LOCATIONS);
  return Object.values(NPCS)
    .filter((d) => d.key !== issuerNpcId && d.tier <= 2 && locs.has(d.loc))
    .map((d) => ({ id: d.key, name: d.name }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** 每种目标类型要带的引用（与 `checkSideQuestRaw` / `validateQuestProposal` 的必填项一一对应） */
const OBJECTIVE_NEEDS: Readonly<Record<string, string>> = {
  talk: 'targetId ∈ talk_targets[].id',
  go: 'locId ∈ locations[].id',
  get: 'targetId ∈ items（可选 count，正整数）',
  observe: 'locId ∈ locations[].id'
};

/**
 * ★ T-102：把**整份候选集合 + 输出契约**确定性装配成一段 JSON（作为 `ruleText` 交给传输层）。
 *
 * 为什么非这样不可：Chat Completions 线上，模型**只看得见 `ruleText`**（`wireBodyOf` 的 user 消息）。
 * M7-07 的视图虽然带着 `candidates` / `outputKeys`，但它们**从没上过线** ——
 * 模型拿到的只是五行散文，既不知道顶层键必须恰好是哪九个，也不知道地点 / 物品 / 人名的合法键，
 * 于是它要么想很久（测试服 10/10 在 6s 超时），要么写出一份必然被 `bad_shape` 拒掉的东西。
 * 与 `renderDialoguePayload` / `renderAmbientPayload` 同一条做法：**载荷就是契约**。
 *
 * ⚠️ 名单**只删不加**：这里列的每一项都是视图 `candidates` 里已有的（或其显示名），
 * `talk_targets` 是校验侧"真实存在的 NPC"的子集 —— 给模型的选择面**不比校验更宽**。
 */
export function renderSideQuestPayload(
  req: SideQuestViewRequest,
  c: QuestProposalView['candidates'],
  outputKeys: readonly string[],
  plan?: SideQuestPlan
): string {
  if (plan) {
    const example = sideQuestPlanOutput(plan);
    return JSON.stringify({
      task: 'quest_proposal', issuer: { id: req.npcId, name: req.npcName }, at: req.loc,
      opportunity: {
        rule: SIDEQUEST_OPPORTUNITY_RULE,
        player_says: truncateText(req.playerText ?? '', SIDEQUEST_PLAYER_SAY_MAX_CHARS),
        when_none: { decline: true }
      },
      instruction: '规则已定一项真实需求及一个目标。只从premise_variants选一句作premise，其余字段原样复制output_example；不得增加救援、护送、交付、报告或其他事实。',
      premise_variants: sideQuestPremises(plan),
      limits: { max_objectives: 1, max_text_chars: SIDEQUEST_MAX_TEXT_LEN },
      output_keys: outputKeys, output_example: example
    });
  }
  const kinds = c.objectiveKinds.filter((k) => OBJECTIVE_NEEDS[k] !== undefined);
  return JSON.stringify({
    task: 'quest_proposal',
    brief: briefOf(req),
    issuer: { id: req.npcId, name: req.npcName },
    at: req.loc,
    /*
     * ★ **T-144：「自然机会」判据**（详见本节顶部）。
     * `player_says` = 玩家这一轮的原话（截断到 `SIDEQUEST_PLAYER_SAY_MAX_CHARS`）；
     * `when_none` = 没有机会时**唯一**可输出的形状（1 个键，见 `isSideQuestDecline`）。
     */
    opportunity: {
      rule: SIDEQUEST_OPPORTUNITY_RULE,
      player_says: truncateText(req.playerText ?? '', SIDEQUEST_PLAYER_SAY_MAX_CHARS),
      when_none: { [SIDEQUEST_DECLINE_KEY]: true }
    },
    choose_from: {
      questType: QUEST_TYPES,
      objectives: kinds.map((k) => ({ kind: k, needs: OBJECTIVE_NEEDS[k] })),
      locations: c.locations.map((id) => ({ id, name: LOCATIONS[id]?.name ?? id })),
      talk_targets: talkTargetsOf(req.npcId),
      items: c.itemKeys,
      /*
       * ★ **敌人名单刻意不下发**（D-170 执行①）：支线的 `objectiveKinds` 已剔除 `defeat`
       * （T-096：事件实例 AI 拿不到），模型对敌人**没有任何可写的目标** ——
       * 给它一张用不了的名单只会诱导它编出必然被 `objective_kind_unsupported` 拒掉的
       * `defeat`，白占 ~270 bytes。敌人产出的物品（如狼牙）在 `items` 名单里，那才是
       * 模型够得着敌人的唯一方式。`SIDEQUEST_ENEMY_KEYS` 本身仍是规格 §8.1 的名单
       * （留在视图 `candidates` 与 A② 的防错字断言里），只是不上线。
       */
      possibleConsequences: CONSEQUENCE_TAGS.filter(
        (t) => !(SIDEQUEST_FORBIDDEN_CONSEQUENCES as readonly string[]).includes(t)),
      allowedRewardTags: c.rewardTags,
      threatTier: c.threatTiers
    },
    limits: {
      max_objectives: c.maxObjectives,
      max_text_chars: c.maxTextLen,
      text_fields: ['premise', 'motivation'],
      forbidden_words: sideQuestForbiddenWords()
    },
    output_keys: outputKeys,
    output_example: {
      questType: 'find',
      premise: '（一句话写清要玩家做什么）',
      motivation: '（一句话写清发布者为什么托人）',
      objectives: [{ kind: 'go', locId: 'shanlin' }],
      involvedLocations: ['shanlin'],
      involvedNpcIds: [],
      possibleConsequences: ['relation_shift'],
      allowedRewardTags: ['stones_minor'],
      threatTier: 'TRIVIAL'
    }
  });
}

/**
 * 装配一份 `QuestProposalView`。
 *
 * 返回 `null` 表示**这次不该发**（发布者不够格 / 玩家不在场）。
 * "不够格就返回 null，让调用方走规则模板"是唯一正确的失败姿势 ——
 * 返回一份"候选集合是空的"视图只会让模型瞎编。
 */
export function sideQuestViewOf(
  world: WorldState,
  player: Player,
  req: SideQuestViewRequest,
  plan: SideQuestPlan | null = sideQuestPlanOf(world, player, req.npcId)
): QuestProposalView | null {
  if (!sideQuestCovers(world, req.npcId)) return null;
  if (player.loc !== req.loc) return null;
  if (!plan) return null;

  const candidates: QuestProposalView['candidates'] = {
    issuerNpcId: req.npcId,
    /* 只列**当前真做得到**的那些（`deliver` 会被 Validator 确定性拒绝 ⇒ 不列） */
    objectiveKinds: SUPPORTED_OBJECTIVE_KINDS.filter((k) => k !== 'discover' && k !== 'defeat'),   /* ★ T-096：defeat 要绑定真实事件实例，AI 拿不到也不许碰 */
    locations: SIDEQUEST_LOCATIONS,
    enemyKeys: enemiesForPlayer(player, { tier: 'normal' }).map((e) => e.key),   /* ★ 2026-10-15：按玩家境界动态给，不再固定六种 */
    itemKeys: sideQuestItemKeys(),
    rewardTags: SIDEQUEST_REWARD_TAGS,
    threatTiers: SIDEQUEST_THREAT_TIERS,
    maxObjectives: SIDEQUEST_MAX_OBJECTIVES,
    maxTextLen: SIDEQUEST_MAX_TEXT_LEN
  };

  return {
    kind: 'quest_proposal',
    /* ★ T-102：`ruleText` 就是上线的那份载荷（候选集合 + 输出契约），不再是五行散文 */
    ruleText: renderSideQuestPayload(req, candidates, SIDEQUEST_OUTPUT_KEYS, plan),
    /* 两个视图都经**既有装配函数**（`ai-view` 是它们形状的唯一出处，不在这里手拼） */
    /* ★ T-147：tier **如实**（名单里已有 tier1 的王掌柜）—— 写死 2 会让视图对模型说假话 */
    npc: npcViewOf({ key: req.npcId, name: req.npcName, tier: npcDefOf(world, req.npcId)?.tier ?? 2 }),
    player: playerViewOf(player),
    loc: req.loc,
    candidates,
    outputKeys: SIDEQUEST_OUTPUT_KEYS
  };
}

/* ============================================================================
 * 八、三道收窄的①③（② 与 Budget 在 `applyQuestProposal` 里）
 * ========================================================================== */

/** 支线侧的拒绝理由（**闭集，只增**：调用方按名判定，不按文案） */
export const SIDEQUEST_REJECTIONS = [
  'bad_shape',              /* 不是对象 / 顶层键多于契约 / 缺必备键 */
  'text_too_long',          /* 文案超 `SIDEQUEST_MAX_TEXT_LEN` */
  'too_many_objectives',    /* 目标数超 `SIDEQUEST_MAX_OBJECTIVES` */
  'objective_kind_unknown', /* 目标类型不在 `OBJECTIVE_KINDS` */
  'objective_kind_unsupported', /* 类型认识但当前做不了（`deliver`） */
  'target_not_in_candidates',   /* 目标 ID 不在**本次下发的候选集合**里 */
  'unknown_location',       /* `involvedLocations` 里有不存在的键 */
  'location_not_allowed',   /* 地点存在但不在支线可用集里（例：宗门地点） */
  'unknown_npc',            /* `involvedNpcIds` 里有不存在的键 */
  'reward_tag_not_allowed', /* 奖励标签不在支线白名单（含全部 `cult_*`） */
  'threat_tier_not_allowed',/* 威胁档不在 `SIDEQUEST_THREAT_TIERS` */
  'hook_forbidden',         /* `mainlineHooks` 非空 */
  'consequence_forbidden',  /* 后果里出现 `mainline_progress` */
  'forbidden_word',         /* 文案命中核心词 */
  'plan_mismatch'           /* C4：模型改变预定目标、前提或措辞闭集 */
] as const;
export type SideQuestRejection = (typeof SIDEQUEST_REJECTIONS)[number];

export interface SideQuestCheck {
  ok: boolean;
  rejected: SideQuestRejection[];
  /** `ok === true` 时是**补齐后的**原始提案（`issuerNpcId` 由服务端填） */
  raw: Record<string, unknown> | null;
}

/**
 * ★ **T-144：这一轮对端说"没有可形成委托的自然机会"吗**。
 *
 * 判据是**形状**（恰好一个键，值为 `true`），不是文案、不是关键词：
 *   · 多一个键 ⇒ 不是这个形状（那要么是一份提案、要么是违约，各走各的路）；
 *   · `decline:false` ⇒ 不是（`false` 没有任何语义，不当成"没有机会"）；
 *   · 非对象 / 数组 / 缺键 ⇒ 不是。
 *
 * ⚠️ 它**只判形状**：过不了这里的输入会照旧交给 `checkSideQuestRaw`，
 * 由那把更严的尺子给出**闭集理由**（`bad_shape` 等）。
 */
export function isSideQuestDecline(raw: unknown): boolean {
  return isPlainObject(raw)
    && Object.keys(raw).length === 1
    && raw[SIDEQUEST_DECLINE_KEY] === true;
}

/**
 * ★ **校验只要这些事实** —— 一个窄快照，**不是 `WorldState`**。
 *
 * 为什么非要把类型收窄：本函数要跑在**异步段**（AI 的回包之后），而那条纪律是
 * 「`await` 之后世界一个字节都不许读」（`ambient-runner` 文件头 §三）。
 * 收成"一份 id 名单"之后，异步段**拿不到**世界对象，纪律就从"靠自觉"变成"写不出来"。
 */
export type SideQuestPlan = NonNullable<ReturnType<typeof ruleSideQuestPlanOf>>;

/** 只在派发时读取世界，模型拿不到整张候选百科。 */
export function sideQuestPlanOf(world: WorldState, player: Player, issuerId: string): SideQuestPlan | null {
  if (player.flags.offer || player.flags.encounter) return null;
  if (!sideQuestCovers(world, issuerId) || aiSideQuestCooling(world, player, issuerId)) return null;
  return ruleSideQuestPlanOf(world, player, issuerId, SIDEQUEST_LOCATIONS);
}

export function sideQuestPremises(plan: SideQuestPlan): string[] {
  return ['', '劳烦你，', '既然你愿意帮忙，'].map((prefix) => prefix + plan.proposal.premise);
}

/** 规则定字段；AI只能选其中一种不改变含义的语气。 */
export function sideQuestPlanOutput(plan: SideQuestPlan): Record<string, unknown> {
  return Object.fromEntries(SIDEQUEST_OUTPUT_KEYS.map((key) => [key, plan.proposal[key]]));
}

export function checkPlannedSideQuestRaw(facts: SideQuestFacts, plan: SideQuestPlan, raw: unknown): SideQuestCheck {
  const checked = checkSideQuestRaw(facts, plan.proposal.issuerNpcId, raw);
  if (!checked.ok || !checked.raw) return checked;
  const source = raw as Record<string, unknown>;
  const example = sideQuestPlanOutput(plan);
  const matches = SIDEQUEST_OUTPUT_KEYS.every((key) => key === 'premise'
    ? sideQuestPremises(plan).includes(source[key] as string)
    : JSON.stringify(source[key]) === JSON.stringify(example[key]));
  return matches ? checked : { ok: false, raw: null, rejected: ['plan_mismatch'] };
}

/** 异步期间可能变了：已满足、不可达或需求到期一律不再发布。临时不在场留待下次。 */
export function sideQuestPlanInvalidReason(world: WorldState, player: Player, plan: SideQuestPlan): string | null {
  const id = plan.proposal.issuerNpcId;
  if (!sideQuestCovers(world, id) || !world.npc[id]) return 'issuer_unavailable';
  if (!LOCATIONS[world.npc[id]!.loc]) return 'issuer_unavailable';
  if (plan.expiresAt <= world.tick || !opportunitiesOf(world).some((o) => o.key === plan.opportunityKey && o.expiresAt > world.tick)) return 'opportunity_expired';
  if (isObjectiveSatisfied(player, plan.proposal.objectives[0]!)) return 'already_satisfied';
  const objective = plan.proposal.objectives[0]!;
  if (objective.kind === 'talk' && !talkTargetAvailable(world, objective.targetId!)) return 'target_unavailable';
  if (objective.kind === 'talk' && !locationReachable(world.npc[id]!.loc, world.npc[objective.targetId!]!.loc, LOCATIONS)) return 'target_unreachable';
  const validation = validateQuestProposal(world, plan.proposal);
  if (!validation.ok) return 'proposal_invalid';
  if (aiSideQuestCooling(world, player, id) || hasUnfinishedQuestFrom(player, id, world)) return 'issuer_cooldown';
  return null;
}

export interface SideQuestFacts {
  /** 今天真实存在的 NPC 键（静态卡司 ∪ 世界里的随机路人） */
  readonly npcIds: readonly string[];
}

/** 从世界取那份窄快照（**只在同步段调用**） */
export function sideQuestFactsOf(world: WorldState): SideQuestFacts {
  return { npcIds: [...new Set([...Object.keys(NPCS), ...Object.keys(world.npc)])] };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isStrArr = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every(isStr);

/**
 * 三道收窄的①③。**②（QuestValidator 11 项）不在这里跑** —— 那是
 * `applyQuestProposal` 的职责，本函数是"在花掉一次落地之前先筛一遍"。
 *
 * ⚠️ `issuerNpcId` **由本函数用服务端那一位覆盖**（不是从 `raw` 读）：
 * 发布者的身份是**服务端的事实**，不是模型的输入。模型就算写了别人，
 * 也会在这里被覆盖掉 —— 于是"拿玄清子当幌子挂到别人名下"写不出来。
 */
export function checkSideQuestRaw(
  facts: SideQuestFacts,
  issuerNpcId: string,
  raw: unknown
): SideQuestCheck {
  const rejected = new Set<SideQuestRejection>();
  const deny = (r: SideQuestRejection): SideQuestCheck => {
    rejected.add(r);
    return { ok: false, rejected: [...rejected], raw: null };
  };

  if (!isPlainObject(raw)) return deny('bad_shape');

  /* ---- 顶层键必须**恰好**是契约那一组（多一个都不行） ---- */
  const keys = Object.keys(raw);
  if (keys.length !== SIDEQUEST_OUTPUT_KEYS.length) return deny('bad_shape');
  for (const k of keys) {
    if (!(SIDEQUEST_OUTPUT_KEYS as readonly string[]).includes(k)) return deny('bad_shape');
  }

  /* ---- 文案：长度 + 核心词 ---- */
  for (const f of ['premise', 'motivation'] as const) {
    const v = raw[f];
    if (!isStr(v)) return deny('bad_shape');
    if (v.trim().length > SIDEQUEST_MAX_TEXT_LEN) return deny('text_too_long');
    if (sideQuestForbiddenWordIn(v) !== null) return deny('forbidden_word');
  }

  /* ---- 目标：数量 / 类型 / 目标 ID 必须在候选集合里 ---- */
  const objs = raw['objectives'];
  if (!Array.isArray(objs) || objs.length < 1) return deny('bad_shape');
  if (objs.length > SIDEQUEST_MAX_OBJECTIVES) return deny('too_many_objectives');

  const items = new Set(sideQuestItemKeys());
  const locs = new Set<string>(SIDEQUEST_LOCATIONS);

  for (const o of objs) {
    if (!isPlainObject(o)) return deny('bad_shape');
    const kind = o['kind'];
    if (!isStr(kind)) return deny('bad_shape');
    if (!(OBJECTIVE_KINDS as readonly string[]).includes(kind)) return deny('objective_kind_unknown');
    if (!(SUPPORTED_OBJECTIVE_KINDS as readonly string[]).includes(kind)) {
      return deny('objective_kind_unsupported');
    }
    /* ★ T-096：`defeat` 只由规则模板发（它要绑定一个真实的事件实例）—— AI 写了也一律拒 */
    if (kind === 'defeat') return deny('objective_kind_unsupported');
    /* `locId` 必须在**支线可用地点**里（不是"地图上存在就行"） */
    const locId = o['locId'];
    if (locId !== undefined) {
      if (!isStr(locId)) return deny('bad_shape');
      if (!(locId in LOCATIONS)) return deny('unknown_location');
      if (!locs.has(locId)) return deny('location_not_allowed');
    }
    /*
     * `targetId` 的合法集**按目标类型分**：
     *   · `talk` → 必须是世界上**真实存在**的 NPC 键（支线不许点名不存在的人）；
     *   · `get`  → 物品键，必须在支线物品白名单里（挡住信物与功法书）；
     *   · 其余（go / observe）→ 走 `locId`，不该带 targetId。
     * 敌人键只以"物品"的形式出现（打猎的产出），所以这里不需要单开一支 ——
     * 但候选集**照发**：`candidates.enemyKeys` 是给模型看的可用敌人，落地时
     * 仍然要经 `get` + 物品白名单这一关（试炼石傀的产出是空的，写不出来）。
     */
    const targetId = o['targetId'];
    if (targetId !== undefined) {
      if (!isStr(targetId)) return deny('bad_shape');
      if (kind === 'get') {
        if (!items.has(targetId)) return deny('target_not_in_candidates');
      } else if (kind === 'talk') {
        if (!facts.npcIds.includes(targetId)) return deny('target_not_in_candidates');
      } else {
        /* 其余类型带 targetId ⇒ 不在候选集里（让契约保持窄） */
        return deny('target_not_in_candidates');
      }
    }
  }

  /* ---- 涉及的地点 / NPC ---- */
  const invLocs = raw['involvedLocations'];
  if (!isStrArr(invLocs, 8)) return deny('bad_shape');
  for (const l of invLocs) {
    if (!(l in LOCATIONS)) return deny('unknown_location');
    if (!locs.has(l)) return deny('location_not_allowed');
  }
  const invNpcs = raw['involvedNpcIds'];
  if (!isStrArr(invNpcs, 8)) return deny('bad_shape');
  for (const n of invNpcs) {
    if (!facts.npcIds.includes(n)) return deny('unknown_npc');
  }

  /* ---- 后果：不许挂主线 ---- */
  const cons = raw['possibleConsequences'];
  if (!isStrArr(cons, 8)) return deny('bad_shape');
  for (const c of cons) {
    if ((SIDEQUEST_FORBIDDEN_CONSEQUENCES as readonly string[]).includes(c)) {
      return deny('consequence_forbidden');
    }
    if (sideQuestForbiddenWordIn(c) !== null) return deny('forbidden_word');
  }

  /* ---- 奖励标签：只允许支线那五条（`cult_*` 一网打尽） ---- */
  const tags = raw['allowedRewardTags'];
  if (!isStrArr(tags, 8)) return deny('bad_shape');
  for (const t of tags) {
    if (!(SIDEQUEST_REWARD_TAGS as readonly string[]).includes(t)) {
      return deny('reward_tag_not_allowed');
    }
  }

  /* ---- 威胁档 ---- */
  const tier = raw['threatTier'];
  if (!isStr(tier)) return deny('bad_shape');
  if (!(THREAT_TIERS as readonly string[]).includes(tier)) return deny('bad_shape');
  if (!(SIDEQUEST_THREAT_TIERS as readonly string[]).includes(tier)) {
    return deny('threat_tier_not_allowed');
  }

  /* ---- 其余必备键：形状必须对（值本身由 ② 判） ---- */
  if (!isStr(raw['questType'])) return deny('bad_shape');

  /*
   * ★ **`mainlineHooks` 强制为空**：不是"校验它是不是空"，而是**根本不给模型这个字段**
   * （它不在 `SIDEQUEST_OUTPUT_KEYS` 里）—— 这里补一个空数组交给下游。
   * "挂主线 Hook"因此是**结构上写不出来**，而不是"写了会被拒"。
   */
  /*
   * ★ **补齐那几个只有规则层能给的字段**（它们**不在** `SIDEQUEST_OUTPUT_KEYS` 里，
   * 所以模型根本写不出来 —— 这里是服务端唯一填它们的地方）。
   *
   * 为什么要这一步，而不是把字段交给模型：`QuestProposal` 是**规则契约**，不是提示词。
   * `applyQuestProposal` 的 `readShape` 要求这些键存在且形状正确，缺一个就是 `bad_shape`
   * ⇒ 一份"模型只写了文字"的提案**永远落不了地**。四种角色正好对应四件事：
   *
   * | 字段 | 谁定 | 为什么 |
   * |---|---|---|
   * | `issuerNpcId` | **服务端**（被搭话的那位） | 发布者身份是事实，不是模型的输入 |
   * | `mainlineHooks` | **恒为 `[]`** | §8.3 硬禁止挂主线；给空数组 = 结构上写不出来 |
   * | `requiredKnownFacts` | **恒为 `[]`** | 不许引用秘密事实；AI 也不该拿事实表当上下文 |
   * | `worldVarEffects` | **恒为 `[]`** | 世界变量效果由世界演化给，不由委托给 |
   * | `expiryCondition` | **规则层的固定值** | 有效期是节奏参数（`SIDEQUEST_EXPIRY_TICKS`），不是文案 |
   * | `progressionBudget` | **恒为 `0/0`** | 奖励**不由提案请求**，而由 `allowedRewardTags` + 静态表给 |
   */
  const shaped: Record<string, unknown> = {
    ...raw,
    issuerNpcId,
    mainlineHooks: [],
    requiredKnownFacts: [],
    worldVarEffects: [],
    expiryCondition: { ticks: SIDEQUEST_EXPIRY_TICKS },
    progressionBudget: { power: 0, narrative: 0 }
  };

  return { ok: true, rejected: [], raw: shaped };
}

/**
 * 把一条**已过三道收窄**的提案交给唯一落地口。
 *
 * ⚠️ 本函数**只做类型收口**（`Record<string, unknown>` → `QuestProposal`），
 * 真正的校验与写入仍然发生在 `applyQuestProposal` 内部 —— 这里绝不自己写任务簿。
 */
export function asQuestProposal(raw: Record<string, unknown>): QuestProposal {
  return raw as unknown as QuestProposal;
}

/** 便于日志 / 状态端点：一份候选集合的规模摘要（纯函数） */
export function candidateSummary(v: QuestProposalView): string {
  const c = v.candidates;
  return 'cand issuer=' + c.issuerNpcId + ' loc=' + c.locations.length
    + ' foe=' + c.enemyKeys.length + ' item=' + c.itemKeys.length
    + ' tag=' + c.rewardTags.length;
}

/** 野物表里今天真的存在的那些 key（给守卫测试核对白名单没有写错字） */
export function beastKeysInTable(): string[] {
  return BEASTS.map((b) => b.key);
}

/** `MAX_OBJECTIVES` 的支线上限（导出给测试断言"支线比主线更紧"） */
export const MAINLINE_MAX_OBJECTIVES = MAX_OBJECTIVES;
