import {closePrivateWorlds} from './game/runtime.ts';
/**
 * Fastify 应用装配（独立项目精简版）。
 * 只挂：健康、身份、游戏核心、独立托管/防幻觉扩展路由与单页 HTML。
 * 被丢弃的 admin 内容编辑/多人/私服页面不再注册。
 */
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHealth } from './routes/health.ts';
import { registerAuth } from './routes/auth.ts';
import { registerGame } from './routes/game.ts';
import { registerExtensions } from './routes/extensions.ts';
import { registerHost } from './routes/host.ts';
import { CORS_ORIGINS, IS_PROD } from './shared/config.ts';
import { warmNpcIntent, npcIntentSemantic } from './game/npc-cn-intent/index.ts';
import { genReqId, registerAuditHooks } from './game/audit-log.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..', '..');
const WEB_INDEX = path.join(PROJECT_ROOT, 'web', 'dist', 'index.html');

export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    genReqId
  });
  /* 请求 id（X-Request-Id）+ 操作审计日志 + 5xx 上下文，见 game/audit-log.ts */
  registerAuditHooks(app);
  app.addHook('onReady', async () => { void warmNpcIntent(); });
  app.addHook('onClose', async () => { await closePrivateWorlds(); await npcIntentSemantic.close(); });

  /**
   * CORS（保留原 RC-04 口径）。
   */
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (!origin) return;

    const allowed = CORS_ORIGINS.length > 0 ? CORS_ORIGINS.includes(origin) : !IS_PROD;
    if (!allowed) return;

    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Access-Control-Allow-Headers', 'Content-Type, X-Token, X-Admin-Token');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    reply.header('Access-Control-Expose-Headers', 'X-Request-Id');
    reply.header('Vary', 'Origin');
  });

  app.options('*', async (_req, reply) => reply.code(204).send());

  /**
   * 单端口访问：同一服务同时暴露旧根路径与 `/api` 前缀。
   * 前端 `web/src/api/client.ts` 与用户验收均访问 `/api/...`。
   */
  const installCore = (target: FastifyInstance): void => {
    registerHealth(target);
    registerAuth(target);
    registerGame(target);
    registerExtensions(target);
    registerHost(target);
  };
  installCore(app);
  void app.register(async (api) => { installCore(api); }, { prefix: '/api' });

  /* 单页 HTML 与 Vite 构建产物（同源单端口 3100） */
  app.get('/', async (_req, reply) => {
    if (!fs.existsSync(WEB_INDEX)) {
      reply.type('text/html; charset=utf-8');
      return '<!doctype html><meta charset="utf-8"><title>仙途自衍</title><body><h1>仙途自衍服务端已就绪</h1><p>请先构建 web/dist/index.html。</p></body>';
    }
    reply.type('text/html; charset=utf-8');
    return fs.readFileSync(WEB_INDEX, 'utf8');
  });
  app.get('/assets/:file', async (req, reply) => {
    const file = (req.params as { file?: string }).file ?? '';
    if (!/^[A-Za-z0-9._-]+$/.test(file)) { reply.code(400); return { ok: false, error: 'bad_asset' }; }
    const full = path.join(PROJECT_ROOT, 'web', 'dist', 'assets', file);
    if (!fs.existsSync(full)) { reply.code(404); return { ok: false, error: 'not_found' }; }
    if (file.endsWith('.css')) reply.type('text/css; charset=utf-8');
    else if (file.endsWith('.js')) reply.type('text/javascript; charset=utf-8');
    else if (file.endsWith('.svg')) reply.type('image/svg+xml');
    else reply.type('application/octet-stream');
    return fs.readFileSync(full);
  });
  app.get('/favicon.ico', async (_req, reply) => { reply.code(204); return null; });

  /* 404 兜底：给出明确结构，避免前端拿到 HTML */
  app.setNotFoundHandler(async (req, reply) => {
    reply.code(404);
    return { ok: false, error: 'not_found', path: req.url };
  });

  return app;
}
