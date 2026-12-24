/**
 * 活世界 NPC 1 小时自测试与观演脚本（直连本地 http://127.0.0.1:3100）。
 *
 * 用法：
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-living-world-1h.ts --duration-min 60
 *
 * 观测与测试重点：
 * 1. 生面孔流动路人（t_*）自然生成、游走与对话表现；
 * 2. 永不枯竭 NPC 随机生活引擎：持续采集所有在场 NPC 的 activity / dailyActivity / recent / ageView / realmName，
 *    追踪 NPC 跨地点移动轨迹、双人随机互动与世界级生活风闻；
 * 3. 昼夜作息与夜半敲门（doors）：入夜发现闭门歇息 NPC 时实测敲门叫醒流程；
 * 4. 奇遇偶遇 → 世界活人（enc_*）：持续推进托管触发 V2 随机奇遇，优先选择人际互动项，
 *    观测原型人物落户、直接交谈、进入「故人与宿敌」、传记真名展示与异地来信；
 * 5. 全程记录详细日志与结构化汇总报告到 data/sim-living-world-1h-<ts>.log 与 -summary.json（均已 gitignore）。
 *
 * 安全纪律：绝不打印或写入任何 API Key / Token 明文。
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
const MIN_GAP_MS = argNum('--min-gap-ms', 18000);
const MAX_GAP_MS = argNum('--max-gap-ms', 24000);

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const LOG_PATH = path.join(DATA_DIR, `sim-living-world-1h-${stamp}.log`);
const SUMMARY_PATH = path.join(DATA_DIR, `sim-living-world-1h-${stamp}-summary.json`);

type Rec = Record<string, unknown>;
function rec(v: unknown): Rec { return v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {}; }
function arr(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }
function str(v: unknown, d = ''): string { return typeof v === 'string' ? v : d; }
function num(v: unknown, d = 0): number { return typeof v === 'number' && Number.isFinite(v) ? v : d; }

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: 'INFO' | 'LIVE' | 'NPC' | 'ACT' | 'ENC' | 'WARN' | 'ERR', msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (level === 'INFO' || level === 'WARN' || level === 'ERR') console.log(line);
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
const talkedNpcIds = new Set<string>();
const knockedDoorsTonight = new Set<string>();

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
  steps: 0,
  http: { total: 0, ok: 0, fail4xx: 0, fail5xx: 0, networkErr: 0, slowCount: 0, latenciesMs: [] as number[] },
  actions: {} as Record<string, number>,
  livingWorld: {
    uniqueNpcsObserved: 0,
    staticNpcsObserved: 0,
    transientNpcsObserved: 0,
    encounterNpcsObserved: 0,
    npcsMovedAcrossLocs: 0,
    uniqueActivitiesObserved: 0,
    doorsSeenCount: 0,
    doorsKnockedCount: 0,
    rumorsObserved: 0,
    sceneLifeEventsObserved: 0,
    worldDailyEventsObserved: 0,
    pairInteractionSamples: [] as string[],
    randomActivitySamples: [] as string[],
    rumorSamples: [] as string[],
    doorKnockSamples: [] as string[]
  },
  encounters: {
    v2ProposalsSeen: 0,
    v2ResolvedPositive: 0,
    v2ResolvedAsp: 0,
    v2ResolvedOther: 0,
    fixedEncountersHandled: 0,
    materializedDetected: [] as Array<{ id: string; name: string; loc: string; tick: number }>,
    talkedToEncounterNpcs: 0,
    talkedToTransientNpcs: 0,
    chronicleRawEncIdLeaks: 0
  },
  hostAndPlayer: {
    hostSteps: 0,
    dailyThoughtsSeen: 0,
    travelNotesSeen: 0,
    battlesHandled: 0,
    lettersOpened: 0,
    bondsChecked: 0,
    chronicleChecked: 0,
    pendingRewardsClaimed: 0
  },
  ai: {
    startCalls: 0, endCalls: 0, startFallback: 0, endFallback: 0,
    startInTok: 0, endInTok: 0, startOutTok: 0, endOutTok: 0
  },
  anomalies: [] as Array<{ at: string; kind: string; detail: string }>
};

function bump(k: string): void { stats.actions[k] = (stats.actions[k] ?? 0) + 1; }
function recordAnomaly(kind: string, detail: string): void {
  stats.anomalies.push({ at: new Date().toISOString(), kind, detail });
  log('WARN', `ANOMALY:${kind} ${detail}`);
}
function sleep(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
function randomGap(): number { return MIN_GAP_MS + Math.floor(Math.random() * Math.max(1, MAX_GAP_MS - MIN_GAP_MS)); }

function npcKindOf(id: string): 'static' | 'transient' | 'encounter' {
  if (id.startsWith('enc_')) return 'encounter';
  if (id.startsWith('t_')) return 'transient';
  return 'static';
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
let stopRequested = false;
process.on('SIGINT', () => { stopRequested = true; log('INFO', '收到 SIGINT，正在收尾落盘...'); });
process.on('SIGTERM', () => { stopRequested = true; log('INFO', '收到 SIGTERM，正在收尾落盘...'); });

function observeSnapshot(snap: Rec): { loc: string; locName: string; tick: number; day: number; hour: number; npcs: Rec[]; doors: Rec[] } {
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
      }
    } else {
      obs.timesSeen++;
      obs.lastSeenTick = tick;
      if (name && obs.name !== name) obs.name = name;
      if (realmName) obs.realmName = realmName;
      if (!obs.locsSeen.includes(locName)) {
        obs.locsSeen.push(locName);
        log('NPC', `位移观测: ${obs.name} (${id}) 出现于新地点 ${locName}`, { locs: obs.locsSeen });
      }
    }

    if (doing && !obs.activitiesSeen.includes(doing)) {
      obs.activitiesSeen.push(doing);
      if (!seenActivities.has(`${id}:${doing}`)) {
        seenActivities.add(`${id}:${doing}`);
        const sample = `[第${day}日 ${hour}时 · ${locName}] ${obs.name}：${doing}`;
        if (stats.livingWorld.randomActivitySamples.length < 40) {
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
    log('LIVE', `夜半闭门观测 @ ${locName} (${doors.length} 处)`, {
      doors: doors.map(d => `${str(d.npcId)}:${str(d.label)}`)
    });
  }

  return { loc, locName, tick, day, hour, npcs, doors };
}

async function pollEventsAndRumors(): Promise<void> {
  const evRes = await api('GET', `/events?since=${lastEventId}`);
  if (evRes.ok) {
    const events = arr(evRes.data.events).map(rec);
    for (const ev of events) {
      const id = num(ev.id);
      if (id > lastEventId) lastEventId = id;
      if (id && seenEventIds.has(id)) continue;
      if (id) seenEventIds.add(id);
      const text = str(ev.text);
      const aud = str(ev.audience);
      if (!text) continue;

      if (aud === 'scene' && /寒暄|互换|打听起|拌了两句嘴|歇脚茶|拆了两招|印证起吐纳/.test(text)) {
        stats.livingWorld.sceneLifeEventsObserved++;
        if (stats.livingWorld.pairInteractionSamples.length < 25) {
          stats.livingWorld.pairInteractionSamples.push(text);
        }
        log('LIVE', `双人互动事件 #${id}：${text}`);
      } else if (aud === 'world') {
        stats.livingWorld.worldDailyEventsObserved++;
        log('LIVE', `世界级事件 #${id}：${text}`);
      } else if (aud === 'scene' && /在.*(?:卸下门板|添了|账本|热茶|行囊|泥印|静坐|擦过|灵机|药囊|归云|暗处)/.test(text)) {
        stats.livingWorld.sceneLifeEventsObserved++;
        log('LIVE', `单人生活事件 #${id}：${text}`);
      }
    }
  }

  const rumRes = await api('GET', '/rumors');
  if (rumRes.ok) {
    const rumors = arr(rumRes.data.rumors).map(rec);
    for (const r of rumors) {
      const text = str(r.text);
      if (!text || seenRumors.has(text)) continue;
      seenRumors.add(text);
      stats.livingWorld.rumorsObserved++;
      if (stats.livingWorld.rumorSamples.length < 25) {
        stats.livingWorld.rumorSamples.push(text);
      }
      log('LIVE', `天下风闻：${text}`);
    }
  }
}

function chooseBestV2Choice(pending: Rec): { id: string; mode: 'asp' | 'positive' | 'other'; label: string } {
  const asp = rec(pending.aspirationChoice);
  const proposal = Object.keys(rec(pending.proposal)).length ? rec(pending.proposal) : pending;
  const choices = arr(proposal.choices).map(rec);
  const hasArchetype = arr(proposal.involved_npcs).map(rec).some(n => str(n.kind) === 'archetype')
    || arr(pending.involvedPeople).some(x => /游方散修|行脚游商|采药客|受伤修士|邪修|山贼|宗门使者/.test(str(x)));

  // 若有奇遇原型人物，优先选人际交互项（help/talk/trade/bargain）测试落户闭环
  if (hasArchetype) {
    const social = choices.find(c => ['help', 'talk', 'trade', 'bargain'].includes(str(c.intent_tag))
      && !arr(c.effects).map(rec).some(e => str(e.type) === 'retreat'));
    if (social && str(social.id)) {
      return { id: str(social.id), mode: 'positive', label: str(social.label) };
    }
  }
  // 其次偶发测试志向专属选项 ASP
  if (str(asp.id) === 'ASP' && Math.random() < 0.35) {
    return { id: 'ASP', mode: 'asp', label: str(asp.label, '志向解法') };
  }
  const nonRetreat = choices.find(c => !arr(c.effects).map(rec).some(e => str(e.type) === 'retreat')) ?? choices[0];
  return { id: str(nonRetreat?.id, 'A'), mode: 'other', label: str(nonRetreat?.label) };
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
  stats.endWorld = { day: obs.day, hour: obs.hour, tick: obs.tick };

  // 监测托管日常随机念头 / 途中手记
  const hostLogs = arr(st.logs).map(rec);
  if (hostLogs.length > lastHostLogCount) {
    for (const entry of hostLogs.slice(lastHostLogCount)) {
      const kind = str(entry.kind);
      if (kind === 'thought') {
        stats.hostAndPlayer.dailyThoughtsSeen++;
        log('ACT', `托管起心动念：${str(entry.text)}`);
      } else if (kind === 'note') {
        stats.hostAndPlayer.travelNotesSeen++;
        log('ACT', `托管途中手记：${str(entry.text)}`);
      }
    }
    lastHostLogCount = hostLogs.length;
  }

  // 每 3 步同步拉一次事件流和天下风闻
  if (stepNo % 3 === 1) {
    await pollEventsAndRumors();
  }

  // 1) 若正在战斗：执行一回合攻击或低血撤退
  if (snap.battle) {
    const hp = num(player.hp, 100);
    const hpMax = Math.max(1, num(player.hpMax, 100));
    const act = hp / hpMax < 0.35 ? 'flee' : 'attack';
    const r = await api('POST', '/action', { type: act });
    bump('battle_' + act);
    stats.hostAndPlayer.battlesHandled++;
    log('ACT', `战斗操作 ${act} @ ${obs.locName} (hp=${hp}/${hpMax})`, { ok: r.ok });
    return;
  }

  // 2) 若有挂起的 V2 随机奇遇：优先用人际选项测试落户与结算
  const pendingFree = rec(st.pendingFree);
  if (str(pendingFree.event_id)) {
    stats.encounters.v2ProposalsSeen++;
    const prop = Object.keys(rec(pendingFree.proposal)).length ? rec(pendingFree.proposal) : pendingFree;
    const pick = chooseBestV2Choice(pendingFree);
    const evId = str(pendingFree.event_id);
    const r = await api('POST', '/free-encounter/resolve', { choiceId: pick.id, event_id: evId });
    const resolvedOk = r.ok && r.data.ok === true;
    bump('v2_resolve_' + pick.mode);
    if (!resolvedOk) {
      recordAnomaly('v2_resolve_failed', `event_id=${evId} choice=${pick.id} err=${str(r.data.error, r.error ?? 'unknown')}`);
      await api('POST', '/free-encounter/discard', { event_id: evId });
    } else if (pick.mode === 'positive') {
      stats.encounters.v2ResolvedPositive++;
    } else if (pick.mode === 'asp') {
      stats.encounters.v2ResolvedAsp++;
    } else {
      stats.encounters.v2ResolvedOther++;
    }
    log('ENC', `拍板 V2 奇遇「${str(prop.title)}」选 ${pick.id}（${pick.label}）`, {
      ok: resolvedOk, err: resolvedOk ? undefined : str(r.data.error), ms: r.ms, aiUsed: r.data.aiUsed, ruleText: str(r.data.ruleText).slice(0, 120)
    });
    // 立刻拉一次快照与羁绊，观察是否有原型人物落户
    const afterSt = await api('GET', '/host/status');
    if (afterSt.ok) observeSnapshot(rec(afterSt.data.snapshot));
    return;
  }

  // 3) 若有固定奇遇挂起：选第一个选项（与 web/src/main.ts 一致：type='encounter', id=String(choice.index)）
  const fixedEnc = rec(snap.encounter);
  if (Object.keys(fixedEnc).length > 0) {
    const fixedChoices = arr(fixedEnc.choices).map(rec);
    const idx = fixedChoices.length ? String(num(fixedChoices[0]?.index, 0)) : '0';
    const r = await api('POST', '/action', { type: 'encounter', id: idx });
    bump('fixed_encounter');
    stats.encounters.fixedEncountersHandled++;
    log('ENC', `处理固定奇遇「${str(fixedEnc.title)}」`, { choiceIndex: idx, ok: r.ok });
    return;
  }

  // 4) 若有待领奖励：领取
  const pendingRewards = arr(st.pendingRewards).map(rec);
  if (pendingRewards.length > 0) {
    const rewardId = num(pendingRewards[0]!.id);
    if (rewardId > 0) {
      const r = await api('POST', '/pending-rewards/claim', { id: rewardId });
      bump('claim_reward');
      if (r.ok && r.data.ok) stats.hostAndPlayer.pendingRewardsClaimed++;
      log('ACT', `领取待领奖励 #${rewardId}`, { ok: r.ok && r.data.ok === true });
      return;
    }
  }

  // 5) 若有未拆信：拆信体验
  const chronicle = arr(engine.chronicle).map(rec);
  const sealed = chronicle.find(c => str(c.kind) === 'letter' && num(c.opened) === 0);
  if (sealed && str(sealed.id)) {
    const r = await api('POST', '/host/letter/open', { id: str(sealed.id) });
    bump('open_letter');
    if (r.ok && r.data.ok) stats.hostAndPlayer.lettersOpened++;
    log('ACT', `拆开故人来信「${str(sealed.title)}」`, { ok: r.ok });
    return;
  }

  // 6) 若夜里遇到闭门歇息 NPC（doors）：每晚最多叩门测试 1 次，验证夜半作息与叫醒
  if (obs.doors.length > 0) {
    const doorKey = `${obs.day}:${str(obs.doors[0]!.npcId)}`;
    if (!knockedDoorsTonight.has(doorKey)) {
      knockedDoorsTonight.add(doorKey);
      const targetId = str(obs.doors[0]!.npcId);
      const r = await api('POST', '/action', { type: 'talk', id: targetId });
      bump('knock_door');
      stats.livingWorld.doorsKnockedCount++;
      const evTexts = arr(r.data.events).map(e => str(rec(e).text)).filter(Boolean).slice(0, 2).join(' | ');
      if (stats.livingWorld.doorKnockSamples.length < 10) {
        stats.livingWorld.doorKnockSamples.push(`[第${obs.day}日 ${obs.hour}时] 叩门 ${targetId} -> ${evTexts}`);
      }
      log('LIVE', `夜半叩门实测 ${targetId} -> ${evTexts}`, { ok: r.ok });
      return;
    }
  }

  // 7) 优先与当前地点的「奇遇落户活人」或「生面孔路人」搭话
  const specialNpc = obs.npcs.find(n => {
    const id = str(n.id);
    return (id.startsWith('enc_') || id.startsWith('t_')) && !talkedNpcIds.has(id);
  });
  if (specialNpc) {
    const id = str(specialNpc.id);
    talkedNpcIds.add(id);
    const kind = npcKindOf(id);
    const r = await api('POST', '/action', { type: 'talk', id, text: '道友近来在此地忙些什么？' });
    bump('talk_' + kind);
    if (kind === 'encounter') stats.encounters.talkedToEncounterNpcs++;
    if (kind === 'transient') stats.encounters.talkedToTransientNpcs++;
    const reply = arr(r.data.events).map(e => str(rec(e).text)).filter(Boolean).slice(0, 2).join(' | ');
    log('NPC', `搭话 [${kind}] ${str(specialNpc.name)} (${id}) -> ${reply}`, { ok: r.ok, ms: r.ms });
    return;
  }

  // 8) 每 8 步抽查一次「故人与宿敌」与「修仙纪传记」（核验 enc_* 真名解析与行程追踪）
  if (stepNo % 8 === 0) {
    const bRes = await api('GET', '/host/bonds');
    if (bRes.ok) {
      stats.hostAndPlayer.bondsChecked++;
      const bondList = arr(bRes.data.bonds).map(rec);
      const encBonds = bondList.filter(b => str(b.npcId).startsWith('enc_'));
      log('NPC', `检查故人与宿敌 (共 ${bondList.length} 人，含奇遇活人 ${encBonds.length} 人)`, {
        sample: bondList.slice(0, 4).map(b => `${str(b.npcName)}@${str(b.locName)}(${str(b.bondLabel)}:${num(b.score)})`)
      });
    }
    const cRes = await api('GET', '/host/chronicle?limit=20');
    if (cRes.ok) {
      stats.hostAndPlayer.chronicleChecked++;
      const entries = arr(cRes.data.entries).map(rec);
      const rawLeak = entries.filter(e => str(e.personName).startsWith('enc_'));
      if (rawLeak.length > 0) {
        stats.encounters.chronicleRawEncIdLeaks += rawLeak.length;
        recordAnomaly('chronicle_raw_enc_id', `传记出现未解析的原始 ID: ${rawLeak.map(e => str(e.personName)).join(',')}`);
      }
    }
    return;
  }

  // 9) 偶发与当地熟人闲聊（看近况/随机活计/AI 回应），其余步骤走托管单步推进游历与世界引擎
  if (obs.npcs.length > 0 && stepNo % 5 === 0) {
    const target = obs.npcs[stepNo % obs.npcs.length]!;
    const id = str(target.id);
    const r = await api('POST', '/action', { type: 'talk', id });
    bump('talk_local');
    const reply = arr(r.data.events).map(e => str(rec(e).text)).filter(Boolean).slice(0, 2).join(' | ');
    log('NPC', `日常搭话 ${str(target.name)} (${id}) @ ${obs.locName} -> ${reply}`, { ok: r.ok, ms: r.ms });
    return;
  }

  // 默认：推进托管单步（自动巡游青石镇/酒肆/药铺/铁铺/官道/山林、触发奇遇、日常随机念头与途中手记）
  const stepRes = await api('POST', '/host/step');
  bump('host_step');
  stats.hostAndPlayer.hostSteps++;
  log('ACT', `托管单步 #${stepNo} @ ${obs.locName} (第${obs.day}日 ${obs.hour}时 tick=${obs.tick})`, {
    ok: stepRes.ok, ms: stepRes.ms,
    paused: stepRes.data.paused, pauseReason: str(stepRes.data.pauseReason) || undefined,
    waiting: stepRes.data.waiting || undefined
  });
}

function finalizeSummary(): void {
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

  const summary = {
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
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8');
  log('INFO', `汇总报告已写入 ${SUMMARY_PATH}`, {
    steps: stats.steps,
    worldSpan: `day ${stats.startWorld.day}(tick ${stats.startWorld.tick}) -> day ${stats.endWorld.day}(tick ${stats.endWorld.tick})`,
    uniqueNpcs: stats.livingWorld.uniqueNpcsObserved,
    transients: stats.livingWorld.transientNpcsObserved,
    encounterNpcs: stats.livingWorld.encounterNpcsObserved,
    movedNpcs: stats.livingWorld.npcsMovedAcrossLocs,
    uniqueActivities: stats.livingWorld.uniqueActivitiesObserved,
    pairEvents: stats.livingWorld.sceneLifeEventsObserved,
    rumors: stats.livingWorld.rumorsObserved,
    doorsKnocked: stats.livingWorld.doorsKnockedCount,
    v2Seen: stats.encounters.v2ProposalsSeen,
    anomalies: stats.anomalies.length,
    http5xx: stats.http.fail5xx
  });
}

async function main(): Promise<void> {
  log('INFO', `启动活世界 NPC 自测试，目标时长 ${DURATION_MIN} 分钟`, { base: BASE, logPath: LOG_PATH });

  // 1) 健康检查
  const healthUrl = BASE.replace(/\/api$/, '') + '/health';
  const h = await fetch(healthUrl, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null);
  if (!h || !rec(h).ok) {
    log('ERR', `测试服务器不可达: ${healthUrl}`);
    process.exit(1);
  }
  log('INFO', '测试服务器健康检查通过', { version: rec(h).version, db: rec(h).db });

  // 2) 创建独立游客测试角色
  const guest = await api('POST', '/auth/guest');
  if (!guest.ok || !str(guest.data.token)) {
    log('ERR', '游客创建失败', { status: guest.status, err: guest.error });
    process.exit(1);
  }
  token = str(guest.data.token);
  const pname = '观世行者' + String(Date.now()).slice(-3);
  await api('POST', '/character/name', { name: pname });
  stats.playerName = pname;
  log('INFO', `测试角色就绪: ${pname}`);

  // 3) 配置广覆盖巡游路线（覆盖镇中/酒肆/药铺/铁铺/官道/山林/北门，方便撞见各类活人与奇遇）
  await api('PATCH', '/host/config', {
    strategy: 'travel',
    verbosity: 'brief',
    dailyAi: true,
    path: ['jiushi', 'zhenzhong', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin']
  });

  // 4) 记录基线世界时钟与 AI 用量
  const initSt = await api('GET', '/host/status');
  const initObs = observeSnapshot(rec(initSt.data.snapshot));
  stats.startWorld = { day: initObs.day, hour: initObs.hour, tick: initObs.tick };
  stats.endWorld = { ...stats.startWorld };
  const ai0 = await readAiUsage();
  stats.ai.startCalls = ai0.calls;
  stats.ai.startFallback = ai0.fallback;
  stats.ai.startInTok = ai0.inTok;
  stats.ai.startOutTok = ai0.outTok;
  await pollEventsAndRumors();

  const deadline = Date.now() + DURATION_MIN * 60 * 1000;
  let nextMilestoneAt = Date.now() + 10 * 60 * 1000;

  while (!stopRequested && Date.now() < deadline) {
    await runOneStep();
    if (Date.now() >= nextMilestoneAt) {
      const elapsedMin = Math.round((Date.now() - Date.parse(stats.startedAt)) / 60000);
      log('INFO', `阶段小结（已跑 ${elapsedMin}/${DURATION_MIN} 分钟）`, {
        steps: stats.steps,
        world: stats.endWorld,
        npcs: npcMap.size,
        transients: [...npcMap.values()].filter(x => x.kind === 'transient').length,
        encNpcs: [...npcMap.values()].filter(x => x.kind === 'encounter').length,
        movedNpcs: [...npcMap.values()].filter(x => x.locsSeen.length >= 2).length,
        activities: seenActivities.size,
        v2Seen: stats.encounters.v2ProposalsSeen,
        anomalies: stats.anomalies.length
      });
      nextMilestoneAt = Date.now() + 10 * 60 * 1000;
    }
    const remain = deadline - Date.now();
    if (remain <= 0 || stopRequested) break;
    await sleep(Math.min(randomGap(), remain));
  }

  // 收尾前最后抓一次事件流、风闻和 AI 用量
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
