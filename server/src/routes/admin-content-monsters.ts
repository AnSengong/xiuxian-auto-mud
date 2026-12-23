/**
 * 后台「内容工坊」怪物编辑管理接口（草稿/发布/审计）。
 * 由 routes/admin.ts 在配置 ADMIN_TOKEN 时挂载；独立项目精简版的 app.ts 默认不注册 admin 路由。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { MonsterContentError } from '../domain/monster-content.ts';
import { monsterContentService } from '../game/monster-content-service.ts';
import { auditNote } from '../game/audit-log.ts';
import { ADMIN_CONTENT_MONSTERS_PAGE_HTML } from './admin-content-monsters-page.ts';

export function registerContentMonstersAdmin(app: FastifyInstance, authorized: (req: FastifyRequest) => boolean): void {
  app.get('/admin/content/monsters', async (_req, reply) => {
    reply.header('cache-control', 'no-store').type('text/html; charset=utf-8');
    return ADMIN_CONTENT_MONSTERS_PAGE_HTML;
  });
  const handle = (action: string, operation: (body: unknown) => unknown) => async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
    if (!authorized(req)) return reply.code(403).send({ ok: false, error: 'admin_forbidden' });
    try {
      const result = operation(req.body);
      if (['publish', 'rollback', 'draft', 'discard'].includes(action)) auditNote(req, { op: 'content_monsters_' + action });
      return { ok: true, result };
    } catch (error) {
      if (error instanceof MonsterContentError) return reply.code(error.status).send({ ok: false, error: error.code, details: error.details });
      throw error;
    }
  };
  app.get('/admin/content/monsters-data', handle('list', () => monsterContentService.list()));
  app.post('/admin/content/monsters-validate', { bodyLimit: 65536 }, handle('validate', body => monsterContentService.validate(body)));
  app.post('/admin/content/monsters-draft', { bodyLimit: 65536 }, handle('draft', body => monsterContentService.save(body)));
  app.post('/admin/content/monsters-publish', { bodyLimit: 2048 }, handle('publish', body => monsterContentService.publish(body)));
  app.post('/admin/content/monsters-rollback', { bodyLimit: 2048 }, handle('rollback', body => monsterContentService.rollback(body)));
  app.post('/admin/content/monsters-discard', { bodyLimit: 2048 }, handle('discard', body => monsterContentService.discard(body)));
}
