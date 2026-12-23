import { openLetter, queryChronicle, traceChronicleFact, type ChronicleFilterKind } from '../db/repositories/llm-world-state-repo.ts';
/**
 * 托管调度器 REST 接口（独立项目）。所有回合仍由 runAction 规则结算。
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { currentPlayer } from './auth.ts';
import {
  hostStart, hostPause, hostStep, hostStatus, hostConfigure, hostDiscardFree
} from '../game/host-runner.ts';
import { buildReturnSummary, acknowledgeReturnSummary } from '../game/return-summary.ts';
import { listNpcBonds } from '../game/npc-bonds.ts';

function requirePlayer(req: FastifyRequest, reply: FastifyReply) {
  const p = currentPlayer(req);
  if (!p) { reply.code(401); return null; }
  return p;
}
function bodyObj(req: FastifyRequest): Record<string, unknown> {
  const b = req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? b as Record<string, unknown> : {};
}

export function registerHost(app: FastifyInstance): void {
  app.get('/host/status', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return hostStatus(p.id);
  });
  app.post('/host/start', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const body = bodyObj(req);
    const r = hostStart(p.id, Object.keys(body).length ? body : undefined);
    if (!r.ok) reply.code(400);
    return r;
  });
  app.post('/host/pause', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return hostPause(p.id);
  });
  app.post('/host/step', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return await hostStep(p.id);
  });
  app.patch('/host/config', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const r = hostConfigure(p.id, bodyObj(req));
    if (!r.ok) reply.code(400);
    return r;
  });
  /* 放弃当前自由奇遇提案（仅丢弃待决卡，不结算、不发奖） */
  app.post('/host/free-encounter/discard', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const id = bodyObj(req).event_id;
    return { ok: hostDiscardFree(p.id,typeof id==='string'?id:undefined) };
  });
  app.post('/host/letter/open', async (req,reply)=>{
    const p=requirePlayer(req,reply); if(!p) return {ok:false,error:'no_session'};
    const id = bodyObj(req).id;
    return {ok:typeof id==='string' && openLetter(p.id,id)};
  });
  app.get('/host/chronicle', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const q = (req.query ?? {}) as Record<string, unknown>;
    const kind = typeof q.kind === 'string' && ['all', 'letter', 'decision', 'reunion', 'scarce', 'missed'].includes(q.kind)
      ? q.kind as ChronicleFilterKind : 'all';
    const person = typeof q.person === 'string' && q.person.trim() ? q.person.trim() : undefined;
    const fromDay = q.fromDay !== undefined && q.fromDay !== '' && Number.isFinite(Number(q.fromDay)) ? Number(q.fromDay) : undefined;
    const toDay = q.toDay !== undefined && q.toDay !== '' && Number.isFinite(Number(q.toDay)) ? Number(q.toDay) : undefined;
    const limit = q.limit !== undefined && q.limit !== '' && Number.isFinite(Number(q.limit)) ? Number(q.limit) : 40;
    return { ok: true, ...queryChronicle(p.id, { kind, person, fromDay, toDay, limit }) };
  });
  app.get('/host/chronicle/:entryId/fact', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const entryId = String((req.params as { entryId?: unknown }).entryId ?? '').trim();
    if (!entryId) { reply.code(400); return { ok: false, error: 'bad_entry_id' }; }
    const traced = traceChronicleFact(p.id, entryId);
    if (!traced) { reply.code(404); return { ok: false, error: 'not_found' }; }
    return { ok: true, ...traced };
  });
  app.get('/host/return-summary', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    const summary = buildReturnSummary(p.id);
    if (!summary) { reply.code(404); return { ok: false, error: 'player_not_found' }; }
    return { ok: true, ...summary };
  });
  app.post('/host/return-summary/ack', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, ...acknowledgeReturnSummary(p.id) };
  });
  app.get('/host/bonds', async (req, reply) => {
    const p = requirePlayer(req, reply); if (!p) return { ok: false, error: 'no_session' };
    return { ok: true, bonds: listNpcBonds(p.id) };
  });
}
