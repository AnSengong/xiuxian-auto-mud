/**
 * D-NPC-LIFE-AI-01（NPC-LIFE-AI-GEN-01 B1）：NPC 生活小事的后台续写调度器。
 *
 * 一次 `dispatch(world)` 只做同步的「挑人 + 起请求」，请求本身带外执行，**永不阻塞世界或玩家**：
 *   ① 同步段：读世界、挑出今天该写的人、冻结白名单载荷、把当天已发起次数记进账；
 *   ② 异步段：只拿冻结好的载荷，不读世界；回来后经校验器，结果（通过的稿或拒收的稿）只放进待落账队列；
 *   ③ 落账发生在下一次同步结算（`settleLifeLayer` 开头），那里会重验一切可能变过的东西。
 *
 * 不在这里：写存档、推进拍子、决定谁能看到（那些都在 domain 层，由规则做）。
 * 总开关关、AI 关、没人参与、当日额度用完 ⇒ 第 0 行就返回 0：不请求、不记账、不碰世界。
 * 失败/超时/拒收 ⇒ 什么都不写（只留一条管理页可见的日志），NPC 照作者内容与规则生活；零重试。
 */
import type { WorldState } from '../domain/types.ts';
import type { AiRequest, AiResult } from './ai-gateway.ts';
import { draw } from '../domain/lod.ts';
import { markMetaChanged } from '../domain/persistence-change.ts';
import { lifeDayOf, lifeAuthorBusy, lifeAiOpenArc, lifeAiLastFinishedDay, lifeAiContextFor } from '../domain/npc-life.ts';
import { lifeAiDraftInputFor, lifeAiViewOf, validateLifeAiArc, parseLifeAiText, knownNpcNames } from '../domain/npc-life-ai.ts';
import { enqueueLifeAi, pendingLifeAiCount } from '../domain/npc-life-ai-store.ts';
import { NPC_LIFE_AI_MODEL, NPC_LIFE_AI_TIMEOUT_MS, NPC_LIFE_AI_MAX_OUTPUT_TOKENS } from '../shared/npc-life-ai-config.ts';

/** 同一个人同一现实日最多发起几次（含失败后的再试），防止一个人把当日额度烧光。 */
export const LIFE_AI_PER_NPC_DAILY_ATTEMPTS = 2;
/** 同步扫描的最小间隔：世界每拍都会走到这里，没必要每拍都重算一遍。 */
export const LIFE_AI_SCAN_EVERY_MS = 30_000;

export interface LifeAiRunnerDeps {
  request: (req: AiRequest) => Promise<AiResult>;
  now: () => number;
  /** 生产 = `isAiEnabled()`；AI 关闭时整条链路静默。 */
  enabled: () => boolean;
  /** 网关已有在途请求（聊天/补判/认知）时返回 true：续写让路，下一轮扫描再试。 */
  gatewayBusy?: () => boolean;
}
export interface LifeAiRunner {
  /** 返回本次新发起的请求数。 */
  /** `only`：管理页「立即生成」——只处理这一人，跳过扫描间隔/冷却/每人每日次数；其余门槛（总开关、日额度、网关让路、作者优先、未完成段）不变。 */
  dispatch(w: WorldState, only?: string): number;
  inFlight(): number;
}

export function createLifeAiRunner(deps: LifeAiRunnerDeps): LifeAiRunner {
  const inflight = new Set<string>();
  let lastScan = 0;
  return {
    inFlight: () => inflight.size,
    dispatch(w, only) {
      const ai = w.npcLife?.ai;
      if (!ai?.settings.enabled || !w.npcLife?.layer || !deps.enabled()) return 0;
      const nowMs = deps.now(), today = lifeDayOf(nowMs);
      if (ai.gen.day !== today) { ai.gen = { day: today, started: 0, byNpc: {} }; markMetaChanged(w, 'npcLife'); }
      if (ai.gen.started >= ai.settings.dailyGenerate) return 0;
      // 玩家聊天与补判永远优先：网关有任何在途请求、或自己还有一条在飞，就不占槽位（不消耗扫描间隔）。
      if (inflight.size > 0 || deps.gatewayBusy?.()) return 0;
      if (!only && nowMs - lastScan < LIFE_AI_SCAN_EVERY_MS && nowMs >= lastScan) return 0;
      if (!only) lastScan = nowMs;
      const picks = Object.keys(ai.settings.npcs).filter(id => !only || id === only).filter(id => {
        const npc = w.npc[id];
        if (!npc || npc.departed || !lifeAiDraftInputFor(id, [])) return false;
        if (inflight.has(id) || pendingLifeAiCount(w, id) > 0) return false;
        if (!only && (ai.gen.byNpc[id] ?? 0) >= LIFE_AI_PER_NPC_DAILY_ATTEMPTS) return false;
        if (lifeAiOpenArc(w, id)) return false;
        const last = lifeAiLastFinishedDay(w, id);
        if (!only && last !== undefined && today - last < ai.settings.cooldownDays) return false;
        // Judge the author gap as of tomorrow: an arc committed today starts advancing on the next real day.
        // Parallel mode (settings.parallel) does not wait for the author script at all.
        return ai.settings.parallel || !lifeAuthorBusy(w, id, today + 1);
      }).map(id => ({ id, r: draw(w, 'world-event', id, today, 'life-ai-pick') }))
        .sort((a, b) => a.r - b.r || (a.id < b.id ? -1 : 1))
        .slice(0, Math.min(1, ai.settings.dailyGenerate - ai.gen.started));
      if (!picks.length) return 0;
      const knownNames = knownNpcNames(w);
      let started = 0;
      for (const { id } of picks) {
        const context = lifeAiContextFor(w, id);
        const input = context && lifeAiDraftInputFor(id, context.recaps);
        if (!context || !input) continue;
        const view = lifeAiViewOf(input);
        ai.gen.started++; ai.gen.byNpc[id] = (ai.gen.byNpc[id] ?? 0) + 1; started++;
        inflight.add(id);
        const base = { npcId: id, day: today, at: nowMs };
        const done = (r: AiResult | null, error?: string) => {
          const meta = { ...base, model: r?.model || NPC_LIFE_AI_MODEL, inputTokens: r?.inputTokens ?? null,
            outputTokens: r?.outputTokens ?? null, latencyMs: Math.max(0, Math.round(r?.latencyMs ?? 0)) };
          if (!r || !r.ok) { enqueueLifeAi(w, { kind: 'reject', ...meta, reasons: [], detail: ['call_failed:' + (error ?? r?.error ?? 'unknown')], raw: null }); return; }
          const v = validateLifeAiArc(parseLifeAiText(r.text, r.json), { input, knownNames, recentTexts: context.texts });
          if (v.ok) enqueueLifeAi(w, { kind: 'draft', ...meta, arc: v.arc });
          else enqueueLifeAi(w, { kind: 'reject', ...meta, reasons: v.reasons, detail: v.detail, raw: (r.text ?? '').slice(0, 6000) || null });
        };
        // Background, shared, retry-free, thinking off. The continuation never reads the world.
        void Promise.resolve().then(() => deps.request({
          kind: 'npc_life_ai_arc', view, accounting: { scope: 'shared' },
          budget: { maxModelCalls: 1, timeoutMs: NPC_LIFE_AI_TIMEOUT_MS, profile: 'light', reasoning: 'off', maxRetries: 0,
            maxOutputTokens: NPC_LIFE_AI_MAX_OUTPUT_TOKENS },
        })).then(r => done(r), e => done(null, e instanceof Error ? e.message.slice(0, 80) : 'exception'))
          .finally(() => { inflight.delete(id); });
      }
      if (started) markMetaChanged(w, 'npcLife');
      return started;
    },
  };
}
