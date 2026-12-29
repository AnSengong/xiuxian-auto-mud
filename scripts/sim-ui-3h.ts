/**
 * 3 小时新界面（方案 A · 沉浸卷轴流）全功能真实浏览器操作压测脚本
 *
 * 特点：
 * - 零外部依赖：直接用 Node 22 内置 WebSocket + 本地 Google Chrome 无头实例（1440x900 CDP）驱动真实 DOM；
 * - 沿用现有老账号（默认取 data/xiuxian.db 进度最深的修仙老号，不建一次性游客）；
 * - 覆盖新界面所有交互：顶栏单行/策略/托管/单步/久别摘要/账号/昼夜主题/快捷键/设置(含AI监控与字号)、
 *   左栏 2x2 数值/破境/行囊使用装卸/战利品/委托/演命/四维性情、中栏场景卡/风物志/NPC快捷卡(AI互动+赠礼+切磋+商铺)/
 *   野物逐回合战斗/隐世宗门与家族/游历纪实4分频+吸底按钮+当下实时卡/底部搭话+行事+3x3罗盘+拓扑图赶路、
 *   右栏5页签(江湖/大势/同行/坊市/传音)与全弹窗；
 * - 真实接入并监控 AI 大模型（ai_usage 表 + /api/ai/status 实时增量、模型、token、延迟、成功率）；
 * - 每轮校验方案 A 布局不变量（顶栏不折行、首屏四维可见、右栏不截断、0 水平溢出、0 控制台异常、0 HTTP 5xx）。
 *
 * 用法：
 *   node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/sim-ui-3h.ts --duration-min 180
 */

import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3100';
const DB_PATH = path.resolve(process.cwd(), 'data/xiuxian.db');
const CHROME_CANDIDATES = [
  ...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
];

function parseArgs() {
  const args = process.argv.slice(2);
  let durationMin = 180;
  let playerId = '';
  let freshAccount = false;
  let baseUrl = BASE_URL;
  let cdpPort = 9333 + Math.floor(Math.random() * 400);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--duration-min' && args[i + 1]) durationMin = Math.max(0.5, Number(args[++i]));
    else if (args[i] === '--player-id' && args[i + 1]) playerId = args[++i];
    else if (args[i] === '--fresh-account') freshAccount = true;
    else if (args[i] === '--base-url' && args[i + 1]) baseUrl = args[++i].replace(/\/+$/, '');
    else if (args[i] === '--port' && args[i + 1]) cdpPort = Number(args[++i]);
  }
  BASE_URL = baseUrl;
  return { durationMin, playerId, freshAccount, baseUrl, cdpPort };
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

interface VeteranAccount {
  id: string;
  token: string;
  name: string;
  realm: number;
  loc: string;
  stones: number;
}

function loadVeteranAccount(preferredId: string): VeteranAccount {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const row = preferredId
      ? db.prepare('SELECT id, token, name, realm, loc, stones FROM players WHERE id = ?').get(preferredId)
      : db.prepare('SELECT id, token, name, realm, loc, stones FROM players WHERE token IS NOT NULL ORDER BY realm DESC, stones DESC, updated_at DESC LIMIT 1').get();
    if (!row) throw new Error('No existing player account found in data/xiuxian.db');
    return row as unknown as VeteranAccount;
  } finally {
    db.close();
  }
}

interface AiUsageSnapshot {
  maxId: number;
  totalCalls: number;
  remoteCalls: number;
  okCalls: number;
  fallbackCalls: number;
  inputTokens: number;
  outputTokens: number;
  avgLatencyMs: number;
  byKind: Record<string, { total: number; ok: number }>;
  byModel: Record<string, number>;
  playerCalls: number;
}

function queryAiUsageDelta(sinceId: number, playerId: string): AiUsageSnapshot {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try {
    const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM ai_usage').get() as { m: number };
    const rows = db.prepare(
      'SELECT id, kind, source, player_id, ok, latency, model, input_tokens, output_tokens, fallback FROM ai_usage WHERE id > ?'
    ).all(sinceId) as Array<Record<string, unknown>>;
    let remoteCalls = 0;
    let okCalls = 0;
    let fallbackCalls = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let latSum = 0;
    let latCnt = 0;
    let playerCalls = 0;
    const byKind: Record<string, { total: number; ok: number }> = {};
    const byModel: Record<string, number> = {};
    for (const r of rows) {
      const ok = Number(r.ok) === 1;
      if (String(r.source) === 'remote') remoteCalls++;
      if (ok) okCalls++;
      if (Number(r.fallback) === 1) fallbackCalls++;
      inputTokens += Number(r.input_tokens) || 0;
      outputTokens += Number(r.output_tokens) || 0;
      const lat = Number(r.latency) || 0;
      if (lat > 0) { latSum += lat; latCnt++; }
      if (String(r.player_id ?? '') === playerId) playerCalls++;
      const k = String(r.kind || 'unknown');
      byKind[k] = byKind[k] ?? { total: 0, ok: 0 };
      byKind[k].total++;
      if (ok) byKind[k].ok++;
      const m = String(r.model || 'none');
      byModel[m] = (byModel[m] ?? 0) + 1;
    }
    return {
      maxId: maxRow.m,
      totalCalls: rows.length,
      remoteCalls,
      okCalls,
      fallbackCalls,
      inputTokens,
      outputTokens,
      avgLatencyMs: latCnt ? Math.round(latSum / latCnt) : 0,
      byKind,
      byModel,
      playerCalls
    };
  } finally {
    db.close();
  }
}

/** 轻量 CDP 客户端（直接基于 Node 22 原生 WebSocket） */
class CdpClient {
  private ws: WebSocket;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (typeof msg.id === 'number') {
          const p = this.pending.get(msg.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
            else p.resolve(msg.result);
          }
        } else if (typeof msg.method === 'string') {
          const cbs = this.listeners.get(msg.method);
          if (cbs) for (const cb of cbs) cb((msg.params ?? {}) as Record<string, unknown>);
        }
      } catch { /* ignore */ }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('CDP WS connect timeout')), 10000);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
      ws.addEventListener('error', (e) => { clearTimeout(t); reject(new Error(`CDP WS error: ${String(e)}`)); });
    });
    return new CdpClient(ws);
  }

  on(method: string, cb: (params: Record<string, unknown>) => void): void {
    const arr = this.listeners.get(method) ?? [];
    arr.push(cb);
    this.listeners.set(method, arr);
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, timeoutMs = 25000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{ result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
      'Runtime.evaluate',
      { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true }
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS eval error');
    }
    return res.result?.value as T;
  }

  async screenshot(filePath: string): Promise<void> {
    const res = await this.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(filePath, Buffer.from(res.data, 'base64'));
  }

  async pressKey(key: string, code: string, keyCode: number): Promise<void> {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  }

  close(): void {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function launchChrome(port: number): Promise<{ proc: ChildProcess; userDataDir: string; wsUrl: string }> {
  const exe = CHROME_CANDIDATES.find(p => fs.existsSync(p));
  if (!exe) throw new Error('Chrome/Edge executable not found');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiuxian-ui3h-'));
  const linuxArgs = process.platform === 'linux'
    ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    : [];
  const proc = spawn(exe, [
    '--headless=new',
    ...linuxArgs,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--window-size=1440,900',
    '--force-device-scale-factor=1',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    'about:blank'
  ], { stdio: 'ignore' });

  let wsUrl = '';
  for (let i = 0; i < 40; i++) {
    await sleep(300);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = (await res.json()) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
        const page = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
        if (page?.webSocketDebuggerUrl) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      }
    } catch { /* wait */ }
  }
  if (!wsUrl) {
    proc.kill();
    throw new Error(`Failed to connect to Chrome CDP on port ${port}`);
  }
  return { proc, userDataDir, wsUrl };
}

interface LayoutCheck {
  ok: boolean;
  issues: string[];
  topbarH: number;
  topbarWrapped: boolean;
  horizOverflow: boolean;
  vitalsVisible: boolean;
  fateVisible: boolean;
  latestCardCount: number;
  rightBtnClipped: boolean;
  theme: string;
  locName: string;
  realmName: string;
  playerName: string;
  stones: string;
  logCount: number;
  activeQuestCount: number;
  inDynPlace: boolean;
}

interface DynamicMapStatusSnap {
  available: boolean;
  enabled?: boolean;
  branchCount?: number;
  nodeCount?: number;
  maxBranches?: number;
  maxNodes?: number;
  imageAiConfigured?: boolean;
}

const HALLUCINATION_PATTERNS = [
  /undefined|NaN|\[object Object\]/,
  /\{\{[^}]+\}\}/,
  /as an AI|language model/i,
  /正正在|正在正/
];

interface RemoteAiStatusSnap {
  enabled: boolean;
  currentModel: string;
  calls: number;
  fallbackCalls: number;
  inputTokens: number;
  outputTokens: number;
}

async function main() {
  const { durationMin, playerId, freshAccount, baseUrl, cdpPort } = parseArgs();
  const isRemoteHost = !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(baseUrl);
  const durationMs = Math.round(durationMin * 60 * 1000);
  const runTag = stamp();
  const prefix = freshAccount ? 'sim-ui-fresh' : 'sim-ui-3h';
  const reportPath = path.resolve(process.cwd(), `data/${prefix}-${runTag}-report.json`);
  const shotsDir = path.resolve(process.cwd(), `data/${prefix}-${runTag}-shots`);
  fs.mkdirSync(shotsDir, { recursive: true });

  let account: VeteranAccount = freshAccount
    ? { id: '', token: '', name: '(new_guest)', realm: 0, loc: '', stones: 0 }
    : loadVeteranAccount(playerId);
  const startAiId = isRemoteHost ? 0 : queryAiUsageDelta(0, account.id).maxId;
  let remoteAiStart: RemoteAiStatusSnap | null = null;
  let remoteAiLatest: RemoteAiStatusSnap | null = null;
  const startTime = Date.now();
  const endTime = startTime + durationMs;

  console.log(`[${prefix}] START tag=${runTag} mode=${freshAccount ? 'fresh_account' : 'veteran'} remote=${isRemoteHost} durationMin=${durationMin} base=${baseUrl}`);
  if (!freshAccount) {
    console.log(`[${prefix}] Veteran account: name=${account.name} id=${account.id} realm=${account.realm} loc=${account.loc} stones=${account.stones}`);
  }
  if (!isRemoteHost) console.log(`[${prefix}] Baseline ai_usage maxId=${startAiId}`);

  const { proc: chromeProc, userDataDir, wsUrl } = await launchChrome(cdpPort);
  const cdp = await CdpClient.connect(wsUrl);

  const consoleErrors: Array<{ at: string; text: string }> = [];
  const pageErrors: Array<{ at: string; text: string }> = [];
  const httpErrors: Array<{ at: string; url: string; status: number }> = [];
  const http5xx: Array<{ at: string; url: string; status: number }> = [];
  const layoutFailures: Array<{ at: string; cycle: number; issues: string[] }> = [];
  const hallucinationHits: Array<{ at: string; text: string }> = [];
  const featureCounts: Record<string, number> = {};
  const checkpoints: Array<Record<string, unknown>> = [];
  const reqUrls = new Map<string, string>();
  let totalHttpRequests = 0;
  let totalHttp2xx = 0;
  let totalCycles = 0;
  let aiMonitorVerified = false;
  let aiMonitorSnapshot = '';
  let dynMapStart: DynamicMapStatusSnap = { available: false };
  let dynMapLatest: DynamicMapStatusSnap = { available: false };
  let dynArtImageVerified = false;
  let dynFrontierShotTaken = false;
  let unavailHintVerified = false;
  let decisionFocusVerified = false;
  let mapA11yVerified = false;
  let btModalVerified = false;
  let btShotTaken = false;
  let introGuideVerified = false;
  let partyTeamVerified = false;
  let partyShotTaken = false;
  let freshBindVerified = false;
  let freshRenameVerified = false;
  let consecutiveDupLogCount = 0;
  let truncatedEchoCount = 0;
  let lastPersonalAiMs = 0;
  let lastAuctionCycleMs = 0;
  let lastShotMs = 0;
  let lastCheckpointMs = startTime;
  let lastLogPrintMs = startTime;

  const bump = (key: string) => { featureCounts[key] = (featureCounts[key] ?? 0) + 1; };

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false
  });

  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') {
      const args = Array.isArray(p.args) ? p.args.map((a: Record<string, unknown>) => String(a.value ?? a.description ?? '')).join(' ') : '';
      consoleErrors.push({ at: new Date().toISOString(), text: args.slice(0, 300) });
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    const det = (p.exceptionDetails ?? {}) as Record<string, unknown>;
    const ex = (det.exception ?? {}) as Record<string, unknown>;
    const text = String(ex.description || det.text || 'unknown_exception').slice(0, 300);
    pageErrors.push({ at: new Date().toISOString(), text });
  });
  cdp.on('Network.requestWillBeSent', (p) => {
    const req = (p.request ?? {}) as Record<string, unknown>;
    if (typeof p.requestId === 'string' && typeof req.url === 'string') {
      reqUrls.set(p.requestId, req.url);
    }
  });
  cdp.on('Network.responseReceived', (p) => {
    const resp = (p.response ?? {}) as Record<string, unknown>;
    const url = String(resp.url || reqUrls.get(String(p.requestId)) || '');
    const status = Number(resp.status) || 0;
    if (!url.startsWith(BASE_URL)) return;
    totalHttpRequests++;
    if (status >= 200 && status < 400) totalHttp2xx++;
    else if (status >= 500) http5xx.push({ at: new Date().toISOString(), url, status });
    else if (status >= 400) httpErrors.push({ at: new Date().toISOString(), url, status });
  });

  // 辅助函数
  const clickSel = async (sel: string, waitMs = 450): Promise<boolean> => {
    const ok = await cdp.eval<boolean>(`
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el || el.disabled || el.offsetParent === null) return false;
      el.scrollIntoView({ block: 'nearest' });
      el.click();
      return true;
    `);
    if (ok && waitMs > 0) await sleep(waitMs);
    return ok;
  };

  const waitNotBusy = async (maxMs = 28000): Promise<void> => {
    const deadline = Date.now() + maxMs;
    while (Date.now() < deadline) {
      const busy = await cdp.eval<boolean>(`
        return !!document.querySelector('.wait-chip') || !!document.querySelector('.ai-wait-card');
      `);
      if (!busy) return;
      await sleep(400);
    }
  };

  const closeAnyModal = async (): Promise<void> => {
    const has = await cdp.eval<boolean>(`return !!document.querySelector('.modal-mask');`);
    if (has) {
      await cdp.pressKey('Escape', 'Escape', 27);
      await sleep(250);
      await clickSel('.modal-x', 200);
    }
  };

  const fetchRemoteAiStatus = async (): Promise<RemoteAiStatusSnap | null> => {
    try {
      return await cdp.eval<RemoteAiStatusSnap | null>(`
        const tok = localStorage.getItem('xiuxian-auto-mud.token') || '';
        const r = await fetch('/api/ai/status', { headers: tok ? { 'X-Token': tok } : {} });
        if (!r.ok) return null;
        const j = await r.json();
        const u = j.usageToday || {};
        return {
          enabled: !!j.enabled,
          currentModel: String(j.currentModel || ''),
          calls: Number(u.calls || 0),
          fallbackCalls: Number(u.fallbackCalls || 0),
          inputTokens: Number(u.inputTokens || 0),
          outputTokens: Number(u.outputTokens || 0)
        };
      `);
    } catch { return null; }
  };

  const fetchDynamicMapStatus = async (): Promise<DynamicMapStatusSnap> => {
    return cdp.eval<DynamicMapStatusSnap>(`
      const tok = localStorage.getItem('xiuxian-auto-mud.token') || '';
      const r = await fetch('/api/dynamic-map/status', { headers: tok ? { 'X-Token': tok } : {} });
      if (!r.ok) return { available: false };
      const j = await r.json();
      return {
        available: true,
        enabled: !!j.enabled,
        branchCount: typeof j.branches === 'number' ? j.branches : (Array.isArray(j.branches) ? j.branches.length : Number(j.branchCount ?? 0)),
        nodeCount: typeof j.locations === 'number' ? j.locations : (Array.isArray(j.locations) ? j.locations.length : Number(j.nodeCount ?? 0)),
        maxBranches: Number(j.limits?.dynamicMapMaxBranches ?? j.maxBranches ?? 0),
        maxNodes: Number(j.limits?.dynamicMapMaxNodes ?? j.maxNodes ?? 0),
        imageAiConfigured: !!j.imageAiConfigured
      };
    `);
  };

  const inspectAndInteractDynamicPlace = async (cycle: number): Promise<boolean> => {
    const hasDyn = await cdp.eval<boolean>(`return !!document.querySelector('.dyn-ink-banner, [data-act="dyn-feature-interact"]');`);
    if (!hasDyn) return false;
    bump('dyn_place_visited');

    // 校验水墨意境卷轴 <img> 真实加载（含昼/夜双轨主题）与展卷/收卷切换
    const artLoaded = await cdp.eval<{ present: boolean; ok: boolean; w: number; h: number }>(`
      const img = document.querySelector('.dyn-ink-img');
      if (!img) return { present: false, ok: false, w: 0, h: 0 };
      if (!img.complete) {
        await new Promise(res => {
          const t = setTimeout(res, 3500);
          img.addEventListener('load', () => { clearTimeout(t); res(); }, { once: true });
          img.addEventListener('error', () => { clearTimeout(t); res(); }, { once: true });
        });
      }
      return { present: true, ok: img.complete && img.naturalWidth > 0, w: img.naturalWidth, h: img.naturalHeight };
    `);
    if (artLoaded.present) {
      if (artLoaded.ok) {
        dynArtImageVerified = true;
        bump('dyn_art_img_loaded');
      } else {
        layoutFailures.push({ at: new Date().toISOString(), cycle, issues: ['dyn_ink_img_broken'] });
      }
    }

    if (!dynFrontierShotTaken) {
      await cdp.screenshot(path.join(shotsDir, `shot-dyn-frontier-c${cycle}.png`));
      dynFrontierShotTaken = true;
    }

    // 展卷 / 收卷切换测试
    if (await clickSel('[data-act="toggle-dyn-art"]', 250)) {
      bump('dyn_art_toggle');
      await clickSel('[data-act="toggle-dyn-art"]', 250);
    }

    // 若配置了 AI 水墨文生图，测试挥毫绘景按钮
    if (await clickSel('[data-act="dyn-art-generate"]:not(:disabled)', 700)) {
      bump('ai_dyn_art_generate');
      await waitNotBusy(25000);
    }

    // 深处奇物点交互（古灵泉 / 残阵遗藏 / 残碑古刻）
    if (await clickSel('[data-act="dyn-feature-interact"]:not(:disabled)', 650)) {
      bump('dyn_feature_interact');
      await waitNotBusy(15000);
    }
    return true;
  };

  const resolveBlockingCards = async (): Promise<number> => {
    let handled = 0;
    for (let i = 0; i < 12; i++) {
      // 校验阻塞决策聚焦模式（.scene-card.is-compact-decision + .dock-secondary-fold）
      const focusState = await cdp.eval<{ hasDecision: boolean; compactScene: boolean; hasFold: boolean }>(`
        const dock = document.querySelector('.dock.has-decision');
        if (!dock) return { hasDecision: false, compactScene: false, hasFold: false };
        const compactScene = !!document.querySelector('.scene-card.is-compact-decision');
        const fold = document.querySelector('details.dock-secondary-fold');
        if (fold) { fold.open = true; fold.open = false; }
        return { hasDecision: true, compactScene, hasFold: !!fold };
      `);
      if (focusState.hasDecision && focusState.compactScene && focusState.hasFold) {
        decisionFocusVerified = true;
        bump('ui_decision_focus_mode');
      }

      // 1) 战斗出招
      if (await clickSel('#slot-dock [data-act="battle-opt"]:not(:disabled)', 600)) {
        bump('dock_battle_opt');
        await waitNotBusy(15000);
        handled++;
        continue;
      }
      // 2) 优先选志向解法，否则选首个世界奇遇选项
      if (await clickSel('#slot-dock .choice.asp-choice:not(:disabled)', 600)) {
        bump('dock_free_asp_choice');
        await waitNotBusy(25000);
        handled++;
        continue;
      }
      if (await clickSel('#slot-dock [data-act="free-choice"]:not(:disabled)', 600)) {
        bump('dock_free_choice');
        await waitNotBusy(25000);
        handled++;
        continue;
      }
      if (await clickSel('#slot-dock [data-act="free-discard"]:not(:disabled)', 500)) {
        bump('dock_free_discard');
        await waitNotBusy(10000);
        handled++;
        continue;
      }
      // 3) 固定奇遇
      if (await clickSel('#slot-dock [data-act="encounter-choice"]:not(:disabled)', 600)) {
        bump('dock_encounter_choice');
        await waitNotBusy(15000);
        handled++;
        continue;
      }
      // 4) 待领战利品
      if (await clickSel('#slot-dock [data-act="claim"]:not(:disabled)', 500)) {
        bump('dock_claim_reward');
        await waitNotBusy(10000);
        handled++;
        continue;
      }
      // 5) 赶路中推进
      if (await clickSel('#slot-dock [data-act="travel-step"]:not(:disabled)', 550)) {
        bump('dock_travel_step');
        await waitNotBusy(10000);
        handled++;
        continue;
      }
      // 6) 同行试炼回合战出招
      if (await clickSel('.party-battle-box [data-act="party-act"]:not(:disabled)', 650)) {
        bump('party_battle_act');
        await waitNotBusy(15000);
        handled++;
        continue;
      }
      // 7) 托管暂停提示条关闭
      if (await clickSel('#slot-dock [data-act="dismiss-pause"]', 250)) {
        bump('dock_dismiss_pause');
      }
      break;
    }
    return handled;
  };

  const checkLayoutAndText = async (cycle: number): Promise<LayoutCheck> => {
    const res = await cdp.eval<LayoutCheck & { sampleTexts: string[] }>(`
      const issues = [];
      const topbar = document.querySelector('.topbar');
      const topRect = topbar ? topbar.getBoundingClientRect() : null;
      const topbarH = topRect ? Math.round(topRect.height) : 0;
      let topbarWrapped = false;
      if (topbar && topbarH > 54) { topbarWrapped = true; issues.push('topbar_height=' + topbarH); }
      const horizOverflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      if (horizOverflow) issues.push('horiz_overflow:' + document.documentElement.scrollWidth + '>' + window.innerWidth);

      const leftSb = document.querySelector('.sidebar-left');
      const savedLeftScroll = leftSb ? leftSb.scrollTop : 0;
      if (leftSb) leftSb.scrollTop = 0;
      const vitalsEl = document.querySelector('.vitals-grid');
      const fateEl = document.querySelector('.fate-card');
      const vitalsVisible = !!(vitalsEl && vitalsEl.getBoundingClientRect().bottom <= window.innerHeight);
      const fateVisible = !!(fateEl && fateEl.getBoundingClientRect().bottom <= window.innerHeight + 6);
      if (leftSb) leftSb.scrollTop = savedLeftScroll;
      if (!vitalsVisible) issues.push('vitals_below_fold');

      const rightCol = document.querySelector('.sidebar-right');
      const rightRect = rightCol ? rightCol.getBoundingClientRect() : null;
      let rightBtnClipped = false;
      if (rightCol && rightRect) {
        const btns = rightCol.querySelectorAll('.party-cand-row button');
        for (const b of btns) {
          const br = b.getBoundingClientRect();
          if (br.width > 0 && br.right > rightRect.right + 2) {
            rightBtnClipped = true;
            issues.push('right_btn_clipped:' + (b.textContent || '').trim());
            break;
          }
        }
      }

      const logEntries = document.querySelectorAll('#narrative .log-entry');
      const latestCardCount = document.querySelectorAll('#narrative .log-entry.is-latest').length;
      if (logEntries.length > 0 && latestCardCount !== 1) {
        issues.push('latest_card_count=' + latestCardCount);
      }

      const sampleTexts = Array.from(document.querySelectorAll('#narrative .log-entry .body, .scene-desc')).slice(-8).map(e => (e.textContent || '').trim());
      const recentDomLogs = Array.from(document.querySelectorAll('#narrative .log-entry, #narrative .log-compact')).slice(-10).map(el => ({
        time: (el.querySelector('.time')?.textContent || '').trim(),
        txt: ((el.querySelector('.body') || el.querySelector('.txt'))?.textContent || '').replace(/\\s+/g, ' ').trim()
      }));
      let dupFound = false;
      let truncEchoFound = false;
      for (let i = 1; i < recentDomLogs.length; i++) {
        const a = recentDomLogs[i - 1], b = recentDomLogs[i];
        if (a.txt.length >= 10 && a.txt === b.txt && a.time === b.time && !a.time.startsWith('刻')) {
          dupFound = true;
        }
        if (/[…]$|\.{3}$/.test(b.txt) && !b.time.startsWith('刻')) {
          const core = b.txt.replace(/(?:…|\.{3})+$/, '').trim();
          if (core.length >= 14) {
            const joined = recentDomLogs.slice(Math.max(0, i - 4), i).filter(x => x.time === b.time).map(x => x.txt).join(' ');
            if (joined.startsWith(core)) truncEchoFound = true;
          }
        }
      }
      return {
        ok: issues.length === 0,
        issues,
        topbarH,
        topbarWrapped,
        horizOverflow,
        vitalsVisible,
        fateVisible,
        latestCardCount,
        rightBtnClipped,
        theme: document.documentElement.dataset.theme || 'paper',
        locName: (document.querySelector('.scene-title strong')?.textContent || '').trim(),
        realmName: (document.querySelector('.role-realm')?.textContent || '').trim(),
        playerName: (document.querySelector('.role-name')?.textContent || '').trim(),
        stones: (document.querySelector('.stones-val')?.textContent || '').trim(),
        logCount: logEntries.length,
        activeQuestCount: document.querySelectorAll('.quest-active-card').length,
        inDynPlace: !!document.querySelector('.dyn-ink-banner, [data-act="dyn-feature-interact"]'),
        dupFound,
        truncEchoFound,
        sampleTexts
      };
    `);
    if ((res as unknown as { dupFound?: boolean }).dupFound) consecutiveDupLogCount++;
    if ((res as unknown as { truncEchoFound?: boolean }).truncEchoFound) truncatedEchoCount++;
    for (const t of res.sampleTexts) {
      for (const re of HALLUCINATION_PATTERNS) {
        if (re.test(t) && !hallucinationHits.some(h => h.text === t)) {
          hallucinationHits.push({ at: new Date().toISOString(), text: t.slice(0, 220) });
        }
      }
    }
    if (!res.ok) {
      layoutFailures.push({ at: new Date().toISOString(), cycle, issues: res.issues });
    }
    return res;
  };

  const writeReport = (phase: string) => {
    const aiDelta: AiUsageSnapshot = isRemoteHost
      ? {
          maxId: 0,
          totalCalls: Math.max(0, (remoteAiLatest?.calls ?? 0) - (remoteAiStart?.calls ?? 0)),
          remoteCalls: Math.max(0, (remoteAiLatest?.calls ?? 0) - (remoteAiStart?.calls ?? 0)),
          okCalls: Math.max(0, (remoteAiLatest?.calls ?? 0) - (remoteAiStart?.calls ?? 0)),
          fallbackCalls: Math.max(0, (remoteAiLatest?.fallbackCalls ?? 0) - (remoteAiStart?.fallbackCalls ?? 0)),
          inputTokens: Math.max(0, (remoteAiLatest?.inputTokens ?? 0) - (remoteAiStart?.inputTokens ?? 0)),
          outputTokens: Math.max(0, (remoteAiLatest?.outputTokens ?? 0) - (remoteAiStart?.outputTokens ?? 0)),
          avgLatencyMs: 0,
          byKind: {},
          byModel: remoteAiLatest?.currentModel ? { [remoteAiLatest.currentModel]: Math.max(0, (remoteAiLatest.calls) - (remoteAiStart?.calls ?? 0)) } : {},
          playerCalls: 0
        }
      : queryAiUsageDelta(startAiId, account.id);
    const elapsedSec = Math.round((Date.now() - startTime) / 1000);
    const report = {
      phase,
      runTag,
      baseUrl,
      mode: freshAccount ? 'fresh_account' : 'veteran',
      startedAt: new Date(startTime).toISOString(),
      updatedAt: new Date().toISOString(),
      elapsedSec,
      targetDurationMin: durationMin,
      account: { id: account.id, name: account.name, startRealm: account.realm, startLoc: account.loc, startStones: account.stones },
      http: {
        totalRequests: totalHttpRequests,
        ok2xx3xx: totalHttp2xx,
        err4xxCount: httpErrors.length,
        err5xxCount: http5xx.length,
        recent4xx: httpErrors.slice(-20),
        err5xx: http5xx.slice(-20)
      },
      browserErrors: {
        consoleErrorCount: consoleErrors.length,
        pageErrorCount: pageErrors.length,
        consoleErrors: consoleErrors.slice(-20),
        pageErrors: pageErrors.slice(-20)
      },
      layout: {
        totalCycles,
        layoutFailureCount: layoutFailures.length,
        recentLayoutFailures: layoutFailures.slice(-20)
      },
      hallucination: {
        hitCount: hallucinationHits.length,
        hits: hallucinationHits.slice(-10)
      },
      aiLlm: {
        aiMonitorVerified,
        aiMonitorSnapshot,
        remoteAiStart,
        remoteAiLatest,
        delta: aiDelta
      },
      dynamicMap: {
        start: dynMapStart,
        latest: dynMapLatest,
        dynArtImageVerified,
        unavailHintVerified,
        decisionFocusVerified,
        mapA11yVerified,
        btModalVerified,
        introGuideVerified,
        partyTeamVerified,
        freshBindVerified,
        freshRenameVerified,
        consecutiveDupLogCount,
        truncatedEchoCount
      },
      featureCounts,
      checkpoints
    };
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    return report;
  };

  try {
    // 1. 打开页面：新账号模式清空本地凭证自动建号，老账号模式注入既有 token
    await cdp.send('Page.navigate', { url: BASE_URL });
    await sleep(2000);
    if (freshAccount) {
      await cdp.eval(`localStorage.clear();`);
      await cdp.send('Page.reload', { ignoreCache: true });
      await sleep(3000);
      await waitNotBusy(15000);
      const me = await cdp.eval<{ id: string; name: string; loc: string; stones: number }>(`
        const tok = localStorage.getItem('xiuxian-auto-mud.token') || '';
        const r = await fetch('/api/me', { headers: tok ? { 'X-Token': tok } : {} });
        const j = await r.json();
        const r2 = await fetch('/api/host/status', { headers: tok ? { 'X-Token': tok } : {} });
        const j2 = await r2.json();
        const p = (j2 && j2.snapshot && j2.snapshot.player) || {};
        return { id: String(j.playerId || p.id || ''), name: String(p.name || ''), loc: String(p.loc || ''), stones: Number(p.stones || 0) };
      `);
      account = { id: me.id, token: '', name: me.name || '新游客', realm: 0, loc: me.loc, stones: me.stones };
      console.log(`[${prefix}] Created fresh guest account on ${baseUrl}: name=${account.name} id=${account.id} loc=${account.loc} stones=${account.stones}`);
    } else {
      await cdp.eval(`localStorage.setItem('xiuxian-auto-mud.token', ${JSON.stringify(account.token)});`);
      await cdp.send('Page.reload', { ignoreCache: true });
      await sleep(2500);
      await waitNotBusy(15000);
    }

    // 确认已成功加载界面 & 拉取动态长图 + 远端 AI 基线状态
    const initCheck = await checkLayoutAndText(0);
    dynMapStart = await fetchDynamicMapStatus();
    dynMapLatest = dynMapStart;
    remoteAiStart = await fetchRemoteAiStatus();
    remoteAiLatest = remoteAiStart;
    console.log(`[${prefix}] Loaded UI: player=${initCheck.playerName} realm=${initCheck.realmName} loc=${initCheck.locName} stones=${initCheck.stones} topbarH=${initCheck.topbarH} vitalsVis=${initCheck.vitalsVisible} fateVis=${initCheck.fateVisible} quests=${initCheck.activeQuestCount} dynMap=${JSON.stringify(dynMapStart)} aiStart=${JSON.stringify(remoteAiStart)}`);
    await cdp.screenshot(path.join(shotsDir, '01-initial-day.png'));
    lastShotMs = Date.now();

    // 1.5 新账号模式：实测「绑定邮箱」与「修改道号」完整账号流
    if (freshAccount && await clickSel('[data-act="open-account"]', 500)) {
      bump('modal_account_open');
      const testEmail = `fresh_ui_${Date.now().toString().slice(-6)}@example.com`;
      const boundOk = await cdp.eval<boolean>(`
        const em = document.getElementById('acc-bind-email');
        const pw = document.getElementById('acc-bind-pwd');
        const btn = document.querySelector('[data-act="account-bind"]');
        if (!em || !pw || !btn) return false;
        em.value = ${JSON.stringify(testEmail)};
        em.dispatchEvent(new Event('input', { bubbles: true }));
        pw.value = 'xiuxian2026';
        pw.dispatchEvent(new Event('input', { bubbles: true }));
        btn.click();
        return true;
      `);
      if (boundOk) {
        bump('account_bind_email');
        await sleep(1200);
        await waitNotBusy(10000);
        const topTxt = await cdp.eval<string>(`return document.querySelector('[data-act="open-account"]')?.textContent || '';`);
        freshBindVerified = topTxt.includes('账号');
      }
      await clickSel('[data-act="open-account"]', 450);
      if (await clickSel('[data-act="account-tab"][data-tab="rename"]', 300)) {
        const newName = `清风试剑${String(Date.now()).slice(-2)}`;
        const renOk = await cdp.eval<boolean>(`
          const inp = document.getElementById('acc-rename-input');
          const btn = document.querySelector('[data-act="account-rename"]');
          if (!inp || !btn) return false;
          inp.value = ${JSON.stringify(newName)};
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          btn.click();
          return true;
        `);
        if (renOk) {
          bump('account_rename');
          await sleep(1000);
          await waitNotBusy(10000);
          const roleName = await cdp.eval<string>(`return (document.querySelector('.role-name')?.textContent || '').trim();`);
          freshRenameVerified = roleName === newName;
          if (freshRenameVerified) account.name = newName;
        }
      }
      await closeAnyModal();
      console.log(`[${prefix}] Fresh account bind=${freshBindVerified} rename=${freshRenameVerified} (${account.name})`);
    }

    // 2. 启动必测：验证设置弹窗 -> AI 运行监控确认大模型已开启 + 详略/字号/主题
    if (await clickSel('[data-act="open-settings"]', 500)) {
      bump('modal_settings_open');
      if (await clickSel('[data-act="settings-tab"][data-tab="monitor"]', 600)) {
        bump('modal_settings_ai_monitor');
        await clickSel('[data-act="refresh-ai"]', 800);
        const monTxt = await cdp.eval<string>(`return (document.querySelector('.modal')?.textContent || '').replace(/\\s+/g, ' ').trim();`);
        aiMonitorVerified = monTxt.includes('已开启');
        aiMonitorSnapshot = monTxt.slice(0, 260);
        console.log(`[sim-ui-3h] AI Monitor verified=${aiMonitorVerified} -> ${aiMonitorSnapshot.slice(0, 140)}`);
      }
      if (await clickSel('[data-act="settings-tab"][data-tab="role"]', 400)) bump('modal_settings_role_tab');
      if (await clickSel('[data-act="settings-tab"][data-tab="model"]', 400)) {
        bump('modal_settings_model_tab');
        // 字号 sm -> lg -> md
        if (await clickSel('[data-act="set-font"][data-value="sm"]', 250)) bump('font_sm');
        if (await clickSel('[data-act="set-font"][data-value="lg"]', 250)) bump('font_lg');
        if (await clickSel('[data-act="set-font"][data-value="md"]', 250)) bump('font_md');
        // 确保详略为 brief 以便有丰富 AI 叙事
        if (await clickSel('[data-act="verbosity"][data-value="brief"]', 350)) bump('verbosity_brief');
      }
      await closeAnyModal();
    }

    // 3. 确保右栏折叠区「日常模拟与托管概况」展开并勾选「日常随机模拟」
    await clickSel('[data-act="right-tab"][data-tab="life"]', 350);
    await cdp.eval(`
      const fold = document.querySelector('details.right-fold');
      if (fold) fold.open = true;
      const cb = document.querySelector('[data-cfg-bool="dailyAi"]');
      if (cb && !cb.checked) cb.click();
    `);
    bump('right_fold_open');
    await sleep(400);

    // 4. 先抓一张墨玉夜读截图
    if (await clickSel('[data-act="toggle-theme"]', 450)) {
      bump('theme_toggle');
      await checkLayoutAndText(0);
      await cdp.screenshot(path.join(shotsDir, '02-initial-night.png'));
      await clickSel('[data-act="toggle-theme"]', 450);
      bump('theme_toggle');
    }

    // 主循环：持续运行至 targetDurationMin 结束，轮换覆盖所有 UI 模块 + 有节奏调用真实 AI 大模型
    while (Date.now() < endTime) {
      totalCycles++;
      await closeAnyModal();
      await resolveBlockingCards();

      const now = Date.now();
      const canTriggerPersonalAi = (now - lastPersonalAiMs) >= (durationMin <= 5 ? 18_000 : (freshAccount ? 45_000 : 120_000));
      const slot = totalCycles % 12;

      try {
        if (slot === 1) {
          // A. 顶栏策略 + 单步 + 冲关准备面板 + 左侧行囊/演命/性情折叠
          if (await clickSel('[data-act="breakthrough"]:not(:disabled)', 500)) {
            bump('left_breakthrough');
            const btInfo = await cdp.eval<{ opened: boolean; title: string; gotoCount: number }>(`
              const m = document.querySelector('.bt-modal');
              if (!m) return { opened: false, title: '', gotoCount: 0 };
              return {
                opened: true,
                title: (m.querySelector('h2')?.textContent || '').trim(),
                gotoCount: m.querySelectorAll('[data-act="bt-goto"], [data-act="quick"], [data-act="item-use"]').length
              };
            `);
            if (btInfo.opened) {
              btModalVerified = true;
              if (btInfo.title.includes('入道指引') && btInfo.gotoCount > 0) {
                introGuideVerified = true;
                bump('bt_intro_guide_open');
              }
              if (!btShotTaken) {
                await cdp.screenshot(path.join(shotsDir, `shot-bt-modal-c${totalCycles}.png`));
                btShotTaken = true;
              }
            }
            if (await clickSel('.bt-modal [data-act="quick"]:not(:disabled)', 500)) {
              bump('bt_intro_learn');
              await waitNotBusy(10000);
            } else if (await clickSel('.bt-modal [data-act="item-use"]:not(:disabled)', 550)) {
              bump('bt_intro_pill');
              await waitNotBusy(12000);
            } else if (await clickSel('.bt-modal [data-act="bt-goto"]:not(:disabled)', 550)) {
              bump('bt_intro_goto');
              await waitNotBusy(12000);
            } else if (await clickSel('[data-act="bt-read"]:not(:disabled)', 500)) {
              bump('bt_modal_read');
              await waitNotBusy(10000);
            } else if (await clickSel('[data-act="bt-exp"]:not(:disabled)', 500)) {
              bump('bt_modal_exp');
              await waitNotBusy(10000);
            } else if (await clickSel('[data-act="bt-attempt"]:not(:disabled)', 600)) {
              bump('bt_modal_attempt');
              await waitNotBusy(15000);
            }
            await closeAnyModal();
          }
          if (await clickSel('[data-act="claim"]:not(:disabled)', 500)) bump('left_claim');
          if (await clickSel('[data-act="quest-accept"]:not(:disabled)', 500)) bump('left_quest_accept');
          if (canTriggerPersonalAi && await clickSel('[data-act="trait-forge"]:not(:disabled)', 600)) {
            bump('ai_trait_forge');
            lastPersonalAiMs = Date.now();
            await waitNotBusy(25000);
          }
          // 装备/卸下测试（不丢弃）
          if (await clickSel('[data-act="item-equip"]:not(:disabled)', 450)) {
            bump('left_item_equip');
          } else if (await clickSel('[data-act="item-use"]:not(:disabled)', 450)) {
            bump('left_item_use');
          }
          // 命格词条详情展开/收起（d669832 UI 升级）
          if (await clickSel('[data-act="toggle-trait"]', 250)) {
            bump('left_trait_toggle');
            await clickSel('[data-act="toggle-trait"]', 200);
          }
          // 性情偏向展开/收起
          await cdp.eval(`const d = document.querySelector('details[data-fold="left-details"]'); if (d) d.open = !d.open;`);
          bump('left_fate_fold');
          await sleep(250);
          // 单步推进
          if (await clickSel('[data-act="host-step"]:not(:disabled)', 600)) {
            bump('topbar_host_step');
            await waitNotBusy(25000);
          }
          await resolveBlockingCards();
        } else if (slot === 2) {
          // B. 场景卡：采风/问讯 + 折叠展开 + 选中在场 NPC -> AI随机互动 / 赠礼 / 切磋 / 商铺
          if (await clickSel('[data-act="gazette-refresh"]:not(:disabled)', 600)) {
            bump('ai_gazette_refresh');
            await waitNotBusy(25000);
          } else if (await clickSel('[data-act="sect-affair-refresh"]:not(:disabled)', 600)) {
            bump('ai_sect_affair_refresh');
            await waitNotBusy(25000);
          }
          if (await clickSel('[data-act="toggle-gazette"]', 250)) {
            bump('scene_toggle_gazette');
            await clickSel('[data-act="toggle-gazette"]', 250);
          }
          if (await clickSel('[data-act="clan-probe"]:not(:disabled)', 600)) {
            bump('scene_clan_probe');
            await waitNotBusy(12000);
          }
          if (await clickSel('[data-act="clan-forge"]:not(:disabled)', 600)) {
            bump('ai_clan_forge');
            await waitNotBusy(25000);
          } else if (await clickSel('[data-act="dyn-sect-forge"]:not(:disabled)', 600)) {
            bump('ai_dyn_sect_forge');
            await waitNotBusy(25000);
          }
          if (await clickSel('[data-act="clan-interact"]:not(:disabled)', 600)) {
            bump('scene_clan_interact');
            await waitNotBusy(12000);
          } else if (await clickSel('[data-act="dyn-sect-visit"]:not(:disabled)', 600)) {
            bump('scene_dyn_sect_visit');
            await waitNotBusy(12000);
          }
          // 稀缺机缘争锋 & 秘境交互（若当前地界出现）
          if (await clickSel('[data-act="scarce-bid"]:not(:disabled)', 600)) {
            bump('scene_scarce_bid');
            await waitNotBusy(12000);
          }
          if (await clickSel('[data-act="secret-realm-act"]:not(:disabled)', 600)) {
            bump('scene_secret_realm_act');
            await waitNotBusy(15000);
            await resolveBlockingCards();
          }
          // 若此刻身处动态边地，校验水墨卷轴与奇物交互
          await inspectAndInteractDynamicPlace(totalCycles);

          // 选中随机在场 NPC
          const npcPicked = await cdp.eval<boolean>(`
            const chips = Array.from(document.querySelectorAll('.scene-chip.npc'));
            if (!chips.length) return false;
            chips[Math.floor(Math.random() * chips.length)].click();
            return true;
          `);
          if (npcPicked) {
            bump('scene_select_npc');
            await sleep(900);
            // 优先测试从 NPC 快捷卡直接邀入同行小队（或一键建队并邀同行）
            if (await clickSel('[data-act="npc-party-invite"]:not(:disabled)', 600)) {
              bump('npc_card_party_invite');
              partyTeamVerified = true;
              await waitNotBusy(10000);
            } else if (await clickSel('[data-act="npc-party-create-invite"]:not(:disabled)', 600)) {
              bump('npc_card_party_create_invite');
              partyTeamVerified = true;
              await waitNotBusy(12000);
            }
            // 阶段六·二期：优先测试 NPC 边地探秘委托（grow / reuse 动态长图 + 原生 field_inquiry 委托）
            if (canTriggerPersonalAi && await clickSel('[data-act="npc-frontier-quest"]:not(:disabled)', 700)) {
              bump('npc_frontier_quest');
              lastPersonalAiMs = Date.now();
              await waitNotBusy(28000);
              dynMapLatest = await fetchDynamicMapStatus();
            } else if (canTriggerPersonalAi && await clickSel('[data-act="npc-ai-event"]:not(:disabled)', 700)) {
              bump('ai_npc_event');
              lastPersonalAiMs = Date.now();
              await waitNotBusy(28000);
              await resolveBlockingCards();
            } else {
              if (await clickSel('[data-act="npc-spar"]:not(:disabled)', 600)) {
                bump('npc_spar');
                await waitNotBusy(15000);
              }
              if (await clickSel('[data-act="npc-subtab"][data-tab="gift"]:not(:disabled)', 400)) {
                bump('npc_gift_tab');
                if (await clickSel('[data-act="npc-gift-send"]:not(:disabled)', 500)) {
                  bump('npc_gift_send');
                  await waitNotBusy(12000);
                }
              }
              if (await clickSel('[data-act="npc-subtab"][data-tab="shop"]:not(:disabled)', 400)) {
                bump('npc_shop_tab');
                if (totalCycles % 24 === 2) {
                  if (await clickSel('[data-act="npc-shop-buy"]:not(:disabled)', 550)) {
                    bump('npc_shop_buy');
                    await waitNotBusy(10000);
                  }
                }
              }
            }
            // 无障碍伪禁用提示按钮验证（点击 is-unavail 弹出可读原因 Toast）
            if (await clickSel('.npc-action-card [data-act="unavail-hint"].is-unavail', 300)) {
              const hasToast = await cdp.eval<boolean>(`return !!(document.querySelector('#slot-toast .toast')?.textContent || '').trim();`);
              if (hasToast) unavailHintVerified = true;
              bump('ui_unavail_hint_click');
            }
            await clickSel('[data-act="npc-close-card"]', 200);
          } else if (await clickSel('.scene-chip.door', 500)) {
            bump('scene_knock_door');
            await waitNotBusy(10000);
          }
        } else if (slot === 3) {
          // C. 底部搭话栏（真实 AI 对话）+ 快捷行事 + 3x3 罗盘移动
          if (canTriggerPersonalAi) {
            const lines = [
              '道友近来在此地可曾听闻什么修仙异闻？',
              '请问附近何处灵气较盛，适合静修吐纳？',
              '近日坊市丹药灵草行情如何？',
              '前辈风采不凡，晚辈有礼了，敢问近来安好？'
            ];
            const msg = lines[totalCycles % lines.length];
            const sent = await cdp.eval<boolean>(`
              const form = document.querySelector('form[data-form="talk"]');
              const sel = document.getElementById('talk-target');
              const inp = document.getElementById('talk-input');
              if (!form || !inp) return false;
              if (sel && sel.options.length > 1) {
                sel.selectedIndex = 1 + (${totalCycles} % (sel.options.length - 1));
                sel.dispatchEvent(new Event('change', { bubbles: true }));
              }
              inp.value = ${JSON.stringify(msg)};
              inp.dispatchEvent(new Event('input', { bubbles: true }));
              form.requestSubmit();
              return true;
            `);
            if (sent) {
              bump('ai_talk_submit');
              lastPersonalAiMs = Date.now();
              await sleep(1000);
              await waitNotBusy(28000);
            }
          }
          // 快捷行事（优先参悟口诀/功法，其次轮换打坐吐纳/观察/歇息等）
          const quickClicked = await cdp.eval<boolean>(`
            const btns = Array.from(document.querySelectorAll('#slot-dock [data-act="quick"]:not(:disabled)'));
            if (!btns.length) return false;
            const learnBtn = btns.find(b => (b.textContent || '').includes('参悟'));
            if (learnBtn) { learnBtn.click(); return true; }
            btns[${totalCycles} % btns.length].click();
            return true;
          `);
          if (quickClicked) {
            bump('dock_quick_act');
            await waitNotBusy(15000);
          }
          // 3x3 罗盘走一步
          const compassMoved = await cdp.eval<boolean>(`
            const btns = Array.from(document.querySelectorAll('.mini-compass .cp-btn.active:not(:disabled)'));
            if (!btns.length) return false;
            btns[${totalCycles} % btns.length].click();
            return true;
          `);
          if (compassMoved) {
            bump('dock_compass_move');
            await waitNotBusy(12000);
          }
          await resolveBlockingCards();
        } else if (slot === 4) {
          // D. 游历纪实 4 分频切换 + 滚动吸底按钮检验
          for (const f of ['encounter', 'dialogue', 'combat', 'all']) {
            if (await clickSel(`[data-act="log-filter"][data-filter="${f}"]`, 220)) {
              bump(`narrative_filter_${f}`);
            }
          }
          await cdp.eval(`
            const nav = document.getElementById('narrative');
            if (nav && nav.scrollHeight > nav.clientHeight + 120) {
              nav.scrollTop = 0;
              nav.dispatchEvent(new Event('scroll'));
            }
          `);
          await sleep(250);
          if (await clickSel('[data-act="host-step"]:not(:disabled)', 550)) {
            bump('topbar_host_step');
            await waitNotBusy(25000);
          }
          if (await clickSel('#jump-bottom:not([hidden])', 250)) {
            bump('narrative_jump_bottom');
          } else {
            await cdp.eval(`const nav = document.getElementById('narrative'); if (nav) nav.scrollTop = nav.scrollHeight;`);
          }
          await resolveBlockingCards();
        } else if (slot === 5) {
          // E. 右栏「江湖」页签 + 故人与宿敌弹窗 + 翻阅传记弹窗 + 尺素 + 路线与边界
          if (await clickSel('[data-act="right-tab"][data-tab="life"]', 350)) {
            bump('right_tab_life');
            // 志向切换
            await cdp.eval(`
              const sel = document.querySelector('select[data-cfg="aspiration"]');
              if (sel && sel.options.length > 1) {
                sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
              }
            `);
            bump('life_aspiration_switch');
            await sleep(450);
            // 展开一条修仙纪/尺素
            if (await clickSel('[data-act="read-entry"]', 350)) bump('life_read_entry');
            // 故人与宿敌弹窗
            if (await clickSel('[data-act="open-bonds"]', 550)) {
              bump('modal_bonds_open');
              for (const bf of ['ally', 'rival', 'all']) {
                if (await clickSel(`[data-act="bonds-filter"][data-filter="${bf}"]`, 200)) bump('modal_bonds_filter');
              }
              await closeAnyModal();
            }
            // 翻阅传记弹窗
            if (await clickSel('[data-act="open-bio"]', 550)) {
              bump('modal_bio_open');
              await clickSel('[data-act="bio-kind"][data-kind="encounter"]', 250);
              await clickSel('[data-act="bio-kind"][data-kind="all"]', 250);
              if (await clickSel('[data-act="bio-select"]', 300)) {
                bump('modal_bio_select');
                if (await clickSel('[data-act="bio-trace"]', 400)) bump('modal_bio_trace');
              }
              await closeAnyModal();
            }
            // 托管授权边界 checkbox 切换 + 右栏折叠区切换
            await cdp.eval(`
              const cb = document.querySelector('[data-policy="allowSafeObserve"]');
              if (cb) { cb.click(); }
              const fold = document.querySelector('details.right-fold');
              if (fold) fold.open = !fold.open;
            `);
            bump('life_policy_toggle');
            bump('right_fold_toggle');
            await sleep(300);
          }
        } else if (slot === 6) {
          // F. 右栏「大势」页签（世界事件/跨势力战役/稀缺争锋）+ 「同行」页签（持续保持组队/邀队友/备战试炼/领奖/偶尔重组）
          if (await clickSel('[data-act="right-tab"][data-tab="world"]', 400)) {
            bump('right_tab_world');
            await cdp.eval(`window.confirm = () => true;`);
            if (await clickSel('[data-act="world-incident-act"]:not(:disabled)', 550)) {
              bump('world_incident_act');
              await waitNotBusy(12000);
            }
            if (await clickSel('[data-act="campaign-contribute"]:not(:disabled)', 550)) {
              bump('world_campaign_contrib');
              await waitNotBusy(12000);
            }
            if (await clickSel('[data-act="campaign-claim"]:not(:disabled)', 500)) {
              bump('world_campaign_claim');
              await waitNotBusy(10000);
            }
            if (await clickSel('[data-act="scarce-bid"]:not(:disabled)', 550)) {
              bump('world_scarce_bid');
              await waitNotBusy(10000);
            }
          }
          if (await clickSel('[data-act="right-tab"][data-tab="party"]', 450)) {
            bump('right_tab_party');
            // 展开同行秘境折叠
            await cdp.eval(`const d = document.querySelector('.party-trials-fold'); if (d) d.open = true;`);
            // 1) 若收到组队邀请则接受
            if (await clickSel('.party-panel [data-act="party-act"][data-path^="inv:"]:not(:disabled)', 550)) {
              bump('party_accept_inv');
              await waitNotBusy(10000);
            }
            // 2) 若未组队则建队并长期保持队伍状态
            const hasCreate = await cdp.eval<boolean>(`
              const b = Array.from(document.querySelectorAll('.party-panel [data-act="party-act"]:not(:disabled)')).find(x => (x.textContent || '').includes('创建'));
              if (!b) return false;
              b.click();
              return true;
            `);
            if (hasCreate) {
              bump('party_create');
              await sleep(800);
              await checkLayoutAndText(totalCycles);
            }
            // 3) 积极邀请在场可邀 NPC / 同道入队
            if (await clickSel('.party-cand-row [data-act="party-act"]:not(:disabled)', 600)) {
              bump('party_invite_npc');
              await sleep(600);
            }
            // 4) 领取试炼奖励
            if (await clickSel('.party-panel [data-act="party-act"][data-path^="reward:"]:not(:disabled)', 600)) {
              bump('party_claim_reward');
              await waitNotBusy(10000);
            }
            // 5) 备战/进入同行秘境试炼
            if (await clickSel('.party-panel [data-act="party-act"][data-path^="prep:"]:not(:disabled)', 650)) {
              bump('party_prep_act');
              await waitNotBusy(12000);
              await resolveBlockingCards();
            }
            // 检查是否已形成 2+ 人小队或进入试炼战并抓拍截图
            const partyInfo = await cdp.eval<{ memberCount: number; hasBattle: boolean }>(`
              const chip = document.querySelector('.party-panel .chip.good')?.textContent || '';
              const m = chip.match(/(\\d+)\\s*\\/\\s*4/);
              return { memberCount: m ? Number(m[1]) : 0, hasBattle: !!document.querySelector('.party-battle-box') };
            `);
            if (partyInfo.memberCount >= 2 || partyInfo.hasBattle) {
              partyTeamVerified = true;
              if (!partyShotTaken) {
                await cdp.screenshot(path.join(shotsDir, `shot-party-team-c${totalCycles}.png`));
                partyShotTaken = true;
              }
            }
            // 6) 仅每隔约 240 轮且未在试炼战中时解散一次以验证重组闭环（其余时间全程保持组队同行）
            if (!partyInfo.hasBattle && totalCycles >= 240 && totalCycles % 240 === 6) {
              const disbanded = await cdp.eval<boolean>(`
                window.confirm = () => true;
                const b = Array.from(document.querySelectorAll('.party-panel [data-act="party-act"]:not(:disabled)')).find(x => (x.textContent || '').includes('解散'));
                if (!b) return false;
                b.click();
                return true;
              `);
              if (disbanded) {
                bump('party_disband');
                await sleep(600);
              }
            }
          }
        } else if (slot === 7) {
          // G. 右栏「坊市」页签（一口价 / 竞价 / 拍卖会）+ 实测挂单/撤单/开拍/入场举牌
          if (await clickSel('[data-act="right-tab"][data-tab="auction"]', 450)) {
            bump('right_tab_auction');
            if (await clickSel('[data-act="auction-subtab"][data-tab="bid"]', 300)) {
              bump('auction_tab_bid');
              if (await clickSel('[data-act="auc-bid-place"]:not(:disabled)', 550)) {
                bump('auction_bid_place');
                await waitNotBusy(10000);
              }
            }
            if (await clickSel('[data-act="auction-subtab"][data-tab="fair"]', 300)) {
              bump('auction_tab_fair');
              if (await clickSel('[data-act="auc-fair-enter"]:not(:disabled)', 550)) {
                bump('auction_fair_enter');
                await waitNotBusy(10000);
              }
              if (await clickSel('[data-act="auc-fair-bid"]:not(:disabled)', 550)) {
                bump('auction_fair_bid');
                await waitNotBusy(10000);
              }
            }
            if (await clickSel('[data-act="auction-subtab"][data-tab="fixed"]', 300)) bump('auction_tab_fixed');

            // 如果当前就在坊市可交易，每 20 分钟做一次“上架 1 件 -> 立即撤单”闭环
            if (now - lastAuctionCycleMs > 20 * 60 * 1000) {
              const listed = await cdp.eval<boolean>(`
                const form = document.querySelector('form[data-form="auc-list"]');
                const btn = form ? form.querySelector('button[type="submit"]') : null;
                if (!form || !btn || btn.disabled) return false;
                const price = document.getElementById('auc-list-price');
                if (price) { price.value = '88'; price.dispatchEvent(new Event('input', { bubbles: true })); }
                form.requestSubmit();
                return true;
              `);
              if (listed) {
                bump('auction_list_item');
                lastAuctionCycleMs = now;
                await sleep(900);
                if (await clickSel('[data-act="auc-cancel"]:not(:disabled)', 700)) {
                  bump('auction_cancel_item');
                }
              }
            }
          }
        } else if (slot === 8) {
          // H. 右栏「传音」页签（切换频道 + 发送传音 + 验证自动滚底）
          if (await clickSel('[data-act="right-tab"][data-tab="chat"]', 450)) {
            bump('right_tab_chat');
            await cdp.eval(`
              const tabs = Array.from(document.querySelectorAll('[data-act="world-chat-tab"]'));
              if (tabs.length > 1) tabs[${totalCycles} % tabs.length].click();
            `);
            await sleep(400);
            // 每 24 轮发一次传音避免刷屏或触发限流
            if (totalCycles % 24 === 8 || totalCycles <= 12) {
              const sent = await cdp.eval<boolean>(`
                const form = document.querySelector('form[data-form="world-chat"]');
                const inp = document.getElementById('world-chat-input');
                if (!form || !inp) return false;
                inp.value = '仙途漫漫，诸位道友修行安好？（巡检第' + ${totalCycles} + '轮）';
                inp.dispatchEvent(new Event('input', { bubbles: true }));
                form.requestSubmit();
                return true;
              `);
              if (sent) {
                bump('world_chat_send');
                await sleep(700);
                const nearBottom = await cdp.eval<boolean>(`
                  const list = document.getElementById('world-chat-list');
                  if (!list) return true;
                  return (list.scrollHeight - list.scrollTop - list.clientHeight) <= 36;
                `);
                if (!nearBottom) layoutFailures.push({ at: new Date().toISOString(), cycle: totalCycles, issues: ['world_chat_not_scrolled_bottom'] });
              }
            }
          }
        } else if (slot === 9) {
          // I. 快捷键 + 地界拓扑简图弹窗 + 久别摘要 + 账号弹窗 + 昼夜主题切换
          await cdp.pressKey('m', 'KeyM', 77);
          await sleep(450);
          const mapOpened = await cdp.eval<boolean>(`return !!document.querySelector('.svg-map-wrap');`);
          if (mapOpened) {
            bump('hotkey_map_open');
            // 校验 SVG 拓扑节点键盘无障碍属性与动态节点标记
            const a11yInfo = await cdp.eval<{ clickableCnt: number; a11yOk: boolean; dynNodeCnt: number }>(`
              const nodes = Array.from(document.querySelectorAll('.svg-map-node.clickable'));
              const a11yOk = nodes.length > 0 && nodes.every(n => n.getAttribute('role') === 'button' && n.getAttribute('tabindex') === '0' && !!(n.getAttribute('aria-label') || '').trim());
              const dynNodeCnt = document.querySelectorAll('.svg-map-node.dynamic').length;
              return { clickableCnt: nodes.length, a11yOk, dynNodeCnt };
            `);
            if (a11yInfo.a11yOk) mapA11yVerified = true;
            if (a11yInfo.dynNodeCnt > 0) bump('map_dynamic_nodes_seen');

            // 轮换赶往云集大街（坊市挂单）/ 动态边地 / 青云演武场（宗门与同行试炼）/ 药铺 / 相邻节点
            const preferMarket = totalCycles % 36 === 9;
            const preferSect = totalCycles % 36 === 21;
            const jumped = await cdp.eval<string>(`
              const dynBtn = document.querySelector('button[data-act="travel-to"][data-loc^="dyn_"]:not(:disabled)')
                || document.querySelector('.svg-map-node.dynamic[data-act="travel-to"]');
              const marketBtn = document.querySelector('button[data-act="travel-to"][data-loc="yj_jie"]:not(:disabled)')
                || document.querySelector('button[data-act="travel-to"][data-loc="yj_kou"]:not(:disabled)');
              const sectBtn = document.querySelector('button[data-act="travel-to"][data-loc="qingyun_yantai"]:not(:disabled)')
                || document.querySelector('button[data-act="travel-to"][data-loc="qingyun_men"]:not(:disabled)')
                || document.querySelector('button[data-act="travel-to"][data-loc="jiushi"]:not(:disabled)');
              const target = (${preferMarket} && marketBtn)
                || (${preferSect} && sectBtn)
                || dynBtn
                || marketBtn
                || document.querySelector('button[data-act="travel-to"]:not(:disabled)')
                || document.querySelector('[data-act="travel-to"]');
              if (!target) return '';
              const loc = target.getAttribute('data-loc') || 'other';
              target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
              return loc;
            `);
            if (jumped) {
              bump('map_travel_to');
              if (jumped.startsWith('dyn_')) bump('map_travel_to_dynamic');
              await sleep(600);
            }
            await cdp.pressKey('Escape', 'Escape', 27);
            await sleep(250);
          }
          // 快捷键 ? 打开帮助再 Esc 关闭
          await clickSel('[data-act="open-hotkeys"]', 350);
          bump('modal_hotkeys_open');
          await cdp.pressKey('Escape', 'Escape', 27);
          await sleep(250);
          // 久别摘要
          if (await clickSel('[data-act="open-summary"]', 500)) {
            bump('modal_summary_open');
            await closeAnyModal();
          }
          // 账号弹窗（只切换页签查看，不改账号密码）
          if (await clickSel('[data-act="open-account"]', 450)) {
            bump('modal_account_open');
            await clickSel('[data-act="account-tab"][data-tab="login"]', 200);
            await clickSel('[data-act="account-tab"][data-tab="rename"]', 200);
            await clickSel('[data-act="account-tab"][data-tab="bind"]', 200);
            await closeAnyModal();
          }
          // 切换昼/夜主题检验双主题布局
          if (await clickSel('[data-act="toggle-theme"]', 450)) {
            bump('theme_toggle');
            await checkLayoutAndText(totalCycles);
          }
        } else if (slot === 10) {
          // J. 主动寻找野物体验完整逐回合战斗（若当前地界有异动）
          if (await clickSel('.scene-chip.foe:not(:disabled)', 600)) {
            bump('scene_fight_foe');
            await waitNotBusy(15000);
            await resolveBlockingCards();
          } else {
            // 否则切一次游历方式再走一步
            await cdp.eval(`
              const sel = document.querySelector('select[data-cfg="strategy"]');
              if (sel) {
                const modes = ['travel', 'explore', 'cultivate'];
                sel.value = modes[${totalCycles} % modes.length];
                sel.dispatchEvent(new Event('change', { bubbles: true }));
              }
            `);
            bump('topbar_strategy_switch');
            await sleep(400);
            if (await clickSel('[data-act="host-step"]:not(:disabled)', 600)) {
              bump('topbar_host_step');
              await waitNotBusy(25000);
            }
          }
          await resolveBlockingCards();
        } else if (slot === 11) {
          // K. 自动托管模式运行 12 秒，再暂停托管（真实测试托管挂机 + AI 自动触发）
          await cdp.eval(`
            const sel = document.querySelector('select[data-cfg="strategy"]');
            if (sel && sel.value !== 'travel') {
              sel.value = 'travel';
              sel.dispatchEvent(new Event('change', { bubbles: true }));
            }
          `);
          await sleep(300);
          if (await clickSel('[data-act="host-start"]:not(:disabled)', 500)) {
            bump('topbar_host_start');
            const waitRunMs = durationMin <= 5 ? 6000 : 14000;
            await sleep(waitRunMs);
            if (await clickSel('[data-act="host-pause"]:not(:disabled)', 500)) {
              bump('topbar_host_pause');
            }
            await waitNotBusy(20000);
            await resolveBlockingCards();
          }
        } else {
          // L. 回到设置监控检查 AI 实时消耗 + 常规单步 + 路由点击
          if (await clickSel('[data-act="open-settings"]', 450)) {
            if (await clickSel('[data-act="settings-tab"][data-tab="monitor"]', 450)) {
              await clickSel('[data-act="refresh-ai"]', 600);
              const monTxt = await cdp.eval<string>(`return (document.querySelector('.modal')?.textContent || '').replace(/\\s+/g, ' ').trim();`);
              if (monTxt.includes('已开启')) aiMonitorVerified = true;
              aiMonitorSnapshot = monTxt.slice(0, 260);
              bump('modal_settings_ai_refresh');
            }
            await closeAnyModal();
          }
          if (await clickSel('[data-act="right-tab"][data-tab="life"]', 300)) {
            if (await clickSel('.route-chip', 300)) {
              bump('life_route_toggle');
              await clickSel('[data-act="apply-path"]', 400);
            }
          }
        }
      } catch (err) {
        consoleErrors.push({ at: new Date().toISOString(), text: `[driver_catch cycle=${totalCycles} slot=${slot}] ${err instanceof Error ? err.message : String(err)}` });
      }

      // 每轮检查新界面方案 A 布局不变量 & 文本健康度；若落入动态地界则即时测试水墨画卷与奇物
      const chk = await checkLayoutAndText(totalCycles);
      if (chk.inDynPlace) {
        await inspectAndInteractDynamicPlace(totalCycles);
      }

      // 每 30 分钟抓一张过程截图（短测 1 分钟抓 1 张）
      const shotIntervalMs = durationMin <= 5 ? 55_000 : 30 * 60 * 1000;
      if (Date.now() - lastShotMs >= shotIntervalMs) {
        const minMark = Math.round((Date.now() - startTime) / 60000);
        await cdp.screenshot(path.join(shotsDir, `shot-m${String(minMark).padStart(3, '0')}-${chk.theme}.png`));
        lastShotMs = Date.now();
      }

      // 每 15 分钟写一次滚动检查点（短测每 1 分钟）
      const cpIntervalMs = durationMin <= 5 ? 60_000 : 15 * 60 * 1000;
      if (Date.now() - lastCheckpointMs >= cpIntervalMs) {
        remoteAiLatest = await fetchRemoteAiStatus();
        const aiCallsNow = isRemoteHost
          ? Math.max(0, (remoteAiLatest?.calls ?? 0) - (remoteAiStart?.calls ?? 0))
          : queryAiUsageDelta(startAiId, account.id).remoteCalls;
        dynMapLatest = await fetchDynamicMapStatus();
        checkpoints.push({
          at: new Date().toISOString(),
          elapsedMin: Math.round((Date.now() - startTime) / 60000),
          cycle: totalCycles,
          loc: chk.locName,
          realm: chk.realmName,
          stones: chk.stones,
          theme: chk.theme,
          activeQuests: chk.activeQuestCount,
          dynBranches: dynMapLatest.branchCount ?? 0,
          dynNodes: dynMapLatest.nodeCount ?? 0,
          httpTotal: totalHttpRequests,
          http4xx: httpErrors.length,
          http5xx: http5xx.length,
          consoleErrors: consoleErrors.length,
          pageErrors: pageErrors.length,
          layoutFailures: layoutFailures.length,
          dupLogs: consecutiveDupLogCount,
          aiRemoteCalls: aiCallsNow
        });
        writeReport('running');
        lastCheckpointMs = Date.now();
      }

      // 每 5 分钟输出一次简洁进度日志（短测每 30 秒）
      const logIntervalMs = durationMin <= 5 ? 30_000 : 5 * 60 * 1000;
      if (Date.now() - lastLogPrintMs >= logIntervalMs) {
        remoteAiLatest = await fetchRemoteAiStatus();
        const aiCallsNow = isRemoteHost
          ? Math.max(0, (remoteAiLatest?.calls ?? 0) - (remoteAiStart?.calls ?? 0))
          : queryAiUsageDelta(startAiId, account.id).remoteCalls;
        const mins = ((Date.now() - startTime) / 60000).toFixed(1);
        console.log(
          `[${prefix}] t=${mins}m/${durationMin}m cycle=${totalCycles} loc=${chk.locName} realm=${chk.realmName} stones=${chk.stones} ` +
          `http=${totalHttpRequests}(5xx=${http5xx.length},4xx=${httpErrors.length}) jsErr=${consoleErrors.length + pageErrors.length} ` +
          `layoutFail=${layoutFailures.length} dupLog=${consecutiveDupLogCount} aiDeltaCalls=${aiCallsNow}`
        );
        lastLogPrintMs = Date.now();
      }

      // 节流间隔：让页面、服务器与个人 AI 每日预算在 3 小时内均匀覆盖
      await sleep(durationMin <= 5 ? 800 : 6500);
    }

    // 收尾：确保停止托管、切回宣纸昼读并抓终局截图
    await closeAnyModal();
    await clickSel('[data-act="host-pause"]:not(:disabled)', 400);
    const curTheme = await cdp.eval<string>(`return document.documentElement.dataset.theme || 'paper';`);
    if (curTheme !== 'paper') await clickSel('[data-act="toggle-theme"]', 450);
    await clickSel('[data-act="right-tab"][data-tab="life"]', 350);
    await checkLayoutAndText(totalCycles + 1);
    dynMapLatest = await fetchDynamicMapStatus();
    remoteAiLatest = await fetchRemoteAiStatus();
    await cdp.screenshot(path.join(shotsDir, '99-final-day.png'));

    const finalReport = writeReport('completed');
    console.log(`[${prefix}] COMPLETED! Report saved to: ${reportPath}`);
    console.log(`[${prefix}] SUMMARY: cycles=${totalCycles} http=${totalHttpRequests} 5xx=${http5xx.length} 4xx=${httpErrors.length} consoleErr=${consoleErrors.length} pageErr=${pageErrors.length} layoutFail=${layoutFailures.length} dupLog=${consecutiveDupLogCount} hallucination=${hallucinationHits.length} aiDeltaCalls=${finalReport.aiLlm.delta.remoteCalls}`);
  } finally {
    cdp.close();
    try { chromeProc.kill(); } catch { /* ignore */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[sim-ui-3h] FATAL:', err);
  process.exit(1);
});
