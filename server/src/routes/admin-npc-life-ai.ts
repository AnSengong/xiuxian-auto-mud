/**
 * D-NPC-LIFE-AI-01 B2：NPC 生活自动续写管理页的端点。
 * 与其他管理端点同一道令牌门（由 admin.ts 传入 `authorized`），页面本体不含任何数据。
 * 写操作只有三个：改设置、撤回一段、手动触发一次生成；都不碰数值/物品/关系。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ADMIN_TOKEN } from '../shared/config.ts';
import { auditNote } from '../game/audit-log.ts';
import { lifeAiAdminView, lifeAiAdminUpdate, lifeAiAdminWithdraw, lifeAiAdminGenerate } from '../game/runtime.ts';
import { lifeAiCandidates } from '../domain/npc-life-ai.ts';
import { LIFE_AI_LIMITS_MAX, type LifeAiSettings } from '../domain/npc-life-ai-store.ts';
import { NPC_LIFE_AI_ADMIN_PAGE_HTML } from './admin-npc-life-ai-page.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** 严格校验设置补丁：未知键、越界数字、不在名单里的 NPC 一律拒绝，不静默回落默认值。 */
export function parseLifeAiAdminPatch(body: unknown): { ok: true; patch: Partial<LifeAiSettings> } | { ok: false; field: string } {
  if (!isObj(body)) return { ok: false, field: 'body' };
  const patch: Partial<LifeAiSettings> = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'enabled' || k === 'parallel') { if (typeof v !== 'boolean') return { ok: false, field: k }; patch[k] = v; }
    else if (k === 'dailyGenerate' || k === 'dailyBeats' || k === 'cooldownDays') {
      if (!Number.isSafeInteger(v) || (v as number) < 0 || (v as number) > LIFE_AI_LIMITS_MAX[k]) return { ok: false, field: k };
      patch[k] = v as number;
    } else if (k === 'npcs') {
      if (!isObj(v)) return { ok: false, field: k };
      const known = new Set(lifeAiCandidates());
      const npcs: Record<string, true> = {};
      for (const [id, on] of Object.entries(v)) {
        if (!known.has(id) || typeof on !== 'boolean') return { ok: false, field: `npcs.${id}` };
        if (on) npcs[id] = true;
      }
      patch.npcs = npcs;
    } else return { ok: false, field: k };
  }
  return { ok: true, patch };
}

export function registerNpcLifeAiAdmin(app: FastifyInstance, authorized: (req: FastifyRequest) => boolean): void {
  const deny = (reply: FastifyReply) => { reply.code(403); return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' }; };

  /** 页面本体：自包含 HTML，不含任何数据；没令牌它什么都读不到。 */
  app.get('/admin/npc-life-ai', async (_req, reply) => {
    reply.type('text/html; charset=utf-8');
    reply.header('cache-control', 'no-store');
    return NPC_LIFE_AI_ADMIN_PAGE_HTML;
  });

  app.get('/admin/npc-life-ai-data', async (req, reply) => {
    if (!authorized(req)) return deny(reply);
    return { ok: true, ...lifeAiAdminView() };
  });

  app.post('/admin/npc-life-ai-settings', async (req, reply) => {
    if (!authorized(req)) return deny(reply);
    const r = parseLifeAiAdminPatch(req.body);
    if (!r.ok) { reply.code(400); return { ok: false, error: 'bad_field', field: r.field }; }
    auditNote(req, { op: 'npc_life_ai_settings', fieldNames: Object.keys(r.patch).slice(0, 8) });
    return { ok: true, ...lifeAiAdminUpdate(r.patch) };
  });

  app.post('/admin/npc-life-ai-withdraw', async (req, reply) => {
    if (!authorized(req)) return deny(reply);
    const b = req.body;
    if (!isObj(b) || typeof b.npcId !== 'string' || !Number.isSafeInteger(b.arc)) { reply.code(400); return { ok: false, error: 'bad_body' }; }
    auditNote(req, { op: 'npc_life_ai_withdraw', npc: b.npcId, arc: b.arc });
    if (!lifeAiAdminWithdraw(b.npcId, b.arc as number)) { reply.code(404); return { ok: false, error: 'arc_not_found_or_withdrawn' }; }
    return { ok: true, ...lifeAiAdminView() };
  });

  app.post('/admin/npc-life-ai-generate', async (req, reply) => {
    if (!authorized(req)) return deny(reply);
    const b = req.body;
    if (!isObj(b) || typeof b.npcId !== 'string' || !lifeAiCandidates().includes(b.npcId)) { reply.code(400); return { ok: false, error: 'bad_body' }; }
    auditNote(req, { op: 'npc_life_ai_generate', npc: b.npcId });
    const started = lifeAiAdminGenerate(b.npcId);
    return { ok: true, started, hint: started ? '已发起，约十秒后刷新查看' : '没有发起：总开关/该 NPC 未开启、AI 不可用、日额度满、网关忙、有未完成的段或作者内容正占用', ...lifeAiAdminView() };
  });
}
