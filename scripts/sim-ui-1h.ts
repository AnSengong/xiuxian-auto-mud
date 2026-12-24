/**
 * 真实浏览器页面 1 小时全量点击交互测试脚本（直连本地 http://localhost:3100/）。
 *
 * 原理：
 * - 启动独立临时 profile 的本机 Chrome（headless + CDP），不干扰用户自己的浏览器标签页与存档。
 * - 使用 Node 22 原生 fetch + WebSocket 驱动真实页面 DOM 点击、输入、弹窗切换、滚动与托管推进。
 * - 每 22~28 秒执行一步真人节奏操作，全程监听 console error、未捕获异常、HTTP 4xx/5xx、慢请求、
 *   以及页面是否出现英文枚举泄漏/上翻跳滚/残留暂停卡片等 UI 回归。
 * - 完整日志写入 data/sim-ui-1h-<ts>.log，结束报告写入 data/sim-ui-1h-<ts>-summary.json（均已 gitignore）。
 *
 * 用法：
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-ui-1h.ts --duration-min 60
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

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

const TARGET_URL = argStr('--url', 'http://localhost:3100/');
const DURATION_MIN = argNum('--duration-min', 60);
const MIN_GAP_MS = argNum('--min-gap-ms', 22000);
const MAX_GAP_MS = argNum('--max-gap-ms', 28000);
const CDP_PORT = argNum('--port', 9333);
const HEADLESS = args.includes('--headless');

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const LOG_PATH = path.join(DATA_DIR, `sim-ui-1h-${stamp}.log`);
const SUMMARY_PATH = path.join(DATA_DIR, `sim-ui-1h-${stamp}-summary.json`);
const PROFILE_DIR = path.join(os.tmpdir(), `xiuxian-ui-soak-${process.pid}-${Date.now()}`);

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: 'INFO' | 'ACT' | 'AI' | 'UI' | 'WARN' | 'ERR', msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (level === 'INFO' || level === 'WARN' || level === 'ERR') console.log(line);
}

const stats = {
  startedAt: new Date().toISOString(),
  endedAt: '',
  durationMinTarget: DURATION_MIN,
  targetUrl: TARGET_URL,
  logPath: LOG_PATH,
  summaryPath: SUMMARY_PATH,
  playerName: '',
  startClock: '',
  endClock: '',
  steps: 0,
  actions: {} as Record<string, number>,
  http: { total: 0, ok: 0, fail4xx: 0, fail5xx: 0, netFail: 0, slowCount: 0 },
  consoleErrors: [] as Array<{ at: string; text: string }>,
  uiChecks: {
    birthLogOk: false,
    freshSummaryOk: false,
    scrollLockPassed: 0,
    scrollLockFailed: 0,
    fusedCardsSeen: 0,
    factFoldExpanded: 0,
    englishLeaks: 0,
    residualPauseCards: 0
  },
  features: {
    v2Seen: 0, v2AspClicked: 0, v2ChoiceClicked: 0, v2Discarded: 0,
    fixedEncounters: 0, battleTurns: 0, rewardsClaimed: 0,
    lettersOpened: 0, freeChatsSent: 0, bagItemsUsed: 0,
    bioChecks: 0, factTraces: 0, bondsChecks: 0, summaryAcks: 0,
    settingsChecks: 0, routeUpdates: 0, policyToggles: 0,
    aspirationsSwitched: 0, scarceBids: 0, autoHostBursts: 0
  },
  aiStart: { calls: 0, fallback: 0, inTok: 0, outTok: 0 },
  aiEnd: { calls: 0, fallback: 0, inTok: 0, outTok: 0 },
  anomalies: [] as Array<{ at: string; kind: string; detail: string }>
};

function bump(k: string): void { stats.actions[k] = (stats.actions[k] ?? 0) + 1; }
function anomaly(kind: string, detail: string): void {
  stats.anomalies.push({ at: new Date().toISOString(), kind, detail });
  log('WARN', `ANOMALY:${kind} ${detail}`);
}
function sleep(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
function randomGap(): number { return MIN_GAP_MS + Math.floor(Math.random() * Math.max(1, MAX_GAP_MS - MIN_GAP_MS)); }

class CdpClient {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
        if (typeof msg.id === 'number') {
          const p = this.pending.get(msg.id);
          if (p) {
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(msg.error.message ?? 'cdp_error'));
            else p.resolve(msg.result);
          }
        } else if (msg.method) {
          const arr = this.listeners.get(msg.method);
          if (arr) for (const fn of arr) fn(msg.params ?? {});
        }
      } catch { /* ignore */ }
    });
  }

  on(method: string, fn: (params: Record<string, unknown>) => void): void {
    const arr = this.listeners.get(method) ?? [];
    arr.push(fn);
    this.listeners.set(method, arr);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`cdp_timeout:${method}`));
      }, 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v as T); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJson<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{ result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
      'Runtime.evaluate',
      { expression: `(() => { ${expression} })()`, returnByValue: true, awaitPromise: true }
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'eval_exception');
    }
    return res.result?.value as T;
  }

  close(): void { try { this.ws.close(); } catch { /* ignore */ } }
}

async function readAiUsageApi(): Promise<{ calls: number; fallback: number; inTok: number; outTok: number }> {
  try {
    const r = await fetch(new URL('/api/ai/status', TARGET_URL).toString(), { signal: AbortSignal.timeout(8000) });
    const d = await r.json() as { usageToday?: { calls?: number; fallbackCalls?: number; inputTokens?: number; outputTokens?: number } };
    const u = d.usageToday ?? {};
    return {
      calls: Number(u.calls ?? 0),
      fallback: Number(u.fallbackCalls ?? 0),
      inTok: Number(u.inputTokens ?? 0),
      outTok: Number(u.outputTokens ?? 0)
    };
  } catch {
    return { calls: 0, fallback: 0, inTok: 0, outTok: 0 };
  }
}

async function waitIdle(cdp: CdpClient, maxMs = 28000): Promise<void> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const busy = await cdp.evalJson<boolean>(`
      const wait = document.querySelector('.wait-chip');
      const stepBtn = document.querySelector('[data-act="host-step"]');
      return Boolean(wait) || Boolean(stepBtn && stepBtn.hasAttribute('disabled'));
    `);
    if (!busy) return;
    await sleep(300);
  }
  anomaly('ui_busy_timeout', `UI stayed busy for >${maxMs}ms`);
}

const ASPIRATIONS = ['sword', 'alchemy', 'wander', 'cultivate', 'trade', 'sect', 'outlaw'] as const;
const CHAT_LINES = [
  '近日镇上可有什么新鲜传闻？',
  '道友安好，近来修行可还顺遂？',
  '不知官道与山林一带近来可还太平？',
  '方才路过此处，特来讨杯水酒叙叙旧。',
  '前辈可曾听说附近有什么机缘或异动？'
];

let stopRequested = false;
process.on('SIGINT', () => { stopRequested = true; log('INFO', '收到 SIGINT，准备收尾...'); });
process.on('SIGTERM', () => { stopRequested = true; log('INFO', '收到 SIGTERM，准备收尾...'); });

async function auditVisibleUi(cdp: CdpClient): Promise<void> {
  const check = await cdp.evalJson<{
    clock: string;
    playerName: string;
    loc: string;
    engLeak: string | null;
    dupDay: boolean;
    hasResidualPause: boolean;
  }>(`
    const clock = document.querySelector('.clock')?.textContent?.trim() ?? '';
    const playerName = document.querySelector('.role-name')?.textContent?.trim() ?? '';
    const loc = document.querySelector('.loc-chip')?.textContent?.trim() ?? '';
    const bodyText = document.body?.innerText ?? '';
    const leak = bodyText.match(/(?:检定\\s*(?:sense|insight|luck|resolve)|断点原因：(?:free_encounter|encounter|battle|pending_reward)|托管暂停：(free_encounter|encounter|battle|pending_reward))/);
    const dupDay = /第\\s*\\d+\\s*日\\s*·\\s*第\\s*\\d+\\s*日/.test(clock);
    const hasPendingCard = Boolean(document.querySelector('[data-act="free-choice"], [data-act="encounter-choice"], [data-act="battle-opt"], [data-act="claim"]'));
    const hasPauseCard = Array.from(document.querySelectorAll('.dock-card h4')).some(h => h.textContent?.includes('托管已暂停'));
    return { clock, playerName, loc, engLeak: leak ? leak[0] : null, dupDay, hasResidualPause: !hasPendingCard && hasPauseCard };
  `);
  if (check.playerName) stats.playerName = check.playerName;
  if (check.clock) {
    if (!stats.startClock) stats.startClock = check.clock;
    stats.endClock = check.clock;
  }
  if (check.dupDay) anomaly('dup_day_clock', check.clock);
  if (check.engLeak) {
    stats.uiChecks.englishLeaks++;
    anomaly('english_enum_leak', check.engLeak);
  }
  if (check.hasResidualPause) {
    // 只有非手动暂停且无待决卡才算残留（若我们刚刚手动点了暂停托管则忽略）
    stats.uiChecks.residualPauseCards++;
  }
}

async function runOneStep(cdp: CdpClient): Promise<void> {
  stats.steps++;
  const step = stats.steps;

  // 若有未关闭弹窗，先关闭
  const openMask = await cdp.evalJson<boolean>(`
    const m = document.querySelector('.modal-mask');
    if (m) { m.click(); return true; }
    return false;
  `);
  if (openMask) await sleep(200);

  await auditVisibleUi(cdp);

  const page = await cdp.evalJson<{
    loc: string;
    clock: string;
    running: boolean;
    hasBattle: boolean;
    hasV2: boolean;
    v2Title: string;
    hasAsp: boolean;
    v2Hints: string[];
    hasFixedEnc: boolean;
    fixedTitle: string;
    hasPendingReward: boolean;
    sealedLetterTitle: string;
    scarceReadyTitle: string;
    npcNames: string[];
    usableItem: string;
    staminaLow: boolean;
    exitsCount: number;
    hasRestQuick: boolean;
  }>(`
    const loc = document.querySelector('.loc-chip')?.textContent?.trim() ?? '';
    const clock = document.querySelector('.clock')?.textContent?.trim() ?? '';
    const running = Boolean(document.querySelector('[data-act="host-pause"]'));
    const hasBattle = Boolean(document.querySelector('[data-act="battle-opt"]'));
    const v2Btn = document.querySelector('[data-act="free-choice"]');
    const hasV2 = Boolean(v2Btn);
    const v2Card = v2Btn?.closest('.dock-card');
    const v2Title = v2Card?.querySelector('h4')?.textContent?.trim() ?? '';
    const hasAsp = Boolean(document.querySelector('.asp-choice'));
    const v2Hints = Array.from(document.querySelectorAll('[data-act="free-choice"] .hint')).map(e => e.textContent?.trim() ?? '');
    const fixedBtn = document.querySelector('[data-act="encounter-choice"]');
    const hasFixedEnc = Boolean(fixedBtn);
    const fixedTitle = fixedBtn?.closest('.dock-card')?.querySelector('h4')?.textContent?.trim() ?? '';
    const hasPendingReward = Boolean(document.querySelector('.dock [data-act="claim"]'));
    const sealed = document.querySelector('.life-row.sealed strong');
    const sealedLetterTitle = sealed?.textContent?.trim() ?? '';
    const scarceBtn = document.querySelector('[data-act="scarce-bid"]:not([disabled])');
    const scarceReadyTitle = scarceBtn?.closest('.scarce-card')?.querySelector('strong')?.textContent?.trim()
      ?? scarceBtn?.textContent?.trim() ?? '';
    const npcNames = Array.from(document.querySelectorAll('.scene-chip.npc')).map(e => e.textContent?.trim() ?? '');
    const useBtn = document.querySelector('[data-act="item-use"]:not([disabled])');
    const usableItem = useBtn?.getAttribute('data-name') ?? '';
    const kvList = Array.from(document.querySelectorAll('#slot-left .kv'));
    let staminaLow = false;
    for (const kv of kvList) {
      if (kv.textContent?.includes('精力')) {
        const m = kv.textContent.match(/(\\d+)\\s*\\/\\s*(\\d+)/);
        if (m && Number(m[1]) < 15) staminaLow = true;
      }
    }
    const exitsCount = document.querySelectorAll('[data-act="exit"]').length;
    const hasRestQuick = Array.from(document.querySelectorAll('[data-act="quick"]')).some(b => b.textContent?.trim() === '歇息');
    return { loc, clock, running, hasBattle, hasV2, v2Title, hasAsp, v2Hints, hasFixedEnc, fixedTitle, hasPendingReward, sealedLetterTitle, scarceReadyTitle, npcNames, usableItem, staminaLow, exitsCount, hasRestQuick };
  `);

  // 1) 战斗断点优先点击出招
  if (page.hasBattle) {
    const label = await cdp.evalJson<string>(`
      const btns = Array.from(document.querySelectorAll('[data-act="battle-opt"]:not([disabled])'));
      const pick = btns.find(b => b.getAttribute('data-name') === 'attack') ?? btns[0];
      if (!pick) return '';
      const txt = pick.querySelector('.label')?.textContent?.trim() ?? pick.textContent?.trim() ?? '';
      pick.click();
      return txt;
    `);
    await waitIdle(cdp);
    bump('battle_turn');
    stats.features.battleTurns++;
    log('ACT', `页面点击战斗出招「${label}」`, { loc: page.loc, clock: page.clock });
    return;
  }

  // 2) V2 世界奇遇卡片点击拍板或放弃 + 验证融合卡片
  if (page.hasV2) {
    stats.features.v2Seen++;
    const badHint = page.v2Hints.find(h => /\b(sense|insight|luck|resolve)\b/.test(h));
    if (badHint) {
      stats.uiChecks.englishLeaks++;
      anomaly('v2_hint_english', badHint);
    }
    log('AI', `页面出现世界奇遇「${page.v2Title}」`, {
      loc: page.loc, hasAsp: page.hasAsp, choices: page.v2Hints.length, clock: page.clock
    });

    if (stats.features.v2Seen % 5 === 0) {
      await cdp.evalJson(`document.querySelector('[data-act="free-discard"]')?.click();`);
      await waitIdle(cdp);
      bump('v2_discard');
      stats.features.v2Discarded++;
      log('ACT', `页面点击放弃奇遇「${page.v2Title}」`, { loc: page.loc });
      return;
    }

    const useAsp = page.hasAsp && stats.features.v2Seen % 2 === 1;
    const t0 = Date.now();
    await cdp.evalJson(`
      const btn = ${useAsp ? "document.querySelector('.asp-choice')" : "document.querySelector('[data-act=\"free-choice\"]')"};
      btn?.click();
    `);
    await waitIdle(cdp, 28000);
    const ms = Date.now() - t0;
    bump(useAsp ? 'v2_asp' : 'v2_choice');
    if (useAsp) stats.features.v2AspClicked++; else stats.features.v2ChoiceClicked++;

    // 验证融合宣纸卡 & 展开原始规则事实
    const fused = await cdp.evalJson<{ tag: string; title: string; body: string; badges: number; expanded: boolean; residualPause: boolean }>(`
      const cards = Array.from(document.querySelectorAll('#narrative .log-entry.encounter'));
      const last = cards[cards.length - 1];
      let expanded = false;
      if (last) {
        const det = last.querySelector('details.fact-fold');
        if (det) { det.querySelector('summary')?.click(); expanded = det.hasAttribute('open'); }
      }
      const residualPause = Array.from(document.querySelectorAll('.dock-card h4')).some(h => h.textContent?.includes('托管已暂停'));
      return {
        tag: last?.querySelector('.meta .chip')?.textContent?.trim() ?? '',
        title: last?.querySelector('.log-title')?.textContent?.trim() ?? '',
        body: last?.querySelector('.body')?.textContent?.trim()?.slice(0, 90) ?? '',
        badges: last?.querySelectorAll('.log-badges .chip').length ?? 0,
        expanded,
        residualPause
      };
    `);
    if (fused.title) stats.uiChecks.fusedCardsSeen++;
    if (fused.expanded) stats.uiChecks.factFoldExpanded++;
    if (fused.residualPause) anomaly('residual_pause_after_v2', `title=${page.v2Title}`);
    log('AI', `页面拍板完成「${page.v2Title}」(${useAsp ? 'ASP' : 'A'})`, { ms, ...fused });
    return;
  }

  // 3) 途遇抉择（固定奇遇）
  if (page.hasFixedEnc) {
    await cdp.evalJson(`document.querySelector('[data-act="encounter-choice"]')?.click();`);
    await waitIdle(cdp);
    bump('fixed_encounter');
    stats.features.fixedEncounters++;
    log('ACT', `页面点击途遇抉择「${page.fixedTitle}」`, { loc: page.loc });
    return;
  }

  // 4) 待领战利品
  if (page.hasPendingReward) {
    await cdp.evalJson(`document.querySelector('.dock [data-act="claim"]')?.click();`);
    await waitIdle(cdp);
    const stillPending = await cdp.evalJson<boolean>(`return Boolean(document.querySelector('.dock [data-act="claim"]'));`);
    if (stillPending) {
      await cdp.evalJson(`document.querySelector('.dock [data-act="discard"]')?.click();`);
      await waitIdle(cdp);
      log('ACT', `行囊已满，页面点击放弃待领物`, { loc: page.loc });
    } else {
      stats.features.rewardsClaimed++;
      log('ACT', `页面点击领取待领战利品`, { loc: page.loc });
    }
    bump('pending_reward');
    return;
  }

  // 5) 拆阅未拆来信
  if (page.sealedLetterTitle) {
    await cdp.evalJson(`document.querySelector('.life-row.sealed')?.click();`);
    await waitIdle(cdp);
    bump('open_letter');
    stats.features.lettersOpened++;
    log('ACT', `页面点击拆阅来信「${page.sealedLetterTitle}」`, { loc: page.loc, clock: page.clock });
    return;
  }

  // 6) 稀缺争锋
  if (page.scarceReadyTitle) {
    await cdp.evalJson(`document.querySelector('[data-act="scarce-bid"]:not([disabled])')?.click();`);
    await waitIdle(cdp);
    bump('scarce_bid');
    stats.features.scarceBids++;
    log('ACT', `页面点击稀缺争锋「${page.scarceReadyTitle}」`, { loc: page.loc, clock: page.clock });
    return;
  }

  // 7) 周期性页面巡检：传记+溯源 / 故人与宿敌 / 久别摘要 / 设置三标签 / 滚动锁测试
  if (step % 15 === 6) {
    // 传记 + 原始事实追溯
    await cdp.evalJson(`document.querySelector('[data-act="open-bio"]')?.click();`);
    await sleep(600);
    const traced = await cdp.evalJson<{ entries: number; factText: string }>(`
      const rows = Array.from(document.querySelectorAll('.bio-list .life-row:not(.sealed)'));
      if (rows[0]) rows[0].click();
      return { entries: rows.length, factText: '' };
    `);
    await sleep(300);
    const factInfo = await cdp.evalJson<string>(`
      const tr = document.querySelector('[data-act="bio-trace"]');
      if (tr) { tr.click(); return 'clicked'; }
      return '';
    `);
    let factLine = '';
    if (factInfo === 'clicked') {
      await sleep(500);
      factLine = await cdp.evalJson<string>(`return document.querySelector('.bio-fact')?.textContent?.trim()?.slice(0, 80) ?? '';`);
      if (factLine) stats.features.factTraces++;
    }
    await cdp.evalJson(`document.querySelector('[data-act="close-bio"]')?.click();`);
    stats.features.bioChecks++;
    bump('bio_inspect');
    log('UI', `页面巡检传记与溯源`, { entries: traced.entries, factLine: factLine || undefined });
    return;
  }

  if (step % 15 === 11) {
    // 故人与宿敌 + 久别摘要 + 已知悉
    await cdp.evalJson(`document.querySelector('[data-act="open-bonds"]')?.click();`);
    await sleep(500);
    const bondsCount = await cdp.evalJson<number>(`return document.querySelectorAll('.modal .bio-item').length;`);
    await cdp.evalJson(`document.querySelector('[data-act="close-bonds"]')?.click();`);
    stats.features.bondsChecks++;

    await sleep(250);
    await cdp.evalJson(`document.querySelector('[data-act="open-summary"]')?.click();`);
    await sleep(500);
    const sumText = await cdp.evalJson<string>(`return document.querySelector('.modal .bio-fact')?.textContent?.trim() ?? '';`);
    await cdp.evalJson(`document.querySelector('[data-act="ack-summary"]')?.click();`);
    await waitIdle(cdp);
    stats.features.summaryAcks++;
    bump('bonds_and_summary');
    log('INFO', `页面巡检羁绊与久别摘要`, { bondsCount, sumText, clock: page.clock });
    return;
  }

  if (step % 24 === 17) {
    // 设置弹窗三标签页巡检 + 上翻防跳滚验证
    await cdp.evalJson(`document.querySelector('[data-act="open-settings"]')?.click();`);
    await sleep(400);
    await cdp.evalJson(`document.querySelector('[data-act="settings-tab"][data-tab="monitor"]')?.click();`);
    await sleep(500);
    const monText = await cdp.evalJson<string>(`return document.querySelector('.modal')?.innerText?.slice(0, 140) ?? '';`);
    await cdp.evalJson(`document.querySelector('[data-act="close-settings"]')?.click();`);
    stats.features.settingsChecks++;

    // 上翻滚动锁测试（跨越 1 次 2.6s 轮询）
    const scrollCheck = await cdp.evalJson<{ tested: boolean; before: number; after: number }>(`
      const nav = document.getElementById('narrative');
      if (!nav || nav.scrollHeight <= nav.clientHeight + 120) return { tested: false, before: 0, after: 0 };
      nav.scrollTop = Math.max(0, nav.scrollHeight - nav.clientHeight - 220);
      const before = nav.scrollTop;
      await new Promise(r => setTimeout(r, 3400));
      const after = nav.scrollTop;
      nav.scrollTop = nav.scrollHeight;
      return { tested: true, before, after };
    `);
    if (scrollCheck.tested) {
      if (Math.abs(scrollCheck.after - scrollCheck.before) <= 2) stats.uiChecks.scrollLockPassed++;
      else {
        stats.uiChecks.scrollLockFailed++;
        anomaly('scroll_jumped_on_poll', `before=${scrollCheck.before} after=${scrollCheck.after}`);
      }
    }
    bump('settings_and_scroll');
    log('UI', `页面巡检设置监控与滚动锁`, { scrollCheck, hasMonitor: monText.includes('今日调用与预算') });
    return;
  }

  // 8) 周期性体验：自由 NPC 搭话 / 切换志向 / 游历路线芯片 / 授权边界复选框 / 背包使用
  if (page.npcNames.length > 0 && step % 8 === 2) {
    const line = CHAT_LINES[step % CHAT_LINES.length]!;
    const picked = await cdp.evalJson<string>(`
      const chips = Array.from(document.querySelectorAll('.scene-chip.npc'));
      const chip = chips[${step} % chips.length];
      if (!chip) return '';
      chip.click();
      return chip.textContent?.trim() ?? '';
    `);
    await sleep(200);
    await cdp.evalJson(`
      const inp = document.getElementById('talk-input');
      if (inp) {
        inp.value = ${JSON.stringify(line)};
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const btn = document.querySelector('.talk-bar button[type="submit"]');
      btn?.click();
    `);
    await waitIdle(cdp);
    bump('free_chat');
    stats.features.freeChatsSent++;
    log('ACT', `页面与「${picked}」自由搭话`, { line, loc: page.loc });
    return;
  }

  if (step % 19 === 0) {
    const nextAsp = ASPIRATIONS[Math.floor(step / 19) % ASPIRATIONS.length]!;
    await cdp.evalJson(`
      const sel = document.querySelector('select[data-cfg="aspiration"]');
      if (sel) { sel.value = ${JSON.stringify(nextAsp)}; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    `);
    await waitIdle(cdp);
    bump('switch_aspiration');
    stats.features.aspirationsSwitched++;
    log('ACT', `页面切换此生所求 -> ${nextAsp}`, { loc: page.loc });
    return;
  }

  if (step % 23 === 0) {
    // 切换路线芯片并保存
    await cdp.evalJson(`
      const chips = Array.from(document.querySelectorAll('[data-act="toggle-route"]'));
      const pick = chips[${step} % chips.length];
      pick?.click();
    `);
    await sleep(200);
    const saved = await cdp.evalJson<boolean>(`
      const btn = document.querySelector('[data-act="apply-path"]');
      if (btn) { btn.click(); return true; }
      return false;
    `);
    if (saved) {
      await waitIdle(cdp);
      stats.features.routeUpdates++;
      bump('route_update');
      log('ACT', `页面点击地点芯片更新游历路线`, { loc: page.loc });
      return;
    }
  }

  if (step % 27 === 0) {
    // 勾选托管授权边界
    const toggled = await cdp.evalJson<string>(`
      const boxes = Array.from(document.querySelectorAll('input[data-policy]'));
      const box = boxes[${step} % boxes.length];
      if (!box) return '';
      box.click();
      return box.getAttribute('data-policy') + '=' + box.checked;
    `);
    await sleep(400);
    stats.features.policyToggles++;
    bump('policy_toggle');
    log('ACT', `页面勾选托管授权边界 ${toggled}`, { loc: page.loc });
    return;
  }

  if (page.usableItem && step % 17 === 9) {
    await cdp.evalJson(`document.querySelector('[data-act="item-use"]:not([disabled])')?.click();`);
    await waitIdle(cdp);
    stats.features.bagItemsUsed++;
    bump('bag_use');
    log('ACT', `页面点击行囊使用「${page.usableItem}」`, { loc: page.loc });
    return;
  }

  // 9) 低精力或周期性歇息（触发故人来信）
  if ((page.staminaLow || step % 14 === 5) && page.hasRestQuick) {
    await cdp.evalJson(`
      const btn = Array.from(document.querySelectorAll('[data-act="quick"]')).find(b => b.textContent?.trim() === '歇息');
      btn?.click();
    `);
    await waitIdle(cdp);
    bump('rest');
    log('ACT', `页面点击「歇息」`, { loc: page.loc, clock: page.clock });
    return;
  }

  // 10) 每隔 30 步试跑一小段「开始托管」自动连跑 5 秒再暂停
  if (step % 30 === 14 && !page.running) {
    await cdp.evalJson(`document.querySelector('[data-act="host-start"]')?.click();`);
    await waitIdle(cdp);
    await sleep(5500);
    const stillRunning = await cdp.evalJson<boolean>(`return Boolean(document.querySelector('[data-act="host-pause"]'));`);
    if (stillRunning) {
      await cdp.evalJson(`document.querySelector('[data-act="host-pause"]')?.click();`);
      await waitIdle(cdp);
    }
    stats.features.autoHostBursts++;
    bump('auto_host_burst');
    log('ACT', `页面短时体验「开始托管 -> 自动推进 -> 暂停」`, { loc: page.loc, clock: page.clock });
    return;
  }

  // 11) 常规操作：70% 点顶栏「单步」（触发世界事件），30% 点底部「去处」漫步
  if (step % 3 !== 0) {
    const t0 = Date.now();
    await cdp.evalJson(`document.querySelector('[data-act="host-step"]')?.click();`);
    await waitIdle(cdp, 28000);
    const ms = Date.now() - t0;
    bump('host_step');
    log('ACT', `页面点击「单步」`, { loc: page.loc, ms, clock: page.clock });
    return;
  }

  if (page.exitsCount > 0) {
    const dest = await cdp.evalJson<string>(`
      const exits = Array.from(document.querySelectorAll('[data-act="exit"]'));
      const pick = exits[${step} % exits.length];
      if (!pick) return '';
      const label = pick.textContent?.trim() ?? '';
      pick.click();
      return label;
    `);
    await waitIdle(cdp);
    bump('move');
    log('ACT', `页面点击移动「${dest}」`, { from: page.loc, clock: page.clock });
  } else {
    await cdp.evalJson(`document.querySelector('[data-act="host-step"]')?.click();`);
    await waitIdle(cdp, 28000);
    bump('host_step');
    log('ACT', `页面点击「单步」`, { loc: page.loc, clock: page.clock });
  }
}

async function main(): Promise<void> {
  const chromePath = CHROME_CANDIDATES.find(p => fs.existsSync(p));
  if (!chromePath) {
    log('ERR', '未找到 Chrome/Edge 可执行文件');
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  log('INFO', `启动 1 小时真实页面点击模拟`, {
    url: TARGET_URL, durationMin: DURATION_MIN, minGapMs: MIN_GAP_MS, maxGapMs: MAX_GAP_MS,
    chrome: path.basename(chromePath), logPath: LOG_PATH
  });

  stats.aiStart = await readAiUsageApi();

  let chrome: ChildProcess | null = null;
  let cdp: CdpClient | null = null;

  try {
    const chromeArgs = [
      ...(HEADLESS ? ['--headless=new', '--disable-gpu'] : []),
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1360,920',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE_DIR}`,
      TARGET_URL
    ];
    chrome = spawn(chromePath, chromeArgs, { stdio: 'ignore' });

    // 等待 CDP 端口就绪
    let wsUrl = '';
    for (let i = 0; i < 40; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(2000) })).json() as Array<{ type?: string; url?: string; webSocketDebuggerUrl?: string }>;
        const target = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target?.webSocketDebuggerUrl) { wsUrl = target.webSocketDebuggerUrl; break; }
      } catch { /* retry */ }
      await sleep(300);
    }
    if (!wsUrl) throw new Error('chrome_cdp_not_ready');

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('cdp_ws_failed')), { once: true });
    });
    cdp = new CdpClient(ws);

    const reqTimes = new Map<string, { url: string; t0: number }>();
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const text = JSON.stringify(p.args ?? []).slice(0, 240);
        stats.consoleErrors.push({ at: new Date().toISOString(), text });
        anomaly('console_error', text);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      const text = JSON.stringify(p.exceptionDetails ?? {}).slice(0, 240);
      stats.consoleErrors.push({ at: new Date().toISOString(), text });
      anomaly('page_exception', text);
    });
    cdp.on('Network.requestWillBeSent', (p) => {
      const id = String(p.requestId ?? '');
      const url = String((p.request as { url?: string } | undefined)?.url ?? '');
      if (id && url.includes('/api/')) reqTimes.set(id, { url, t0: Date.now() });
    });
    cdp.on('Network.responseReceived', (p) => {
      const id = String(p.requestId ?? '');
      const resp = p.response as { status?: number; url?: string } | undefined;
      const url = String(resp?.url ?? '');
      if (!url.includes('/api/')) return;
      const status = Number(resp?.status ?? 0);
      const started = reqTimes.get(id);
      const ms = started ? Date.now() - started.t0 : 0;
      reqTimes.delete(id);
      stats.http.total++;
      if (status >= 200 && status < 300) stats.http.ok++;
      else if (status >= 500) { stats.http.fail5xx++; anomaly('http_5xx', `${status} ${url} (${ms}ms)`); }
      else if (status >= 400) { stats.http.fail4xx++; anomaly('http_4xx', `${status} ${url} (${ms}ms)`); }
      if (ms > 15000) { stats.http.slowCount++; anomaly('slow_api', `${url} took ${ms}ms`); }
    });
    cdp.on('Network.loadingFailed', (p) => {
      const id = String(p.requestId ?? '');
      const started = reqTimes.get(id);
      if (!started) return;
      reqTimes.delete(id);
      const errText = String(p.errorText ?? '');
      if (p.canceled === true) return;
      stats.http.netFail++;
      anomaly('network_failed', `${started.url} ${errText}`);
    });

    // 等待页面首屏渲染完毕（新游客登录完成）
    for (let i = 0; i < 40; i++) {
      const ready = await cdp.evalJson<boolean>(`return Boolean(document.querySelector('.role-name')?.textContent?.trim());`);
      if (ready) break;
      await sleep(300);
    }

    // 注入可视化点击高亮圈，方便实时观看每一步点击位置
    await cdp.evalJson(`
      if (!document.getElementById('sim-click-style')) {
        const st = document.createElement('style');
        st.id = 'sim-click-style';
        st.textContent = '.sim-hl { outline: 3px solid #d97706 !important; outline-offset: 2px !important; transition: outline .15s; }';
        document.head.appendChild(st);
        const origClick = HTMLElement.prototype.click;
        HTMLElement.prototype.click = function(...a) {
          try {
            this.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            this.classList.add('sim-hl');
            setTimeout(() => this.classList.remove('sim-hl'), 700);
          } catch {}
          return origClick.apply(this, a);
        };
      }
    `);

    // 首屏验：出生日志是否中文 + 新号久别摘要是否为 0 刻
    const bootCheck = await cdp.evalJson<{ name: string; loc: string; clock: string; birthText: string }>(`
      const name = document.querySelector('.role-name')?.textContent?.trim() ?? '';
      const loc = document.querySelector('.loc-chip')?.textContent?.trim() ?? '';
      const clock = document.querySelector('.clock')?.textContent?.trim() ?? '';
      const birthText = document.querySelector('#narrative')?.innerText?.slice(0, 140) ?? '';
      return { name, loc, clock, birthText };
    `);
    stats.playerName = bootCheck.name;
    stats.startClock = bootCheck.clock;
    stats.endClock = bootCheck.clock;
    stats.uiChecks.birthLogOk = bootCheck.birthText.includes('醒在悦来酒肆') && !bootCheck.birthText.includes('jiushi');
    if (!stats.uiChecks.birthLogOk) anomaly('birth_log_check', bootCheck.birthText);

    await cdp.evalJson(`document.querySelector('[data-act="open-summary"]')?.click();`);
    await sleep(500);
    const initSummary = await cdp.evalJson<string>(`return document.querySelector('.modal .bio-fact')?.textContent?.trim() ?? '';`);
    await cdp.evalJson(`document.querySelector('[data-act="close-summary"]')?.click();`);
    stats.uiChecks.freshSummaryOk = initSummary.includes('世界时钟未推进') || initSummary.includes('已过 0 刻');
    if (!stats.uiChecks.freshSummaryOk) anomaly('fresh_summary_check', initSummary);

    log('INFO', `浏览器角色「${stats.playerName}」就绪`, {
      loc: bootCheck.loc, clock: bootCheck.clock,
      birthLogOk: stats.uiChecks.birthLogOk, freshSummaryOk: stats.uiChecks.freshSummaryOk,
      aiStart: stats.aiStart
    });

    const deadline = Date.now() + DURATION_MIN * 60 * 1000;
    while (!stopRequested && Date.now() < deadline) {
      try {
        await runOneStep(cdp);
      } catch (e) {
        anomaly('step_exception', e instanceof Error ? e.message : String(e));
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0 || stopRequested) break;
      await sleep(Math.min(remaining, randomGap()));
    }

    stats.aiEnd = await readAiUsageApi();
    stats.endedAt = new Date().toISOString();

    const report = {
      ...stats,
      aiDelta: {
        calls: Math.max(0, stats.aiEnd.calls - stats.aiStart.calls),
        fallback: Math.max(0, stats.aiEnd.fallback - stats.aiStart.fallback),
        inTok: Math.max(0, stats.aiEnd.inTok - stats.aiStart.inTok),
        outTok: Math.max(0, stats.aiEnd.outTok - stats.aiStart.outTok)
      }
    };
    fs.writeFileSync(SUMMARY_PATH, JSON.stringify(report, null, 2), 'utf8');
    log('INFO', `1 小时真实页面点击模拟结束`, {
      steps: stats.steps,
      startClock: stats.startClock,
      endClock: stats.endClock,
      httpTotal: stats.http.total,
      httpErrors: stats.http.fail4xx + stats.http.fail5xx + stats.http.netFail,
      consoleErrors: stats.consoleErrors.length,
      v2Seen: stats.features.v2Seen,
      aiDeltaCalls: report.aiDelta.calls,
      anomalies: stats.anomalies.length,
      summaryPath: SUMMARY_PATH
    });
  } finally {
    cdp?.close();
    if (chrome && !chrome.killed) {
      try { chrome.kill(); } catch { /* ignore */ }
    }
    await sleep(400);
    try { fs.rmSync(PROFILE_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
    logStream.end();
  }
}

await main();
