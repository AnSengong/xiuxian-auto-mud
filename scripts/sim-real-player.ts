/**
 * 真实玩家 1 小时挂机与交互模拟脚本（直连本地 http://127.0.0.1:3100）。
 *
 * 用法：
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-real-player.ts --duration-min 60
 *
 * 特点：
 * - 模拟真人每 22~28 秒执行一次操作（移动、交谈、歇息、修炼、拆信、传记追溯、羁绊查看、稀缺争锋、
 *   久别摘要确认、托管授权切换、单步托管触发真实 V2 世界事件并用 ASP 或 A~D 拍板、遇敌自动战斗或脱身）。
 * - 全程记录详细文本日志与汇总 JSON 到 data/sim-1h-<ts>.log 与 data/sim-1h-<ts>-summary.json（已 gitignore）。
 * - 绝不打印或写入任何 API Key / Token 明文。
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function argNum(flag: string, fallback: number): number {
  const i = args.indexOf(flag);
  if (i === -1 || i + 1 >= args.length) return fallback;
  const n = Number(args[i + 1]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function argStr(flag: string, fallback: string): string {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? String(args[i + 1]) : fallback;
}

const BASE = argStr('--base', 'http://127.0.0.1:3100/api').replace(/\/$/, '');
const DURATION_MIN = argNum('--duration-min', 60);
const MIN_GAP_MS = argNum('--min-gap-ms', 22000);
const MAX_GAP_MS = argNum('--max-gap-ms', 28000);

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const LOG_PATH = path.join(DATA_DIR, `sim-1h-${stamp}.log`);
const SUMMARY_PATH = path.join(DATA_DIR, `sim-1h-${stamp}-summary.json`);

type Rec = Record<string, unknown>;
function rec(v: unknown): Rec { return v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}; }
function arr(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function str(v: unknown, d = ''): string { return typeof v === 'string' ? v : d; }
function num(v: unknown, d = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: 'INFO' | 'ACT' | 'AI' | 'WARN' | 'ERR', msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (level === 'ERR' || level === 'WARN' || level === 'INFO') console.log(line);
}

const stats = {
  startedAt: new Date().toISOString(),
  endedAt: '',
  durationMinTarget: DURATION_MIN,
  baseUrl: BASE,
  logPath: LOG_PATH,
  summaryPath: SUMMARY_PATH,
  playerName: '',
  startWorld: { day: 0, tick: 0 },
  endWorld: { day: 0, tick: 0 },
  http: { total: 0, ok: 0, fail4xx: 0, fail5xx: 0, networkErr: 0, latenciesMs: [] as number[] },
  actions: {} as Record<string, number>,
  ai: {
    startCalls: 0, endCalls: 0, startFallback: 0, endFallback: 0,
    startInTok: 0, endInTok: 0, startOutTok: 0, endOutTok: 0,
    v2ProposalsSeen: 0, aspResolved: 0, choiceResolved: 0, discarded: 0,
    narrationAiUsed: 0, narrationFallbackRule: 0
  },
  features: {
    lettersOpened: 0, reunionsSeen: 0, chronicleQueries: 0, factTracesOk: 0, factTracesFail: 0,
    bondsQueries: 0, summaryAcks: 0, scarceBids: 0, scarceWins: 0, battlesHandled: 0,
    fixedEncountersHandled: 0, pendingRewardsClaimed: 0, aspirationsSwitched: 0, policyToggles: 0
  },
  anomalies: [] as Array<{ at: string; kind: string; detail: string }>
};

function recordAnomaly(kind: string, detail: string): void {
  stats.anomalies.push({ at: new Date().toISOString(), kind, detail });
  log('WARN', `ANOMALY:${kind} ${detail}`);
}

let token = '';
async function api(method: 'GET' | 'POST' | 'PATCH', endpoint: string, body?: Record<string, unknown>): Promise<{ ok: boolean; status: number; ms: number; data: Rec; error?: string }> {
  const t0 = Date.now();
  stats.http.total++;
  try {
    const res = await fetch(BASE + endpoint, {
      method,
      headers: {
        ...(token ? { 'X-Token': token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(45000)
    });
    const ms = Date.now() - t0;
    stats.http.latenciesMs.push(ms);
    let data: Rec = {};
    try { data = rec(await res.json()); } catch { /* ignore */ }
    if (res.ok) stats.http.ok++;
    else if (res.status >= 500) { stats.http.fail5xx++; recordAnomaly('http_5xx', `${method} ${endpoint} -> ${res.status} (${ms}ms) ${str(data.error)}`); }
    else { stats.http.fail4xx++; recordAnomaly('http_4xx', `${method} ${endpoint} -> ${res.status} (${ms}ms) ${str(data.error)}`); }
    if (ms > 15000) recordAnomaly('slow_request', `${method} ${endpoint} took ${ms}ms`);
    return { ok: res.ok, status: res.status, ms, data, error: str(data.error) || undefined };
  } catch (e) {
    const ms = Date.now() - t0;
    stats.http.networkErr++;
    const msg = e instanceof Error ? e.message : String(e);
    recordAnomaly('network_error', `${method} ${endpoint} (${ms}ms): ${msg}`);
    return { ok: false, status: 0, ms, data: {}, error: msg };
  }
}

function bump(action: string): void {
  stats.actions[action] = (stats.actions[action] ?? 0) + 1;
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function randomGap(): number {
  return MIN_GAP_MS + Math.floor(Math.random() * Math.max(1, MAX_GAP_MS - MIN_GAP_MS));
}

const ASPIRATIONS = ['sword', 'alchemy', 'wander', 'cultivate', 'trade', 'sect', 'outlaw'] as const;
const seenReunions = new Set<string>();
let stepNo = 0;
let stopRequested = false;
process.on('SIGINT', () => { stopRequested = true; log('INFO', 'Received SIGINT, wrapping up cleanly...'); });
process.on('SIGTERM', () => { stopRequested = true; log('INFO', 'Received SIGTERM, wrapping up cleanly...'); });

async function readAiUsage(): Promise<{ calls: number; fallback: number; inTok: number; outTok: number }> {
  const r = await api('GET', '/ai/status');
  const u = rec(r.data.usageToday);
  return {
    calls: num(u.calls),
    fallback: num(u.fallbackCalls),
    inTok: num(u.inputTokens),
    outTok: num(u.outputTokens)
  };
}

async function runOneStep(): Promise<void> {
  stepNo++;
  const stRes = await api('GET', '/host/status');
  if (!stRes.ok || !stRes.data.ok) {
    recordAnomaly('status_failed', `step=${stepNo} err=${stRes.error ?? stRes.status}`);
    return;
  }
  const st = stRes.data;
  const snap = rec(st.snapshot);
  const player = rec(snap.player);
  const here = rec(snap.here);
  const world = rec(snap.world);
  const engine = rec(st.worldEngine);
  const loc = str(here.loc, str(player.loc));
  const locName = str(here.name, loc);
  const tick = num(world.tick);
  const day = num(world.day);
  stats.endWorld = { day, tick };

  // 检测修仙纪新增重逢记录
  for (const raw of arr(engine.chronicle)) {
    const e = rec(raw);
    if (e.event_type === 'reunion' && !seenReunions.has(str(e.id))) {
      seenReunions.add(str(e.id));
      stats.features.reunionsSeen++;
      log('ACT', `重逢记录出现：${str(e.title)}`, { day, tick });
    }
  }

  // 1) 优先处理战斗断点
  const battle = rec(snap.battle);
  if (Object.keys(battle).length) {
    const opts = arr(battle.options).map(rec).filter(o => o.ok !== false);
    const chosen = opts.find(o => str(rec(o.action).name) === 'attack') ?? opts[0];
    if (chosen) {
      const act = rec(chosen.action);
      const name = str(act.name, 'attack');
      const id = str(act.id);
      const r = await api('POST', '/action', {
        type: 'battle_cmd',
        name,
        ...(id ? { id } : {}),
        battleId: str(battle.id),
        turn: num(battle.turn, 0)
      });
      bump('battle_turn');
      stats.features.battlesHandled++;
      log('ACT', `战斗出招 ${str(chosen.name)}`, { loc: locName, ok: r.ok, err: r.error, ms: r.ms, tick });
    }
    return;
  }

  // 2) 处理待决 V2 自由奇遇
  const pendingFree = rec(st.pendingFree);
  if (Object.keys(pendingFree).length) {
    stats.ai.v2ProposalsSeen++;
    const eventId = str(pendingFree.event_id);
    const title = str(pendingFree.title);
    const asp = rec(pendingFree.aspirationChoice);
    const choices = arr(pendingFree.choices).map(rec);
    log('AI', `待决世界事件「${title}」`, {
      eventType: pendingFree.event_type,
      source: rec(pendingFree.source).mode,
      hasAsp: Object.keys(asp).length > 0,
      confirmReason: st.confirmReason,
      choices: choices.length,
      loc: locName, tick
    });

    // 每第 5 次奇遇测试一次主动放弃留档，其余交替用 ASP 或首个合法选项
    if (stats.ai.v2ProposalsSeen % 5 === 0 && eventId) {
      const d = await api('POST', '/host/free-encounter/discard', { event_id: eventId });
      bump('free_discard');
      if (d.ok && d.data.ok) stats.ai.discarded++;
      log('ACT', `主动放弃奇遇「${title}」`, { ok: d.data.ok, ms: d.ms, tick });
      return;
    }

    const useAsp = Object.keys(asp).length > 0 && stats.ai.v2ProposalsSeen % 2 === 1;
    const choiceId = useAsp ? 'ASP' : str(choices[0]?.id, 'A');
    const r = await api('POST', '/free-encounter/resolve', { choiceId, event_id: eventId || undefined });
    bump(useAsp ? 'free_resolve_asp' : 'free_resolve_choice');
    if (r.ok && r.data.ok) {
      if (useAsp) stats.ai.aspResolved++; else stats.ai.choiceResolved++;
      if (r.data.aiUsed === true) stats.ai.narrationAiUsed++; else stats.ai.narrationFallbackRule++;
      log('AI', `奇遇结算完成「${title}」 choice=${choiceId}`, {
        aiUsed: r.data.aiUsed, ms: r.ms,
        ruleText: str(r.data.ruleText).slice(0, 120),
        narration: r.data.aiUsed ? str(r.data.narration).slice(0, 100) : undefined
      });
    } else {
      recordAnomaly('free_resolve_failed', `title=${title} choice=${choiceId} err=${str(r.data.error) || r.error}`);
    }
    return;
  }

  // 3) 处理固定奇遇断点（与 web/src/main.ts 一致：type='encounter', id=String(choice.index)）
  const enc = rec(snap.encounter);
  if (Object.keys(enc).length) {
    const choices = arr(enc.choices).map(rec);
    const idx = choices.length ? String(num(choices[0]?.index, 0)) : '0';
    const r = await api('POST', '/action', { type: 'encounter', id: idx });
    bump('fixed_encounter');
    stats.features.fixedEncountersHandled++;
    log('ACT', `处理固定奇遇「${str(enc.title)}」`, { choiceIndex: idx, ok: r.ok, err: r.error, ms: r.ms, tick });
    return;
  }

  // 4) 处理待领战利品
  const pendingRewards = arr(st.pendingRewards).map(rec);
  if (pendingRewards.length) {
    const item = pendingRewards[0]!;
    const r = await api('POST', '/pending-rewards/claim', { id: num(item.id) });
    bump('claim_reward');
    if (r.ok && r.data.ok) {
      stats.features.pendingRewardsClaimed++;
      log('ACT', `领取待领物 ${str(item.itemName)}`, { ms: r.ms, tick });
    } else if (str(r.data.error) === 'bag_full') {
      await api('POST', '/pending-rewards/discard', { id: num(item.id) });
      log('ACT', `背包已满，放弃待领物 ${str(item.itemName)}`, { tick });
    }
    return;
  }

  // 5) 拆阅未拆来信
  const sealed = arr(engine.chronicle).map(rec).find(e => e.kind === 'letter' && num(e.opened) === 0);
  if (sealed) {
    const id = str(sealed.id);
    const r = await api('POST', '/host/letter/open', { id });
    bump('open_letter');
    if (r.ok && r.data.ok) {
      stats.features.lettersOpened++;
      log('ACT', `拆阅故人来信「${str(sealed.title)}」`, { ms: r.ms, tick });
    } else {
      recordAnomaly('letter_open_failed', `id=${id} err=${r.error}`);
    }
    return;
  }

  // 6) 检查当地可抢夺的稀缺资源
  if (stepNo % 4 === 1) {
    const scRes = await api('GET', '/scarce-resources');
    const items = arr(scRes.data.items).map(rec);
    const openHere = items.find(it => it.status === 'open' && it.isAtLocation === true && !it.myClaim);
    if (openHere) {
      const bid = await api('POST', '/scarce-resources/bid', { resource_id: str(openHere.resourceId) });
      bump('scarce_bid');
      stats.features.scarceBids++;
      if (bid.ok && bid.data.ok && bid.data.status === 'won') stats.features.scarceWins++;
      log('ACT', `稀缺争锋「${str(openHere.title)}」`, { ok: bid.data.ok, status: bid.data.status, msg: bid.data.message, ms: bid.ms, tick });
      return;
    }
  }

  // 7) 周期性检查新功能只读面板：传记 + 事实追溯 + 故人与宿敌 + 久别摘要
  if (stepNo % 12 === 0) {
    const bio = await api('GET', '/host/chronicle?kind=all');
    stats.features.chronicleQueries++;
    const entries = arr(bio.data.entries).map(rec);
    const firstOpened = entries.find(e => num(e.opened) === 1);
    if (firstOpened) {
      const tr = await api('GET', `/host/chronicle/${encodeURIComponent(str(firstOpened.id))}/fact`);
      if (tr.ok && tr.data.ok && rec(tr.data.fact).id) stats.features.factTracesOk++;
      else { stats.features.factTracesFail++; recordAnomaly('fact_trace_empty', `entry=${str(firstOpened.id)}`); }
    }
    const bonds = await api('GET', '/host/bonds');
    stats.features.bondsQueries++;
    const sum = await api('GET', '/host/return-summary');
    if (sum.ok && num(sum.data.elapsedTicks) > 0) {
      const ack = await api('POST', '/host/return-summary/ack', {});
      if (ack.ok) stats.features.summaryAcks++;
    }
    log('INFO', `巡检传记/羁绊/摘要`, {
      chronicleCount: entries.length,
      bondsCount: arr(bonds.data.bonds).length,
      elapsedTicks: sum.data.elapsedTicks,
      day, tick
    });
    return;
  }

  // 8) 周期性切换志向 & 授权边界体验
  if (stepNo % 18 === 0) {
    const nextAsp = ASPIRATIONS[(Math.floor(stepNo / 18)) % ASPIRATIONS.length]!;
    const r = await api('PATCH', '/host/config', { aspiration: nextAsp });
    if (r.ok) stats.features.aspirationsSwitched++;
    bump('switch_aspiration');
    log('ACT', `切换此生所求 -> ${nextAsp}`, { ms: r.ms, tick });
    return;
  }
  if (stepNo % 25 === 0) {
    const on = (stepNo / 25) % 2 === 1;
    const r = await api('PATCH', '/host/config', { autoPolicy: { allowSafeRetreat: on, allowSafeClaim: on } });
    if (r.ok) stats.features.policyToggles++;
    bump('toggle_policy');
    log('ACT', `切换托管授权边界 allowSafeRetreat/Claim=${on}`, { ms: r.ms, tick });
    return;
  }

  // 9) 低精力或周期性歇息（触发故人来信）
  const stamina = rec(player.stamina);
  if (num(stamina.cur, 60) < 12 || stepNo % 15 === 5) {
    const r = await api('POST', '/action', { type: 'rest' });
    bump('rest');
    log('ACT', `歇息`, { loc: locName, ok: r.data.ok, ms: r.ms, tick });
    return;
  }

  // 10) 与在场醒着的 NPC 交谈（建立交情、触发重逢）
  const npcs = arr(snap.npcs).map(rec).filter(n => !n.restLabel);
  if (npcs.length > 0 && stepNo % 7 === 2) {
    const target = npcs[stepNo % npcs.length]!;
    const r = await api('POST', '/action', { type: 'talk', id: str(target.id) });
    bump('talk');
    log('ACT', `与 ${str(target.name)} 交谈`, { loc: locName, ok: r.data.ok, ms: r.ms, tick });
    return;
  }

  // 11) 其余步骤：交替执行「托管单步（触发世界事件）」与「自由四处游历」
  if (stepNo % 3 !== 0) {
    const r = await api('POST', '/host/step', {});
    bump('host_step');
    const paused = r.data.paused === true;
    const reason = str(r.data.pauseReason);
    const waiting = r.data.waiting === true;
    log('ACT', `托管单步`, {
      loc: locName, paused, pauseReason: reason || undefined, waiting: waiting || undefined,
      fallbackToFixedPool: r.data.fallbackToFixedPool || undefined, ms: r.ms, tick
    });
    if (r.data.error) recordAnomaly('host_step_error', `step=${stepNo} err=${str(r.data.error)}`);
    return;
  }

  // 主动四处游历（沿合法出口移动）
  const exits = Object.entries(rec(here.exits)).filter(([, v]) => typeof v === 'string');
  if (exits.length > 0) {
    const [dir, dest] = exits[stepNo % exits.length]!;
    const r = await api('POST', '/action', { type: 'move', dir });
    bump('move');
    log('ACT', `移动 ${dir} -> ${String(dest)}`, { from: locName, ok: r.data.ok, ms: r.ms, tick });
  } else {
    const r = await api('POST', '/action', { type: 'explore' });
    bump('explore');
    log('ACT', `原地探索`, { loc: locName, ok: r.data.ok, ms: r.ms, tick });
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]!;
}

async function main(): Promise<void> {
  log('INFO', `启动 1 小时真人模拟操作`, { base: BASE, durationMin: DURATION_MIN, minGapMs: MIN_GAP_MS, maxGapMs: MAX_GAP_MS, logPath: LOG_PATH });
  const guest = await api('POST', '/auth/guest', {});
  token = str(guest.data.token);
  if (!guest.ok || !token) {
    log('ERR', `游客登录失败`, { status: guest.status, err: guest.error });
    process.exitCode = 1;
    return;
  }
  stats.playerName = str(rec(guest.data.player).name, '无名');
  await api('PATCH', '/host/config', { strategy: 'travel', aspiration: 'sword', path: ['zhenzhong', 'guandao', 'shanlin', 'yaopu', 'jiushi'] });

  const initSt = await api('GET', '/host/status');
  const initW = rec(rec(initSt.data.snapshot).world);
  stats.startWorld = { day: num(initW.day), tick: num(initW.tick) };
  stats.endWorld = { ...stats.startWorld };

  const aiStart = await readAiUsage();
  stats.ai.startCalls = aiStart.calls;
  stats.ai.startFallback = aiStart.fallback;
  stats.ai.startInTok = aiStart.inTok;
  stats.ai.startOutTok = aiStart.outTok;
  log('INFO', `角色「${stats.playerName}」就绪`, { startWorld: stats.startWorld, aiStart });

  const deadline = Date.now() + DURATION_MIN * 60 * 1000;
  while (!stopRequested && Date.now() < deadline) {
    try {
      await runOneStep();
    } catch (e) {
      recordAnomaly('step_exception', e instanceof Error ? e.message : String(e));
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0 || stopRequested) break;
    await sleep(Math.min(remaining, randomGap()));
  }

  const aiEnd = await readAiUsage();
  stats.ai.endCalls = aiEnd.calls;
  stats.ai.endFallback = aiEnd.fallback;
  stats.ai.endInTok = aiEnd.inTok;
  stats.ai.endOutTok = aiEnd.outTok;
  stats.endedAt = new Date().toISOString();

  const sortedLat = [...stats.http.latenciesMs].sort((a, b) => a - b);
  const report = {
    ...stats,
    http: {
      total: stats.http.total,
      ok: stats.http.ok,
      fail4xx: stats.http.fail4xx,
      fail5xx: stats.http.fail5xx,
      networkErr: stats.http.networkErr,
      latencyMs: {
        p50: percentile(sortedLat, 0.5),
        p95: percentile(sortedLat, 0.95),
        max: sortedLat[sortedLat.length - 1] ?? 0
      }
    },
    aiDelta: {
      calls: Math.max(0, stats.ai.endCalls - stats.ai.startCalls),
      fallback: Math.max(0, stats.ai.endFallback - stats.ai.startFallback),
      inTok: Math.max(0, stats.ai.endInTok - stats.ai.startInTok),
      outTok: Math.max(0, stats.ai.endOutTok - stats.ai.startOutTok)
    }
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(report, null, 2), 'utf8');
  log('INFO', `1 小时真人模拟结束`, {
    steps: stepNo,
    worldElapsedTicks: stats.endWorld.tick - stats.startWorld.tick,
    httpTotal: report.http.total,
    httpErrors: report.http.fail4xx + report.http.fail5xx + report.http.networkErr,
    aiDeltaCalls: report.aiDelta.calls,
    v2ProposalsSeen: stats.ai.v2ProposalsSeen,
    anomalies: stats.anomalies.length,
    summaryPath: SUMMARY_PATH
  });
  logStream.end();
}

await main();
