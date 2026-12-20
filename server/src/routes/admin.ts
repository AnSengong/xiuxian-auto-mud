/**
 * 运维端点。
 *
 * ⚠️ 安全默认：**未配置 ADMIN_TOKEN 时整个模块对外关闭**（一律 403）。
 * 世界重置是破坏性操作，绝不能默认可用 —— 宁可不给，也不要开一个裸口子。
 *
 * 用途：让验收探针从一个**确定的世界状态**开始。
 * 世界现在会落库（D-013），所以第二次跑 e2e 时世界已经不是初始状态了
 * （时辰还在走、NPC 会走开、青衣人可能早就走了），探针结果就不可复现。
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { ADMIN_TOKEN, AI_PRICE_AS_OF, AI_PRICE_SOURCE, AI_PRICE_TABLE } from '../shared/config.ts';
import { resetWorld, world, worldIdleStatus } from '../game/runtime.ts';
import { chapter3WorldResetBlockers } from '../db/repositories/ch3-world-reset-repo.ts';
/* ★ T-049：升格的**唯一入口**与它的理由闭集（管理端点只做 JSON → 闭集的窄化） */
import { PROMOTE_REASONS, promoteNpcPersistence } from '../domain/npc-promotion.ts';
/* ★ T-070：AI 使用基线的**只读**聚合（台账唯一的聚合入口在仓库层，路由不写 SQL） */
import { aiUsageStats, type AiUsageFilter } from '../db/repositories/ai-usage-repo.ts';
/*
 * ★ **T-099：AI 配置页** —— 页面上看/改 AI 接口（endpoint / model / key），改完不重启。
 *
 * 三条边界（与 TASK 的 out_of_scope 逐条对应）：
 *   · **只下发掩码** —— 读接口给的是 `aiSettingsView()`，它**没有** apiKey 字段；
 *   · **不改总开关** —— `AI_ENABLED` 是部署开关，视图里只显示；
 *   · 页面是**服务端直接吐的 HTML**，不进 `web/` 前端包，也不需要改 nginx。
 */
import { aiSettingsView, resetAiSettings, saveAiSettings } from '../game/ai-settings.ts';
import { selfTestAi } from '../game/ai-selftest.ts';
import { AI_ADMIN_PAGE_HTML } from './admin-ai-page.ts';
/*
 * ★ T-159：账号对照页。行数据只经 `listAccounts`（唯一读口，SELECT 里没有 pass_hash）。
 * ★ D-324：这页不再是纯只读 —— 多了一个**写账号**的入口（重置密码），
 *   写入仍只经 Repository 的唯一写口 `setCredentials`，路由自己不写 SQL。
 */
import { listAccounts, loadAuthByEmail, setCredentials } from '../db/repositories/player-repo.ts';
/* ★ D-324：口令/邮箱形状与哈希的**唯一出处**（路由不做哈希、不拼 scrypt） */
import {
  hashPassword, normalizeEmail, isValidEmail, isValidPassword, generateTempPassword
} from '../domain/password.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import { rootDef, bodyDef, originDef, REALMS, LOCATIONS } from '../domain/world-data.ts';
/* ★ T-166：命格的展示拼串（阈值 / 档名都在 data/fate.ts，路由不另写一份） */
import { fateDetailOf } from '../domain/data/fate.ts';
import { ADMIN_ACCOUNTS_PAGE_HTML } from './admin-accounts-page.ts';
import { AI_OBSERVATION_PRICE_TABLE, VERSION } from '../shared/config.ts';
import { aiPlayerDayStats } from '../db/repositories/ai-usage-repo.ts';
import { chapter2ProgressStats } from '../db/repositories/chapter2-stats-repo.ts';
import { sectConfig } from '../domain/data/sects.ts';
import { auditNote, maskEmail } from '../game/audit-log.ts';
import { queryAudit } from '../game/audit-store.ts';
/* ★ 版本更新页（AnSen 2026-11-07 指定 /api/admin/update；原笔误 updata 已更正）：记录随源码走，零新增表 / 端点 / nginx 规则 */
import { renderUpdatePage } from './admin-update-page.ts';
import { RELEASE_NOTES } from '../domain/data/release-notes.ts';
/* 提交流水由 post-commit hook 自动生成，见 tools/auto-release/sync-notes.mjs */
import { COMMIT_ENTRIES } from '../domain/data/commit-entries.ts';
import { pingDb } from '../db/driver.ts';
import { registerNpcLifeAiAdmin } from './admin-npc-life-ai.ts';
import { ADMIN_HUB_PAGE_HTML } from './admin-hub-page.ts';
import { registerContentItemsAdmin } from './admin-content-items.ts';
import { registerContentSpellsAdmin } from './admin-content-spells.ts';
import { registerContentNpcsAdmin } from './admin-content-npcs.ts';
import { registerContentMonstersAdmin } from './admin-content-monsters.ts';

function authorized(req: FastifyRequest): boolean {
  if (!ADMIN_TOKEN) return false;                 /* 未配置 → 整体关闭 */
  const t = req.headers['x-admin-token'];
  return typeof t === 'string' && t === ADMIN_TOKEN;
}

export function registerAdmin(app: FastifyInstance): void {
  registerNpcLifeAiAdmin(app, authorized);
  registerContentItemsAdmin(app, authorized);
  registerContentSpellsAdmin(app, authorized);
  registerContentMonstersAdmin(app, authorized);
  registerContentNpcsAdmin(app, authorized);
  /** 后台总览页：与其他管理页同口径，页面本体不含数据，没令牌什么都读不到。清单见 admin-hub-page.ts 的 HUB_CATALOG。 */
  for (const hubPath of ['/admin', '/admin/', '/admin/index']) {
    app.get(hubPath, async (_req: FastifyRequest, reply: FastifyReply) => {
      reply.type('text/html; charset=utf-8');
      reply.header('cache-control', 'no-store');
      return ADMIN_HUB_PAGE_HTML;
    });
  }
  /**
   * ★ 版本更新页（GET /admin/update；经 nginx 剥 /api 即 /api/admin/update）。
   *
   * 与 /admin/ai、/admin/accounts 的**页面本体**同口径：HTML 不含任何敏感数据，
   * 所以不设令牌门（受保护的始终是数据端点，这里根本没有数据端点）。
   * 页面只用 VERSION + RELEASE_NOTES + 本次进程运行信息，
   * 不读 env / 账号 / 世界 / AI 设置，不写任何东西，也不触发任何玩法或 AI 调用。
   */
  app.get('/admin/update', async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.type('text/html; charset=utf-8');
    reply.header('cache-control', 'no-store');
    return renderUpdatePage({
      version: VERSION,
      node: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      dbOk: pingDb(),
      now: Date.now(),
      notes: RELEASE_NOTES,
      commits: COMMIT_ENTRIES
    });
  });

  app.get('/admin/chapter2-stats',async(req,reply)=>{
    if(!authorized(req))return reply.code(403).send({ok:false,error:ADMIN_TOKEN?'bad_admin_token':'admin_disabled'});
    const q=(req.query??{}) as Record<string,unknown>;
    const parse=(v:unknown)=>v===undefined?undefined:typeof v==='string'&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):NaN;
    const from=parse(q.from),to=parse(q.to),sid=q.sectId;
    if(from!==undefined&&!Number.isFinite(from)||to!==undefined&&!Number.isFinite(to)||from!==undefined&&to!==undefined&&from>to||
      sid!==undefined&&(typeof sid!=='string'||!sectConfig(sid)))return reply.code(400).send({ok:false,error:'bad_query'});
    const prices=AI_PRICE_SOURCE&&AI_PRICE_AS_OF?AI_OBSERVATION_PRICE_TABLE:{};
    return {ok:true,progress:chapter2ProgressStats(world(),Date.now(),sid as string|undefined),
      ai:{window:{from:from??null,to:to??null},...aiPlayerDayStats({from,to},prices),
        scopeNote:'AI report is server-wide; sectId filters progress only. Shared and unassigned AI rows are retained.',
        prices:{source:AI_PRICE_SOURCE||null,asOf:AI_PRICE_AS_OF||null,models:Object.keys(prices),basis:'explicit deployment prices with metadata; excludes planning defaults; estimates, not invoices'}}};
  });
  /** 重置世界到初始状态（NPC 回原位、时辰归零、传闻重播）。玩家数据不动。 */
  app.post('/admin/reset-world', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) {
      reply.code(403);
      return {
        ok: false,
        error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled',
        hint: '需要在服务端设置 ADMIN_TOKEN，并在请求里带 X-Admin-Token 头'
      };
    }
    const blockers = chapter3WorldResetBlockers();
    if (blockers.length) {
      reply.code(409);
      return { ok: false, error: 'chapter3_world_state_present',
        hint: '已有第三章持久身份、合同或赛季资料，当前不支持直接换世界；原世界与资料均保留。',
        blockers };
    }
    auditNote(req, { op: 'reset_world', beforeTick: world().tick, beforeDay: world().day });
    resetWorld();
    const w = world();
    return { ok: true, world: { day: w.day, hour: w.hour, tick: w.tick, rumors: w.rumors.length } };
  });

  /** 只读：看世界当前状态（同样需要令牌，避免泄露 NPC 位置） */
  app.get('/admin/world', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) {
      reply.code(403);
      return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
    }
    const w = world();
    /*
     * ★ World Idle Freeze：**最小可观测性**（只加两个字段，不新增端点、不动已有字段）。
     *
     * 口径：`onlinePlayers` 与 "附近玩家" 共用同一条在线判据（`player-repo`），
     * `worldIdleState` 是 `running | idle_grace | frozen` 三态之一。
     * 于是"世界为什么不动了"这个问题有一个**不经日志**的答案。
     */
    const idle = worldIdleStatus();
    return {
      ok: true,
      day: w.day, hour: w.hour, tick: w.tick, seeded: w.seeded,
      onlinePlayers: idle.onlinePlayers,
      worldIdleState: idle.state,
      rumors: w.rumors.length,
      npcs: Object.keys(w.npc).map((id) => ({
        id, loc: w.npc[id]!.loc,
        ...(w.npc[id]!.patience !== undefined ? { patience: w.npc[id]!.patience } : {}),
        ...(w.npc[id]!.departed ? { departed: true } : {})
      })),
      /* ★ T-049：持久路人的**人物定义快照**（id 列表与升级理由）—— 只读诊断。
         完整快照（identity / personality 逐个字段）请直读 `world_meta` 的 `npcdef:<id>`，
         那是权威原文；这里只给"有几个、为什么"。 */
      npcDefs: Object.entries(w.npcDefs ?? {}).map(([id, def]) => ({
        id,
        ...(def.promotedAt !== undefined ? { promotedAt: def.promotedAt } : {}),
        ...(def.reason !== undefined ? { reason: def.reason } : {}),
        ...(def.sourceEventId !== undefined ? { sourceEventId: def.sourceEventId } : {})
      }))
    };
  });

  /**
   * 运维 / 验收用：把一个**动态 NPC 升格为持久**（T-049）。
   *
   * 为什么需要这个端点：T-049 的核心验收是"**重启之后还是同一个人**"，而那必须在真进程上证明。
   * 自动触发器（关系跨档 / 世界级事件）要靠玩家反复打交道才够得着 ——
   * 拿它当验收探针的入口会得到一个"有时红有时绿"的探针，那不是验收，是抽奖。
   * 所以给一条**确定性的**管理通路，与 `reset-world` 共用同一道令牌门。
   *
   * ⚠️ 它自己**不做任何判定**：不查上限、不写快照、不改档位 ——
   * 全部交给唯一入口 `promoteNpcPersistence()`。这里只做 JSON → 闭集的窄化。
   */
  app.post('/admin/promote', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) {
      reply.code(403);
      return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
    }
    const body = (req.body ?? {}) as { id?: unknown; reason?: unknown };
    const id = typeof body.id === 'string' ? body.id : '';
    /* 理由必须落在闭集里；给了闭集外的值就当没给（**不**把它透传进快照） */
    const reason = PROMOTE_REASONS.find((r) => r === body.reason) ?? 'important_event';

    const w = world();
    const outcome = promoteNpcPersistence(w, id, reason, { tick: w.tick });
    auditNote(req, { op: 'promote', id, reason, outcome });
    return { ok: outcome === 'promoted', id, reason, outcome };
  });

  /**
   * 操作审计日志查询（只读）：玩家动作 / 登录 / 管理操作 / 5xx，以及同一请求派发的 AI 调用日志。
   * 数据来自 game/audit-store.ts 的按日 jsonl（不是数据库）；query 全部可选：
   * `actor`（玩家 id）· `rid`（请求 id = 响应头 X-Request-Id）· `ev` · `act` · `ok`（1/0）· `q`（关键词）·
   * `from` / `to`（毫秒时间戳）· `limit`（≤500）。非法数值 ⇒ 400，不静默忽略。
   */
  app.get('/admin/audit-log', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) {
      reply.code(403);
      return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
    }
    const q = (req.query ?? {}) as Record<string, unknown>;
    const str = (v: unknown, max = 80): string | undefined | null =>
      v === undefined || v === '' ? undefined : typeof v === 'string' && v.length <= max ? v : null;
    const num = (v: unknown): number | undefined | null =>
      v === undefined || v === '' ? undefined : typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : null;
    const actor = str(q.actor), rid = str(q.rid), ev = str(q.ev), act = str(q.act), kw = str(q.q, 60);
    const from = num(q.from), to = num(q.to), limit = num(q.limit);
    const okRaw = q.ok === undefined || q.ok === '' ? undefined : q.ok === '1' ? true : q.ok === '0' ? false : null;
    if ([actor, rid, ev, act, kw, from, to, limit, okRaw].includes(null)
      || (from !== undefined && to !== undefined && from! > to!)) {
      reply.code(400);
      return { ok: false, error: 'bad_query' };
    }
    auditNote(req, { op: 'audit_query' });
    return { ok: true, ...queryAudit({
      actor: actor ?? undefined, rid: rid ?? undefined, ev: ev ?? undefined, act: act ?? undefined, q: kw ?? undefined,
      ok: okRaw ?? undefined, from: from ?? undefined, to: to ?? undefined, limit: limit ?? undefined
    }) };
  });

  /**
   * ★ **M5-G / T-070：AI / Token / Latency 使用基线（只读）**。
   *
   * 一句话：**把成本量出来**。它只回答"花了多少"，不回答"该不该花"——
   * 本 TASK 明确不做 Budget Manager / 限流 / 告警（那是量出来之后的另一个决定）。
   *
   * ## 它绝不做什么（每一条都对应一条验收）
   *
   * | 不做 | 为什么 |
   * |---|---|
   * | 不触发任何 AI 调用 | 统计端点是**观测**，不能自己产生成本 |
   * | 不重置 / 不清理统计 | 只读；重复查询必须给出同一份数 |
   * | 不改任何 gameplay / 世界状态 | parity 必须继续 SAME |
   * | 不返回 Prompt / Key / Header | 台账里只有计量，没有内容（§24） |
   *
   * ## query 参数（全部可选）
   *
   * `from` / `to`（毫秒时间戳，闭区间）· `npcId` · `provider` · `model` · `kind`。
   * 非法 `from`/`to`（非数）⇒ 400 `bad_query` —— **不静默忽略**：
   * 一个被悄悄丢掉的过滤器会让"这段时间花了多少"给出一个错误答案。
   *
   * ## 聚合放在哪
   *
   * 一律在 `ai-usage-repo.ts`（唯一入口），本路由**一行 SQL 都没有**。
   * 回显 `prices`（含来源 / 生效日）—— 成本是**估算**，且"怎么算出来的"必须可追溯。
   */
  app.get('/admin/ai-stats', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) {
      reply.code(403);
      return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
    }
    const q = (req.query ?? {}) as Record<string, unknown>;

    const num = (v: unknown): number | undefined | null => {
      if (v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;      /* null = 明确非法 */
    };
    const from = num(q['from']);
    const to = num(q['to']);
    if (from === null || to === null) {
      reply.code(400);
      return { ok: false, error: 'bad_query', hint: 'from / to 必须是毫秒时间戳（数字）' };
    }
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v !== '' ? v : undefined;

    const filter: AiUsageFilter = {};
    if (from !== undefined) filter.from = from;
    if (to !== undefined) filter.to = to;
    const npcId = str(q['npcId']); if (npcId) filter.npcId = npcId;
    const provider = str(q['provider']); if (provider) filter.provider = provider;
    const model = str(q['model']); if (model) filter.model = model;
    const kind = str(q['kind']); if (kind) filter.kind = kind;

    return {
      ok: true,
      ...aiUsageStats(filter, AI_PRICE_TABLE),
      prices: {
        /** `model → {inputPerM, outputPerM}`；**空表 = 没有定价 ⇒ 成本一律 null** */
        table: AI_PRICE_TABLE,
        source: AI_PRICE_SOURCE || null,
        asOf: AI_PRICE_AS_OF || null,
        note: 'estimated_cost 只是按 AI_PRICE_TABLE 估算，不是 Provider 的最终账单；'
          + 'token 或定价缺失时该组为 null（cost_unknown），绝不按 0 计。'
        }
        };
        });

        /* ==========================================================================
        * ★ T-099：AI 配置（看 / 改 / 自测）
        *
        * 四个端点共用**同一道令牌门**（`authorized`），与 reset-world / ai-stats 逐字一致 ——
        * 不新开一套鉴权，也不给"忘记加 token 检查"留机会。
        * ======================================================================== */

        /** 页面本体（自包含 HTML）。**它不含任何密钥**，所以不需要令牌就能拿到 —— 但没令牌它什么都读不到。 */
        app.get('/admin/ai', async (_req: FastifyRequest, reply: FastifyReply) => {
        reply.type('text/html; charset=utf-8');
        reply.header('cache-control', 'no-store');
        return AI_ADMIN_PAGE_HTML;
        });

        /** 只读：当前生效的 AI 设置（**只有掩码，没有明文 key**） */
        app.get('/admin/ai-config', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        return { ok: true, ...aiSettingsView() };
        });

        /**
        * 写：改 AI 设置（白名单键）。
        *
        * 语义（与 `saveAiSettings` 逐条一致，路由**不做任何自己的判定**）：
        *   · 只认 `AI_EDITABLE_KEYS` 那七项（五个单值键 + `models` / `modelsHeavy` 两个轮询池）；
        *   · `''` = 清除该项覆盖（回落 env）；
        *   · 任一非法 ⇒ **一个字节都不写**，400 + `{error, field, hint}`。
        */
        app.post('/admin/ai-config', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
        reply.code(400);
        return { ok: false, error: 'bad_body', hint: '期望一个 JSON 对象，形如 {"model":"..."}' };
        }
        /* 审计只记改了哪些项（键名），不记值 —— apiKey 等不能进日志 */
        auditNote(req, { op: 'ai_config', fieldNames: Object.keys(body as Record<string, unknown>).slice(0, 10) });
        const r = saveAiSettings(body as Record<string, unknown>);
        if (!r.ok) {
        reply.code(400);
        return r;
        }
        return { ok: true, applied: r.applied, cleared: r.cleared, ...aiSettingsView() };
        });

        /** 回退：清掉页面覆盖 ⇒ 回到 `.env` 默认（页面上的「回退到 .env」按钮） */
        app.post('/admin/ai-config/reset', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        auditNote(req, { op: 'ai_config_reset' });
        resetAiSettings();
        return { ok: true, ...aiSettingsView() };
        });

        /**
        * 自测：**真的发一次调用**看通不通。
        *
        * ⚠️ 结果**嵌在 `test` 里**，不平铺 —— 自测自己也有 `ok` 字段，
        * 平铺会与信封的 `ok` 撞名，页面就没法区分"请求被拒"与"调用失败"。
        * 它走唯一 Gateway（kind=`event_polish`），因此**会记一行 ai_usage**（铁律 7）。
        */
        app.post('/admin/ai-selftest', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        return { ok: true, test: await selfTestAi() };
        });

        /* ==========================================================================
        * ★ T-159：账号对照（**纯只读**）
        *
        * 页面与数据端点共用**同一道令牌门**（`authorized`），与 reset-world / ai-stats 逐字一致。
        * 这页**没有写操作** —— 唯一能改的东西是本机 localStorage 里的令牌。
        * ======================================================================== */

        /** 页面本体（自包含 HTML）。**它不含任何账号数据**，所以不需要令牌就能拿到 —— 但没令牌它什么都读不到。 */
        app.get('/admin/accounts', async (_req: FastifyRequest, reply: FastifyReply) => {
        reply.type('text/html; charset=utf-8');
        reply.header('cache-control', 'no-store');
        return ADMIN_ACCOUNTS_PAGE_HTML;
        });

        /**
        * 数据端点（只读）。展示名（灵根 / 体质 / 出身 / 境界 / 所在）在**服务端拼好** ——
        * 页面零加工（与铁律 6 同一条精神：展示层不查表、不拼串）。
        * `pass_hash` 不可能出现在这里：`listAccounts` 的 SELECT 里根本没有这一列。
        */
        app.get('/admin/accounts-data', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        const accounts = listAccounts().map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        rootName: rootDef(a.root).name,
        bodyName: bodyDef(a.body).name,
        originName: originDef(a.origin).name,
        realmName: a.cultivation ? playerStageName(a) : REALMS[a.realm] ?? '凡人',
        locName: LOCATIONS[a.loc]?.name ?? a.loc,
        live: a.live,
        createdAt: a.createdAt,
        lastSeen: a.lastSeen,
        /* ★ T-166：命格（影子模式）—— 玩家端不可见，**这一页是它唯一的出口** */
        fate: a.fate ? (a.fate.grade + '（' + fateDetailOf(a.fate) + '）') : ''
        }));
        return { ok: true, now: Date.now(), accounts };
        });

        /**
        * ★ D-324：**重置密码**（管理面唯一一个写账号的端点）。
        *
        * 由来：2026-11-03 线上救场 —— `705081@qq.com` 忘了口令，而账号体系只有
        * register / login / bind-email，**没有找回**（内网服没有邮件通道）。补这一口：
        * 管理员凭 `X-Admin-Token` 给**已绑定邮箱**的角色换口令。
        *
        * 五条边界：
        *   ① 只对已绑定邮箱的行生效（`loadAuthByEmail` 对游客行 / 无哈希行返回 null）⇒ 404 `email_not_found`；
        *   ② 口令两种来路：请求里给（按 6~64 校验），或**服务端生成 12 位临时口令**；
        *      随机口令**只在本次响应里回显一次** —— 不落库、不进审计、不进日志；
        *   ③ 管理员自填的口令**不回显**（响应里没有 password 字段）；
        *   ④ 不换 token、不踢在线会话 —— 换 token 会让还在轮询的客户端被 `/auth/guest`
        *      当成新游客另建一份档，那是比"旧会话仍然可用"更坏的故障；
        *   ⑤ 写入只经 `setCredentials`（唯一写口），`pass_hash` 绝不出现在任何响应里。
        */
        app.post('/admin/reset-password', async (req: FastifyRequest, reply: FastifyReply) => {
        if (!authorized(req)) {
        reply.code(403);
        return { ok: false, error: ADMIN_TOKEN ? 'bad_admin_token' : 'admin_disabled' };
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const email = normalizeEmail(typeof body['email'] === 'string' ? body['email'] : '');
        if (!isValidEmail(email)) {
        reply.code(400);
        return { ok: false, error: 'bad_email', hint: '需要一个形状合法的邮箱' };
        }
        const wanted = typeof body['password'] === 'string' ? body['password'] : '';
        const generated = wanted === '';
        if (!generated && !isValidPassword(wanted)) {
        reply.code(400);
        return { ok: false, error: 'bad_password', hint: '口令长度需 6~64' };
        }
        const rec = loadAuthByEmail(email);
        if (!rec) {
        reply.code(404);
        return { ok: false, error: 'email_not_found', hint: '这个邮箱没有绑定任何角色（游客行不能重置）' };
        }
        const plain = generated ? generateTempPassword() : wanted;
        if (!setCredentials(rec.player.id, email, hashPassword(plain))) {
        reply.code(500);
        return { ok: false, error: 'write_failed' };
        }
        auditNote(req, { op: 'admin_reset_password', email: maskEmail(email), actor: rec.player.id, generated });
        return {
        ok: true, email, name: rec.player.name, generated,
        ...(generated ? { password: plain, hint: '这串只显示这一次，记下来交给玩家' } : {})
        };
        });
        }
