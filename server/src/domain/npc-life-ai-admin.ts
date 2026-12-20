/**
 * D-NPC-LIFE-AI-01 B2：管理页的只读视图（纯函数，读存档，不改任何东西）。
 * 只含 NPC 与 AI 段的信息，没有任何玩家数据；拒收稿原文只在这里出现。
 */
import type { WorldState } from './types.ts';
import { lifeAiCandidates, lifeAiDraftInputFor } from './npc-life-ai.ts';
import { LIFE_AI_FORBIDDEN_TERMS } from './data/npc-life-ai-forbidden.ts';
import { LIFE_AI_DEFAULTS, LIFE_AI_LIMITS_MAX, LIFE_AI_KEEP_PER_NPC, LIFE_AI_RETAIN_DAYS, containsForbidden, pendingLifeAiCount } from './npc-life-ai-store.ts';
import { lifeDayOf, lifeAiOpenArc, lifeAiProgressOf, lifeAuthorBusy } from './npc-life.ts';

export interface LifeAiAdminView {
  settings: { enabled: boolean; parallel: boolean; dailyGenerate: number; dailyBeats: number; cooldownDays: number };
  limits: { dailyGenerate: number; dailyBeats: number; cooldownDays: number; keepPerNpc: number; retainDays: number };
  defaults: { dailyGenerate: number; dailyBeats: number; cooldownDays: number };
  today: { day: number; started: number; pending: number };
  npcs: { id: string; name: string; scope: 'town' | 'sect'; sectId: string | null; enabled: boolean; openArc: boolean; /** 作者内容还没走完（明天仍有作者拍/在段中）：续写让路，暂不会发起 */ authorBusy: boolean; arcs: number }[];
  arcs: { npcId: string; name: string; arc: number; id: string; title: string; status: 'active' | 'withdrawn'; hidden: boolean;
    progress: number; createdDay: number; model: string; inputTokens: number | null; outputTokens: number | null;
    stage: string; end: string; beats: { rumor: string; line: string; place: string; scene: string; participants: string[] }[] }[];
  rejected: { at: number; day: number; npcId: string; name: string; reasons: string[]; detail: string[]; raw: string | null;
    model: string; inputTokens: number | null; outputTokens: number | null; latencyMs: number }[];
  tokens: { arcs: number; rejected: number; inputTotal: number; outputTotal: number; avgInput: number | null; avgOutput: number | null;
    unknown: number; avgLatencyMs: number | null };
  forbidden: readonly string[];
}

export function lifeAiAdminView(w: WorldState, nowMs: number): LifeAiAdminView {
  const ai = w.npcLife?.ai;
  const settings = ai?.settings ?? { enabled: false, npcs: {}, parallel: false, ...LIFE_AI_DEFAULTS };
  const today = lifeDayOf(nowMs);
  const nameOf = (id: string) => lifeAiDraftInputFor(id, [])?.name ?? id;
  const npcs = lifeAiCandidates().flatMap(id => {
    const i = lifeAiDraftInputFor(id, []);
    if (!i) return [];
    return [{ id, name: i.name, scope: i.scope, sectId: i.sectId ?? null, enabled: settings.npcs[id] === true,
      openArc: !!w.npcLife?.layer && lifeAiOpenArc(w, id), authorBusy: !w.npcLife?.layer || lifeAuthorBusy(w, id, today + 1), arcs: ai?.arcs[id]?.length ?? 0 }];
  });
  const arcs = Object.entries(ai?.arcs ?? {}).flatMap(([npcId, list]) => list.map(a => ({
    npcId, name: nameOf(npcId), arc: a.arc, id: a.id, title: a.title, status: a.status, hidden: containsForbidden(a),
    progress: lifeAiProgressOf(w, npcId, a.arc), createdDay: a.createdDay, model: a.model,
    inputTokens: a.inputTokens, outputTokens: a.outputTokens, stage: a.stage, end: a.end,
    beats: a.beats.map(b => ({ rumor: b.rumor, line: b.line, place: b.place, scene: b.scene, participants: b.participants })),
  }))).sort((x, y) => y.createdDay - x.createdDay || y.arc - x.arc);
  const log = [...(ai?.log ?? [])].sort((x, y) => y.at - x.at);
  const rejected = log.filter(r => !r.ok).map(r => ({ at: r.at, day: r.day, npcId: r.npcId, name: nameOf(r.npcId), reasons: r.reasons as string[],
    detail: r.detail, raw: r.raw, model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs }));
  // Token stats cover every model call the ledger remembers: accepted arcs and rejected drafts alike.
  const calls = [...arcs.map(a => ({ i: a.inputTokens, o: a.outputTokens })), ...rejected.map(r => ({ i: r.inputTokens, o: r.outputTokens }))];
  const known = calls.filter(c => c.i !== null && c.o !== null) as { i: number; o: number }[];
  const inputTotal = known.reduce((n, c) => n + c.i, 0), outputTotal = known.reduce((n, c) => n + c.o, 0);
  const latencies = log.map(r => r.latencyMs);
  return {
    settings: { enabled: settings.enabled, parallel: settings.parallel, dailyGenerate: settings.dailyGenerate, dailyBeats: settings.dailyBeats, cooldownDays: settings.cooldownDays },
    limits: { ...LIFE_AI_LIMITS_MAX, keepPerNpc: LIFE_AI_KEEP_PER_NPC, retainDays: LIFE_AI_RETAIN_DAYS },
    defaults: { ...LIFE_AI_DEFAULTS },
    today: { day: today, started: ai && ai.gen.day === today ? ai.gen.started : 0, pending: pendingLifeAiCount(w) },
    npcs, arcs, rejected,
    tokens: { arcs: arcs.length, rejected: rejected.length, inputTotal, outputTotal,
      avgInput: known.length ? Math.round(inputTotal / known.length) : null, avgOutput: known.length ? Math.round(outputTotal / known.length) : null,
      unknown: calls.length - known.length, avgLatencyMs: latencies.length ? Math.round(latencies.reduce((n, x) => n + x, 0) / latencies.length) : null },
    forbidden: LIFE_AI_FORBIDDEN_TERMS,
  };
}
