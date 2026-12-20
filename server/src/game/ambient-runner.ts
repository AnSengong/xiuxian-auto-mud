import { npcTalkText } from '../domain/talk-input.ts';
import { PLEDGE_FACT_LINES } from '../domain/data/pledge-lines.ts';
import { chapterPolicy, guardChapterReply, type ChapterPolicy } from './chapter-guard.ts';
import { ch1ActionFactsOf, guardCh1ActionReply, type Ch1ActionFacts } from '../domain/ch1-action-facts.ts';
/**
 * ★ **Ambient Chat Runner —— 带外执行的「普通 NPC 也能接两句」**（T-087）。
 *
 * 依据：用户 2026-09-24 口径（"指定的 tier0/tier1 NPC，在玩家通过『说点什么』输入文字时，
 * 可以进行最多 2~3 轮短 AI 闲聊"·"AI 使用快速调用，关闭 thinking/reasoning"·
 * "每次回答保持短句"·"最多持续 2~3 轮，然后规则层结束对话"·
 * "API 超时、失败、AI_ENABLED=0 时直接回退现有规则台词"·"AI 不负责决定 NPC 是否移动"）。
 *
 * ============================================================================
 * 一、它与 `dialogue-runner`（T-081）是同一条模式，但**不是同一份实现**
 * ============================================================================
 *
 * | | T-081 `dialogue-runner` | 本模块 |
 * |---|---|---|
 * | 谁能走 | `dialogueCovers` = **tier === 2 且在世** | `ambientCovers` = **显式名单** 且 tier ≤ 1 且在世 |
 * | kind | `npc_reply` | `npc_ambient_chat` |
 * | 超时 | 6s（`AI_DIALOGUE_TIMEOUT_MS`） | 4s（`AI_AMBIENT_TIMEOUT_MS`） |
 * | 思考 | 不关 | **关**（`budget.reasoning:'off'`） |
 * | 轮数 | ★ M8：两条链路**同一套**社交耐心（`domain/social.ts`） | 同左 |
 * | 收尾 | ★ M8：规则层在 `talk` 里**同步**收尾（那一轮不派发 AI） | 同左 |
 *
 * 为什么**不**合并：两条链路的"谁是它、它能花多少、它什么时候停"三项都不同；
 * 合并的代价是把两套上界压成一套，收益是省一个文件 —— 那不是取舍，是混淆。
 *
 * ============================================================================
 * 二、"一次闲聊最终只有一条回答"怎么保证（★ M8：收尾不再经过本模块）
 * ============================================================================
 *
 *   ① 领域层（`actions/talk.ts`）只产出一条**占位白描**（`sys`），**不产**规则台词
 *      —— 所以不存在"先显示规则台词、几秒后又多一条 AI 回答"（与 T-081 同一条纪律）；
 *   ② 本模块对**一次派发只写一次**回答（成功写 AI 文本、失败写兜底，四选一）；
 *   ③ ★ M8：T-087 的「第 3 轮在回答后追加收尾白描」已删除 —— 收尾由社交层在 `talk` 的
 *      同步路径里用规则台词给出，**那一轮根本不派发到这里**，于是"回答到了、收尾没到"
 *      与"他已经走了、回答才到"两种中间态都不存在；
 *   ④ 迟到结果**结构性丢弃**：超时由网关的 `withTimeout` 给出终局。
 *
 * ============================================================================
 * 三、它**不做**什么（每一条都对应 D-098 的一条边界）
 * ============================================================================
 *
 * - ❌ 不写世界（`world` 只在同步段读；`await` 之后一个字节都不读）。
 * - ❌ 不写玩家、不发奖励、不发物品、不改事实 —— AI 只决定"说什么"（铁律 3）。
 * - ❌ 不 `appendEventsWithIds`：回答进的是**展示通道**，不占权威 eventId、
 *   不进 Knowledge / 传闻 / 升格（AI 文本永不参与世界真值）。
 * - ❌ **不 import `cognition-runner` / `intent-queue` / `npc-intent` / `npc-move`** ——
 *   "AI 决定 NPC 移动 / 自主行动"在本模块里**结构上写不出来**（有源码守卫）。
 * - ❌ 不引入第二套 Provider（一律经 `ai-gateway.requestAi`）。
 */
import type { GameEvent, Player, WorldState } from '../domain/types.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { AMBIENT_CHAT_TIER_MAX, isAmbientChatNpc } from '../domain/data/ambient-chat.ts';
import { freezeLifeVoiceInput, LIFE_UNKNOWN_REPLY, type LifeSource, type LifeVoiceInput } from './life-voice.ts';
import type { SocialCue } from '../domain/types.ts';
import { dialogueHistoryKey, dialogueGenerationCurrent, recordTurn } from './dialogue-context.ts';
import { ambientViewOf, sanitizeAmbientReply } from './ambient-context.ts';
/* ★ AI-VOICE-VARIETY-01：跨玩家的"他近来对别人说过的几句"（只收规则台词） */
import { recentNpcRuleLines, rememberNpcRuleLine } from './npc-rule-lines.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import { pushPresentationEvents } from './presentation.ts';
import { domainLog } from './domain-log.ts';
import { conversationRecallOf, guardConversationRecall, isConversationQuote, type ConversationRecall, conversationContractOf, violatesConversationContract, type ConversationContract } from './dialogue-recall.ts';

/* ============================================================================
 * 一、常量
 * ========================================================================== */

/**
 * 本路径的缺省超时（毫秒）。
 *
 * 4s 的一条理由就够：**闲聊是最可弃的一条**（等不到就让规则台词顶上，玩家几乎无感），
 * 而实测（2026-09-24，关思考后）单次 1.15s —— 4s 已远在 p95 之外。
 * ⚠️ 实际值由装配层从 `AI_AMBIENT_TIMEOUT_MS` 传进来（本模块**不读 env**）。
 */
export const AMBIENT_DEFAULT_TIMEOUT_MS = 4000;

/* ============================================================================
 * 二、谁能走 Ambient Chat（**显式名单 + tier 上限**，不是第二次 tier 推导）
 * ========================================================================== */

/**
 * 这个 NPC 能不能走 Ambient Chat。
 *
 * 三条判据：
 *   · **在显式名单里**（`AMBIENT_CHAT_NPCS`）—— 铁律 8 的**唯一**例外入口（D-098 §1）；
 *   · **当前 tier ≤ 1**（`AMBIENT_CHAT_TIER_MAX`）—— 名单只收普通 NPC；
 *     运行时被抬到 tier2 的成员会在这里**让位给 T-081**，于是两条链路不可能同时认领他；
 *   · **必须在世**（`departed` 的不该有回答）。
 *
 * ⚠️ 用**名单**而不是"tier ≤ 1 就算"：把名单写成 tier 判据，等于把铁律 8 改成
 * "tier0/1 可以调 LLM" —— 那不是本次裁决要的东西（见 `data/ambient-chat.ts` §一）。
 */
export function ambientCovers(world: WorldState, npcId: string): boolean {
  if (!isAmbientChatNpc(npcId)) return false;
  const def = npcDefOf(world, npcId);
  if (!def) return false;
  if (def.tier > AMBIENT_CHAT_TIER_MAX) return false;
  return world.npc[npcId]?.departed !== true;
}

/* ============================================================================
 * 三、契约
 * ========================================================================== */

/** 一次带外闲聊所需的**全部输入**（领域层产占位事件时随事件带出，见 `AmbientChatPending`） */
export interface AmbientRequest {
  talkTurnId?: string;
  sessionGeneration?: number;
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
  /** 本轮是这个会话的第几次交互（1-based；由 `domain/social` 判定） */
  turn: number;
  /** 一个会话里最多几轮 */
  maxTurns: number;
  /** ★ M8：规则层已经做好的社交决策（进载荷，只影响语气） */
  social: SocialCue;
  /** 派发那一刻的世界刻（展示项用它，不参与任何判定） */
  tick: number;
  /** ★ T-230：他记得的「这次会面之前」聊过的几件（规则层渲染；见 `AmbientChatPending.earlier`） */
  earlier?: string[];
}

export interface AmbientRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  /** 当前在飞的闲聊数（**按「玩家+NPC」计**） */
  inFlight: number;
  /** 被派发的闲聊条数 */
  dispatched: number;
  /** 真正发出去的 provider 请求数 */
  providerCalls: number;
  providerFailed: number;
  /** 因为"同一组在飞"而**不再发起**的条数（防抖；本轮给兜底台词） */
  skippedBusy: number;
  /** 用兜底台词回答的次数（失败 / 超时 / 在飞 / 无视图） */
  fallbackUsed: number;
  /** 真正补进展示通道的回答条数（**每条派发至多 1**） */
  emitted: number;
}

/** 传输层：生产 = `ai-gateway.requestAi`；测试从这里注入（与 T-062 / T-081 同构） */
export type AmbientTransport = (req: AiRequest) => Promise<AiResult>;

export const GATEWAY_TRANSPORT: AmbientTransport = (req: AiRequest): Promise<AiResult> => requestAi(req);

export interface AmbientRunnerOptions {
  canDeliver?: (req: AmbientRequest) => boolean;
  finalReplyGuard?: (playerId:string,npcId:string,text:string,playerText:string)=>string;
  /**
   * ★ **总开关**：由装配层注入（生产 = `isAiEnabled() && AMBIENT_CHAT_ENABLED`）。
   * 关闭 ⇒ `dispatch()` 第一行返回 0：不读世界、不发请求、不写展示、零日志噪音。
   */
  enabled: boolean;
  reason?: string;
  transport?: AmbientTransport;
  /** 本路径的超时（缺省 `AMBIENT_DEFAULT_TIMEOUT_MS`） */
  timeoutMs?: number;
  /** ★ NPC-LIFE-B：生活层只读投影的装配点（A 侧接口；缺省 ⇒ 载荷与改动前逐字节相同）。必须同步、只读 */
  lifeSource?: LifeSource;
  /** Recheck live permissions after every await, before history or presentation receives the reply. */
  lifeReplyGuard?: (playerId: string, npcId: string, question: string, text: string, source: LifeVoiceInput | null) => string;
  /** Called only after a final answer was actually emitted; candidates are not disclosures. */
  onLifeDelivered?: (playerId: string, npcId: string, text: string, source: LifeVoiceInput | null) => void;
}

export interface AmbientRunner {
  /**
   * ★ **投递一次闲聊**（fire-and-forget）：同步段"记轮次 + 装配视图 + 起 promise"，**立即返回**。
   *
   * @returns 本次真的**起了几个** provider 调用（0 = 关闭 / 在飞 / 没有视图）
   */
  dispatch(world: WorldState, player: Player, req: AmbientRequest): number;
  status(): AmbientRunnerStatus;
  /** 停用：不再发起；**在飞的结果也不再补进展示** */
  stop(): void;
}

/* ============================================================================
 * 四、Runner（工厂 —— 状态住在实例里，与 T-062 / T-081 同一条理由）
 * ========================================================================== */

function emptyStatus(enabled: boolean, reason: string): AmbientRunnerStatus {
  return {
    enabled, reason, stopped: false, inFlight: 0, dispatched: 0, providerCalls: 0,
    providerFailed: 0, skippedBusy: 0, fallbackUsed: 0, emitted: 0
  };
}

export function createAmbientRunner(opts: AmbientRunnerOptions): AmbientRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? GATEWAY_TRANSPORT;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? AMBIENT_DEFAULT_TIMEOUT_MS));
  const stats = emptyStatus(enabled, reason);
  /** 在飞的闲聊（键 = `playerId|npcId`）—— **同一组不放两条** */
  const inFlight = new Set<string>();
  const pending = new Map<string, AmbientRequest>();
  const superseded = new WeakSet<AmbientRequest>();
  /* 关闭即停用（单一闸门）：运行期判据只有 `dispatch()` 第一行那一处 */
  if (!enabled) stats.stopped = true;

  /**
   * ★ **唯一的写出点**：把一行回答补进展示通道。
   *
   * 它**每条派发只可能被调用一次**（成功 / 失败 / 在飞 / 无视图，四选一），
   * 这正是"一次闲聊最终只有一条回答"的落点。
   * （★ M8：收尾不再从这里出 —— 见文件头 §二 ③。）
   */
  const chapterPolicies = new WeakMap<AmbientRequest, ChapterPolicy>();
  const actionFacts = new WeakMap<AmbientRequest, Ch1ActionFacts>();
  const lifeSnapshots = new WeakMap<AmbientRequest, LifeVoiceInput | null>();
  const recallSnapshots = new WeakMap<AmbientRequest, ConversationRecall>();
  const conversationContracts = new WeakMap<AmbientRequest, ConversationContract>();
  function requestCurrent(req: AmbientRequest): boolean {
    if (superseded.has(req)) return false;
    if (!dialogueGenerationCurrent(dialogueHistoryKey(req.playerId, req.npcId), req.sessionGeneration)) return false;
    try { return opts.canDeliver?.(req) !== false; } catch { return false; }
  }
  function emit(req: AmbientRequest, text: string, viaFallback: boolean, ruleOnly=false): void {
    if (stats.stopped || !requestCurrent(req)) return;
    if (!viaFallback && violatesConversationContract(conversationContracts.get(req), text)) { text = req.ruleReply; viaFallback = true; }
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
    if (stats.stopped) return;
    const items: GameEvent[] = [{
      t: 'say',
      text,
      loc: req.loc,
      speaker: req.npcName,
      actor: req.playerId,
      npcId: req.npcId,
      ...(req.talkTurnId?{talkTurnId:req.talkTurnId,talkReply:true as const,replySource:ruleOnly?'rule' as const:viaFallback?'fallback' as const:'model' as const}:{}),
      audience: 'self',
      presentation: true
    }];
    try { if (!pushPresentationEvents(items, req.tick).length) return; }
    catch { domainLog('AMBIENT_DELIVERY_FAILED', { npc:req.npcId, actor:req.playerId }); return; }
    recordTurn(dialogueHistoryKey(req.playerId, req.npcId), 'npc', text);
    if (viaFallback) stats.fallbackUsed++;
    stats.emitted++;
    if (!stats.stopped && !quoted) {
      try { opts.onLifeDelivered?.(req.playerId, req.npcId, text, source); } catch { /* Delivered text remains delivered. */ }
    }
    domainLog('AMBIENT_REPLY', {
      npc: req.npcId, actor: req.playerId, turn: req.turn, fallback: viaFallback
    });
  }

  async function runOne(view: AiRequest['view'], req: AmbientRequest): Promise<void> {
    let result: AiResult;
    try {
      /*
       * ★ `budget.reasoning:'off'` = **关思考**（T-087 用户口径"AI 使用快速调用，关闭
       * thinking/reasoning"）。实测（2026-09-24）：不关 3.94s、关 1.15s，且响应里的
       * `reasoning_content` 消失。字段名由配置给（不硬编码厂商参数名）。
       */
      result = await transport({
        kind: 'npc_ambient_chat', ...(req.talkTurnId?{talkTurnId:req.talkTurnId}:{}), view, budget: aiBudget('light', timeoutMs, 'off')
      });
    } catch (e) {
      /* 传输层本该永不抛（`requestAi` 的契约），注入的实现可能抛 ⇒ 兜底，绝不冒泡 */
      stats.providerFailed++;
      domainLog('AMBIENT_RESULT', {
        npc: req.npcId, ok: false, turn: req.turn,
        reason: e instanceof Error ? e.message : 'transport_threw'
      });
      if (!stats.stopped) emit(req, req.ruleReply, true);
      return;
    }
    /* 停用之后不再补进展示（与 T-062 / T-081 的 `stopped` 同一条语义） */
    if (stats.stopped) return;
    if (!result.ok) {
      stats.providerFailed++;
      domainLog('AMBIENT_RESULT', {
        npc: req.npcId, ok: false, turn: req.turn, reason: result.error ?? 'provider_failed'
      });
      emit(req, req.ruleReply, true);
      return;
    }
    domainLog('AMBIENT_RESULT', {
      npc: req.npcId, ok: true, turn: req.turn,
      latencyMs: Math.round(result.latencyMs), chars: (result.text ?? '').length
    });
    /* 空 / 全空白 / 非字符串 ⇒ 兜底（净化函数里判）；上限 60 字 */
    const policy = chapterPolicies.get(req)!;
    const safe = guardChapterReply(policy, result.text, req.ruleReply);
    emit(req, sanitizeAmbientReply(safe, req.ruleReply), safe !== result.text);
  }

  return {
    dispatch(world: WorldState, player: Player, req: AmbientRequest): number {
      if (stats.stopped) return 0;
      chapterPolicies.set(req, chapterPolicy(player, req.npcId, req.playerText));
      const facts = ch1ActionFactsOf(world, player, req.npcId, npcTalkText(world,req.npcId,req.playerText));
      if (facts) actionFacts.set(req, facts);
      // Capture once, including synchronous busy/no-view fallbacks; never hold mutable world rows.
      let lifeInput: LifeVoiceInput | null = null;
      try { lifeInput = freezeLifeVoiceInput(opts.lifeSource?.(world, player, req.npcId, npcTalkText(world,req.npcId,req.playerText))); } catch { lifeInput = null; }
      lifeSnapshots.set(req, lifeInput);

      const key = dialogueHistoryKey(req.playerId, req.npcId);
      /*
       * ① **同一组在飞 ⇒ 不再发起**。玩家该拿到回答 ⇒ 本轮**立刻用兜底台词**回答
       *    （与 T-081 逐字同一条理由：沉默会让玩家以为坏了）。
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

      /* ② 视图在**派发那一刻同步**构造（异步段一个字节都不读世界） */
      /*
       * ★ AI-VOICE-VARIETY-01：先读"他近来对别人说过的几句"，**再**把本轮兜底句记进去。
       *   顺序反了就会把本轮 fallback 也写进禁复述清单（它本来就在载荷里，重复且白占一个格子）。
       *   两条都是同步、只读世界以外的内存桶 ⇒ 不破坏"派发后不读世界"的纪律。
       */
      const avoid = recentNpcRuleLines(req.npcId);
      rememberNpcRuleLine(req.npcId, req.ruleReply);
      /* ★ NPC-LIFE-B：生活层投影同样在这一刻同步读出；读失败 ⇒ 当作没有（绝不让它拖垮闲聊） */
      const view = ambientViewOf(world, player, {
        chapter: chapterPolicies.get(req),
        playerId: req.playerId,
        playerName: req.playerName,
        npcId: req.npcId,
        loc: req.loc,
        playerText: req.playerText,
        ruleReply: req.ruleReply,
        turn: req.turn,
        maxTurns: req.maxTurns,
        social: req.social,
        ...(req.earlier?.length ? { earlier: req.earlier } : {}),   /* ★ T-230 */
        ...(avoid.length ? { avoid } : {}),                          /* ★ AI-VOICE-VARIETY-01 */
        ...(lifeInput ? { lifeInput } : {})                          /* ★ NPC-LIFE-B */
      });
      if (!view) {
        /* `fallbackUsed` 只在 `emit()` 里加一次 —— 这里**不**再加（T-081 实测踩过这个双记） */
        domainLog('AMBIENT_RESULT', { npc: req.npcId, ok: false, turn: req.turn, reason: 'no_view' });
        emit(req, req.ruleReply, true);
        return 0;
      }

      /* ③ 记下**玩家这一句**（在视图构造之后，免得历史里出现"两句一样"） */
      const recall = conversationRecallOf(view.ruleText,npcTalkText(world,req.npcId,req.playerText));
      if (recall) recallSnapshots.set(req, recall);
      const contract = conversationContractOf(view.ruleText);
      if (contract) conversationContracts.set(req, contract);
      recordTurn(key, 'player', req.playerText);

      // A topic/relationship projection cannot support free-form past details.
      // Deliver its bounded wording directly; no model call, reservation or Usage.
      if (recall && (recall.mode === 'bounded' || recall.verbatim || recall.empty)) {
        emit(req, recall.fallback, true, true);
        return 0;
      }

      /* 占住这一组（`dispatch` 的防抖判据读的就是它） */
      inFlight.add(key);
      pending.set(key, req);
      stats.dispatched++;
      stats.providerCalls++;
      stats.inFlight++;
      domainLog('AMBIENT_DISPATCH', {
        npc: req.npcId, actor: req.playerId, tick: req.tick,
        turn: req.turn, decision: req.social.decision
      });
      /* fire-and-forget：**不 await**、不返回 promise、不让任何调用方等它 */
      void runOne(view, req).finally(() => {
        stats.inFlight--;
        inFlight.delete(key);
        if (pending.get(key) === req) pending.delete(key);
      });
      return 1;
    },

    status(): AmbientRunnerStatus {
      return { ...stats };
    },

    stop(): void {
      stats.stopped = true;
      /* 不 abort 传输本身（`requestAi` 没有交回 AbortController，与 T-081 同一句如实说明）；
         在飞请求由网关自己的硬超时给出上界；`stopped` 保证它回来时不补进展示。 */
    }
  };
}

/** 便于装配层写日志 / 状态端点（纯函数） */
export function ambientStatusLine(s: AmbientRunnerStatus): string {
  return 'ambient ' + (s.enabled ? '已启用' : '未启用') + '（' + s.reason + '）'
    + ' · 派发 ' + s.dispatched + ' · 调用 ' + s.providerCalls
    + ' · 兜底 ' + s.fallbackUsed + ' · 补进 ' + s.emitted
    + ' · 失败 ' + s.providerFailed
    + ' · 在飞挡下 ' + s.skippedBusy;
}
