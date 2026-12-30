import { HOST_DAILY_AI_ENABLED, LLM_WORLD_ENGINE_ENABLED as engine } from '../shared/config.ts';
import { legacyFallback, MANUAL_TRIGGER_ACTIONS, slotDue, spendSlot, tickEventGauge, worldEventStatus, otherBreakpoint, setAspiration } from './llm-world-engine.ts';
import {
  buildDailyCandidates, createDailyAiMemory, maybeGenerateTravelNote,
  pickDailyHostAction, pickRuleCandidate, recordDailyStepFact, type DailyAiMemory
} from './host-daily-ai.ts';
/**
 * 前台托管调度器（独立项目新增）。
 * 不塞进 world-clock：独立模块按玩家策略推进；所有状态变更只通过现有 runAction 提交，
 * 不直接篡改 Player / WorldState。重大节点（奇遇/战斗/待领/委托/异常）立即暂停。
 */
import { loadPlayerById, savePlayer } from '../db/repositories/player-repo.ts';
import { markLifespanWarned, playerAgeViewOf, shouldPauseForLifespan } from '../domain/age-lifespan.ts';
import { runAction, buildSnapshot, world } from './runtime.ts';
import { aspirationChoiceFor, releaseInvalidProposal, getPendingFreeEncounter, requestFreeProposal, resolveFreeEncounter, discardFreeEncounter, proposing } from './free-encounter.ts';
import { listPendingRewards, claimPendingReward } from './reward-service.ts';
import { playerTraitsViewOf } from './player-traits-service.ts';
import { townGazetteForLocation } from './town-gazette-service.ts';
import { dynamicSectAtLocation, listDynamicSectsForPlayer, sectAffairForLocation } from './dynamic-sects-service.ts';
import { hiddenClanProbeHintAt, listVisibleHiddenClansForPlayer, visibleHiddenClanAtLocation } from './hidden-clans-service.ts';
import { listClanCampaignsForPlayer } from './clan-campaigns-service.ts';
import { livingNpcWorldViewOf } from './living-npc/index.ts';
import { autoPolicyOf, saveAutoPolicy } from '../db/repositories/llm-world-state-repo.ts';
import { evaluateAutoChoice, canAutoClaimReward, normalizeAutoPolicy } from '../domain/host-policy.ts';
import { isAiEnabled } from './ai-gateway.ts';
import { domainLog } from './domain-log.ts';
import { playerWeights } from '../domain/personality.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { EVENT_ARCHETYPES } from '../domain/data/event-archetypes.ts';
import { deriveStats } from '../domain/derive.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import type { ExitDir, Player } from '../domain/types.ts';

export type HostStrategy = 'travel' | 'explore' | 'cultivate';
export type HostVerbosity = 'verbose' | 'brief' | 'terse';

export interface HostConfig {
  strategy: HostStrategy;
  verbosity: HostVerbosity;
  path: string[];
  intervalMs: number;
  aiEncounterChance: number;
  /** 日常托管是否启用「规则+大模型」随机念头与途中手记。 */
  dailyAi: boolean;
}
export interface HostLog {
  id: number;
  tick: number;
  kind: 'fact' | 'break' | 'summary' | 'thought' | 'note';
  text: string;
  ruleFact?: string;
  eventIds?: number[];
  action?: string;
  ai?: boolean;
}
export interface HostState {
  config: HostConfig;
  running: boolean;
  paused: boolean;
  pauseReason?: string;
  routeIndex: number;
  steps: number;
  consecutiveErrors: number;
  lastError?: string;
  logs: HostLog[];
  timer?: ReturnType<typeof setInterval>;
  logSeq: number;
  /** 日常自主游历与途中手记的短期滚动记忆。 */
  dailyMemory: DailyAiMemory;
  /** 并发互斥：同一时刻只允许一个推进（避免慢 AI 期间定时器/手动单步重入）。 */
  inflight?: boolean;
  inflightStartedAt?: number;
  /** 当前等待语义：ai_proposal / ai_result / ai_daily；供 /host/status 与 UI 展示。 */
  activity?: string | null;
}
export interface HostStepResult {
  ok: boolean;
  action?: string;
  paused: boolean;
  pauseReason?: string;
  error?: string;
  waiting?: boolean;
  fallbackToFixedPool?: boolean;
  snapshot?: ReturnType<typeof buildSnapshot>;
  logs: HostLog[];
}

const STATES = new Map<string, HostState>();
const MANUAL_PROPOSAL_TASKS = new Map<string, Promise<void>>();
const DEFAULT_CONFIG: HostConfig = {
  strategy: 'travel',
  verbosity: 'brief',
  path: ['zhenzhong', 'guandao', 'shanlin'],
  intervalMs: 1500,
  aiEncounterChance: 0.2,
  dailyAi: HOST_DAILY_AI_ENABLED
};

function cloneConfig(c: HostConfig): HostConfig {
  return { ...c, path: [...c.path] };
}
function ensureState(playerId: string): HostState {
  let st = STATES.get(playerId);
  if (!st) {
    st = {
      config: cloneConfig(DEFAULT_CONFIG),
      running: false,
      paused: false,
      routeIndex: 0,
      steps: 0,
      consecutiveErrors: 0,
      logs: [],
      logSeq: 0,
      dailyMemory: createDailyAiMemory()
    };
    STATES.set(playerId, st);
  }
  return st;
}
function pushLog(st: HostState, kind: HostLog['kind'], text: string, extra: Partial<HostLog> = {}): HostLog {
  const entry: HostLog = { id: ++st.logSeq, tick: currentTick(), kind, text, ...extra };
  st.logs.push(entry);
  if (st.logs.length > 200) st.logs.splice(0, st.logs.length - 200);
  return entry;
}
function currentTick(): number {
  return world().tick;
}

function firstStepFrom(from: string, to: string): ExitDir | null {
  if (from === to) return null;
  const locs = LOCATIONS;
  if (!locs[from] || !locs[to]) return null;
  const seen = new Set<string>([from]);
  const queue: Array<{ loc: string; first: ExitDir }> = [];
  for (const [dir, dest] of Object.entries(locs[from]!.exits) as Array<[ExitDir, string | undefined]>) {
    if (!dest || !locs[dest] || seen.has(dest)) continue;
    if (dest === to) return dir;
    seen.add(dest);
    queue.push({ loc: dest, first: dir });
  }
  while (queue.length) {
    const cur = queue.shift()!;
    for (const [dir, dest] of Object.entries(locs[cur.loc]!.exits) as Array<[ExitDir, string | undefined]>) {
      if (!dest || !locs[dest] || seen.has(dest)) continue;
      if (dest === to) return cur.first;
      seen.add(dest);
      queue.push({ loc: dest, first: cur.first });
      void dir;
    }
  }
  return null;
}

export function detectBreakpoint(p: Player): string | null {
  if (getPendingFreeEncounter(p.id)) return 'free_encounter';
  return otherBreakpoint(p);
}

function displayTextFor(outcome: { events: Array<{ text?: string }>; error?: string }, verbosity: HostVerbosity): string {
  const raw = outcome.events.map(e => e.text ?? '').filter(Boolean).join(' ');
  const text = raw || (outcome.error ? `操作未成：${outcome.error}` : '（无新事件）');
  if (verbosity === 'verbose') return text;
  if (verbosity === 'brief') return text.length > 80 ? text.slice(0, 80) + '…' : text;
  return text.length > 24 ? text.slice(0, 24) + '…' : text;
}

function pause(st: HostState, reason: string): void {
  st.paused = true;
  st.running = false;
  st.pauseReason = reason;
  if (st.timer) { clearInterval(st.timer); st.timer = undefined; }
  pushLog(st, 'break', `托管暂停：${reason}`);
}

function clearTimer(st: HostState): void {
  if (st.timer) { clearInterval(st.timer); st.timer = undefined; }
}

export function setHostActivity(playerId: string, label: string | null): void {
  const st = ensureState(playerId);
  st.activity = label;
}

export async function hostStep(playerId: string): Promise<HostStepResult> {
  const st = ensureState(playerId);
  if (st.inflight || proposing(playerId) || st.activity === 'ai_result') {
    const p = loadPlayerById(playerId);
    return {
      ok: true, paused: st.paused, waiting: true,
      ...(st.pauseReason ? { pauseReason: st.pauseReason } : {}),
      logs: st.logs,
      ...(p ? { snapshot: buildSnapshot(p) } : {})
    };
  }
  st.inflight = true;
  st.inflightStartedAt = Date.now();
  try {
    return await hostStepCore(playerId, st);
  } finally {
    st.inflight = false;
    st.inflightStartedAt = undefined;
    st.activity = null;
  }
}

async function hostStepCore(playerId: string, st: HostState): Promise<HostStepResult> {
  let p = loadPlayerById(playerId);
  if (!p) return { ok: false, paused: true, pauseReason: 'player_not_found', error: 'player_not_found', logs: st.logs };
  /* 已有待决节点：直接停住，不由托管代玩家做决定。 */
  if(releaseInvalidProposal(p)) pushLog(st,'summary','人事已变，旧机缘已散。');
  if (shouldPauseForLifespan(p, world().day)) {
    const av = playerAgeViewOf(p, world().day);
    markLifespanWarned(p, world().day);
    savePlayer(p);
    pushLog(st, 'break', `寿元警示：现年 ${av.ageLabel}，寿元上限 ${av.lifespanMax} 岁（余 ${av.remainingYears} 年），请尽快破境或寻延寿灵丹。`);
    pause(st, 'lifespan_low');
    return { ok: true, paused: true, pauseReason: 'lifespan_low', logs: st.logs, snapshot: buildSnapshot(p) };
  }
  const bp = detectBreakpoint(p);
  if (bp) {
    const policy = autoPolicyOf(playerId);
    if (bp === 'pending_reward' && policy.allowSafeClaim) {
      const claimable = listPendingRewards(playerId).filter(r => canAutoClaimReward(r, policy));
      let claimedAny = false;
      for (const item of claimable) {
        const res = claimPendingReward(playerId, item.id);
        if (res.ok) {
          claimedAny = true;
          pushLog(st, 'summary', `已按授权自动领取普通待领物：${item.itemName} ×${item.quantity}`);
        } else if (res.error === 'bag_full') {
          pushLog(st, 'summary', `背包已满，停止自动领取：${item.itemName}`);
          break;
        }
      }
      if (claimedAny) {
        const afterClaim = loadPlayerById(playerId);
        if (afterClaim && !detectBreakpoint(afterClaim)) {
          st.steps++;
          st.consecutiveErrors = 0;
          st.paused = false; st.pauseReason = undefined;
          return { ok: true, paused: false, logs: st.logs, snapshot: buildSnapshot(afterClaim) };
        } else {
          if (!st.paused || st.pauseReason !== bp) pause(st, bp);
          return { ok: true, paused: true, pauseReason: bp, logs: st.logs, snapshot: buildSnapshot(afterClaim ?? p) };
        }
      } else {
        if (!st.paused || st.pauseReason !== bp) pause(st, bp);
        return { ok: true, paused: true, pauseReason: bp, logs: st.logs, snapshot: buildSnapshot(p) };
      }
    } else if (bp === 'free_encounter') {
      const pending = getPendingFreeEncounter(playerId);
      if (pending?.event_id && 'schema_version' in pending.proposal) {
        const decision = evaluateAutoChoice(pending.proposal.choices, pending.source?.mode, policy);
        if (decision.choiceId) {
          st.activity = 'ai_result';
          const settled = await resolveFreeEncounter(playerId, decision.choiceId, pending.event_id);
          st.activity = null;
          if (settled.ok) {
            st.steps++;
            st.consecutiveErrors = 0;
            st.paused = false; st.pauseReason = undefined;
            pushLog(st, 'summary', `已按授权自动处理（${decision.reason}）：${settled.ruleText}`);
            const freshAfter = loadPlayerById(playerId) ?? p;
            return { ok: true, paused: false, logs: st.logs, snapshot: buildSnapshot(freshAfter) };
          }
        }
      }
      if (!st.paused || st.pauseReason !== bp) pause(st, bp);
      return { ok: true, paused: true, pauseReason: bp, logs: st.logs, snapshot: buildSnapshot(p) };
    } else {
      if (!st.paused || st.pauseReason !== bp) pause(st, bp);
      return { ok: true, paused: true, pauseReason: bp, logs: st.logs, snapshot: buildSnapshot(p) };
    }
  }
  st.paused = false; st.pauseReason = undefined;

  const due = engine ? slotDue(playerId) : isAiEnabled() && st.config.strategy !== 'cultivate'
    && Math.random() < st.config.aiEncounterChance;
  if (due) {
    st.activity = 'ai_proposal';
    const roll = await requestFreeProposal(playerId);
    st.activity = null;
    const fresh = loadPlayerById(playerId);
    if (!fresh) return {ok:false,paused:true,error:'player_not_found',logs:st.logs};
    if (roll.ok) {
      st.steps++;
      st.consecutiveErrors = 0;
      pushLog(st,'fact',`奇遇「${roll.proposal.title}」等待拍板`,{ai:true});
      pause(st,'free_encounter');
      return {ok:true,paused:true,pauseReason:'free_encounter',logs:st.logs,snapshot:buildSnapshot(fresh)};
    }
    if (engine || roll.stale) {
      const existing = detectBreakpoint(fresh);
      const stale = roll.stale || fresh.loc !== p.loc || !!existing;
      if (stale && engine && !existing) spendSlot(playerId);
      const fallback = stale ? null : legacyFallback(playerId);
      const after = loadPlayerById(playerId) ?? fresh;
      st.steps++;
      st.lastError = roll.error.startsWith('schema:') ? roll.error :
        ['ai_disabled','invalid_json','timeout','stale_context','budget_exceeded'].includes(roll.error) ? roll.error : 'proposal_unavailable';
      domainLog('HOST_PROPOSAL_FALLBACK', { loc: p.loc, error: roll.error, stale, fallback: fallback ?? null });
      pushLog(st,'summary',stale ? '情势已变，本次提案作罢。' :
        fallback ? '途中遇见「'+fallback+'」。' : '四下无事，继续前行。');
      const reason = detectBreakpoint(after);
      if (reason) pause(st,reason);
      return {ok:true,paused:st.paused,pauseReason:st.pauseReason,logs:st.logs,snapshot:buildSnapshot(after),fallbackToFixedPool:!!fallback};
    }
    // 旧开关下仍继续普通规则动作，使用等待后重读的角色。
    p = fresh;
  }

  if (st.config.strategy === 'cultivate') {
    if (!Array.isArray(p.arts) || p.arts.length === 0) {
      pushLog(st, 'break', '尚未习得引气功法，闭关修炼已自动暂停（请先游历求缘或拜师学艺）。');
      pause(st, 'no_cultivation_art');
      return { ok: true, paused: true, pauseReason: 'no_cultivation_art', logs: st.logs, snapshot: buildSnapshot(p) };
    }
    if (p.cultNeed > 0 && p.cult >= p.cultNeed) {
      pushLog(st, 'break', `当前境界修为已圆满（${p.cult}/${p.cultNeed}），闭关修炼已自动暂停，请尝试破境。`);
      pause(st, 'cult_full');
      return { ok: true, paused: true, pauseReason: 'cult_full', logs: st.logs, snapshot: buildSnapshot(p) };
    }
  }

  const locBeforePick = p.loc;
  const picked = await pickDailyHostAction({
    player: p,
    world: world(),
    config: st.config,
    routeIndex: st.routeIndex,
    stepNo: st.steps + 1,
    memory: st.dailyMemory,
    firstStepFn: firstStepFrom,
    onAiStart: () => { st.activity = 'ai_daily'; },
    onAiEnd: () => { if (st.activity === 'ai_daily') st.activity = null; }
  });
  let action = picked.action;
  if (picked.source === 'ai') {
    const freshBeforeAct = loadPlayerById(playerId);
    if (!freshBeforeAct) return { ok: false, paused: true, pauseReason: 'player_not_found', error: 'player_not_found', logs: st.logs };
    const bpAfterAi = detectBreakpoint(freshBeforeAct);
    if (bpAfterAi) {
      if (!st.paused || st.pauseReason !== bpAfterAi) pause(st, bpAfterAi);
      return { ok: true, paused: true, pauseReason: bpAfterAi, logs: st.logs, snapshot: buildSnapshot(freshBeforeAct) };
    }
    p = freshBeforeAct;
    if (p.loc !== locBeforePick) {
      const safeCands = buildDailyCandidates(p, world(), st.config, st.routeIndex, st.steps + 1, st.dailyMemory, firstStepFrom);
      action = pickRuleCandidate(safeCands).action;
    } else if (picked.thought) {
      pushLog(st, 'thought', picked.thought, { ai: true, action: action.type });
    }
  }
  let outcome;
  try {
    const from = p.loc;
    outcome = runAction(p, action, engine ? actor => tickEventGauge(actor, action.type, actor.loc !== from) : undefined);
  } catch (e) {
    st.consecutiveErrors++;
    st.lastError = e instanceof Error ? e.message.slice(0, 120) : 'host_error';
    pushLog(st, 'summary', `托管异常（${st.consecutiveErrors}）：${st.lastError}`);
    if (st.consecutiveErrors >= 3) {
      pause(st, 'circuit_breaker');
      return { ok: false, paused: true, pauseReason: 'circuit_breaker', error: st.lastError, logs: st.logs };
    }
    return { ok: false, paused: false, error: st.lastError, logs: st.logs };
  }
  st.steps++;
  st.consecutiveErrors = outcome.ok ? 0 : st.consecutiveErrors + 1;
  if (!outcome.ok) st.lastError = outcome.error;
  const factLine = displayTextFor(outcome, st.config.verbosity);
  pushLog(st, 'fact', factLine, {
    action: action.type,
    ...(outcome.eventIds?.length ? { eventIds: outcome.eventIds } : {})
  });

  /* 到达目标后，下次选择探索；探索完成后推进目标点。 */
  const fresh = loadPlayerById(playerId);
  if (fresh && outcome.ok) {
    recordDailyStepFact(st.dailyMemory, st.steps, {
      tick: currentTick(),
      loc: fresh.loc,
      locName: LOCATIONS[fresh.loc]?.name ?? fresh.loc,
      action: action.type,
      text: displayTextFor(outcome, 'brief')
    }, action);
  }
  if (fresh && (st.config.strategy === 'travel')) {
    const route = st.config.path.length ? st.config.path : ['zhenzhong', 'guandao', 'shanlin'];
    const target = route[st.routeIndex % route.length];
    if (fresh.loc === target && (action.type === 'explore' || action.type === 'search')) st.routeIndex = (st.routeIndex + 1) % route.length;
  }
  if (st.consecutiveErrors >= 5) {
    pause(st, 'circuit_breaker');
    return { ok: false, paused: true, pauseReason: 'circuit_breaker', error: st.lastError, logs: st.logs, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
  }
  if (fresh) {
    const after = detectBreakpoint(fresh);
    if (after) {
      pause(st, after);
      return { ok: true, paused: true, pauseReason: after, action: action.type, logs: st.logs, snapshot: buildSnapshot(fresh) };
    }
    if (outcome.ok) {
      const note = await maybeGenerateTravelNote({
        player: fresh,
        world: world(),
        dailyAi: st.config.dailyAi,
        memory: st.dailyMemory,
        onAiStart: () => { st.activity = 'ai_daily'; },
        onAiEnd: () => { if (st.activity === 'ai_daily') st.activity = null; }
      });
      if (note.ok) {
        pushLog(st, 'note', note.text, { ai: true, ruleFact: note.ruleFact });
      }
    }
  }
  return { ok: outcome.ok, paused: false, ...(outcome.ok ? {} : { error: outcome.error }), action: action.type, logs: st.logs, ...(fresh ? { snapshot: buildSnapshot(fresh) } : {}) };
}

export function hostStart(playerId: string, patch?: Record<string, unknown>): { ok: boolean; status?: ReturnType<typeof hostStatus>; error?: string } {
  const st = ensureState(playerId);
  if (patch) {
    const cfg = hostConfigPatch(st.config, patch);
    if (typeof cfg === 'string') return { ok: false, error: cfg };
    st.config = cfg;
  }
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found' };
  const bp = detectBreakpoint(p);
  if (bp) {
    pause(st, bp);
    return { ok: true, status: hostStatus(playerId) };
  }
  st.paused = false; st.pauseReason = undefined; st.running = true; st.consecutiveErrors = 0;
  clearTimer(st);
  st.timer = setInterval(() => { if (st.running) void hostStep(playerId); }, st.config.intervalMs);
  st.timer.unref?.();
  pushLog(st, 'summary', `托管开始（策略=${st.config.strategy}，详略=${st.config.verbosity}）`);
  return { ok: true, status: hostStatus(playerId) };
}

export function hostPause(playerId: string): { ok: boolean; status: ReturnType<typeof hostStatus> } {
  const st = ensureState(playerId);
  clearTimer(st);
  st.running = false; st.paused = true; st.pauseReason = st.pauseReason ?? 'manual';
  pushLog(st, 'summary', '托管已暂停');
  return { ok: true, status: hostStatus(playerId) };
}

export function clearHostPauseIf(playerId: string, reason: string): void {
  const st = STATES.get(playerId);
  if (st && st.paused && st.pauseReason === reason) {
    st.paused = false;
    st.pauseReason = undefined;
  }
}

export function hostDiscardFree(playerId: string, eventId?:string): boolean {
  const st = ensureState(playerId);
  const ok = discardFreeEncounter(playerId,eventId,'discarded');
  if (ok && st.paused && st.pauseReason === 'free_encounter') { st.paused = false; st.pauseReason = undefined; }
  return ok;
}

function hostConfigPatch(cur: HostConfig, patch: Record<string, unknown>): HostConfig | string {
  const next = cloneConfig(cur);
  if (patch.strategy !== undefined) {
    if (!['travel', 'explore', 'cultivate'].includes(String(patch.strategy))) return 'bad_strategy';
    next.strategy = String(patch.strategy) as HostStrategy;
  }
  if (patch.verbosity !== undefined) {
    if (!['verbose', 'brief', 'terse'].includes(String(patch.verbosity))) return 'bad_verbosity';
    next.verbosity = String(patch.verbosity) as HostVerbosity;
  }
  if (patch.path !== undefined) {
    if (!Array.isArray(patch.path) || patch.path.length === 0 || patch.path.length > 20
      || !patch.path.every(x => typeof x === 'string' && x in LOCATIONS)) return 'bad_path';
    next.path = [...new Set(patch.path as string[])];
  }
  if (patch.intervalMs !== undefined) {
    const n = Number(patch.intervalMs);
    if (!Number.isFinite(n) || n < 200 || n > 10000) return 'bad_interval';
    next.intervalMs = Math.round(n);
  }
  if (patch.aiEncounterChance !== undefined) {
    const n = Number(patch.aiEncounterChance);
    if (!Number.isFinite(n) || n < 0 || n > 1) return 'bad_ai_chance';
    next.aiEncounterChance = n;
  }
  if (patch.dailyAi !== undefined) {
    if (typeof patch.dailyAi !== 'boolean') return 'bad_daily_ai';
    next.dailyAi = patch.dailyAi;
  }
  return next;
}

export function hostConfigure(playerId: string, patch: Record<string, unknown>): { ok: boolean; error?: string; status?: ReturnType<typeof hostStatus> } {
  const st = ensureState(playerId);
  const cfg = hostConfigPatch(st.config, patch);
  if (typeof cfg === 'string') return { ok: false, error: cfg };
  if (patch.aspiration !== undefined && !setAspiration(playerId,patch.aspiration)) return {ok:false,error:'bad_aspiration'};
  if (patch.autoPolicy !== undefined) {
    const nextPolicy = normalizeAutoPolicy(patch.autoPolicy, autoPolicyOf(playerId));
    if (!nextPolicy) return { ok: false, error: 'bad_auto_policy' };
    saveAutoPolicy(playerId, nextPolicy, world().tick);
  }
  st.config = cfg;
  if (st.running) {
    clearTimer(st);
    st.timer = setInterval(() => { if (st.running) void hostStep(playerId); }, st.config.intervalMs);
    st.timer.unref?.();
  }
  return { ok: true, status: hostStatus(playerId) };
}

function pendingPeopleOf(p: Player, proposal: NonNullable<ReturnType<typeof getPendingFreeEncounter>>['proposal']): string[] {
  const w = world();
  if ('schema_version' in proposal) {
    return proposal.involved_npcs.map(n => {
      if (n.kind === 'npc') return displayNameOf(w, p, n.id);
      const label = EVENT_ARCHETYPES.find(a => a.id === n.archetype_id)?.label ?? '路人';
      return n.name ? `${label} · ${n.name}` : label;
    });
  }
  return proposal.involved_npc_ids.map(id => displayNameOf(w, p, id));
}

export function hostStatus(playerId: string) {
  const st = ensureState(playerId);
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found' };
  const BREAKPOINT_REASONS = new Set(['free_encounter', 'encounter', 'battle', 'secret_realm', 'pending_reward', 'quest_offer', 'npc_offer']);
  if (st.paused && st.pauseReason && BREAKPOINT_REASONS.has(st.pauseReason) && !detectBreakpoint(p)) {
    st.paused = false;
    st.pauseReason = undefined;
  }
  const pendingFree = getPendingFreeEncounter(playerId);
  const autoPolicy = autoPolicyOf(playerId);
  const confirmReason = pendingFree && 'schema_version' in pendingFree.proposal
    ? (() => {
        const d = evaluateAutoChoice(pendingFree.proposal.choices, pendingFree.source?.mode, autoPolicy);
        return d.choiceId === null ? d.blockText : null;
      })()
    : pendingFree ? '旧版提案须本人确认。' : null;
  const pendingRewards = listPendingRewards(playerId);
  const offers = {
    offer: p.flags.offer ?? null,
    companionOffer: p.flags.pendingCompanionOffer ?? null,
    questOffers: (p.flags.questLog ?? []).filter(q => q.acceptedTick === undefined && q.settledTick === undefined && q.expiredTick === undefined && q.closedTick === undefined).map(q => ({ id: q.id, premise: q.premise, issuerNpcId: q.issuerNpcId, expiresAt: q.expiresAt }))
  };
  const battle = p.flags.battle ?? null;
  return {
    ok: true,
    status: st.running ? 'running' : st.paused ? 'paused' : 'idle',
    running: st.running,
    paused: st.paused,
    pauseReason: st.pauseReason ?? null,
    config: cloneConfig(st.config),
    autoPolicy,
    confirmReason,
    steps: st.steps,
    routeIndex: st.routeIndex,
    worldEngine: {...worldEventStatus(playerId,p),pendingSource:pendingFree?.source ?? null},
    inflight: st.inflight === true || proposing(playerId),
    activity: st.activity ?? null,
    waitingText: proposing(playerId) || st.activity === 'ai_proposal' ? 'AI 拟奇遇中…'
      : st.activity === 'ai_result' ? 'AI 推演中…'
        : st.activity === 'ai_daily' ? '心念流转中…'
          : st.inflight ? '托管推进中…' : null,
    lastError: st.lastError ?? null,
    logs: st.logs.slice(-50),
    snapshot: buildSnapshot(p),
    pendingFree: pendingFree ? { ...pendingFree.proposal, involvedPeople: pendingPeopleOf(p, pendingFree.proposal),
      aspirationChoice: aspirationChoiceFor(p, pendingFree.proposal),
      event_id:pendingFree.event_id, source:pendingFree.source, createdTick:pendingFree.createdTick } : null,
    pendingRewards,
    offers,
    battle,
    weights: playerWeights(p),
    fate: p.flags.fate ?? null,
    traitsView: playerTraitsViewOf(playerId),
    townGazette: townGazetteForLocation(p.loc),
    sectAffair: sectAffairForLocation(p.loc),
    localDynamicSect: dynamicSectAtLocation(p.loc, playerId),
    dynamicSects: listDynamicSectsForPlayer(playerId),
    localHiddenClan: visibleHiddenClanAtLocation(p.loc, playerId),
    hiddenClanProbe: hiddenClanProbeHintAt(playerId, p.loc),
    hiddenClans: listVisibleHiddenClansForPlayer(playerId),
    livingNpcWorld: livingNpcWorldViewOf(playerId),
    clanCampaigns: listClanCampaignsForPlayer(playerId),
    statuses: p.flags.statuses ?? [],
    dormant: p.flags.dormant ?? null,
    age: playerAgeViewOf(p, world().day),
    derived: deriveStats(p, world().tick)
  };
}

export function hostResetForTests(): void {
  for (const st of STATES.values()) clearTimer(st);
  STATES.clear();
  MANUAL_PROPOSAL_TASKS.clear();
}

/**
 * 手动动作满机缘后在后台异步发起世界奇遇提案（不阻塞 `/api/action` 返回）。
 * 与托管调度、手动 `/free-encounter/roll` 共享同一并发互斥与断点门禁；失败时静默回退固定池，绝不抛未捕获异常。
 */
export function maybeTriggerManualWorldEvent(playerId: string, actionType: string): boolean {
  if (!engine || !MANUAL_TRIGGER_ACTIONS.has(actionType)) return false;
  if (!slotDue(playerId)) return false;
  const st = ensureState(playerId);
  if (st.running || st.inflight || proposing(playerId) || MANUAL_PROPOSAL_TASKS.has(playerId)) return false;
  const p = loadPlayerById(playerId);
  if (!p || detectBreakpoint(p)) return false;

  const startLoc = p.loc;
  st.activity = 'ai_proposal';
  const task = (async () => {
    try {
      const roll = await requestFreeProposal(playerId);
      const fresh = loadPlayerById(playerId);
      if (!fresh) return;
      if (roll.ok) {
        pushLog(st, 'fact', `途中偶遇「${roll.proposal.title}」，等待拍板`, { ai: true });
        return;
      }
      const existing = detectBreakpoint(fresh);
      const stale = roll.stale || fresh.loc !== startLoc || !!existing;
      if (stale && !existing) {
        spendSlot(playerId);
        return;
      }
      if (!stale) {
        const fallback = legacyFallback(playerId);
        domainLog('MANUAL_PROPOSAL_FALLBACK', { loc: startLoc, error: roll.error, fallback: fallback ?? null });
        if (fallback) pushLog(st, 'summary', `途中遇见「${fallback}」。`);
      }
    } catch (e) {
      domainLog('MANUAL_PROPOSAL_ERROR', { loc: startLoc, error: e instanceof Error ? e.message.slice(0, 120) : 'unknown' });
    } finally {
      if (st.activity === 'ai_proposal') st.activity = null;
      MANUAL_PROPOSAL_TASKS.delete(playerId);
    }
  })();
  MANUAL_PROPOSAL_TASKS.set(playerId, task);
  return true;
}

/** 供验收脚本等待某角色当前后台手动奇遇提案落定。 */
export function waitManualWorldEvent(playerId: string): Promise<void> {
  return MANUAL_PROPOSAL_TASKS.get(playerId) ?? Promise.resolve();
}
