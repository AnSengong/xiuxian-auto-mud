import { npcTalkText } from '../domain/talk-input.ts';
import { PLEDGE_FACT_LINES } from '../domain/data/pledge-lines.ts';
import { chapterEvasion, chapterPolicy, chapterSpoiler, guardChapterReply, strictChapterPolicy, type ChapterPolicy } from './chapter-guard.ts';
import { ch1ActionFactsOf, guardCh1ActionReply, type Ch1ActionFacts } from '../domain/ch1-action-facts.ts';
import { scrubInvisible } from '../shared/text-scrub.ts';
/**
 * **自由对话 Runner —— 带外执行的「重要 NPC 会真的回话」**（M5-F / T-081）。
 *
 * 依据：用户 2026-09-23 口径（"参考 T-062 已有的异步 cognition 框架，同一模式用于对话：
 * 动作先返回（可先用占位提示）· AI 生成的回答算出来后作为后续事件补进事件流 ·
 * 玩家这段时间可正常做别的动作，不得被这次对话卡住 · 此路径单独设超时（明显短于 20s）·
 * 超时直接走现有台词兜底 · 连续发起对话时前一条未返回前不得并发发起下一次调用 ·
 * 一次交谈最终**只有一条** NPC 回答 · 迟到结果必须丢弃 · 排队只限制同一组玩家与 NPC"）。
 *
 * ============================================================================
 * 一、它与 T-062（异步认知）是同一条模式，四处刻意对齐
 * ============================================================================
 *
 * | # | 认知（T-062） | 对话（本模块） |
 * |---|---|---|
 * | 1 | `dispatch()` 只做"检测 + 起 promise"，`void` 掉 | 同：HTTP 响应**永不**等 AI |
 * | 2 | 视图在**派发那一刻同步**构造完，`await` 之后不读世界 | 同：`replyViewOf()` 是唯一的读世界点 |
 * | 3 | 超时 ⇒ 记账 + 不入队 + 世界继续 | 超时 ⇒ 记账 + **回退规则台词** + 玩家继续 |
 * | 4 | 并发超限 ⇒ **丢弃**（不排队） | 同：同一组「玩家+NPC」在飞时**不再发起**（本轮给兜底台词） |
 *
 * ============================================================================
 * 二、"一次交谈最终只有一条 NPC 回答"是怎么保证的（用户点名）
 * ============================================================================
 *
 * 三件事合起来把它变成**结构性质**：
 *
 *   ① 领域层（`actions/talk.ts`）在自由对话路径上**只产出一条占位白描**（`sys`），
 *      **不产出**规则台词 —— 所以不存在"先显示完整规则台词、几秒后又追加一条 AI 回答"；
 *   ② 本模块对**一次派发只写一次**（`emit()` 只被调用一次：成功写 AI 文本、失败写兜底）；
 *   ③ 迟到结果**结构性丢弃**：超时由网关的 `withTimeout` 给出终局，
 *      `runOne` 在 `await` 之后不会再看到那个晚到的值（它已经被 promise 竞速丢掉）。
 *
 * 回答的**归属**：`replyViewOf()` 在派发那一刻就把「哪个玩家 / 哪个 NPC / 哪句话」
 * 冻结进视图，`emit()` 用的是同一份快照 —— 于是"串到下一轮"在结构上不可能。
 *
 * ============================================================================
 * 三、它**不做**什么
 * ============================================================================
 *
 * - ❌ 不写世界（`world` 只在同步段读；`await` 之后一个字节都不读）。
 * - ❌ 不写玩家、不发奖励、不发物品、不改事实 —— AI 只决定"说什么"（铁律 3）。
 * - ❌ 不 `appendEventsWithIds`（**也不**直接 `pushPresentationEvents`）：回答经**注入的**
 *   `submit()` 出口走**权威**落库（★ T-090）—— 它**不占**展示通道的 pid、**要占**权威 eventId。
 *   ⚠️ "谁看见"仍是 `self`（与玩家的提问一致）：只有**被对话的那个** NPC 以 `directed` 观察得到。
 * - ❌ 不引入第二套 Provider（一律经 `ai-gateway.requestAi`）。
 */
import type { GameEvent, Player, SocialCue, WorldState } from '../domain/types.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import { domainLog } from './domain-log.ts';
import { conversationRecallOf, guardConversationRecall, isConversationQuote, type ConversationRecall, conversationContractOf, violatesConversationContract, type ConversationContract } from './dialogue-recall.ts';
import { freezeLifeVoiceInput, LIFE_UNKNOWN_REPLY, lifeVoiceViewOf, type LifeSource, type LifeVoiceView, type LifeVoiceInput } from './life-voice.ts';
import {
  DIALOGUE_REPLY_MAX_CHARS, MEMORY_OLDER_MAX, MEMORY_RECENT_MAX, dialogueHistoryKey, dialogueGenerationCurrent, recordTurn, latestNpcTurnContainsSource, replyViewOf, truncateText,
  type PairMemoryEntry
} from './dialogue-context.ts';
import {
  judgeSelfFacts, presetSelfFactsOf, promptSelfFacts, type FactLike, type LockedFact, type PresetSelfFacts
} from '../domain/self-facts.ts';
import { clearAllSelfFacts, listSelfFacts, lockSelfFact } from '../db/repositories/self-fact-repo.ts';
import { listPairMemory, touchPairMemory } from '../db/repositories/pair-memory-repo.ts';

/* ============================================================================
 * 一、常量（部署旋钮都在这里；**不读 env** —— 由装配层注入，与 T-062 同一纪律）
 * ========================================================================== */

/**
 * ★ **本路径自己的超时**（毫秒）—— 用户点名"明显短于 T-070 用的 20s"。
 *
 * 取 6s 的三条理由：
 *   ① T-070 的实测基线里，**p95 = 20s**（推理档），说明"等满网关默认超时"对玩家是灾难；
 *   ② 对话是**补充表达**，不是玩法本身 —— 等不到就回退规则台词，体验损失最小；
 *   ③ 与认知（heavy 档 8s 起）分开成两个数，正是"此路径单独设超时"的字面落地。
 *
 * ⚠️ 真实 Provider 的 p50/p95 必须以真进程探针**实测**为准（`tools/probe-m5f-live.cjs`）；
 * 若实测 p50 明显超过 6s，就调这一个数，别改别的。
 */
export const DIALOGUE_TIMEOUT_MS = 6000;

/** 能走自由对话的 tier（重要 NPC） */
export const DIALOGUE_TIER = 2;
/** ★ T-226：核心因果 NPC 也走自由对话（只接**打字问话**；剧情节拍仍由规则层说，见 `actions/talk.ts` 李慕白一支） */
export const DIALOGUE_CORE_TIER = 3;

/* ============================================================================
 * 二、谁能走自由对话（**结构性判据，不是名单**）
 * ========================================================================== */

/**
 * 这个 NPC 能不能走自由对话。
 *
 * 三条判据：
 *   · **tier === 2**（重要 NPC）—— tier0/tier1 按铁律 8 **默认永不调 LLM**
 *     （★ T-087 / D-098 的唯一例外是**显式名单**里的 `npc_ambient_chat`，
 *     它走的是 `ambient-runner`，**不经过本模块**，所以这里这一行仍然只认 tier2）；
 *   · ★ **T-226（AnSen 2026-10-04 裁决）：tier3 也够格** —— 推翻旧口径「tier3 是禁区」。
 *     边界不在这里而在领域层：李慕白的**按钮搭话 / 第 4 次旧案提示 / 传功**仍是写死的剧情节拍，
 *     只有**打字问话**才挂占位交给本模块；AI 只出文本，传功与否只看 `flags.chapter1.caseReported`；
 *   · **必须在世**（`departed` 的不该有回答）。
 *
 * ⚠️ 用 tier 而不是硬编码名单：将来新加一个 tier2 的重要 NPC，它自动覆盖 ——
 * 而"要不要让某个 tier2 也上"这件事仍然只有一个开关（把它的 tier 定成 2）。
 */
export function dialogueCovers(world: WorldState, npcId: string): boolean {
  const def = npcDefOf(world, npcId);
  if (!def) return false;
  if (def.tier !== DIALOGUE_TIER && def.tier !== DIALOGUE_CORE_TIER) return false;
  return world.npc[npcId]?.departed !== true;
}

/* ============================================================================
 * 三、契约
 * ========================================================================== */

/** 一次带外对话所需的**全部输入**（领域层产占位事件时随事件带出，见 `FreeDialoguePending`） */
export interface DialogueRequest {
  talkTurnId?: string;
  playerId: string;
  playerName: string;
  npcId: string;
  /** 说话人的**显示名**（展示项用；由装配层解析，领域层不查表） */
  npcName: string;
  loc: string;
  /** 玩家的原话（已 trim、非空） */
  playerText: string;
  /** 领域层已经选好的**规则兜底台词**（失败 / 超时 / 在飞时用它） */
  ruleReply: string;
  /** 派发那一刻的世界刻（展示项用它，不参与任何判定） */
  tick: number;
  sessionGeneration?: number;
  /** ★ M8：规则层已经做好的社交决策（缺省 = 旧载荷形状） */
  social?: SocialCue;
  /** ★ T-226：他上一轮由规则层说出口的那句（派发前记进历史；见 `FreeDialoguePending.priorLine`） */
  priorLine?: string;
  /** ★ T-228：他记得的「这次会面之前」聊过的几件（规则层渲染；见 `FreeDialoguePending.earlier`） */
  earlier?: string[];
}

export interface DialogueRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  /** 当前在飞的对话数（**按「玩家+NPC」计**） */
  inFlight: number;
  /** 被派发给 provider 的对话条数 */
  dispatched: number;
  /** 真正发出去的 provider 请求数 */
  providerCalls: number;
  providerFailed: number;
  /** 因为"同一组在飞"而**不再发起**的条数（防抖；本轮给兜底台词） */
  skippedBusy: number;
  /** 用兜底台词回答的次数（失败 / 超时 / 在飞 / 无视图） */
  fallbackUsed: number;
  /** 真正**提交**（落库）的回答条数（**每条派发至多 1**） */
  emitted: number;
  /**
   * ★ T-232：走兜底的**原因**分类计数（闭集 `REPLY_FALLBACK_REASONS`）—— 校验层拒收五类 + 传输层失败三类。
   * 在飞挡下（`skippedBusy`）与无视图不在此列（它们没有一次"回答"可拒）。
   */
  rejected: Record<ReplyFallbackReason, number>;
}

/** 传输层：生产 = `ai-gateway.requestAi`；测试从这里注入（与 T-062 同构） */
export type DialogueTransport = (req: AiRequest) => Promise<AiResult>;

export const GATEWAY_TRANSPORT: DialogueTransport = (req: AiRequest): Promise<AiResult> => requestAi(req);

export interface DialogueRunnerOptions {
  canDeliver?: (req: DialogueRequest) => boolean;
  finalReplyGuard?: (playerId:string,npcId:string,text:string,playerText:string)=>string;
  /**
   * ★ **总开关**：由装配层注入（生产 = `ai-gateway.isAiEnabled()`）。
   * 关闭 ⇒ `dispatch()` 第一行返回 0：不读世界、不发请求、不写展示、零日志噪音。
   */
  enabled: boolean;
  /**
   * ★ **T-090（F-6）：回答的权威落库出口**（**由装配层注入** —— 本模块**不 import runtime**，
   * 否则成环）。生产 = `runtime.submitAuthoritativeEvent`；测试可注入一个只记录事件的桩。
   */
  submit: (event: GameEvent) => void | number;
  reason?: string;
  transport?: DialogueTransport;
  /** 本路径的超时（缺省 `DIALOGUE_TIMEOUT_MS`） */
  timeoutMs?: number;
  /**
   * ★ T-232：**自述事实的注入点**（供 T-237 接锁定）。只在回答**通过校验、即将采纳**且
   * `self_facts` 至少一条合法时调用一次（`emit` 之前、同步）。本 TASK 不写库、不判冲突；
   * 抛异常一律吞掉（不影响回答）。
   */
  onSelfFacts?: (req: DialogueRequest, facts: readonly SelfFact[]) => void;
  /**
   * ★ T-237：**自述锁定端口**（缺省 ⇒ 不做锁定，行为与 T-232 一致）。生产 = `DB_SELF_FACT_PORT`。
   * `snapshot` 在 `dispatch` 的**同步段**调用一次（读世界的预置 + 读库的已锁），同一份快照既进 prompt、
   * 也供结果回来时裁决 —— await 之后不再读世界也不再读库；`lock` 只在回复**真被采纳**后调用。
   */
  selfFacts?: SelfFactPort;
  /**
   * ★ T-236：**长期记忆（对话摘要）读端口**（缺省 ⇒ 没有活跃 / 目录区，载荷回落 T-228 的 earlier）。
   * 生产 = `DB_PAIR_MEMORY_PORT`。`snapshot` 在 `dispatch` 的**同步段**调用一次（只读**这一对**的行），
   * await 之后不再读库；`touch` 在派发之后调用，只写诊断列 `last_used_tick`（不影响排序），失败一律吞掉。
   */
  pairMemory?: PairMemoryPort;
  /** ★ NPC-LIFE-B：生活层只读投影的装配点（A 侧接口；缺省 ⇒ 载荷与改动前逐字节相同）。必须同步、只读 */
  lifeSource?: LifeSource;
  lifeReplyGuard?: (playerId: string, npcId: string, question: string, text: string, source: LifeVoiceInput | null) => string;
  onLifeDelivered?: (playerId: string, npcId: string, text: string, source: LifeVoiceInput | null) => void;
}

/** ★ T-236：摘要读端口（测试可注入假端口） */
export interface PairMemoryPort {
  snapshot(req: DialogueRequest): readonly PairMemoryEntry[];
  touch(ids: readonly number[], tick: number): void;
}

/**
 * ★ T-236：生产端口 —— 只按 (npcId, playerId) 读（别的玩家的摘要在 SQL 层就进不来），
 * 至多读 活跃 2 + 目录 4 = 6 条（`created_tick DESC, id DESC`，与 repo 读序同口径）。
 */
export const DB_PAIR_MEMORY_PORT: PairMemoryPort = Object.freeze({
  snapshot(req: DialogueRequest): readonly PairMemoryEntry[] {
    return Object.freeze(listPairMemory(req.npcId, req.playerId, MEMORY_RECENT_MAX + MEMORY_OLDER_MAX)
      .map((r) => Object.freeze({ id: r.id, title: r.title, content: r.content, source: r.source, createdTick: r.createdTick })));
  },
  touch(ids: readonly number[], tick: number): void {
    if (ids.length) touchPairMemory(ids, Math.max(0, Math.trunc(tick)));
  }
});

/** ★ T-237：派发那一刻冻结的自述快照 */
export interface SelfFactSnapshot {
  readonly locked: readonly LockedFact[];
  readonly preset: PresetSelfFacts;
  /** 进 prompt 的那几条（键升序、≤6） */
  readonly prompt: readonly FactLike[];
}

export interface SelfFactPort {
  snapshot(world: WorldState, req: DialogueRequest): SelfFactSnapshot;
  lock(req: DialogueRequest, facts: readonly FactLike[]): void;
}

/**
 * ★ T-237：生产端口 —— 预置从 `pastOf` 现算（不入库），已锁从 `npc_self_facts` 读；
 * 写锁 = `INSERT OR IGNORE`（source='ai'，source_ref = `playerId|tick`）。
 * 并发说明：两名玩家同时问同一位 NPC，两份快照都看不到对方的新锁 ⇒ 库里先到先得，后到的那条不覆盖。
 */
export const DB_SELF_FACT_PORT: SelfFactPort = Object.freeze({
  snapshot(world: WorldState, req: DialogueRequest): SelfFactSnapshot {
    const locked = listSelfFacts(req.npcId).map((r) => ({ key: r.factKey, value: r.value }));
    const preset = presetSelfFactsOf(world, req.npcId);
    return Object.freeze({ locked, preset, prompt: promptSelfFacts(req.npcId, locked, preset) });
  },
  lock(req: DialogueRequest, facts: readonly FactLike[]): void {
    for (const f of facts) {
      lockSelfFact({ npcId: req.npcId, factKey: f.key, value: f.value, firstTick: Math.max(0, Math.trunc(req.tick)), source: 'ai', sourceRef: req.playerId + '|' + req.tick });
    }
  }
});

/**
 * ★ T-238（D-261）：世界重置时清空自述锁定。放在这里而不是 runtime 直接调 repo ——
 * 自述锁定表的读写只有对话 runner 这一个出口（T-237 A⑩ 源码守卫）。返回删了几行。
 */
export function clearSelfFactLocks(): number {
  return clearAllSelfFacts();
}

export interface DialogueRunner {
  /**
   * ★ **投递一次对话**（fire-and-forget）：同步段"记轮次 + 装配视图 + 起 promise"，**立即返回**。
   *
   * @returns 本次真的**起了几个** provider 调用（0 = 关闭 / 在飞 / 没有视图）
   */
  dispatch(world: WorldState, player: Player, req: DialogueRequest): number;
  status(): DialogueRunnerStatus;
  /** 停用：不再发起；**在飞的结果也不再补进展示** */
  stop(): void;
}

/* ============================================================================
 * 四、输出净化（**AI 只决定说什么**；这段文本永远只进展示）
 * ========================================================================== */

/**
 * 把对端的输出收敛成"一句能上屏的话"。
 *
 * 三条：折叠换行与连续空白 → 空 / 非字符串 ⇒ **用兜底台词** → 截断到上限。
 *
 * ⚠️ **刻意不剥引号**：本作的规则台词**本身就带引号**（`"住店五十文，酒另算。"` 这类
 * 逐字台词在 `NpcDef.lines` 里就是这么写的）。"顺手把首尾引号剥掉"会把兜底台词改样 ——
 * 实测踩到：兜底那句 `"（他还在想上一句。）"` 被剥成了不带引号的样子，与既有风格不一致。
 * 更根本的理由：**AI 文本不该被"顺手规整"**，它只该被限长。
 * ⚠️ 它**不解析语义**：AI 说了什么都只是展示文本，数值与事实一律由规则层结算（铁律 3）。
 */
export function sanitizeReply(raw: unknown, fallback: string): string {
  const fb = truncateText((fallback ?? '').trim(), DIALOGUE_REPLY_MAX_CHARS);
  if (typeof raw !== 'string') return fb;
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return fb;
  return truncateText(s, DIALOGUE_REPLY_MAX_CHARS);
}

/* ============================================================================
 * 四·二、★ T-232（D-253）：结构化输出 `{reply, self_facts?}` 的校验层（规则侧纯函数）
 * ========================================================================== */

/**
 * AI 回答的**硬上限**（code point）：超过直接整条兜底，**不截断**（D-253：截断的半句不如规则台词）。
 * prompt 里要求 ≤60 字；60~100 之间放行（模型偶尔多几个字不值得丢一整句）。
 * ⚠️ 兜底台词本身仍按 `DIALOGUE_REPLY_MAX_CHARS` 限长（`sanitizeReply`），与本数无关。
 */
export const REPLY_HARD_MAX_CHARS = 100;

/** 自述事实的键白名单（D-253；T-237 在此之上做锁定 / 冲突，本 TASK 只校验形状） */
export const SELF_FACT_KEYS = ['origin', 'master', 'age_band', 'past_event:1', 'past_event:2', 'past_event:3'] as const;
export type SelfFactKey = typeof SELF_FACT_KEYS[number];
/** 每条自述事实 value 的字符上限（code point；超出的那一条丢弃，不判整条失败） */
export const SELF_FACT_VALUE_MAX_CHARS = 40;

export interface SelfFact {
  readonly key: SelfFactKey;
  readonly value: string;
}

/** 校验层能给出的拒收原因（闭集）—— 任一命中 ⇒ 整条回答作废、走兜底。★ T-237：`conflict` = 自述与预置 / 已锁相左（不由 validateReply 给出，由 runner 的自述裁决给出） */
export const REPLY_REJECT_REASONS = ['bad_json', 'too_long', 'forbidden', 'spoiler', 'empty', 'conflict'] as const;
export type ReplyRejectReason = typeof REPLY_REJECT_REASONS[number];
/** 传输层失败（沿用 T-081 既有口径；只是把它们也按原因计数） */
export const REPLY_TRANSPORT_FAIL_REASONS = ['ai_off', 'timeout', 'provider_failed'] as const;
export type ReplyFallbackReason = ReplyRejectReason | typeof REPLY_TRANSPORT_FAIL_REASONS[number];
export const REPLY_FALLBACK_REASONS: readonly ReplyFallbackReason[] = [...REPLY_REJECT_REASONS, ...REPLY_TRANSPORT_FAIL_REASONS];

export type ReplyValidation =
  | { ok: true; reply: string; selfFacts: SelfFact[] }
  | { ok: false; reason: ReplyRejectReason };

export interface ReplyValidateContext {
  /** 派发那一刻冻结的剧情边界（缺省 ⇒ 不做剧透判定） */
  policy?: ChapterPolicy;
}

/**
 * ★ **通用给予 / 获得禁止模式**（铁律 3：AI 只决定说什么，不能"给"出任何东西）。
 *
 * 每条只抓「把东西交到对方手里 / 宣布对方得到了什么」这一个形状；口语里同字不同义的写法
 * 用否定前瞻 / 后顾放过（反例都有定向测试：送你一程 · 欣赏你 · 我把话给你撂这儿 · 教你认路 · 我给你说个事）。
 * 匹配前做 NFKC（全角数字 / 加号归一）；`S` 是"不跨分句"的窗口字符。
 */
const S = '[^,，。.!！?？;；]';
const GOODS = '(?:灵石|银子|银两|银钱|铜钱|钱财|盘缠|丹药|丹丸|药丸|灵丹|功法|心法|秘籍|法宝|宝物|兵器|宝剑|[0-9一二三四五六七八九十百千两几]+\\s*(?:文|两|块|颗|枚|粒|瓶))';
export const REPLY_FORBIDDEN_PATTERNS: ReadonlyArray<{ id: string; re: RegExp }> = [
  /* 「我把这块灵石给你」—— 把的是话 / 事 / 道理时放过；「给你」后面得是句末或 拿/收/用/留（「把门给你开着」放过） */
  { id: 'hand_over', re: new RegExp('把(?!(?:这|那)?(?:话|丑话|事|件事|桩事|道理|理))' + S + '{0,12}(?:给|送|赠|交)(?:给|与)?你(?=$|[,，。.!！?？;；~～…]|了|吧|啦|罢|拿|收|用|留)') },
  /* 「送你一把剑」—— 送你一程 / 出门 / 回去 / 一句话、护送 / 目送 / 相送 放过 */
  { id: 'gift', re: /(?<![目护相欢恭遣押接])送(?:给|与)?你(?!一程|出|回|走|到|去|上路|一句|两句|几句|句)/ },
  /* 「赏你十两银子」—— 欣赏 / 观赏 / 鉴赏 放过 */
  { id: 'reward', re: /(?<![欣观鉴])赏(?:给|与)?你/ },
  /* 「你获得了…」「你习得了…」「获得：…」（系统口吻） */
  { id: 'gain', re: /你(?:获得|习得)了|获得\s*[:：]/ },
  /* 「我传你一套心法」「教你几招剑法」 */
  { id: 'teach_art', re: new RegExp('(?:传|授|教)(?:给|与)?你' + S + '{0,8}(?:功法|心法|剑法|拳法|刀法|身法|掌法|口诀|法诀|秘籍|绝学|武功|功夫|一招|一式|几招)') },
  /* 「这瓶丹药你拿去」「拿去，这是二两银子」 */
  { id: 'take_it', re: new RegExp(GOODS + S + '{0,8}(?:拿去|拿着|收下|收着)|(?:拿去|拿着|收下|收着)[^。.!！?？]{0,10}' + GOODS) },
  /* 「我给你两颗丹药」—— 「我给你说个事 / 指条路」不带货物、「给你算五十文」是报价，放过 */
  { id: 'give_goods', re: new RegExp('给(?:你|您)(?!算|找|便宜|打折|少算|优惠)' + S + '{0,4}' + GOODS) },
  /* 数值口吻：「+5」「增加了 10 点」 */
  { id: 'stat', re: /[+]\s*\d|(?:增加|提升|涨|获得)了?\s*\d+\s*(?:点|两|文|颗|枚|块|成)/ }
];

/** 命中的第一条禁止模式 id（无 ⇒ null）。纯函数，供测试直接断言 */
export function forbiddenPatternOf(text: string): string | null {
  const t = text.normalize('NFKC');
  for (const p of REPLY_FORBIDDEN_PATTERNS) if (p.re.test(t)) return p.id;
  return null;
}

/** 整体就是一组代码块围栏 ⇒ 剥掉（与 provider 的 `unwrapJsonFence` 同一口径，这里自带一份因为 npc_reply 不走结构化路径） */
function stripFence(s: string): string {
  const m = s.trim().match(/^```[A-Za-z]*\s*\n?([\s\S]*?)\n?\s*```$/);
  return m ? m[1]!.trim() : s.trim();
}

function selfFactsOf(raw: unknown, policy: ChapterPolicy | undefined): SelfFact[] {
  if (!Array.isArray(raw)) return [];
  const out: SelfFact[] = [];
  const seen = new Set<string>();
  for (const it of raw) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    const key = (it as Record<string, unknown>)['key'];
    const value = (it as Record<string, unknown>)['value'];
    if (typeof key !== 'string' || !(SELF_FACT_KEYS as readonly string[]).includes(key)) continue;
    if (typeof value !== 'string') continue;
    const v = value.replace(/\s+/g, ' ').trim();
    if (!v || Array.from(v).length > SELF_FACT_VALUE_MAX_CHARS) continue;
    if (seen.has(key)) continue;                     /* 同键只认第一条（可复现） */
    if (forbiddenPatternOf(v) || (policy && chapterSpoiler(strictChapterPolicy(policy), v))) continue;
    seen.add(key);
    out.push(Object.freeze({ key: key as SelfFactKey, value: v }));
  }
  return out;
}

/**
 * ★ **校验一条 `npc_reply` 原始输出**（纯函数；不读世界、不写任何东西）。
 *
 * 顺序：剥围栏 → JSON（必须是对象且 `reply` 是字符串，否则 `bad_json`）→ 空（`empty`）→
 * 超长 >100（`too_long`，**不截断**）→ 给予禁止模式（`forbidden`）→ 剧透（`spoiler`，复用 chapter-guard）。
 * `self_facts`：非数组 / 非白名单键 / value 非串或超 40 字的条目**丢弃**，不判整条失败。
 */
export function validateReply(raw: unknown, ctx: ReplyValidateContext = {}): ReplyValidation {
  if (typeof raw !== 'string') return { ok: false, reason: 'bad_json' };
  const body = stripFence(raw);
  if (!body) return { ok: false, reason: 'empty' };
  let j: unknown;
  try { j = JSON.parse(body); } catch { return { ok: false, reason: 'bad_json' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, reason: 'bad_json' };
  const r = (j as Record<string, unknown>)['reply'];
  if (typeof r !== 'string') return { ok: false, reason: 'bad_json' };
  const reply = scrubInvisible(r).replace(/\s+/g, ' ').trim();   /* C2-73：不可见字符先剥，禁词 / 剧透守卫才匹配得上 */
  if (!reply) return { ok: false, reason: 'empty' };
  if (Array.from(reply).length > REPLY_HARD_MAX_CHARS) return { ok: false, reason: 'too_long' };
  if (forbiddenPatternOf(reply)) return { ok: false, reason: 'forbidden' };
  if (ctx.policy && chapterSpoiler(ctx.policy, reply)) return { ok: false, reason: 'spoiler' };
  return { ok: true, reply, selfFacts: selfFactsOf((j as Record<string, unknown>)['self_facts'], ctx.policy) };
}

/** 传输层失败 → 计数原因（`ai_disabled` 是网关总开关关着时的错误码） */
export function transportFailReasonOf(error: string | undefined): ReplyFallbackReason {
  if (error === 'ai_disabled') return 'ai_off';
  if (error === 'timeout') return 'timeout';
  return 'provider_failed';
}

/* ============================================================================
 * 五、Runner（工厂 —— 状态住在实例里，与 T-062 同一条理由）
 * ========================================================================== */

function emptyStatus(enabled: boolean, reason: string): DialogueRunnerStatus {
  return {
    enabled, reason, stopped: false, inFlight: 0, dispatched: 0, providerCalls: 0,
    providerFailed: 0, skippedBusy: 0, fallbackUsed: 0, emitted: 0,
    rejected: Object.fromEntries(REPLY_FALLBACK_REASONS.map((r) => [r, 0])) as Record<ReplyFallbackReason, number>
  };
}

export function createDialogueRunner(opts: DialogueRunnerOptions): DialogueRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? GATEWAY_TRANSPORT;
  /** ★ T-090：回答的权威出口（注入；本模块不 import runtime） */
  const submit = opts.submit;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? DIALOGUE_TIMEOUT_MS));
  const stats = emptyStatus(enabled, reason);
  /** 在飞的对话（键 = `playerId|npcId`）—— **同一组不放两条** */
  const inFlight = new Set<string>();
  const pending = new Map<string, DialogueRequest>();
  const superseded = new WeakSet<DialogueRequest>();
  /*
   * ★ **关闭即停用**（单一闸门，与 T-062 逐字同构）：总开关在**构造时**落成 `stopped`，
   * 于是运行期的判据只有一处 —— `dispatch()` 第一行的 `if (stats.stopped) return 0;`。
   * 两处各判一次会让"关了还在调 Provider"这种坏法**任何单点变异都改不出来**。
   */
  if (!enabled) stats.stopped = true;

  /**
   * ★ **唯一的写出点**：把一行回答补进展示通道，并把这一轮记进历史。
   *
   * 它**每条派发只可能被调用一次**（成功 / 失败 / 在飞 / 无视图，四选一），
   * 这正是"一次交谈最终只有一条 NPC 回答"的落点。
   */
  const chapterPolicies = new WeakMap<DialogueRequest, ChapterPolicy>();
  const actionFacts = new WeakMap<DialogueRequest, Ch1ActionFacts>();
  /** ★ T-237：派发那一刻冻结的自述快照（端口缺省 / 读失败 ⇒ 没有 ⇒ 不做锁定） */
  const selfFactSnapshots = new WeakMap<DialogueRequest, SelfFactSnapshot>();
  const lifeSnapshots = new WeakMap<DialogueRequest, LifeVoiceInput | null>();
  const recallSnapshots = new WeakMap<DialogueRequest, ConversationRecall>();
  const conversationContracts = new WeakMap<DialogueRequest, ConversationContract>();
  function requestCurrent(req: DialogueRequest): boolean {
    if (superseded.has(req)) return false;
    if (!dialogueGenerationCurrent(dialogueHistoryKey(req.playerId, req.npcId), req.sessionGeneration)) return false;
    try { return opts.canDeliver?.(req) !== false; } catch { return false; }
  }
  function emit(req: DialogueRequest, text: string, viaFallback: boolean, ruleOnly=false): boolean {
    if (stats.stopped) return false;
    if (!requestCurrent(req)) return false;
    const recallText = guardConversationRecall(recallSnapshots.get(req), text, viaFallback);
    if (recallText !== text) viaFallback = true;
    text = recallText;
    const grounded = guardCh1ActionReply(actionFacts.get(req), text);
    if (grounded !== text) viaFallback = true;
    text = grounded;
    const policy = chapterPolicies.get(req);
    if (policy) { const safe = guardChapterReply(policy, viaFallback && policy.plotQuestion ? null : text, req.ruleReply); if (safe !== text) viaFallback = true; text = safe; }
    const quoted = isConversationQuote(recallSnapshots.get(req), text);
    let final:string;
    try{final=quoted ? text : opts.finalReplyGuard?.(req.playerId,req.npcId,text,req.playerText) ?? text;}
    catch{final=PLEDGE_FACT_LINES.none[0]!;}
    if(final!==text)viaFallback=true;
    text=final;
    const source = lifeSnapshots.get(req) ?? null;
    if (!quoted && opts.lifeReplyGuard) {
      let guarded: string;
      try { guarded = opts.lifeReplyGuard(req.playerId, req.npcId, req.playerText, text, source); }
      catch { guarded = LIFE_UNKNOWN_REPLY; }
      if (typeof guarded !== 'string' || !guarded.trim()) guarded = LIFE_UNKNOWN_REPLY;
      if (guarded !== text) viaFallback = true;
      text = guarded;
    }
    if (stats.stopped) return false;
    /*
     * ★ **T-090（F-6）**：回答走**注入的权威出口**（落库）—— 不再进展示通道。
     * 事件形状刻意与展示时代一致（`audience:'self'` + `npcId`），只是去处从"内存 pid"变成
     * `world_events`：**刷新后仍在**（`scope=self` 回放），且**被对话的那个** NPC 以
     * `directed` 角色形成 Knowledge（`npcId` 命中 —— 见 `observation.witnessRoleOf`）。
     * ⚠️ **不带** `presentation`：带了就会被落库前的分流挡回展示通道（那就等于没改）。
     */
    const delivered:GameEvent={
      t: 'say',
      text,
      loc: req.loc,
      speaker: req.npcName,
      actor: req.playerId,
      npcId: req.npcId,
      ...(req.talkTurnId?{talkTurnId:req.talkTurnId,talkReply:true as const,replySource:ruleOnly?'rule' as const:viaFallback?'fallback' as const:'model' as const}:{}),
      audience: 'self',
      dialogueFinal: true
    };
    try {submit(delivered);} catch {
      domainLog('DIALOGUE_DELIVERY_FAILED', { npc:req.npcId, actor:req.playerId });
      return false;
    }
    recordTurn(dialogueHistoryKey(req.playerId, req.npcId), 'npc', text);
    if (viaFallback) stats.fallbackUsed++;
    stats.emitted++;
    if (!stats.stopped && !quoted) {
      try { opts.onLifeDelivered?.(req.playerId, req.npcId, text, source); } catch { /* Notification failure cannot undo delivery. */ }
    }
    domainLog('DIALOGUE_REPLY', { npc: req.npcId, actor: req.playerId, fallback: viaFallback });
    /* ★ T-237：返回「这条 AI 回答真被采纳了」（剧情守卫替换过 ⇒ 不算采纳，调用方据此决定写不写锁） */
    return !viaFallback;
  }

  async function runOne(view: AiRequest['view'], req: DialogueRequest): Promise<void> {
    let result: AiResult;
    try {
      /*
       * ★ T-113（D-143，用户 2026-09-26 裁决："聊天暂时不用考虑思考"）：自由应答**关思考**，与 Ambient 同一个 `'off'`。
       * 实测（真 Provider，T-111 改后载荷）：开思考 38 次里 5 次超过 6 s 超时（均 4.4 s）；
       * 关思考均 1.2 s、0 超时，口吻照样可辨（D-141 §2）。超时本身仍是 `DIALOGUE_TIMEOUT_MS`，不调。
       */
      result = await transport({ kind: 'npc_reply', ...(req.talkTurnId?{talkTurnId:req.talkTurnId}:{}), view, budget: aiBudget('light', timeoutMs, 'off') });
    } catch (e) {
      /* 传输层本该永不抛（`requestAi` 的契约），注入的实现可能抛 ⇒ 兜底，绝不冒泡 */
      stats.providerFailed++;
      domainLog('DIALOGUE_RESULT', {
        npc: req.npcId, ok: false, reason: e instanceof Error ? e.message : 'transport_threw'
      });
      if (!stats.stopped) { stats.rejected.provider_failed++; emit(req, req.ruleReply, true); }
      return;
    }
    /* 停用之后不再补进展示（与 T-062 的 `stopped` 同一条语义） */
    if (stats.stopped || !requestCurrent(req)) return;
    if (!result.ok) {
      stats.providerFailed++;
      const why = transportFailReasonOf(result.error);
      stats.rejected[why]++;
      domainLog('DIALOGUE_RESULT', { npc: req.npcId, ok: false, reason: why, error: result.error ?? 'provider_failed' });
      emit(req, req.ruleReply, true);
      return;
    }
    domainLog('DIALOGUE_RESULT', {
      npc: req.npcId, ok: true, latencyMs: Math.round(result.latencyMs),
      chars: (result.text ?? '').length
    });
    /*
     * ★ T-232：结构化输出过校验层 —— 不合格**整条作废**（不截断、不挑半句），按原因计数后走兜底：
     * 剧透给本 NPC 的回避句（与 T-216 既有口径一致），其余给领域层选好的规则台词。
     */
    const policy = chapterPolicies.get(req)!;
    const v = validateReply(result.text, { policy });
    if (!v.ok) {
      stats.rejected[v.reason]++;
      domainLog('DIALOGUE_REJECT', { npc: req.npcId, actor: req.playerId, reason: v.reason });
      emit(req, v.reason === 'spoiler' ? chapterEvasion(req.npcId) : req.ruleReply, true);
      return;
    }
    if (violatesConversationContract(conversationContracts.get(req), v.reply)) {
      stats.rejected.conflict++;
      emit(req, req.ruleReply, true);
      return;
    }
    // This name has already been disclosed by the rule scene. Do not let a
    // successful but unrelated model answer replace that concrete answer.
    if (req.npcId === 'limubai' && req.ruleReply === '“李慕白。”'
        && (!v.reply.includes('李慕白') || /(?:不是|并非|不叫|不姓).{0,4}李慕白/.test(v.reply))) {
      emit(req, req.ruleReply, true);
      return;
    }
    /*
     * ★ T-237：自述裁决 —— 只用派发那一刻冻结的快照（不再读世界 / 库）。冲突 ⇒ 整条作废走规则兜底（不重试）。
     */
    const snap = selfFactSnapshots.get(req);
    let toLock: FactLike[] = [];
    if (snap && v.selfFacts.length) {
      const j = judgeSelfFacts(req.npcId, v.selfFacts, snap.locked, snap.preset);
      if (j.verdict === 'conflict') {
        stats.rejected.conflict++;
        domainLog('DIALOGUE_REJECT', { npc: req.npcId, actor: req.playerId, reason: 'conflict', key: j.conflict?.fact.key ?? '', against: j.conflict?.against ?? '' });
        emit(req, req.ruleReply, true);
        return;
      }
      toLock = j.toLock;
      if (j.dropped.length) domainLog('DIALOGUE_SELF_FACTS', { npc: req.npcId, dropped: j.dropped.map((d) => d.fact.key + ':' + d.why).join(',') });
    }
    if (v.selfFacts.length && opts.onSelfFacts) {
      try { opts.onSelfFacts(req, v.selfFacts); } catch { /* 注入点失败绝不影响回答 */ }
    }
    const adopted = emit(req, sanitizeReply(v.reply, req.ruleReply), false);
    /* ★ T-237：**只有回复被采纳才写锁**；写库失败不影响回答 */
    if (adopted && toLock.length && opts.selfFacts) {
      try { opts.selfFacts.lock(req, toLock); } catch { /* 写锁失败 ⇒ 下次再说时再锁 */ }
    }
  }

  return {
    dispatch(world: WorldState, player: Player, req: DialogueRequest): number {
      if (stats.stopped) return 0;
      chapterPolicies.set(req, chapterPolicy(player, req.npcId, req.playerText));
      const facts = ch1ActionFactsOf(world, player, req.npcId, npcTalkText(world,req.npcId,req.playerText));
      if (facts) actionFacts.set(req, facts);
      let lifeInput: LifeVoiceInput | null = null;
      try { lifeInput = freezeLifeVoiceInput(opts.lifeSource?.(world, player, req.npcId, npcTalkText(world,req.npcId,req.playerText))); } catch { lifeInput = null; }
      lifeSnapshots.set(req, lifeInput);

      const key = dialogueHistoryKey(req.playerId, req.npcId);
      /*
       * ① **同一组在飞 ⇒ 不再发起**（用户口径："前一条未返回前不得并发发起下一次调用"）。
       * 但玩家该拿到回答 ⇒ 本轮**立刻用兜底台词**回答（不是沉默）。
       * 这与 T-062 的"超出并发上限直接丢弃"不同：那里丢弃的是 NPC 的**内部**想法，
       * 这里丢弃的是**玩家可见的一问一答**，沉默会让玩家以为坏了。
       */
      if (inFlight.has(key)) {
        stats.skippedBusy++;
        if (req.sessionGeneration !== undefined) {
          const earlier = pending.get(key);
          if (earlier && !superseded.has(earlier)) {
            emit(earlier, earlier.ruleReply, true);
            superseded.add(earlier);
          }
          recordTurn(key, 'player', req.playerText);
        }
        emit(req, req.ruleReply, true);
        return 0;
      }

      /* ★ T-226：上一轮规则层说的那句先记进历史（他自己的话），视图里才看得到"刚才说了什么" */
      if (req.priorLine && !latestNpcTurnContainsSource(key, req.priorLine)) recordTurn(key, 'npc', req.priorLine);

      /* ★ T-237：自述快照同在同步段取（读世界的预置 + 读库的已锁）；读失败 ⇒ 本条不做锁定 */
      let snap: SelfFactSnapshot | null = null;
      if (opts.selfFacts) {
        try { snap = opts.selfFacts.snapshot(world, req); selfFactSnapshots.set(req, snap); } catch { snap = null; }
      }

      /* ★ T-236：摘要快照同在同步段取（只读这一对）；读失败 ⇒ 当作没有摘要（回落 earlier） */
      let pairRows: readonly PairMemoryEntry[] = [];
      if (opts.pairMemory) {
        try { pairRows = opts.pairMemory.snapshot(req); } catch { pairRows = []; }
      }

      /* ★ NPC-LIFE-B：生活层投影同在同步段读出；读失败 ⇒ 当作没有（绝不拖垮对话） */
      let lifeView: LifeVoiceView = {};
      try { lifeView = lifeVoiceViewOf(lifeInput, npcTalkText(world,req.npcId,req.playerText), req.npcId); } catch { lifeView = {}; }

      /* ② 视图在**派发那一刻同步**构造（异步段一个字节都不读世界） */
      const view = replyViewOf(world, player, {
        chapter: chapterPolicies.get(req),
        playerId: req.playerId,
        playerName: req.playerName,
        npcId: req.npcId,
        loc: req.loc,
        playerText: req.playerText,
        ruleReply: req.ruleReply,
        ...(req.social ? { social: req.social } : {}),     /* ★ M8 */
        ...(req.earlier?.length ? { earlier: req.earlier } : {}),  /* ★ T-228 */
        ...(snap?.prompt.length ? { selfFacts: snap.prompt } : {}),  /* ★ T-237 */
        ...(pairRows.length ? { pairMemory: pairRows } : {}),  /* ★ T-236 */
        ...(lifeView.life || lifeView.ties ? { life: lifeView } : {})  /* ★ NPC-LIFE-B */
      });
      if (!view) {
        /* ⚠️ `fallbackUsed` 只在 `emit()` 里加一次 —— 这里**不**再加，
           否则"没有视图"这条路会被记两遍（实测踩到：计数对不上 emitted）。 */
        domainLog('DIALOGUE_RESULT', { npc: req.npcId, ok: false, reason: 'no_view' });
        emit(req, req.ruleReply, true);
        return 0;
      }

      /* ③ 记下**玩家这一句**（在视图构造之后，免得历史里出现"两句一样"） */
      const recall = conversationRecallOf(view.ruleText,npcTalkText(world,req.npcId,req.playerText));
      if (recall) recallSnapshots.set(req, recall);
      const contract = conversationContractOf(view.ruleText);
      if (contract) conversationContracts.set(req, contract);
      recordTurn(key, 'player', req.playerText);

        if (recall && (recall.mode === 'bounded' || recall.verbatim || recall.empty)) {
        emit(req, recall.fallback, true, true);
        return 0;
      }

      /* ★ 占住这一组（`dispatch` 的防抖判据读的就是它）—— 漏了这一行，
         "同一组不并发"就会静默失效（实测被 ⑩ 号用例当场抓住）。 */
      inFlight.add(key);
      pending.set(key, req);
      stats.dispatched++;
      stats.providerCalls++;
      stats.inFlight++;
      domainLog('DIALOGUE_DISPATCH', { npc: req.npcId, actor: req.playerId, tick: req.tick });
      /* fire-and-forget：**不 await**、不返回 promise、不让任何调用方等它 */
      void runOne(view, req).finally(() => {
        stats.inFlight--;
        inFlight.delete(key);
        if (pending.get(key) === req) pending.delete(key);
      });
      /* ★ T-236：派发之后才记「进过 prompt」（诊断列；不影响排序 / 淘汰；失败不影响对话） */
      if (pairRows.length && opts.pairMemory) {
        try { opts.pairMemory.touch(pairRows.map((r) => r.id), req.tick); } catch { /* 诊断写失败无妨 */ }
      }
      return 1;
    },

    status(): DialogueRunnerStatus {
      return { ...stats, rejected: { ...stats.rejected } };
    },

    stop(): void {
      stats.stopped = true;
      /* ⚠️ 如实说明：不 abort 传输本身（`requestAi` 没有交回 AbortController），
         在飞请求由网关自己的硬超时给出上界；`stopped` 保证它回来时不补进展示。 */
    }
  };
}

/** 便于装配层写日志 / 状态端点（纯函数） */
export function dialogueStatusLine(s: DialogueRunnerStatus): string {
  return 'dialogue ' + (s.enabled ? '已启用' : '未启用') + '（' + s.reason + '）'
    + ' · 派发 ' + s.dispatched + ' · 调用 ' + s.providerCalls
    + ' · 兜底 ' + s.fallbackUsed + ' · 补进 ' + s.emitted
    + ' · 失败 ' + s.providerFailed + ' · 在飞挡下 ' + s.skippedBusy
    /* ★ T-232：只列非零的兜底原因（全零时不加字，状态行与改动前一致） */
    + REPLY_FALLBACK_REASONS.filter((r) => s.rejected[r] > 0).map((r) => ' · ' + r + ' ' + s.rejected[r]).join('');
}
