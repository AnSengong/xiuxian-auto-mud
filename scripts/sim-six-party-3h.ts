/**
 * 六路行者 3 小时并发联机与世界影响压测脚本（零 DB 写旁路，100% 真实 HTTP 请求）：
 *   把 6 个已有测试账号正式改名为古风道号并同时接入运行中的测试服（http://127.0.0.1:3100/api）：
 *     - 问仙行者862 -> 方青术（主角 · 炼气三层 · 南岭宁氏供奉长老 / 松崖裴氏客卿）
 *     - 问仙行者555 -> 纪素书（书香女修 · 炼气一层）
 *     - 问仙行者923 -> 石听涧（山骨猎女 · 炼气一层）
 *     - 问仙行者223 -> 余晚潮（听潮渔女 · 炼气一层）
 *     - 问仙行者680 -> 晏止水（问心孤子 · 炼气一层）
 *     - 问仙行者703 -> 霍长川（暗镖镖师 · 炼气一层）
 *
 * 重点实测与查 Bug 维度：
 *   1. 同地 6 人实时互见、改道号、隐私隔离
 *   2. 双小队并发组队（甲队 3-4 人 + 乙队 3 人）、跨队强邀拦截、NPC 友好度门禁、成员视图对称性、
 *      同行赴药谷入口（qy_yaogu）准备与试炼尝试、定期解散/换人重组
 *   3. 隐世世家多人引荐链（方青术向队友逐日签发引荐拜帖 -> 队友识门、登门论道、解锁 clan 加密频道）
 *   4. 破隐出世跨势力战役巡检与 6 人并发贡献/领奖
 *   5. V2 自由奇遇优先拍板含 world_shift（世局牵动）选项，实测 6 人共同撬动城镇治安/商路/气象志
 *   6. 稀缺资源多号并发同场竞逐（Promise.all 争锋锁测试）
 *   7. 云集坊市（yj_jie）多号并发拍卖行：一口价上架 + 双人同 revision 抢买并发锁校验 + 灵石/物品守恒 + 真竞价
 *   8. 动态秘地开辟（frontier-quest）与全服共享踏入、个人修炼破境、江湖小宗拜山、传音玉简防幻觉扫描
 *   9. 全程 Bug 雷达：5xx、意外 4xx、SQLITE_BUSY、小队视图错乱、资产不守恒、NaN/负值、幻觉词、卡死检测
 *
 * 用法：
 *   node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/sim-six-party-3h.ts --duration-min 180
 *
 * 安全纪律：绝不打印或落盘任何 API Key / Token / 密码明文。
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
const DURATION_MIN = argNum('--duration-min', 180);
const DB_FILE = argStr('--db', 'data/xiuxian.db');
const STEP_GAP_MS = argNum('--step-gap-ms', 6500);

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_TAG = DURATION_MIN >= 150 ? '3h' : `${Math.round(DURATION_MIN)}m`;
const LOG_PATH = path.join(DATA_DIR, `sim-six-party-${RUN_TAG}-${STAMP}.log`);
const REPORT_PATH = path.join(DATA_DIR, `sim-six-party-${RUN_TAG}-${STAMP}-report.json`);

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: string, msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (['INFO', 'PHASE', 'PARTY', 'WORLD', 'BUG', 'WARN', 'ERR', 'SUMMARY'].includes(level)) {
    console.log(line);
  }
}

interface RosterSpec {
  readonly idPrefix: string;
  readonly legacyName: string;
  readonly targetName: string;
  readonly squad: 'A' | 'B';
  readonly isLeader: boolean;
  readonly greeting: string;
}

const ROSTER_SPECS: readonly RosterSpec[] = [
  { idPrefix: 'f72d59f2', legacyName: '问仙行者862', targetName: '方青术', squad: 'A', isLeader: true, greeting: '诸位道友安好，药灶未凉，正好同行一程。' },
  { idPrefix: '026e6fc9', legacyName: '问仙行者555', targetName: '纪素书', squad: 'A', isLeader: false, greeting: '寒窗翻卷不如同行探路，方道友请了。' },
  { idPrefix: '58d23646', legacyName: '问仙行者223', targetName: '余晚潮', squad: 'A', isLeader: false, greeting: '风浪里撑惯了船，这一趟算我一个。' },
  { idPrefix: 'c5728c0e', legacyName: '问仙行者923', targetName: '石听涧', squad: 'B', isLeader: true, greeting: '山风渐紧，咱们三人在北线探一探动静。' },
  { idPrefix: 'ed088cfe', legacyName: '问仙行者680', targetName: '晏止水', squad: 'B', isLeader: false, greeting: '心静水自平，石姑娘带路便是。' },
  { idPrefix: '3ad0f864', legacyName: '问仙行者703', targetName: '霍长川', squad: 'B', isLeader: false, greeting: '官道山隘我都走熟了，大伙跟紧些。' }
];

interface AgentCtx {
  readonly id: string;
  readonly token: string;
  readonly spec: RosterSpec;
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
  partyId: string | null;
  steps: number;
  lastProgressTick: number;
  stuckCount: number;
  breakthroughBackoffUntil: number;
  lastSnap: Rec;
  clansDiscovered: string[];
  worldShiftsTriggered: number;
  scarceBids: number;
  scarceWins: number;
  auctionBuys: number;
  auctionLists: number;
  auctionBids: number;
  frontierQuests: number;
  dynamicInteractions: number;
  fightsWon: number;
  breakthroughs: number;
  referralsSent: number;
  referralsReceived: number;
  campaignContribs: number;
  partyJoins: number;
  partyDungeonEntries: number;
  partyRounds: number;
}

interface BugRecord {
  at: string;
  severity: 'CRITICAL' | 'HIGH' | 'WARN';
  category: string;
  actor: string;
  detail: string;
  meta?: Record<string, unknown>;
}

/** 静态主地图 + 第二章五区邻接表（运行时会从 snapshot.here.exits 自动补全动态秘地出口） */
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
  // 必须从 snap.map 读取真实地点 ID 邻接表（snap.here.exits 值是中文展示名，不可写入 MAP_EDGES）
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
  worldStart: { day: 0, hour: 0, tick: 0 },
  worldLatest: { day: 0, hour: 0, tick: 0 },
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
  scenarios: {
    renamedAllSix: false,
    allSixMutuallyVisible: false,
    dualPartiesFormed: 0,
    partySymmetryChecks: 0,
    partySymmetryFailures: 0,
    crossPartyInviteBlocked: 0,
    unfamiliarNpcInviteBlocked: 0,
    npcInvitedToParty: 0,
    partyPrepInspections: 0,
    partyPrepBlockReasons: {} as Record<string, number>,
    partyDungeonEntries: 0,
    partyRotations: 0,
    clanReferralsSent: 0,
    clanChannelUnlocksVerified: 0,
    clanZeroSpoilerVerified: 0,
    campaignsSeen: 0,
    campaignContribs: 0,
    campaignClaims: 0,
    worldShiftsResolved: 0,
    worldShiftDetails: [] as string[],
    scarceRacesTriggered: 0,
    scarceConcurrentBids: 0,
    scarceWins: 0,
    auctionCycles: 0,
    auctionConcurrentBuyRaces: 0,
    auctionConservationChecks: 0,
    auctionConservationFailures: 0,
    auctionBidCycles: 0,
    dynamicBranchesOpened: 0,
    dynamicPlacesInteracted: 0,
    worldChatSent: 0,
    localChatSent: 0,
    townGazetteRefreshes: 0,
    sectAffairRefreshes: 0
  },
  hallucinationScanned: 0,
  hallucinationLeaks: [] as Array<{ at: string; actor: string; category: string; match: string; sample: string }>,
  bugs: [] as BugRecord[],
  agents: {} as Record<string, Record<string, unknown>>
};

function recordBug(severity: BugRecord['severity'], category: string, actor: string, detail: string, meta?: Record<string, unknown>): void {
  const b: BugRecord = { at: new Date().toISOString(), severity, category, actor, detail, ...(meta ? { meta } : {}) };
  report.bugs.push(b);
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
    if (report.http.latenciesSample.length < 4000) report.http.latenciesSample.push(ms);
    else if (Math.random() < 0.25) report.http.latenciesSample[Math.floor(Math.random() * 4000)] = ms;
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

    if (res.ok) {
      report.http.ok++;
    } else if (allowStatuses.includes(res.status)) {
      report.http.expected4xx++;
    } else if (res.status >= 500) {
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

let reqSeq = 0;
async function partyAct(agent: AgentCtx, ctl: Rec, allowStatuses: number[] = [400]) {
  const type = str(ctl.type);
  const payload = { ...rec(ctl.payload), requestId: `six3h_${Date.now()}_${++reqSeq}` };
  return api(agent, 'POST', '/action', { type, text: JSON.stringify(payload) }, allowStatuses);
}

function partyIdOf(snap: Rec): string | null {
  const pui = rec(snap.partyUi);
  if (str(pui.partyId)) return str(pui.partyId);
  for (const c of arr(pui.controls).map(rec)) {
    const pid = str(rec(c.payload).partyId);
    if (pid) return pid;
  }
  for (const c of arr(rec(pui.preparation).controls).map(rec)) {
    const pid = str(rec(c.payload).partyId);
    if (pid) return pid;
  }
  return null;
}

function updateAgentFromSnap(a: AgentCtx, snap: Rec): void {
  if (!snap || Object.keys(snap).length === 0) return;
  a.lastSnap = snap;
  mergeExitsFromSnap(snap);
  const p = rec(snap.player);
  const here = rec(snap.here);
  const w = rec(snap.world);
  if (num(w.tick) > 0) {
    if (report.worldStart.tick === 0) report.worldStart = { day: num(w.day), hour: num(w.hour), tick: num(w.tick) };
    if (num(w.tick) >= report.worldLatest.tick) report.worldLatest = { day: num(w.day), hour: num(w.hour), tick: num(w.tick) };
  }
  const newLoc = str(here.loc, str(p.loc));
  if (newLoc) a.loc = newLoc;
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
  a.partyId = partyIdOf(snap);

  // 状态不变量巡检（NaN / 负值 / 溢出）
  if (!Number.isFinite(a.hp) || !Number.isFinite(a.stones) || a.stones < 0 || a.hp < 0 || a.hpMax <= 0) {
    recordBug('CRITICAL', 'stat_invariant_broken', a.name, `异常数值 hp=${a.hp}/${a.hpMax} mp=${a.mp}/${a.mpMax} stones=${a.stones}`);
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

/** 清理玩家当前阻塞态（战斗中/固定奇遇/待处理 V2 奇遇/精力不足），保证能顺利移动或执行协作任务 */
async function clearBlockers(a: AgentCtx, preferWorldShift = true): Promise<Rec> {
  let snap = await refreshSnap(a);

  // 1. 战斗中：血量过低吃丹或逃跑，否则出招打完
  const battle = rec(snap.battle);
  if (Object.keys(battle).length > 0 && battle.active !== false && str(battle.foe || battle.enemyName || rec(battle.enemy).name)) {
    const foeName = str(battle.foe, str(battle.enemyName, str(rec(battle.enemy).name, '敌手')));
    if (a.hp < Math.max(18, a.hpMax * 0.25)) {
      if (itemCountInSnap(snap, '疗伤丹') > 0) {
        await api(a, 'POST', '/action', { type: 'battle', cmd: 'item', name: '疗伤丹' }, [400]);
      } else {
        await api(a, 'POST', '/action', { type: 'battle', cmd: 'flee' }, [400]);
      }
    } else {
      const r = await api(a, 'POST', '/action', { type: 'battle', cmd: 'attack' }, [400]);
      const nextSnap = rec(r.data.snapshot);
      if (Object.keys(nextSnap).length) updateAgentFromSnap(a, nextSnap);
      const stillBattle = Object.keys(rec(a.lastSnap.battle)).length > 0;
      if (!stillBattle && a.hp > 0) {
        a.fightsWon++;
        log('COMBAT', `${a.name} 结束战斗（对手=${foeName}，余血 ${a.hp}/${a.hpMax}）`);
      }
    }
    return refreshSnap(a);
  }

  // 2. 固定奇遇
  const enc = rec(snap.encounter);
  if (Object.keys(enc).length > 0 && (str(enc.title) || arr(enc.choices).length > 0)) {
    await api(a, 'POST', '/action', { type: 'encounter', id: '0' }, [400]);
    snap = await refreshSnap(a);
  }

  // 3. 自由奇遇 V2（优先选带 world_shift 的选项！）
  await handlePendingFreeEncounter(a, preferWorldShift);

  // 4. 血量或精力过低先歇息
  snap = await refreshSnap(a);
  if (a.energy <= 1 || a.hp < a.hpMax * 0.45) {
    if (a.hp < a.hpMax * 0.35 && itemCountInSnap(snap, '疗伤丹') > 0) {
      await api(a, 'POST', '/action', { type: 'use', name: '疗伤丹' }, [400]);
    }
    await api(a, 'POST', '/action', { type: 'rest' }, [400]);
    snap = await refreshSnap(a);
  }
  return snap;
}

async function handlePendingFreeEncounter(a: AgentCtx, preferWorldShift = true): Promise<boolean> {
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

  // 选择优先级：world_shift > discover_place > relation_delta/cult_gain > 第一个
  let pick = choices[0]!;
  if (preferWorldShift) {
    const wsChoice = choices.find(c => arr(c.effects).map(rec).some(e => str(e.type) === 'world_shift'));
    const discChoice = choices.find(c => arr(c.effects).map(rec).some(e => str(e.type) === 'discover_place'));
    const posChoice = choices.find(c => arr(c.effects).map(rec).some(e => ['relation_delta', 'cult_gain', 'clue_add', 'item_roll'].includes(str(e.type))));
    if (wsChoice) pick = wsChoice;
    else if (discChoice) pick = discChoice;
    else if (posChoice) pick = posChoice;
  }

  const hasWs = arr(pick.effects).map(rec).some(e => str(e.type) === 'world_shift');
  const res = await api(a, 'POST', '/free-encounter/resolve', { choiceId: str(pick.id, 'A'), event_id: evId }, [400]);
  if (res.ok && res.data.ok === true) {
    const ruleText = str(res.data.ruleText);
    const nar = str(res.data.narrative, str(res.data.narration));
    scanHallucination(a.name, 'v2_result', `${ruleText} ${nar}`);
    if (hasWs || ruleText.includes('牵动世局')) {
      a.worldShiftsTriggered++;
      report.scenarios.worldShiftsResolved++;
      const summary = `[${a.name}] 「${title}」 -> ${ruleText.slice(0, 100)}`;
      report.scenarios.worldShiftDetails.push(summary);
      log('WORLD', `世局牵动成功！${summary}`);
    } else {
      log('ENC', `${a.name} 拍板 V2 奇遇「${title}」选 ${str(pick.id)}`, { ruleText: ruleText.slice(0, 90) });
    }
    return true;
  } else {
    // 若失败则弃置防卡死
    await api(a, 'POST', '/host/free-encounter/discard', { event_id: evId }, [400]);
    return false;
  }
}

/** 带阻塞清理的可靠步行，将账号带到目标地点 */
async function walkTo(a: AgentCtx, targetLoc: string, maxHops = 18): Promise<boolean> {
  await refreshSnap(a);
  if (a.loc === targetLoc) return true;
  for (let hop = 0; hop < maxHops; hop++) {
    if (a.loc === targetLoc) return true;
    await clearBlockers(a, true);
    if (a.loc === targetLoc) return true;
    const dir = bfsFirstDir(a.loc, targetLoc);
    if (!dir) {
      log('WARN', `${a.name} 无法规划路径 ${a.loc} -> ${targetLoc}`);
      return false;
    }
    const mv = await api(a, 'POST', '/action', { type: 'move', dir }, [400]);
    if (mv.ok) {
      const snap = rec(mv.data.snapshot);
      if (Object.keys(snap).length) updateAgentFromSnap(a, snap);
      else await refreshSnap(a);
    } else {
      await clearBlockers(a, true);
    }
    await sleep(350);
  }
  return a.loc === targetLoc;
}

/** 校验所有队员的 partyUi 视图是否完全对称一致（查组队状态脱节 Bug） */
async function verifyPartySymmetry(agents: AgentCtx[], label: string): Promise<void> {
  report.scenarios.partySymmetryChecks++;
  const views = await Promise.all(agents.map(async a => {
    const snap = await refreshSnap(a);
    const pui = rec(snap.partyUi);
    return {
      agent: a,
      partyId: partyIdOf(snap) ?? '',
      status: str(pui.status),
      members: arr(pui.members).map(m => str(rec(m).id)).sort()
    };
  }));
  const byParty = new Map<string, typeof views>();
  for (const v of views) {
    if (!v.partyId) continue;
    if (!byParty.has(v.partyId)) byParty.set(v.partyId, []);
    byParty.get(v.partyId)!.push(v);
  }
  for (const [pid, group] of byParty.entries()) {
    const sig0 = group[0]!.members.join(',');
    for (const v of group) {
      const sig = v.members.join(',');
      if (sig !== sig0) {
        report.scenarios.partySymmetryFailures++;
        recordBug('CRITICAL', 'party_view_desync', v.agent.name, `[${label}] 同队成员视图不一致 party=${pid}`, {
          expected: sig0, actual: sig
        });
      }
      if (!v.members.includes(`player:${v.agent.id}`) && !v.members.includes(v.agent.id)) {
        report.scenarios.partySymmetryFailures++;
        recordBug('CRITICAL', 'party_self_missing', v.agent.name, `[${label}] partyId=${pid} 但自身不在 members 列表中`, {
          members: v.members
        });
      }
    }
    // 检查反向：如果有人认为某个玩家在队，该玩家自己也必须认为在同一队
    for (const mId of group[0]!.members) {
      const rawId = mId.replace(/^player:/, '');
      const peer = views.find(x => x.agent.id === rawId);
      if (peer && peer.partyId !== pid) {
        report.scenarios.partySymmetryFailures++;
        recordBug('CRITICAL', 'party_ghost_member', peer.agent.name, `[${label}] 幽灵队员！队伍 ${pid} 含 ${peer.agent.name}，但本人 partyId=${peer.partyId || 'null'}`);
      }
    }
  }
}

/** 清理账号已有队伍（若上次残留） */
async function leaveAnyParty(a: AgentCtx): Promise<void> {
  const snap = await refreshSnap(a);
  if (!partyIdOf(snap)) return;
  const pui = rec(snap.partyUi);
  const ctls = arr(pui.controls).map(rec);
  const exitCtl = ctls.find(c => str(c.type) === 'party_exit' && c.enabled !== false);
  if (exitCtl) await partyAct(a, exitCtl, [400]);
  const snap2 = await refreshSnap(a);
  const ctls2 = arr(rec(snap2.partyUi).controls).map(rec);
  // 队长优先解散，队员优先离队
  const disbandOrLeave = ctls2.find(c => str(c.type) === 'party_disband' && c.enabled !== false)
    ?? ctls2.find(c => str(c.type) === 'party_leave' && c.enabled !== false);
  if (disbandOrLeave) await partyAct(a, disbandOrLeave, [400]);
}

/** 组一支队伍：leader 建队 -> 邀 members -> members 同意 -> 可选测试邀请在场 NPC */
async function formSquad(leader: AgentCtx, members: AgentCtx[], label: string, tryNpcInvite = false): Promise<boolean> {
  await Promise.all([leader, ...members].map(a => leaveAnyParty(a)));
  const snapL0 = await refreshSnap(leader);
  const createCtl = arr(rec(snapL0.partyUi).controls).map(rec).find(c => str(c.type) === 'party_create' && c.enabled === true);
  if (!createCtl) {
    recordBug('HIGH', 'party_create_unavailable', leader.name, `[${label}] 无法创建队伍`, { controls: rec(snapL0.partyUi).controls });
    return false;
  }
  const cr = await partyAct(leader, createCtl, [400]);
  if (!cr.ok || cr.data.ok !== true) {
    recordBug('HIGH', 'party_create_failed', leader.name, `[${label}] 创建队伍失败: ${str(cr.data.error)}`);
    return false;
  }
  leader.partyJoins++;

  for (const m of members) {
    const snapL = await refreshSnap(leader);
    const cands = arr(rec(snapL.partyUi).candidates).map(rec);
    const cand = cands.find(c => str(c.id).includes(m.id) || str(c.name) === m.name);
    if (!cand || rec(cand.control).enabled !== true) {
      recordBug('HIGH', 'party_candidate_missing', leader.name, `[${label}] 同地未见到可邀队友 ${m.name} (leaderLoc=${leader.loc}, memberLoc=${m.loc})`, {
        reason: str(rec(cand?.control).reason)
      });
      continue;
    }
    const inv = await partyAct(leader, rec(cand.control), [400]);
    if (!inv.ok || inv.data.ok !== true) {
      recordBug('HIGH', 'party_invite_failed', leader.name, `[${label}] 邀请 ${m.name} 失败: ${str(inv.data.error)}`);
      continue;
    }
    const snapM = await refreshSnap(m);
    const puiM = rec(snapM.partyUi);
    const acceptCtl = arr(puiM.invitations).flatMap(iv => arr(rec(iv).controls).map(rec)).find(c => str(c.type) === 'party_accept')
      ?? arr(puiM.controls).map(rec).find(c => str(c.type) === 'party_accept');
    if (!acceptCtl) {
      recordBug('CRITICAL', 'party_invite_not_delivered', m.name, `[${label}] ${leader.name} 邀请已发但 ${m.name} 未收到接受控件`);
      continue;
    }
    const acc = await partyAct(m, acceptCtl, [400]);
    if (acc.ok && acc.data.ok === true) {
      m.partyJoins++;
      log('PARTY', `[${label}] ${m.name} 成功加入 ${leader.name} 的同行小队`);
    } else {
      recordBug('HIGH', 'party_accept_failed', m.name, `[${label}] 接受邀请失败: ${str(acc.data.error)}`);
    }
  }

  // NPC 友好度门禁 + 友好 NPC 入队测试
  if (tryNpcInvite) {
    const snapNpc = await refreshSnap(leader);
    const cands = arr(rec(snapNpc.partyUi).candidates).map(rec);
    const lockedNpc = cands.find(c => str(c.id).startsWith('npc:') && rec(c.control).enabled === false);
    if (lockedNpc) {
      const deny = await partyAct(leader, rec(lockedNpc.control), [400]);
      if (!deny.ok || deny.data.ok === false) {
        report.scenarios.unfamiliarNpcInviteBlocked++;
        log('PARTY', `[${label}] 陌生/不满足条件 NPC「${str(lockedNpc.name)}」强邀被服务端正确拦截`);
      } else {
        recordBug('CRITICAL', 'party_npc_gate_bypass', leader.name, `陌生 NPC「${str(lockedNpc.name)}」绕过门禁竟然入队成功！`);
      }
    }
    const readyNpc = cands.find(c => str(c.id).startsWith('npc:') && rec(c.control).enabled === true);
    if (readyNpc && arr(rec(snapNpc.partyUi).members).length < 4) {
      const invNpc = await partyAct(leader, rec(readyNpc.control), [400]);
      if (invNpc.ok && invNpc.data.ok === true) {
        report.scenarios.npcInvitedToParty++;
        log('PARTY', `[${label}] ${leader.name} 成功将友好 NPC「${str(readyNpc.name)}」邀入同行小队！`);
      }
    }
  }
  return true;
}

/** 带一支小队前往药谷入口，校验准备态并在满足条件时进入同行试炼打完回合 */
async function attemptPartyDungeon(leader: AgentCtx, members: AgentCtx[], label: string): Promise<void> {
  const squad = [leader, ...members];
  log('PARTY', `[${label}] 小队全员开拔前往药谷入口 (qy_yaogu)...`);
  await Promise.all(squad.map(a => walkTo(a, 'qy_yaogu', 16)));
  await verifyPartySymmetry(squad, `${label}_at_yaogu`);

  const snapL = await refreshSnap(leader);
  const prep = rec(rec(snapL.partyUi).preparation);
  report.scenarios.partyPrepInspections++;
  const checks = arr(prep.checks).map(rec);
  const failedReasons = checks.filter(c => c.ok === false).map(c => `${str(c.label)}:${str(c.detail)}`);
  for (const r of failedReasons) {
    report.scenarios.partyPrepBlockReasons[r] = (report.scenarios.partyPrepBlockReasons[r] ?? 0) + 1;
  }
  log('PARTY', `[${label}] 药谷入口准备态巡检`, {
    readyChecks: checks.map(c => ({ key: c.key, ok: c.ok, detail: c.detail })),
    controls: arr(prep.controls).map(c => ({ type: rec(c).type, enabled: rec(c).enabled, reason: rec(c).reason }))
  });

  // 全员尝试点 party_ready
  for (const a of squad) {
    const s = await refreshSnap(a);
    const readyCtl = arr(rec(rec(s.partyUi).preparation).controls).map(rec).find(c => str(c.type) === 'party_ready' && c.enabled === true);
    if (readyCtl) {
      const rr = await partyAct(a, readyCtl, [400]);
      if (rr.ok && rr.data.ok === true) log('PARTY', `[${label}] ${a.name} 确认准备就绪`);
    }
  }

  // 队长尝试点 party_enter
  const snapEnter = await refreshSnap(leader);
  const enterCtl = arr(rec(rec(snapEnter.partyUi).preparation).controls).map(rec).find(c => str(c.type) === 'party_enter' && c.enabled === true);
  if (!enterCtl) return;

  const en = await partyAct(leader, enterCtl, [400]);
  if (!en.ok || en.data.ok !== true) return;
  report.scenarios.partyDungeonEntries++;
  for (const a of squad) a.partyDungeonEntries++;
  log('PARTY', `[${label}] 成功进入药谷同行试炼！！开始多玩家协同回合战！`);

  for (let round = 0; round < 20; round++) {
    let anyActive = false;
    await Promise.all(squad.map(async a => {
      const s = await refreshSnap(a);
      const pui = rec(s.partyUi);
      if (pui.active !== true) return;
      anyActive = true;
      const battle = rec(pui.battle);
      const bCtls = arr(battle.controls).map(rec);
      const roundCtl = bCtls.find(c => str(c.type) === 'party_round' && c.enabled === true);
      if (roundCtl) {
        const rr = await partyAct(a, roundCtl, [400]);
        if (rr.ok && rr.data.ok === true) a.partyRounds++;
        return;
      }
      const pCtls = arr(pui.controls).map(rec);
      const nextCtl = pCtls.find(c => (str(c.type) === 'party_next' || str(c.type) === 'party_reward' || str(c.type) === 'party_exit') && c.enabled === true);
      if (nextCtl) await partyAct(a, nextCtl, [400]);
    }));
    if (!anyActive) break;
    await sleep(800);
  }
  await verifyPartySymmetry(squad, `${label}_after_dungeon`);
}

/** 隐世世家引荐链：方青术把同地队友逐一引荐进南岭宁氏 / 松崖裴氏，并校验零剧透与加密频道解锁 */
async function runHiddenClanReferralPass(agents: AgentCtx[]): Promise<void> {
  const fang = agents[0]!; // 方青术
  const hcFang = await api(fang, 'GET', '/host/hidden-clans');
  const fangClans = arr(hcFang.data.clans).map(rec);
  fang.clansDiscovered = fangClans.map(c => str(c.clanId));

  // 找目前能够签发拜帖的世家
  const referrable = fangClans.filter(c => rec(c.relation).canReferToday === true && num(rec(c.relation).standing) >= 6);
  if (referrable.length === 0) return;

  for (const clan of referrable) {
    const clanId = str(clan.clanId);
    const clanName = str(clan.name);
    // 找一个尚未识破此世家的队友
    let target: AgentCtx | null = null;
    for (const peer of agents.slice(1)) {
      const hcPeer = await api(peer, 'GET', '/host/hidden-clans');
      const peerClans = arr(hcPeer.data.clans).map(c => str(rec(c).clanId));
      peer.clansDiscovered = peerClans;
      if (!peerClans.includes(clanId)) {
        // 先验证未识破时的零剧透 403 门禁
        const f403 = await api(peer, 'POST', '/host/hidden-clans/forge', { clanId }, [403]);
        const c403 = await api(peer, 'GET', `/world-chat?channel=${encodeURIComponent('clan:' + clanId)}`, undefined, [403]);
        if (f403.status === 403 && c403.status === 403) {
          report.scenarios.clanZeroSpoilerVerified++;
        } else {
          recordBug('CRITICAL', 'hidden_clan_spoiler_leak', peer.name, `未识破世家 ${clanName} 却未返回 403 (forge=${f403.status}, chat=${c403.status})`);
        }
        target = peer;
        break;
      }
    }
    if (!target) continue;

    // 双方走到同一地点（方青术当前位置，或 jiushi）
    const meetLoc = fang.loc;
    const arrived = await walkTo(target, meetLoc, 16);
    if (!arrived) continue;
    await refreshSnap(fang);
    if (fang.loc !== target.loc) continue;

    const refRes = await api(fang, 'POST', '/host/hidden-clans/refer', { clanId, targetPlayerId: target.id }, [400]);
    if (refRes.ok && refRes.data.ok === true) {
      fang.referralsSent++;
      target.referralsReceived++;
      report.scenarios.clanReferralsSent++;
      log('WORLD', `隐世世家引荐成功！${fang.name} 在 ${meetLoc} 向 ${target.name} 签发「${clanName}」拜帖`);

      // 校验队友已识破该世家（识门外客 standing=3），且未达客卿(standing<8)前世家加密频道应返回 403 门禁
      const hcAfter = await api(target, 'GET', '/host/hidden-clans');
      const discoveredNow = arr(hcAfter.data.clans).map(rec).find(c => str(c.clanId) === clanId);
      if (!discoveredNow) {
        recordBug('CRITICAL', 'clan_referral_not_persisted', target.name, `受荐「${clanName}」成功但 GET /host/hidden-clans 未见该世家`);
      } else {
        target.clansDiscovered = arr(hcAfter.data.clans).map(c => str(rec(c).clanId));
        const st = num(rec(discoveredNow.relation).standing);
        const chatRes = await api(target, 'POST', '/world-chat', {
          channel: `clan:${clanId}`,
          text: `承蒙${fang.name}道友引荐，${target.name}初入${clanName}，向诸位前辈见礼。`
        }, [400, 403, 429]);
        if (st < 8 && chatRes.status === 403) {
          report.scenarios.clanZeroSpoilerVerified++;
          log('WORLD', `${target.name} 已识破「${clanName}」(声望=${st})；客卿频道门禁(standing>=8)正确拦截 403`);
        } else if (st >= 8 && chatRes.ok && chatRes.data.ok === true) {
          report.scenarios.clanChannelUnlocksVerified++;
          report.scenarios.worldChatSent++;
          log('WORLD', `${target.name} 成功解锁并在「${clanName}」世家客卿频道传音！`);
        }
      }
      // 顺便由已达客卿/供奉长老的方青术在世家频道发一条传音验证正常读写
      const fangChat = await api(fang, 'POST', '/world-chat', {
        channel: `clan:${clanId}`,
        text: `${fang.name}已将同道${target.name}引荐入${clanName}，望诸位前辈多加指点。`
      }, [400, 429]);
      if (fangChat.ok && fangChat.data.ok === true) {
        report.scenarios.clanChannelUnlocksVerified++;
        report.scenarios.worldChatSent++;
        log('WORLD', `${fang.name} 在「${clanName}」世家客卿频道传音校验通过！`);
      }
    } else {
      log('INFO', `${fang.name} 引荐 ${target.name} 入 ${clanName} 返回: ${str(refRes.data.error)}`);
    }
  }
}

/** 6 人并发参与跨势力战役（若有活跃战役） */
async function checkAndRunCampaigns(agents: AgentCtx[]): Promise<void> {
  const res0 = await api(agents[0]!, 'GET', '/host/campaigns');
  const camps = arr(res0.data.campaigns).map(rec);
  if (camps.length === 0) return;
  report.scenarios.campaignsSeen = Math.max(report.scenarios.campaignsSeen, camps.length);

  for (const camp of camps) {
    const cid = str(camp.campaignId, str(camp.campaign_id));
    const status = str(camp.status);
    const title = str(camp.title);
    scanHallucination(agents[0]!.name, 'campaign', `${title} ${str(camp.summary)}`);

    if (status === 'active' && cid) {
      const sides = ['sect', 'clan', 'neutral'] as const;
      await Promise.all(agents.map(async (a, idx) => {
        const side = sides[idx % sides.length]!;
        const cr = await api(a, 'POST', '/host/campaigns/contribute', {
          campaignId: cid,
          contribKind: 'investigate',
          side,
          idempotencyKey: `six3h_camp_${cid}_${a.id}_${report.worldLatest.day}_${Math.floor(Date.now() / 60000)}`
        }, [400]);
        if (cr.ok && cr.data.ok === true) {
          a.campaignContribs++;
          report.scenarios.campaignContribs++;
          log('WORLD', `跨势力战役「${title}」${a.name} 选择 [${side}] 并发贡献成功！`);
        }
      }));
    } else if (status === 'settled' && cid) {
      await Promise.all(agents.map(async a => {
        const cl = await api(a, 'POST', '/host/campaigns/claim', { campaignId: cid }, [400]);
        if (cl.ok && cl.data.ok === true) {
          report.scenarios.campaignClaims++;
          log('WORLD', `跨势力战役「${title}」${a.name} 领取功赏成功！`);
        }
      }));
    }
  }
}

/** 稀缺资源多号并发同场竞逐（查竞态与重复发奖 Bug） */
async function checkAndRaceScarceResource(agents: AgentCtx[]): Promise<boolean> {
  const sc = await api(agents[0]!, 'GET', '/scarce-resources');
  const openItems = arr(sc.data.items).map(rec).filter(i => str(i.status) === 'open');
  if (openItems.length === 0) return false;

  const target = openItems[0]!;
  const resId = str(target.resourceId, str(target.resource_id));
  const loc = str(target.locationId, str(target.location_id, str(target.loc)));
  const title = str(target.title, resId);
  if (!resId || !loc) return false;

  // 挑 3 名非卡顿账号同时奔赴该点
  const racers = agents.slice(0, 3);
  report.scenarios.scarceRacesTriggered++;
  log('WORLD', `发现稀缺机缘「${title}」@ ${loc}，3 名账号并发赶赴争锋！`);
  const arrivedFlags = await Promise.all(racers.map(a => walkTo(a, loc, 16)));
  const onSite = racers.filter((_, i) => arrivedFlags[i]);
  if (onSite.length === 0) return false;

  // 毫秒级并发出价竞逐！
  const bidResults = await Promise.all(onSite.map(async a => {
    a.scarceBids++;
    report.scenarios.scarceConcurrentBids++;
    const r = await api(a, 'POST', '/scarce-resources/bid', { resource_id: resId }, [400, 409]);
    return { agent: a, res: r };
  }));

  const winners = bidResults.filter(x => x.res.ok && str(x.res.data.status) === 'won');
  if (winners.length > 1) {
    recordBug('CRITICAL', 'scarce_duplicate_winner', winners.map(w => w.agent.name).join(','),
      `稀缺资源「${title}」并发竞逐竟然出现 ${winners.length} 个赢家！`);
  }
  for (const w of winners) {
    w.agent.scarceWins++;
    report.scenarios.scarceWins++;
    log('WORLD', `稀缺机缘「${title}」并发争锋胜出：${w.agent.name}`);
  }
  return true;
}

/** 云集坊市多号并发拍卖行压力与守恒测试（双人同 revision 抢买 + 真竞价） */
async function runAuctionConcurrencyCycle(agents: AgentCtx[]): Promise<void> {
  const trio = [agents[0]!, agents[1]!, agents[2]!]; // 方青术 + 纪素书 + 余晚潮
  log('PHASE', `云集坊市并发拍卖行实测：${trio.map(a => a.name).join('、')} 前往云集大街 (yj_jie)...`);
  const arrived = await Promise.all(trio.map(a => walkTo(a, 'yj_jie', 18)));
  if (!arrived.every(Boolean)) {
    log('WARN', '部分账号未能抵达 yj_jie，跳过本轮拍卖并发测试');
    return;
  }

  report.scenarios.auctionCycles++;
  const snaps = await Promise.all(trio.map(a => refreshSnap(a)));
  const sellerIdx = snaps.findIndex(s => arr(rec(s.auction).items).map(rec).some(i => i.tradeable === true && num(i.count) >= 1) && num(rec(s.player).stones) >= 3);
  if (sellerIdx === -1) return;

  const seller = trio[sellerIdx]!;
  const buyers = trio.filter((_, i) => i !== sellerIdx);
  const sellerSnap = snaps[sellerIdx]!;
  const tradeable = arr(rec(sellerSnap.auction).items).map(rec).find(i => i.tradeable === true && num(i.count) >= 1);
  if (!tradeable) return;
  const itemName = str(tradeable.name);

  // 1) 一口价上架 -> 双买家毫秒级并发抢买同一挂单（测试乐观锁 + 资产守恒！）
  const ts = Date.now();
  const lstId = `lst_six3h_${ts}`;
  const unitPrice = 2;

  const beforeTotalItems = trio.reduce((sum, _, i) => sum + itemCountInSnap(snaps[i]!, itemName), 0);
  const beforeStones = new Map(trio.map((a, i) => [a.id, num(rec(snaps[i]!.player).stones)]));

  const listRes = await api(seller, 'POST', '/action', {
    type: 'auction_list',
    text: JSON.stringify({
      owner: seller.id,
      requestId: `six3h_al_${ts}`,
      listingId: lstId,
      itemKey: itemName,
      count: 1,
      unitPrice,
      currency: 'low',
      expiresAtUtc: ts + 12 * 3600_000
    })
  }, [400]);
  if (!listRes.ok || listRes.data.ok !== true) return;
  seller.auctionLists++;

  const buyerSnap = await refreshSnap(buyers[0]!);
  const card = arr(rec(buyerSnap.auction).listings).map(rec).find(l => str(l.id) === lstId);
  if (!card) {
    recordBug('HIGH', 'auction_listing_not_visible', seller.name, `上架 ${lstId} 成功但同地买家不可见`);
    return;
  }

  report.scenarios.auctionConcurrentBuyRaces++;
  const rev = num(card.revision);
  // 双人并发抢买同一挂单！
  const buyResults = await Promise.all(buyers.map((b, idx) => api(b, 'POST', '/action', {
    type: 'auction_buy',
    text: JSON.stringify({
      owner: b.id,
      requestId: `six3h_ab_${ts}_${idx}`,
      listingId: lstId,
      count: 1,
      expectedRevision: rev
    })
  }, [400, 409])));

  const okBuys = buyResults.filter(r => r.ok && r.data.ok === true);
  report.scenarios.auctionConservationChecks++;
  if (okBuys.length !== 1) {
    report.scenarios.auctionConservationFailures++;
    recordBug('CRITICAL', 'auction_double_buy_race', buyers.map(b => b.name).join(','),
      `并发抢买同一挂单 ${lstId} 竟然成功了 ${okBuys.length} 次（应严格为 1 次）！`,
      { statuses: buyResults.map(r => r.status), errs: buyResults.map(r => r.data.error) });
  } else {
    const winnerIdx = buyResults.findIndex(r => r.ok && r.data.ok === true);
    buyers[winnerIdx]!.auctionBuys++;
    log('WORLD', `坊市双人并发抢买通过！${buyers[winnerIdx]!.name} 抢得 ${seller.name} 的「${itemName}」，另一人被乐观锁安全拦截`);
  }

  // 校验物品总量守恒（不应凭空多出或丢失物品）
  const afterSnaps = await Promise.all(trio.map(a => refreshSnap(a)));
  const afterTotalItems = trio.reduce((sum, _, i) => sum + itemCountInSnap(afterSnaps[i]!, itemName), 0);
  if (afterTotalItems !== beforeTotalItems) {
    report.scenarios.auctionConservationFailures++;
    recordBug('CRITICAL', 'auction_item_not_conserved', seller.name,
      `拍卖行并发交易后「${itemName}」总量不守恒！before=${beforeTotalItems} after=${afterTotalItems}`);
  }
  const buyerWinnerIdx = buyResults.findIndex(r => r.ok && r.data.ok === true);
  if (buyerWinnerIdx !== -1) {
    const winner = buyers[buyerWinnerIdx]!;
    const sBefore = beforeStones.get(winner.id) ?? 0;
    const sAfter = winner.stones;
    if (sAfter !== sBefore - unitPrice) {
      report.scenarios.auctionConservationFailures++;
      recordBug('CRITICAL', 'auction_stones_mismatch', winner.name,
        `买家扣石不匹配：before=${sBefore} price=${unitPrice} after=${sAfter}`);
    }
  }

  // 2) 真竞价：开拍后双买家轮番举牌加价
  const sellerSnap2 = await refreshSnap(seller);
  const bidItem = arr(rec(sellerSnap2.auction).items).map(rec).find(i => i.tradeable === true && num(i.count) >= 1);
  if (bidItem && rec(sellerSnap2.auctionBids).enabled === true && seller.stones >= 3) {
    const bidId = `bid_six3h_${Date.now()}`;
    const openB = await api(seller, 'POST', '/action', {
      type: 'auction_bid_open',
      text: JSON.stringify({
        owner: seller.id,
        requestId: `six3h_bo_${Date.now()}`,
        listingId: bidId,
        itemKey: str(bidItem.name),
        count: 1,
        startPrice: 2,
        currency: 'low',
        durationMs: 3600_000
      })
    }, [400]);
    if (openB.ok && openB.data.ok === true) {
      report.scenarios.auctionBidCycles++;
      for (const b of buyers) {
        if (b.stones < 10) continue;
        const sb = await refreshSnap(b);
        const bc = arr(rec(sb.auctionBids).listings).map(rec).find(x => str(x.id) === bidId);
        if (!bc) continue;
        const minNext = num(bc.minNextBid, 4);
        if (b.stones < minNext) continue;
        const pb = await api(b, 'POST', '/action', {
          type: 'auction_bid',
          text: JSON.stringify({
            owner: b.id,
            requestId: `six3h_bp_${Date.now()}_${b.id.slice(0, 4)}`,
            listingId: bidId,
            amount: minNext,
            expectedRevision: num(bc.revision)
          })
        }, [400]);
        if (pb.ok && pb.data.ok === true) {
          b.auctionBids++;
          log('WORLD', `真竞价举牌：${b.name} 以 ${minNext} 灵石竞拍「${str(bidItem.name)}」`);
        }
      }
    }
  }
}

/** 单个账号的一步自由修仙/活世界/影响世界循环 */
async function runAgentFreeStep(a: AgentCtx, agents: AgentCtx[], stepIndex: number): Promise<void> {
  a.steps++;
  const snap = await clearBlockers(a, true);
  const p = rec(snap.player);

  // 1) 未拆的故人来信先拆开
  const letters = arr(rec(snap.chronicle).unreadLetters).map(rec);
  if (letters.length > 0) {
    const eid = str(letters[0]!.entryId, str(letters[0]!.entry_id));
    if (eid) await api(a, 'POST', '/host/letter/open', { entryId: eid }, [400]);
  }

  // 2) 若当前在动态秘地且有可交互奇物，立刻参悟交互！
  const here = rec(snap.here);
  if (here.dynamicFeature || rec(here.feature).interactable || a.loc.startsWith('dyn_')) {
    const di = await api(a, 'POST', '/dynamic-place/interact', {}, [400, 409]);
    if (di.ok && di.data.ok === true) {
      a.dynamicInteractions++;
      report.scenarios.dynamicPlacesInteracted++;
      log('WORLD', `${a.name} 在秘地 ${a.loc} 交互奇物成功！`, { text: str(di.data.text).slice(0, 80) });
    }
  }

  // 3) 若修为已满且在静处，尝试冲关破境！
  if (a.realm >= 1 && a.cult >= a.cultNeed && a.cultNeed > 0 && a.steps >= a.breakthroughBackoffUntil) {
    const btView = rec(p.breakthroughView);
    if (btView.canAttempt === true) {
      if (!['jiushi', 'pomeao', 'sect_training'].includes(a.loc)) {
        await walkTo(a, 'pomeao', 12);
      }
      const s2 = await refreshSnap(a);
      const seq = num(rec(rec(s2.player).breakthroughView).attemptSeq, 0);
      const beforeRealm = a.realm;
      const br = await api(a, 'POST', '/action', { type: 'breakthrough', id: String(seq) }, [400]);
      await refreshSnap(a);
      if (br.ok && a.realm > beforeRealm) {
        a.breakthroughs++;
        log('WORLD', `突破破境！${a.name} 晋升至 ${a.realmName || '炼气' + a.realm + '层'}！`);
      } else {
        a.breakthroughBackoffUntil = a.steps + 18;
      }
      return;
    }
  }

  // 4) 若在隐世世家锚点（shanlin / wangyunpo / hs_waiyan），尝试察微或登门论道
  if (['shanlin', 'wangyunpo', 'hs_waiyan'].includes(a.loc) && stepIndex % 4 === 0) {
    const hc = await api(a, 'GET', '/host/hidden-clans');
    const localClan = rec(hc.data.localClan);
    if (str(localClan.clanId)) {
      const ir = await api(a, 'POST', '/host/hidden-clans/interact', { clanId: str(localClan.clanId), action: 'pay_respect' }, [400]);
      if (ir.ok && ir.data.ok === true) {
        log('WORLD', `${a.name} 拜会隐世世家「${str(localClan.name)}」论道`, { text: str(ir.data.text).slice(0, 80) });
      }
    } else if (hc.data.probeHint) {
      const pr = await api(a, 'POST', '/host/hidden-clans/probe', {}, [400]);
      if (pr.ok && pr.data.discovered === true) {
        log('WORLD', `${a.name} 在 ${a.loc} 神识察微自行识破隐世世家！`);
      }
    }
  }

  // 5) 若在江湖小宗锚点（pomeao / wangyunpo），拜山论道
  if (['pomeao', 'wangyunpo'].includes(a.loc) && stepIndex % 5 === 1) {
    const ds = await api(a, 'GET', '/host/dynamic-sects');
    const match = arr(ds.data.sects).map(rec).find(s => str(s.anchorLoc, str(s.anchor_loc)) === a.loc);
    if (match && str(match.sectId, str(match.sect_id))) {
      const sid = str(match.sectId, str(match.sect_id));
      const vr = await api(a, 'POST', '/host/dynamic-sects/visit', { sectId: sid, action: 'visit' }, [400]);
      if (vr.ok && vr.data.ok === true) {
        log('WORLD', `${a.name} 拜访江湖小宗「${str(match.name)}」`, { text: str(vr.data.text).slice(0, 80) });
      }
    }
  }

  // 6) 若当前有在场 NPC，按节奏切磋/互动/申请开辟秘地（frontier-quest）
  const npcs = arr(snap.npcs).map(rec);
  if (npcs.length > 0 && stepIndex % 3 === 0) {
    const npc = npcs[stepIndex % npcs.length]!;
    const npcId = str(npc.id);
    if (npcId) {
      const av = await api(a, 'GET', `/host/npc/${encodeURIComponent(npcId)}/actions`, undefined, [400]);
      const v = rec(av.data.view);
      // 若可触发秘地探查任务（开辟动态地图分支！），优先触发
      if (rec(v.frontierQuest).canRequest === true || (stepIndex % 9 === 0 && a.realm >= 2)) {
        const fq = await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/frontier-quest`, {}, [400]);
        if (fq.ok && fq.data.ok === true) {
          a.frontierQuests++;
          report.scenarios.dynamicBranchesOpened++;
          const fqSnap = rec(fq.data.snapshot);
          if (Object.keys(fqSnap).length) updateAgentFromSnap(a, fqSnap);
          log('WORLD', `秘地探查委托！${a.name} 受「${str(npc.name)}」所托开辟/探查新地界！`, {
            title: str(rec(fq.data.branch).title, str(rec(fq.data.pending).title, str(fq.data.title))),
            msg: str(fq.data.message, str(fq.data.text)).slice(0, 80)
          });
          await handlePendingFreeEncounter(a, true);
        }
      }
      // 触发真实大模型 NPC 互动事件（可能含 world_shift！）
      if (rec(v.event).canTrigger === true && stepIndex % 6 === 0) {
        const ev = await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/event`, {}, [400]);
        if (ev.ok && ev.data.ok === true) {
          await handlePendingFreeEncounter(a, true);
        }
      } else if (rec(v.spar).canSpar === true) {
        await api(a, 'POST', `/host/npc/${encodeURIComponent(npcId)}/spar`, {}, [400]);
      }
    }
  }

  // 7) 常规节奏：探索（积攒机缘槽触发 V2 world_shift 奇遇）/ 修炼 / 托管步进 / 换地漫游
  const roll = stepIndex % 7;
  if (roll === 0 || roll === 3) {
    // 探索触发自由奇遇与野外历练
    await api(a, 'POST', '/action', { type: 'explore' }, [400]);
    await handlePendingFreeEncounter(a, true);
  } else if (roll === 1 && a.cult < a.cultNeed) {
    await api(a, 'POST', '/action', { type: 'cultivate' }, [400]);
  } else if (roll === 2 || roll === 5) {
    const hs = await api(a, 'POST', '/host/step', {}, [400]);
    if (hs.ok) {
      const hsSnap = rec(hs.data.snapshot);
      if (Object.keys(hsSnap).length) updateAgentFromSnap(a, hsSnap);
      await handlePendingFreeEncounter(a, true);
    }
  } else if (roll === 4) {
    // 刷新城镇气象志 / 宗门风波
    if (['jiushi', 'zhenzhong', 'yaopu', 'yj_jie', 'yj_kou', 'hewan'].includes(a.loc)) {
      const tg = await api(a, 'POST', '/host/town-gazette/refresh', {}, [400]);
      if (tg.ok) {
        report.scenarios.townGazetteRefreshes++;
        scanHallucination(a.name, 'town_gazette', `${str(rec(tg.data.gazette).title)} ${str(rec(tg.data.gazette).body)}`);
      }
    } else if (a.loc.startsWith('qingyun') || a.loc === 'shanxia') {
      const sa = await api(a, 'POST', '/host/sect-affair/refresh', {}, [400]);
      if (sa.ok) {
        report.scenarios.sectAffairRefreshes++;
        scanHallucination(a.name, 'sect_affair', `${str(rec(sa.data.affair).title)} ${str(rec(sa.data.affair).body)}`);
      }
    }
  } else {
    // 沿着关键地标 + 已发现的动态秘地轮巡
    const dynLocs = Object.keys(MAP_EDGES).filter(k => k.startsWith('dyn_'));
    const hubs = ['jiushi', 'zhenzhong', 'yaopu', 'pomeao', 'shanlin', 'guandao', 'wangyunpo', 'yj_jie', 'shanxia', 'hewan', ...dynLocs.slice(0, 6)];
    const dest = hubs[(stepIndex + agents.indexOf(a) * 2) % hubs.length]!;
    const dir = bfsFirstDir(a.loc, dest);
    if (dir) await api(a, 'POST', '/action', { type: 'move', dir }, [400]);
  }

  // 8) 定期世界传音与同地近聊（验证多人跨地实时可见）
  if (stepIndex % 15 === agents.indexOf(a)) {
    const ch = a.clansDiscovered.length > 0 && stepIndex % 30 === agents.indexOf(a)
      ? `clan:${a.clansDiscovered[0]}`
      : (a.inSect && stepIndex % 30 === (agents.indexOf(a) + 15) % 30 ? 'sect:qingyun' : 'world');
    const msg = `${a.name}行至${str(rec(a.lastSnap.here).name, a.loc)}，诸位道友近来可安好？`;
    const wc = await api(a, 'POST', '/world-chat', { channel: ch, text: msg }, [400, 403, 429]);
    if (wc.ok && wc.data.ok === true) report.scenarios.worldChatSent++;
  }

  // 9) 同地若有其他测试队友，偶尔发一句同地近聊
  const herePlayers = arr(snap.players).map(rec);
  if (herePlayers.some(hp => agents.some(o => o.id !== a.id && o.id === str(hp.id))) && stepIndex % 11 === 0) {
    const lc = await api(a, 'POST', '/chat', { text: `${a.name}拱手笑道：巧了，竟在此处碰上同道。` }, [400, 429]);
    if (lc.ok) report.scenarios.localChatSent++;
  }

  // 10) 心跳保活
  await api(a, 'POST', '/presence', {}, [400]);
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
      legacyName: a.spec.legacyName,
      squad: a.spec.squad,
      loc: a.loc,
      realm: a.realm,
      realmName: a.realmName,
      cult: `${a.cult}/${a.cultNeed}`,
      stones: a.stones,
      hp: `${a.hp}/${a.hpMax}`,
      inSect: a.inSect,
      partyId: a.partyId,
      steps: a.steps,
      clansDiscovered: a.clansDiscovered.length,
      worldShiftsTriggered: a.worldShiftsTriggered,
      scarceBids: a.scarceBids,
      scarceWins: a.scarceWins,
      auctionLists: a.auctionLists,
      auctionBuys: a.auctionBuys,
      auctionBids: a.auctionBids,
      frontierQuests: a.frontierQuests,
      dynamicInteractions: a.dynamicInteractions,
      fightsWon: a.fightsWon,
      breakthroughs: a.breakthroughs,
      referralsSent: a.referralsSent,
      referralsReceived: a.referralsReceived,
      campaignContribs: a.campaignContribs,
      partyJoins: a.partyJoins,
      partyDungeonEntries: a.partyDungeonEntries,
      partyRounds: a.partyRounds
    };
  }
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
}

function loadSixAgentsReadOnly(): AgentCtx[] {
  const dbPath = path.resolve(ROOT, DB_FILE);
  const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
  try {
    const out: AgentCtx[] = [];
    for (const spec of ROSTER_SPECS) {
      const row = db.prepare(
        'SELECT id, token, name, realm, cult, cult_need, hp, hp_max, mp, mp_max, stones, loc FROM players WHERE id LIKE ? OR name=? OR name=? LIMIT 1'
      ).get(`${spec.idPrefix}%`, spec.targetName, spec.legacyName) as Rec | undefined;
      if (!row || !str(row.token) || !str(row.id)) {
        throw new Error(`未在只读库中找到目标账号: ${spec.legacyName} / ${spec.targetName} (${spec.idPrefix})`);
      }
      out.push({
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
        partyId: null,
        steps: 0,
        lastProgressTick: 0,
        stuckCount: 0,
        breakthroughBackoffUntil: 0,
        lastSnap: {},
        clansDiscovered: [],
        worldShiftsTriggered: 0,
        scarceBids: 0,
        scarceWins: 0,
        auctionBuys: 0,
        auctionLists: 0,
        auctionBids: 0,
        frontierQuests: 0,
        dynamicInteractions: 0,
        fightsWon: 0,
        breakthroughs: 0,
        referralsSent: 0,
        referralsReceived: 0,
        campaignContribs: 0,
        partyJoins: 0,
        partyDungeonEntries: 0,
        partyRounds: 0
      });
    }
    return out;
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const startTime = Date.now();
  const endTime = startTime + DURATION_MIN * 60_000;
  log('INFO', `启动六路行者并发联机与世界影响测试`, {
    base: BASE,
    durationMin: DURATION_MIN,
    logPath: LOG_PATH,
    reportPath: REPORT_PATH
  });

  // 0. 健康检查
  const healthUrl = BASE.replace(/\/api$/, '') + '/health';
  const health = rec(await fetch(healthUrl, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => ({})));
  if (health.ok !== true) {
    throw new Error(`测试服务器不可达: ${healthUrl}`);
  }
  log('INFO', `测试服务器健康检查通过`, { version: health.version, db: health.db, uptime: health.uptime });

  // 1. 从只读库加载 6 账号会话（不打印 token）并正式改名
  const agents = loadSixAgentsReadOnly();
  let renameOk = 0;
  await Promise.all(agents.map(async a => {
    await refreshSnap(a);
    if (a.name !== a.spec.targetName) {
      const r = await api(a, 'POST', '/character/name', { name: a.spec.targetName }, [400]);
      if (r.ok) {
        a.name = a.spec.targetName;
        renameOk++;
        log('INFO', `账号正式更名：${a.spec.legacyName} -> ${a.spec.targetName} (id=${a.id.slice(0, 8)}, realm=${a.realm}, loc=${a.loc})`);
      } else {
        recordBug('HIGH', 'rename_failed', a.name, `更名 ${a.spec.targetName} 失败: ${str(r.data.error)}`);
      }
    } else {
      renameOk++;
      log('INFO', `账号已使用正式古风名：${a.name} (id=${a.id.slice(0, 8)}, realm=${a.realm}, loc=${a.loc})`);
    }
  }));
  report.scenarios.renamedAllSix = renameOk === agents.length;

  // 2. 六人并发赶赴悦来酒肆（jiushi）汇合，校验 6 人实时互见 + 隐私隔离
  log('PHASE', '阶段 1：六路行者并发赶赴悦来酒肆（jiushi）汇合...');
  await Promise.all(agents.map(a => walkTo(a, 'jiushi', 18)));
  await Promise.all(agents.map(a => api(a, 'POST', '/presence', {})));
  const snapsAtInn = await Promise.all(agents.map(a => refreshSnap(a)));
  const allSeeOthers = agents.every((a, idx) => {
    const visibleIds = new Set(arr(snapsAtInn[idx]!.players).map(p => str(rec(p).id)));
    return agents.every(o => o.id === a.id || visibleIds.has(o.id));
  });
  report.scenarios.allSixMutuallyVisible = allSeeOthers;
  if (allSeeOthers) {
    log('PHASE', '6 人同地实时互见校验通过！（方青术、纪素书、余晚潮、石听涧、晏止水、霍长川齐聚悦来酒肆）');
  } else {
    recordBug('HIGH', 'six_player_visibility_partial', 'all', '并非全部 6 人同地互见', {
      locs: agents.map(a => `${a.name}@${a.loc}`)
    });
  }

  // 全员互发入场招呼
  for (const a of agents) {
    const wc = await api(a, 'POST', '/world-chat', { channel: 'world', text: a.spec.greeting }, [429]);
    if (wc.ok && wc.data.ok === true) report.scenarios.worldChatSent++;
  }

  // 3. 双小队并发建队（甲队：方青术+纪素书+余晚潮；乙队：石听涧+晏止水+霍长川）+ 跨队强邀 Bug 检测 + 赴药谷入口
  const squadA = [agents[0]!, agents[1]!, agents[2]!];
  const squadB = [agents[3]!, agents[4]!, agents[5]!];
  log('PHASE', '阶段 2：组建双并行小队（甲队：方青术/纪素书/余晚潮；乙队：石听涧/晏止水/霍长川）...');
  const [okA, okB] = await Promise.all([
    formSquad(squadA[0]!, squadA.slice(1), '甲队', true),
    formSquad(squadB[0]!, squadB.slice(1), '乙队', false)
  ]);
  if (okA && okB) report.scenarios.dualPartiesFormed++;
  await verifyPartySymmetry(agents, 'initial_dual_squads');

  // 负向边界测试：乙队队长石听涧尝试强邀已在甲队的纪素书 -> 必须拦截！
  const snapBCheck = await refreshSnap(squadB[0]!);
  const crossCand = arr(rec(snapBCheck.partyUi).candidates).map(rec).find(c => str(c.id).includes(squadA[1]!.id));
  if (crossCand) {
    const badCross = await partyAct(squadB[0]!, rec(crossCand.control), [400]);
    if (!badCross.ok || badCross.data.ok === false) {
      report.scenarios.crossPartyInviteBlocked++;
      log('PARTY', '跨队强邀拦截校验通过：乙队强邀甲队成员被服务端正确拒收');
    } else {
      recordBug('CRITICAL', 'cross_party_dual_membership', squadB[0]!.name, '严重 Bug：已入甲队的成员竟被乙队成功邀请！');
    }
  } else {
    // 候选列表已直接排除在队成员，手动伪造 payload 验证服务端拦截
    const forged = await api(squadB[0]!, 'POST', '/action', {
      type: 'party_invite',
      text: JSON.stringify({ targetKind: 'player', targetId: squadA[1]!.id, requestId: `cross_${Date.now()}` })
    }, [400]);
    if (!forged.ok || forged.data.ok === false) {
      report.scenarios.crossPartyInviteBlocked++;
      log('PARTY', '跨队伪造强邀拦截校验通过（候选已隐藏 + 服务端拒收）');
    } else {
      recordBug('CRITICAL', 'cross_party_forged_invite_bypass', squadB[0]!.name, '严重 Bug：伪造 party_invite 竟绕过跨队限制！');
    }
  }

  // 两队同步开拔药谷入口测试准备与试炼
  await Promise.all([
    attemptPartyDungeon(squadA[0]!, squadA.slice(1), '甲队'),
    attemptPartyDungeon(squadB[0]!, squadB.slice(1), '乙队')
  ]);

  // 首轮隐世世家引荐链 + 战役检查 + 拍卖并发测试
  await runHiddenClanReferralPass(agents);
  await checkAndRunCampaigns(agents);
  if (Date.now() + 25_000 < endTime) {
    await runAuctionConcurrencyCycle(agents);
  }
  flushReport(agents);

  // 4. 进入 3 小时并发长跑主循环（6 账号并行步进 + 定时协作事件调度）
  log('PHASE', '阶段 3：进入 6 人并发活世界长跑与周期性协作事件循环...');
  let cycle = 0;
  let lastReportFlush = Date.now();
  let lastAuctionCycle = Date.now();
  let lastPartyRotation = Date.now();
  let lastClanReferral = Date.now();
  let lastCampaignCheck = Date.now();
  let lastScarceCheck = Date.now();

  while (Date.now() < endTime) {
    cycle++;

    // 6 个账号并发执行一步！
    await Promise.all(agents.map(a => runAgentFreeStep(a, agents, cycle).catch(e => {
      recordBug('HIGH', 'worker_exception', a.name, `第 ${cycle} 轮步进异常: ${e instanceof Error ? e.message : String(e)}`);
    })));

    const now = Date.now();
    const remainMs = endTime - now;

    // 每 2 分钟巡检一次跨势力战役 & 稀缺资源并发争锋
    if (now - lastCampaignCheck >= 120_000 && remainMs > 30_000) {
      lastCampaignCheck = now;
      await checkAndRunCampaigns(agents);
    }
    if (now - lastScarceCheck >= 90_000 && remainMs > 30_000) {
      lastScarceCheck = now;
      await checkAndRaceScarceResource(agents);
    }

    // 每 6 分钟尝试一轮隐世世家跨日引荐（随游戏世界日推进把剩余队友全部拉入南岭宁氏/松崖裴氏）
    if (now - lastClanReferral >= 360_000 && remainMs > 45_000) {
      lastClanReferral = now;
      await runHiddenClanReferralPass(agents);
    }

    // 每 18 分钟做一轮云集坊市 3 人并发拍卖行抢买+真竞价+资产守恒核验
    if (now - lastAuctionCycle >= 18 * 60_000 && remainMs > 90_000) {
      lastAuctionCycle = now;
      await runAuctionConcurrencyCycle(agents);
    }

    // 每 22 分钟做一轮全员重组小队（交替测 4+2 满编小队与 3+3 双小队 + 视图对称性 + 药谷入口）
    if (now - lastPartyRotation >= 22 * 60_000 && remainMs > 120_000) {
      lastPartyRotation = now;
      report.scenarios.partyRotations++;
      const rot = report.scenarios.partyRotations;
      log('PHASE', `第 ${rot} 次小队重组轮换：全员聚首悦来酒肆校验 4+2 / 3+3 编队与对称性...`);
      await Promise.all(agents.map(a => walkTo(a, 'jiushi', 18)));
      await Promise.all(agents.map(a => api(a, 'POST', '/presence', {})));
      if (rot % 2 === 1) {
        // 4 人满编甲队 + 2 人乙队
        const ok1 = await formSquad(agents[0]!, [agents[1]!, agents[2]!, agents[3]!], `满编4人队#${rot}`, false);
        const ok2 = await formSquad(agents[4]!, [agents[5]!], `双人队#${rot}`, true);
        if (ok1 && ok2) report.scenarios.dualPartiesFormed++;
      } else {
        // 3+3 互换队友重组
        const ok1 = await formSquad(agents[0]!, [agents[3]!, agents[4]!], `混编甲队#${rot}`, true);
        const ok2 = await formSquad(agents[1]!, [agents[2]!, agents[5]!], `混编乙队#${rot}`, false);
        if (ok1 && ok2) report.scenarios.dualPartiesFormed++;
      }
      await verifyPartySymmetry(agents, `rotation_${rot}`);
      await attemptPartyDungeon(agents[0]!, agents.filter(a => a.id !== agents[0]!.id && a.partyId === agents[0]!.partyId), `轮换队#${rot}`);
    }

    // 每 3 分钟落盘报告并打印心跳摘要
    if (now - lastReportFlush >= 180_000) {
      lastReportFlush = now;
      flushReport(agents, false);
      const elapsedMin = ((now - startTime) / 60_000).toFixed(1);
      log('SUMMARY', `进度 ${elapsedMin}/${DURATION_MIN}m | 世界第${report.worldLatest.day}日${report.worldLatest.hour}时 | HTTP ${report.http.ok}/${report.http.total} (5xx=${report.http.fail5xx}, unexp4xx=${report.http.unexpected4xx}, P95=${report.http.p95}ms) | Bugs=${report.bugs.length} | WorldShift=${report.scenarios.worldShiftsResolved} | Referrals=${report.scenarios.clanReferralsSent} | Scarce=${report.scenarios.scarceWins}/${report.scenarios.scarceConcurrentBids} | AuctionRaces=${report.scenarios.auctionConcurrentBuyRaces}`);
    }

    if (Date.now() < endTime) {
      await sleep(Math.min(STEP_GAP_MS, Math.max(500, endTime - Date.now())));
    }
  }

  // 结束前最终全队对称性校验与落盘
  await verifyPartySymmetry(agents, 'final');
  flushReport(agents, true);
  const critBugs = report.bugs.filter(b => b.severity === 'CRITICAL').length;
  const highBugs = report.bugs.filter(b => b.severity === 'HIGH').length;
  const warnBugs = report.bugs.filter(b => b.severity === 'WARN').length;
  log('SUMMARY', `=== 六路行者 ${DURATION_MIN} 分钟并发测试圆满结束 ===`, {
    httpTotal: report.http.total,
    http5xx: report.http.fail5xx,
    httpUnexpected4xx: report.http.unexpected4xx,
    p50Ms: report.http.p50,
    p95Ms: report.http.p95,
    bugs: { critical: critBugs, high: highBugs, warn: warnBugs },
    scenarios: report.scenarios,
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
