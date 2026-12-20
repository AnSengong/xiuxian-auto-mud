/**
 * ★ **T-191 / D-207 / D-210：机缘自述 Runner** —— 普通 NPC 讲他撞上的那桩机缘；**每桩机缘一生至多一次 AI**。
 *
 * 铁律 8 的第二个显式例外（AGENTS.md）。与 `ambient-runner` / `social-scene-runner` 同一条模式：
 * **不 await** · **排在事务之外** · **异常不外溢** · AI 文本只进展示通道。
 *
 * ```
 * 机缘发生（子时，规则层）                → 0 次调用（只记账）
 * 没人去跟他说话                          → 0 次调用
 * 第一位玩家跟他说话（talk 出占位 + 标记）  → 至多 1 次调用（本模块 dispatch，先记「已用掉」再发）
 * 之后的玩家                              → 回放那句（0 次调用）；当初失败了 ⇒ 规则台词（0 次调用，不重试）
 * AI 关闭 / 失败 / 超时 / 不合格           → 规则台词（已按他的性情选好口吻），照旧上屏
 * ```
 *
 * 它**不做**：写世界（`world` 只在同步段读）· 写玩家 · 改事实 · 进 Knowledge / 传闻 / 升格 ·
 * 让 NPC 移动或产生意图（不 import `cognition-runner` / `intent-queue` / `npc-intent` / `npc-move`）。
 */
import type { FortuneTale, GameEvent, Player, WorldState } from '../domain/types.ts';
import { aiBudget, requestAi, type AiRequest, type AiResult } from './ai-gateway.ts';
import { fortuneTaleViewOf, sanitizeFortuneTale } from './fortune-tale-context.ts';
import { pushPresentationEvents } from './presentation.ts';
import { domainLog } from './domain-log.ts';
import {
  readFortuneTale, writeFortuneTale, type FortuneTaleRecord
} from '../db/repositories/fortune-tale-repo.ts';

/** 缺省超时（毫秒）：讲一件事，比闲聊（4s）宽一点；等不到就上规则台词，玩家几乎无感 */
export const FORTUNE_TALE_DEFAULT_TIMEOUT_MS = 6000;

export interface FortuneTaleRequest {
  key: string;
  ruleReply: string;
  npcId: string;
  npcName: string;
  loc: string;
  tick: number;
}

export interface FortuneTaleRunnerStatus {
  enabled: boolean;
  reason: string;
  stopped: boolean;
  inFlight: number;
  dispatched: number;
  /** 真正发出去的 provider 请求数（= 用掉的机会数） */
  providerCalls: number;
  providerFailed: number;
  /** 回放已生成的那句（0 次调用） */
  replayed: number;
  /** 用规则台词回答的次数 */
  fallbackUsed: number;
  emitted: number;
}

export type FortuneTaleTransport = (req: AiRequest) => Promise<AiResult>;

/** 展示缓存的读写（生产 = `fortune-tale-repo`；测试注入内存实现） */
export interface FortuneTaleStore {
  read(t: FortuneTale): FortuneTaleRecord | null;
  write(t: FortuneTale, text?: string): void;
}

export const REPO_STORE: FortuneTaleStore = { read: readFortuneTale, write: writeFortuneTale };

export interface FortuneTaleRunnerOptions {
  /** 总开关（生产 = AI 可用 且 `FORTUNE_TALE` 没被关）。关 ⇒ 来了标记也只回规则台词 */
  enabled: boolean;
  reason?: string;
  transport?: FortuneTaleTransport;
  store?: FortuneTaleStore;
  timeoutMs?: number;
}

export interface FortuneTaleRunner {
  dispatch(world: WorldState, player: Player, req: FortuneTaleRequest): number;
  status(): FortuneTaleRunnerStatus;
  stop(): void;
}

export function createFortuneTaleRunner(opts: FortuneTaleRunnerOptions): FortuneTaleRunner {
  const enabled = opts.enabled === true;
  const reason = opts.reason ?? (enabled ? 'enabled' : 'disabled');
  const transport = opts.transport ?? ((req: AiRequest) => requestAi(req));
  const store = opts.store ?? REPO_STORE;
  const timeoutMs = Math.max(200, Math.trunc(opts.timeoutMs ?? FORTUNE_TALE_DEFAULT_TIMEOUT_MS));
  const stats: FortuneTaleRunnerStatus = {
    enabled, reason, stopped: !enabled, inFlight: 0, dispatched: 0, providerCalls: 0,
    providerFailed: 0, replayed: 0, fallbackUsed: 0, emitted: 0
  };
  /* 本进程里已经用掉机会的键（库写失败时的第二道闸：同一进程里绝不发第二次） */
  const spent = new Set<string>();

  function emit(req: FortuneTaleRequest, playerId: string, text: string, via: 'ai' | 'replay' | 'rule'): void {
    if (via === 'rule') stats.fallbackUsed++;
    if (via === 'replay') stats.replayed++;
    const items: GameEvent[] = [{
      t: 'say', text, loc: req.loc, speaker: req.npcName,
      actor: playerId, npcId: req.npcId, audience: 'self', presentation: true
    }];
    pushPresentationEvents(items, req.tick);
    stats.emitted++;
    domainLog('FORTUNE_TALE_REPLY', { npc: req.npcId, actor: playerId, key: req.key, via });
  }

  async function runOne(view: AiRequest['view'], tale: FortuneTale, req: FortuneTaleRequest, playerId: string): Promise<void> {
    let result: AiResult;
    try {
      result = await transport({ kind: 'npc_fortune_tale', view, budget: aiBudget('light', timeoutMs, 'off') });
    } catch (e) {
      stats.providerFailed++;
      domainLog('FORTUNE_TALE_RESULT', { npc: req.npcId, ok: false, reason: e instanceof Error ? e.message : 'transport_threw' });
      if (!stats.stopped) emit(req, playerId, req.ruleReply, 'rule');
      return;
    }
    if (stats.stopped) return;
    const text = result.ok ? sanitizeFortuneTale(result.text, req.ruleReply) : null;
    domainLog('FORTUNE_TALE_RESULT', {
      npc: req.npcId, ok: result.ok, accepted: text !== null,
      ...(result.ok ? { latencyMs: Math.round(result.latencyMs) } : { reason: result.error ?? 'provider_failed' })
    });
    if (!text) {
      if (!result.ok) stats.providerFailed++;
      emit(req, playerId, req.ruleReply, 'rule');
      return;
    }
    /* 生成成功：记进展示缓存（之后的听众回放它），再上屏 */
    store.write(tale, text);
    emit(req, playerId, text, 'ai');
  }

  return {
    dispatch(world: WorldState, player: Player, req: FortuneTaleRequest): number {
      const tale = world.fortuneTales?.[req.key];
      /* 关着 / 账不在了（理论上不会）⇒ 规则台词，0 次调用 */
      if (stats.stopped || !tale) { emit(req, player.id, req.ruleReply, 'rule'); return 0; }

      const rec = store.read(tale);
      if (rec?.text) { emit(req, player.id, rec.text, 'replay'); return 0; }
      /* 机会已经用掉（失败过 / 正在生成 / 本进程发过）⇒ 规则台词，不重试 */
      if (rec || spent.has(req.key)) { emit(req, player.id, req.ruleReply, 'rule'); return 0; }

      /* 视图在派发那一刻同步构造（异步段一个字节都不读世界） */
      const view = fortuneTaleViewOf(world, player, tale, req.ruleReply);
      if (!view) { emit(req, player.id, req.ruleReply, 'rule'); return 0; }

      /* ★ 先记「机会用掉了」再发 —— 于是无论成败、无论之后重启几次，这桩机缘都只会有这一次 */
      spent.add(req.key);
      store.write(tale);
      stats.dispatched++;
      stats.providerCalls++;
      stats.inFlight++;
      domainLog('FORTUNE_TALE_DISPATCH', { npc: req.npcId, actor: player.id, key: req.key });
      void runOne(view, tale, req, player.id).finally(() => { stats.inFlight--; });
      return 1;
    },
    status(): FortuneTaleRunnerStatus {
      return { ...stats };
    },
    stop(): void {
      stats.stopped = true;
    }
  };
}
