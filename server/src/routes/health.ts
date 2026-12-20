/**
 * 健康检查 —— M0 验收项。
 * GET /health → { ok, uptime, version, db }
 *
 * 注意：ok 的语义是"服务能对外提供完整能力"，所以数据库不通时 ok=false，
 * 而不是"进程活着就返 200"。否则健康检查会变成假绿。
 */
import type { FastifyInstance } from 'fastify';
import { VERSION } from '../shared/config.ts';
import { pingDb, DB_FILE } from '../db/driver.ts';

export function registerHealth(app: FastifyInstance): void {
  app.get('/health', async () => {
    const dbOk = pingDb();
    return {
      ok: dbOk,
      uptime: Math.round(process.uptime()),
      version: VERSION,
      db: dbOk ? 'ok' : 'error',
      dbFile: DB_FILE,
      node: process.version,
      ts: Date.now()
    };
  });
}
