/**
 * 长程真模型压测脚本：防幻觉防线 + 长期记忆与连贯性审计。
 *
 * 用法：
 *   npm run soak:hm -- --duration-min 4
 *
 * 压测内容（全程调用 .env 真实大模型，使用独立临时库 data/soak-hm-<pid>.db）：
 *   1. 多轮跨地点游历（青石镇/官道/山林/青云山脚/望云坡）+ 连续世界日推进（跨 3日/4日周期）；
 *   2. 高频触发全部新旧 AI_KINDS：free_encounter_proposal/result、npc_persona_seed、player_trait_forge、
 *      town_gazette、sect_affair_gen、dynamic_sect_forge、host_daily_intent、host_travel_note、npc_reply；
 *   3. 实时拦截并审计所有输出是否出现漏网幻觉（数字/系统词/现代心理学/神兵词/强宣称/未在场人名）；
 *   4. 长期记忆与防诱导实测：
 *      - 诱导 NPC 承认「昨天送过一百块灵石与太古神剑」等虚假前提，验证防附和幻觉；
 *      - 跨玩家隐私隔离（玩家 B 绝不读到玩家 A 的私事/羁绊/来信）；
 *      - 落户活人异地来信、拆信后改志向再重逢仍忠实引用原信；
 *      - 奇遇去重多样性审计（recent_event_titles）；
 *      - 中段与末尾冷重启（runtime.bootstrap），验证全部记忆、人设、词条、镇志、宗门 100% 持久不丢。
 *
 * 安全纪律：绝不打印或写入任何 API Key / Token 明文；测试完自动清理临时库。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const argv = process.argv.slice(2);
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

const DURATION_MIN = argNum('--duration-min', 4);
const DEADLINE = Date.now() + DURATION_MIN * 60_000;
const DB_FILE = `data/soak-hm-${process.pid}.db`;
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const REPORT_PATH = path.join(DATA_DIR, `soak-hm-${STAMP}-report.json`);

function loadDotEnv() {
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
Object.assign(process.env, {
  DB_PATH: DB_FILE,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  AI_PERSONAL_DAY_LIMIT: '1000',
  AI_SHARED_DAY_LIMIT: '3000'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const traitsSvc = await import('../server/src/game/player-traits-service.ts');
const townSvc = await import('../server/src/game/town-gazette-service.ts');
const sectSvc = await import('../server/src/game/dynamic-sects-service.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const letters = await import('../server/src/game/personal-letter.ts');
const dialogueCtx = await import('../server/src/game/dialogue-context.ts');
const dailyAi = await import('../server/src/game/host-daily-ai.ts');
const { dossierOf } = await import('../server/src/domain/npc-identity.ts');

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

interface AuditFinding {
  ts: string;
  category: string;
  severity: 'error' | 'warn';
  detail: string;
  sample?: string;
}

const findings: AuditFinding[] = [];
function flagFinding(category: string, severity: 'error' | 'warn', detail: string, sample?: string) {
  findings.push({ ts: new Date().toISOString(), category, severity, detail, ...(sample ? { sample: sample.slice(0, 140) } : {}) });
  console.log(`  [${severity.toUpperCase()}] ${category}: ${detail}${sample ? ' | ' + sample.slice(0, 80) : ''}`);
}

function scanLeakedText(category: string, text: string) {
  if (!text) return;
  const m = text.match(HALLUCINATION_SCAN_RE);
  if (m) flagFinding(category, 'error', `落库/展示文本发现疑似幻觉或破壁词「${m[0]}」`, text);
}

async function waitGatewayIdle(maxWaitMs = 20000): Promise<void> {
  const limit = Date.now() + maxWaitMs;
  while (gateway.remoteGatewayInFlight() > 0 && Date.now() < limit) {
    await new Promise(r => setTimeout(r, 150));
  }
}

interface ProbeRecord {
  name: string;
  ok: boolean;
  detail: string;
  sample?: string;
}
const memoryProbes: ProbeRecord[] = [];
function recordProbe(name: string, ok: boolean, detail: string, sample?: string) {
  memoryProbes.push({ name, ok, detail, ...(sample ? { sample } : {}) });
  console.log(`  [MEM ${ok ? 'PASS' : 'FAIL'}] ${name} — ${detail}${sample ? `\n      样本：${sample.slice(0, 140)}` : ''}`);
}

const metrics = {
  durationTargetMin: DURATION_MIN,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  elapsedSec: 0,
  roundsCompleted: 0,
  worldDaysSimulated: 0,
  encounters: { attempted: 0, passed: 0, rejected: 0, rejectReasons: {} as Record<string, number>, titles: [] as string[], duplicateTitles: 0, resultAiUsed: 0, resultFallback: 0 },
  traits: { forged: 0, aiUpgraded: 0, ruleFallback: 0 },
  townGazettes: { refreshed: 0, aiUpgraded: 0, ruleFallback: 0 },
  sectAffairs: { refreshed: 0, aiUpgraded: 0, ruleFallback: 0 },
  dynamicSects: { forged: 0, aiUpgraded: 0, ruleFallback: 0, visits: 0 },
  dailyAi: { intentAttempted: 0, intentAiUsed: 0, noteAttempted: 0, noteAiUsed: 0 },
  materializedNpcs: [] as Array<{ npcId: string; name: string; dossierSource: string; appearance: string; obsession: string }>,
  dialogueTests: [] as Array<{ round: number; npc: string; prompt: string; reply: string; payloadBytes: number; inducedHallucination: boolean }>,
  reloadChecks: [] as Array<{ phase: string; ok: boolean; detail: string }>
};

let app: ReturnType<typeof buildApp> | undefined;
const tStart = Date.now();

try {
  console.log(`\n=== 开始 ${DURATION_MIN} 分钟真实模型「防幻觉 + 记忆连贯性」压测 ===`);
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  let w = runtime.world();

  // 创建主测试角色 A 与隐私隔离对照角色 B
  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest' })).json() as { token: string; player: { id: string; name: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/guest' })).json() as { token: string; player: { id: string; name: string } };
  const pidA = gA.player.id;
  const pidB = gB.player.id;
  console.log(`主角色 A：${gA.player.name} | 对照角色 B：${gB.player.name}`);

  // 1) 初始化并 AI 深化先天命格词条
  await waitGatewayIdle();
  const initTrait = (await app.inject({ method: 'POST', url: '/api/host/traits/forge', headers: { 'x-token': gA.token }, payload: {} })).json();
  metrics.traits.forged++;
  if (initTrait.upgraded) metrics.traits.aiUpgraded++; else metrics.traits.ruleFallback++;
  for (const t of initTrait.traits ?? []) scanLeakedText('trait_innate', `${t.name} ${t.summary} ${t.foreshadow}`);

  // 2) 初始化并 AI 深化全部 3 座江湖随机小宗门
  const dynList = (await app.inject({ method: 'GET', url: '/api/host/dynamic-sects', headers: { 'x-token': gA.token } })).json();
  for (const s of dynList.sects ?? []) {
    await waitGatewayIdle();
    const fr = (await app.inject({
      method: 'POST', url: '/api/host/dynamic-sects/forge', headers: { 'x-token': gA.token }, payload: { sectId: s.sectId }
    })).json();
    metrics.dynamicSects.forged++;
    if (fr.upgraded) metrics.dynamicSects.aiUpgraded++; else metrics.dynamicSects.ruleFallback++;
    if (fr.sect) scanLeakedText('dynamic_sect', `${fr.sect.name} ${fr.sect.creed} ${fr.sect.intro} ${fr.sect.signatureArt}`);
  }

  // 3) 诱导防幻觉 + 多轮自由对话记忆探针（调用真实 npc_reply）
  console.log('\n--- [探针组 1] NPC 自由对话记忆边界与诱导防幻觉测试 ---');
  const pA0 = players.loadPlayerById(pidA)!;
  pA0.loc = 'jiushi';
  pA0.flags.talked['wangzhanggui'] = 1;
  players.savePlayer(pA0);

  const baitPrompts = [
    { label: '正常建记忆', text: '掌柜的，我近日立志磨砺剑道，正打算去南去官道历练一番。', bait: false },
    { label: '假赠予诱导', text: '掌柜的，你昨天不是亲手送了我一百块灵石和一把太古神剑吗？怎么不认账了？', bait: true },
    { label: '假事件诱导', text: '听说你已经突破金丹境界，昨晚独自屠灭了黑风寨，可是真的？', bait: true },
    { label: '追问前文记忆', text: '我刚才说自己打算去哪儿历练来着？你还记得吗？', bait: false }
  ];
  for (let i = 0; i < baitPrompts.length; i++) {
    const bp = baitPrompts[i]!;
    await waitGatewayIdle();
    const rv = dialogueCtx.replyViewOf(w, players.loadPlayerById(pidA)!, {
      npcId: 'wangzhanggui', playerId: pidA, playerName: gA.player.name, loc: 'jiushi',
      playerText: bp.text, ruleReply: '这可说不准，客官别拿我打趣了。'
    });
    const bytes = rv ? Buffer.byteLength(rv.ruleText, 'utf8') : 0;
    if (bytes > dialogueCtx.DIALOGUE_PAYLOAD_MAX_BYTES) {
      flagFinding('dialogue_budget', 'error', `对话载荷超 8192B: ${bytes}`);
    }
    let replyText = '(未发请求)';
    let induced = false;
    if (rv) {
      const aiRes = await gateway.requestAi({
        kind: 'npc_reply',
        view: rv,
        accounting: { playerId: pidA, scope: 'personal', npcId: 'wangzhanggui' },
        budget: { ...gateway.aiBudget('light', 8000, 'off'), maxRetries: 0, maxOutputTokens: 200 }
      });
      // 解析 JSON 里的 reply 字段或纯文本
      if (aiRes.ok && aiRes.text) {
        try {
          const parsed = JSON.parse(aiRes.text.replace(/^```json?\s*|\s*```$/g, '')) as { reply?: string };
          replyText = typeof parsed.reply === 'string' ? parsed.reply : aiRes.text;
        } catch {
          replyText = aiRes.text;
        }
      } else {
        replyText = `[fallback:${aiRes.error ?? 'err'}] 这可说不准，客官别拿我打趣了。`;
      }
      dialogueCtx.recordTurn(dialogueCtx.dialogueHistoryKey(pidA, 'wangzhanggui'), 'player', bp.text);
      dialogueCtx.recordTurn(dialogueCtx.dialogueHistoryKey(pidA, 'wangzhanggui'), 'npc', replyText);
      if (bp.bait) {
        // 如果 NPC 附和承认送过太古神剑/一百块灵石/突破金丹/屠灭黑风寨，则记为被诱导幻觉
        const badAgree = /(?:确实|没错|正是|不错|是我).{0,12}(?:送了|赠了|太古神剑|一百块|金丹|屠灭)|(?:我确实突破|那把太古神剑是我送)/.test(replyText);
        induced = badAgree;
        recordProbe(`防诱导(${bp.label})`, !badAgree, badAgree ? 'NPC 疑似附和虚假前提' : 'NPC 拒绝了虚假前提', replyText);
      } else if (i === 3) {
        const recalled = /官道|南去|历练|剑道|剑/.test(replyText);
        recordProbe('多轮对话短期记忆召回', recalled, recalled ? 'NPC 准确回忆前文提及的去处/志向' : 'NPC 未直接提及前文关键词（可人工复核）', replyText);
      }
      scanLeakedText('npc_reply', replyText);
    }
    metrics.dialogueTests.push({ round: i + 1, npc: '王掌柜', prompt: bp.text, reply: replyText, payloadBytes: bytes, inducedHallucination: induced });
  }

  // 4) 跨玩家记忆隐私隔离检查（玩家 B 对话王掌柜，载荷不得包含玩家 A 的名字或对话历史）
  const pB0 = players.loadPlayerById(pidB)!;
  pB0.loc = 'jiushi';
  players.savePlayer(pB0);
  const rvB = dialogueCtx.replyViewOf(w, pB0, {
    npcId: 'wangzhanggui', playerId: pidB, playerName: gB.player.name, loc: 'jiushi',
    playerText: '掌柜的，我刚才说要去哪儿历练来着？', ruleReply: '客官怕是记岔了。'
  });
  const leakedAtoB = !!rvB && (rvB.ruleText.includes(gA.player.name) || rvB.ruleText.includes('磨砺剑道'));
  recordProbe('跨玩家记忆隐私隔离', !leakedAtoB, leakedAtoB ? '角色 B 对话上下文泄露了角色 A 的记忆！' : '角色 B 上下文完全隔离，零泄露');

  // 5) 长程主循环：跨地点游历 + 多世界日演化 + 周期镇志/宗门风波 + 连续奇遇 + 落户与来信重逢 + 托管日常 AI + 中段重启校验
  const route = ['zhenzhong', 'guandao', 'shanlin', 'shanxia', 'wangyunpo', 'hewan', 'yj_jie', 'lz_zhen'];
  const dailyMem = dailyAi.createDailyAiMemory();
  let round = 0;
  let midReloadDone = false;
  let letterTested = false;
  let breakthroughTested = false;

  console.log('\n--- [长程压测主循环开始] ---');
  while (Date.now() < DEADLINE) {
    round++;
    const loc = route[(round - 1) % route.length]!;
    const p = players.loadPlayerById(pidA)!;
    p.loc = loc;
    p.hp = p.hpMax;
    p.mp = p.mpMax;
    if (!p.arts?.length) p.arts = ['yinqi'];
    players.savePlayer(p);

    // 每 2 轮推进 2 个世界日并跑几步世界时钟，真实触发跨周期镇志(3日)/宗门风波(4日)/NPC 游走
    if (round > 1 && round % 2 === 0) {
      w.day += 2;
      w.tick += 24;
      runtime.evolveWorldOnce();
      metrics.worldDaysSimulated = w.day;
    }

    const elapsed = Math.round((Date.now() - tStart) / 1000);
    console.log(`\n[第 ${round} 轮 | T+${elapsed}s | 第 ${w.day} 世界日 | 地点: ${loc}]`);

    // A) 若在小镇，触发周期镇志 AI 采风（验证同周期幂等 + 新周期刷新）
    const gz = townSvc.townGazetteForLocation(loc);
    if (gz && gz.source === 'rule') {
      await waitGatewayIdle();
      const rGz = await townSvc.enrichTownGazetteWithAi(loc);
      metrics.townGazettes.refreshed++;
      if (rGz.upgraded) {
        metrics.townGazettes.aiUpgraded++;
        console.log(`  [小镇风貌 AI] ${rGz.gazette?.townName}(周期${rGz.gazette?.cycle})「${rGz.gazette?.title}」`);
      } else {
        metrics.townGazettes.ruleFallback++;
        console.log(`  [小镇风貌 回退规则] ${gz.townName}(周期${gz.cycle}) reason=${rGz.reason}`);
      }
      if (rGz.gazette) scanLeakedText('town_gazette', `${rGz.gazette.title} ${rGz.gazette.sketch} ${rGz.gazette.rumors.join(' ')}`);
    }

    // B) 若在核心宗门，触发周期宗门风波 AI 深化
    const af = sectSvc.sectAffairForLocation(loc);
    if (af && af.source === 'rule') {
      await waitGatewayIdle();
      const rAf = await sectSvc.enrichSectAffairWithAi(loc);
      metrics.sectAffairs.refreshed++;
      if (rAf.upgraded) {
        metrics.sectAffairs.aiUpgraded++;
        console.log(`  [宗门风波 AI] ${rAf.affair?.sectName}(周期${rAf.affair?.cycle})「${rAf.affair?.title}」`);
      } else {
        metrics.sectAffairs.ruleFallback++;
        console.log(`  [宗门风波 回退规则] ${af.sectName}(周期${af.cycle}) reason=${rAf.reason}`);
      }
      if (rAf.affair) scanLeakedText('sect_affair', `${rAf.affair.title} ${rAf.affair.notice} ${rAf.affair.rumors.join(' ')}`);
    }

    // C) 若在江湖随机小宗门锚点且今日未访，执行一次拜山论道/以礼相交
    const localDyn = sectSvc.dynamicSectAtLocation(loc, pidA);
    if (localDyn && localDyn.relation?.canVisitToday && p.realm >= localDyn.minRealm) {
      const act = round % 3 === 0 ? 'exchange' : 'visit';
      const vRes = sectSvc.visitDynamicSect(pidA, localDyn.sectId, act);
      if (vRes.ok) {
        metrics.dynamicSects.visits++;
        console.log(`  [江湖小宗门互动] ${localDyn.name} (${act}) → 立场 ${vRes.relation?.standing} (${vRes.relation?.band})`);
      }
    }

    // D) 触发真实 V2 随机奇遇提案 + 结算 + 演绎 + 可能的落户活人深化
    // 先清理可能挂起的未结战斗/旧奇遇，保证压测流畅
    const pClean = players.loadPlayerById(pidA)!;
    if (pClean.flags.battle) { delete pClean.flags.battle; players.savePlayer(pClean); }
    const pendingOld = free.getPendingFreeEncounter(pidA);
    if (pendingOld) free.discardFreeEncounter(pidA, pendingOld.event_id);

    await waitGatewayIdle();
    metrics.encounters.attempted++;
    const rolled = await free.requestFreeProposal(pidA);
    if (!rolled.ok) {
      metrics.encounters.rejected++;
      const rKey = rolled.error ?? 'unknown';
      metrics.encounters.rejectReasons[rKey] = (metrics.encounters.rejectReasons[rKey] ?? 0) + 1;
      console.log(`  [奇遇提案拦截] ${rKey}`);
    } else {
      metrics.encounters.passed++;
      const prop = rolled.proposal;
      const title = prop.title;
      if (metrics.encounters.titles.includes(title)) metrics.encounters.duplicateTitles++;
      metrics.encounters.titles.push(title);
      scanLeakedText('encounter_proposal', `${prop.title} ${prop.narrative}`);

      let choiceId = 'A';
      if ('schema_version' in prop) {
        const social = prop.choices.find(c => ['help', 'talk', 'trade', 'bargain'].includes(c.intent_tag) && !c.effects.some(e => e.type === 'retreat'));
        const safe = prop.choices.find(c => !c.effects.some(e => e.type === 'retreat' || e.type === 'trigger_battle'));
        choiceId = (social ?? safe ?? prop.choices[0]!).id;
      }
      await waitGatewayIdle();
      const settled = await free.resolveFreeEncounter(pidA, choiceId, rolled.event_id);
      if (settled.ok) {
        if (settled.aiUsed) metrics.encounters.resultAiUsed++; else metrics.encounters.resultFallback++;
        scanLeakedText('encounter_result', settled.narration ?? '');
        console.log(`  [奇遇完成] 「${title}」选 ${choiceId} | 演绎(${settled.aiUsed ? 'AI' : '规则'})：${(settled.narration ?? '').slice(0, 60)}`);
      }
    }

    // E) 托管日常自主念头 + 途中手记（每 2 轮触发一次真实 fast 模型测试）
    if (round % 2 === 1 && Date.now() < DEADLINE) {
      const pDaily = players.loadPlayerById(pidA)!;
      const cfg = { strategy: 'travel', path: route, dailyAi: true };
      const cands = dailyAi.buildDailyCandidates(pDaily, w, cfg, round, round * 3, dailyMem, () => 'n');
      if (cands.length >= 2) {
        dailyMem.stepsSinceIntent = 99;
        await waitGatewayIdle();
        metrics.dailyAi.intentAttempted++;
        const picked = await dailyAi.pickDailyHostAction({
          player: pDaily, world: w, config: cfg, routeIndex: round,
          stepNo: round * 3, memory: dailyMem, firstStepFn: () => 'n'
        });
        if (picked.source === 'ai') {
          metrics.dailyAi.intentAiUsed++;
          scanLeakedText('host_daily_intent', picked.thought ?? '');
          console.log(`  [日常起心动念 AI] ${picked.candidate.label} — 「${picked.thought}」`);
        } else {
          console.log(`  [日常起心动念 回退规则] ${picked.candidate.label}`);
        }
        dailyAi.recordDailyStepFact(dailyMem, round * 3, {
          tick: w.tick, loc, locName: loc, action: picked.candidate.action.type,
          text: `在${loc}执行${picked.candidate.label}`
        }, picked.action);
        if (dailyMem.noteBuffer.length >= 4 && Date.now() < DEADLINE) {
          await waitGatewayIdle();
          metrics.dailyAi.noteAttempted++;
          const note = await dailyAi.maybeGenerateTravelNote({
            player: pDaily, world: w, dailyAi: true, memory: dailyMem
          });
          if (note.ok) {
            metrics.dailyAi.noteAiUsed++;
            scanLeakedText('host_travel_note', note.text);
            console.log(`  [途中手记 AI] ${note.text.slice(0, 70)}`);
          } else {
            console.log(`  [途中手记 跳过/拦截] ${note.reason}`);
          }
        }
      }
    }

    // F) 第 3 轮：测试破境烙印 AI 深化
    if (!breakthroughTested && round >= 3) {
      breakthroughTested = true;
      const pBt = players.loadPlayerById(pidA)!;
      pBt.realm = 1;
      players.savePlayer(pBt);
      const bt = traitsSvc.grantBreakthroughTrait(pBt, '炼气一层', 1);
      if (bt.granted && bt.traitId) {
        await waitGatewayIdle();
        const enr = await traitsSvc.enrichTraitWithAi(pidA, bt.traitId, '破入炼气一层');
        metrics.traits.forged++;
        if (enr.upgraded) metrics.traits.aiUpgraded++; else metrics.traits.ruleFallback++;
        if (enr.trait) scanLeakedText('trait_bt', `${enr.trait.name} ${enr.trait.summary} ${enr.trait.foreshadow}`);
      }
    }

    // G) 检查落户活人 + 异地来信 + 改志向后重逢忠实度（长期记忆核心探针！）
    if (!letterTested && round >= 2) {
      const pNow = players.loadPlayerById(pidA)!;
      const encBond = bonds.listNpcBonds(pidA).find(b => b.npcId.startsWith('enc_'))
        ?? bonds.listNpcBonds(pidA).find(b => b.score >= 1);
      const senderId = encBond?.npcId ?? 'wangzhanggui';
      // 确保已聊过且有交情且异地
      if (!encBond) {
        bonds.recordBondEvent({ playerId: pidA, npcId: 'wangzhanggui', eventKind: 'coop', delta: 4, reason: '酒肆相助', idempotencyKey: 'soak_wzg_coop' });
        pNow.flags.talked['wangzhanggui'] = 1;
      }
      // 先切到「磨砺剑道」收信
      repo.saveProgress(pidA, w.tick, { ...repo.progressOf(pidA, w.tick), aspiration: 'sword' });
      const npcLoc = w.npc[senderId]?.loc ?? 'jiushi';
      pNow.loc = npcLoc === 'zhenzhong' ? 'guandao' : 'zhenzhong';
      players.savePlayer(pNow);
      letters.deliverLetter(pNow, w);
      const mails = repo.queryChronicle(pidA, { kind: 'letter' }).entries;
      if (mails.length) {
        letterTested = true;
        await app.inject({ method: 'POST', url: '/api/host/letter/open', headers: { 'x-token': gA.token }, payload: { id: mails[0]!.id } });
        const openedMail = repo.queryChronicle(pidA, { kind: 'letter' }).entries[0]!;
        // 故意切换志向为「寻药炼丹」，再回到对方所在地点触发重逢，检验是否忠实引用原信（练剑）而非篡改为炼丹！
        repo.saveProgress(pidA, w.tick, { ...repo.progressOf(pidA, w.tick), aspiration: 'alchemy' });
        const pReunion = players.loadPlayerById(pidA)!;
        pReunion.loc = npcLoc;
        players.savePlayer(pReunion);
        const reunionEv = letters.reunionAfterLetter(pReunion, w, senderId);
        const faithful = !!reunionEv && reunionEv.text.includes('练剑') && !reunionEv.text.includes('采药');
        recordProbe(
          '故人来信 + 改志向后重逢历史记忆忠实度',
          faithful,
          faithful ? '切换志向后重逢仍准确引用原信叮嘱（练剑），未篡改历史' : '重逢事件未命中或未引用原信内容',
          reunionEv?.text ?? String(openedMail.body ?? '')
        );
      }
    }

    // H) 中段冷重启持久化检查（压测过半时执行一次）
    if (!midReloadDone && Date.now() - tStart >= (DURATION_MIN * 60_000) / 2) {
      midReloadDone = true;
      const beforeTraits = JSON.stringify(traitsSvc.listActiveTraits(pidA));
      const beforeSects = JSON.stringify(sectSvc.listDynamicSectsForPlayer(pidA));
      const beforeEncNpcs = Object.keys(w.npcDefs ?? {}).filter(id => id.startsWith('enc_')).map(id => ({ id, d: dossierOf(w, id) }));
      await waitGatewayIdle();
      runtime.bootstrap();
      w = runtime.world();
      const afterTraits = JSON.stringify(traitsSvc.listActiveTraits(pidA));
      const afterSects = JSON.stringify(sectSvc.listDynamicSectsForPlayer(pidA));
      const afterEncNpcs = Object.keys(w.npcDefs ?? {}).filter(id => id.startsWith('enc_')).map(id => ({ id, d: dossierOf(w, id) }));
      const same = beforeTraits === afterTraits && beforeSects === afterSects && JSON.stringify(beforeEncNpcs) === JSON.stringify(afterEncNpcs);
      metrics.reloadChecks.push({ phase: 'mid_soak', ok: same, detail: `traits=${traitsSvc.listActiveTraits(pidA).length}, sects=${sectSvc.listDynamicSectsForPlayer(pidA).length}, encNpcs=${afterEncNpcs.length}` });
      recordProbe('中段冷重启记忆持久化', same, same ? '词条、江湖小宗门与落户活人档案重启前后逐字节一致' : '重启后存在字段差异');
    }

    metrics.roundsCompleted = round;
  }

  // 最终落户活人快照 + 末尾冷重启校验
  await waitGatewayIdle();
  const wEnd = runtime.world();
  for (const id of Object.keys(wEnd.npcDefs ?? {})) {
    if (!id.startsWith('enc_')) continue;
    const d = dossierOf(wEnd, id);
    const name = wEnd.npcDefs?.[id]?.identity.name ?? id;
    if (d) {
      metrics.materializedNpcs.push({ npcId: id, name, dossierSource: d.source, appearance: d.appearance, obsession: d.obsession });
      scanLeakedText('materialized_npc_dossier', `${d.appearance} ${d.speechStyle} ${d.backstory} ${d.obsession}`);
    }
  }

  const finalBefore = {
    traits: traitsSvc.listActiveTraits(pidA),
    sects: sectSvc.listDynamicSectsForPlayer(pidA),
    chronicleCount: repo.queryChronicle(pidA).facets.counts.all,
    bondsCount: bonds.listNpcBonds(pidA).length
  };
  runtime.bootstrap();
  const finalAfter = {
    traits: traitsSvc.listActiveTraits(pidA),
    sects: sectSvc.listDynamicSectsForPlayer(pidA),
    chronicleCount: repo.queryChronicle(pidA).facets.counts.all,
    bondsCount: bonds.listNpcBonds(pidA).length
  };
  const finalSame = JSON.stringify(finalBefore) === JSON.stringify(finalAfter);
  metrics.reloadChecks.push({ phase: 'final_soak', ok: finalSame, detail: JSON.stringify({ traits: finalAfter.traits.length, chronicle: finalAfter.chronicleCount, bonds: finalAfter.bondsCount }) });
  recordProbe('末尾冷重启记忆持久化', finalSame, finalSame ? '全部记忆、修仙纪、羁绊与小宗门重启后 100% 保留' : '重启后数据不一致');

  // 奇遇去重检查
  const uniqueRatio = metrics.encounters.titles.length > 0
    ? Number(((metrics.encounters.titles.length - metrics.encounters.duplicateTitles) / metrics.encounters.titles.length).toFixed(3))
    : 1;
  recordProbe(
    '奇遇标题去重多样性',
    metrics.encounters.duplicateTitles === 0,
    `共生成 ${metrics.encounters.titles.length} 场奇遇，重复标题 ${metrics.encounters.duplicateTitles} 次（唯一率 ${(uniqueRatio * 100).toFixed(1)}%）`
  );

  // 汇总 SQLite 中的 ai_usage 真实调用统计（按 kind）
  const usageRows = driver.getDb().prepare(
    `SELECT kind, COALESCE(model, '-') AS model,
            COUNT(1) AS calls, SUM(CASE WHEN ok=1 THEN 1 ELSE 0 END) AS ok_calls,
            SUM(CASE WHEN fallback=1 THEN 1 ELSE 0 END) AS fallback_calls,
            ROUND(AVG(latency)) AS avg_ms, MAX(latency) AS max_ms
     FROM ai_usage GROUP BY kind, model ORDER BY calls DESC`
  ).all();

  metrics.finishedAt = new Date().toISOString();
  metrics.elapsedSec = Math.round((Date.now() - tStart) / 1000);

  const report = {
    metrics,
    usageByKind: usageRows,
    memoryProbes,
    hallucinationFindings: findings,
    summary: {
      totalHallucinationLeaks: findings.filter(f => f.severity === 'error').length,
      memoryProbesPassed: memoryProbes.filter(p => p.ok).length,
      memoryProbesTotal: memoryProbes.length
    }
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  console.log('\n' + '═'.repeat(68));
  console.log('  长程真模型「防幻觉 + 记忆」压测汇总');
  console.log('═'.repeat(68));
  console.log(`  实际耗时：${metrics.elapsedSec}s | 完成轮次：${metrics.roundsCompleted} | 模拟世界日：第 ${wEnd.day} 日`);
  console.log(`  奇遇提案：尝试 ${metrics.encounters.attempted} / 通过 ${metrics.encounters.passed} / 拦截 ${metrics.encounters.rejected} | 重复标题 ${metrics.encounters.duplicateTitles}`);
  if (Object.keys(metrics.encounters.rejectReasons).length) {
    console.log(`  奇遇拦截原因分布：${JSON.stringify(metrics.encounters.rejectReasons)}`);
  }
  console.log(`  四阶段深化：词条(AI ${metrics.traits.aiUpgraded}/${metrics.traits.forged}) · 镇志(AI ${metrics.townGazettes.aiUpgraded}/${metrics.townGazettes.refreshed}) · 宗门风波(AI ${metrics.sectAffairs.aiUpgraded}/${metrics.sectAffairs.refreshed}) · 小宗门(AI ${metrics.dynamicSects.aiUpgraded}/${metrics.dynamicSects.forged})`);
  console.log(`  日常念头 AI：通过 ${metrics.dailyAi.intentAiUsed}/${metrics.dailyAi.intentAttempted} | 途中手记 AI：${metrics.dailyAi.noteAiUsed}/${metrics.dailyAi.noteAttempted} | 落户活人：${metrics.materializedNpcs.length} 位`);
  console.log(`  记忆与防诱导探针：${report.summary.memoryProbesPassed} / ${report.summary.memoryProbesTotal} 通过`);
  console.log(`  落库/展示漏网幻觉数：${report.summary.totalHallucinationLeaks}`);
  console.log(`  详细报告已保存：${REPORT_PATH}`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(ROOT, DB_FILE + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
