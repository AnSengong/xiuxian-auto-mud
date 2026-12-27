/**
 * 独立项目扩展路由：待领奖励、自由奇遇、AI 状态/配置（不含任何密钥明文）。
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { currentPlayer } from './auth.ts';
import { getDb } from '../db/driver.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { buildSnapshot } from '../game/runtime.ts';
import {
  requestFreeProposal, getPendingFreeEncounter, resolveFreeEncounter, discardFreeEncounter
} from '../game/free-encounter.ts';
import { listPendingRewards, claimPendingReward, discardPendingReward } from '../game/reward-service.ts';
import { setHostActivity, clearHostPauseIf } from '../game/host-runner.ts';
import {
  listScarceResources, bidScarceResource, resolveScarceContention
} from '../game/scarce-resources.ts';
import { listWorldChatMessages, postWorldChatMessage } from '../game/world-chat-service.ts';
import { dynamicMapDiagnostics, interactDynamicFeature } from '../game/dynamic-map-service.ts';
import {
  generateDynamicBranchInkArt,
  isDynamicImageGenConfigured,
  resolveDynamicBranchArtResponse
} from '../game/dynamic-map-art-service.ts';
import { aiSettingsView, saveAiSettings } from '../game/ai-settings.ts';
import {
  AI_PROXY, AI_NO_PROXY, AI_PROXY_SLOTS, AI_FALLBACK_MODEL, AI_SLOT_FAST_MODEL, AI_SLOT_NARRATIVE_MODEL, AI_SLOT_JUDGE_MODEL,
  AI_SLOT_FAST_ENDPOINT, AI_SLOT_NARRATIVE_ENDPOINT, AI_SLOT_JUDGE_ENDPOINT,
  AI_ENABLED, AI_MODEL
} from '../shared/config.ts';
import { AI_PERSONAL_DAY_LIMIT, AI_SHARED_DAY_LIMIT } from '../game/ai-budget.ts';
import { slotOfKind, slotModelOf } from '../game/ai-slots.ts';

function requirePlayer(req: FastifyRequest, reply: FastifyReply) {
  const p = currentPlayer(req);
  if (!p) { reply.code(401); return null; }
  return p;
}

function snapshotOf(playerId: string) {
  const fresh = loadPlayerById(playerId);
  return fresh ? buildSnapshot(fresh) : null;
}

export function registerExtensions(app: FastifyInstance): void {
  /* ---------------- 待领奖励 ---------------- */
  app.get('/pending-rewards', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, items: listPendingRewards(p.id) };
  });
  app.post('/pending-rewards/claim', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const id = Number((req.body as { id?: unknown } | undefined)?.id);
    if (!Number.isInteger(id) || id <= 0) { reply.code(400); return { ok: false, error: 'bad_id' }; }
    const r = claimPendingReward(p.id, id);
    return { ...r, ...(r.ok ? { snapshot: snapshotOf(p.id), items: listPendingRewards(p.id) } : {}) };
  });
  app.post('/pending-rewards/discard', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const id = Number((req.body as { id?: unknown } | undefined)?.id);
    if (!Number.isInteger(id) || id <= 0) { reply.code(400); return { ok: false, error: 'bad_id' }; }
    const r = discardPendingReward(p.id, id);
    return { ...r, ...(r.ok ? { items: listPendingRewards(p.id) } : {}) };
  });

  /* ---------------- 自由奇遇（受限提案） ---------------- */
  app.get('/free-encounter', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const pending = getPendingFreeEncounter(p.id);
    return { ok: true, pending };
  });
  app.post('/free-encounter/roll', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const r = await requestFreeProposal(p.id);
    return { ...r, ...(r.ok ? { pending: getPendingFreeEncounter(p.id) } : {}) };
  });
  app.post('/free-encounter/resolve', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const body = (req.body ?? {}) as { choiceId?: unknown; event_id?:unknown };
    const choiceId = typeof body.choiceId === 'string' ? body.choiceId : '';
    if (!choiceId) { reply.code(400); return { ok: false, error: 'bad_choice' }; }
    setHostActivity(p.id, 'ai_result');
    let r;
    try { r = await resolveFreeEncounter(p.id, choiceId, typeof body.event_id==='string' ? body.event_id : undefined); }
    finally { setHostActivity(p.id, null); }
    if (r.ok) clearHostPauseIf(p.id, 'free_encounter');
    return { ...r, ...(r.ok ? { snapshot: snapshotOf(p.id), pendingRewards: listPendingRewards(p.id) } : {}) };
  });
  app.post('/free-encounter/discard', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const id = (req.body as {event_id?:unknown})?.event_id;
    return { ok: discardFreeEncounter(p.id,typeof id==='string'?id:undefined,'discarded') };
  });

  /* ---------------- 多人稀缺资源竞争裁定 ---------------- */
  app.get('/scarce-resources', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, items: listScarceResources(p.id, { seedDefaults: true }) };
  });
  app.post('/scarce-resources/bid', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const resourceId = (req.body as { resource_id?: unknown } | undefined)?.resource_id;
    if (typeof resourceId !== 'string' || !resourceId.trim()) { reply.code(400); return { ok: false, error: 'bad_resource_id' }; }
    const r = bidScarceResource(p.id, resourceId.trim());
    return {
      ...r,
      items: listScarceResources(p.id),
      ...(r.ok ? { snapshot: snapshotOf(p.id), pendingRewards: listPendingRewards(p.id) } : {})
    };
  });
  app.post('/scarce-resources/resolve', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const resourceId = (req.body as { resource_id?: unknown } | undefined)?.resource_id;
    if (typeof resourceId !== 'string' || !resourceId.trim()) { reply.code(400); return { ok: false, error: 'bad_resource_id' }; }
    const r = resolveScarceContention(resourceId.trim());
    return { ...r, items: listScarceResources(p.id), snapshot: snapshotOf(p.id), pendingRewards: listPendingRewards(p.id) };
  });

  /* ---------------- 跨地点全服 / 同宗 / 世家传音频道 ---------------- */
  app.get('/world-chat', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const q = (req.query ?? {}) as { channel?: string; since?: string; limit?: string };
    const channel = typeof q.channel === 'string' && q.channel.trim() ? q.channel.trim() : 'world';
    const since = Number(q.since ?? 0) || 0;
    const limit = Number(q.limit ?? 40) || 40;
    const r = listWorldChatMessages(p.id, channel, since, limit);
    if (!r.ok) { reply.code(r.error === 'channel_forbidden' ? 403 : 400); return r; }
    return r;
  });
  app.post('/world-chat', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const body = (req.body ?? {}) as { channel?: unknown; text?: unknown };
    const channel = typeof body.channel === 'string' && body.channel.trim() ? body.channel.trim() : 'world';
    const text = typeof body.text === 'string' ? body.text : '';
    const r = postWorldChatMessage(p.id, channel, text);
    if (!r.ok) {
      reply.code(r.error === 'channel_forbidden' ? 403 : r.error === 'rate_limited' ? 429 : 400);
      return r;
    }
    return r;
  });

  /* ---------------- AI 模型/三槽位/预算 只读状态 ---------------- */
  app.get('/ai/status', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const row = getDb().prepare(
      `SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens,
              SUM(CASE WHEN fallback = 1 THEN 1 ELSE 0 END) AS fallback_calls
         FROM ai_usage WHERE at >= ?`
    ).get(start.getTime()) as Record<string, unknown> | undefined;
    return {
      ok: true,
      enabled: AI_ENABLED,
      currentModel: AI_MODEL,
      settings: aiSettingsView(),
      slots: {
        fast: { configured: AI_SLOT_FAST_MODEL !== '', model: slotModelOf('fast') || AI_MODEL, endpointOverride: AI_SLOT_FAST_ENDPOINT.trim() !== '' },
        narrative: { configured: AI_SLOT_NARRATIVE_MODEL !== '', model: slotModelOf('narrative') || AI_MODEL, endpointOverride: AI_SLOT_NARRATIVE_ENDPOINT.trim() !== '' },
        judge: { configured: AI_SLOT_JUDGE_MODEL !== '', model: slotModelOf('judge') || AI_MODEL, endpointOverride: AI_SLOT_JUDGE_ENDPOINT.trim() !== '' }
      },
      fallbackModel: AI_FALLBACK_MODEL || null,
      proxyEnabled: AI_PROXY.trim() !== '',
      proxySlots: AI_PROXY_SLOTS.trim() ? AI_PROXY_SLOTS.split(',').map(s => s.trim()).filter(Boolean) : [],
      noProxy: AI_NO_PROXY.split(',').map(s => s.trim()).filter(Boolean),
      usageToday: {
        calls: Number(row?.calls ?? 0),
        inputTokens: Number(row?.input_tokens ?? 0),
        outputTokens: Number(row?.output_tokens ?? 0),
        fallbackCalls: Number(row?.fallback_calls ?? 0)
      },
      budgets: { personalDayLimit: AI_PERSONAL_DAY_LIMIT, sharedDayLimit: AI_SHARED_DAY_LIMIT }
    };
  });

  /* 只允许既有 ai-settings 白名单键，Key 只写不读（掩码视图）。 */
  app.post('/ai/config', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const body = (req.body ?? {}) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) { reply.code(400); return { ok: false, error: 'bad_body' }; }
    const r = saveAiSettings(body as Record<string, unknown>);
    if (!r.ok) { reply.code(400); return r; }
    return { ok: true, applied: r.applied, cleared: r.cleared, settings: aiSettingsView() };
  });

  /* 供 UI 展示槽位默认映射（诊断用，不暴露密钥） */
  app.get('/ai/slots', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, slots: { note: '判定提案/分类走 judge，叙事走 narrative，其余走 fast', map: {
      free_encounter_proposal: slotOfKind('free_encounter_proposal'),
      free_encounter_result: slotOfKind('free_encounter_result'),
      dynamic_place_forge: slotOfKind('dynamic_place_forge'),
      event_polish: slotOfKind('event_polish')
    } } };
  });

  /* ---------------- 阶段六：动态长图诊断、水墨底图与深处奇物交互 ---------------- */
  app.get('/dynamic-map/status', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...dynamicMapDiagnostics(), imageAiConfigured: isDynamicImageGenConfigured() };
  });

  /* 浏览器 <img> 直连读取水墨意境卷轴（SVG 或已缓存 AI 位图），严格按 branchId 正则与已挂载表放行 */
  app.get('/dynamic-map/art/:branchId', async (req, reply) => {
    const branchId = String((req.params as { branchId?: unknown }).branchId ?? '').trim();
    const themeQ = String(((req.query ?? {}) as { theme?: unknown }).theme ?? '').trim();
    const themeMode: 'paper' | 'ink' = themeQ === 'ink' ? 'ink' : 'paper';
    const art = resolveDynamicBranchArtResponse(branchId, themeMode);
    if (!art.ok || !art.bytes || !art.contentType) {
      reply.code(art.error === 'bad_branch_id' ? 400 : 404);
      return { ok: false, error: art.error ?? 'art_not_found' };
    }
    reply.header('Cache-Control', art.source === 'ai_image' ? 'public, max-age=300' : 'no-cache');
    reply.type(art.contentType);
    return art.bytes;
  });

  app.post('/dynamic-map/art/:branchId/generate', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const branchId = String((req.params as { branchId?: unknown }).branchId ?? '').trim();
    const r = await generateDynamicBranchInkArt(branchId);
    if (!r.ok) {
      const code = r.error === 'branch_not_found' ? 404
        : r.error === 'already_generating' ? 409
          : (r.error === 'bad_branch_id' || r.error === 'image_ai_not_configured') ? 400
            : 502;
      reply.code(code);
      return { ...r, message: r.error === 'image_ai_not_configured' ? '当前未启用 AI 水墨文生图服务，继续使用定制水墨卷轴。' : '未能生成水墨底图，已保留内置水墨卷轴。' };
    }
    const message = r.upgraded ? '已为此新辟地界挥毫绘成 AI 水墨意境图。' : '此地已存有 AI 水墨意境图。';
    return { ...r, message, snapshot: snapshotOf(p.id) };
  });

  app.post('/dynamic-place/interact', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const r = interactDynamicFeature(p.id);
    if (!r.ok) {
      reply.code(r.error === 'in_battle' ? 409 : 400);
      return r;
    }
    return { ...r, snapshot: snapshotOf(p.id), pendingRewards: listPendingRewards(p.id) };
  });
}
