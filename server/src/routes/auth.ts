/**
 * 身份与角色 —— PRD §32 游客登录 / §11 随机角色。
 *
 * 刻意做到最轻：
 *  - 不需要手机号 / 验证码 / OAuth / 微信授权 —— 登录不得阻碍试玩。
 *  - 进入页面即创建匿名 User ID，令牌存在客户端，服务端据此认人。
 *  - 一个用户 Alpha 阶段只有一个角色（PRD §33）。
 *
 * ★ T-159（2026-10-01）：在游客登录**之上**加邮箱账号 —— 注册 / 登录 / 绑定。
 * 三条边界：
 *   · **游客入口不动**（`/auth/guest` 行为一字不改）—— 邮箱是可选升级，不是门槛；
 *   · 登录 / 注册成功返回的还是**同一个 token 机制**（前端会话层零改动）；
 *   · 失败统一 `bad_credentials`（不区分「邮箱不存在」与「密码错」）。
 */
import { randomUUID, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { rollCharacter } from '../domain/store.ts';
import { snapshotOf, session, markSeen, kickIdlePlayer, viewForPlayer } from '../game/runtime.ts';
/* ★ T-106：进入 / 复归 / 掷命算操作；`/me` 与轮询一样不算（见 idle-kick.ts 文件头） */
import { idleKickDue, idleKickedBody, idleMsOf, noteActive } from '../game/idle-kick.ts';
import { eventsOfPlayer } from '../db/repositories/event-repo.ts';
/* ★ T-159：密码学与账号读写的**唯一出处**（路由本身不做哈希、不写 SQL） */
import {
  hashPassword, verifyPassword, normalizeEmail, isValidEmail, isValidPassword,
  PASSWORD_MIN, PASSWORD_MAX
} from '../domain/password.ts';
import { loadAuthByEmail, setCredentials, savePlayer, isNameTaken } from '../db/repositories/player-repo.ts';
/* ★ T-167：角色名的形状规则（纯函数）；重名查询是 IO，走 Repository */
import { normalizeName, isValidName, NAME_MIN, NAME_MAX } from '../domain/player-name.ts';
import type { Player } from '../domain/types.ts';
import { auditNote, maskEmail } from '../game/audit-log.ts';
import { acknowledgeReturnSummary } from '../game/return-summary.ts';

function tokenOf(req: FastifyRequest): string {
  const h = req.headers['x-token'];
  return typeof h === 'string' ? h : '';
}

/** 取当前玩家；没有则回 401（由调用方决定怎么用） */
export function currentPlayer(req: FastifyRequest): Player | null {
  return session(tokenOf(req));
}

/**
 * ★ T-159：把**当前角色**绑到邮箱 —— `register`（已登录分支）与 `bind-email` 共用。
 *
 * 成功时同步内存里的 `p.email`（快照立刻可见）；失败返回闭集里的原因，
 * 由调用方翻成 409 + 中文 hint。**两个端点、一套判定** —— 不写第二遍。
 */
function bindTo(p: Player, email: string, password: string):
  { ok: true } | { ok: false; error: 'email_bound' | 'email_taken' } {
  if (p.email) return { ok: false, error: 'email_bound' };
  /* 预查占用（友好报错）；并发窗口由唯一索引兜底（setCredentials 返回 false） */
  if (loadAuthByEmail(email)) return { ok: false, error: 'email_taken' };
  if (!setCredentials(p.id, email, hashPassword(password))) return { ok: false, error: 'email_taken' };
  p.email = email;
  return { ok: true };
}

/** `{email, password}` 的窄化（路由共用；非字符串一律当空串 —— 走同一套校验） */
function credentialsOf(body: unknown): { email: string; password: string } {
  const b = (body ?? {}) as { email?: unknown; password?: unknown };
  return {
    email: normalizeEmail(typeof b.email === 'string' ? b.email : ''),
    password: typeof b.password === 'string' ? b.password : ''
  };
}

/**
 * ★ T-167：掷一个**同世界不重名**的角色。
 *
 * 撞了就重抽（最多 5 次）—— 玩家姓名池按性别约 83×175 种（UX-NAME-POOL-01），几乎不会撞；
 * 但"撞了就撞了"会让**「能对号」**这件事破功（重名时分不清谁是谁），所以这里挡一道。
 * 5 次仍撞 ⇒ **保留这次结果**：宁可重名，也不死循环、不把建号拖死。
 */
function rollUnique(id: string, token: string): Player {
  let p = rollCharacter(id, token);
  for (let i = 0; i < 5 && isNameTaken(p.name); i++) p = rollCharacter(id, token);
  /* ★ D-COMBAT-DEPTH-01：真实建号（游客 / 邮箱 / 重开）的第一场战斗逐回合带教学；老档与 rollCharacter 夹具不受影响 */
  p.flags.battleTeach = true;
  return p;
}

export function registerAuth(app: FastifyInstance): void {

  /** 游客登录：无令牌或令牌失效时新建；令牌有效时直接复归 */
  app.post('/auth/guest', async (req: FastifyRequest, reply: FastifyReply) => {
    const existing = currentPlayer(req);
    if (existing) {
      /* ★ T-106：按「进入游戏」就是回来了 —— 被无操作下线的人也从这里复归（令牌一直留在前端） */
      auditNote(req, { actor: existing.id, mode: 'resume' });
      noteActive(existing.id);
      /* 与心跳同为离线→在线恢复：状态和 join 原子提交，已在线则只续心跳。 */
      markSeen(existing);
      return {
        ok: true,
        resumed: true,
        token: existing.token,
        player: snapshotOf(existing),
        events: viewForPlayer(existing,eventsOfPlayer(existing.id, 60))
      };
    }

    const id = randomUUID();
    const token = randomBytes(16).toString('hex');
    const p = rollUnique(id, token);
    auditNote(req, { actor: p.id, mode: 'new', name: p.name });
    noteActive(p.id);
    /* 角色、上线与开场一起提交；失败不留半份角色。响应只含本人开场。 */
    const events = markSeen(p, 'new');
    /* 新号落位当前世界刻作为久别摘要基线，避免初入老世界被误报缺席上千刻。 */
    try { acknowledgeReturnSummary(p.id); } catch { /* 建号主流程不因摘要初始化失败 */ }

    return { ok: true, resumed: false, token, player: snapshotOf(p), events };
  });

  /** 当前身份自检 */
  app.get('/me', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    /* ★ T-106：`/me` 也会经 markSeen 把人置回在线 ⇒ 与 `GET /world` 同一道闸（它不算操作） */
    if (idleKickDue(p.id)) {
      kickIdlePlayer(p, idleMsOf(p.id));
      reply.code(409);
      return idleKickedBody();
    }
    /* /me 原本就刷新活跃时间；保留此语义，但状态恢复与广播必须同走一个入口。 */
    markSeen(p);
    return { ok: true, player: snapshotOf(p) };
  });

  /**
   * 重新掷命。
   * 注意：掷命**立即落盘** —— 这样刷新页面不会把角色弄丢。
   * 「确认入世」在前端只是页面流转，不需要额外的服务端状态。
   */
  app.post('/character/roll', async (req: FastifyRequest, reply: FastifyReply) => {
    const old = currentPlayer(req);
    if (!old) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const fresh = rollUnique(old.id, old.token);
    auditNote(req, { actor: old.id, name: fresh.name });
    noteActive(fresh.id);
    markSeen(fresh, 'reroll');
    return { ok: true, token: fresh.token, player: snapshotOf(fresh) };
  });

  /**
   * ★ T-167：自己取名（掷命页的「用这个名字」）。
   *
   * 服务端**不判断"入世了没有"** —— 那是前端入口的事：刻意不为它新增一个服务端状态
   * （D-188 登记了取舍：能发现 API 就能改名，内网 ≤10 人可接受；"历史记录对不上"的风险
   * 由"只在掷命页给入口"控制）。
   *
   * ⚠️ 名字**必须自己 `savePlayer`**：`markSeen()` 的心跳快路径只写 `touchSeen`，
   * 不会把 players 的角色列落盘（那是 PERF-P2 的既定行为，不是这里能改的）。
   */
  app.post('/character/name', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const body = (req.body ?? {}) as { name?: unknown };
    const name = normalizeName(typeof body.name === 'string' ? body.name : '');
    if (!isValidName(name)) {
      reply.code(400);
      return {
        ok: false,
        error: 'bad_name',
        hint: `名字需 ${NAME_MIN}~${NAME_MAX} 字：中文 / 字母 / 数字（可带 ·）`
      };
    }
    if (isNameTaken(name, p.id)) {
      reply.code(409);
      return { ok: false, error: 'name_taken', hint: '这个名字已经有人用了' };
    }
    auditNote(req, { actor: p.id, from: p.name, to: name });
    p.name = name;
    savePlayer(p);
    noteActive(p.id);
    return { ok: true, token: p.token, player: snapshotOf(p) };
  });

  /* ================= ★ T-159：邮箱账号 ================= */

  /**
   * 邮箱注册。两种语义（同一端点）：
   *   · **未登录** ⇒ 建号（与 guest 完全同流程：掷命 → 入世）—— 注册完直接玩；
   *   · **已登录且未绑定** ⇒ 把**当前角色**绑到邮箱上（升级，不重掷、不丢档）。
   * 已绑定 ⇒ 409 `email_bound`（前端引导去登录那个账号）。
   *
   * 与 guest 的差别只有一处：建号之后补写账号两列（`setCredentials`）。
   * 若这一步因并发撞唯一索引失败 —— 角色已建但仍是游客态（返回 409 提示换邮箱），
   * **绝不删角色**（宁可留一个游客账号，不能丢档）。此窗口先查后写已收到极小。
   */
  app.post('/auth/register', async (req: FastifyRequest, reply: FastifyReply) => {
    const { email, password } = credentialsOf(req.body);
    auditNote(req, { email: maskEmail(email) });
    if (!isValidEmail(email)) {
      reply.code(400);
      return { ok: false, error: 'bad_email', hint: '邮箱格式不正确' };
    }
    if (!isValidPassword(password)) {
      reply.code(400);
      return { ok: false, error: 'bad_password', hint: `密码长度需 ${PASSWORD_MIN}~${PASSWORD_MAX} 位` };
    }

    /* 已登录 ⇒ 语义是「绑定当前角色」（不新建、不重掷） */
    const existing = currentPlayer(req);
    if (existing) {
      auditNote(req, { actor: existing.id, mode: 'bind' });
      const r = bindTo(existing, email, password);
      if (!r.ok) {
        reply.code(409);
        return {
          ok: false,
          error: r.error,
          hint: r.error === 'email_bound' ? '这个角色已经绑定过邮箱了' : '这个邮箱已经被注册过了'
        };
      }
      return { ok: true, bound: true, token: existing.token, player: snapshotOf(existing) };
    }

    if (loadAuthByEmail(email)) {
      reply.code(409);
      return { ok: false, error: 'email_taken', hint: '这个邮箱已经被注册过了' };
    }

    const id = randomUUID();
    const token = randomBytes(16).toString('hex');
    const p = rollUnique(id, token);
    auditNote(req, { actor: p.id, mode: 'new', name: p.name });
    noteActive(p.id);
    /* 角色、上线与开场一起提交（与 guest 同一条路径） */
    const events = markSeen(p, 'new');
    try { acknowledgeReturnSummary(p.id); } catch { /* 建号主流程不因摘要初始化失败 */ }
    /* 建号成功之后补写账号两列 —— UPSERT 刻意不含它们（见 player-repo 的说明） */
    if (!setCredentials(p.id, email, hashPassword(password))) {
      reply.code(409);
      return { ok: false, error: 'email_taken', hint: '这个邮箱刚被注册过了（角色已创建，换个邮箱再绑即可）' };
    }
    p.email = email;
    return { ok: true, resumed: false, token, player: snapshotOf(p), events };
  });

  /**
   * 邮箱登录。
   *
   * 失败一律 `bad_credentials`（**不区分**「邮箱不存在」与「密码错」——
   * 不给撞库者一个免费的「这邮箱注册过」信号）。
   * 成功 = 与 guest 复归同一条路径：`noteActive` + `markSeen`（上线广播照旧）。
   */
  app.post('/auth/login', async (req: FastifyRequest, reply: FastifyReply) => {
    const { email, password } = credentialsOf(req.body);
    auditNote(req, { email: maskEmail(email) });
    if (!isValidEmail(email) || !isValidPassword(password)) {
      reply.code(401);
      return { ok: false, error: 'bad_credentials', hint: '邮箱或密码不正确' };
    }
    const rec = loadAuthByEmail(email);
    if (!rec || !verifyPassword(password, rec.passHash)) {
      reply.code(401);
      return { ok: false, error: 'bad_credentials', hint: '邮箱或密码不正确' };
    }

    const p = rec.player;
    auditNote(req, { actor: p.id });
    noteActive(p.id);
    markSeen(p);
    return {
      ok: true,
      resumed: true,
      token: p.token,
      player: snapshotOf(p),
      events: viewForPlayer(p,eventsOfPlayer(p.id, 60))
    };
  });

  /**
   * 把**当前角色**绑到邮箱（已登录；游戏内「绑定邮箱」入口）。
   * 与 register 的已登录分支共用 `bindTo` —— 两个端点、一套判定。
   */
  app.post('/auth/bind-email', async (req: FastifyRequest, reply: FastifyReply) => {
    const p = currentPlayer(req);
    if (!p) {
      reply.code(401);
      return { ok: false, error: 'no_session' };
    }
    const { email, password } = credentialsOf(req.body);
    auditNote(req, { actor: p.id, email: maskEmail(email) });
    if (!isValidEmail(email)) {
      reply.code(400);
      return { ok: false, error: 'bad_email', hint: '邮箱格式不正确' };
    }
    if (!isValidPassword(password)) {
      reply.code(400);
      return { ok: false, error: 'bad_password', hint: `密码长度需 ${PASSWORD_MIN}~${PASSWORD_MAX} 位` };
    }
    const r = bindTo(p, email, password);
    if (!r.ok) {
      reply.code(409);
      return {
        ok: false,
        error: r.error,
        hint: r.error === 'email_bound' ? '这个角色已经绑定过邮箱了' : '这个邮箱已经被注册过了'
      };
    }
    return { ok: true, bound: true, token: p.token, player: snapshotOf(p) };
  });
}
