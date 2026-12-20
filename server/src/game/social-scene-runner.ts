/**
 * ★ **SOC · Social Scene Runner —— 玩家真正看见那场戏时，才生成 2~4 句对白**（T-157）。
 *
 * ============================================================================
 * 一、它与 `ambient-runner` / `dialogue-runner` 是同一条模式（不是同一份实现）
 * ============================================================================
 *
 * | | `ambient-runner`（T-087） | 本模块 |
 * |---|---|---|
 * | 谁开口 | **一个** NPC 对玩家说 | **两个** NPC 互相说 |
 * | kind | `npc_ambient_chat` | `social_scene` |
 * | 触发 | 玩家开口 | 玩家**进门看见**一场正在发生的戏 |
 * | 输出 | 一句话（`text`） | **2~4 句结构化 lines**（`{speaker,text}`） |
 * | 次数 | 每次交谈至多一条 | **每个场景至多生成一次**（第二个读者回放缓存） |
 * | 谁能走 | 显式名单（`AMBIENT_CHAT_NPCS`） | **两位在场者都必须在显式名单里**（铁律 8 的同一份例外） |
 *
 * 共同的三条纪律逐字相同：**不 await** · **排在事务之外** · **异常不外溢**。
 *
 * ============================================================================
 * 二、"一次生成、多人可见"（Token 纪律的落点）
 * ============================================================================
 *
 * ```
 * 场景建立（世界演化）        → 0 次调用
 * 无人看见 → 过期             → 0 次调用
 * 第一个玩家进门（同地点动作）  → 至多 1 次调用（本模块 dispatch）
 * 第二个玩家进门              → 读缓存回放（0 次调用）
 * AI 关闭 / 失败 / 超时        → 规则台词（`SOCIAL_SCENE_SCRIPTS`），照旧上屏
 * ```
 *
 * 缓存住在 `WeakMap<WorldState, Map<sceneId, lines>>`：**不进世界、不落库、不占权威 id**
 * （与展示通道 / 对话历史 / 社交会话同一条口径）。重启后缓存没了 ⇒ 下一批读者会
 * 重新生成一次（代价如实登记：重启不改变"至多一次/场景"这条**语义**）。
 *
 * ============================================================================
 * 三、它**不做**什么
 * ============================================================================
 *
 * - ❌ 不写世界（`world` 只在同步段读；`await` 之后一个字节都不读）。
 * - ❌ 不写玩家、不发奖励、不改事实、不改 NPC 位置（AI 只决定"他们说什么"）。
 * - ❌ 不 `appendEventsWithIds`：对白进的是**展示通道**，不占权威 eventId、
 *   不进 Knowledge / 传闻 / 升格（AI 文本永不参与世界真值）。
 * - ❌ 不 import `cognition-runner` / `intent-queue` / `npc-intent` / `npc-move`。
 * - ❌ 不引入第二套 Provider（一律经 `ai-gateway.requestAi`）。
 */
import type { GameEvent, Player, SocialScene, WorldState } from '../domain/types.ts';
import {
  activeSceneAt, hasHeardScene, markSceneHeard, markSceneMaterialized, sceneScriptOf
} from '../domain/social-scene.ts';
import { sanitizeSceneLines, socialSceneViewOf, SOCIAL_SCENE_MAX_LINES } from './social-scene-context.ts';
import type { SceneLine } from './social-scene-context.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import { structuredOfResult } from './cognition-runner.ts';
import { pushPresentationEvents } from './presentation.ts';
import { domainLog } from './domain-log.ts';

/* ============================================================================
 * 一、常量
 * ========================================================================== */

/**
 * 本路径的缺省超时（毫秒）。
 *
 * 5s —— 比 Ambient（4s）略长、比自由应答（6s）短：产出是**几句短话**而不是一封委托，
 * 而它可弃（等不到就上规则台词，玩家几乎无感）。实际值由装配层从 `AI_SCENE_TIMEOUT_MS` 注入。
 */
export const SOCIAL_SCENE_DEFAULT_TIMEOUT_MS = 5000;

/** 台词缓存上界（每个世界最多几场戏的台词；超过按最久未动淘汰） */
export const SOCIAL_SCENE_LINE_CACHE_MAX = 64;

/* ============================================================================
 * 二、契约
 * ========================================================================== */

/** 一次场景对白所需的**全部输入**（由 runtime 在"玩家进门那一刻"装配） */
export interface SocialSceneRequest {
  scene: SocialScene;
  /** 规则层已经算好的兜底台词（失败 / 超时 / 形状不合时用它） */
  ruleLines: readonly SceneLine[];
  /** 看戏的玩家（隐私读口的查看者） */
  playerId: string;
  playerName: string;
  /** 派发那一刻的世界刻（展示项用，不参与任何判定） */
  tick: number;
}

export interface SocialSceneRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  /** 当前在飞的场景数 */
  inFlight: number;
  /** 被派发的场景数（= 真的可能产生一次调用的次数） */
  dispatched: number;
  /** 真正发出去的 provider 请求数 */
  providerCalls: number;
  providerFailed: number;
  /** 因为"这一场已经有人看过 / 正在生成"而**不再发起**的次数（回放或静默） */
  skippedCached: number;
  /** 用规则台词回答的次数（失败 / 超时 / 无视图 / 形状不合） */
  fallbackUsed: number;
  /** 真正补进展示通道的**台词条数** */
  emittedLines: number;
  /** 真正补进展示通道的**场景数** */
  emittedScenes: number;
}

/** 传输层：生产 = `ai-gateway.requestAi`；测试从这里注入（与 T-062 / T-081 / T-087 同构） */
export type SocialSceneTransport = (req: AiRequest) => Promise<AiResult>;

export const GATEWAY_TRANSPORT: SocialSceneTransport = (req: AiRequest): Promise<AiResult> => requestAi(req);

export interface SocialSceneRunnerOptions {
  /**
   * ★ **总开关**：由装配层注入（生产 = `isAiEnabled() && SOCIAL_SCENE_ENABLED`
   * **且**两位在场者都在 `AMBIENT_CHAT_NPCS` 里）。
   *
   * 关闭 ⇒ `dispatch()` 第一行返回 0：不读世界、不发请求、不写展示、零日志噪音。
   * 于是"AI 关闭 ⇒ 只有规则台词"这条口径在**本模块**里也是结构性的。
   */
  enabled: boolean;
  reason?: string;
  transport?: SocialSceneTransport;
  timeoutMs?: number;
}

export interface SocialSceneRunner {
  /**
   * ★ **投递一场戏**（fire-and-forget）：同步段"查缓存 + 装配视图 + 起 promise"，**立即返回**。
   *
   * @returns 本次真的起了几个 provider 调用（0 = 关闭 / 在飞 / 已有缓存 / 没有视图）
   */
  dispatch(world: WorldState, player: Player, req: SocialSceneRequest): number;
  status(): SocialSceneRunnerStatus;
  /** 诊断 / 测试用：这个世界缓存过的台词（副本；没有 ⇒ `null`） */
  cachedLinesOf(world: WorldState, sceneId: string): SceneLine[] | null;
  /** 停用：不再发起；**在飞的结果也不再补进展示** */
  stop(): void;
}

/* ============================================================================
 * 三、展示通道的**唯一**写出点（AI 线 / 规则线共用它）
 * ========================================================================== */

/**
 * 把几句对白放进展示通道（`audience: 'scene'` —— 同地点的人都看得见，
 * 这正是"NPC 之间在说话"该有的样子）。
 *
 * ⚠️ **唯一写出点**：AI 成功、AI 失败、规则兜底三条路都经这里，因此
 * "一次生成到底上了几句、给谁看"只有一处实现。
 */
export function pushSocialSceneLines(lines: readonly SceneLine[], loc: string, tick: number): number {
  const events = sceneLineEvents(lines, loc);
  if (!events.length) return 0;
  pushPresentationEvents(events, tick);
  return events.length;
}

/**
 * 把几句对白变成**展示事件**（`presentation: true`）—— 由 **`self` / `scene`** 两个用途共用：
 *
 * | 谁调用 | 事件去哪 | 为什么 |
 * |---|---|---|
 * | `materializeSocialScene`（**同步**，事务内） | 进**本批事件**（`result.events`） | 玩家必须在**这一次响应**里就看见 —— 直接写通道会被"进门时对齐展示游标"跳过去 |
 * | 本模块的 `emit`（**异步**，带外） | 写**展示通道** | 它发生在响应之后，只能靠轮询补进屏幕 |
 *
 * 两处共用这一个函数 ⇒ "这场戏上了哪几句"只有一处实现。
 */
export function sceneLineEvents(lines: readonly SceneLine[], loc: string): GameEvent[] {
  if (!lines.length || !loc) return [];
  const out: GameEvent[] = [];
  for (const l of lines) {
    out.push({
      t: 'say',
      text: l.text,
      loc,
      speaker: l.speaker,
      audience: 'scene',
      presentation: true
    });
  }
  return out;
}

/* ============================================================================
 * 四、Runner（工厂 —— 状态住在实例里，与 T-062 / T-081 / T-087 同一条理由）
 * ========================================================================== */

function emptyStatus(enabled: boolean, reason: string): SocialSceneRunnerStatus {
  return {
    enabled, reason, stopped: false, inFlight: 0, dispatched: 0, providerCalls: 0,
    providerFailed: 0, skippedCached: 0, fallbackUsed: 0, emittedLines: 0, emittedScenes: 0
  };
}

export function createSocialSceneRunner(opts: SocialSceneRunnerOptions): SocialSceneRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? GATEWAY_TRANSPORT;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? SOCIAL_SCENE_DEFAULT_TIMEOUT_MS));
  const stats = emptyStatus(enabled, reason);
  /** 在飞的场景（**同一场戏不放两条** —— 否则一次进门会起两个请求） */
  const inFlight = new Set<string>();
  /** 已生成的台词（按世界隔离；第二个读者回放它，0 次调用） */
  const CACHE = new WeakMap<WorldState, Map<string, SceneLine[]>>();
  if (!enabled) stats.stopped = true;

  function cacheOf(world: WorldState): Map<string, SceneLine[]> {
    let m = CACHE.get(world);
    if (!m) { m = new Map(); CACHE.set(world, m); }
    return m;
  }

  /**
   * ★ **唯一的写出点**：把这段戏补进展示通道（并记进缓存）。
   *
   * 它**每场戏只可能被调用一次**（成功 / 失败 / 无视图，三选一），
   * 这正是"一次生成、多人可见"的落点。
   */
  function emit(world: WorldState, req: SocialSceneRequest, lines: readonly SceneLine[], viaFallback: boolean): void {
    if (stats.stopped) return;
    if (viaFallback) stats.fallbackUsed++;
    const n = pushSocialSceneLines(lines, req.scene.loc, req.tick);
    if (n > 0) { stats.emittedLines += n; stats.emittedScenes++; }
    const m = cacheOf(world);
    m.delete(req.scene.id);
    m.set(req.scene.id, lines.map((l) => ({ ...l })));
    while (m.size > SOCIAL_SCENE_LINE_CACHE_MAX) {
      const oldest = m.keys().next();
      if (oldest.done) break;
      m.delete(oldest.value);
    }
    domainLog('SOCIAL_SCENE_REPLY', {
      scene: req.scene.id, trigger: req.scene.trigger, loc: req.scene.loc,
      lines: lines.length, fallback: viaFallback
    });
  }

  /** 规则兜底（收口成一处：所有的"不成"都落到它） */
  function emitFallback(world: WorldState, req: SocialSceneRequest): void {
    const lines = req.ruleLines.slice(0, SOCIAL_SCENE_MAX_LINES).map((l) => ({ ...l }));
    if (!lines.length) return;
    emit(world, req, lines, true);
  }

  async function runOne(world: WorldState, view: AiRequest['view'], req: SocialSceneRequest): Promise<void> {
    let result: AiResult;
    try {
      /*
       * `light` 档 + **关思考**：产出是几句短话，与 Ambient 同一档；
       * 实测（T-087）关思考把 3.94s 降到 1.15s —— 5s 超时下余量足够。
       */
      result = await transport({
        kind: 'social_scene', view, budget: aiBudget('light', timeoutMs, 'off')
      });
    } catch (e) {
      stats.providerFailed++;
      domainLog('SOCIAL_SCENE_RESULT', {
        scene: req.scene.id, ok: false,
        reason: e instanceof Error ? e.message : 'transport_threw'
      });
      emitFallback(world, req);
      return;
    }
    /* 停用之后不再补进展示（与 T-062 / T-081 / T-087 的 `stopped` 同一条语义） */
    if (stats.stopped) return;
    if (!result.ok) {
      stats.providerFailed++;
      domainLog('SOCIAL_SCENE_RESULT', {
        scene: req.scene.id, ok: false, reason: result.error ?? 'provider_failed'
      });
      emitFallback(world, req);
      return;
    }
    /* speaker 白名单来自**规则层**（不是模型给的）：见 `allowedSpeakersOf` */
    const lines = sanitizeSceneLines(structuredOfResult(result), allowedSpeakersOf(req));
    if (!lines) {
      stats.providerFailed++;
      domainLog('SOCIAL_SCENE_RESULT', {
        scene: req.scene.id, ok: false, reason: 'bad_shape'
      });
      emitFallback(world, req);
      return;
    }
    domainLog('SOCIAL_SCENE_RESULT', {
      scene: req.scene.id, ok: true, lines: lines.length,
      latencyMs: Math.round(result.latencyMs), chars: (result.text ?? '').length
    });
    emit(world, req, lines, false);
  }

  /**
   * 允许开口的人（**规则层给的**）：兜底台词里的说话人并集。
   *
   * 为什么不用"模型自己报的名字"白名单：那不是白名单，是自我背书。
   * 兜底台词由 `sceneScriptOf` 从 `SCENE_SCRIPTS` 生成，说话人**恰好**是在场的那两位。
   */
  function allowedSpeakersOf(req: SocialSceneRequest): string[] {
    const out: string[] = [];
    for (const l of req.ruleLines) if (!out.includes(l.speaker)) out.push(l.speaker);
    return out;
  }

  return {
    dispatch(world: WorldState, player: Player, req: SocialSceneRequest): number {
      if (stats.stopped) return 0;

      /*
       * ① 这一场**已经生成过** ⇒ 不再发起（0 次调用）。
       *
       * ⚠️ 回放的落点是 `materializeSocialScene`（它知道"这位读者听过没有"），
       * 这里**只记录不写出** —— 两条路都写出会让同一段台词在展示流里出现两次。
       */
      const cached = cacheOf(world).get(req.scene.id);
      if (cached) {
        stats.skippedCached++;
        return 0;
      }

      /* ② 同一场戏正在生成 ⇒ 不再发起（先到的那一次会把台词放进**共享**展示通道） */
      if (inFlight.has(req.scene.id)) {
        stats.skippedCached++;
        return 0;
      }

      /* ③ 视图在**派发那一刻同步**构造（异步段一个字节都不读世界） */
      const view = socialSceneViewOf(world, player, {
        scene: req.scene,
        playerId: req.playerId,
        playerName: req.playerName
      });
      if (!view) {
        domainLog('SOCIAL_SCENE_RESULT', { scene: req.scene.id, ok: false, reason: 'no_view' });
        emitFallback(world, req);
        return 0;
      }

      inFlight.add(req.scene.id);
      stats.dispatched++;
      stats.providerCalls++;
      stats.inFlight++;
      domainLog('SOCIAL_SCENE_DISPATCH', {
        scene: req.scene.id, trigger: req.scene.trigger, loc: req.scene.loc, tick: req.tick
      });
      /* fire-and-forget：**不 await**、不返回 promise、不让任何调用方等它 */
      void runOne(world, view, req).finally(() => {
        stats.inFlight--;
        inFlight.delete(req.scene.id);
      });
      return 1;
    },

    status(): SocialSceneRunnerStatus {
      return { ...stats };
    },

    cachedLinesOf(world: WorldState, sceneId: string): SceneLine[] | null {
      const hit = cacheOf(world).get(sceneId);
      return hit ? hit.map((l) => ({ ...l })) : null;
    },

    stop(): void {
      stats.stopped = true;
      /* 不 abort 传输本身（`requestAi` 没有交回 AbortController，与 T-081 / T-087 同一句
         如实说明）；在飞请求由网关自己的硬超时给出上界；`stopped` 保证它回来时不补进展示。 */
    }
  };
}

/** 便于装配层写日志 / 状态端点（纯函数） */
export function socialSceneStatusLine(s: SocialSceneRunnerStatus): string {
  return 'social-scene ' + (s.enabled ? '已启用' : '未启用') + '（' + s.reason + '）'
    + ' · 派发 ' + s.dispatched + ' · 调用 ' + s.providerCalls
    + ' · 回放 ' + s.skippedCached
    + ' · 兜底 ' + s.fallbackUsed
    + ' · 上屏 ' + s.emittedScenes + ' 场 / ' + s.emittedLines + ' 句'
    + ' · 失败 ' + s.providerFailed + ' · 在飞 ' + s.inFlight;
}

/* ============================================================================
 * 五、★ **"玩家真正看见"的唯一入口**（T-156）
 *
 * 它做三件事，顺序写死（调用点在**动作事务内**，与"我看见了什么"同成同败）：
 *
 * ```
 * ① 找此地正在进行的场景（没有 ⇒ 返回 null，一个字节都不改）
 * ② 写下 materializedAt（"首次可见"的结构化账；幂等）
 * ③ 推一条**第二人称白描**（"你进门时…"，self / presentation）
 *    ├─ 这一场**已经生成过** ⇒ 回放缓存（0 token），返回 null
 *    ├─ AI 这条路没开     ⇒ 规则台词**同步**上屏（0 token），返回 null
 *    └─ AI 这条路开着     ⇒ 返回请求，由调用方在 COMMIT 之后派发（至多一次）
 * ```
 *
 * ⚠️ 它**不写世界事实**（只写那一个刻数），也**不发起任何调用** ——
 * 调用只可能发生在 `dispatch()` 里，而它只在返回值非 `null` 时被调用。
 * ========================================================================== */

export interface SceneSightingDeps {
  /**
   * **这一场**能不能走 AI。判据由**装配层逐场景判**：
   * 链路开着 ∧ **两位在场者都在 `AMBIENT_CHAT_NPCS` 里且在世**（`ambientCovers`）。
   *
   * 为什么逐场景判而不是一个全局布尔：铁律 8 的例外是**显式名单** ——
   * 戏里只要有一位不在名单上（例如 tier2 的玄清子），这场戏就只有规则台词。
   * 领域层不读 env、不认识 runner（与 `talk` 的注入布尔同一条纪律）。
   */
  canGenerate: (scene: SocialScene) => boolean;
  /** 读"这一场是不是已经生成过"（装配层传 `runner.cachedLinesOf`） */
  cachedLines: (world: WorldState, sceneId: string) => SceneLine[] | null;
}

/**
 * 玩家**真正看见**这场戏的那一刻（唯一入口）。
 *
 * @returns 需要派发的请求；`null` = 什么都不用做（此地没有场景 / 已回放 / AI 这条路没开）
 */
export function materializeSocialScene(
  world: WorldState,
  player: Player,
  out: GameEvent[],
  deps: SceneSightingDeps
): SocialSceneRequest | null {
  const scene = activeSceneAt(world, player.loc);
  if (!scene) return null;
  /* ①' **他已经看过这一场** ⇒ 什么都不做（否则同一段戏会在他每次动作时重演） */
  if (hasHeardScene(world, scene.id, player.id)) return null;

  const tick = typeof world.tick === 'number' && Number.isFinite(world.tick) ? Math.trunc(world.tick) : 0;
  /* ② 首次可见的结构化账（幂等：第二位读者不再改写它）+ 表达层的"谁看过" */
  markSceneMaterialized(world, scene.id, tick);
  markSceneHeard(world, scene.id, player.id);

  /*
   * ★ T-168：**这一轮是不是走进来的** —— 本批里有玩家走进此地的 `move`（move / travel 都产它）。
   * 不是 ⇒ 他本来就在屋里，戏是在他眼前开场的，白描不能再说「你进门时」（2026-10-01 真人试玩）。
   */
  const arrived = out.some((e) => e.t === 'move' && e.actor === player.id && e.loc === scene.loc);
  const script = sceneScriptOf(world, scene, arrived);
  /* ③ 白描（第二人称 ⇒ `self`，与 `tickCausal` 的现场一幕同一条口径） */
  out.push({
    t: 'sys',
    text: script.frame,
    loc: scene.loc,
    actor: player.id,
    audience: 'self',
    presentation: true
  });

  const req: SocialSceneRequest = {
    scene,
    ruleLines: script.lines,
    playerId: player.id,
    playerName: player.name,
    tick
  };

  /*
   * ②' 台词**进本批事件**（而不是直接写展示通道）。
   *
   * 为什么（这是实测踩到的一条）：通道是按地点分桶的，而玩家**进门那一刻**前端会
   * 用快照里的 `presentationCursor` 对齐展示游标（"新地点从现在开始收展示，不追旧账"）——
   * 那一刻刚写进通道的台词，**游标正好越过它们**，玩家一句都看不到。
   * 进本批则随动作响应一起回去（与 `move` 的进门白描、T-125 的进门反应同一条路）。
   */
  const cached = deps.cachedLines(world, scene.id);
  if (cached) {
    for (const e of sceneLineEvents(cached, scene.loc)) out.push(e);
    return null;
  }
  /* 这一场不走 AI（链路关着 / 在场者不在名单里）⇒ 规则台词同步上屏
     （**AI OFF 时玩家看到的就是它** —— 核心体验在规则层就已经成立） */
  if (!deps.canGenerate(scene)) {
    for (const e of sceneLineEvents(script.lines, scene.loc)) out.push(e);
    return null;
  }
  return req;
}
