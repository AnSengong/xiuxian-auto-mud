/**
 * 操作审计日志 —— 回答「某个玩家/管理员在什么时候做了什么、结果如何」。
 *
 * 补 domain-log 的缺口（原来只覆盖 move/talk/say，失败动作、登录、管理端写操作都没有留痕）：
 *
 *   ACTION     POST /action   每个玩家动作一条（成功/失败/被拒都记）
 *   CHAT       POST /chat     附近聊天
 *   AUTH       /auth/*        游客进入 / 注册 / 登录（含失败）/ 绑定邮箱
 *   CHARACTER  /character/*   掷命 / 改名
 *   ADMIN      /admin/*       管理端访问（含 403 令牌错误）与写操作
 *   HTTP_ERROR 任意路由 5xx   带请求 id、玩家 id、动作类型
 *
 * 每条都有 rid（= 响应头 X-Request-Id）：玩家反馈问题时让前端报这个 id 即可 grep；
 * 同一请求派发的 AI 任务日志也带同一个 rid（见 request-context.ts）。
 *
 * 纪律：
 *   - 不记自由文本内容（只记长度）、不记密码 / token / 完整邮箱（邮箱只留掩码）；
 *   - 字段名避开 domain-log 的敏感词判据（token/key/auth/header/cookie/secret/password）；
 *   - 记日志失败绝不影响请求。
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { domainLog } from './domain-log.ts';
import { requestContext } from './request-context.ts';

type Fields = Record<string, unknown>;

const notes = new WeakMap<FastifyRequest, Fields>();

/** 路由往本次请求的审计记录里补字段（actor / 结果 / 事件 id 等），后写覆盖先写 */
export function auditNote(req: FastifyRequest, fields: Fields): void {
  notes.set(req, { ...(notes.get(req) ?? {}), ...fields });
}

/** a***@example.com —— 够对号、不泄露 */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at < 1) return '***';
  return email.slice(0, 1) + '***' + email.slice(at);
}

const cap = (s: string, n: number): string => (s.length > n ? s.slice(0, n) + '…' : s);

/** 请求体里允许进日志的短标量字段（文本只记长度） */
const BODY_SCALARS = ['id', 'name', 'dir', 'targetId', 'targetType', 'battleId', 'turn'] as const;
/** 嵌套请求（tournament / causal / clinic / creation / publication / notice）只取这些闭集字段 */
const SUB_KEYS = ['kind', 'type', 'op', 'mode', 'slot', 'family', 'target', 'item', 'id', 'action', 'choice'] as const;

function subOf(v: unknown): Fields | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Fields = {};
  for (const k of SUB_KEYS) {
    const x = (v as Record<string, unknown>)[k];
    if (typeof x === 'string') out[k] = cap(x, 40);
    else if (typeof x === 'number' || typeof x === 'boolean') out[k] = x;
  }
  return Object.keys(out).length ? out : undefined;
}

function briefOfBody(body: unknown): Fields {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  const b = body as Record<string, unknown>;
  const out: Fields = {};
  if (typeof b.type === 'string') out.act = cap(b.type, 40);
  for (const k of BODY_SCALARS) {
    const v = b[k];
    if (typeof v === 'string') out[k] = cap(v, 40);
    else if (typeof v === 'number') out[k] = v;
  }
  if (typeof b.text === 'string') out.textLen = b.text.length;
  for (const k of ['tournament', 'causal', 'clinic', 'creation', 'publication', 'notice'] as const) {
    const s = subOf(b[k]);
    if (s) out[k] = s;
  }
  return out;
}

function kindOf(method: string, url: string): string | null {
  if (url === '/action' && method === 'POST') return 'ACTION';
  if (url === '/chat' && method === 'POST') return 'CHAT';
  if (url.startsWith('/auth/') && method === 'POST') return 'AUTH';
  if (url.startsWith('/character/') && method === 'POST') return 'CHARACTER';
  if (url.startsWith('/admin/')) return 'ADMIN';
  return null;
}

function pathOf(req: FastifyRequest): string {
  const u = req.routeOptions?.url ?? req.url;
  const q = u.indexOf('?');
  return q < 0 ? u : u.slice(0, q);
}

function ipFields(req: FastifyRequest): Fields {
  const xff = req.headers['x-forwarded-for'];
  return {
    ip: req.ip,
    ...(typeof xff === 'string' && xff ? { xff: cap(xff, 100) } : {})
  };
}

function errOf(payload: unknown): string | undefined {
  if (typeof payload !== 'string' || payload.length > 4000 || payload[0] !== '{') return undefined;
  try {
    const j = JSON.parse(payload) as { error?: unknown; message?: unknown };
    if (typeof j.error === 'string') return cap(j.error, 60);
    if (typeof j.message === 'string') return cap(j.message, 60);
  } catch { /* 非 JSON 不管 */ }
  return undefined;
}

/** 装配：请求 id 头 + 请求上下文 + 审计钩子 + 5xx 错误处理。由 app.ts 调用一次。 */
export function registerAuditHooks(app: FastifyInstance): void {
  app.addHook('onRequest', (req, reply, done) => {
    reply.header('x-request-id', req.id);
    requestContext.run({ rid: req.id }, done);
  });

  app.addHook('onSend', async (req, reply, payload) => {
    try {
      const url = pathOf(req);
      const kind = kindOf(req.method, url);
      if (!kind) return payload;
      const note = notes.get(req) ?? {};
      const status = reply.statusCode;
      const fail = status >= 400 || note.ok === false;
      const err = (note.err as string | undefined) ?? (status >= 400 ? errOf(payload) : undefined);
      domainLog(kind, {
        ...ipFields(req),
        ...(kind === 'AUTH' ? { ua: cap(String(req.headers['user-agent'] ?? ''), 80) } : {}),
        route: url,
        ...(kind === 'ACTION' || kind === 'CHAT' ? briefOfBody(req.body) : {}),
        ...note,
        ok: !fail,
        status,
        ...(err ? { err } : {}),
        ms: Math.round(reply.elapsedTime)
      });
    } catch { /* 审计失败不影响响应 */ }
    return payload;
  });

  /* 5xx：补上请求 id / 玩家 / 动作后交回 Fastify 默认处理（响应体不变） */
  app.setErrorHandler((error, req, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) {
      const note = notes.get(req) ?? {};
      domainLog('HTTP_ERROR', {
        ...ipFields(req),
        route: pathOf(req),
        method: req.method,
        status,
        ...(req.method === 'POST' ? briefOfBody(req.body) : {}),
        ...(note.actor ? { actor: note.actor } : {}),
        err: cap(error instanceof Error ? error.message : String(error), 200),
        stack: error instanceof Error ? cap((error.stack ?? '').split('\n').slice(0, 4).join(' | '), 400) : undefined
      });
    }
    reply.send(error);
  });
}

/** 启动时生成：重启后 id 不会与上次重复 */
const BOOT = randomBytes(2).toString('hex');
let seq = 0;
export function genReqId(): string {
  seq = (seq + 1) % 0xffffff;
  return BOOT + '-' + seq.toString(36);
}
