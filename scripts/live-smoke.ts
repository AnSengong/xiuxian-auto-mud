/**
 * 受控真模型冒烟脚本（默认不发送任何网络请求）。
 *
 * 用法：
 *   node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/live-smoke.ts
 *   node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/live-smoke.ts --run --max-calls 12
 *
 * 安全边界：
 *   - 只有显式 --run，且 .env/环境中 AI_ENABLED=1 与 Key 非空才发真实请求；
 *   - 默认硬上限 12 次物理 HTTP 调用（--max-calls 只能调小，不会超过 12）；
 *   - 使用独立临时 SQLite data/live-smoke-<pid>.db，运行后清理；
 *   - 报告与日志永不写入 AI_API_KEY / Authorization / 请求头 / 完整 prompt。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const argv = process.argv.slice(2);
const RUN = argv.includes('--run');
function argValue(name) {
  const i = argv.indexOf(name);
  if (i >= 0 && i + 1 < argv.length) return argv[i + 1];
  const eq = argv.find(a => a.startsWith(name + '='));
  return eq ? eq.slice(name.length + 1) : undefined;
}
const requestedMax = Number(argValue('--max-calls') ?? 12);
const MAX_CALLS = Math.max(1, Math.min(12, Number.isFinite(requestedMax) ? Math.trunc(requestedMax) : 12));

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return false;
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2]!.trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]!] === undefined) process.env[m[1]!] = value;
  }
  return true;
}

const dotenvFound = loadDotEnv();
const hasDefaultKey = (process.env.AI_API_KEY ?? '').trim() !== '';
const hasSlotKey = ['AI_SLOT_FAST_API_KEY', 'AI_SLOT_NARRATIVE_API_KEY', 'AI_SLOT_JUDGE_API_KEY']
  .some(k => (process.env[k] ?? '').trim() !== '');
const enabled = process.env.AI_ENABLED === '1';

const SECRETS = [
  process.env.AI_API_KEY,
  process.env.AI_SLOT_FAST_API_KEY,
  process.env.AI_SLOT_NARRATIVE_API_KEY,
  process.env.AI_SLOT_JUDGE_API_KEY
].filter(v => typeof v === 'string' && v.trim().length >= 4);
function redact(input) {
  let s = String(input ?? '');
  for (const k of SECRETS) s = s.split(k).join('[REDACTED]');
  s = s.replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]');
  return s;
}

function printGuidance(reason) {
  console.log('=== 真模型冒烟未执行（未发送任何网络请求）===');
  console.log(reason);
  console.log('');
  console.log('检查项：');
  console.log('  1. 项目根存在 .env（首次可复制 .env.example）');
  console.log('  2. AI_ENABLED=1');
  console.log('  3. AI_ENDPOINT 为完整 Chat Completions 地址或 /v1 base');
  console.log('  4. AI_API_KEY 非空（跨厂商可按槽位另设 AI_SLOT_*_API_KEY）');
  console.log('  5. 准备消耗少量 Token 后，再加 --run 运行：');
  console.log('     node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/live-smoke.ts --run --max-calls 12');
  console.log('  - 结果写入 docs/live-smoke-report.json（脱敏；已 gitignore）；不会写入 .env 或正式库 data/xiuxian.db。');
}

if (!RUN) {
  printGuidance('未传 --run，跳过真实请求。');
  process.exit(0);
}
if (!enabled || (!hasDefaultKey && !hasSlotKey)) {
  printGuidance(!enabled ? '当前 AI_ENABLED 不是 1。' : '当前未检测到任何 AI Key。');
  process.exit(0);
}

/* ===== 仅在本进程内覆盖测试安全参数（不改写 .env、不触碰正式库） ===== */
const DB_REL = `data/live-smoke-${process.pid}.db`;
process.env.DB_PATH = DB_REL;
process.env.WORLD_IDLE_FREEZE_ENABLED = '0';
process.env.IDLE_KICK_ENABLED = '0';
process.env.LOG_LEVEL = 'silent';
process.env.NODE_ENV = 'test';
process.env.AI_MAX_RETRIES = '0';
process.env.AI_PERSONAL_DAY_LIMIT = '1000';
process.env.AI_SHARED_DAY_LIMIT = '1000';
process.env.BAG_CAPACITY = '20';

/* 物理调用硬熔断：任何 fetch（含 fallback/retry）都计数，超过上限直接抛错而不发出请求。 */
const realFetch = globalThis.fetch.bind(globalThis);
let physicalCalls = 0;
let callCapHit = false;
const callLog = [];
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String(input?.url ?? '');
  let host = '';
  try { host = new URL(url).hostname; } catch { /* ignore */ }
  if (physicalCalls >= MAX_CALLS) {
    callCapHit = true;
    throw new Error('live_smoke_call_cap');
  }
  physicalCalls++;
  const started = Date.now();
  try {
    const res = await realFetch(input, init);
    callLog.push({ n: physicalCalls, host, status: res.status, readyMs: Date.now() - started });
    return res;
  } catch (e) {
    callLog.push({ n: physicalCalls, host, status: 0, readyMs: Date.now() - started, error: 'fetch_failed' });
    throw e;
  }
};

const startedAt = new Date().toISOString();
const reportFile = path.join(ROOT, 'docs', 'live-smoke-report.json');
const sleep = ms => new Promise(r => setTimeout(r, ms));
function rec(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function arr(v) { return Array.isArray(v) ? v : []; }
function avg(xs) { return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0; }
function max(xs) { return xs.length ? Math.max(...xs) : 0; }

let runtime, driver, freeEnc, presenter, gateway, aiProxy, configMod, storeMod, playerRepo;
const report = {
  at: startedAt,
  mode: 'live-smoke',
  executed: true,
  maxCalls: MAX_CALLS,
  requestedMaxCalls: requestedMax,
  physicalCalls: 0,
  callCapHit: false,
  dotenvFound,
  config: {},
  proposal: {},
  polish: {},
  failureFallback: {},
  usage: {},
  safety: { containsApiKeyOrAuth: false, note: 'report contains no API key, Authorization header, or raw prompt payload' }
};
let exitCode = 0;

try {
  runtime = await import('../server/src/game/runtime.ts');
  driver = await import('../server/src/db/driver.ts');
  freeEnc = await import('../server/src/game/free-encounter.ts');
  presenter = await import('../server/src/game/presenter.ts');
  gateway = await import('../server/src/game/ai-gateway.ts');
  aiProxy = await import('../server/src/game/ai-proxy-policy.ts');
  configMod = await import('../server/src/shared/config.ts');
  storeMod = await import('../server/src/domain/store.ts');
  playerRepo = await import('../server/src/db/repositories/player-repo.ts');

  runtime.bootstrap();
  const db = driver.getDb();
  const playerId = randomUUID();
  const token = randomBytes(16).toString('hex');
  const newPlayer = storeMod.rollCharacter(playerId, token);
  playerRepo.savePlayer(newPlayer);

  const endpointHost = (() => { try { return new URL(aiProxy.normalizeChatEndpoint(process.env.AI_ENDPOINT ?? '')).hostname; } catch { return ''; } })();
  report.config = {
    endpointHost,
    chatWireEndpoint: aiProxy.isChatWireEndpoint(process.env.AI_ENDPOINT ?? ''),
    model: process.env.AI_MODEL ?? '',
    fallbackModel: process.env.AI_FALLBACK_MODEL || null,
    slotModels: {
      fast: process.env.AI_SLOT_FAST_MODEL || null,
      narrative: process.env.AI_SLOT_NARRATIVE_MODEL || null,
      judge: process.env.AI_SLOT_JUDGE_MODEL || null
    },
    slotEndpointOverride: {
      fast: !!String(process.env.AI_SLOT_FAST_ENDPOINT ?? '').trim(),
      narrative: !!String(process.env.AI_SLOT_NARRATIVE_ENDPOINT ?? '').trim(),
      judge: !!String(process.env.AI_SLOT_JUDGE_ENDPOINT ?? '').trim()
    },
    proxyEnabled: !!String(process.env.AI_PROXY ?? '').trim(),
    noProxyHosts: String(process.env.AI_NO_PROXY ?? '').split(',').map(s => s.trim()).filter(Boolean),
    proxySlots: String(process.env.AI_PROXY_SLOTS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    timeoutMs: configMod.AI_TIMEOUT_MS,
    hardCap: MAX_CALLS
  };

  const usageBefore = Number(db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM ai_usage').get().m);

  /* ---------- 1) free_encounter_proposal × 5 ---------- */
  const proposalSamples = [];
  const proposalLatencies = [];
  const proposalRejectReasons = {};
  const proposalEventTypes = {};
  const proposalTokens = { input: 0, output: 0 };
  for (let i = 1; i <= 5; i++) {
    if (physicalCalls >= MAX_CALLS) {
      proposalSamples.push({ i, skipped: 'call_cap', physicalCalls, maxCalls: MAX_CALLS });
      break;
    }
    const lastUsage = Number(db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM ai_usage').get().m);
    const callsBefore = physicalCalls;
    const t0 = Date.now();
    let result;
    try { result = await freeEnc.requestFreeProposal(playerId); }
    catch (e) { result = { ok: false, error: 'exception:' + (e instanceof Error ? e.message : 'unknown'), fallback: 'fixed_pool' }; }
    const latencyMs = Date.now() - t0;
    proposalLatencies.push(latencyMs);
    const usageRows = db.prepare('SELECT input_tokens, output_tokens, fallback, model, slot FROM ai_usage WHERE id > ?').all(lastUsage);
    const inTok = usageRows.reduce((n, r) => n + (Number(r.input_tokens) || 0), 0);
    const outTok = usageRows.reduce((n, r) => n + (Number(r.output_tokens) || 0), 0);
    proposalTokens.input += inTok; proposalTokens.output += outTok;
    const err = result.ok ? null : String(result.error ?? 'invalid_proposal');
    const jsonParsed = result.ok === true || (err !== null && !['invalid_json', 'timeout', 'network', 'empty_text'].includes(err) && !err.startsWith('ai_') && !err.startsWith('exception:') && !err.startsWith('budget'));
    if (!result.ok) proposalRejectReasons[err] = (proposalRejectReasons[err] ?? 0) + 1;
    const eventType = result.ok && result.proposal && 'event_type' in result.proposal ? String(result.proposal.event_type) : null;
    if (eventType) proposalEventTypes[eventType] = (proposalEventTypes[eventType] ?? 0) + 1;
    proposalSamples.push({
      i, ok: result.ok === true, jsonParsed, error: err, fallback: result.fallback,
      fallbackToFixedPool: result.ok !== true, latencyMs, tokens: { input: inTok, output: outTok },
      schemaVersion: result.ok && result.proposal && 'schema_version' in result.proposal ? Number(result.proposal.schema_version) : 1,
      eventType,
      proposalTitle: result.ok ? (result.proposal?.title ?? null) : null,
      choices: result.ok ? (result.proposal?.choices?.length ?? 0) : 0,
      physicalCallsDelta: physicalCalls - callsBefore
    });
    if (result.ok) await freeEnc.discardFreeEncounter(playerId,result.event_id);
  }
  const proposalTotal = proposalSamples.filter(s => !s.skipped).length;
  const proposalOk = proposalSamples.filter(s => s.ok).length;
  const proposalJsonOk = proposalSamples.filter(s => s.jsonParsed).length;
  report.proposal = {
    samples: proposalSamples,
    total: proposalTotal,
    ok: proposalOk,
    jsonParseSuccess: proposalJsonOk,
    jsonParseSuccessRate: proposalTotal ? Number((proposalJsonOk / proposalTotal).toFixed(3)) : 0,
    schemaOrIdRejected: proposalSamples.filter(s => !s.ok && s.error && s.error.startsWith('schema:')).length,
    rejectReasons: proposalRejectReasons,
    eventTypeDistribution: proposalEventTypes,
    fallbackToFixedPoolCount: proposalSamples.filter(s => s.fallbackToFixedPool).length,
    latencyMs: { avg: avg(proposalLatencies), max: max(proposalLatencies) },
    tokens: proposalTokens
  };

  /* ---------- 2) polish_text × 5 ---------- */
  const polishRules = [
    '你站在悦来酒肆门前，掌柜招呼你进店。',
    '风穿过山道，林木轻响，你继续向前走。',
    '药铺里飘着草木气息，柜台后有人拨弄算盘。',
    '夜色落在镇中心，石板路上人影稀少。',
    '你收好随身物件，环顾四周后停在原处。'
  ];
  const polishSamples = [];
  const polishLatencies = [];
  const polishRejectReasons = {};
  const polishTokens = { input: 0, output: 0 };
  for (let i = 0; i < polishRules.length; i++) {
    if (physicalCalls >= MAX_CALLS) {
      polishSamples.push({ i: i + 1, skipped: 'call_cap' });
      break;
    }
    const ruleText = polishRules[i];
    const lastUsage = Number(db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM ai_usage').get().m);
    const t0 = Date.now();
    let r;
    try {
      r = await gateway.requestAi({
        kind: 'event_polish',
        view: { kind: 'event_polish', ruleText, audience: 'self', loc: 'jiushi' },
        accounting: { playerId, scope: 'personal' },
        budget: { ...gateway.aiBudget('light', Math.max(1000, Number(process.env.AI_TIMEOUT_MS) || 8000), 'off'), maxRetries: 0 }
      });
    } catch (e) {
      r = { ok: false, error: 'exception:' + (e instanceof Error ? e.message : 'unknown') };
    }
    const latencyMs = Date.now() - t0;
    polishLatencies.push(latencyMs);
    const usageRows = db.prepare('SELECT input_tokens, output_tokens, fallback, model FROM ai_usage WHERE id > ?').all(lastUsage);
    const inTok = usageRows.reduce((n, rr) => n + (Number(rr.input_tokens) || 0), 0);
    const outTok = usageRows.reduce((n, rr) => n + (Number(rr.output_tokens) || 0), 0);
    polishTokens.input += inTok; polishTokens.output += outTok;
    let guard = null;
    if (r.ok && r.text) guard = presenter.guardPolishedTextReason(ruleText, r.text);
    const accepted = !!guard?.ok;
    const rejectReason = !r.ok ? String(r.error ?? 'request_failed') : accepted ? null : (guard && !guard.ok ? guard.reason : 'empty');
    if (!accepted) {
      const key = rejectReason ?? 'unknown';
      polishRejectReasons[key] = (polishRejectReasons[key] ?? 0) + 1;
    }
    polishSamples.push({
      i: i + 1,
      ruleText,
      modelText: r.ok ? String(r.text ?? '').slice(0, 300) : null,
      accepted,
      rejectReason,
      rejectDetail: guard && !guard.ok ? (guard.detail ?? null) : null,
      latencyMs,
      tokens: { input: inTok, output: outTok },
      error: r.ok ? null : String(r.error ?? 'unknown')
    });
  }
  const polishTotal = polishSamples.filter(s => !s.skipped).length;
  const polishAccepted = polishSamples.filter(s => s.accepted).length;
  report.polish = {
    samples: polishSamples,
    total: polishTotal,
    accepted: polishAccepted,
    blocked: polishSamples.filter(s => !s.skipped && !s.accepted).length,
    blockReasons: polishRejectReasons,
    latencyMs: { avg: avg(polishLatencies), max: max(polishLatencies) },
    tokens: polishTokens
  };

  /* ---------- 3) 故障回退测试 × 1（短超时） ---------- */
  const failure = { scenario: 'short_timeout_40ms', fallbackModelConfigured: !!String(process.env.AI_FALLBACK_MODEL ?? '').trim() };
  if (physicalCalls >= MAX_CALLS) {
    Object.assign(failure, { skipped: 'call_cap' });
  } else {
    const lastUsage = Number(db.prepare('SELECT COALESCE(MAX(id),0) AS m FROM ai_usage').get().m);
    const t0 = Date.now();
    let r;
    try {
      r = await gateway.requestAi({
        kind: 'event_polish',
        view: { kind: 'event_polish', ruleText: '风过林间，草木微动。', audience: 'self', loc: 'jiushi' },
        accounting: { playerId, scope: 'personal' },
        budget: { ...gateway.aiBudget('light', 40, 'off'), maxRetries: 0 }
      });
    } catch (e) {
      r = { ok: false, error: 'exception:' + (e instanceof Error ? e.message : 'unknown') };
    }
    const latencyMs = Date.now() - t0;
    const usageRows = db.prepare('SELECT input_tokens, output_tokens, fallback, model FROM ai_usage WHERE id > ?').all(lastUsage);
    Object.assign(failure, {
      ok: r.ok === true,
      error: r.ok ? null : String(r.error ?? 'unknown'),
      fallbackUsed: r.fallbackUsed === true || usageRows.some(u => Number(u.fallback) === 1),
      modelReturned: r.model ?? null,
      latencyMs,
      bounded: latencyMs < 4000,
      rulePoolFallback: r.ok !== true,
      tokens: {
        input: usageRows.reduce((n, u) => n + (Number(u.input_tokens) || 0), 0),
        output: usageRows.reduce((n, u) => n + (Number(u.output_tokens) || 0), 0)
      }
    });
  }
  report.failureFallback = failure;

  /* ---------- 总用量与脱敏 ---------- */
  const agg = db.prepare(`SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens),0) AS inputTokens,
      COALESCE(SUM(output_tokens),0) AS outputTokens,
      COALESCE(SUM(CASE WHEN fallback = 1 THEN 1 ELSE 0 END),0) AS fallbackCalls
    FROM ai_usage WHERE id > ?`).get(usageBefore);
  report.usage = {
    calls: Number(agg.calls), inputTokens: Number(agg.inputTokens), outputTokens: Number(agg.outputTokens),
    totalTokens: Number(agg.inputTokens) + Number(agg.outputTokens), fallbackCalls: Number(agg.fallbackCalls)
  };
  report.physicalCalls = physicalCalls;
  report.callCapHit = callCapHit;
  report.calls = callLog.map(c => ({ n: c.n, host: c.host, status: c.status, readyMs: c.readyMs, ...(c.error ? { error: c.error } : {}) }));

} catch (e) {
  exitCode = 1;
  report.error = redact(e instanceof Error ? e.message : String(e));
  report.physicalCalls = physicalCalls;
  report.callCapHit = callCapHit;
  console.error('[live-smoke] 执行失败：' + report.error);
} finally {
  try { if (runtime) await runtime.closePrivateWorlds?.(); } catch { /* ignore */ }
  try { if (driver) driver.closeDb(); } catch { /* ignore */ }
  for (const f of [DB_REL, DB_REL + '-wal', DB_REL + '-shm']) {
    try { const full = path.join(ROOT, f); if (fs.existsSync(full)) fs.rmSync(full); } catch { /* ignore */ }
  }
  const safeJson = redact(JSON.stringify(report, null, 2));
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(reportFile, safeJson, 'utf8');
  console.log('');
  console.log('=== 真模型冒烟摘要 ===');
  console.log(`完成时间：${report.at}`);
  console.log(`端点主机：${report.config?.endpointHost || '(unset)'} / model=${report.config?.model || '(unset)'} / fallback=${report.config?.fallbackModel || '(none)'}`);
  console.log(`物理调用：${report.physicalCalls}/${MAX_CALLS}${report.callCapHit ? '（已触达硬熔断上限）' : ''}`);
  if (report.proposal) {
    console.log(`奇遇提案：成功 ${report.proposal.ok}/${report.proposal.total}，JSON解析成功 ${report.proposal.jsonParseSuccess}/${report.proposal.total}，回退固定池 ${report.proposal.fallbackToFixedPoolCount}，平均 ${report.proposal.latencyMs?.avg ?? 0}ms / 最大 ${report.proposal.latencyMs?.max ?? 0}ms`);
    const rr = Object.entries(report.proposal.rejectReasons ?? {});
    if (rr.length) console.log('  拒收原因：' + rr.map(([k, v]) => `${k}×${v}`).join('，'));
  }
  if (report.polish) {
    console.log(`润色：通过 ${report.polish.accepted}/${report.polish.total}，拦截 ${report.polish.blocked}，平均 ${report.polish.latencyMs?.avg ?? 0}ms / 最大 ${report.polish.latencyMs?.max ?? 0}ms`);
    const br = Object.entries(report.polish.blockReasons ?? {});
    if (br.length) console.log('  拦截原因：' + br.map(([k, v]) => `${k}×${v}`).join('，'));
  }
  if (report.failureFallback) {
    const f = report.failureFallback;
    if (f.skipped) console.log('故障回退：因调用上限跳过');
    else console.log(`故障回退（短超时）：ok=${f.ok} fallbackUsed=${f.fallbackUsed} rulePoolFallback=${f.rulePoolFallback} ${f.latencyMs}ms 有界=${f.bounded}`);
  }
  if (report.usage) console.log(`Token：调用 ${report.usage.calls} 次，输入 ${report.usage.inputTokens}，输出 ${report.usage.outputTokens}，合计 ${report.usage.totalTokens}，fallback=${report.usage.fallbackCalls}`);
  if (report.error) console.log(`错误：${report.error}`);
  console.log(`脱敏报告：docs/live-smoke-report.json`);
  process.exit(exitCode);
}
