/**
 * 六路行者 4 小时独立漫游 · 世界影响 · 破隐战役 · 拍卖会全链路实测脚本
 *
 * 特点（100% 真实 HTTP 请求，只读 sqlite 仅用于启动取 token 与周期性采样世界宏观变量快照，绝不打印/落盘 token）：
 *   1. 6 个角色（方青术、纪素书、余晚潮、石听涧、晏止水、霍长川）各自独立 async 漫游循环，不强制齐步走；
 *   2. 共同响应并推进真实服自动爆发的「破隐出世」跨势力战役（动态读取 controls 适配四阶段：rumor/investigation/preparation/confrontation + settled 领赏）；
 *   3. 完整支持并监控云集大街定期大型拍卖会（auctionFair：announced 送拍/委托代拍、opening/lot_active 入场与真人+NPC 同台举牌）
 *      以及常设坊市真竞价（auctionBids，含 NPC 竞价员实时介入）与一口价寄售；
 *   4. 持续追踪个人突破、V2 自由奇遇（优先 world_shift 撬动世局）、动态秘地开辟与全服共享参悟、稀缺资源争锋、隐世世家引荐与偶遇组队；
 *   5. 每 5 分钟采集一次全服宏观变量快照（world_meta var:*、situation、hidden_clans、clan_campaigns、auction_fairs、dynamic_map_branches），
 *      直观产出 4 小时「前后世界变化对照表」与完整 Bug 雷达。
 *
 * 用法：
 *   node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/sim-six-roam-4h.ts --duration-min 240
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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
const DURATION_MIN = argNum('--duration-min', 240);
const DB_FILE = argStr('--db', 'data/xiuxian.db');
const MIN_GAP_MS = argNum('--min-gap-ms', 4500);
const MAX_GAP_MS = argNum('--max-gap-ms', 7500);

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_TAG = DURATION_MIN >= 200 ? '4h' : `${Math.round(DURATION_MIN)}m`;
const LOG_PATH = path.join(DATA_DIR, `sim-six-roam-${RUN_TAG}-${STAMP}.log`);
const REPORT_PATH = path.join(DATA_DIR, `sim-six-roam-${RUN_TAG}-${STAMP}-report.json`);

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const randGap = () => MIN_GAP_MS + Math.floor(Math.random() * Math.max(500, MAX_GAP_MS - MIN_GAP_MS));

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: string, msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (['INFO', 'CAMPAIGN', 'FAIR', 'AUCTION', 'WORLD', 'BREAKTHROUGH', 'BUG', 'WARN', 'ERR', 'SUMMARY'].includes(level)) {
    console.log(line);
  }
}

interface RoamSpec {
  readonly idPrefix: string;
  readonly legacyName: string;
  readonly targetName: string;
  readonly preferredSide: 'clan' | 'sect' | 'neutral';
  readonly preferredHubs: readonly string[];
}

const ROSTER: readonly RoamSpec[] = [
  { idPrefix: 'f72d59f2', legacyName: '问仙行者862', targetName: '方青术', preferredSide: 'clan', preferredHubs: ['yaopu', 'pomeao', 'shanlin', 'yj_jie', 'wangyunpo', 'hs_waiyan', 'jiushi'] },
  { idPrefix: '026e6fc9', legacyName: '问仙行者555', targetName: '纪素书', preferredSide: 'sect', preferredHubs: ['zhenzhong', 'shanxia', 'yj_jie', 'guandao', 'pomeao', 'shanlin', 'hewan'] },
  { idPrefix: '58d23646', legacyName: '问仙行者223', targetName: '余晚潮', preferredSide: 'neutral', preferredHubs: ['hewan', 'qinghedu', 'hs_ludang', 'hs_waiyan', 'shanlin', 'yj_jie', 'pomeao'] },
  { idPrefix: 'c5728c0e', legacyName: '问仙行者923', targetName: '石听涧', preferredSide: 'clan', preferredHubs: ['shanlin', 'qy_zhulin', 'qy_qiaojing', 'lz_zhen', 'lz_huangcun', 'yj_jie', 'pomeao'] },
  { idPrefix: 'ed088cfe', legacyName: '问仙行者680', targetName: '晏止水', preferredSide: 'sect', preferredHubs: ['qingyun_dian', 'shanxia', 'zhenzhong', 'hs_waiyan', 'yj_jie', 'jiushi', 'wangyunpo'] },
  { idPrefix: '3ad0f864', legacyName: '问仙行者703', targetName: '霍长川', preferredSide: 'neutral', preferredHubs: ['guandao', 'dongyi', 'yj_shangdao', 'yj_huozhan', 'yj_jie', 'qy_zhulin', 'pomeao'] }
];

interface AgentCtx {
  readonly id: string;
  readonly token: string;
  readonly spec: RoamSpec;
  name: string;
  loc: string;
  realm: number;
  realmName: string;
  cult: number;
  cultNeed: number;
  stones: number;
  hp: number;
  hpMax: number;
  mp: number;
  mpMax: number;
  energy: number;
  inSect: boolean;
  steps: number;
  breakthroughBackoffUntil: number;
  lastSnap: Rec;
  visitedLocs: Set<string>;
  fairConsignedIds: Set<string>;
  fairProxiedKeys: Set<string>;
  fairBidCount: number;
  fairEnteredIds: Set<string>;
  auctionBidsOpened: number;
  auctionBidsPlaced: number;
  auctionLists: number;
  auctionBuys: number;
  campaignContribs: number;
  campaignClaims: number;
  worldShifts: number;
  breakthroughs: number;
  scarceBids: number;
  scarceWins: number;
  frontierQuests: number;
  dynamicInteractions: number;
  clanInteracts: number;
  clanReferralsSent: number;
  fightsWon: number;
}

interface BugRecord {
  at: string;
  severity: 'CRITICAL' | 'HIGH' | 'WARN';
  category: string;
  actor: string;
  detail: string;
  meta?: Record<string, unknown>;
}

const MAP_EDGES: Record<string, Record<string, string>> = {
  zhenzhong: { n: 'beimen', s: 'guandao', e: 'jiushi', w: 'yaopu' },
  jiushi: { w: 'zhenzhong', n: 'tiepu' },
  yaopu: { e: 'zhenzhong', n: 'pomeao' },
  tiepu: { s: 'jiushi', w: 'beimen' },
  beimen: { s: 'zhenzhong', e: 'tiepu', n: 'shanxia' },
  guandao: { n: 'zhenzhong', s: 'shanlin', e: 'dongyi', w: 'hs_ludang' },
  shanlin: { n: 'guandao', e: 'pomeao' },
  pomeao: { s: 'yaopu', w: 'shanlin' },
  shanxia: { s: 'beimen', n: 'qingyun_men', w: 'qy_zhulin' },
  qingyun_men: { s: 'shanxia', n: 'qingyun_yantai' },
  qingyun_yantai: { s: 'qingyun_men', n: 'qingyun_shilian' },
  qingyun_shilian: { s: 'qingyun_yantai', w: 'qingyun_dian' },
  qingyun_dian: { e: 'qingyun_shilian' },
  dongyi: { w: 'guandao', e: 'qinghedu', n: 'wangyunpo', s: 'yj_kou' },
  qinghedu: { w: 'dongyi', s: 'hewan', e: 'lz_zhen' },
  hewan: { n: 'qinghedu' },
  wangyunpo: { s: 'dongyi' },
  qy_zhulin: { e: 'shanxia', n: 'qy_qiaojing', w: 'qy_yaogu' },
  qy_yaogu: { e: 'qy_zhulin' },
  qy_qiaojing: { s: 'qy_zhulin', n: 'qy_songlin' },
  qy_songlin: { s: 'qy_qiaojing', n: 'cl_kou' },
  cl_kou: { s: 'qy_songlin', n: 'cl_gudao' },
  cl_gudao: { s: 'cl_kou', n: 'cl_shouxue', e: 'cl_yingchou' },
  cl_shouxue: { s: 'cl_gudao' },
  cl_yingchou: { w: 'cl_gudao' },
  yj_kou: { n: 'dongyi', s: 'yj_jie', w: 'yj_shangdao' },
  yj_jie: { n: 'yj_kou', e: 'yj_shouhuo' },
  yj_shouhuo: { w: 'yj_jie' },
  yj_shangdao: { e: 'yj_kou', s: 'yj_huozhan' },
  yj_huozhan: { n: 'yj_shangdao' },
  lz_zhen: { w: 'qinghedu', n: 'lz_huangcun', e: 'lz_tiangeng', s: 'lz_jiudu' },
  lz_huangcun: { s: 'lz_zhen' },
  lz_tiangeng: { w: 'lz_zhen', e: 'lz_kuangkeng' },
  lz_kuangkeng: { w: 'lz_tiangeng' },
  lz_jiudu: { n: 'lz_zhen' },
  hs_ludang: { e: 'guandao', s: 'hs_waiyan' },
  hs_waiyan: { n: 'hs_ludang', e: 'hs_wulin', s: 'hs_chenchuan' },
  hs_wulin: { w: 'hs_waiyan' },
  hs_chenchuan: { n: 'hs_waiyan' }
};

function mergeExitsFromSnap(snap: Rec): void {
  const mapList = arr(snap.map).map(rec);
  for (const m of mapList) {
    const id = str(m.id);
    const mExits = rec(m.exits);
    if (id && Object.keys(mExits).length) {
      MAP_EDGES[id] = { ...(MAP_EDGES[id] ?? {}) };
      for (const [d, target] of Object.entries(mExits)) {
        if (typeof target === 'string' && target) MAP_EDGES[id]![d] = target;
      }
    }
  }
}

function bfsFirstDir(from: string, to: string): string | null {
  if (from === to) return null;
  const seen = new Set<string>([from]);
  const q: Array<{ loc: string; firstDir: string }> = [];
  for (const [dir, nxt] of Object.entries(MAP_EDGES[from] ?? {})) {
    if (!nxt || seen.has(nxt)) continue;
    if (nxt === to) return dir;
    seen.add(nxt);
    q.push({ loc: nxt, firstDir: dir });
  }
  while (q.length) {
    const cur = q.shift()!;
    for (const [, nxt] of Object.entries(MAP_EDGES[cur.loc] ?? {})) {
      if (!nxt || seen.has(nxt)) continue;
      if (nxt === to) return cur.firstDir;
      seen.add(nxt);
      q.push({ loc: nxt, firstDir: cur.firstDir });
    }
  }
  return null;
}

const report = {
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  endedAt: '',
  durationMinTarget: DURATION_MIN,
  baseUrl: BASE,
  logPath: LOG_PATH,
  reportPath: REPORT_PATH,
  http: {
    total: 0,
    ok: 0,
    expected4xx: 0,
    unexpected4xx: 0,
    fail5xx: 0,
    networkErr: 0,
    slowOver10s: 0,
    latenciesSample: [] as number[],
    p50: 0,
    p95: 0,
    max: 0
  },
  campaigns: {
    seen: {} as Record<string, { title: string; phasesSeen: string[]; status: string; outcome: string | null }>,
    totalContribs: 0,
    totalClaims: 0,
    events: [] as string[]
  },
  auctionFair: {
    fairsObserved: {} as Record<string, { phasesSeen: string[]; startDay: number; startHour: number; startsAtUtc: number; lotsCount: number; crowdCount: number }>,
    consignments: 0,
    proxyBids: 0,
    entries: 0,
    liveBids: 0,
    events: [] as string[]
  },
  marketAuction: {
    bidsOpened: 0,
    playerBidsPlaced: 0,
    fixedLists: 0,
    fixedBuys: 0,
    events: [] as string[]
  },
  worldImpact: {
    worldShiftsResolved: 0,
    worldShiftDetails: [] as string[],
    breakthroughs: [] as string[],
    scarceBids: 0,
    scarceWins: 0,
    frontierQuests: 0,
    dynamicInteractions: 0,
    clanReferrals: 0,
    clanInteracts: 0,
    townGazetteRefreshes: 0,
    sectAffairRefreshes: 0,
    worldChatSent: 0,
    localChatSent: 0
  },
  worldSnapshotStart: {} as Record<string, unknown>,
  worldSnapshotEnd: {} as Record<string, unknown>,
  worldTimeline: [] as Array<Record<string, unknown>>,
  hallucinationScanned: 0,
  hallucinationLeaks: [] as Array<{ at: string; actor: string; category: string; match: string; sample: string }>,
  bugs: [] as BugRecord[],
  agents: {} as Record<string, Record<string, unknown>>
};

function recordBug(severity: BugRecord['severity'], category: string, actor: string, detail: string, meta?: Record<string, unknown>): void {
  report.bugs.push({ at: new Date().toISOString(), severity, category, actor, detail, ...(meta ? { meta } : {}) });
  log('BUG', `[${severity}] [${category}] (${actor}) ${detail}`, meta);
}

function scanHallucination(actor: string, category: string, text: string): void {
  const clean = text.trim();
  if (!clean) return;
  report.hallucinationScanned++;
  const m = clean.match(HALLUCINATION_SCAN_RE);
  if (m) {
    report.hallucinationLeaks.push({ at: new Date().toISOString(), actor, category, match: m[0], sample: clean.slice(0, 120) });
    recordBug('WARN', 'hallucination_leak', actor, `命中破壁/幻觉词「${m[0]}」[${category}]: ${clean.slice(0, 80)}`);
  }
}

async function api(
  agent: { token: string; name: string },
  method: 'GET' | 'POST' | 'PATCH',
  endpoint: string,
  body?: Record<string, unknown>,
  allowStatuses: number[] = []
): Promise<{ ok: boolean; status: number; ms: number; data: Rec; netErr?: string }> {
  const t0 = Date.now();
  report.http.total++;
  try {
    const res = await fetch(BASE + endpoint, {
      method,
      headers: {
        ...(agent.token ? { 'X-Token': agent.token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(45_000)
    });
    const ms = Date.now() - t0;
    if (report.http.latenciesSample.length < 5000) report.http.latenciesSample.push(ms);
    else if (Math.random() < 0.2) report.http.latenciesSample[Math.floor(Math.random() * 5000)] = ms;
    if (ms > report.http.max) report.http.max = ms;
    if (ms > 10_000) {
      report.http.slowOver10s++;
      recordBug('WARN', 'slow_http', agent.name, `${method} ${endpoint} 耗时 ${ms}ms`, { status: res.status });
    }
    let data: Rec = {};
    try { data = rec(await res.json()); } catch { /* ignore */ }

    const errStr = str(data.error) + ' ' + str(data.message);
    if (/SQLITE_BUSY|database is locked/i.test(errStr)) {
      recordBug('CRITICAL', 'sqlite_busy', agent.name, `${method} ${endpoint} 触发 SQLITE_BUSY`, { status: res.status, err: errStr.slice(0, 120) });
    }
    if (res.ok) report.http.ok++;
    else if (allowStatuses.includes(res.status)) report.http.expected4xx++;
    else if (res.status >= 500) {
      report.http.fail5xx++;
      recordBug('CRITICAL', 'http_5xx', agent.name, `${method} ${endpoint} -> HTTP ${res.status}`, { err: str(data.error), msg: str(data.message).slice(0, 140) });
    } else {
      report.http.unexpected4xx++;
      recordBug('HIGH', 'http_4xx_unexpected', agent.name, `${method} ${endpoint} -> HTTP ${res.status}`, { err: str(data.error), msg: str(data.message).slice(0, 140) });
    }
    return { ok: res.ok, status: res.status, ms, data };
  } catch (e) {
    const ms = Date.now() - t0;
    report.http.networkErr++;
    const msg = e instanceof Error ? e.message : String(e);
    recordBug('CRITICAL', 'network_error', agent.name, `${method} ${endpoint} 网络异常 (${ms}ms): ${msg}`);
    return { ok: false, status: 0, ms, data: {}, netErr: msg };
  }
}

function sampleWorldStateReadOnly(): Record<string, unknown> {
  const dbPath = path.resolve(ROOT, DB_FILE);
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const metaRows = db.prepare("SELECT key, value FROM world_meta WHERE key IN ('day','hour','tick','situation') OR key LIKE 'var:%'").all() as Array<{ key: string; value: string }>;
    const vars: Record<string, number> = {};
    let day = 0, hour = 0, tick = 0;
    let situation: unknown = null;
    for (const r of metaRows) {
      if (r.key === 'day') day = Number(r.value);
      else if (r.key === 'hour') hour = Number(r.value);
      else if (r.key === 'tick') tick = Number(r.value);
      else if (r.key === 'situation') { try { situation = JSON.parse(r.value); } catch { /* ignore */ } }
      else if (r.key.startsWith('var:')) vars[r.key.slice(4)] = Number(r.value);
    }
    const campaigns = db.prepare('SELECT campaign_id, title, phase, status, outcome, clan_id FROM clan_campaigns ORDER BY started_tick DESC LIMIT 5').all();
    const clans = db.prepare('SELECT clan_id, name, revealed_globally FROM hidden_clans').all();
    const fairs = db.prepare('SELECT id, phase, start_slot, projected_slot, current_seq FROM auction_fairs ORDER BY rowid DESC LIMIT 3').all();
    const fairLots = db.prepare('SELECT fair_id, seq, item_key, source, status, winner_kind, amount FROM auction_fair_lots ORDER BY rowid DESC LIMIT 12').all();
    const npcBidDecisions = (db.prepare('SELECT count(*) as c FROM auction_npc_bid_decisions').get() as { c: number }).c;
    const bidListings = (db.prepare('SELECT count(*) as c FROM auction_bid_listings').get() as { c: number }).c;
    const bidReceipts = (db.prepare('SELECT count(*) as c FROM auction_bid_receipts').get() as { c: number }).c;
    const branches = (db.prepare('SELECT count(*) as c FROM dynamic_map_branches').get() as { c: number }).c;
    const branchClaims = (db.prepare('SELECT count(*) as c FROM dynamic_location_claims').get() as { c: number }).c;
    const scarceClaims = (db.prepare('SELECT count(*) as c FROM scarce_claims').get() as { c: number }).c;
    const gazettes = (db.prepare('SELECT count(*) as c FROM town_gazettes').get() as { c: number }).c;
    return {
      at: new Date().toISOString(),
      world: { day, hour, tick },
      vars,
      situation,
      campaigns,
      clans,
      fairs,
      fairLotsCount: fairLots.length,
      fairLotsRecent: fairLots.slice(0, 6),
      npcBidDecisions,
      bidListings,
      bidReceipts,
      branches,
      branchClaims,
      scarceClaims,
      gazettes
    };
  } finally {
    db.close();
  }
}

function updateAgentFromSnap(a: AgentCtx, snap: Rec): void {
  if (!snap || Object.keys(snap).length === 0) return;
  a.lastSnap = snap;
  mergeExitsFromSnap(snap);
  const p = rec(snap.player);
  const here = rec(snap.here);
  const newLoc = str(here.loc, str(p.loc));
  if (newLoc) { a.loc = newLoc; a.visitedLocs.add(newLoc); }
  if (str(p.name)) a.name = str(p.name);
  a.realm = num(p.realm, a.realm);
  a.realmName = str(p.realmName, a.realmName);
  a.cult = num(p.cult, a.cult);
  a.cultNeed = num(p.cultNeed, num(p.cult_need, a.cultNeed));
  a.stones = num(p.stones, a.stones);
  a.hp = num(p.hp, a.hp);
  a.hpMax = num(p.hpMax, num(p.hp_max, a.hpMax));
  a.mp = num(p.mp, a.mp);
  a.mpMax = num(p.mpMax, num(p.mp_max, a.mpMax));
  a.energy = num(p.energy, a.energy);
  const items = arr(p.items).map(rec);
  a.inSect = Boolean(p.sect || rec(snap.sect).joined || items.some(i => str(i.name) === '宗门腰牌'));

  if (!Number.isFinite(a.hp) || !Number.isFinite(a.stones) || a.stones < 0 || a.hp < 0 || a.hpMax <= 0) {
    recordBug('CRITICAL', 'stat_invariant_broken', a.name, `异常数值 hp=${a.hp}/${a.hpMax} stones=${a.stones}`);
  }

  // 记录拍卖会状态观测
  const af = rec(snap.auctionFair);
  const fid = str(af.id);
  const fphase = str(af.phase);
  if (fid && fphase) {
    let entry = report.auctionFair.fairsObserved[fid];
    if (!entry) {
      entry = {
        phasesSeen: [],
        startDay: num(af.startDay),
        startHour: num(af.startHour),
        startsAtUtc: num(af.startsAtUtc),
        lotsCount: arr(af.lots).length,
        crowdCount: arr(af.crowd).length
      };
      report.auctionFair.fairsObserved[fid] = entry;
      log('FAIR', `观测到定期拍卖会 ${fid}：阶段=${fphase}，预定第${entry.startDay}日${entry.startHour}时开拍（${str(af.notice)}）`);
    }
    entry.lotsCount = Math.max(entry.lotsCount, arr(af.lots).length);
    entry.crowdCount = Math.max(entry.crowdCount, arr(af.crowd).length);
    if (!entry.phasesSeen.includes(fphase)) {
      entry.phasesSeen.push(fphase);
      log('FAIR', `拍卖会 ${fid} 阶段跃迁 -> [${fphase}] | lots=${arr(af.lots).length} crowd=${arr(af.crowd).length} notice=${str(af.notice)}`);
    }
  }
}

async function refreshSnap(a: AgentCtx): Promise<Rec> {
  const r = await api(a, 'GET', '/host/status');
  const snap = rec(r.data.snapshot);
  updateAgentFromSnap(a, snap);
  return snap;
}

function itemCountInSnap(snap: Rec, itemName: string): number {
  return arr(rec(snap.player).items).map(rec).filter(i => str(i.name) === itemName).reduce((s, i) => s + num(i.n, 1), 0);
}

async function handlePendingFreeEncounter(a: AgentCtx): Promise<boolean> {
  const feRes = await api(a, 'GET', '/free-encounter', undefined, [400]);
  const pending = rec(feRes.data.pending);
  const evId = str(pending.event_id);
  const prop = rec(pending.proposal);
  if (!evId || !Object.keys(prop).length) return false;

  const title = str(prop.title);
  scanHallucination(a.name, 'v2_proposal', `${title} ${str(prop.narrative)}`);
  const choices = arr(prop.choices).map(rec);
  if (choices.length === 0) {
    await api(a, 'POST', '/host/free-encounter/discard', { event_id: evId }, [400]);
    return true;
  }

  // 优先 world_shift > discover_place > 正向收益
  const pick = choices.find(c => arr(c.effects).map(rec).some(e => str(e.type) === 'world_shift'))
    ?? choices.find(c => arr(c.effects).map(rec).some(e => str(e.type) === 'discover_place'))
    ?? choices.find(c => arr(c.effects).map(rec).some(e => ['relation_delta', 'cult_gain', 'clue_add', 'item_roll'].includes(str(e.type))))
    ?? choices[0]!;
  const hasWs = arr(pick.effects).map(rec).some(e => str(e.type) === 'world_shift');
  const res = await api(a, 'POST', '/free-encounter/resolve', { choiceId: str(pick.id, 'A'), event_id: evId }, [400]);
  if (res.ok && res.data.ok === true) {
    const ruleText = str(res.data.ruleText);
    const nar = str(res.data.narrative, str(res.data.narration));
    scanHallucination(a.name, 'v2_result', `${ruleText} ${nar}`);
    if (hasWs || ruleText.includes('牵动世局') || ruleText.includes('异常度') || ruleText.includes('治安')) {
      a.worldShifts++;
      report.worldImpact.worldShiftsResolved++;
      const line = `[${a.name}] 「${title}」 -> ${ruleText.slice(0, 120)}`;
      report.worldImpact.worldShiftDetails.push(line);
      log('WORLD', `世局变动奇遇结算！${line}`);
    }
    return true;
  }
  await api(a, 'POST', '/host/free-encounter/discard', { event_id: evId }, [400]);
  return false;
}

async function clearBlockers(a: AgentCtx): Promise<Rec> {
  let snap = await refreshSnap(a);
  const battle = rec(snap.battle);
  if (Object.keys(battle).length > 0 && battle.active !== false && str(battle.foe || battle.enemyName || rec(battle.enemy).name)) {
    if (a.hp < Math.max(18, a.hpMax * 0.28)) {
      if (itemCountInSnap(snap, '疗伤丹') > 0) await api(a, 'POST', '/action', { type: 'battle', cmd: 'item', name: '疗伤丹' }, [400]);
      else await api(a, 'POST', '/action', { type: 'battle', cmd: 'flee' }, [400]);
    } else {
      const r = await api(a, 'POST', '/action', { type: 'battle', cmd: 'attack' }, [400]);
      const ns = rec(r.data.snapshot);
      if (Object.keys(ns).length) updateAgentFromSnap(a, ns);
      if (Object.keys(rec(a.lastSnap.battle)).length === 0 && a.hp > 0) a.fightsWon++;
    }
    return refreshSnap(a);
  }
  const enc = rec(snap.encounter);
  if (Object.keys(enc).length > 0 && (str(enc.title) || arr(enc.choices).length > 0)) {
    await api(a, 'POST', '/action', { type: 'encounter', id: '0' }, [400]);
    snap = await refreshSnap(a);
  }
  await handlePendingFreeEncounter(a);
  snap = await refreshSnap(a);
  if (a.energy <= 1 || a.hp < a.hpMax * 0.45) {
    if (a.hp < a.hpMax * 0.35 && itemCountInSnap(snap, '疗伤丹') > 0) await api(a, 'POST', '/action', { type: 'use', name: '疗伤丹' }, [400]);
    await api(a, 'POST', '/action', { type: 'rest' }, [400]);
    snap = await refreshSnap(a);
  }
  return snap;
}

async function stepToward(a: AgentCtx, targetLoc: string): Promise<boolean> {
  if (a.loc === targetLoc) return true;
  const dir = bfsFirstDir(a.loc, targetLoc);
  if (!dir) return false;
  const mv = await api(a, 'POST', '/action', { type: 'move', dir }, [400]);
  if (mv.ok) {
    const snap = rec(mv.data.snapshot);
    if (Object.keys(snap).length) updateAgentFromSnap(a, snap);
    else await refreshSnap(a);
    return a.loc === targetLoc;
  }
  return false;
}

/** 处理破隐出世跨势力战役：自动适配四阶段 controls（rumor/investigation/preparation/confrontation）+ settled 领赏 */
async function participateInCampaigns(a: AgentCtx): Promise<boolean> {
  const res = await api(a, 'GET', '/host/campaigns');
  const camps = arr(res.data.campaigns).map(rec);
  if (camps.length === 0) return false;

  let acted = false;
  for (const camp of camps) {
    const cid = str(camp.campaignId, str(camp.campaign_id));
    if (!cid) continue;
    const title = str(camp.title);
    const phase = str(camp.phase);
    const status = str(camp.status);
    const outcome = str(camp.outcome) || null;
    scanHallucination(a.name, 'campaign', `${title} ${str(camp.summary)}`);

    let recCamp = report.campaigns.seen[cid];
    if (!recCamp) {
      recCamp = { title, phasesSeen: [], status, outcome };
      report.campaigns.seen[cid] = recCamp;
      log('CAMPAIGN', `发现跨势力战役「${title}」(${cid}) 阶段=[${phase}] 状态=[${status}]`);
    }
    recCamp.status = status;
    recCamp.outcome = outcome;
    if (phase && !recCamp.phasesSeen.includes(phase)) {
      recCamp.phasesSeen.push(phase);
      log('CAMPAIGN', `战役「${title}」推进至阶段 [${phase}]！`);
    }

    if (status === 'active') {
      const enabledCtl = arr(camp.controls).map(rec).find(c => c.enabled === true && str(c.contribKind));
      if (enabledCtl) {
        const contribKind = str(enabledCtl.contribKind);
        const cr = await api(a, 'POST', '/host/campaigns/contribute', {
          campaignId: cid,
          contribKind,
          side: a.spec.preferredSide,
          idempotencyKey: `roam4h_${cid}_${phase}_${a.id}_${a.steps}`
        }, [400]);
        if (cr.ok && cr.data.ok === true) {
          a.campaignContribs++;
          report.campaigns.totalContribs++;
          acted = true;
          const ev = `[${a.name}] 参与「${title}」阶段=${phase} 动作=${contribKind} 阵营=${a.spec.preferredSide} -> points+${num(cr.data.pointsAdded)} nextPhase=${str(cr.data.phase)} status=${str(cr.data.status)}`;
          report.campaigns.events.push(ev);
          log('CAMPAIGN', ev);
        }
      }
    } else if (status === 'settled' && (camp.canClaimReward === true || (camp.rewardClaimed !== true && num(camp.myTotalPoints) > 0))) {
      const cl = await api(a, 'POST', '/host/campaigns/claim', { campaignId: cid }, [400]);
      if (cl.ok && cl.data.ok === true && cl.data.alreadyClaimed !== true) {
        a.campaignClaims++;
        report.campaigns.totalClaims++;
        acted = true;
        const ev = `[${a.name}] 领取「${title}」功赏：灵石+${num(cl.data.stones)} 修为+${num(cl.data.cult)}`;
        report.campaigns.events.push(ev);
        log('CAMPAIGN', ev);
      }
    }
  }
  return acted;
}

/** 定期大型拍卖会（auctionFair）全自动参与：announced 送拍+委托代拍；临开拍8分钟或 opening/lot_active 赶赴云集大街入场并举牌 */
async function participateInAuctionFair(a: AgentCtx, snap: Rec): Promise<boolean> {
  const af = rec(snap.auctionFair);
  const fid = str(af.id);
  const phase = str(af.phase);
  if (!fid || !phase || phase === 'scheduled' || phase === 'closed') return false;

  const lots = arr(af.lots).map(rec);
  const hasUnproxiedLot = lots.some(l => l.isMine !== true && !l.myProxy && !a.fairProxiedKeys.has(`${fid}:${num(l.seq)}`));
  const needsConsign = phase === 'announced' && af.canConsign === true && !a.fairConsignedIds.has(fid) && !lots.some(l => l.isMine === true);
  const msUntilStart = num(af.startsAtUtc) > 0 ? num(af.startsAtUtc) - Date.now() : 0;
  const urgentOpen = phase === 'opening' || phase === 'lot_active' || phase === 'lot_settled' || (phase === 'announced' && msUntilStart <= 8 * 60_000);

  // 若还在预告期且距离开拍 > 8 分钟、且已送拍/设好委托，不白等，继续外出漫游！
  if (!urgentOpen && !needsConsign && !hasUnproxiedLot) return false;

  if (a.loc !== 'yj_jie') {
    await stepToward(a, 'yj_jie');
    return true;
  }

  let acted = false;
  // 1) announced 阶段：送拍一件闲置物品 + 给非自己的拍品提交委托代拍
  if (phase === 'announced') {
    if (needsConsign && a.stones >= 5) {
      const consignables = arr(af.consignable).map(rec).filter(i => num(i.count) >= 1);
      const pick = consignables.find(i => ['紫玉兰', '灵芝草', '妖血', '玄铁矿', '蛇卵', '兽皮'].includes(str(i.name))) ?? consignables[0];
      if (pick) {
        const cRes = await api(a, 'POST', '/action', {
          type: 'fair_consign',
          text: JSON.stringify({
            owner: a.id,
            requestId: `fc_${Date.now()}_${a.id.slice(0, 4)}`,
            fairId: fid,
            itemKey: str(pick.name),
            count: 1,
            price: 12,
            currency: 'low'
          })
        }, [400]);
        if (cRes.ok && cRes.data.ok === true) {
          a.fairConsignedIds.add(fid);
          report.auctionFair.consignments++;
          acted = true;
          const ev = `[${a.name}] 在拍卖会 ${fid} 送拍「${str(pick.name)}」起拍价 12 灵石`;
          report.auctionFair.events.push(ev);
          log('FAIR', ev);
        }
      }
    }
    const targetLot = lots.find(l => l.isMine !== true && !l.myProxy && !a.fairProxiedKeys.has(`${fid}:${num(l.seq)}`));
    if (targetLot) {
      const seq = num(targetLot.seq);
      const startP = num(targetLot.startPrice, 20);
      const ceiling = Math.min(a.stones - 5, Math.max(startP + 15, Math.floor(startP * 1.25)));
      if (ceiling >= startP && a.stones >= Math.ceil(ceiling * 0.25) + 5) {
        const pRes = await api(a, 'POST', '/action', {
          type: 'fair_proxy',
          text: JSON.stringify({
            owner: a.id,
            requestId: `fp_${Date.now()}_${a.id.slice(0, 4)}`,
            fairId: fid,
            seq,
            price: ceiling
          })
        }, [400]);
        if (pRes.ok && pRes.data.ok === true) {
          a.fairProxiedKeys.add(`${fid}:${seq}`);
          report.auctionFair.proxyBids++;
          acted = true;
          const ev = `[${a.name}] 在拍卖会 ${fid} 为 #${seq}「${str(targetLot.itemKey)}」提交委托代拍（上限 ${ceiling} 灵石）`;
          report.auctionFair.events.push(ev);
          log('FAIR', ev);
        }
      }
    }
  }

  // 2) opening / lot_active 阶段：入场 + 现场举牌！（对无委托的系统/NPC珍品如养元丹也积极举牌！）
  if (af.entered !== true && af.canEnter === true) {
    const eRes = await api(a, 'POST', '/action', {
      type: 'fair_enter',
      text: JSON.stringify({
        owner: a.id,
        requestId: `fe_${Date.now()}_${a.id.slice(0, 4)}`,
        fairId: fid
      })
    }, [400]);
    if (eRes.ok && eRes.data.ok === true) {
      a.fairEnteredIds.add(fid);
      report.auctionFair.entries++;
      acted = true;
      const ev = `[${a.name}] 正式入场参加定期拍卖会 ${fid}！（在场宾客 ${arr(af.crowd).length} 人，拍品 ${lots.length} 件）`;
      report.auctionFair.events.push(ev);
      log('FAIR', ev);
    }
  }

  if (phase === 'lot_active' && af.canBid === true) {
    const cur = rec(af.current);
    const seq = num(af.currentSeq);
    const curLot = lots.find(l => num(l.seq) === seq);
    const minNext = num(cur.minNextBid, num(curLot?.startPrice, 10));
    const rev = num(cur.revision, 1);
    const cap = Math.min(a.stones - 10, Math.max(40, Math.floor(a.stones * 0.55)));
    if (seq >= 1 && cur.iAmHighest !== true && curLot?.isMine !== true && !curLot?.myProxy && minNext <= cap && minNext >= 1) {
      const bRes = await api(a, 'POST', '/action', {
        type: 'fair_bid',
        text: JSON.stringify({
          owner: a.id,
          requestId: `fb_${Date.now()}_${a.id.slice(0, 4)}`,
          fairId: fid,
          seq,
          price: minNext,
          revision: rev
        })
      }, [400, 409]);
      if (bRes.ok && bRes.data.ok === true) {
        a.fairBidCount++;
        report.auctionFair.liveBids++;
        acted = true;
        const ev = `[${a.name}] 拍卖会 ${fid} #${seq}「${str(curLot?.itemKey)}」现场举牌 ${minNext} 灵石！`;
        report.auctionFair.events.push(ev);
        log('FAIR', ev);
      }
    }
  }
  // 临开拍或拍卖进行中留在云集大街守候，避免误离开会场
  return acted || urgentOpen;
}

/** 坊市常设真竞价（含 NPC 竞价员介入）与一口价交易（当角色漫游到云集大街 yj_jie 时自然参与） */
let lastMarketBidOpenAt = 0;
async function participateInMarketAuctionAtYj(a: AgentCtx, snap: Rec): Promise<boolean> {
  if (a.loc !== 'yj_jie') return false;
  const hall = rec(snap.auction);
  const bids = rec(snap.auctionBids);
  if (hall.canTrade !== true) return false;

  // 1) 若当前有别人开的活跃真竞价且自己未领先、价格合理，举牌竞拍！
  const activeBids = arr(bids.listings).map(rec).filter(b => b.iAmHighest !== true && str(b.sellerId) !== a.id);
  for (const b of activeBids) {
    const minNext = num(b.minNextBid, 5);
    const cap = Math.min(a.stones - 15, 35);
    if (minNext <= cap && minNext >= 1) {
      const pb = await api(a, 'POST', '/action', {
        type: 'auction_bid',
        text: JSON.stringify({
          owner: a.id,
          requestId: `mb_${Date.now()}_${a.id.slice(0, 4)}`,
          listingId: str(b.id),
          amount: minNext,
          expectedRevision: num(b.revision, 1)
        })
      }, [400, 409]);
      if (pb.ok && pb.data.ok === true) {
        a.auctionBidsPlaced++;
        report.marketAuction.playerBidsPlaced++;
        const ev = `[${a.name}] 在云集大街竞价台举牌 ${minNext} 灵石竞拍「${str(b.itemName, str(b.itemKey))}」(${str(b.id)})`;
        report.marketAuction.events.push(ev);
        log('AUCTION', ev);
        return true;
      }
    }
  }

  // 2) 每隔 ~18 分钟由路过云集大街的账号开拍一件有价值的材料/丹药，观察 NPC 竞价员与队友同台抢拍！
  const now = Date.now();
  if (bids.enabled === true && now - lastMarketBidOpenAt >= 18 * 60_000 && a.stones >= 5) {
    const tradeables = arr(hall.items).map(rec).filter(i => i.tradeable === true && num(i.count) >= 1);
    const pick = tradeables.find(i => ['紫玉兰', '灵芝草', '妖血', '玄铁矿', '泽灵苔', '蛇卵', '兽皮'].includes(str(i.name))) ?? tradeables[0];
    if (pick) {
      lastMarketBidOpenAt = now;
      const bidId = `bid_r4h_${now}_${a.id.slice(0, 4)}`;
      const op = await api(a, 'POST', '/action', {
        type: 'auction_bid_open',
        text: JSON.stringify({
          owner: a.id,
          requestId: `mbo_${now}_${a.id.slice(0, 4)}`,
          listingId: bidId,
          itemKey: str(pick.name),
          count: 1,
          startPrice: 4,
          currency: 'low',
          durationMs: 3600_000
        })
      }, [400]);
      if (op.ok && op.data.ok === true) {
        a.auctionBidsOpened++;
        report.marketAuction.bidsOpened++;
        const ev = `[${a.name}] 在云集大街开启 1 小时真竞价：「${str(pick.name)}」起拍 4 灵石 (${bidId})`;
        report.marketAuction.events.push(ev);
        log('AUCTION', ev);
        return true;
      }
    }
  }

  // 3) 若有低价一口价挂单且不是自己的，顺手买一件测试流转
  const cheap = arr(hall.listings).map(rec).find(l => str(l.sellerId) !== a.id && num(l.unitPrice) <= 6 && a.stones >= num(l.unitPrice) + 10);
  if (cheap) {
    const br = await api(a, 'POST', '/action', {
      type: 'auction_buy',
      text: JSON.stringify({
        owner: a.id,
        requestId: `mfx_${Date.now()}_${a.id.slice(0, 4)}`,
        listingId: str(cheap.id),
        count: 1,
        expectedRevision: num(cheap.revision, 1)
      })
    }, [400, 409]);
    if (br.ok && br.data.ok === true) {
      a.auctionBuys++;
      report.marketAuction.fixedBuys++;
      log('AUCTION', `[${a.name}] 在云集大街购入一口价「${str(cheap.itemName, str(cheap.itemKey))}」(${num(cheap.unitPrice)} 灵石)`);
      return true;
    }
  }
  return false;
}

/** 单个角色的完全独立漫游步进 */
async function independentWorkerLoop(a: AgentCtx, allAgents: AgentCtx[], endTime: number): Promise<void> {
  // 错峰启动，避免 6 人完全同步对齐
  await sleep(allAgents.indexOf(a) * 900);
  let targetHubIdx = 0;

  while (Date.now() < endTime) {
    a.steps++;
    try {
      const snap = await clearBlockers(a);

      // 1) 未拆故人来信
      const letters = arr(rec(snap.chronicle).unreadLetters).map(rec);
      if (letters.length > 0) {
        const eid = str(letters[0]!.entryId, str(letters[0]!.entry_id));
        if (eid) await api(a, 'POST', '/host/letter/open', { entryId: eid }, [400]);
      }

      // 2) 定期拍卖会（auctionFair）最高优先级响应（announced / opening / lot_active）
      const fairActed = await participateInAuctionFair(a, snap);
      if (fairActed) {
        await api(a, 'POST', '/presence', {}, [400]);
        await sleep(Math.min(randGap(), Math.max(500, endTime - Date.now())));
        continue;
      }

      // 3) 跨势力破隐战役巡检与推进（每 4 步检查一次）
      if (a.steps % 4 === 1) {
        await participateInCampaigns(a);
      }

      // 4) 若在云集大街，自然参与坊市常设真竞价与寄售
      if (a.loc === 'yj_jie' && a.steps % 3 === 0) {
        await participateInMarketAuctionAtYj(a, snap);
      }

      // 5) 稀缺资源发现即自行赶赴争锋（每 8 步看一眼）
      if (a.steps % 8 === 2) {
        const sc = await api(a, 'GET', '/scarce-resources');
        const openItem = arr(sc.data.items).map(rec).find(i => str(i.status) === 'open');
        if (openItem) {
          const rLoc = str(openItem.locationId, str(openItem.location_id, str(openItem.loc)));
          const rId = str(openItem.resourceId, str(openItem.resource_id));
          if (rLoc === a.loc && rId) {
            a.scarceBids++;
            report.worldImpact.scarceBids++;
            const bid = await api(a, 'POST', '/scarce-resources/bid', { resource_id: rId }, [400, 409]);
            if (bid.ok && str(bid.data.status) === 'won') {
              a.scarceWins++;
              report.worldImpact.scarceWins++;
              log('WORLD', `稀缺机缘夺得！${a.name} 在 ${a.loc} 夺得「${str(openItem.title, rId)}」`);
            }
          } else if (rLoc) {
            await stepToward(a, rLoc);
          }
        }
      }

      // 6) 若在动态秘地奇物点，立刻参悟交互
      const here = rec(snap.here);
      if (here.dynamicFeature || rec(here.feature).interactable || a.loc.startsWith('dyn_')) {
        const di = await api(a, 'POST', '/dynamic-place/interact', {}, [400, 409]);
        if (di.ok && di.data.ok === true) {
          a.dynamicInteractions++;
          report.worldImpact.dynamicInteractions++;
          log('WORLD', `${a.name} 在动态秘地 ${a.loc} 交互奇物成功！`, { text: str(di.data.text).slice(0, 80) });
        }
      }

      // 7) 修为已满则尝试冲关破境（推动 4 位 60/60 一层角色进阶二层/三层！）
      const p = rec(snap.player);
      if (a.realm >= 1 && a.cult >= a.cultNeed && a.cultNeed > 0 && a.steps >= a.breakthroughBackoffUntil) {
        const btView = rec(p.breakthroughView);
        if (btView.canAttempt === true) {
          if (!['jiushi', 'pomeao', 'sect_training'].includes(a.loc)) {
            await stepToward(a, 'pomeao');
          } else {
            const seq = num(btView.attemptSeq, 0);
            const beforeR = a.realm;
            const br = await api(a, 'POST', '/action', { type: 'breakthrough', id: String(seq) }, [400]);
            await refreshSnap(a);
            if (br.ok && a.realm > beforeR) {
              a.breakthroughs++;
              const msg = `${a.name} 突破成功！晋升至 ${a.realmName || '炼气' + a.realm + '层'}`;
              report.worldImpact.breakthroughs.push(msg);
              log('BREAKTHROUGH', msg);
            } else {
              // 气机未平时先修炼/探索平复后再试
              a.breakthroughBackoffUntil = a.steps + 14;
            }
          }
        }
      }

      // 8) 隐世世家：在锚点察微/登门论道；同地偶遇未识破队友时自然递出引荐拜帖
      if (['shanlin', 'wangyunpo', 'hs_waiyan'].includes(a.loc) && a.steps % 5 === 0) {
        const hc = await api(a, 'GET', '/host/hidden-clans');
        const localClan = rec(hc.data.localClan);
        if (str(localClan.clanId)) {
          const ir = await api(a, 'POST', '/host/hidden-clans/interact', { clanId: str(localClan.clanId), action: 'pay_respect' }, [400]);
          if (ir.ok && ir.data.ok === true) {
            a.clanInteracts++;
            report.worldImpact.clanInteracts++;
          }
        } else if (hc.data.probeHint) {
          const pr = await api(a, 'POST', '/host/hidden-clans/probe', {}, [400]);
          if (pr.ok && pr.data.discovered === true) {
            log('WORLD', `${a.name} 在 ${a.loc} 神识察微自行识破隐世世家！`);
          }
        }
      }
      // 偶遇同地队友：若自己有客卿可引荐资格，顺手递拜帖
      const herePeers = arr(snap.players).map(rec).filter(hp => allAgents.some(o => o.id !== a.id && o.id === str(hp.id)));
      if (herePeers.length > 0 && a.steps % 12 === 0) {
        const hc = await api(a, 'GET', '/host/hidden-clans');
        const referrable = arr(hc.data.clans).map(rec).find(c => rec(c.relation).canReferToday === true && num(rec(c.relation).standing) >= 8);
        if (referrable) {
          const peerId = str(herePeers[0]!.id);
          const rr = await api(a, 'POST', '/host/hidden-clans/refer', { clanId: str(referrable.clanId), targetPlayerId: peerId }, [400]);
          if (rr.ok && rr.data.ok === true) {
            a.clanReferralsSent++;
            report.worldImpact.clanReferrals++;
            log('WORLD', `偶遇引荐！${a.name} 在 ${a.loc} 向同地队友签发「${str(referrable.name)}」拜帖`);
          }
        }
        const lc = await api(a, 'POST', '/chat', { text: `${a.name}在${str(here.name, a.loc)}驻足拱手：道友一路风尘，近来可顺遂？` }, [400, 429]);
        if (lc.ok) report.worldImpact.localChatSent++;
      }

      // 9) 江湖小宗、在场 NPC 互动与秘地开辟（frontier-quest）
      const npcs = arr(snap.npcs).map(rec);
      if (npcs.length > 0 && a.steps % 4 === 0) {
        const npc = npcs[a.steps % npcs.length]!;
        const npcId = str(npc.id);
        if (npcId) {
          const av = await api(a, 'GET', `/host/npc/${encodeURIComponent(npcId)}/actions`, undefined, [400]);
          const v = rec(av.data.view);
          if (rec(v.frontierQuest).canRequest === true) {
            const fq = await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/frontier-quest`, {}, [400]);
            if (fq.ok && fq.data.ok === true) {
              a.frontierQuests++;
              report.worldImpact.frontierQuests++;
              const fqSnap = rec(fq.data.snapshot);
              if (Object.keys(fqSnap).length) updateAgentFromSnap(a, fqSnap);
              log('WORLD', `新辟秘地委托！${a.name} 接下「${str(npc.name)}」探秘委托`, { title: str(rec(fq.data.branch).title, str(fq.data.title)) });
              await handlePendingFreeEncounter(a);
            }
          } else if (rec(v.event).canTrigger === true && a.steps % 8 === 0) {
            const ev = await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/event`, {}, [400]);
            if (ev.ok && ev.data.ok === true) await handlePendingFreeEncounter(a);
          } else if (rec(v.spar).canSpar === true) {
            await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/spar`, {}, [400]);
          }
        }
      }

      // 10) 自主探索 / 修炼 / 托管 / 气象志 / 独立漫游赶路
      const roll = a.steps % 6;
      if (roll === 0 || roll === 3) {
        await api(a, 'POST', '/action', { type: 'explore' }, [400]);
        await handlePendingFreeEncounter(a);
      } else if (roll === 1) {
        if (a.cult < a.cultNeed) await api(a, 'POST', '/action', { type: 'cultivate' }, [400]);
        else {
          const hs = await api(a, 'POST', '/host/step', {}, [400]);
          if (hs.ok && Object.keys(rec(hs.data.snapshot)).length) updateAgentFromSnap(a, rec(hs.data.snapshot));
          await handlePendingFreeEncounter(a);
        }
      } else if (roll === 2) {
        if (['jiushi', 'zhenzhong', 'yaopu', 'yj_jie', 'yj_kou', 'hewan', 'lz_zhen'].includes(a.loc)) {
          const tg = await api(a, 'POST', '/host/town-gazette/refresh', {}, [400]);
          if (tg.ok) {
            report.worldImpact.townGazetteRefreshes++;
            scanHallucination(a.name, 'town_gazette', `${str(rec(tg.data.gazette).title)} ${str(rec(tg.data.gazette).body)}`);
          }
        } else if (a.loc.startsWith('qingyun') || a.loc === 'shanxia') {
          const sa = await api(a, 'POST', '/host/sect-affair/refresh', {}, [400]);
          if (sa.ok) {
            report.worldImpact.sectAffairRefreshes++;
            scanHallucination(a.name, 'sect_affair', `${str(rec(sa.data.affair).title)} ${str(rec(sa.data.affair).body)}`);
          }
        } else {
          await api(a, 'POST', '/action', { type: 'explore' }, [400]);
        }
      } else {
        // 沿着角色自己的偏好地标 + 新动态秘地自由漫游
        const dynLocs = Object.keys(MAP_EDGES).filter(k => k.startsWith('dyn_'));
        const pool = [...a.spec.preferredHubs, ...dynLocs.slice(0, 6)];
        const dest = pool[targetHubIdx % pool.length]!;
        if (a.loc === dest) targetHubIdx++;
        const nextDest = pool[targetHubIdx % pool.length]!;
        await stepToward(a, nextDest);
      }

      // 11) 偶尔发一条世界传音
      if (a.steps % 24 === allAgents.indexOf(a) * 3) {
        const wc = await api(a, 'POST', '/world-chat', {
          channel: 'world',
          text: `${a.name}独行至${str(rec(a.lastSnap.here).name, a.loc)}，见四方风声渐起，特此传音一叙。`
        }, [400, 403, 429]);
        if (wc.ok && wc.data.ok === true) report.worldImpact.worldChatSent++;
      }

      await api(a, 'POST', '/presence', {}, [400]);
    } catch (e) {
      recordBug('HIGH', 'worker_exception', a.name, `第 ${a.steps} 步异常: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (Date.now() < endTime) {
      await sleep(Math.min(randGap(), Math.max(400, endTime - Date.now())));
    }
  }
}

function flushReport(agents: AgentCtx[], final = false): void {
  const lat = [...report.http.latenciesSample].sort((a, b) => a - b);
  report.http.p50 = lat.length ? lat[Math.floor(lat.length * 0.5)]! : 0;
  report.http.p95 = lat.length ? lat[Math.floor(lat.length * 0.95)]! : 0;
  report.updatedAt = new Date().toISOString();
  if (final) report.endedAt = report.updatedAt;
  for (const a of agents) {
    report.agents[a.name] = {
      id: a.id.slice(0, 8),
      loc: a.loc,
      realm: a.realm,
      realmName: a.realmName,
      cult: `${a.cult}/${a.cultNeed}`,
      stones: a.stones,
      hp: `${a.hp}/${a.hpMax}`,
      steps: a.steps,
      visitedUnique: a.visitedLocs.size,
      breakthroughs: a.breakthroughs,
      campaignContribs: a.campaignContribs,
      campaignClaims: a.campaignClaims,
      worldShifts: a.worldShifts,
      fairConsigned: a.fairConsignedIds.size,
      fairProxied: a.fairProxiedKeys.size,
      fairEntered: a.fairEnteredIds.size,
      fairBids: a.fairBidCount,
      auctionBidsOpened: a.auctionBidsOpened,
      auctionBidsPlaced: a.auctionBidsPlaced,
      auctionBuys: a.auctionBuys,
      scarceBids: a.scarceBids,
      scarceWins: a.scarceWins,
      frontierQuests: a.frontierQuests,
      dynamicInteractions: a.dynamicInteractions,
      clanInteracts: a.clanInteracts,
      clanReferralsSent: a.clanReferralsSent,
      fightsWon: a.fightsWon
    };
  }
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
}

function loadSixAgentsReadOnly(): AgentCtx[] {
  const dbPath = path.resolve(ROOT, DB_FILE);
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    return ROSTER.map(spec => {
      const row = db.prepare(
        'SELECT id, token, name, realm, cult, cult_need, hp, hp_max, mp, mp_max, stones, loc FROM players WHERE id LIKE ? OR name=? OR name=? LIMIT 1'
      ).get(`${spec.idPrefix}%`, spec.targetName, spec.legacyName) as Rec | undefined;
      if (!row || !str(row.token) || !str(row.id)) {
        throw new Error(`未找到目标账号: ${spec.targetName} (${spec.idPrefix})`);
      }
      return {
        id: str(row.id),
        token: str(row.token),
        spec,
        name: str(row.name),
        loc: str(row.loc, 'jiushi'),
        realm: num(row.realm),
        realmName: '',
        cult: num(row.cult),
        cultNeed: num(row.cult_need, 60),
        stones: num(row.stones),
        hp: num(row.hp, 60),
        hpMax: num(row.hp_max, 60),
        mp: num(row.mp, 30),
        mpMax: num(row.mp_max, 30),
        energy: 10,
        inSect: false,
        steps: 0,
        breakthroughBackoffUntil: 0,
        lastSnap: {},
        visitedLocs: new Set<string>([str(row.loc, 'jiushi')]),
        fairConsignedIds: new Set<string>(),
        fairProxiedKeys: new Set<string>(),
        fairBidCount: 0,
        fairEnteredIds: new Set<string>(),
        auctionBidsOpened: 0,
        auctionBidsPlaced: 0,
        auctionLists: 0,
        auctionBuys: 0,
        campaignContribs: 0,
        campaignClaims: 0,
        worldShifts: 0,
        breakthroughs: 0,
        scarceBids: 0,
        scarceWins: 0,
        frontierQuests: 0,
        dynamicInteractions: 0,
        clanInteracts: 0,
        clanReferralsSent: 0,
        fightsWon: 0
      };
    });
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const startTime = Date.now();
  const endTime = startTime + DURATION_MIN * 60_000;
  log('INFO', `启动六路行者 ${DURATION_MIN} 分钟独立漫游·世界影响·战役·拍卖会实测`, {
    base: BASE, durationMin: DURATION_MIN, logPath: LOG_PATH, reportPath: REPORT_PATH
  });

  const healthUrl = BASE.replace(/\/api$/, '') + '/health';
  const health = rec(await fetch(healthUrl, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => ({})));
  if (health.ok !== true) throw new Error(`服务器不可达: ${healthUrl}`);
  log('INFO', `服务器健康检查通过`, { version: health.version, db: health.db, uptime: health.uptime });

  const agents = loadSixAgentsReadOnly();
  report.worldSnapshotStart = sampleWorldStateReadOnly();
  report.worldTimeline.push(report.worldSnapshotStart);
  log('WORLD', `初始世界快照采集完成`, {
    world: report.worldSnapshotStart.world,
    vars: report.worldSnapshotStart.vars,
    campaigns: report.worldSnapshotStart.campaigns,
    fairs: report.worldSnapshotStart.fairs
  });

  await Promise.all(agents.map(a => refreshSnap(a)));
  flushReport(agents);

  // 独立监控循环：每 5 分钟采样一次世界快照并落盘
  const monitorPromise = (async () => {
    while (Date.now() < endTime) {
      await sleep(Math.min(300_000, Math.max(2000, endTime - Date.now())));
      const snap = sampleWorldStateReadOnly();
      report.worldTimeline.push(snap);
      flushReport(agents, false);
      const elapsedMin = ((Date.now() - startTime) / 60_000).toFixed(1);
      log('SUMMARY', `进度 ${elapsedMin}/${DURATION_MIN}m | 世界=${JSON.stringify(snap.world)} | anomaly=${rec(snap.vars).qingyun_anomaly} safety=${rec(snap.vars).zhen_safety} | HTTP ${report.http.ok}/${report.http.total} (5xx=${report.http.fail5xx}, unexp4xx=${report.http.unexpected4xx}, P95=${report.http.p95}ms) | 战役贡献=${report.campaigns.totalContribs} 领赏=${report.campaigns.totalClaims} | 拍卖会送拍=${report.auctionFair.consignments} 举牌=${report.auctionFair.liveBids} | 常设竞价=${report.marketAuction.bidsOpened}/${report.marketAuction.playerBidsPlaced} | 破境=${report.worldImpact.breakthroughs.length} | Bugs=${report.bugs.length}`);
    }
  })();

  // 6 个账号真正独立并发漫游 4 小时！
  await Promise.all([
    monitorPromise,
    ...agents.map(a => independentWorkerLoop(a, agents, endTime))
  ]);

  report.worldSnapshotEnd = sampleWorldStateReadOnly();
  report.worldTimeline.push(report.worldSnapshotEnd);
  flushReport(agents, true);

  log('SUMMARY', `=== 六路行者 ${DURATION_MIN} 分钟独立漫游实测结束 ===`, {
    httpTotal: report.http.total,
    http5xx: report.http.fail5xx,
    httpUnexpected4xx: report.http.unexpected4xx,
    p50Ms: report.http.p50,
    p95Ms: report.http.p95,
    bugs: {
      critical: report.bugs.filter(b => b.severity === 'CRITICAL').length,
      high: report.bugs.filter(b => b.severity === 'HIGH').length,
      warn: report.bugs.filter(b => b.severity === 'WARN').length
    },
    campaigns: report.campaigns.seen,
    campaignContribs: report.campaigns.totalContribs,
    auctionFair: report.auctionFair,
    marketAuction: report.marketAuction,
    worldImpact: report.worldImpact,
    varsStart: report.worldSnapshotStart.vars,
    varsEnd: report.worldSnapshotEnd.vars,
    reportPath: REPORT_PATH
  });
  logStream.end();
}

main().catch(e => {
  log('ERR', `致命异常: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  report.endedAt = new Date().toISOString();
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  logStream.end();
  process.exit(1);
});
