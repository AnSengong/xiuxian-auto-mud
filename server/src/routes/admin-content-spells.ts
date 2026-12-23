/**
 * 后台「内容工坊」法术/功法编辑管理接口（草稿/发布/审计）。
 * 由 routes/admin.ts 在配置 ADMIN_TOKEN 时挂载；独立项目精简版的 app.ts 默认不注册 admin 路由。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SpellContentError } from '../domain/spell-content.ts';
import { spellContentService } from '../game/spell-content-service.ts';
import { auditNote } from '../game/audit-log.ts';
import { ADMIN_CONTENT_SPELLS_PAGE_HTML } from './admin-content-spells-page.ts';

export function registerContentSpellsAdmin(app: FastifyInstance, authorized: (req: FastifyRequest) => boolean): void {
  app.get('/admin/content/spells', async (_req, reply) => {
    reply.header('cache-control', 'no-store').type('text/html; charset=utf-8');
    return ADMIN_CONTENT_SPELLS_PAGE_HTML;
  });
  const handle = (action: string, operation: (body: unknown) => unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
    if (!authorized(req)) return reply.code(403).send({ ok: false, error: 'admin_forbidden' });
    try {
      const result = operation(req.body);
      if (['publish', 'rollback', 'draft', 'discard'].includes(action)) auditNote(req, { op: 'content_spells_' + action });
      return { ok: true, result };
    } catch (error) {
      if (error instanceof SpellContentError) return reply.code(error.status).send({ ok: false, error: error.code, details: error.details });
      throw error;
    }
  };
  app.get('/admin/content/spells-data', handle('list', () => spellContentService.list()));
  app.post('/admin/content/spells-validate', { bodyLimit: 65536 }, handle('validate', body => spellContentService.validate(body)));
  app.post('/admin/content/spells-draft', { bodyLimit: 65536 }, handle('draft', body => spellContentService.save(body)));
  app.post('/admin/content/spells-publish', { bodyLimit: 2048 }, handle('publish', body => spellContentService.publish(body)));
  app.post('/admin/content/spells-rollback', { bodyLimit: 2048 }, handle('rollback', body => spellContentService.rollback(body)));
  app.post('/admin/content/spells-discard', { bodyLimit: 2048 }, handle('discard', body => spellContentService.discard(body)));
}
