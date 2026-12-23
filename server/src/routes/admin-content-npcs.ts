/**
 * 后台「内容工坊」NPC 编辑管理接口（草稿/发布/审计）。
 * 由 routes/admin.ts 在配置 ADMIN_TOKEN 时挂载；独立项目精简版的 app.ts 默认不注册 admin 路由。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { NpcContentError } from '../domain/npc-content.ts';
import { npcContentService } from '../game/npc-content-service.ts';
import { auditNote } from '../game/audit-log.ts';
import { ADMIN_CONTENT_NPCS_PAGE_HTML } from './admin-content-npcs-page.ts';

export function registerContentNpcsAdmin(app: FastifyInstance, authorized: (req: FastifyRequest) => boolean): void {
  app.get('/admin/content/npcs', async (_req, reply) => {
    reply.header('cache-control', 'no-store').type('text/html; charset=utf-8');
    return ADMIN_CONTENT_NPCS_PAGE_HTML;
  });
  const handle = (action: string, operation: (body: unknown) => unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
    if (!authorized(req)) return reply.code(403).send({ ok: false, error: 'admin_forbidden' });
    try {
      const result = operation(req.body);
      if (['publish', 'rollback', 'draft', 'discard'].includes(action)) auditNote(req, { op: 'content_npcs_' + action });
      return { ok: true, result };
    } catch (error) {
      if (error instanceof NpcContentError) return reply.code(error.status).send({ ok: false, error: error.code, details: error.details });
      throw error;
    }
  };
  app.get('/admin/content/npcs-data', handle('list', () => npcContentService.list()));
  app.post('/admin/content/npcs-validate', { bodyLimit: 65536 }, handle('validate', body => npcContentService.validate(body)));
  app.post('/admin/content/npcs-draft', { bodyLimit: 65536 }, handle('draft', body => npcContentService.save(body)));
  app.post('/admin/content/npcs-publish', { bodyLimit: 2048 }, handle('publish', body => npcContentService.publish(body)));
  app.post('/admin/content/npcs-rollback', { bodyLimit: 2048 }, handle('rollback', body => npcContentService.rollback(body)));
  app.post('/admin/content/npcs-discard', { bodyLimit: 2048 }, handle('discard', body => npcContentService.discard(body)));
}
