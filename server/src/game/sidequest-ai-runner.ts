/**
 * SIDEQUEST AI RUNNER / AI 写非关键支线的文字（M7-07）。
 *
 * 依据：规格 `docs/M7-CHAPTER1-SPEC.md` **§8**；开关 `AI_SIDEQUEST`，**默认关**（§8.4）。
 *
 * ============================================================================
 * 一、它与 `ambient-runner` / `dialogue-runner` 是同一条模式
 * ============================================================================
 *
 * 工厂 + `status()` + `stop()` + **注入式 transport** + `dispatch()` fire-and-forget +
 * 失败 / 超时 / 在飞**一律回退**、绝不冒泡。差别只有一处，但那处是本质的：
 *
 * | | 前两者 | 本模块 |
 * |---|---|---|
 * | 产出 | **一句话**（进展示通道） | **一条任务**（要写 `player.flags.questLog`） |
 * | 落地 | `pushPresentationEvents` | **同步动作路径**里的 `applyQuestProposal` |
 *
 * ============================================================================
 * 二、★ 为什么 AI 的结果**不在这里落地**
 * ============================================================================
 *
 * 这是本 TASK 唯一需要解释的结构决定。
 *
 * 带外异步有两个硬约束（都是既有的，不是本 TASK 加的）：
 *
 *   ① **写玩家状态必须在动作事务里**。`runtime.runAction` 把「保存玩家 + 事件落库 +
 *      世界落库」包成一个事务；异步回包发生在事务之外，那时**没有**可用的提交口。
 *   ② **带外唯一的出口是展示通道**（`pushPresentationEvents`），而它写的是 presentation
 *      事件，**不占权威 eventId、不进任务簿** —— AI 文本永不参与世界真值（铁律 3）。
 *
 * 于是本模块的产出**只进一个内存队列**，真正的落地发生在**下一次 `talk` 的同步路径**里
 * （`runtime.ts` 的 `takeReady()` → `applyQuestProposal`）：
 *
 * ```
 * talk ① ──► dispatch()  ──[异步]──► 校验通过 ⇒ pending[playerId] = 提案
 * talk ② ──► takeReady() ──► 有 ⇒ applyQuestProposal()（**事务内**、唯一写入口）
 *                        └─► 无 ⇒ publishQuestsForPlayer()（**既有规则模板** = 回退）
 * ```
 *
 * 三条收益，每一条都有定向断言：
 *   · **唯一写入口没变**：`applyQuestProposal()` 的调用方仍然是同步路径一处；
 *   · **ABI 没变**：`AI_SIDEQUEST` 关着 ⇒ `dispatch()` 第一行返回、`takeReady()` 恒 `null`
 *     ⇒ 与"这条链路不存在"**逐字节一致**（parity 与 determinism 结构性不变）；
 *   · **回退是免费的**：队列空就是回退，不需要额外写一条降级分支。
 *
 * 代价如实说：玩家在**第二次**交谈时才看到委托（第一次只是他开口问了）。
 * 这与"委托是从人嘴里出来的"（T-080 用户口径）并不冲突 —— 只是把"他想了想"写实了。
 *
 * ============================================================================
 * 三、它**不做**什么
 * ============================================================================
 *
 * - ❌ 不写世界、不写玩家、不发奖励、不改事实（`pending` 是一个内存 Map，进程重启即丢）。
 * - ❌ 不决定任何**数值**：奖励标签受 `SIDEQUEST_REWARD_TAGS` 收窄，金额由静态表给。
 * - ❌ 不 `appendEventsWithIds`：AI 的文本不占权威 eventId。
 * - ❌ 不引入第二套 Provider（一律经 `ai-gateway.requestAi`）。
 */
import type { Player, WorldState } from '../domain/types.ts';
import type { QuestProposal } from '../domain/quest-proposal.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import {
  asQuestProposal, checkPlannedSideQuestRaw, isSideQuestDecline, sideQuestFactsOf, sideQuestViewOf,
  sideQuestPlanOf, sideQuestPlanInvalidReason,
  type SideQuestFacts, type SideQuestPlan, type SideQuestRejection
} from './sidequest-context.ts';
import { aiBudget, requestAi, takeStructured, type AiRequest, type AiResult } from './ai-gateway.ts';
import { domainLog } from './domain-log.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { chooseQuestOffer } from './quest-combination-ai.ts';
import { listCommissionCandidates, commissionSeed, commissionInvalidReason, type NpcCommissionBundle, type PreparedQuestProposal } from './npc-commission.ts';

/**
 * 本路径的缺省超时（毫秒）。
 *
 * 6s —— 比 Ambient Chat 的 4s 长、与 T-081 的自由应答同档。理由：一封委托是**一段文字**
 * 而不是一句话，产出量差一个数量级；而它可弃（等不到就走模板），所以也不给更长的。
 */
export const SIDEQUEST_DEFAULT_TIMEOUT_MS = 6000;

/**
 * 每位玩家最多存几条**待落地**的提案。
 *
 * 1 条 —— 因为发布侧的上限本来就是「**一次交谈最多一条**」（`MAX_PUBLISHES_PER_TALK`）。
 * 存更多只会让第三次交谈时倒出两条，那正是 T-083 收掉的那个坏法。
 */
export const MAX_PENDING_PER_PLAYER = 1;

/* ============================================================================
 * 四、契约
 * ========================================================================== */

/** 一次支线提案所需的**全部输入**（由装配层在 `talk` 时给） */
export interface SideQuestRequest {
  playerId: string;
  playerName: string;
  npcId: string;
  npcName: string;
  loc: string;
  /** 规则层给的"他想要你去做的那件事"（失败 / 超时 / 关闭时由模板发布这句话） */
  rulePremise: string;
  /**
   * ★ **T-144：玩家这一轮的原话**（按钮交谈 / 无自由输入 = 空串或缺省）。
   *
   * 它**只进载荷**，供对端判断"这是不是一次可形成委托的自然机会"（见 `sidequest-context` §七）。
   * 缺省 ⇒ 载荷与 T-144 之前**逐字节相同** ⇒ 按钮交谈那条既有路径的行为一个字都不变。
   */
  playerText?: string;
  /** 派发那一刻的世界刻（展示项，不参与判定） */
  tick: number;
}

export interface SideQuestRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  /** 当前在飞的提案数（按玩家计） */
  inFlight: number;
  /** 被派发的提案数 */
  dispatched: number;
  /** 真正发出去的 provider 请求数 */
  providerCalls: number;
  providerFailed: number;
  /** 被三道收窄 / `QuestValidator` 拒掉的条数 */
  rejected: number;
  /**
   * ★ **T-144：对端明确说"这一轮没有可形成委托的自然机会"**（`{decline:true}`）。
   *
   * 它与 `rejected` **必须分开记**：拒写是**一次正确的回答**（玩家只是在闲聊），
   * 而 `rejected` 是"模型违约 / 越界"。混在一起会让"随便聊两句"看起来像故障。
   */
  declined: number;
  /** 通过校验、进了待落地队列的条数 */
  accepted: number;
  /** 被同步路径取走（= 真的交给 `applyQuestProposal`）的条数 */
  taken: number;
  /** 同一位玩家已有在飞或待发提案，跳过额外请求的次数 */
  skippedBusy: number;
  fallback: number;
  discarded: number;
  /** 最近一次被拒的**理由**（闭集；诊断与对抗样本断言用） */
  lastRejection: SideQuestRejection | null;
}

/** 传输层：生产 = `ai-gateway.requestAi`；测试从这里注入（与 T-062 / T-081 / T-087 同构） */
export type SideQuestTransport = (req: AiRequest) => Promise<AiResult>;

export const GATEWAY_TRANSPORT: SideQuestTransport =
  (req: AiRequest): Promise<AiResult> => requestAi(req);

export interface SideQuestRunnerOptions {
  /** AIQ-07: production opts in; existing single-objective runner stays available for legacy plans. */
  commissionSelection?: boolean;
  /**
   * ★ **总开关**：由装配层注入（生产 = `isAiEnabled() && AI_SIDEQUEST`）。
   * 关闭 ⇒ `dispatch()` 第一行返回 0、`takeReady()` 恒 `null`：不读世界、不发请求、不写队列。
   */
  enabled: boolean;
  reason?: string;
  transport?: SideQuestTransport;
  timeoutMs?: number;
}

export interface SideQuestRunner {
  /**
   * 投递一次提案（fire-and-forget）：同步段"装配视图 + 起 promise"，**立即返回**。
   *
   * @returns 本次真的起了几个 provider 调用（0 = 关闭 / 在飞 / 没有视图）
   */
  dispatch(world: WorldState, player: Player, req: SideQuestRequest): number;
  /**
   * ★ 同步路径只取原发布者匹配且仍有效的提案；不匹配保留，取走即删。
   *
   * 它**只被同步路径调用** —— 这是"写入口仍然唯一"的落点。
   */
  takeReady(playerId: string, issuerNpcId: string, world?: WorldState, player?: Player): PreparedQuestProposal | null;
  prune(world: WorldState, player: Player): void;
  waitingFor(playerId: string, issuerNpcId: string): boolean;
  status(): SideQuestRunnerStatus;
  stop(): void;
}

/* ============================================================================
 * 五、Runner
 * ========================================================================== */

function emptyStatus(enabled: boolean, reason: string): SideQuestRunnerStatus {
  return {
    enabled, reason, stopped: false, inFlight: 0, dispatched: 0, providerCalls: 0,
    providerFailed: 0, rejected: 0, declined: 0, accepted: 0, taken: 0, skippedBusy: 0,
    fallback: 0, discarded: 0, lastRejection: null
  };
}

export function createSideQuestRunner(opts: SideQuestRunnerOptions): SideQuestRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? GATEWAY_TRANSPORT;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? SIDEQUEST_DEFAULT_TIMEOUT_MS));
  const stats = emptyStatus(enabled, reason);
  /** 在飞的玩家（**同一位不放两条**：否则一次交谈会起两个请求，浪费配额） */
  const inFlight = new Map<string, string>();
  /** ★ 待落地队列（**有界**：每位玩家至多 `MAX_PENDING_PER_PLAYER` 条） */
  const pending = new Map<string, { proposal: PreparedQuestProposal; plan: SideQuestPlan }>();
  if (!enabled) stats.stopped = true;

  function prune(world: WorldState, player: Player): void {
    const entry = pending.get(player.id);
    if (!entry) return;
    const invalid = entry.proposal.commission
      ? commissionInvalidReason(world, player, entry.proposal.commission, Date.now())
      : sideQuestPlanInvalidReason(world, player, entry.plan);
    if (!invalid) return;
    pending.delete(player.id);
    stats.discarded++;
    domainLog('SIDEQUEST_LAND_REJECTED', { actor: player.id, issuer: entry.proposal.issuerNpcId, rejected: invalid });
  }

  function queueFallback(req: SideQuestRequest, plan: SideQuestPlan): void {
    if (stats.stopped) return;
    pending.set(req.playerId, { proposal: plan.proposal, plan });
    stats.fallback++;
  }

  async function runCommission(world: WorldState, player: Player, req: SideQuestRequest, bundles: NpcCommissionBundle[]): Promise<void> {
    // Rule inputs are captured before awaiting. No asynchronous state write or world re-read.
    const result = await chooseQuestOffer({ world, bundles, seed: commissionSeed(world, player, req.npcId),
      playerId: req.playerId, now: Date.now() }, { enabled: true, transport, timeoutMs });
    if (stats.stopped) return;
    if (!result.ok || !('kind' in result.value.bundle.plan)) { stats.discarded++; return; }
    const b = result.value.bundle as NpcCommissionBundle, chosen = result.value;
    const proposal: PreparedQuestProposal = { ...b.plan.source.proposal, premise: chosen.text.premise,
      commission: { bundle: b, text: chosen.text, source: chosen.source } };
    pending.set(req.playerId, { proposal, plan: b.plan.source });
    if (chosen.source === 'ai') stats.accepted++;
    else { stats.fallback++; stats.lastRejection = null; }
    domainLog('SIDEQUEST_RESULT', { issuer: req.npcId, actor: req.playerId, ok: true,
      source: chosen.source, fallback: chosen.fallback ?? 'none', recipe: b.recipe.recipeId });
  }

  async function runOne(
    view: AiRequest['view'],
    req: SideQuestRequest,
    facts: SideQuestFacts,
    plan: SideQuestPlan
  ): Promise<void> {
    let result: AiResult;
    try {
      /*
       * `heavy` 档：这一条是**一段文字 + 结构化字段**，不是一句话的润色。
       * ★ T-102：**关思考**（`reasoning:'off'`）。测试服真模型实测（同一份载荷各 3 次）：
       * 思考开 15.6~16.2s（6s 超时下 **0 次**能回来）、关 1.6~2.0s，两者都 3/3 过①②。
       * 载荷已把候选集合与输出契约**写全**（`renderSideQuestPayload`），不需要模型"想"格式。
       */
      result = await transport({
        kind: 'quest_proposal', view, budget: aiBudget('heavy', timeoutMs, 'off')
      });
    } catch (e) {
      /* 传输层本该永不抛（`requestAi` 的契约），注入的实现可能抛 ⇒ 兜底，绝不冒泡 */
      stats.providerFailed++;
      domainLog('SIDEQUEST_RESULT', {
        issuer: req.npcId, actor: req.playerId, ok: false,
        reason: e instanceof Error ? e.message : 'transport_threw'
      });
      queueFallback(req, plan);
      return;
    }
    /* 停用之后不再收——与 T-062 / T-081 / T-087 的 `stopped` 同一条语义 */
    if (stats.stopped) return;
    if (!result.ok) {
      stats.providerFailed++;
      domainLog('SIDEQUEST_RESULT', {
        issuer: req.npcId, actor: req.playerId, ok: false, reason: result.error ?? 'provider_failed'
      });
      queueFallback(req, plan);
      return;
    }

    /*
     * ★ 结构 + 三道收窄的①③（② 与 Budget 由 `applyQuestProposal` 在落地时再跑一遍）。
     * 拒绝理由是**闭集**：调用方按名判定，不解析文案（对抗样本的断言读的就是它）。
     */
    let rejection: SideQuestRejection | null = null;
    /*
     * ★ T-102：真 Provider **只回 `text`**（`AiResult.json` 从不填）⇒ 直接读 `json` 的话，
     * 每一次真回答都被判成 `bad_shape`（测试服实测：修通延迟之后第一条就是这样被拒的）。
     * 与认知同一条取法（`structuredOfResult`：有 `json` 用 `json`，否则把 `text` 当 JSON 解析）；
     * 仍然只经 `takeStructured` + 本模块的收窄变成领域数据。
     */
    const structured: AiResult = { ...result, json: structuredOfResult(result) };

    /*
     * ★ **T-144：对端说"这一轮没有可形成委托的自然机会"** ⇒ 排队里不留东西，`accepted` 不加。
     *
     * 三条讲究：
     *   ① **先于 `checkSideQuestRaw`**：拒写形状只有 1 个键，交给键数闭集只会被判 `bad_shape` ——
     *      那会把"一次正确的回答"记成"模型违约"，而这正是本 TASK 要分开的两件事；
     *   ② **不写世界、不写玩家、不写事件**：拒写不排队，不强行把闲聊变成委托；
     *   ③ 失败 / 超时 / 违约才排入同目标规则回退；关闭不请求、不排队。
     */
    if (isSideQuestDecline(structured.json)) {
      stats.declined++;
      domainLog('SIDEQUEST_RESULT', {
        issuer: req.npcId, actor: req.playerId, ok: true, declined: true,
        latencyMs: Math.round(result.latencyMs)
      });
      return;
    }

    const proposal = takeStructured<QuestProposal>(structured, (u) => {
      const c = checkPlannedSideQuestRaw(facts, plan, u);
      if (!c.ok || !c.raw) {
        rejection = c.rejected[0] ?? 'bad_shape';
        return null;
      }
      rejection = null;
      return asQuestProposal(c.raw);
    });

    if (!proposal) {
      stats.rejected++;
      stats.lastRejection = rejection ?? 'bad_shape';
      domainLog('SIDEQUEST_RESULT', {
        issuer: req.npcId, actor: req.playerId, ok: false,
        /* `takeStructured` 拿不到 JSON 时 `rejection` 仍是 `null` ⇒ 归到 `bad_shape` */
        reason: 'rejected:' + String(stats.lastRejection)
      });
      queueFallback(req, plan);
      return;
    }

    stats.accepted++;
    /*
     * ★ 每位玩家最多一条；dispatch 已阻止在飞或待发时再请求，旧提案不会被新回答覆盖。
     */
    pending.set(req.playerId, { proposal, plan });
    domainLog('SIDEQUEST_RESULT', {
      issuer: req.npcId, actor: req.playerId, ok: true,
      latencyMs: Math.round(result.latencyMs)
    });
  }

  return {
    dispatch(world: WorldState, player: Player, req: SideQuestRequest): number {
      if (stats.stopped) return 0;
      prune(world, player);
      /* 同一位玩家已有在飞或待发提案 ⇒ 不再发起，保留原发布者与原目标。 */
      if (inFlight.has(req.playerId) || pending.has(req.playerId)) {
        stats.skippedBusy++;
        return 0;
      }

      /* 视图与事实快照都在**派发那一刻同步**构造（异步段一个字节都不读世界） */
      const bundles = opts.commissionSelection ? listCommissionCandidates(world, player, req.npcId, Date.now()) : [];
      const plan = sideQuestPlanOf(world, player, req.npcId);
      const view = sideQuestViewOf(world, player, {
        npcId: req.npcId,
        npcName: req.npcName,
        playerId: req.playerId,
        playerName: req.playerName,
        loc: req.loc,
        rulePremise: req.rulePremise,
        /* ★ T-144：玩家原话（缺省 = 空串）—— 缺省时载荷与 T-144 之前逐字节相同 */
        ...(req.playerText !== undefined ? { playerText: req.playerText } : {})
      }, plan);
      if (!view || !plan) {
        domainLog('SIDEQUEST_RESULT', {
          issuer: req.npcId, actor: req.playerId, ok: false, reason: 'no_view'
        });
        return 0;
      }
      const facts = sideQuestFactsOf(world);

      inFlight.set(req.playerId, req.npcId);
      stats.dispatched++;
      stats.providerCalls++;
      stats.inFlight++;
      domainLog('SIDEQUEST_DISPATCH', {
        issuer: req.npcId, actor: req.playerId, tick: req.tick
      });
      /* fire-and-forget：**不 await**、不返回 promise、不让任何调用方等它 */
      void (bundles.length ? runCommission(world, player, req, bundles) : runOne(view, req, facts, plan)).finally(() => {
        stats.inFlight--;
        inFlight.delete(req.playerId);
      });
      return 1;
    },

    takeReady(playerId: string, issuerNpcId: string, world?: WorldState, player?: Player): PreparedQuestProposal | null {
      if (stats.stopped) return null;
      if (world && player) prune(world, player);
      const p = pending.get(playerId);
      if (!p || p.proposal.issuerNpcId !== issuerNpcId) return null;
      if (world && player && world.npc[issuerNpcId]?.loc !== player.loc) return null;
      pending.delete(playerId);
      stats.taken++;
      return p.proposal;
    },

    prune,
    waitingFor(playerId: string, issuerNpcId: string): boolean {
      return !stats.stopped && (inFlight.get(playerId) === issuerNpcId || pending.get(playerId)?.proposal.issuerNpcId === issuerNpcId);
    },

    status(): SideQuestRunnerStatus {
      return { ...stats };
    },

    stop(): void {
      stats.stopped = true;
      pending.clear();
      /* 不 abort 传输本身（`requestAi` 没有交回 AbortController，与 T-081 / T-087 同一句
         如实说明）；在飞请求由网关自己的硬超时给出上界；`stopped` 保证它回来时不再入队。 */
    }
  };
}

/** 便于装配层写日志 / 状态端点（纯函数） */
export function sideQuestStatusLine(s: SideQuestRunnerStatus): string {
  return 'sidequest ' + (s.enabled ? '已启用' : '未启用') + '（' + s.reason + '）'
    + ' · 派发 ' + s.dispatched + ' · 调用 ' + s.providerCalls
    + ' · 通过 ' + s.accepted + ' · 取走 ' + s.taken
    + ' · 拒写 ' + s.declined
    + ' · 被拒 ' + s.rejected + (s.lastRejection ? '（最近：' + s.lastRejection + '）' : '')
    + ' · 失败 ' + s.providerFailed + ' · 在飞挡下 ' + s.skippedBusy;
}

/** 这位 NPC 的显示名（装配层用；本模块不读表给领域层用） */
export function sideQuestIssuerName(world: WorldState, npcId: string): string {
  return npcDefOf(world, npcId)?.name ?? npcId;
}
