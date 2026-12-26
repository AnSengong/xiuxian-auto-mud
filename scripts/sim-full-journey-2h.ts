/**
 * 2 小时全流程自测试脚本：从凡人初入江湖、野外战斗、查案得功法、修炼入道炼气、
 * 登山试炼石傀、问心拜入青云宗、宗门修仙破境，到渐进随机世界四阶段（动态活人档案/角色特质/
 * 城镇气象志/核心宗门风波/江湖隐世小宗拜山）、手动动作机缘槽与世局牵动（world_shift）、
 * 托管日常 AI 与在线防幻觉巡检的全功能真实服回归。
 *
 * 用法：
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-full-journey-2h.ts --duration-min 120
 *
 * 日志与报告（已 gitignore）：
 *   data/sim-journey-2h-<ts>.log
 *   data/sim-journey-2h-<ts>-summary.json
 *
 * 安全纪律：绝不打印或落盘任何 API Key / Token 明文。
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
const DURATION_MIN = argNum('--duration-min', 120);
const MIN_GAP_MS = argNum('--min-gap-ms', 16000);
const MAX_GAP_MS = argNum('--max-gap-ms', 22000);

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_TAG = DURATION_MIN >= 1200 ? '24h' : DURATION_MIN >= 90 ? '2h' : `${Math.round(DURATION_MIN)}m`;
const LOG_PATH = path.join(DATA_DIR, `sim-journey-${RUN_TAG}-${stamp}.log`);
const SUMMARY_PATH = path.join(DATA_DIR, `sim-journey-${RUN_TAG}-${stamp}-summary.json`);

type Rec = Record<string, unknown>;
function rec(v: unknown): Rec { return v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}; }
function arr(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function str(v: unknown, d = ''): string { return typeof v === 'string' ? v : d; }
function num(v: unknown, d = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: 'INFO' | 'MILESTONE' | 'COMBAT' | 'CULT' | 'SECT' | 'LIVE' | 'NPC' | 'ENC' | 'WORLD' | 'ACT' | 'WARN' | 'ERR', msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (level === 'INFO' || level === 'MILESTONE' || level === 'WARN' || level === 'ERR') console.log(line);
}

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

/** 已知基础地图邻接图，同时运行期会从 snap.here.exits 动态补充新发现出口 */
const MAP_EDGES: Record<string, Record<string, string>> = {
  zhenzhong: { n: 'beimen', s: 'guandao', e: 'jiushi', w: 'yaopu' },
  jiushi: { w: 'zhenzhong', n: 'tiepu' },
  yaopu: { e: 'zhenzhong', n: 'pomeao' },
  tiepu: { s: 'jiushi', w: 'beimen' },
  beimen: { s: 'zhenzhong', e: 'tiepu', n: 'shanxia' },
  guandao: { n: 'zhenzhong', s: 'shanlin', e: 'dongyi' },
  shanlin: { n: 'guandao', e: 'pomeao' },
  pomeao: { s: 'yaopu', w: 'shanlin' },
  shanxia: { s: 'beimen', n: 'qingyun_men' },
  qingyun_men: { s: 'shanxia', n: 'qingyun_yantai' },
  qingyun_yantai: { s: 'qingyun_men', n: 'qingyun_shilian' },
  qingyun_shilian: { s: 'qingyun_yantai', w: 'qingyun_dian' },
  qingyun_dian: { e: 'qingyun_shilian' },
  dongyi: { w: 'guandao', e: 'qinghedu', n: 'wangyunpo' },
  qinghedu: { w: 'dongyi', s: 'hewan' },
  hewan: { n: 'qinghedu' },
  wangyunpo: { s: 'dongyi' }
};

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

interface NpcObservation {
  id: string;
  kind: 'static' | 'transient' | 'encounter';
  name: string;
  locsSeen: string[];
  activitiesSeen: string[];
  recentSeen: string[];
  realmName: string;
  ageLabel: string;
  firstSeenTick: number;
  lastSeenTick: number;
  timesSeen: number;
}

const npcMap = new Map<string, NpcObservation>();
const seenEventIds = new Set<number>();
const seenRumors = new Set<string>();
const seenActivities = new Set<string>();
const askedBusyNpcs = new Set<string>();
const knockedDoorsTonight = new Set<string>();
const seenReunions = new Set<string>();
const refreshedTownCycles = new Set<string>();
const refreshedSectAffairCycles = new Set<string>();
const forgedDynamicSectIds = new Set<string>();
const forgedTraitIds = new Set<string>();
const visitedDynamicSectDays = new Set<string>();
const seenDynamicSectVisitActions = new Set<string>();
let innateDismissGuardVerified = false;
let dynamicSectAntiFarmVerified = false;
let dynamicSectVisitCycleIdx = 0;
let dynamicSectTourIdx = 0;
let cachedDynamicSects: Rec[] = [];
let lastObservedDay = 0;
let breakthroughBackoffUntilStep = 0;
let windowLatenciesMs: number[] = [];
const MAX_ANOMALY_SAMPLES = 300;
const ASPIRATIONS = ['sword', 'alchemy', 'wander', 'cultivate', 'trade', 'sect', 'outlaw'] as const;
const DYNAMIC_SECT_ACTIONS = ['visit', 'exchange', 'challenge'] as const;

const milestones: Record<string, { reachedAt: string; step: number; day: number; tick: number; detail?: string }> = {};

const stats = {
  startedAt: new Date().toISOString(),
  endedAt: '',
  durationMinTarget: DURATION_MIN,
  baseUrl: BASE,
  logPath: LOG_PATH,
  summaryPath: SUMMARY_PATH,
  playerName: '',
  startWorld: { day: 0, hour: 0, tick: 0 },
  endWorld: { day: 0, hour: 0, tick: 0 },
  startAge: 0,
  endAge: 0,
  endRealm: 0,
  endRealmName: '',
  inSect: false,
  sectName: '',
  steps: 0,
  http: { total: 0, ok: 0, fail4xx: 0, fail5xx: 0, networkErr: 0, slowCount: 0, latenciesMs: [] as number[] },
  actions: {} as Record<string, number>,
  combat: {
    fightsStarted: 0,
    battleTurns: 0,
    wildFightsWon: 0,
    trialGolemAttempts: 0,
    trialGolemWon: false,
    potionsUsedInCombat: 0,
    flees: 0
  },
  cultivation: {
    cultivateCount: 0,
    restCount: 0,
    learnedYinQiJue: false,
    realmReads: 0,
    breakthroughAttempts: 0,
    breakthroughSuccesses: 0,
    elixirUsed: 0,
    shopBuys: 0,
    equipsDone: 0
  },
  sect: {
    registeredAtMountain: false,
    wenxinAnswered: 0,
    joinedSect: false,
    sectLocationsVisited: [] as string[],
    postSectOldFriendRevisits: 0
  },
  livingWorld: {
    uniqueNpcsObserved: 0,
    staticNpcsObserved: 0,
    transientNpcsObserved: 0,
    encounterNpcsObserved: 0,
    npcsMovedAcrossLocs: 0,
    uniqueActivitiesObserved: 0,
    busyQuestionsAsked: 0,
    busyRepliesGrounded: 0,
    busyRepliesUnclearFallback: 0,
    doorsSeenCount: 0,
    doorsKnockedCount: 0,
    rumorsObserved: 0,
    sceneLifeEventsObserved: 0,
    pairInteractionSamples: [] as string[],
    randomActivitySamples: [] as string[],
    busyReplySamples: [] as string[],
    doorKnockSamples: [] as string[]
  },
  encounters: {
    v2ProposalsSeen: 0,
    v2ResolvedPositive: 0,
    v2ResolvedAsp: 0,
    v2ResolvedOther: 0,
    v2Discarded: 0,
    fixedEncountersHandled: 0,
    offersHandled: 0,
    materializedDetected: [] as Array<{ id: string; name: string; loc: string; tick: number }>,
    chronicleRawEncIdLeaks: 0
  },
  features: {
    hostSteps: 0,
    dailyThoughtsSeen: 0,
    travelNotesSeen: 0,
    lettersOpened: 0,
    reunionsSeen: 0,
    scarceBids: 0,
    scarceWins: 0,
    bondsChecked: 0,
    chronicleChecked: 0,
    factTracesOk: 0,
    factTracesFail: 0,
    summaryAcks: 0,
    pendingRewardsClaimed: 0,
    aspirationsSwitched: 0,
    policyToggles: 0
  },
  progressiveWorld: {
    activeStyleId: '',
    modulesCount: 0,
    modulesEnabledAi: [] as string[],
    manualGaugeTicksObserved: 0,
    manualWorldEventTriggered: 0,
    maxGaugeSeen: 0,
    worldShiftProposalsSeen: 0,
    worldShiftRedlineVerified: 0,
    worldShiftResolved: 0,
    worldShiftSamples: [] as string[],
    traitsChecked: 0,
    traitsForgeAttempts: 0,
    traitsAiUpgraded: 0,
    innateTraitName: '',
    acquiredTraitsObserved: [] as string[],
    innateDismissRejectedOk: false,
    townGazettesObserved: [] as string[],
    townGazetteRefreshes: 0,
    townGazetteAiUpgraded: 0,
    sectAffairsObserved: [] as string[],
    sectAffairRefreshes: 0,
    sectAffairAiUpgraded: 0,
    dynamicSectsDiscovered: 0,
    dynamicSectsForgeAttempts: 0,
    dynamicSectsAiUpgraded: 0,
    dynamicSectVisitsOk: 0,
    dynamicSectActionsTried: [] as string[],
    dynamicSectAntiFarmRejectedOk: false,
    dynamicNpcDossiersObserved: [] as Array<{ npcId: string; npcName: string; source: string; appearance: string; obsession: string }>,
    globalAlertsSeen: 0,
    globalAlertSamples: [] as string[],
    scarceOpenSeen: 0,
    hallucinationScanned: 0,
    hallucinationLeaks: [] as Array<{ category: string; match: string; sample: string }>
  },
  ai: {
    startCalls: 0, endCalls: 0, startFallback: 0, endFallback: 0,
    startInTok: 0, endInTok: 0, startOutTok: 0, endOutTok: 0
  },
  milestones,
  checkpoints: [] as Array<Record<string, unknown>>,
  anomaliesTotal: 0,
  anomalies: [] as Array<{ at: string; kind: string; detail: string }>
};

function bump(k: string): void { stats.actions[k] = (stats.actions[k] ?? 0) + 1; }
function recordAnomaly(kind: string, detail: string): void {
  stats.anomaliesTotal++;
  if (stats.anomalies.length < MAX_ANOMALY_SAMPLES) {
    stats.anomalies.push({ at: new Date().toISOString(), kind, detail });
  }
  log('WARN', `ANOMALY:${kind} ${detail}`);
}
function scanHallucination(category: string, text: string): void {
  const clean = text.trim();
  if (!clean) return;
  stats.progressiveWorld.hallucinationScanned++;
  const m = clean.match(HALLUCINATION_SCAN_RE);
  if (m) {
    const sample = clean.slice(0, 120);
    stats.progressiveWorld.hallucinationLeaks.push({ category, match: m[0], sample });
    recordAnomaly('hallucination_leak', `[${category}] 命中破壁/幻觉词「${m[0]}」: ${sample}`);
  }
}
function markMilestone(key: string, detail?: string): void {
  if (milestones[key]) return;
  milestones[key] = {
    reachedAt: new Date().toISOString(),
    step: stepNo,
    day: stats.endWorld.day,
    tick: stats.endWorld.tick,
    ...(detail ? { detail } : {})
  };
  log('MILESTONE', `达成里程碑 [${key}]${detail ? '：' + detail : ''}`, { step: stepNo, world: stats.endWorld });
}
function sleep(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
function randomGap(): number { return MIN_GAP_MS + Math.floor(Math.random() * Math.max(1, MAX_GAP_MS - MIN_GAP_MS)); }
function npcKindOf(id: string): 'static' | 'transient' | 'encounter' {
  if (id.startsWith('enc_')) return 'encounter';
  if (id.startsWith('t_')) return 'transient';
  return 'static';
}

let token = '';
async function api(
  method: 'GET' | 'POST' | 'PATCH',
  endpoint: string,
  body?: Record<string, unknown>,
  opts?: { allowStatuses?: number[] }
): Promise<{ ok: boolean; status: number; ms: number; data: Rec; error?: string }> {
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
    if (stats.http.latenciesMs.length < 25000) stats.http.latenciesMs.push(ms);
    windowLatenciesMs.push(ms);
    let data: Rec = {};
    try { data = rec(await res.json()); } catch { /* ignore */ }
    const expected = opts?.allowStatuses?.includes(res.status) === true;
    if (res.ok || expected) stats.http.ok++;
    else if (res.status >= 500) {
      stats.http.fail5xx++;
      recordAnomaly('http_5xx', `${method} ${endpoint} -> ${res.status} (${ms}ms) ${str(data.error)}`);
    } else {
      stats.http.fail4xx++;
      recordAnomaly('http_4xx', `${method} ${endpoint} -> ${res.status} (${ms}ms) ${str(data.error)}`);
    }
    if (ms > 15000) {
      stats.http.slowCount++;
      recordAnomaly('slow_request', `${method} ${endpoint} took ${ms}ms`);
    }
    if (endpoint === '/action' && res.ok) {
      const wg = rec(data.worldEngineGauge);
      if (Object.keys(wg).length > 0) {
        stats.progressiveWorld.manualGaugeTicksObserved++;
        const g = num(wg.gauge);
        if (g > stats.progressiveWorld.maxGaugeSeen) stats.progressiveWorld.maxGaugeSeen = g;
      }
      if (data.worldEventTriggered === true) {
        stats.progressiveWorld.manualWorldEventTriggered++;
        markMilestone('manual_world_event_triggered', `手动动作触发后台 V2 奇遇 (gauge=${num(wg.gauge)}/${num(wg.threshold)})`);
        log('WORLD', `手动动作满机缘触发后台 V2 奇遇！`, { gauge: wg });
      }
    }
    return { ok: res.ok, status: res.status, ms, data, error: str(data.error) || undefined };
  } catch (e) {
    const ms = Date.now() - t0;
    stats.http.networkErr++;
    const msg = e instanceof Error ? e.message : String(e);
    recordAnomaly('network_error', `${method} ${endpoint} (${ms}ms): ${msg}`);
    return { ok: false, status: 0, ms, data: {}, error: msg };
  }
}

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

let lastEventId = 0;
let lastHostLogCount = 0;
let stepNo = 0;
let limubaiSearchIdx = 0;
let stopRequested = false;
let lastBattleWasGolem = false;
let inCombatLastStep = false;
let lastBattleFoe = '';
let sectTourIdx = 0;
let spokeToWangForStage1 = false;
let caseReportedLocally = false;
let shopBuyBackoffUntilStep = 0;
const LIMUBAI_SPOTS = ['pomeao', 'jiushi', 'zhenzhong', 'shanxia'] as const;

process.on('SIGINT', () => { stopRequested = true; log('INFO', '收到 SIGINT，正在收尾落盘...'); });
process.on('SIGTERM', () => { stopRequested = true; log('INFO', '收到 SIGTERM，正在收尾落盘...'); });

function observeSnapshot(snap: Rec): {
  loc: string; locName: string; tick: number; day: number; hour: number;
  npcs: Rec[]; doors: Rec[]; foes: Rec[]; exits: Rec;
} {
  const here = rec(snap.here);
  const player = rec(snap.player);
  const w = rec(snap.world);
  const loc = str(here.loc, str(player.loc));
  const locName = str(here.name, loc);
  const tick = num(w.tick);
  const day = num(w.day);
  const hour = num(w.hour);
  const npcs = arr(snap.npcs).map(rec);
  const doors = arr(snap.doors).map(rec);
  const foes = arr(snap.foes).map(rec);
  const exits = rec(snap.exits);

  // 更新角色年龄、境界、宗门追踪（服务端字段为 player.age / player.sectView）
  const ageView = rec(player.age);
  if (num(ageView.ageYears) > 0) {
    if (!stats.startAge) stats.startAge = num(ageView.ageYears);
    stats.endAge = num(ageView.ageYears);
  }
  const realm = num(player.realm);
  stats.endRealm = Math.max(stats.endRealm, realm);
  if (str(player.realmName)) stats.endRealmName = str(player.realmName);
  const sect = rec(player.sectView);
  if (sect.joined === true || sect.member === true || str(sect.rankName) || str(sect.rank)) {
    stats.inSect = true;
    stats.sect.joinedSect = true;
    stats.sectName = str(sect.sectName, str(sect.name, '青云宗'));
    markMilestone('joined_sect', `${stats.sectName} · ${str(sect.rankName, str(sect.rank, '外门弟子'))}`);
  }
  if (loc.startsWith('sect_') || loc.startsWith('qingyun_')) {
    if (!stats.sect.sectLocationsVisited.includes(locName)) {
      stats.sect.sectLocationsVisited.push(locName);
    }
  }

  // 动态补充地图邻接（支持宗门内部与章节地图）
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

  for (const n of npcs) {
    const id = str(n.id);
    if (!id) continue;
    const kind = npcKindOf(id);
    const name = str(n.name, id);
    const doing = str(n.dailyActivity) || str(n.activity);
    const recent = str(n.recent);
    const realmName = str(n.realmName);
    const ageLabel = str(rec(n.ageView).ageLabel);

    let obs = npcMap.get(id);
    if (!obs) {
      obs = {
        id, kind, name, locsSeen: [locName], activitiesSeen: [], recentSeen: [],
        realmName, ageLabel, firstSeenTick: tick, lastSeenTick: tick, timesSeen: 1
      };
      npcMap.set(id, obs);
      log('NPC', `首次遇见 [${kind}] ${name} (${id}) @ ${locName}`, {
        doing: doing || undefined, realm: realmName || undefined, age: ageLabel || undefined
      });
      if (kind === 'encounter') {
        stats.encounters.materializedDetected.push({ id, name, loc: locName, tick });
        markMilestone('encounter_npc_materialized', `${name} (${id}) @ ${locName}`);
      }
    } else {
      obs.timesSeen++;
      obs.lastSeenTick = tick;
      if (name && obs.name !== name) obs.name = name;
      if (realmName) obs.realmName = realmName;
      if (!obs.locsSeen.includes(locName)) {
        obs.locsSeen.push(locName);
        log('NPC', `位移观测: ${obs.name} (${id}) 现身 ${locName}`, { locs: obs.locsSeen });
      }
    }

    if (doing && !obs.activitiesSeen.includes(doing)) {
      obs.activitiesSeen.push(doing);
      if (!seenActivities.has(`${id}:${doing}`)) {
        seenActivities.add(`${id}:${doing}`);
        const sample = `[第${day}日 ${hour}时 · ${locName}] ${obs.name}：${doing}`;
        if (stats.livingWorld.randomActivitySamples.length < 50) {
          stats.livingWorld.randomActivitySamples.push(sample);
        }
        log('LIVE', `活计更新 ${sample}`);
      }
    }
    if (recent && !obs.recentSeen.includes(recent)) {
      obs.recentSeen.push(recent);
      log('LIVE', `近况观测 ${obs.name}：${recent}`);
    }
  }

  if (doors.length > 0) {
    stats.livingWorld.doorsSeenCount += doors.length;
  }

  return { loc, locName, tick, day, hour, npcs, doors, foes, exits };
}

async function pollEventsAndRumors(): Promise<void> {
  const evRes = await api('GET', `/events?since=${lastEventId}`);
  if (evRes.ok) {
    for (const ev of arr(evRes.data.events).map(rec)) {
      const id = num(ev.id);
      if (id > lastEventId) lastEventId = id;
      if (id && seenEventIds.has(id)) continue;
      if (id) seenEventIds.add(id);
      const text = str(ev.text);
      const aud = str(ev.audience);
      if (!text) continue;
      if (aud === 'scene' && /寒暄|互换|打听起|拌了两句嘴|歇脚茶|拆了两招|印证起吐纳/.test(text)) {
        stats.livingWorld.sceneLifeEventsObserved++;
        if (stats.livingWorld.pairInteractionSamples.length < 30) stats.livingWorld.pairInteractionSamples.push(text);
        log('LIVE', `双人互动 #${id}：${text}`);
      } else if (aud === 'scene' && /在.*(?:卸下门板|添了|账本|热茶|行囊|泥印|静坐|擦过|灵机|药囊|归云|暗处)/.test(text)) {
        stats.livingWorld.sceneLifeEventsObserved++;
      }
    }
  }
  const rumRes = await api('GET', '/rumors');
  if (rumRes.ok) {
    for (const r of arr(rumRes.data.rumors).map(rec)) {
      const text = str(r.text);
      if (!text || seenRumors.has(text)) continue;
      seenRumors.add(text);
      stats.livingWorld.rumorsObserved++;
      log('LIVE', `天下风闻：${text}`);
    }
  }
}

async function stepMoveToward(currentLoc: string, targetLoc: string, reason: string): Promise<boolean> {
  const dir = bfsFirstDir(currentLoc, targetLoc);
  if (!dir) return false;
  const r = await api('POST', '/action', { type: 'move', dir });
  bump('move');
  log('ACT', `赶路 ${currentLoc} -(${dir})-> 目标 ${targetLoc}（${reason}）`, { ok: r.ok });
  return r.ok;
}

function chooseBestV2Choice(pending: Rec): { id: string; mode: 'asp' | 'positive' | 'world_shift' | 'other'; label: string } {
  const asp = rec(pending.aspirationChoice);
  const proposal = Object.keys(rec(pending.proposal)).length ? rec(pending.proposal) : pending;
  const choices = arr(proposal.choices).map(rec);
  // 若该奇遇含 world_shift 选项，优先体验至少前 3 次以实测宏观世局牵动闭环
  const shiftChoice = choices.find(c => arr(c.effects).map(rec).some(e => str(e.type) === 'world_shift'));
  if (shiftChoice && str(shiftChoice.id) && stats.progressiveWorld.worldShiftResolved < 3) {
    return { id: str(shiftChoice.id), mode: 'world_shift', label: str(shiftChoice.label) };
  }
  const hasArchetype = arr(proposal.involved_npcs).map(rec).some(n => str(n.kind) === 'archetype')
    || arr(pending.involvedPeople).some(x => /游方散修|行脚游商|采药客|受伤修士|邪修|山贼|宗门使者/.test(str(x)));

  if (hasArchetype) {
    const social = choices.find(c => ['help', 'talk', 'trade', 'bargain'].includes(str(c.intent_tag))
      && !arr(c.effects).map(rec).some(e => str(e.type) === 'retreat'));
    if (social && str(social.id)) return { id: str(social.id), mode: 'positive', label: str(social.label) };
  }
  if (str(asp.id) === 'ASP' && stats.encounters.v2ProposalsSeen % 2 === 1) {
    return { id: 'ASP', mode: 'asp', label: str(asp.label, '志向解法') };
  }
  const nonRetreat = choices.find(c => !arr(c.effects).map(rec).some(e => str(e.type) === 'retreat')) ?? choices[0];
  return { id: str(nonRetreat?.id, 'A'), mode: 'other', label: str(nonRetreat?.label) };
}

async function inspectAndForgeTraits(triggerLabel: string): Promise<void> {
  const r = await api('GET', '/host/traits');
  if (!r.ok || !r.data.ok) return;
  stats.progressiveWorld.traitsChecked++;
  const traits = arr(r.data.traits).map(rec);
  for (const t of traits) {
    const tid = str(t.traitId);
    const kind = str(t.kind);
    const name = str(t.name);
    scanHallucination('trait', `${name} ${str(t.summary)} ${str(t.foreshadow)}`);
    if (kind === 'innate') {
      stats.progressiveWorld.innateTraitName = name;
      if (!innateDismissGuardVerified && tid) {
        innateDismissGuardVerified = true;
        const dm = await api('POST', '/host/traits/dismiss', { traitId: tid }, { allowStatuses: [400] });
        if (dm.status === 400 && str(dm.data.error) === 'cannot_dismiss_innate') {
          stats.progressiveWorld.innateDismissRejectedOk = true;
          log('WORLD', `先天命格不可遗忘守卫校验通过（${name}）`);
        } else {
          recordAnomaly('innate_dismiss_guard_failed', `status=${dm.status} err=${str(dm.data.error)}`);
        }
      }
    } else if (name && !stats.progressiveWorld.acquiredTraitsObserved.includes(name)) {
      stats.progressiveWorld.acquiredTraitsObserved.push(name);
      markMilestone(`acquired_trait_${kind}`, `${str(t.kindLabel)}「${name}」`);
      log('WORLD', `获得后天词条 [${str(t.kindLabel)}]「${name}」：${str(t.summary)}`, { source: str(t.source), trigger: triggerLabel });
    }
    // 对尚未润色的词条调一次 /host/traits/forge
    if (tid && str(t.source) !== 'ai' && !forgedTraitIds.has(tid)) {
      forgedTraitIds.add(tid);
      stats.progressiveWorld.traitsForgeAttempts++;
      const fr = await api('POST', '/host/traits/forge', { traitId: tid });
      const forged = rec(fr.data.trait);
      if (fr.ok && fr.data.upgraded === true) {
        stats.progressiveWorld.traitsAiUpgraded++;
        markMilestone('trait_ai_forged', `「${str(forged.name, name)}」`);
      }
      if (str(forged.name)) {
        if (kind === 'innate') stats.progressiveWorld.innateTraitName = str(forged.name);
        scanHallucination('trait_forged', `${str(forged.name)} ${str(forged.summary)} ${str(forged.foreshadow)}`);
      }
      log('WORLD', `特质润色(${triggerLabel}) ${tid} -> 「${str(forged.name, name)}」`, {
        ok: fr.ok, upgraded: fr.data.upgraded, reason: str(fr.data.reason) || undefined
      });
    }
  }
}

async function inspectTownGazette(loc: string, fromStatus: Rec): Promise<void> {
  const g = Object.keys(fromStatus).length ? fromStatus : rec((await api('GET', '/host/town-gazette')).data.gazette);
  const townId = str(g.townId);
  if (!townId) return;
  const cycleKey = `${townId}:${num(g.cycle)}`;
  const tag = `${str(g.townName)}·第${num(g.cycle)}期·${str(g.title)}(${str(g.source)})`;
  if (!stats.progressiveWorld.townGazettesObserved.some(x => x.startsWith(`${str(g.townName)}·第${num(g.cycle)}期`))) {
    stats.progressiveWorld.townGazettesObserved.push(tag);
    markMilestone('town_gazette_observed', tag);
  }
  scanHallucination('town_gazette', `${str(g.title)} ${str(g.sketch)} ${arr(g.rumors).map(x => str(x)).join(' ')}`);
  if (!refreshedTownCycles.has(cycleKey)) {
    refreshedTownCycles.add(cycleKey);
    stats.progressiveWorld.townGazetteRefreshes++;
    const rr = await api('POST', '/host/town-gazette/refresh', {});
    const ng = rec(rr.data.gazette);
    if (rr.ok && rr.data.upgraded === true) {
      stats.progressiveWorld.townGazetteAiUpgraded++;
      markMilestone('town_gazette_ai_upgraded', `${str(ng.townName)}「${str(ng.title)}」`);
    }
    if (str(ng.title)) {
      scanHallucination('town_gazette_refresh', `${str(ng.title)} ${str(ng.sketch)} ${arr(ng.rumors).map(x => str(x)).join(' ')}`);
    }
    log('WORLD', `城镇气象志刷新 @ ${loc} -> 「${str(ng.title, str(g.title))}」`, {
      ok: rr.ok, upgraded: rr.data.upgraded, mods: str(ng.modsSummary, str(g.modsSummary)), reason: str(rr.data.reason) || undefined
    });
  }
}

async function inspectSectAffair(loc: string, fromStatus: Rec): Promise<void> {
  const a = Object.keys(fromStatus).length ? fromStatus : rec((await api('GET', '/host/sect-affair')).data.affair);
  const sectId = str(a.sectId);
  if (!sectId) return;
  const cycleKey = `${sectId}:${num(a.cycle)}`;
  const tag = `${str(a.sectName)}·第${num(a.cycle)}期·${str(a.title)}(${str(a.source)})`;
  if (!stats.progressiveWorld.sectAffairsObserved.some(x => x.startsWith(`${str(a.sectName)}·第${num(a.cycle)}期`))) {
    stats.progressiveWorld.sectAffairsObserved.push(tag);
    markMilestone('sect_affair_observed', tag);
  }
  scanHallucination('sect_affair', `${str(a.title)} ${str(a.notice)} ${arr(a.rumors).map(x => str(x)).join(' ')}`);
  if (!refreshedSectAffairCycles.has(cycleKey)) {
    refreshedSectAffairCycles.add(cycleKey);
    stats.progressiveWorld.sectAffairRefreshes++;
    const rr = await api('POST', '/host/sect-affair/refresh', {});
    const na = rec(rr.data.affair);
    if (rr.ok && rr.data.upgraded === true) {
      stats.progressiveWorld.sectAffairAiUpgraded++;
      markMilestone('sect_affair_ai_upgraded', `${str(na.sectName)}「${str(na.title)}」`);
    }
    if (str(na.title)) {
      scanHallucination('sect_affair_refresh', `${str(na.title)} ${str(na.notice)} ${arr(na.rumors).map(x => str(x)).join(' ')}`);
    }
    log('SECT', `核心宗门风波刷新 @ ${loc} -> 「${str(na.title, str(a.title))}」`, {
      ok: rr.ok, upgraded: rr.data.upgraded, mods: str(na.modsSummary, str(a.modsSummary)), reason: str(rr.data.reason) || undefined
    });
  }
}

async function inspectAndForgeDynamicSects(): Promise<void> {
  const r = await api('GET', '/host/dynamic-sects');
  if (!r.ok || !r.data.ok) return;
  const sects = arr(r.data.sects).map(rec);
  cachedDynamicSects = sects;
  stats.progressiveWorld.dynamicSectsDiscovered = sects.length;
  for (const s of sects) {
    const sid = str(s.sectId);
    scanHallucination('dynamic_sect', `${str(s.name)} ${str(s.creed)} ${str(s.intro)} ${str(s.leaderName)} ${str(s.signatureArt)}`);
    if (sid && str(s.source) !== 'ai' && !forgedDynamicSectIds.has(sid)) {
      forgedDynamicSectIds.add(sid);
      stats.progressiveWorld.dynamicSectsForgeAttempts++;
      const fr = await api('POST', '/host/dynamic-sects/forge', { sectId: sid });
      const ns = rec(fr.data.sect);
      if (fr.ok && fr.data.upgraded === true) {
        stats.progressiveWorld.dynamicSectsAiUpgraded++;
        markMilestone('dynamic_sect_ai_forged', `「${str(ns.name, str(s.name))}」@ ${str(ns.anchorLocName, str(s.anchorLocName))}`);
      }
      if (str(ns.name)) {
        scanHallucination('dynamic_sect_forged', `${str(ns.name)} ${str(ns.creed)} ${str(ns.intro)} ${str(ns.leaderName)} ${str(ns.signatureArt)}`);
      }
      log('WORLD', `江湖小宗铸造 ${sid} -> 「${str(ns.name, str(s.name))}」(${str(s.anchorLocName)})`, {
        ok: fr.ok, upgraded: fr.data.upgraded, reason: str(fr.data.reason) || undefined
      });
      break; // 单步最多铸造 1 座，控制节奏与预算
    }
  }
}

async function tryVisitLocalDynamicSect(localSect: Rec, day: number, realm: number): Promise<boolean> {
  const sectId = str(localSect.sectId);
  if (!sectId) return false;
  const minRealm = num(localSect.minRealm);
  const rel = rec(localSect.relation);
  const dayKey = `${sectId}:${day}`;
  if (realm < minRealm || rel.canVisitToday !== true || visitedDynamicSectDays.has(dayKey)) return false;
  visitedDynamicSectDays.add(dayKey);
  const action = DYNAMIC_SECT_ACTIONS[dynamicSectVisitCycleIdx % DYNAMIC_SECT_ACTIONS.length]!;
  dynamicSectVisitCycleIdx++;
  const r = await api('POST', '/host/dynamic-sects/visit', { sectId, action });
  bump('dynamic_sect_' + action);
  if (r.ok && r.data.ok) {
    stats.progressiveWorld.dynamicSectVisitsOk++;
    if (!seenDynamicSectVisitActions.has(action)) {
      seenDynamicSectVisitActions.add(action);
      stats.progressiveWorld.dynamicSectActionsTried.push(action);
    }
    scanHallucination('dynamic_sect_visit', str(r.data.text));
    markMilestone(`dynamic_sect_${action}`, `${str(localSect.name)} (${action})`);
    log('WORLD', `拜访江湖小宗「${str(localSect.name)}」(${action}) -> ${str(r.data.text)}`, {
      standing: num(rec(r.data.relation).standing), band: str(rec(r.data.relation).band)
    });
    // 首次成功拜访后顺手测一次同日重复拜访防刷限制（预期 400 visited_today）
    if (!dynamicSectAntiFarmVerified) {
      dynamicSectAntiFarmVerified = true;
      const dup = await api('POST', '/host/dynamic-sects/visit', { sectId, action: 'visit' }, { allowStatuses: [400] });
      if (dup.status === 400 && str(dup.data.error) === 'visited_today') {
        stats.progressiveWorld.dynamicSectAntiFarmRejectedOk = true;
        log('WORLD', `江湖小宗同日重复拜访防刷校验通过（${str(localSect.name)}）`);
      } else {
        recordAnomaly('dynamic_sect_antifarm_failed', `status=${dup.status} err=${str(dup.data.error)}`);
      }
    }
    return true;
  }
  return false;
}

function findItemCount(player: Rec, itemName: string): number {
  const items = arr(player.items).map(rec);
  return items.filter(it => str(it.name) === itemName).reduce((sum, it) => sum + num(it.n, 1), 0);
}

async function buyFromMerchant(
  obsNpcs: Rec[],
  merchantId: string,
  itemName: string,
  bumpKey: string,
  logText: string
): Promise<boolean> {
  const npc = obsNpcs.find(n => str(n.id) === merchantId);
  if (!npc) return false;
  const shop = rec(npc.shop);
  const hasRevision = typeof shop.tradeRevision === 'number' && Number.isSafeInteger(shop.tradeRevision);
  const goods = arr(shop.goods).map(rec);
  if (goods.length > 0 && !goods.some(g => str(g.name) === itemName)) return false;
  const payload: Record<string, unknown> = {
    type: 'buy',
    name: itemName,
    id: merchantId,
    ...(hasRevision ? { tradeRevision: shop.tradeRevision } : {})
  };
  const r = await api('POST', '/action', payload);
  bump(bumpKey);
  if (r.ok) {
    stats.cultivation.shopBuys++;
    log('CULT', `${logText}（${itemName}）`, { ok: true, tradeRevision: shop.tradeRevision });
    return true;
  }
  shopBuyBackoffUntilStep = stepNo + 6;
  log('WARN', `${logText}未成功（${str(r.data.error, r.error ?? String(r.status))}），退避 6 步避免卡死`);
  return false;
}

function findUnEquippedGear(player: Rec): string | null {
  const equipables = arr(player.equipables).map(rec);
  const equip = rec(player.equip);
  const weapon = str(equip.weapon);
  const armor = str(equip.armor);
  // 若拿到比粗铁剑更好的宗门入门剑/精铁剑，主动换装
  const betterWeapon = equipables.find(e => str(e.slot) === 'weapon' && e.equipped !== true && (weapon === '' || weapon === '粗铁剑') && str(e.name) !== '粗铁剑');
  if (betterWeapon) return str(betterWeapon.name);
  const items = arr(player.items).map(rec);
  for (const it of items) {
    const name = str(it.name);
    if (!weapon && /剑|刀|棍|枪/.test(name)) return name;
    if (!armor && /甲|袍|衣/.test(name)) return name;
  }
  return null;
}

async function runOneStep(): Promise<void> {
  stepNo++;
  stats.steps = stepNo;
  const stRes = await api('GET', '/host/status');
  if (!stRes.ok || !stRes.data.ok) {
    recordAnomaly('status_failed', `step=${stepNo} err=${stRes.error ?? stRes.status}`);
    return;
  }

  const st = stRes.data;
  const snap = rec(st.snapshot);
  const player = rec(snap.player);
  const engine = rec(st.worldEngine);
  const obs = observeSnapshot(snap);
  if (obs.day > 0 && obs.day !== lastObservedDay) {
    lastObservedDay = obs.day;
    knockedDoorsTonight.clear();
  }
  stats.endWorld = { day: obs.day, hour: obs.hour, tick: obs.tick };

  // 检测上一轮战斗是否刚结束并获胜（试炼石傀为非致死试炼，以主线推进到 qiuxian >= 9 为真正胜出判据）
  const battle = rec(snap.battle);
  const inBattle = Object.keys(battle).length > 0;
  const curQiuxian = num(rec(player.quests).qiuxian);
  if (inCombatLastStep && !inBattle) {
    const hp = num(player.hp, 1);
    if (lastBattleWasGolem) {
      if (curQiuxian >= 9) {
        stats.combat.trialGolemWon = true;
        markMilestone('trial_golem_won', '击败青云试炼石傀');
        log('COMBAT', `试炼石傀战胜！剩余气血=${hp}/${num(player.hpMax)}`);
      } else {
        log('COMBAT', `试炼石傀未胜（非致死收手）剩余气血=${hp}/${num(player.hpMax)}，待整备再战`);
      }
    } else if (hp > 0 && lastBattleFoe) {
      stats.combat.wildFightsWon++;
      markMilestone('first_wild_combat_won', `击败 ${lastBattleFoe}`);
      log('COMBAT', `野外战斗胜出 对手=${lastBattleFoe} 剩余气血=${hp}/${num(player.hpMax)}`);
    }
    inCombatLastStep = false;
    lastBattleWasGolem = false;
    lastBattleFoe = '';
  }

  // 记录托管起心动念与途中手记（并做防幻觉扫描）
  const hostLogs = arr(st.logs).map(rec);
  if (hostLogs.length > lastHostLogCount) {
    for (const entry of hostLogs.slice(lastHostLogCount)) {
      const kind = str(entry.kind);
      const txt = str(entry.text);
      if (kind === 'thought') {
        stats.features.dailyThoughtsSeen++;
        scanHallucination('host_thought', txt);
        log('ACT', `托管起心动念：${txt}`);
      } else if (kind === 'note') {
        stats.features.travelNotesSeen++;
        scanHallucination('host_note', txt);
        log('ACT', `托管途中手记：${txt}`);
      }
    }
    lastHostLogCount = hostLogs.length;
  }

  // 若后台正在拟制手动触发的 V2 奇遇，稍候片刻再刷新一次状态，避免错过提案
  if (!str(rec(st.pendingFree).event_id) && str(st.activity) === 'ai_proposal') {
    await sleep(3500);
    const retrySt = await api('GET', '/host/status');
    if (retrySt.ok && str(rec(retrySt.data.pendingFree).event_id)) {
      st.pendingFree = retrySt.data.pendingFree;
      st.confirmReason = retrySt.data.confirmReason;
    }
  }

  // 检测重逢记录
  for (const e of arr(engine.chronicle).map(rec)) {
    if (e.event_type === 'reunion' && !seenReunions.has(str(e.id))) {
      seenReunions.add(str(e.id));
      stats.features.reunionsSeen++;
      markMilestone('reunion_recorded', str(e.title));
    }
  }

  if (stepNo % 4 === 1) await pollEventsAndRumors();

  // =============== A. 紧急断点：战斗 / 奇遇 / 选择卡 / 待领 / 来信 ===============
  if (inBattle) {
    inCombatLastStep = true;
    const foeName = str(rec(battle.foe).name, lastBattleFoe);
    if (foeName) lastBattleFoe = foeName;
    if (/石傀/.test(foeName)) lastBattleWasGolem = true;
    const hp = num(player.hp, 100);
    const hpMax = Math.max(1, num(player.hpMax, 100));
    const opts = arr(battle.options).map(rec).filter(o => o.ok !== false);

    // 血量偏低时优先吃疗伤丹，若无丹药且打普通野物则撤退保命
    const healOpt = opts.find(o => /疗伤丹|回血/.test(str(o.name)) || str(rec(o.action).name) === 'item');
    const skillOpt = opts.find(o => str(rec(o.action).name) === 'skill' && num(player.mp) >= 6);
    const atkOpt = opts.find(o => str(rec(o.action).name) === 'attack') ?? opts[0];
    const fleeOpt = opts.find(o => str(rec(o.action).name) === 'flee');

    let chosen = atkOpt;
    if (hp / hpMax < 0.45 && healOpt) {
      chosen = healOpt;
      stats.combat.potionsUsedInCombat++;
    } else if (hp / hpMax < 0.25 && !lastBattleWasGolem && fleeOpt) {
      chosen = fleeOpt;
      stats.combat.flees++;
    } else if (skillOpt && num(battle.turn) % 2 === 0) {
      chosen = skillOpt;
    }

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
      bump('battle_cmd_' + name);
      stats.combat.battleTurns++;
      log('COMBAT', `回合 #${num(battle.turn)} 对战 ${foeName} 出招「${str(chosen.name)}」 hp=${hp}/${hpMax}`, { ok: r.ok });
    }
    return;
  }

  // 待决 V2 奇遇
  const pendingFree = rec(st.pendingFree);
  if (str(pendingFree.event_id)) {
    stats.encounters.v2ProposalsSeen++;
    const evId = str(pendingFree.event_id);
    const prop = Object.keys(rec(pendingFree.proposal)).length ? rec(pendingFree.proposal) : pendingFree;
    const title = str(prop.title);
    scanHallucination('v2_proposal', `${title} ${str(prop.narrative)}`);
    const hasWorldShift = arr(prop.choices).map(rec).some(c => arr(c.effects).map(rec).some(e => str(e.type) === 'world_shift'));
    if (hasWorldShift) {
      stats.progressiveWorld.worldShiftProposalsSeen++;
      const confirmTxt = str(st.confirmReason);
      if (/世局|本人确认/.test(confirmTxt)) stats.progressiveWorld.worldShiftRedlineVerified++;
      markMilestone('world_shift_proposal_seen', `「${title}」(${confirmTxt || '已触发世局红线'})`);
      log('WORLD', `观测到含 world_shift 的 V2 奇遇「${title}」`, { confirmReason: confirmTxt || undefined });
    }
    // 每第 7 次奇遇测试一次主动放弃留档（跳过含原型人物或 world_shift 的卡，优先测活人落户与世局牵动）
    const hasArch = arr(pendingFree.involvedPeople).some(x => /游方散修|行脚游商|采药客|受伤修士|邪修|山贼|宗门使者/.test(str(x)));
    if (!hasArch && !hasWorldShift && stats.encounters.v2ProposalsSeen % 7 === 0) {
      const d = await api('POST', '/host/free-encounter/discard', { event_id: evId });
      bump('v2_discard');
      if (d.ok && d.data.ok) stats.encounters.v2Discarded++;
      log('ENC', `主动放弃 V2 奇遇「${title}」留档`, { ok: d.ok && d.data.ok === true });
      return;
    }
    const pick = chooseBestV2Choice(pendingFree);
    const r = await api('POST', '/free-encounter/resolve', { choiceId: pick.id, event_id: evId });
    const ok = r.ok && r.data.ok === true;
    bump('v2_resolve_' + pick.mode);
    if (!ok) {
      recordAnomaly('v2_resolve_failed', `title=${title} choice=${pick.id} err=${str(r.data.error, r.error ?? '')}`);
      await api('POST', '/host/free-encounter/discard', { event_id: evId });
    } else {
      if (pick.mode === 'positive') stats.encounters.v2ResolvedPositive++;
      else if (pick.mode === 'asp') stats.encounters.v2ResolvedAsp++;
      else if (pick.mode === 'world_shift') {
        stats.encounters.v2ResolvedPositive++;
        const ws = rec(rec(r.data.applied).worldShift);
        stats.progressiveWorld.worldShiftResolved++;
        const sample = `「${title}」-> ${str(ws.name, str(ws.key, '世局微澜'))} (${num(ws.delta)}) | ${str(r.data.ruleText).slice(0, 80)}`;
        if (stats.progressiveWorld.worldShiftSamples.length < 15) stats.progressiveWorld.worldShiftSamples.push(sample);
        markMilestone('world_shift_resolved', sample.slice(0, 80));
        log('WORLD', `世局牵动结算成功：${sample}`);
      } else stats.encounters.v2ResolvedOther++;
      scanHallucination('v2_result', `${str(r.data.narrative)} ${str(r.data.ruleText)}`);
      markMilestone('first_v2_resolved', `「${title}」选 ${pick.id}`);
    }
    log('ENC', `拍板 V2 奇遇「${title}」选 ${pick.id}（${pick.label}）`, {
      ok, aiUsed: r.data.aiUsed, ms: r.ms, ruleText: str(r.data.ruleText).slice(0, 120)
    });
    const afterSt = await api('GET', '/host/status');
    if (afterSt.ok) observeSnapshot(rec(afterSt.data.snapshot));
    return;
  }

  // 固定奇遇
  const fixedEnc = rec(snap.encounter);
  if (Object.keys(fixedEnc).length > 0) {
    const choices = arr(fixedEnc.choices).map(rec);
    const idx = choices.length ? String(num(choices[0]?.index, 0)) : '0';
    const r = await api('POST', '/action', { type: 'encounter', id: idx });
    bump('fixed_encounter');
    stats.encounters.fixedEncountersHandled++;
    log('ENC', `处理固定奇遇「${str(fixedEnc.title)}」`, { choiceIndex: idx, ok: r.ok });
    return;
  }

  // 选择卡（offer）
  const offer = rec(snap.offer);
  if (Object.keys(offer).length > 0) {
    const r = await api('POST', '/action', { type: 'offer', id: '0' });
    bump('offer');
    stats.encounters.offersHandled++;
    log('ENC', `响应选择卡「${str(offer.title, '对话抉择')}」`, { ok: r.ok });
    return;
  }

  // 待领战利品
  const pendingRewards = arr(st.pendingRewards).map(rec);
  if (pendingRewards.length > 0) {
    const rewardId = num(pendingRewards[0]!.id);
    if (rewardId > 0) {
      const r = await api('POST', '/pending-rewards/claim', { id: rewardId });
      bump('claim_reward');
      if (r.ok && r.data.ok) stats.features.pendingRewardsClaimed++;
      log('ACT', `领取待领奖励 #${rewardId} ${str(pendingRewards[0]!.itemName)}`, { ok: r.ok && r.data.ok === true });
      return;
    }
  }

  // 未拆信件
  const sealed = arr(engine.chronicle).map(rec).find(c => str(c.kind) === 'letter' && num(c.opened) === 0);
  if (sealed && str(sealed.id)) {
    const r = await api('POST', '/host/letter/open', { id: str(sealed.id) });
    bump('open_letter');
    if (r.ok && r.data.ok) {
      stats.features.lettersOpened++;
      scanHallucination('letter', `${str(sealed.title)} ${str(sealed.body)}`);
      markMilestone('first_letter_opened', str(sealed.title));
    }
    log('ACT', `拆开故人来信「${str(sealed.title)}」`, { ok: r.ok && r.data.ok === true });
    return;
  }

  // =============== B. 伤势/精力照护 & 装备自动穿戴 ===============
  const hp = num(player.hp, 100);
  const hpMax = Math.max(1, num(player.hpMax, 100));
  const energy = num(player.energy, 10);
  if (hp < hpMax * 0.65 || energy <= 2) {
    if (hp < hpMax * 0.65 && findItemCount(player, '疗伤丹') > 0) {
      const r = await api('POST', '/action', { type: 'use', name: '疗伤丹' });
      bump('use_heal_pill');
      log('ACT', `服用疗伤丹回血 hp=${hp}/${hpMax}`, { ok: r.ok });
      return;
    }
    const r = await api('POST', '/action', { type: 'rest' });
    bump('rest');
    stats.cultivation.restCount++;
    log('ACT', `歇息回元 hp=${hp}/${hpMax} energy=${energy} @ ${obs.locName}`, { ok: r.ok });
    return;
  }

  const unEquipped = findUnEquippedGear(player);
  if (unEquipped) {
    const r = await api('POST', '/action', { type: 'equip', name: unEquipped });
    bump('equip');
    if (r.ok) stats.cultivation.equipsDone++;
    log('ACT', `穿戴装备「${unEquipped}」`, { ok: r.ok });
    return;
  }

  // =============== C. 活世界 NPC 专项观测：夜半叩门 + 追问「在忙什么」 ===============
  if (obs.doors.length > 0) {
    const d0 = obs.doors[0]!;
    const targetId = str(d0.npcId);
    const doorKey = `${obs.day}:${targetId}`;
    if (!knockedDoorsTonight.has(doorKey)) {
      knockedDoorsTonight.add(doorKey);
      const r = await api('POST', '/action', { type: 'talk', id: targetId });
      bump('knock_door');
      stats.livingWorld.doorsKnockedCount++;
      const evTexts = arr(r.data.events).map(e => str(rec(e).text)).filter(Boolean).slice(0, 2).join(' | ');
      if (stats.livingWorld.doorKnockSamples.length < 12) {
        stats.livingWorld.doorKnockSamples.push(`[第${obs.day}日 ${obs.hour}时] 叩门 ${targetId} -> ${evTexts}`);
      }
      markMilestone('night_door_knocked', `${targetId} @ ${obs.locName}`);
      log('LIVE', `夜半叩门 ${targetId} -> ${evTexts}`, { ok: r.ok });
      return;
    }
  }

  // 对尚未追问过的清醒活人（优先 enc_* / t_*，也覆盖普通 NPC）实测追问「道友近来在此地忙些什么？」
  const busyTarget = obs.npcs.find(n => {
    const id = str(n.id);
    return id && id !== 'limubai' && !askedBusyNpcs.has(id) && (id.startsWith('enc_') || id.startsWith('t_') || stepNo % 4 === 0);
  });
  if (busyTarget) {
    const id = str(busyTarget.id);
    const name = str(busyTarget.name, id);
    askedBusyNpcs.add(id);
    const r = await api('POST', '/action', { type: 'talk', id, text: '道友近来在此地忙些什么？' });
    bump('ask_npc_busy');
    stats.livingWorld.busyQuestionsAsked++;
    const reply = arr(r.data.events)
      .map(rec)
      .filter(e => str(e.t) === 'say' && str(e.speaker))
      .map(e => str(e.text))
      .join(' | ');
    const unclear = /这事我不清楚|不敢乱说/.test(reply);
    if (unclear) {
      stats.livingWorld.busyRepliesUnclearFallback++;
      recordAnomaly('npc_busy_unclear_reply', `${name}(${id}) 回了兜底句: ${reply}`);
    } else if (reply) {
      stats.livingWorld.busyRepliesGrounded++;
    }
    if (stats.livingWorld.busyReplySamples.length < 20) {
      stats.livingWorld.busyReplySamples.push(`[${npcKindOf(id)}] ${name} -> ${reply || '(无回复)'}`);
    }
    scanHallucination('npc_busy_reply', reply);
    log('NPC', `追问活计 [${npcKindOf(id)}] ${name} (${id}) -> ${reply}`, { ok: r.ok, unclear });
    return;
  }

  // =============== C2. 渐进随机世界在线巡检（气象志 / 宗门风波 / 江湖小宗当下拜访） ===============
  const localGazette = rec(st.townGazette);
  if (str(localGazette.townId)) {
    const gk = `${str(localGazette.townId)}:${num(localGazette.cycle)}`;
    if (!refreshedTownCycles.has(gk)) {
      await inspectTownGazette(obs.loc, localGazette);
      return;
    }
  }
  const localAffair = rec(st.sectAffair);
  if (str(localAffair.sectId)) {
    const ak = `${str(localAffair.sectId)}:${num(localAffair.cycle)}`;
    if (!refreshedSectAffairCycles.has(ak)) {
      await inspectSectAffair(obs.loc, localAffair);
      return;
    }
  }
  const localDynSect = rec(st.localDynamicSect);
  if (str(localDynSect.sectId)) {
    if (await tryVisitLocalDynamicSect(localDynSect, obs.day, num(player.realm))) return;
  }

  // =============== D. 周期性功能巡检（稀缺争锋 / 传记追溯 / 故人与宿敌 / 摘要 / 志向） ===============
  if (stepNo % 9 === 0) {
    const scRes = await api('GET', '/scarce-resources');
    const openItems = arr(scRes.data.items).map(rec).filter(it => it.status === 'open' && !it.myClaim);
    if (openItems.length > 0) stats.progressiveWorld.scarceOpenSeen++;
    const openHere = openItems.find(it => it.isAtLocation === true);
    if (openHere) {
      const bid = await api('POST', '/scarce-resources/bid', { resource_id: str(openHere.resourceId) });
      bump('scarce_bid');
      stats.features.scarceBids++;
      if (bid.ok && bid.data.ok && bid.data.status === 'won') stats.features.scarceWins++;
      markMilestone('scarce_resource_bid', `${str(openHere.title)} (${str(bid.data.status)})`);
      log('ACT', `稀缺争锋「${str(openHere.title)}」`, { status: bid.data.status, ok: bid.data.ok });
      return;
    }
    // 入宗漫游阶段若它处出现开放稀缺资源，主动赶往参与争锋（实测 4 日周期补给闭环）
    const openRemote = stats.inSect ? openItems.find(it => str(it.loc) && str(it.loc) !== obs.loc) : undefined;
    if (openRemote && await stepMoveToward(obs.loc, str(openRemote.loc), `前往稀缺机缘「${str(openRemote.title)}」@ ${str(openRemote.locName, str(openRemote.loc))}`)) {
      return;
    }
  }

  if (stepNo % 15 === 0) {
    const bRes = await api('GET', '/host/bonds');
    if (bRes.ok) {
      stats.features.bondsChecked++;
      const list = arr(bRes.data.bonds).map(rec);
      for (const b of list) {
        const nid = str(b.npcId);
        const dos = rec(b.dossier);
        if (nid.startsWith('enc_') && Object.keys(dos).length > 0) {
          scanHallucination('npc_dossier', `${str(b.npcName)} ${str(dos.appearance)} ${str(dos.speechStyle)} ${str(dos.backstory)} ${str(dos.obsession)}`);
          if (!stats.progressiveWorld.dynamicNpcDossiersObserved.some(d => d.npcId === nid)) {
            stats.progressiveWorld.dynamicNpcDossiersObserved.push({
              npcId: nid,
              npcName: str(b.npcName),
              source: str(dos.source, 'rule'),
              appearance: str(dos.appearance).slice(0, 48),
              obsession: str(dos.obsession).slice(0, 48)
            });
            markMilestone('dynamic_npc_dossier_verified', `${str(b.npcName)} (${str(dos.source)})`);
          }
        }
      }
      log('NPC', `巡检故人与宿敌 (共 ${list.length} 人)`, {
        sample: list.slice(0, 5).map(b => `${str(b.npcName)}@${str(b.locName)}(${str(b.bondLabel)}:${num(b.score)})`)
      });
    }
    await inspectAndForgeTraits(`periodic_step_${stepNo}`);
    await inspectAndForgeDynamicSects();
    const cRes = await api('GET', '/host/chronicle?kind=all&limit=25');
    if (cRes.ok) {
      stats.features.chronicleChecked++;
      const entries = arr(cRes.data.entries).map(rec);
      const rawLeaks = entries.filter(e => str(e.personName).startsWith('enc_'));
      if (rawLeaks.length > 0) {
        stats.encounters.chronicleRawEncIdLeaks += rawLeaks.length;
        recordAnomaly('chronicle_raw_enc_id', rawLeaks.map(e => str(e.personName)).join(','));
      }
      const opened = entries.find(e => num(e.opened) === 1);
      if (opened && str(opened.id)) {
        const fRes = await api('GET', `/host/chronicle/${encodeURIComponent(str(opened.id))}/fact`);
        if (fRes.ok && fRes.data.ok && rec(fRes.data.fact).id) stats.features.factTracesOk++;
        else { stats.features.factTracesFail++; recordAnomaly('fact_trace_failed', str(opened.id)); }
      }
    }
    const sumRes = await api('GET', '/host/return-summary');
    if (sumRes.ok) {
      const alerts = arr(sumRes.data.globalAlerts).map(x => str(x)).filter(Boolean);
      for (const al of alerts) {
        stats.progressiveWorld.globalAlertsSeen++;
        scanHallucination('global_alert', al);
        if (stats.progressiveWorld.globalAlertSamples.length < 20 && !stats.progressiveWorld.globalAlertSamples.includes(al)) {
          stats.progressiveWorld.globalAlertSamples.push(al);
          markMilestone('global_pulse_alert_seen', al.slice(0, 60));
        }
      }
      if (sumRes.data.hasUpdates === true) {
        await api('POST', '/host/return-summary/ack', {});
        stats.features.summaryAcks++;
      }
    }
    return;
  }

  // =============== E. 主线成长闭环：战斗 → 查案 → 得功法 → 炼气 → 试炼石傀 → 问心入宗 → 宗门修仙 ===============
  const quests = rec(player.quests);
  const qiuxian = num(quests.qiuxian);
  const arts = arr(player.arts).map(x => str(x));
  const hasYinQi = arts.includes('yin_qi_jue');
  const pendingArts = arr(player.pendingView).map(rec);
  const hasPendingYinQi = pendingArts.some(a => str(a.key) === 'yin_qi_jue') || pendingArts.length > 0;
  const realm = num(player.realm);
  const cult = num(player.cult);
  const cultNeed = Math.max(1, num(player.cultNeed, 30));
  const stones = num(player.stones);
  const chapterTalks = arr(player.chapterTalks).map(rec).filter(ct => ct.canTalk === true);
  const caseReported = caseReportedLocally || qiuxian >= 5 || hasYinQi || hasPendingYinQi || realm >= 1;
  const taught = hasPendingYinQi || hasYinQi || realm >= 1;

  // 若当前地点恰好有可提交的章内主线推进（case_report / fallback_teach / sect_register / wish_*），优先提交！
  const priorityBeat = chapterTalks.find(ct =>
    ['chapter:case_report', 'chapter:fallback_teach', 'chapter:sect_register'].includes(str(ct.name))
    || str(ct.name).startsWith('chapter:wish_')
  );
  if (priorityBeat) {
    const npcId = str(priorityBeat.npcId);
    const beatName = str(priorityBeat.name);
    const r = await api('POST', '/action', { type: 'talk', id: npcId, name: beatName });
    bump('chapter_talk_' + beatName);
    if (beatName === 'chapter:case_report') { caseReportedLocally = true; markMilestone('case_reported', '向王掌柜交代旧案并获引气丹'); }
    if (beatName === 'chapter:sect_register') { stats.sect.registeredAtMountain = true; markMilestone('sect_registered', '青云山脚报名入门考核'); }
    if (beatName.startsWith('chapter:wish_')) { stats.sect.wenxinAnswered++; markMilestone('wenxin_answered', beatName); }
    log('SECT', `推进章内主线 ${beatName} @ ${obs.locName}`, { ok: r.ok });
    return;
  }

  // ---- 阶段 1：解锁并推进求仙主线 0 -> 4 + 野外真实战斗 ----
  if (qiuxian < 1) {
    // 若已问过王掌柜仍未揭开《求仙》主线，先寻访李慕白搭话一次揭开主线（mainlineRevealed）
    if (spokeToWangForStage1) {
      const lmbHere = obs.npcs.some(n => str(n.id) === 'limubai');
      if (lmbHere) {
        const r = await api('POST', '/action', { type: 'talk', id: 'limubai' });
        bump('reveal_mainline_limubai');
        markMilestone('mainline_revealed', `初见青衣客揭开求仙主线 @ ${obs.locName}`);
        log('ACT', `初见青衣客揭开求仙主线 @ ${obs.locName}`, { ok: r.ok });
        return;
      }
      const spot = LIMUBAI_SPOTS[limubaiSearchIdx % LIMUBAI_SPOTS.length]!;
      if (obs.loc === spot) limubaiSearchIdx++;
      const dest = LIMUBAI_SPOTS[limubaiSearchIdx % LIMUBAI_SPOTS.length]!;
      await stepMoveToward(obs.loc, dest, `寻访青衣客揭开主线 -> ${dest}`);
      return;
    }
    if (obs.loc !== 'jiushi') { await stepMoveToward(obs.loc, 'jiushi', '酒肆打听传闻'); return; }
    const r = await api('POST', '/action', { type: 'talk', id: 'wangzhanggui' });
    spokeToWangForStage1 = true;
    bump('main_stage1');
    markMilestone('stage1_inn_rumor', '酒肆向王掌柜打听破庙剑客');
    log('ACT', '主线第1步：向王掌柜打听传闻', { ok: r.ok });
    return;
  }
  if (qiuxian < 2) {
    if (obs.loc !== 'jiushi') { await stepMoveToward(obs.loc, 'jiushi', '酒肆找玄清子'); return; }
    const r = await api('POST', '/action', { type: 'talk', id: 'xuanqingzi' });
    bump('main_stage2');
    markMilestone('stage2_daoist_clue', '向老道士玄清子打听内情');
    log('ACT', '主线第2步：向玄清子打听内情', { ok: r.ok });
    return;
  }
  if (qiuxian < 3 || stats.combat.wildFightsWon < 2) {
    if (obs.loc !== 'shanlin') { await stepMoveToward(obs.loc, 'shanlin', '前往山林探索与实战'); return; }
    if (qiuxian < 3) {
      const r = await api('POST', '/action', { type: 'explore' });
      bump('main_stage3_explore');
      markMilestone('stage3_forest_explored', '完成镇后山林探索');
      log('ACT', '主线第3步：镇后山林探索', { ok: r.ok });
      return;
    }
    // 主动在山林实战演练 2 场野物战斗
    const safeFoe = obs.foes.find(f => !/极危|致命/.test(str(f.threat))) ?? obs.foes[0];
    if (safeFoe && str(safeFoe.name)) {
      lastBattleFoe = str(safeFoe.name);
      const r = await api('POST', '/action', { type: 'fight', name: lastBattleFoe });
      bump('fight_wild');
      stats.combat.fightsStarted++;
      log('COMBAT', `主动向野外「${lastBattleFoe}」发起战斗 @ ${obs.locName}`, { ok: r.ok, threat: str(safeFoe.threat) });
      return;
    }
    await api('POST', '/action', { type: 'explore' });
    bump('explore_for_foes');
    return;
  }
  if (qiuxian < 4) {
    if (obs.loc !== 'guandao') { await stepMoveToward(obs.loc, 'guandao', '回官道细搜商队遇袭'); return; }
    const r = await api('POST', '/action', { type: 'search' });
    bump('main_stage4_search');
    markMilestone('stage4_caravan_searched', '官道细搜查明商队旧案');
    log('ACT', '主线第4步：官道细搜商队旧案', { ok: r.ok });
    return;
  }
  if (!caseReported) {
    if (obs.loc !== 'jiushi') { await stepMoveToward(obs.loc, 'jiushi', '回酒肆向王掌柜交代旧案'); return; }
    const r = await api('POST', '/action', { type: 'talk', id: 'wangzhanggui', name: 'chapter:case_report' });
    caseReportedLocally = true;
    bump('chapter_case_report');
    markMilestone('case_reported', '向王掌柜交代旧案并获引气丹');
    log('ACT', '交代旧案领取引气丹', { ok: r.ok });
    return;
  }

  // ---- 阶段 2：寻找李慕白得授《引气诀》 → 参悟 → 打坐蓄满 → 服引气丹破入炼气一层 ----
  if (!taught && !hasYinQi) {
    const lmbHere = obs.npcs.some(n => str(n.id) === 'limubai');
    if (lmbHere) {
      const r = await api('POST', '/action', { type: 'talk', id: 'limubai' });
      bump('talk_limubai');
      markMilestone('limubai_taught', `得授引气口诀 @ ${obs.locName}`);
      log('CULT', `当面请教李慕白得授仙法 @ ${obs.locName}`, { ok: r.ok });
      return;
    }
    const spot = LIMUBAI_SPOTS[limubaiSearchIdx % LIMUBAI_SPOTS.length]!;
    if (obs.loc === spot) {
      limubaiSearchIdx++;
      const nextSpot = LIMUBAI_SPOTS[limubaiSearchIdx % LIMUBAI_SPOTS.length]!;
      await stepMoveToward(obs.loc, nextSpot, `寻访李慕白 -> ${nextSpot}`);
      return;
    }
    await stepMoveToward(obs.loc, spot, `寻访李慕白 -> ${spot}`);
    return;
  }

  if (taught && !hasYinQi) {
    if (obs.loc !== 'pomeao' && obs.loc !== 'jiushi') {
      await stepMoveToward(obs.loc, 'pomeao', '前往破庙静处参悟《引气诀》');
      return;
    }
    const r = await api('POST', '/action', { type: 'learn' });
    bump('learn_yin_qi_jue');
    if (r.ok) {
      stats.cultivation.learnedYinQiJue = true;
      markMilestone('learned_yin_qi_jue', '成功参悟《引气诀》');
    }
    log('CULT', `在 ${obs.locName} 参悟《引气诀》`, { ok: r.ok });
    return;
  }

  if (realm < 1) {
    // 先检查是否需要买引气丹（若身上没有）
    if (findItemCount(player, '引气丹') < 1 && stones >= 60 && stepNo >= shopBuyBackoffUntilStep) {
      if (obs.loc !== 'yaopu') { await stepMoveToward(obs.loc, 'yaopu', '去药铺购引气丹'); return; }
      if (await buyFromMerchant(obs.npcs, 'chenyaoshi', '引气丹', 'buy_yinqidan', '购买引气丹')) return;
    }
    if (cult < cultNeed) {
      if (obs.loc !== 'jiushi' && obs.loc !== 'pomeao') {
        await stepMoveToward(obs.loc, 'jiushi', '前往静处打坐炼气');
        return;
      }
      const r = await api('POST', '/action', { type: 'cultivate' });
      bump('cultivate_mortal');
      stats.cultivation.cultivateCount++;
      log('CULT', `凡人静坐引气 cult=${cult}/${cultNeed} @ ${obs.locName}`, { ok: r.ok });
      return;
    }
    if (findItemCount(player, '引气丹') >= 1) {
      const r = await api('POST', '/action', { type: 'use', name: '引气丹' });
      bump('use_yinqidan');
      markMilestone('realm1_qi_refining', '服引气丹破入炼气一层');
      log('CULT', '服用引气丹冲击炼气一层！', { ok: r.ok });
      return;
    }
  }

  // ---- 阶段 3：登山报名 → 演武台领剑备战 → 击败试炼石傀 → 问心殿入宗 ----
  if (!stats.inSect) {
    if (qiuxian === 6) {
      if (obs.loc !== 'shanxia') { await stepMoveToward(obs.loc, 'shanxia', '前往青云山脚报名'); return; }
      const r = await api('POST', '/action', { type: 'talk', id: 'yinjie_dizi', name: 'chapter:sect_register' });
      bump('sect_register');
      stats.sect.registeredAtMountain = true;
      markMilestone('sect_registered', '向江砚报名参加入门考核');
      log('SECT', '青云山脚报名入门考核', { ok: r.ok });
      return;
    }
    if (qiuxian === 7) {
      // 上山前如灵石够且无疗伤丹，顺路备 1 颗疗伤丹
      if (findItemCount(player, '疗伤丹') < 1 && stones >= 30 && obs.loc === 'yaopu' && stepNo >= shopBuyBackoffUntilStep) {
        if (await buyFromMerchant(obs.npcs, 'chenyaoshi', '疗伤丹', 'buy_heal_pill', '上山前顺路备药')) return;
      }
      if (obs.loc !== 'qingyun_yantai') { await stepMoveToward(obs.loc, 'qingyun_yantai', '登山前往演武台'); return; }
      const r = await api('POST', '/action', { type: 'talk', id: 'kaohe_zhishi' });
      bump('talk_kaohe_zhishi');
      markMilestone('stage8_arrived_yantai', '抵达青云演武台见考核执事');
      log('SECT', '演武台拜见考核执事', { ok: r.ok });
      return;
    }
    if (qiuxian === 8) {
      // 若身上没有疗伤丹且灵石够，先下山买 2 颗疗伤丹备战石傀（或在打不过 1 次后自动补药）
      if (stats.combat.trialGolemAttempts >= 1 && findItemCount(player, '疗伤丹') < 2 && stones >= 30 && stepNo >= shopBuyBackoffUntilStep) {
        if (obs.loc !== 'yaopu') { await stepMoveToward(obs.loc, 'yaopu', '下山购疗伤丹备战试炼石傀'); return; }
        if (await buyFromMerchant(obs.npcs, 'chenyaoshi', '疗伤丹', 'buy_heal_pill_for_golem', '为试炼石傀采购疗伤丹')) return;
      }
      if (obs.loc !== 'qingyun_shilian') { await stepMoveToward(obs.loc, 'qingyun_shilian', '前往试炼台挑战石傀'); return; }
      if (hp < hpMax) {
        await api('POST', '/action', { type: 'rest' });
        bump('rest_before_golem');
        stats.cultivation.restCount++;
        return;
      }
      lastBattleWasGolem = true;
      lastBattleFoe = '试炼石傀';
      stats.combat.trialGolemAttempts++;
      stats.combat.fightsStarted++;
      const r = await api('POST', '/action', { type: 'fight', name: '试炼石傀' });
      bump('fight_trial_golem');
      log('COMBAT', `挑战青云试炼石傀（第 ${stats.combat.trialGolemAttempts} 次）`, { ok: r.ok });
      return;
    }
    if (qiuxian >= 9 && qiuxian < 11) {
      if (obs.loc !== 'qingyun_dian') { await stepMoveToward(obs.loc, 'qingyun_dian', '前往问心殿拜见考核长老'); return; }
      const wishTalk = chapterTalks.find(ct => str(ct.name).startsWith('chapter:wish_'));
      if (wishTalk) {
        const r = await api('POST', '/action', { type: 'talk', id: 'kaohe_zhanglao', name: str(wishTalk.name) });
        bump('wenxin_second');
        stats.sect.wenxinAnswered++;
        markMilestone('wenxin_second_answered', str(wishTalk.label));
        log('SECT', `问心殿答第二问：${str(wishTalk.label)}`, { ok: r.ok });
        return;
      }
      const r = await api('POST', '/action', { type: 'talk', id: 'kaohe_zhanglao' });
      bump('talk_kaohe_zhanglao');
      log('SECT', `问心殿与考核长老对话（qiuxian=${qiuxian}）`, { ok: r.ok });
      return;
    }
  }

  // ---- 阶段 4：入宗后宗门修仙 + 破境冲关 + 下山重访旧识 + 托管漫游与活世界深度体验 ----
  // 4.1 首次入宗后先逛一遍宗门关键院落（含修炼室读功法打坐），再下山见旧识触发「这身道袍」重逢
  const sectSpots = ['sect_hall', 'sect_training', 'sect_garden', 'sect_canteen', 'sect_library', 'sect_chores'];
  const knownSectSpots = sectSpots.filter(id => MAP_EDGES[id] && Object.keys(MAP_EDGES[id]!).length > 0);
  if (stats.inSect && sectTourIdx < knownSectSpots.length) {
    const dest = knownSectSpots[sectTourIdx]!;
    if (obs.loc === dest) {
      sectTourIdx++;
      if (dest === 'sect_training') {
        const rr = await api('POST', '/action', { type: 'realm_read', id: 'accumulation' });
        bump('realm_read');
        if (rr.ok) stats.cultivation.realmReads++;
        log('CULT', '在宗门修炼室研读冲关法门', { ok: rr.ok });
        return;
      }
      await api('POST', '/action', { type: 'explore' });
      bump('sect_explore');
      log('SECT', `游览宗门地点 ${obs.locName}`, { ok: true });
      return;
    }
    if (await stepMoveToward(obs.loc, dest, `游览宗门 -> ${dest}`)) return;
    sectTourIdx++;
  }

  // 4.2 入宗后下山见王掌柜/陈药师一次，体验「这身道袍」旧识重逢
  if (stats.inSect && stats.sect.postSectOldFriendRevisits === 0) {
    if (obs.loc !== 'jiushi') {
      if (await stepMoveToward(obs.loc, 'jiushi', '入宗后下山重访悦来酒肆旧识')) return;
    } else {
      const r = await api('POST', '/action', { type: 'talk', id: 'wangzhanggui' });
      bump('post_sect_revisit');
      stats.sect.postSectOldFriendRevisits++;
      const txt = arr(r.data.events).map(e => str(rec(e).text)).filter(Boolean).slice(0, 2).join(' | ');
      markMilestone('post_sect_revisit', `重访旧识：${txt.slice(0, 60)}`);
      log('SECT', `入宗后重访王掌柜 -> ${txt}`, { ok: r.ok });
      return;
    }
  }

  // 4.2b 主动造访边疆江湖隐世小宗锚点（覆盖 visit / exchange / challenge 三种互动与同日防刷）
  if (stats.inSect && cachedDynamicSects.length > 0) {
    const visitable = cachedDynamicSects.filter(s =>
      num(s.minRealm) <= realm
      && str(s.anchorLoc)
      && !visitedDynamicSectDays.has(`${str(s.sectId)}:${obs.day}`)
      && rec(s.relation).canVisitToday !== false
    );
    if (visitable.length > 0 && (stats.progressiveWorld.dynamicSectActionsTried.length < 3 || stepNo % 18 === 0)) {
      const targetSect = visitable[dynamicSectTourIdx % visitable.length]!;
      const anchorLoc = str(targetSect.anchorLoc);
      if (obs.loc === anchorLoc) {
        dynamicSectTourIdx++;
        if (await tryVisitLocalDynamicSect(targetSect, obs.day, realm)) return;
      } else if (await stepMoveToward(obs.loc, anchorLoc, `前往江湖小宗「${str(targetSect.name)}」锚点 ${anchorLoc}`)) {
        return;
      }
    }
  }

  // 4.3 灵石富余时在药铺购置「长青灵露」测试延寿丹药闭环（1次）
  if (stats.cultivation.elixirUsed === 0 && stones >= 80 && obs.loc === 'yaopu' && stepNo >= shopBuyBackoffUntilStep) {
    if (findItemCount(player, '长青灵露') < 1) {
      if (await buyFromMerchant(obs.npcs, 'chenyaoshi', '长青灵露', 'buy_longevity_elixir', '购置延寿灵露')) return;
    } else {
      const u = await api('POST', '/action', { type: 'use', name: '长青灵露' });
      if (u.ok) { stats.cultivation.elixirUsed++; markMilestone('longevity_elixir_used', '服用长青灵露延寿'); }
      bump('use_longevity_elixir');
      return;
    }
  }

  // 4.4 炼气期修炼与冲关破境（严格读取 breakthroughView.attemptSeq 与 canAttempt，失败后退避避免空转）
  const btView = rec(player.breakthroughView);
  if (realm >= 1 && cult >= cultNeed && stepNo >= breakthroughBackoffUntilStep && (obs.loc === 'jiushi' || obs.loc === 'pomeao' || obs.loc === 'sect_training')) {
    if (btView.known !== true && stats.cultivation.realmReads < 3) {
      const rr = await api('POST', '/action', { type: 'realm_read', id: 'accumulation' });
      bump('realm_read');
      if (rr.ok) stats.cultivation.realmReads++;
      log('CULT', '静处研读冲关法门', { ok: rr.ok });
      return;
    }
    if (btView.canAttempt === true) {
      const beforeRealm = realm;
      const seq = num(btView.attemptSeq, 0);
      const br = await api('POST', '/action', { type: 'breakthrough', id: String(seq) });
      bump('breakthrough');
      stats.cultivation.breakthroughAttempts++;
      const afterP = rec(rec(br.data.snapshot).player);
      const afterRealm = num(afterP.realm, beforeRealm);
      if (afterRealm > beforeRealm) {
        stats.cultivation.breakthroughSuccesses++;
        markMilestone(`realm_${afterRealm}`, `突破至 ${str(afterP.realmName, '炼气' + afterRealm + '层')}`);
        await inspectAndForgeTraits(`breakthrough_realm_${afterRealm}`);
      } else {
        breakthroughBackoffUntilStep = stepNo + 25;
      }
      log('CULT', `尝试冲关破境（当前炼气${beforeRealm}层 seq=${seq}）`, {
        ok: br.ok, afterRealm, reason: str(rec(afterP.breakthroughView).reason) || undefined
      });
      return;
    }
    breakthroughBackoffUntilStep = stepNo + 20;
  }

  // 4.5 周期性切换志向、测试托管低风险授权开关、穿插打坐修炼与野外实战
  if (stepNo % 35 === 0) {
    const nextAsp = ASPIRATIONS[(stats.features.aspirationsSwitched + 1) % ASPIRATIONS.length]!;
    const r = await api('PATCH', '/host/config', { aspiration: nextAsp });
    if (r.ok) stats.features.aspirationsSwitched++;
    bump('switch_aspiration');
    log('ACT', `切换修仙志向 -> ${nextAsp}`, { ok: r.ok });
    return;
  }
  if (stepNo % 42 === 0) {
    const allow = stats.features.policyToggles % 2 === 0;
    const r = await api('PATCH', '/host/config', { autoPolicy: { allowSafeObserve: allow, allowSafeClaim: allow } });
    if (r.ok) stats.features.policyToggles++;
    bump('toggle_auto_policy');
    log('ACT', `切换托管低风险授权 -> ${allow}`, { ok: r.ok });
    return;
  }
  if (realm >= 1 && cult < cultNeed && stepNo % 4 === 0 && (obs.loc === 'jiushi' || obs.loc === 'pomeao' || obs.loc === 'sect_training')) {
    const r = await api('POST', '/action', { type: 'cultivate' });
    bump('cultivate_qi');
    stats.cultivation.cultivateCount++;
    log('CULT', `炼气期打坐修炼 cult=${cult}/${cultNeed} @ ${obs.locName}`, { ok: r.ok });
    return;
  }
  if (obs.foes.length > 0 && stepNo % 6 === 0 && hp > hpMax * 0.75) {
    const target = obs.foes.find(f => !/极危|致命/.test(str(f.threat))) ?? obs.foes[0]!;
    if (str(target.name)) {
      lastBattleFoe = str(target.name);
      const r = await api('POST', '/action', { type: 'fight', name: lastBattleFoe });
      bump('fight_roam');
      stats.combat.fightsStarted++;
      log('COMBAT', `漫游实战：向「${lastBattleFoe}」出手 @ ${obs.locName}`, { ok: r.ok });
      return;
    }
  }

  // 默认：托管单步推进（巡游全图、触发 V2 随机奇遇、奇遇活人落户、日常随机念头与途中手记）
  const stepRes = await api('POST', '/host/step');
  bump('host_step');
  stats.features.hostSteps++;
  log('ACT', `托管单步 #${stepNo} @ ${obs.locName} (第${obs.day}日 ${obs.hour}时 tick=${obs.tick})`, {
    ok: stepRes.ok, ms: stepRes.ms,
    paused: stepRes.data.paused, pauseReason: str(stepRes.data.pauseReason) || undefined,
    waiting: stepRes.data.waiting || undefined
  });
}

function buildSummaryObject(): Record<string, unknown> {
  const obsList = [...npcMap.values()];
  stats.livingWorld.uniqueNpcsObserved = obsList.length;
  stats.livingWorld.staticNpcsObserved = obsList.filter(x => x.kind === 'static').length;
  stats.livingWorld.transientNpcsObserved = obsList.filter(x => x.kind === 'transient').length;
  stats.livingWorld.encounterNpcsObserved = obsList.filter(x => x.kind === 'encounter').length;
  stats.livingWorld.npcsMovedAcrossLocs = obsList.filter(x => x.locsSeen.length >= 2).length;
  stats.livingWorld.uniqueActivitiesObserved = seenActivities.size;

  const lat = [...stats.http.latenciesMs].sort((a, b) => a - b);
  const p50 = lat.length ? lat[Math.floor(lat.length * 0.5)] : 0;
  const p95 = lat.length ? lat[Math.floor(lat.length * 0.95)] : 0;
  const max = lat.length ? lat[lat.length - 1] : 0;

  return {
    ...stats,
    endedAt: new Date().toISOString(),
    http: {
      total: stats.http.total,
      ok: stats.http.ok,
      fail4xx: stats.http.fail4xx,
      fail5xx: stats.http.fail5xx,
      networkErr: stats.http.networkErr,
      slowCount: stats.http.slowCount,
      latencyMs: { p50, p95, max }
    },
    aiDelta: {
      calls: stats.ai.endCalls - stats.ai.startCalls,
      fallback: stats.ai.endFallback - stats.ai.startFallback,
      inputTokens: stats.ai.endInTok - stats.ai.startInTok,
      outputTokens: stats.ai.endOutTok - stats.ai.startOutTok
    },
    observedNpcs: obsList
  };
}

function finalizeSummary(isCheckpoint = false): void {
  const summary = buildSummaryObject();
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');
  if (isCheckpoint) return;
  log('INFO', `${RUN_TAG}全流程汇总报告已写入 ${SUMMARY_PATH}`, {
    steps: stats.steps,
    worldSpan: `day ${stats.startWorld.day}(tick ${stats.startWorld.tick}) -> day ${stats.endWorld.day}(tick ${stats.endWorld.tick})`,
    age: `${stats.startAge}->${stats.endAge}`,
    realm: `${stats.endRealm}(${stats.endRealmName})`,
    inSect: stats.inSect,
    milestones: Object.keys(milestones),
    fightsWon: stats.combat.wildFightsWon + (stats.combat.trialGolemWon ? 1 : 0),
    uniqueNpcs: stats.livingWorld.uniqueNpcsObserved,
    transients: stats.livingWorld.transientNpcsObserved,
    encNpcs: stats.livingWorld.encounterNpcsObserved,
    busyGrounded: `${stats.livingWorld.busyRepliesGrounded}/${stats.livingWorld.busyQuestionsAsked}`,
    busyUnclear: stats.livingWorld.busyRepliesUnclearFallback,
    v2Seen: stats.encounters.v2ProposalsSeen,
    manualTriggered: stats.progressiveWorld.manualWorldEventTriggered,
    worldShiftResolved: stats.progressiveWorld.worldShiftResolved,
    traitsAcquired: stats.progressiveWorld.acquiredTraitsObserved.length,
    gazettes: stats.progressiveWorld.townGazettesObserved.length,
    sectAffairs: stats.progressiveWorld.sectAffairsObserved.length,
    dynSectVisits: stats.progressiveWorld.dynamicSectVisitsOk,
    scarceBids: stats.features.scarceBids,
    globalAlerts: stats.progressiveWorld.globalAlertsSeen,
    hallucinationLeaks: stats.progressiveWorld.hallucinationLeaks.length,
    anomalies: stats.anomaliesTotal,
    http5xx: stats.http.fail5xx
  });
}

async function main(): Promise<void> {
  log('INFO', `启动 2 小时全流程自测试（战斗→炼气→入宗→修仙→活世界），目标时长 ${DURATION_MIN} 分钟`, { base: BASE, logPath: LOG_PATH });

  const healthUrl = BASE.replace(/\/api$/, '') + '/health';
  const h = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null);
  if (!h || !rec(h).ok) {
    log('ERR', `测试服务器不可达: ${healthUrl}`);
    process.exit(1);
  }
  log('INFO', '测试服务器健康检查通过', { version: rec(h).version, db: rec(h).db });

  const guest = await api('POST', '/auth/guest');
  if (!guest.ok || !str(guest.data.token)) {
    log('ERR', '游客创建失败', { status: guest.status, err: guest.error });
    process.exit(1);
  }
  token = str(guest.data.token);
  const pname = '问仙行者' + String(Date.now()).slice(-3);
  await api('POST', '/character/name', { name: pname });
  stats.playerName = pname;
  log('INFO', `测试角色就绪: ${pname}`);

  await api('PATCH', '/host/config', {
    strategy: 'travel',
    verbosity: 'brief',
    dailyAi: true,
    path: ['jiushi', 'zhenzhong', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin', 'pomeao', 'dongyi', 'qinghedu', 'wangyunpo', 'hewan']
  });

  // 1. 开局诊断世界模块注册表与活跃风格
  const modRes = await api('GET', '/host/modules');
  if (modRes.ok && modRes.data.ok) {
    stats.progressiveWorld.activeStyleId = str(rec(modRes.data.style).activeId);
    const mods = arr(modRes.data.modules).map(rec);
    stats.progressiveWorld.modulesCount = mods.length;
    stats.progressiveWorld.modulesEnabledAi = mods.filter(m => m.aiEnabled === true).map(m => str(m.id));
    markMilestone('world_modules_verified', `style=${stats.progressiveWorld.activeStyleId} mods=${mods.length}`);
    log('WORLD', `随机世界模块诊断通过 style=${stats.progressiveWorld.activeStyleId}`, {
      modules: mods.length,
      aiEnabled: stats.progressiveWorld.modulesEnabledAi
    });
  } else {
    recordAnomaly('world_modules_unavailable', `status=${modRes.status} err=${modRes.error ?? ''}`);
  }

  // 2. 开局立即校验先天命格特质、先天不可遗忘守卫、当前城镇气象志与江湖小宗清单
  await inspectAndForgeTraits('startup');
  await inspectAndForgeDynamicSects();

  const initSt = await api('GET', '/host/status');
  const initObs = observeSnapshot(rec(initSt.data.snapshot));
  await inspectTownGazette(initObs.loc, rec(initSt.data.townGazette));
  stats.startWorld = { day: initObs.day, hour: initObs.hour, tick: initObs.tick };
  stats.endWorld = { ...stats.startWorld };
  const ai0 = await readAiUsage();
  stats.ai.startCalls = ai0.calls;
  stats.ai.startFallback = ai0.fallback;
  stats.ai.startInTok = ai0.inTok;
  stats.ai.startOutTok = ai0.outTok;
  await pollEventsAndRumors();

  const deadline = Date.now() + DURATION_MIN * 60 * 1000;
  const checkpointIntervalMs = DURATION_MIN >= 360 ? 30 * 60 * 1000 : 15 * 60 * 1000;
  let nextMilestoneAt = Date.now() + checkpointIntervalMs;

  while (!stopRequested && Date.now() < deadline) {
    await runOneStep();
    if (Date.now() >= nextMilestoneAt) {
      const elapsedMin = Math.round((Date.now() - Date.parse(stats.startedAt)) / 60000);
      const aiNow = await readAiUsage();
      stats.ai.endCalls = aiNow.calls;
      stats.ai.endFallback = aiNow.fallback;
      stats.ai.endInTok = aiNow.inTok;
      stats.ai.endOutTok = aiNow.outTok;
      const wLat = [...windowLatenciesMs].sort((a, b) => a - b);
      const wP50 = wLat.length ? wLat[Math.floor(wLat.length * 0.5)] : 0;
      const wP95 = wLat.length ? wLat[Math.floor(wLat.length * 0.95)] : 0;
      const wMax = wLat.length ? wLat[wLat.length - 1] : 0;
      windowLatenciesMs = [];
      const cp = {
        at: new Date().toISOString(),
        elapsedMin,
        steps: stats.steps,
        world: { ...stats.endWorld },
        age: stats.endAge,
        realm: stats.endRealm,
        inSect: stats.inSect,
        httpTotal: stats.http.total,
        httpFail4xx: stats.http.fail4xx,
        httpFail5xx: stats.http.fail5xx,
        windowLatencyMs: { p50: wP50, p95: wP95, max: wMax },
        aiCallsDelta: aiNow.calls - stats.ai.startCalls,
        aiFallbackDelta: aiNow.fallback - stats.ai.startFallback,
        milestones: Object.keys(milestones).length,
        fightsWon: stats.combat.wildFightsWon + (stats.combat.trialGolemWon ? 1 : 0),
        breakthroughs: stats.cultivation.breakthroughSuccesses,
        npcs: npcMap.size,
        transients: [...npcMap.values()].filter(x => x.kind === 'transient').length,
        encNpcs: [...npcMap.values()].filter(x => x.kind === 'encounter').length,
        busyUnclear: stats.livingWorld.busyRepliesUnclearFallback,
        v2Seen: stats.encounters.v2ProposalsSeen,
        manualTriggered: stats.progressiveWorld.manualWorldEventTriggered,
        worldShift: stats.progressiveWorld.worldShiftResolved,
        dynSectVisits: stats.progressiveWorld.dynamicSectVisitsOk,
        scarceBids: stats.features.scarceBids,
        globalAlerts: stats.progressiveWorld.globalAlertsSeen,
        thoughts: stats.features.dailyThoughtsSeen,
        notes: stats.features.travelNotesSeen,
        hallucinations: stats.progressiveWorld.hallucinationLeaks.length,
        anomalies: stats.anomaliesTotal
      };
      stats.checkpoints.push(cp);
      finalizeSummary(true);
      log('INFO', `阶段小结（已跑 ${elapsedMin}/${DURATION_MIN} 分钟，已同步落盘汇总）`, cp);
      nextMilestoneAt = Date.now() + checkpointIntervalMs;
    }
    const remain = deadline - Date.now();
    if (remain <= 0 || stopRequested) break;
    await sleep(Math.min(randomGap(), remain));
  }

  await pollEventsAndRumors();
  const ai1 = await readAiUsage();
  stats.ai.endCalls = ai1.calls;
  stats.ai.endFallback = ai1.fallback;
  stats.ai.endInTok = ai1.inTok;
  stats.ai.endOutTok = ai1.outTok;
  finalizeSummary();
  logStream.end();
}

main().catch(e => {
  log('ERR', `未捕获异常: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  finalizeSummary();
  logStream.end();
  process.exit(1);
});
