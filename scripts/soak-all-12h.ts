/**
 * 12 小时全系统综合长程压测脚本（覆盖全仓库全部 14 个核心与扩展模块）。
 *
 * 覆盖内容：
 *  1. 多人账号系统（3 名同服角色 A/B/C：游客保档绑定邮箱、切号、改道号、同地互见、跨玩家隐私隔离）
 *  2. 跨地点传音玉简（world / sect:<id> / clan:<id> 鉴权、限频 429、不可见字符清洗）
 *  3. 核心修仙主环（游历/探索/搜寻/吐纳/打坐/交战/疗伤/破境/骨龄与寿元流逝/延寿丹上限）
 *  4. V2 世界奇遇引擎（7 种志向轮换与 ASP 专属解法、多步事件链、world_shift、防幻觉与多样性审计）
 *  5. 动态活人与活世界 NPC（奇遇落户冻结档案 npc_persona_seed、认人脱敏、夜休叩门、羁绊台账同步长期记忆、异地尺素与重逢）
 *  6. NPC 快捷交互面板（赠礼偏好与每日 2 次防刷、点到为止切磋、商铺买卖、大模型专属 NPC 随机互动事件与规则兜底）
 *  7. 同行小队与秘境（10 位静态 + 奇遇动态故人、友好度/信任门禁、组队进药谷试炼回合协同战、单人秘境入口与探索）
 *  8. 角色命格与后天词条（先天命格 + AI 深化冻结 + 后天词条上限与遗忘守卫）
 *  9. 城镇周期风貌志 + 核心宗门周期风波 + 江湖随机小宗门拜山论道
 * 10. 稀缺资源多人竞夺（周期补给、多人报名、唯一胜者裁定、隐私裁剪）
 * 11. 隐世家族体系（3 座防撞名家族、未识破零剧透与奇遇防泄漏、神识察微、客卿密托、多人同地引荐拜帖、AI 底蕴深化）
 * 12. 全服/宗门大型世界事件（LGE_WORLD_INCIDENT=1 + WORLD_INCIDENT_WINDOW_SCALE 缩放、worldIncidentUi 控件）
 * 13. 破隐出世跨势力战役（隐世家族 × 宗门 × 全服四阶段协同、单人上限、规则 NPC ≤50% 策应、世界变量与局势联动、幂等领功赏）
 * 14. 全局脉搏 world-pulse + 久别摘要 globalAlerts + 托管安全边界 + 周期冷重启持久化 + 内存/DB 体积遥测
 *
 * 用法：
 *   npm run soak:12h                                          # 默认跑满 12 小时（720 分钟），按 .env 决定是否走真实大模型
 *   npm run soak:12h -- --duration-min 1 --mock-ai --cycle-delay-ms 100   # 快速全功能自检
 *
 * 产物（均位于 data/，已 gitignore；使用独立临时库，绝不碰正式库 data/xiuxian.db）：
 *   data/soak-all-12h-<timestamp>.log
 *   data/soak-all-12h-<timestamp>-report.json
 *   data/soak-all-12h-<pid>.db（结束自动清理；传 --keep-db 可保留）
 *
 * 安全纪律：绝不打印或写入任何 API Key / Token 明文。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const argv = process.argv.slice(2);
function hasFlag(flag: string): boolean {
  return argv.includes(flag);
}
function argNum(flag: string, fallback: number): number {
  const i = argv.indexOf(flag);
  if (i >= 0 && i + 1 < argv.length) {
    const n = Number(argv[i + 1]);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const eq = argv.find(a => a.startsWith(flag + '='));
  if (eq) {
    const n = Number(eq.slice(flag.length + 1));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

const DURATION_MIN = argNum('--duration-min', 720);
const CYCLE_DELAY_MS = argNum('--cycle-delay-ms', 12_000);
const AI_INTERVAL_SEC = argNum('--ai-interval-sec', 45);
const MAX_AI_CALLS = argNum('--max-ai-calls', 1200);
const RESTART_INTERVAL_MIN = argNum('--restart-interval-min', 60);
const REPORT_INTERVAL_MIN = argNum('--report-interval-min', 5);
const MOCK_AI = hasFlag('--mock-ai');
const KEEP_DB = hasFlag('--keep-db');

const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const DB_FILE = `data/soak-all-12h-${process.pid}.db`;
const ART_DIR = path.join(DATA_DIR, `soak-all-12h-art-${process.pid}`);
const LOG_PATH = path.join(DATA_DIR, `soak-all-12h-${STAMP}.log`);
const REPORT_PATH = path.join(DATA_DIR, `soak-all-12h-${STAMP}-report.json`);

function loadDotEnv(): boolean {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return false;
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let val = m[2]!.trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[m[1]!] === undefined) process.env[m[1]!] = val;
  }
  return true;
}

loadDotEnv();
const hasRealAiKey = !MOCK_AI && process.env.AI_ENABLED === '1' && Boolean(
  (process.env.AI_API_KEY && process.env.AI_API_KEY.trim())
  || (process.env.AI_SLOT_FAST_API_KEY && process.env.AI_SLOT_FAST_API_KEY.trim())
);

Object.assign(process.env, {
  DB_PATH: DB_FILE,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  LGE_WORLD_INCIDENT: '1',
  WORLD_INCIDENT_WINDOW_SCALE: '0.002',
  LGE_PARTY: '1',
  RED_EDGE_PARTY_RELATION_ENABLED: '1',
  SITUATION: '1',
  LIVING_NPC_ECOSYSTEM: '1',
  WORLD_MOD_LIVING_NPC_VOICE_AI: '1',
  WORLD_MOD_DYNAMIC_MAP: '1',
  WORLD_MOD_DYNAMIC_MAP_AI: '1',
  WORLD_MOD_DYNAMIC_MAP_IMAGE_AI: '0',
  DYNAMIC_MAP_ART_DIR: ART_DIR,
  AI_ENABLED: MOCK_AI || hasRealAiKey ? '1' : '0',
  ...(MOCK_AI ? { AI_MODEL: 'mock' } : {}),
  AI_PERSONAL_DAY_LIMIT: String(Math.max(500, MAX_AI_CALLS)),
  AI_SHARED_DAY_LIMIT: String(Math.max(1500, MAX_AI_CALLS * 2))
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const eventRepo = await import('../server/src/db/repositories/event-repo.ts');
const worldRepo = await import('../server/src/db/repositories/world-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const store = await import('../server/src/domain/store.ts');
const { SECTS } = await import('../server/src/domain/data/sects.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');
const { ensureSectMembership } = await import('../server/src/domain/sect-membership.ts');
const { initialSituation } = await import('../server/src/domain/situation.ts');
const { HEISHUI_SURGE } = await import('../server/src/domain/data/world-incidents.ts');
const { REALM_TOKEN } = await import('../server/src/domain/data/secret-realms.ts');
const { partyDungeon } = await import('../server/src/domain/data/party-dungeons.ts');
const { partyEntryLoc } = await import('../server/src/domain/party/entry.ts');
const free = await import('../server/src/game/free-encounter.ts');
const hostRunner = await import('../server/src/game/host-runner.ts');
const traitsSvc = await import('../server/src/game/player-traits-service.ts');
const townSvc = await import('../server/src/game/town-gazette-service.ts');
const sectSvc = await import('../server/src/game/dynamic-sects-service.ts');
const clanSvc = await import('../server/src/game/hidden-clans-service.ts');
const campSvc = await import('../server/src/game/clan-campaigns-service.ts');
const chatSvc = await import('../server/src/game/world-chat-service.ts');
const scarceSvc = await import('../server/src/game/scarce-resources.ts');
const wiRuntime = await import('../server/src/game/world-incident-runtime.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const letters = await import('../server/src/game/personal-letter.ts');
const returnSummary = await import('../server/src/game/return-summary.ts');
const worldPulse = await import('../server/src/game/world-pulse.ts');
const npcInteract = await import('../server/src/game/npc-interaction-service.ts');
const dynMapReg = await import('../server/src/domain/dynamic-map-registry.ts');
const { playerAgeViewOf, npcAgeProfileOf } = await import('../server/src/domain/age-lifespan.ts');
const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
const { isNpcAliveAt } = await import('../server/src/domain/personality.ts');
const { LOCATIONS } = await import('../server/src/domain/world-data.ts');
const {
  MAX_STORED_BOUNTIES,
  MAX_STORED_CONFLICTS,
  MAX_STORED_FACTION_OPS,
  MAX_STORED_GATHERINGS,
  MAX_STORED_RUMORS,
  MAX_STORED_TROUPES,
  activeTroupesOf,
  formNpcTroupe,
  harvestLivingRumors,
  mutateNpcEntity,
  openBountiesOf,
  openConflictsOf,
  openFactionOpsOf,
  openGatheringsOf,
  openNpcConflict,
  openNpcFactionOp,
  postCraftBountyForNpc,
  stage2StateOf,
  stage3StateOf,
  startNpcGathering
} = await import('../server/src/domain/living-npc/index.ts');
const { polishLivingNpcCopy } = await import('../server/src/game/living-npc/index.ts');

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

const logStream = fs.createWriteStream(LOG_PATH, { flags: 'a', encoding: 'utf8' });
function log(level: 'INFO' | 'CHECK' | 'CYCLE' | 'AI' | 'RESTART' | 'WARN' | 'ERR', msg: string, meta?: Record<string, unknown>): void {
  const line = `[${new Date().toISOString()}] [${level}] ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  logStream.write(line + '\n');
  if (level !== 'CHECK') console.log(line);
}

interface Finding {
  ts: string;
  module: string;
  severity: 'error' | 'warn';
  detail: string;
  sample?: string;
}

const findings: Finding[] = [];
const moduleStats: Record<string, { runs: number; passed: number; failed: number; lastOkAt?: string }> = {};
function recordModule(mod: string, ok: boolean, detail?: string, sample?: string) {
  const st = (moduleStats[mod] ??= { runs: 0, passed: 0, failed: 0 });
  st.runs++;
  if (ok) {
    st.passed++;
    st.lastOkAt = new Date().toISOString();
  } else {
    st.failed++;
    findings.push({
      ts: new Date().toISOString(),
      module: mod,
      severity: 'error',
      detail: detail ?? 'assertion_failed',
      ...(sample ? { sample: sample.slice(0, 140) } : {})
    });
    if (findings.length > 500) findings.splice(0, findings.length - 500);
    log('ERR', `[${mod}] ${detail ?? 'assertion_failed'}`, sample ? { sample: sample.slice(0, 100) } : undefined);
  }
}

function recordWarn(mod: string, detail: string, sample?: string) {
  findings.push({
    ts: new Date().toISOString(),
    module: mod,
    severity: 'warn',
    detail,
    ...(sample ? { sample: sample.slice(0, 140) } : {})
  });
  if (findings.length > 500) findings.splice(0, findings.length - 500);
  log('WARN', `[${mod}] ${detail}`);
}

function scanText(mod: string, text: string | undefined | null) {
  if (!text) return;
  const m = text.match(HALLUCINATION_SCAN_RE);
  if (m) recordModule(mod, false, `发现疑似幻觉或破壁词「${m[0]}」`, text);
}

function installMockAiProvider(): void {
  if (!MOCK_AI) return;
  gateway.setAiProvider({
    id: 'mock',
    model: 'mock',
    async call(req) {
      const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
      if (req.kind === 'free_encounter_proposal') {
        const snap = JSON.parse(req.view.ruleText) as Record<string, unknown>;
        const loc = String((snap.player as Record<string, unknown>).loc);
        const focus = snap.interaction_focus as { npc_id?: string; npc_name?: string } | undefined;
        const present = (snap.present_npcs as Array<{ id: string; name: string }>) ?? [];
        const pickNpc = focus?.npc_id ? { id: focus.npc_id, name: focus.npc_name ?? '故人' } : present[0];
        const locName = LOCATIONS[loc]?.name ?? '山野';
        const title = pickNpc ? `与${pickNpc.name}偶谈` : `${locName}行旅见闻`;
        const narrative = pickNpc
          ? `你在${locName}歇脚时，巧遇${pickNpc.name}正临风凝思，衣袖随山风轻拂。见你行来，${pickNpc.name}神色微缓，顺势提起眼下修行与近处风物，语气温和却似暗藏试探。`
          : `${locName}薄雾渐散，青石古道旁松柏苍翠，偶有清风拂过石阶。你驻足细察四周气机流转，发觉林影深处似有一丝灵韵起伏，静待有心人一探究竟。`;
        const involved = pickNpc ? [{ kind: 'npc', id: pickNpc.id, role: 'source' }] : [];
        const effectsA = pickNpc
          ? [{ type: 'relation_delta', magnitude: 'small', target: pickNpc.id }, { type: 'cult_gain', magnitude: 'small' }]
          : [{ type: 'cult_gain', magnitude: 'small' }];
        const json = {
          schema_version: 2, event_type: 'social', tone: 'warm', title, narrative,
          involved_location_id: loc, involved_npcs: involved,
          choices: [
            { id: 'A', label: '沉心应对细细体悟', intent_tag: 'talk', risk_level: 'low', cost_hint: '稍费心神', check_req: { attr: 'insight', dc: 6 }, effects: effectsA },
            { id: 'B', label: '拱手辞别继续前行', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不作多留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
          ]
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'player_trait_forge') {
        const json = { name: '松风问道', summary: '久历山野风霜，心境愈发沉静通透，临事不惊。', foreshadow: '他日重逢旧友时，或将再起一番道缘。' };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'town_gazette') {
        const json = {
          title: '青石晨雾商旅渐兴',
          sketch: '清晨薄雾绕着青石镇屋檐缓步散去，街口茶摊热气升腾，往来行脚客商三三两两聚在石阶旁歇脚闲谈。',
          rumors: ['茶客低声说起近日山道清静了不少，采药人早早便背篓进了山。', '铺子里几家掌柜正商议备足干粮药草，好迎候过往修士。']
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'sect_affair_gen') {
        const json = {
          title: '山门演武切磋渐盛',
          notice: '宗门演武台近日风气清朗，外门弟子清晨多结伴温习剑诀与吐纳心法，执事亦偶来指点一二。',
          rumors: ['同门私下议论，近来山间灵气颇为平和，正是静修打底的好时节。', '有人听闻丹房药圃近来收成颇佳，门中用度宽裕了许多。']
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'dynamic_sect_forge') {
        const json = {
          name: '清岚剑庐', creed: '守静养锋，不争虚名，以剑证心。',
          intro: '隐于山岚松涛之间的清幽剑庐，石阶古朴，竹影婆娑，偶有散修慕名登门切磋剑意。',
          leaderName: '裴观澜', signatureArt: '松岚归流剑'
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'hidden_clan_forge') {
        const pld = JSON.parse(req.view.ruleText) as { surname: string };
        const s = pld.surname;
        const json = {
          name: `${s}氏隐庐`, creed: '藏锋避世，守脉传灯，非大劫不显于世。',
          secretIntro: `隐于山雾深处的${s}氏旧族，世代闭门参研古术，外人纵然行经近旁，亦只觉林气森然难辨门庭。`,
          patriarchName: `${s}怀瑾`, elderName: `${s}松年`, heirloomArt: '玄雾藏锋诀'
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'npc_persona_seed') {
        const json = {
          appearance: '青衫微旧，眉目沉静，腰间悬一枚素色旧玉。',
          speechStyle: '言简意赅，语气温和却自有分寸。',
          backstory: '早年游历山川采药问途，后在青石镇一带暂驻静修。',
          obsession: '盼寻得一处清静灵脉，补全师门残卷。'
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'dynamic_place_forge') {
        const payload = JSON.parse(req.view.ruleText) as { node_count?: number; anchor_name?: string };
        const n = Number(payload.node_count ?? 1);
        const baseNode = { name: '幽松古泉坡', desc: '松林尽头斜出一道青石古坡，岩缝间清泉涓涓，林风微寒，偶见散修旧年留下的石刻记号。' };
        const nodes = n >= 2
          ? [{ name: '苔径岔口', desc: '一条布满青苔的幽窄小径隐在乱石之间，两旁蕨草齐膝，往前似通山腹幽处。' }, baseNode]
          : [baseNode];
        const json = {
          branch_title: '幽松古泉坡',
          lore: '镇外林深处藏着一方旧年散修汲水悟道的石坡，近来山雾消散方显行迹。',
          discovery_receipt: `你拨开${payload.anchor_name ?? '林边'}茂密松枝，显出一条古径通往【{place}】。`,
          nodes,
          feature_name: '古松灵泉',
          feature_desc: '青石岩隙渗出一汪清冽山泉，水波微澜，令人心神一清。',
          poem_line: '幽松隐古径，石隙漱清泉',
          palette: 'mist_jade'
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (req.kind === 'living_npc_voice') {
        let ruleFacts = '青石镇街市风物依旧，往来人物各自忙碌。';
        try {
          const p = JSON.parse(req.view.ruleText ?? '{}') as { rule_facts?: string };
          if (p.rule_facts) ruleFacts = p.rule_facts;
        } catch { /* ignore */ }
        const text = ruleFacts.length >= 18 ? ruleFacts.slice(0, 160) : `${ruleFacts}，四下行人听罢皆略作停留。`;
        const json = { text };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      return { ...reply, text: '清风徐来，山道复归宁静。' };
    }
  });
}

const START_MS = Date.now();
const DEADLINE_MS = START_MS + DURATION_MIN * 60_000;
let stopRequested = false;
process.on('SIGINT', () => { stopRequested = true; log('INFO', '收到 SIGINT，准备安全收尾并落盘报告…'); });
process.on('SIGTERM', () => { stopRequested = true; log('INFO', '收到 SIGTERM，准备安全收尾并落盘报告…'); });

let app: ReturnType<typeof buildApp> | undefined;
let cycles = 0;
let coldRestarts = 0;
let aiTriggerCount = 0;
let lastAiTriggerAt = 0;
let lastRestartAt = START_MS;
let lastReportAt = START_MS;
let partyReqSeq = 0;

const metrics = {
  encountersResolved: 0,
  npcEventsTriggered: 0,
  npcEventsAi: 0,
  npcEventsRule: 0,
  giftsSent: 0,
  sparsDone: 0,
  partyDungeonsEntered: 0,
  partyRoundsPlayed: 0,
  secretRealmSteps: 0,
  chatMessagesSent: 0,
  clansProbed: 0,
  clanInteracts: 0,
  clanReferrals: 0,
  campaignsCompleted: 0,
  worldIncidentsEvaluated: 0,
  scarceBidded: 0,
  gazettesChecked: 0,
  dynamicSectVisits: 0,
  dynamicFrontierBranches: 0,
  dynamicFrontierQuests: 0,
  dynamicFeatureClaims: 0,
  dynamicArtChecks: 0,
  livingTicksEvolved: 0,
  livingActionsDone: 0,
  livingVoiceTried: 0,
  livingVoiceUpgraded: 0,
  livingVoiceFallback: 0,
  hostStepsRun: 0,
  peakHeapMb: 0,
  peakRssMb: 0,
  dbSizeKb: 0
};

const ASPIRATIONS = ['sword', 'alchemy', 'wander', 'cultivate', 'trade', 'sect', 'outlaw'] as const;
const TOUR_LOCS = ['jiushi', 'zhenzhong', 'yaopu', 'tiepu', 'guandao', 'shanlin', 'wangyunpo', 'hs_waiyan'] as const;

function canRunAiNow(): boolean {
  if (!gateway.isAiEnabled()) return false;
  if (aiTriggerCount >= MAX_AI_CALLS) return false;
  if (MOCK_AI) return true;
  return (Date.now() - lastAiTriggerAt) >= AI_INTERVAL_SEC * 1000;
}
function markAiUsed(): void {
  aiTriggerCount++;
  lastAiTriggerAt = Date.now();
}

function updateTelemetry(): void {
  const mem = process.memoryUsage();
  metrics.peakHeapMb = Math.max(metrics.peakHeapMb, Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10);
  metrics.peakRssMb = Math.max(metrics.peakRssMb, Math.round((mem.rss / 1024 / 1024) * 10) / 10);
  const fullDb = path.join(ROOT, DB_FILE);
  if (fs.existsSync(fullDb)) {
    metrics.dbSizeKb = Math.round(fs.statSync(fullDb).size / 1024);
  }
}

interface AiUsageKindSummary {
  kind: string;
  total: number;
  ok: number;
  failed: number;
  fallback: number;
  avgMs: number;
  maxMs: number;
  inputTokens: number;
  outputTokens: number;
}

function queryAiUsageSummary(): {
  totalCalls: number;
  okCalls: number;
  failedCalls: number;
  fallbackCalls: number;
  avgLatencyMs: number;
  maxLatencyMs: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  byKind: AiUsageKindSummary[];
} {
  try {
    const db = driver.getDb();
    const rows = db.prepare(`
      SELECT kind,
             COUNT(*) AS total,
             SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_cnt,
             SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS fail_cnt,
             SUM(CASE WHEN fallback = 1 THEN 1 ELSE 0 END) AS fb_cnt,
             ROUND(AVG(COALESCE(latency, 0))) AS avg_ms,
             MAX(COALESCE(latency, 0)) AS max_ms,
             SUM(COALESCE(input_tokens, 0)) AS in_tok,
             SUM(COALESCE(output_tokens, 0)) AS out_tok
      FROM ai_usage
      WHERE source != 'rule'
      GROUP BY kind
      ORDER BY total DESC
    `).all() as Array<Record<string, unknown>>;
    const byKind: AiUsageKindSummary[] = rows.map(r => ({
      kind: String(r.kind ?? 'unknown'),
      total: Number(r.total ?? 0),
      ok: Number(r.ok_cnt ?? 0),
      failed: Number(r.fail_cnt ?? 0),
      fallback: Number(r.fb_cnt ?? 0),
      avgMs: Number(r.avg_ms ?? 0),
      maxMs: Number(r.max_ms ?? 0),
      inputTokens: Number(r.in_tok ?? 0),
      outputTokens: Number(r.out_tok ?? 0)
    }));
    const totRow = db.prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_cnt,
             SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS fail_cnt,
             SUM(CASE WHEN fallback = 1 THEN 1 ELSE 0 END) AS fb_cnt,
             ROUND(AVG(COALESCE(latency, 0))) AS avg_ms,
             MAX(COALESCE(latency, 0)) AS max_ms,
             SUM(COALESCE(input_tokens, 0)) AS in_tok,
             SUM(COALESCE(output_tokens, 0)) AS out_tok
      FROM ai_usage
      WHERE source != 'rule'
    `).get() as Record<string, unknown> | undefined;
    return {
      totalCalls: Number(totRow?.total ?? 0),
      okCalls: Number(totRow?.ok_cnt ?? 0),
      failedCalls: Number(totRow?.fail_cnt ?? 0),
      fallbackCalls: Number(totRow?.fb_cnt ?? 0),
      avgLatencyMs: Number(totRow?.avg_ms ?? 0),
      maxLatencyMs: Number(totRow?.max_ms ?? 0),
      totalInputTokens: Number(totRow?.in_tok ?? 0),
      totalOutputTokens: Number(totRow?.out_tok ?? 0),
      byKind
    };
  } catch {
    return {
      totalCalls: 0, okCalls: 0, failedCalls: 0, fallbackCalls: 0,
      avgLatencyMs: 0, maxLatencyMs: 0, totalInputTokens: 0, totalOutputTokens: 0, byKind: []
    };
  }
}

function writeReport(status: 'running' | 'completed' | 'interrupted' | 'failed'): void {
  updateTelemetry();
  const elapsedMin = Math.round(((Date.now() - START_MS) / 60_000) * 100) / 100;
  const errorCount = findings.filter(f => f.severity === 'error').length;
  const warnCount = findings.filter(f => f.severity === 'warn').length;
  const totalChecks = Object.values(moduleStats).reduce((s, m) => s + m.runs, 0);
  const passedChecks = Object.values(moduleStats).reduce((s, m) => s + m.passed, 0);
  const aiUsage = queryAiUsageSummary();
  const report = {
    status,
    startedAt: new Date(START_MS).toISOString(),
    updatedAt: new Date().toISOString(),
    targetDurationMin: DURATION_MIN,
    elapsedMin,
    aiMode: MOCK_AI ? 'mock' : hasRealAiKey ? 'real_llm' : 'rule_only',
    aiModel: MOCK_AI ? 'mock' : (process.env.AI_MODEL ?? 'unknown'),
    cycles,
    coldRestarts,
    aiTriggerCount,
    summary: {
      totalChecks,
      passedChecks,
      failedChecks: totalChecks - passedChecks,
      errorCount,
      warnCount,
      passRatePct: totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 10000) / 100 : 100
    },
    aiUsage,
    metrics,
    modules: moduleStats,
    recentFindings: findings.slice(-40),
    logPath: LOG_PATH,
    reportPath: REPORT_PATH
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
}

async function partyAct(token: string, ctl: { type: string; payload: Record<string, unknown> }) {
  const payload = { ...ctl.payload, requestId: `soak_p_${++partyReqSeq}` };
  return app!.inject({
    method: 'POST', url: '/api/action',
    headers: { 'x-token': token },
    payload: { type: ctl.type, text: JSON.stringify(payload) }
  });
}

async function waitGatewayIdle(maxWaitMs = 15_000): Promise<void> {
  const limit = Date.now() + maxWaitMs;
  while (gateway.remoteGatewayInFlight() > 0 && Date.now() < limit) {
    await new Promise(r => setTimeout(r, 150));
  }
}

async function sleepInterruptible(ms: number): Promise<void> {
  const end = Math.min(DEADLINE_MS, Date.now() + ms);
  while (!stopRequested && Date.now() < end) {
    await new Promise(r => setTimeout(r, Math.min(500, Math.max(10, end - Date.now()))));
  }
}

try {
  log('INFO', '=== 启动 12 小时全系统综合长程压测 ===', {
    durationMin: DURATION_MIN,
    cycleDelayMs: CYCLE_DELAY_MS,
    aiMode: MOCK_AI ? 'mock' : hasRealAiKey ? 'real_llm' : 'rule_only',
    aiIntervalSec: AI_INTERVAL_SEC,
    maxAiCalls: MAX_AI_CALLS,
    restartIntervalMin: RESTART_INTERVAL_MIN,
    logPath: LOG_PATH,
    reportPath: REPORT_PATH
  });

  runtime.bootstrap();
  installMockAiProvider();
  app = buildApp();

  // 初始化 3 名同服角色 A（青云宗客卿主测）/ B（同服联机协作伙伴）/ C（未识破隐私对照角色）
  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'soakb@example.com', password: 'password123' } })).json() as { token: string; player: { id: string } };
  const gC = (await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'soakc@example.com', password: 'password456' } })).json() as { token: string; player: { id: string } };

  let tokenA = gA.token;
  const idA = gA.player.id;
  const tokenB = gB.token, idB = gB.player.id;
  const tokenC = gC.token, idC = gC.player.id;

  // 1) 启动阶段一次性验收：游客 A 绑定邮箱保档 + 错密码 401 + 改道号 + 青云宗入宗
  {
    const bind = await app.inject({
      method: 'POST', url: '/api/auth/bind-email',
      headers: { 'x-token': tokenA },
      payload: { email: 'soaka@example.com', password: 'password123' }
    });
    const badLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'soaka@example.com', password: 'wrong' } });
    const okLogin = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'soaka@example.com', password: 'password123' } });
    if (okLogin.statusCode === 200) tokenA = (okLogin.json() as { token: string }).token;
    const rename = await app.inject({ method: 'POST', url: '/api/character/name', headers: { 'x-token': tokenA }, payload: { name: '林清远' } });
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { 'x-token': tokenA } });
    const meOk = me.statusCode === 200 && (me.json() as { player?: { email?: string; name?: string } }).player?.email === 'soaka@example.com';
    recordModule('multiplayer_auth', bind.statusCode === 200 && badLogin.statusCode === 401 && okLogin.statusCode === 200 && rename.statusCode === 200 && meOk, '账号绑定/登录/改名校验失败');

    const qyAdm = SECTS.qingyun!.admission;
    for (const pid of [idA, idB]) {
      const p = players.loadPlayerById(pid)!;
      p.realm = Math.max(2, qyAdm.minRealm);
      p.cultivation = stageFromLegacyRealm(p.realm);
      p.cult = 0;
      p.stones = 300;
      p.flags.fate = { ...(p.flags.fate ?? { root: 12, body: 12, insight: 12, sense: 18, luck: 12 }), sense: 18 };
      store.addItem(p, '灵芝草', 10);
      store.addItem(p, '干粮', 10);
      store.addItem(p, '疗伤丹', 10);
      store.addItem(p, REALM_TOKEN, 10);
      if (pid === idA) {
        p.quests[qyAdm.questLine] = Math.max(p.quests[qyAdm.questLine] ?? 0, qyAdm.minStage);
        ensureSectMembership(p);
      }
      players.savePlayer(p);
    }
    const w0 = runtime.world();
    if (!w0.situation) w0.situation = initialSituation(w0.day);
    w0.hour = 5;
    worldRepo.saveWorld(w0);
  }

  writeReport('running');

  // 主长程循环（持续到目标时长到期或人工中断）
  while (!stopRequested && Date.now() < DEADLINE_MS) {
    cycles++;
    // 走真实世界演化引擎（worldTick + 全部 14 个活世界 NPC 领域插件 + 异步 AI 润色/认知派发）
    // 每轮推进 4 刻，若落入深夜（0/1/2）则顺延至卯/辰时，确保每 2~3 轮稳定跨子时触发 onWorldDay 且白天交互顺畅
    for (let t = 0; t < 4; t++) {
      runtime.evolveWorldOnce();
      metrics.livingTicksEvolved++;
    }
    while (runtime.world().hour < 3) {
      runtime.evolveWorldOnce();
      metrics.livingTicksEvolved++;
    }
    const w = runtime.world();

    // 补充测试物资与气血，保证 12 小时内不断流（不破坏任何真实扣减断言）
    for (const pid of [idA, idB]) {
      const p = players.loadPlayerById(pid)!;
      if (p.hp < Math.floor(p.hpMax * 0.5)) p.hp = p.hpMax;
      if (p.stones < 60) p.stones += 120;
      if (store.itemCount(p, '灵芝草') < 2) store.addItem(p, '灵芝草', 4);
      if (store.itemCount(p, '干粮') < 2) store.addItem(p, '干粮', 4);
      if (store.itemCount(p, REALM_TOKEN) < 2) store.addItem(p, REALM_TOKEN, 3);
      players.savePlayer(p);
    }

    // ── 模块 1：跨地点传音玉简（world + sect + clan 权限与防刷）──
    try {
      chatSvc.resetWorldChatCooldownForTests();
      const sWorld = await app.inject({
        method: 'POST', url: '/api/world-chat', headers: { 'x-token': tokenA },
        payload: { channel: 'world', text: `第${cycles}轮巡游\u200b问候诸位道友` }
      });
      const rWorldB = await app.inject({ method: 'GET', url: '/api/world-chat?channel=world', headers: { 'x-token': tokenB } });
      const rSectA = await app.inject({ method: 'GET', url: '/api/world-chat?channel=sect:qingyun', headers: { 'x-token': tokenA } });
      const rSectC = await app.inject({ method: 'GET', url: '/api/world-chat?channel=sect:qingyun', headers: { 'x-token': tokenC } });
      const worldMsgs = (rWorldB.json() as { messages?: Array<{ text: string }> }).messages ?? [];
      const scrubbedOk = worldMsgs.some(m => m.text.includes(`第${cycles}轮巡游问候诸位道友`));
      if (sWorld.statusCode === 200) metrics.chatMessagesSent++;
      recordModule('world_chat', sWorld.statusCode === 200 && scrubbedOk && rSectA.statusCode === 200 && rSectC.statusCode === 403, '跨地点传音或频道鉴权异常');
    } catch (e) {
      recordModule('world_chat', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 2：核心游历 / 托管单步 / 骨龄寿元一致性 ──
    try {
      const targetLoc = TOUR_LOCS[cycles % TOUR_LOCS.length]!;
      const pA = players.loadPlayerById(idA)!;
      pA.loc = targetLoc;
      players.savePlayer(pA);
      repo.saveProgress(idA, w.tick, { ...repo.progressOf(idA, w.tick), aspiration: ASPIRATIONS[cycles % ASPIRATIONS.length]! });

      const stepRes = await hostRunner.hostStep(idA);
      metrics.hostStepsRun++;
      const freshA = players.loadPlayerById(idA)!;
      const ageA = playerAgeViewOf(freshA, w.day);
      const dynIds = Object.keys(w.npcDefs ?? {}).slice(0, 3);
      const dynAgeOk = dynIds.every(id => {
        const def = npcDefOf(w, id);
        return def ? npcAgeProfileOf(w, id, def.realm ?? 0).ageYears >= 10 : true;
      });
      recordModule('core_host_age', stepRes.ok !== false && ageA.ageYears >= 18 && ageA.lifespanMax >= 80 && dynAgeOk, '托管单步或骨龄寿元一致性异常');
      // 若托管因奇遇/普通事件暂停，先清理以免阻塞后续专项测试
      if (free.getPendingFreeEncounter(idA)) {
        const pend = free.getPendingFreeEncounter(idA)!;
        const choiceId = pend.proposal.choices[0]?.id ?? 'A';
        const r = await app.inject({ method: 'POST', url: '/api/free-encounter/resolve', headers: { 'x-token': tokenA }, payload: { choiceId, event_id: pend.event_id } });
        if (r.statusCode === 200) {
          metrics.encountersResolved++;
          scanText('free_encounter', String((r.json() as { narration?: string; ruleText?: string }).narration ?? ''));
        } else {
          free.discardFreeEncounter(idA);
        }
      }
      const pAfter = players.loadPlayerById(idA)!;
      if (pAfter.flags.encounter) { delete pAfter.flags.encounter; players.savePlayer(pAfter); }
      if (pAfter.flags.battle) { delete pAfter.flags.battle; players.savePlayer(pAfter); }
    } catch (e) {
      recordModule('core_host_age', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 3：NPC 快捷交互（赠礼、点到为止切磋、商铺、AI 专属随机人物事件）──
    try {
      const pA = players.loadPlayerById(idA)!;
      pA.loc = 'yaopu';
      players.savePlayer(pA);
      w.npc.chenyaoshi!.loc = 'yaopu';
      w.npc.chenyaoshi!.departed = false;

      const viewRes = npcInteract.inspectNpcInteraction(idA, 'chenyaoshi');
      const viewOk = viewRes.ok && viewRes.view.shop.hasShop && viewRes.view.party.recruitable;
      if (viewRes.ok && viewRes.view.gift.canGift) {
        const gRes = npcInteract.giftNpcItem(idA, 'chenyaoshi', '灵芝草');
        if (gRes.ok) { metrics.giftsSent++; scanText('npc_interact', gRes.text); }
      }
      if (viewRes.ok && viewRes.view.spar.canSpar) {
        const spRes = npcInteract.friendlySparWithNpc(idA, 'chenyaoshi');
        if (spRes.ok) { metrics.sparsDone++; scanText('npc_interact', spRes.text); }
      }
      // 触发大模型/规则专属 NPC 随机互动事件（按 AI 节奏节流）
      if (!free.getPendingFreeEncounter(idA) && free.npcInteractEventCooldownLeft(idA) === 0) {
        const allowAi = canRunAiNow();
        const prevModFlag = process.env.WORLD_MOD_FREE_ENCOUNTER_AI;
        if (!allowAi) process.env.WORLD_MOD_FREE_ENCOUNTER_AI = '0';
        const evRes = await npcInteract.requestNpcInteractionEvent(idA, 'chenyaoshi');
        if (prevModFlag === undefined) delete process.env.WORLD_MOD_FREE_ENCOUNTER_AI;
        else process.env.WORLD_MOD_FREE_ENCOUNTER_AI = prevModFlag;
        if (evRes.ok) {
          metrics.npcEventsTriggered++;
          if (evRes.source === 'ai') { metrics.npcEventsAi++; markAiUsed(); }
          else metrics.npcEventsRule++;
          scanText('npc_ai_event', evRes.proposal.title + ' ' + evRes.proposal.narrative);
          const resolved = await app.inject({
            method: 'POST', url: '/api/free-encounter/resolve', headers: { 'x-token': tokenA },
            payload: { choiceId: evRes.proposal.choices[0]?.id ?? 'A', event_id: evRes.event_id }
          });
          if (resolved.statusCode === 200) {
            metrics.encountersResolved++;
            scanText('npc_ai_event', String((resolved.json() as { narration?: string }).narration ?? ''));
          } else {
            free.discardFreeEncounter(idA);
          }
        }
      }
      recordModule('npc_interaction', viewOk, 'NPC 快捷交互视图或操作异常');
    } catch (e) {
      recordModule('npc_interaction', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 4：同行小队（友好度门禁 + NPC 组队进秘境回合战）& 单人秘境入口 ──
    if (cycles % 2 === 1) {
      try {
        const yaogu = partyDungeon('yaogu_party')!;
        const entryLoc = partyEntryLoc(yaogu)!;
        const pA = players.loadPlayerById(idA)!;
        pA.loc = entryLoc;
        players.savePlayer(pA);
        w.npc.chenyaoshi!.loc = entryLoc;
        w.npc.chenyaoshi!.departed = false;
        w.npc.chenyaoshi!.relation = { ...(w.npc.chenyaoshi!.relation ?? {}), [idA]: { score: 10, familiarity: 6, trust: 5, affinity: 5 } };

        const snap0 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
        const srOk = !!snap0.secretRealm?.entrance && snap0.secretRealm.entrance.key === 'yaogu';
        if (snap0.partyUi && !snap0.partyUi.active) {
          // 若未建队先建队
          const createCtl = snap0.partyUi.controls.find(c => c.type === 'party_create' && c.enabled);
          if (createCtl) await partyAct(tokenA, createCtl);
          // 邀陈药师入队
          const snap1 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
          const invCtl = snap1.partyUi?.candidates.find(c => c.id === 'npc:chenyaoshi')?.control;
          if (invCtl?.enabled) await partyAct(tokenA, invCtl);
          // 确认准备并进入试炼（当日有次数时）
          const snap2 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
          const readyCtl = snap2.partyUi?.preparation?.controls.find(c => c.type === 'party_ready' && c.enabled);
          if (readyCtl) await partyAct(tokenA, readyCtl);
          const snap3 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
          const enterCtl = snap3.partyUi?.preparation?.controls.find(c => c.type === 'party_enter' && c.enabled);
          if (enterCtl) {
            const er = await partyAct(tokenA, enterCtl);
            if (er.statusCode === 200) metrics.partyDungeonsEntered++;
          }
        }
        // 若正在试炼交手，推进 1~2 回合然后安全收束（或退出，保证不锁死其它测试）
        const snapFight = runtime.buildSnapshot(players.loadPlayerById(idA)!);
        if (snapFight.partyUi?.active && snapFight.partyUi.battle) {
          const rCtl = snapFight.partyUi.battle.controls.find(c => c.type === 'party_round' && c.enabled);
          if (rCtl) {
            const rr = await partyAct(tokenA, rCtl);
            if (rr.statusCode === 200) metrics.partyRoundsPlayed++;
          }
          const snapExit = runtime.buildSnapshot(players.loadPlayerById(idA)!);
          const exitCtl = snapExit.partyUi?.battle?.controls.find(c => c.type === 'party_exit' && c.enabled);
          if (exitCtl) await partyAct(tokenA, exitCtl);
        }
        // 解散释放 NPC 占用
        const snapDisband = runtime.buildSnapshot(players.loadPlayerById(idA)!);
        const disCtl = snapDisband.partyUi?.controls.find(c => c.type === 'party_disband' && c.enabled);
        if (disCtl) await partyAct(tokenA, disCtl);

        // 单人秘境入口与退出轻测（玩家 B）
        const pB = players.loadPlayerById(idB)!;
        pB.loc = entryLoc;
        players.savePlayer(pB);
        const srSnapB = runtime.buildSnapshot(players.loadPlayerById(idB)!);
        if (srSnapB.secretRealm?.entrance?.ok) {
          const entRes = await app.inject({ method: 'POST', url: '/api/action', headers: { 'x-token': tokenB }, payload: srSnapB.secretRealm.entrance.action });
          if (entRes.statusCode === 200) {
            metrics.secretRealmSteps++;
            await app.inject({ method: 'POST', url: '/api/action', headers: { 'x-token': tokenB }, payload: { type: 'secret_leave' } });
          }
        }
        recordModule('party_secret_realm', srOk, '同行小队或单人秘境视图异常');
      } catch (e) {
        recordModule('party_secret_realm', false, e instanceof Error ? e.message : String(e));
      }
    }

    // ── 模块 5：隐世家族（零剧透隐私 + 察微 + 密托 + 多人同地引荐 + AI 深化）──
    try {
      const clans = clanSvc.ensureHiddenClansSync();
      const clan0 = clans[0]!;
      const pA = players.loadPlayerById(idA)!;
      pA.loc = clan0.anchorLoc;
      players.savePlayer(pA);

      // 隐私对照：若未破隐出世，C 绝不可见
      if (!clan0.revealedGlobally) {
        const visC = clanSvc.listVisibleHiddenClansForPlayer(idC);
        recordModule('hidden_clans_privacy', !visC.some(c => c.clanId === clan0.clanId), '未识破隐世家族向对照玩家 C 泄漏');
      }

      if (!clanSvc.visibleHiddenClanAtLocation(clan0.anchorLoc, idA)) {
        const pr = clanSvc.probeHiddenClan(idA);
        if (pr.ok && pr.discovered) metrics.clansProbed++;
      } else {
        const ia = clanSvc.interactHiddenClan(idA, clan0.clanId, cycles % 2 === 0 ? 'pay_respect' : 'consult_lore');
        if (ia.ok) { metrics.clanInteracts++; scanText('hidden_clans', ia.text); }
        const visA = clanSvc.visibleHiddenClanAtLocation(clan0.anchorLoc, idA);
        if (visA?.relation.canReferToday) {
          const pB = players.loadPlayerById(idB)!;
          pB.loc = clan0.anchorLoc;
          players.savePlayer(pB);
          const rf = clanSvc.issueClanReferral(idA, idB, clan0.clanId);
          if (rf.ok) metrics.clanReferrals++;
        }
        if (visA && visA.source !== 'ai' && canRunAiNow()) {
          const fg = await clanSvc.enrichHiddenClanWithAi(clan0.clanId);
          if (fg.ok && fg.upgraded) { markAiUsed(); scanText('hidden_clans', fg.clan?.secretIntro); }
        }
      }
      recordModule('hidden_clans', clans.length === 3, '隐世家族数量或查询异常');
    } catch (e) {
      recordModule('hidden_clans', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 6：跨势力破隐出世战役（四阶段多人 + 规则 NPC 协同 + 世界反哺 + 幂等领赏）──
    if (cycles % 4 === 1) {
      try {
        const activeCamps = campSvc.listClanCampaignsForPlayer(idA).filter(c => c.status === 'active');
        let campId = activeCamps[0]?.campaignId;
        if (!campId) {
          w.vars.qingyun_anomaly = Math.max(62, w.vars.qingyun_anomaly);
          const opened = campSvc.maybeTriggerClanCampaign();
          if (opened.triggered) campId = opened.campaignId;
        }
        if (campId) {
          // 推进一轮四阶段完整接力（A + B + 规则 NPC）
          for (let guard = 0; guard < 12; guard++) {
            const cur = campSvc.listClanCampaignsForPlayer(idA).find(c => c.campaignId === campId);
            if (!cur || cur.status === 'settled') break;
            const kind = cur.controls.find(c => c.enabled)?.contribKind;
            if (kind) {
              campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: kind, side: 'clan', idempotencyKey: `soak_${campId}_A_${cycles}_${guard}` });
            }
            const curB = campSvc.listClanCampaignsForPlayer(idB).find(c => c.campaignId === campId);
            if (!curB || curB.status === 'settled') break;
            const kindB = curB.controls.find(c => c.enabled)?.contribKind;
            if (kindB) {
              campSvc.contributeClanCampaign(idB, { campaignId: campId, contribKind: kindB, side: 'sect', idempotencyKey: `soak_${campId}_B_${cycles}_${guard}` });
            }
          }
          const doneCamp = campSvc.listClanCampaignsForPlayer(idA).find(c => c.campaignId === campId);
          if (doneCamp?.status === 'settled') {
            metrics.campaignsCompleted++;
            const clA = campSvc.claimClanCampaignReward(idA, campId);
            const clB = campSvc.claimClanCampaignReward(idB, campId);
            const clDup = campSvc.claimClanCampaignReward(idA, campId);
            recordModule('cross_faction_campaign', clA.ok && clB.ok && clDup.ok && clDup.alreadyClaimed === true, '战役领奖或幂等性异常');
          } else {
            recordModule('cross_faction_campaign', true);
          }
        }
      } catch (e) {
        recordModule('cross_faction_campaign', false, e instanceof Error ? e.message : String(e));
      }
    }

    // ── 模块 7：全服世界事件 + 镇志 + 宗门风波 + 江湖小宗门 + 词条 + 稀缺资源 + 全局脉搏 ──
    try {
      // 词条、镇志、宗门风波、江湖小宗门
      const innate = traitsSvc.ensureInnateTraitSync(idA);
      if (innate && innate.source !== 'ai' && canRunAiNow()) {
        const tf = await traitsSvc.enrichTraitWithAi(idA, innate.traitId);
        if (tf.ok && tf.upgraded) { markAiUsed(); scanText('player_traits', tf.trait?.summary); }
      }
      const gz = townSvc.townGazetteForLocation('zhenzhong');
      if (gz) {
        metrics.gazettesChecked++;
        scanText('town_gazette', gz.title + ' ' + gz.sketch);
        if (gz.source !== 'ai' && canRunAiNow()) {
          const gr = await townSvc.enrichTownGazetteWithAi('zhenzhong');
          if (gr.ok && gr.upgraded) { markAiUsed(); scanText('town_gazette', gr.gazette?.sketch); }
        }
      }
      const af = sectSvc.sectAffairForLocation('sect_arena');
      if (af) scanText('sect_affair', af.title + ' ' + af.notice);
      const dsects = sectSvc.listDynamicSectsForPlayer(idA);
      if (dsects.length > 0) {
        const ds = dsects[cycles % dsects.length]!;
        const pA = players.loadPlayerById(idA)!;
        pA.loc = ds.anchorLoc;
        players.savePlayer(pA);
        const vis = sectSvc.visitDynamicSect(idA, ds.sectId, 'visit');
        if (vis.ok) metrics.dynamicSectVisits++;
      }

      // 稀缺资源周期补给与多方竞夺
      scarceSvc.replenishPeriodicScarceResource();
      const scList = scarceSvc.listScarceResources(idA);
      const openSc = scList.find(s => s.status === 'open' && !s.myClaim);
      if (openSc) {
        const pA = players.loadPlayerById(idA)!;
        pA.loc = openSc.loc;
        players.savePlayer(pA);
        const bid = scarceSvc.bidScarceResource(idA, openSc.resourceId);
        if (bid.ok) metrics.scarceBidded++;
      }

      // 全服世界事件巡检（首轮开一件 heishui_surge，后续持续评估推进）
      const wiView = wiRuntime.worldIncidentView(idA, { world: w, nowUtc: Date.now(), worldFrozen: false }, players.loadPlayerById(idA)!);
      if (wiView.incidents.length === 0) {
        const causeId = eventRepo.appendEventsWithIds(w, [{ t: 'bad', actor: 'system', loc: 'hs_waiyan', audience: 'world', memo: true, text: '黑水泽妖气翻涌。' }]).ids[0]!;
        wiRuntime.openWorldIncident({ world: w, nowUtc: Date.now(), worldFrozen: false }, {
          templateId: HEISHUI_SURGE.id, causeEventIds: [causeId], rootCauseId: 'route_unsafe:' + causeId, hop: 0, triggerFactTrue: true
        });
      } else {
        wiRuntime.evaluateWorldIncidents({ world: w, nowUtc: Date.now(), worldFrozen: false });
        metrics.worldIncidentsEvaluated++;
      }

      // 全局脉搏 + 久别摘要 + 羁绊隐私隔离校验
      const pulse = worldPulse.activeGlobalPulseOf(w, { loc: 'zhenzhong', player: players.loadPlayerById(idA)! });
      const rsA = returnSummary.buildReturnSummary(idA);
      const bondsA = bonds.listNpcBonds(idA);
      const bondsC = bonds.listNpcBonds(idC);
      const isolated = !bondsC.some(b => b.npcId === 'chenyaoshi' && b.score >= 6);
      // 偶发检查故人来信逻辑无异常
      const pForLetter = players.loadPlayerById(idA);
      if (pForLetter) letters.deliverLetter(pForLetter, w);
      recordModule('world_systems_consistency', !!pulse && !!rsA && bondsA.length >= 1 && isolated, '世界子系统一致性或隐私隔离异常');
    } catch (e) {
      recordModule('world_systems_consistency', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 8：动态长图 Phase 1 & 2（NPC 探秘委托长图/复用 + 双轨水墨卷轴 + 深处奇物幂等交互）──
    try {
      const stRes = await app.inject({ method: 'GET', url: '/api/dynamic-map/status', headers: { 'x-token': tokenA } });
      const stBody = stRes.json() as Record<string, unknown>;
      let dynOk = stRes.statusCode === 200 && stBody.ok === true && stBody.enabled === true;

      // 让王掌柜保持清醒在悦来酒肆，测试玩家 A 接取探秘委托并开辟/复用动态地界
      const curW = runtime.world();
      if (curW.npc.wangzhanggui) {
        curW.npc.wangzhanggui.loc = 'jiushi';
        curW.npc.wangzhanggui.departed = false;
      }
      const prevHour = curW.hour;
      if (curW.hour < 3) curW.hour = 5;

      if (dynMapReg.listDynamicBranches().length === 0) {
        const pA0 = players.loadPlayerById(idA)!;
        const origLocA = pA0.loc;
        pA0.loc = 'jiushi';
        players.savePlayer(pA0);
        const fqRes = await app.inject({ method: 'POST', url: '/api/host/npc/wangzhanggui/frontier-quest', headers: { 'x-token': tokenA } });
        const fqBody = fqRes.json() as Record<string, unknown>;
        if (fqRes.statusCode === 200 && fqBody.ok === true && typeof fqBody.branchId === 'string') {
          metrics.dynamicFrontierQuests++;
          scanText('dynamic_map_frontier', String(fqBody.message ?? ''));
          // 重复接取防呆（同 NPC 未完成委托应返回 400）
          const dupFq = await app.inject({ method: 'POST', url: '/api/host/npc/wangzhanggui/frontier-quest', headers: { 'x-token': tokenA } });
          if (dupFq.statusCode !== 400) dynOk = false;

          // 校验玩家 B 复用优先（reused=true）
          const pB0 = players.loadPlayerById(idB)!;
          const origLocB = pB0.loc;
          pB0.loc = 'jiushi';
          players.savePlayer(pB0);
          const fqB = await app.inject({ method: 'POST', url: '/api/host/npc/wangzhanggui/frontier-quest', headers: { 'x-token': tokenB } });
          const fqBBody = fqB.json() as Record<string, unknown>;
          if (fqB.statusCode === 200 && fqBBody.ok === true) metrics.dynamicFrontierQuests++;
          else dynOk = false;
          const pB1 = players.loadPlayerById(idB)!; pB1.loc = origLocB; players.savePlayer(pB1);

          // 校验双轨水墨底图（昼读/夜读 SVG）+ 非法路径穿越拦截 400
          const bId = String(fqBody.branchId);
          const artPaper = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${bId}?theme=paper` });
          const artInk = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${bId}?theme=ink` });
          const artBad = await app.inject({ method: 'GET', url: '/api/dynamic-map/art/..bad_id..' });
          if (artPaper.statusCode !== 200 || !artPaper.body.includes('<svg') || artInk.statusCode !== 200 || !artInk.body.includes('<svg') || artBad.statusCode !== 400) {
            dynOk = false;
          } else {
            metrics.dynamicArtChecks += 2;
          }

          // 传送玩家 A 到深处节点交互奇物并检验幂等性
          const targetLoc = String(fqBody.targetId ?? '');
          if (targetLoc && LOCATIONS[targetLoc]) {
            const pA1 = players.loadPlayerById(idA)!;
            pA1.loc = targetLoc;
            players.savePlayer(pA1);
            const feat1 = await app.inject({ method: 'POST', url: '/api/dynamic-place/interact', headers: { 'x-token': tokenA } });
            const feat2 = await app.inject({ method: 'POST', url: '/api/dynamic-place/interact', headers: { 'x-token': tokenA } });
            if (feat1.statusCode === 200 && feat2.statusCode === 200) metrics.dynamicFeatureClaims++;
            else dynOk = false;
          }
        } else {
          dynOk = false;
        }
        const pARestore = players.loadPlayerById(idA)!;
        pARestore.loc = origLocA;
        players.savePlayer(pARestore);
      } else {
        // 周期巡检已挂载动态支线的水墨 SVG 端点健康
        const br = dynMapReg.listDynamicBranches()[cycles % dynMapReg.listDynamicBranches().length]!;
        const artChk = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${br.branchId}?theme=${cycles % 2 === 0 ? 'paper' : 'ink'}` });
        if (artChk.statusCode !== 200 || !artChk.body.includes('<svg')) dynOk = false;
        else metrics.dynamicArtChecks++;
      }
      curW.hour = prevHour;
      metrics.dynamicFrontierBranches = dynMapReg.listDynamicBranches().length;
      recordModule('dynamic_map_frontier', dynOk && metrics.dynamicFrontierBranches >= 1, '动态长图状态/探秘委托/水墨底图或奇物交互异常');
    } catch (e) {
      recordModule('dynamic_map_frontier', false, e instanceof Error ? e.message : String(e));
    }

    // ── 模块 15：活世界 NPC 18 插件全生态交互 + 真实大模型 living_npc_voice 润色 + 边界与隐私守卫 ──
    try {
      const curW = runtime.world();
      // 周期性补齐生态事件种子，确保长程期间全部 18 插件均有活跃交互样本
      if (cycles % 3 === 1) {
        if (!openConflictsOf(curW).length && curW.npc['wangzhanggui'] && curW.npc['xuanqingzi']) {
          curW.npc['wangzhanggui']!.loc = 'jiushi';
          curW.npc['xuanqingzi']!.loc = 'jiushi';
          openNpcConflict(curW, 'wangzhanggui', 'xuanqingzi', 'jiushi', 'feud');
        }
        if (!openBountiesOf(curW).length && isNpcAliveAt(curW, 'chenyaoshi')) {
          mutateNpcEntity(curW, 'chenyaoshi', r => { r.shopStock = 30; });
          postCraftBountyForNpc(curW, 'chenyaoshi');
        }
        if (!openGatheringsOf(curW).length) {
          const gkinds = ['market_fair', 'tea_salon', 'medicine_clinic'] as const;
          startNpcGathering(curW, gkinds[cycles % 3]!);
        }
      }
      if (cycles % 4 === 2) {
        if (!activeTroupesOf(curW).length) {
          const tkinds = ['caravan', 'herb_hunt', 'patrol', 'pilgrimage'] as const;
          formNpcTroupe(curW, tkinds[cycles % 4]!);
        }
        if (!openFactionOpsOf(curW).length) {
          const fkinds = ['bandit_raid', 'escort_pact', 'market_accord', 'sect_patrol'] as const;
          openNpcFactionOp(curW, fkinds[cycles % 4]!);
        }
      }
      harvestLivingRumors(curW);

      let livingOk = true;
      const moveA = (loc: string) => {
        const pl = players.loadPlayerById(idA)!;
        pl.loc = loc;
        players.savePlayer(pl);
      };

      // 轮转执行真实活世界 REST 动作（纠纷调停 / 悬赏交付 / 雅集 / 请益 / 风闻 / 结伴护持 / 帮派交涉）
      const slot = cycles % 7;
      if (slot === 0) {
        const cfl = openConflictsOf(curW)[0];
        if (cfl) {
          moveA(cfl.loc);
          const r = await app.inject({
            method: 'POST', url: '/api/host/living-npc/mediate', headers: { 'x-token': tokenA },
            payload: { conflictId: cfl.id, stance: cycles % 2 === 0 ? 'mediate' : 'side_a' }
          });
          if (r.statusCode >= 500) livingOk = false;
          else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
            metrics.livingActionsDone++;
            scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
          }
        }
      } else if (slot === 1) {
        const bty = openBountiesOf(curW)[0];
        if (bty) {
          moveA(bty.loc);
          const pl = players.loadPlayerById(idA)!;
          store.addItem(pl, bty.itemName, bty.count);
          players.savePlayer(pl);
          const r = await app.inject({
            method: 'POST', url: '/api/host/living-npc/bounty/fulfill', headers: { 'x-token': tokenA },
            payload: { bountyId: bty.id }
          });
          if (r.statusCode >= 500) livingOk = false;
          else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
            metrics.livingActionsDone++;
            scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
          }
        }
      } else if (slot === 2) {
        const gath = openGatheringsOf(curW)[0];
        if (gath && !gath.attendedPlayerIds.includes(idA)) {
          moveA(gath.loc);
          const r = await app.inject({
            method: 'POST', url: '/api/host/living-npc/gathering/attend', headers: { 'x-token': tokenA },
            payload: { gatheringId: gath.id }
          });
          if (r.statusCode >= 500) livingOk = false;
          else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
            metrics.livingActionsDone++;
            scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
          }
        }
      } else if (slot === 3 && isNpcAliveAt(curW, 'chenyaoshi')) {
        moveA(curW.npc['chenyaoshi']!.loc);
        const r = await app.inject({
          method: 'POST', url: '/api/host/living-npc/guidance', headers: { 'x-token': tokenA },
          payload: { npcId: 'chenyaoshi' }
        });
        if (r.statusCode >= 500) livingOk = false;
        else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
          metrics.livingActionsDone++;
          scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
        }
      } else if (slot === 4 && isNpcAliveAt(curW, 'huolang')) {
        moveA(curW.npc['huolang']!.loc);
        const r = await app.inject({
          method: 'POST', url: '/api/host/living-npc/rumor', headers: { 'x-token': tokenA },
          payload: { npcId: 'huolang' }
        });
        if (r.statusCode >= 500) livingOk = false;
        else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
          metrics.livingActionsDone++;
          scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
        }
      } else if (slot === 5) {
        const trp = activeTroupesOf(curW).find(t => !t.assistedPlayerIds.includes(idA));
        if (trp) {
          moveA(curW.npc[trp.leaderNpcId]?.loc ?? trp.currentLoc);
          const r = await app.inject({
            method: 'POST', url: '/api/host/living-npc/troupe/assist', headers: { 'x-token': tokenA },
            payload: { troupeId: trp.id }
          });
          if (r.statusCode >= 500) livingOk = false;
          else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
            metrics.livingActionsDone++;
            scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
          }
        }
      } else if (slot === 6) {
        const fop = openFactionOpsOf(curW)[0];
        if (fop) {
          moveA(fop.loc);
          const choices = ['support', 'broker', 'oppose'] as const;
          const r = await app.inject({
            method: 'POST', url: '/api/host/living-npc/faction/intervene', headers: { 'x-token': tokenA },
            payload: { opId: fop.id, choice: choices[cycles % 3]! }
          });
          if (r.statusCode >= 500) livingOk = false;
          else if (r.statusCode === 200 && (r.json() as { ok?: boolean }).ok) {
            metrics.livingActionsDone++;
            scanText('living_npc_ecosystem', String((r.json() as { text?: string }).text ?? ''));
          }
        }
      }

      // 周期实测真实大模型 living_npc_voice 润色 + 防幻觉闸门（回落保留原文不判错，仅判幻觉或篡改）
      if (canRunAiNow()) {
        const scenes = ['conflict_resolve', 'letter', 'gathering', 'guidance', 'troupe', 'faction', 'succession'] as const;
        const sc = scenes[cycles % scenes.length]!;
        const ruleFacts = '你在青石镇街口与陈药师相遇，他提起近来山道多雾，叮嘱你行路小心。';
        const vRes = await polishLivingNpcCopy({
          scene: sc,
          loc: 'zhenzhong',
          npcName: '陈药师',
          ruleFacts,
          mustMention: '陈药师'
        });
        metrics.livingVoiceTried++;
        markAiUsed();
        if (vRes.upgraded) {
          metrics.livingVoiceUpgraded++;
          scanText('living_npc_voice', vRes.text);
        } else {
          metrics.livingVoiceFallback++;
          if (vRes.text !== ruleFacts) {
            livingOk = false;
            recordModule('living_npc_voice', false, '润色降级回落时破坏了规则原文', vRes.text);
          }
        }
      }

      // 校验「众生世相」视图 + 有界存储上限 + 陌生人 C 零姓名泄漏
      const lwRes = await app.inject({ method: 'GET', url: '/api/host/living-npc/world', headers: { 'x-token': tokenA } });
      const lw = lwRes.json() as { ok?: boolean; pluginSummary?: { total?: number; enabled?: number } };
      const lwCRes = await app.inject({ method: 'GET', url: '/api/host/living-npc/world', headers: { 'x-token': tokenC } });
      const lwC = lwCRes.json() as { ok?: boolean; worldConflicts?: Array<{ summary: string }> };
      const strangerClean = (lwC.worldConflicts ?? []).every(c => !c.summary.includes('王掌柜') && !c.summary.includes('玄清子'));
      const s2 = stage2StateOf(curW);
      const s3 = stage3StateOf(curW);
      const boundedOk = s2.conflicts.length <= MAX_STORED_CONFLICTS
        && s2.bounties.length <= MAX_STORED_BOUNTIES
        && s3.gatherings.length <= MAX_STORED_GATHERINGS
        && s3.rumors.length <= MAX_STORED_RUMORS
        && (curW.livingStage5?.troupes.length ?? 0) <= MAX_STORED_TROUPES
        && (curW.livingStage5?.factionOps.length ?? 0) <= MAX_STORED_FACTION_OPS;
      const lwOk = livingOk && lwRes.statusCode === 200 && lw.ok === true
        && Number(lw.pluginSummary?.total ?? 0) >= 18
        && lwCRes.statusCode === 200 && lwC.ok === true
        && strangerClean && boundedOk;
      recordModule(
        'living_npc_ecosystem',
        lwOk,
        `活世界 NPC 生态异常 status=${lwRes.statusCode} plugins=${lw.pluginSummary?.total} strangerClean=${strangerClean} bounded=${boundedOk}`
      );
    } catch (e) {
      recordModule('living_npc_ecosystem', false, e instanceof Error ? e.message : String(e));
    }

    // ── 周期冷重启持久化校验（默认每 60 分钟一次）──
    if ((Date.now() - lastRestartAt) >= RESTART_INTERVAL_MIN * 60_000) {
      try {
        await waitGatewayIdle();
        const stonesSnap = players.loadPlayerById(idA)!.stones;
        const bondSnap = bonds.listNpcBonds(idA).find(b => b.npcId === 'chenyaoshi')?.score ?? 0;
        const dynBranchesSnap = dynMapReg.listDynamicBranches().length;
        const livingConflictsSnap = stage2StateOf(runtime.world()).conflicts.length;
        const livingTroupesSnap = runtime.world().livingStage5?.troupes.length ?? 0;
        worldRepo.saveWorld(runtime.world());
        await app.close();
        driver.closeDb();
        runtime.bootstrap();
        installMockAiProvider();
        app = buildApp();
        coldRestarts++;
        lastRestartAt = Date.now();
        const stonesReload = players.loadPlayerById(idA)!.stones;
        const bondReload = bonds.listNpcBonds(idA).find(b => b.npcId === 'chenyaoshi')?.score ?? 0;
        const dynBranchesReload = dynMapReg.listDynamicBranches().length;
        const livingConflictsReload = stage2StateOf(runtime.world()).conflicts.length;
        const livingTroupesReload = runtime.world().livingStage5?.troupes.length ?? 0;
        recordModule(
          'cold_restart',
          stonesReload === stonesSnap && bondReload === bondSnap && dynBranchesReload === dynBranchesSnap
            && livingConflictsReload === livingConflictsSnap && livingTroupesReload === livingTroupesSnap,
          `冷重启数据漂移 stones:${stonesSnap}->${stonesReload} bond:${bondSnap}->${bondReload} dynBranches:${dynBranchesSnap}->${dynBranchesReload} conflicts:${livingConflictsSnap}->${livingConflictsReload} troupes:${livingTroupesSnap}->${livingTroupesReload}`
        );
        log('RESTART', `完成第 ${coldRestarts} 次冷重启持久化校验`, { stonesReload, bondReload, dynBranchesReload, livingConflictsReload, livingTroupesReload, cycles });
      } catch (e) {
        recordModule('cold_restart', false, e instanceof Error ? e.message : String(e));
      }
    }

    // ── 周期刷新 JSON 检查点报告（默认每 5 分钟）──
    if ((Date.now() - lastReportAt) >= REPORT_INTERVAL_MIN * 60_000) {
      lastReportAt = Date.now();
      writeReport('running');
      const elapsedMin = Math.round(((Date.now() - START_MS) / 60_000) * 10) / 10;
      const errCnt = findings.filter(f => f.severity === 'error').length;
      const aiStat = queryAiUsageSummary();
      log('CYCLE', `进度报告 ${elapsedMin}/${DURATION_MIN} min`, {
        cycles, errCnt, aiTriggerCount,
        llmCalls: aiStat.totalCalls, llmOk: aiStat.okCalls, llmAvgMs: aiStat.avgLatencyMs,
        livingActions: metrics.livingActionsDone, livingVoiceUpgraded: metrics.livingVoiceUpgraded,
        coldRestarts, heapMb: metrics.peakHeapMb, dbSizeKb: metrics.dbSizeKb
      });
    }

    await sleepInterruptible(CYCLE_DELAY_MS);
  }

  // 末尾强制再做一次冷重启校验
  try {
    await waitGatewayIdle();
    const stonesEnd = players.loadPlayerById(idA)!.stones;
    const dynEnd = dynMapReg.listDynamicBranches().length;
    worldRepo.saveWorld(runtime.world());
    await app.close();
    app = undefined;
    driver.closeDb();
    runtime.bootstrap();
    installMockAiProvider();
    app = buildApp();
    coldRestarts++;
    const stonesAfter = players.loadPlayerById(idA)!.stones;
    const dynAfter = dynMapReg.listDynamicBranches().length;
    recordModule('cold_restart', stonesAfter === stonesEnd && dynAfter === dynEnd && dynAfter >= 1, `末尾冷重启漂移 stones:${stonesEnd}->${stonesAfter} dynBranches:${dynEnd}->${dynAfter}`);
  } catch (e) {
    recordModule('cold_restart', false, e instanceof Error ? e.message : String(e));
  }

  const finalStatus = stopRequested ? 'interrupted' : 'completed';
  writeReport(finalStatus);
  const errTotal = findings.filter(f => f.severity === 'error').length;
  log('INFO', `=== 12 小时全系统压测结束（${finalStatus}）===`, {
    cycles, coldRestarts, aiTriggerCount, errTotal,
    heapMb: metrics.peakHeapMb, dbSizeKb: metrics.dbSizeKb, reportPath: REPORT_PATH
  });
  if (errTotal > 0) process.exitCode = 1;
} catch (err) {
  recordWarn('fatal', err instanceof Error ? err.stack ?? err.message : String(err));
  writeReport('failed');
  process.exitCode = 1;
} finally {
  if (app) await app.close();
  driver.closeDb();
  logStream.end();
  if (!KEEP_DB) {
    for (const suffix of ['', '-wal', '-shm']) {
      const p = path.join(ROOT, DB_FILE + suffix);
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
    if (fs.existsSync(ART_DIR)) fs.rmSync(ART_DIR, { recursive: true, force: true });
  }
}
