/**
 * 活世界 NPC 18 插件多轮长程压测 Soak 校验脚本（独立临时 SQLite，绝不碰正式库）。
 *
 * 目标：在多轮次、多世界日、3 名并发角色与多次真实 SQLite 冷重启下，连续校验全部 18 个活世界 NPC 插件的
 * 稳定性、状态有界性（防长程内存与 JSON 膨胀）、零幻觉率、陌生人脱敏与持久化零漂移。
 *
 * 用法：
 *   npm run soak:living                                         # 默认 36 轮全量多日长程校验（含 3 次真实冷重启）
 *   npm run soak:living -- --rounds 120 --restart-every 20      # 高强度 120 轮压测
 *   npm run soak:living -- --duration-min 10 --keep-report      # 按时长持续压测并保留 JSON 报告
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

const TARGET_ROUNDS = argNum('--rounds', 36);
const DURATION_MIN = argNum('--duration-min', 0);
const RESTART_EVERY = Math.max(4, argNum('--restart-every', 12));
const KEEP_DB = hasFlag('--keep-db');
const KEEP_REPORT = hasFlag('--keep-report');

const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const DB_REL = `data/soak-living-npc-${process.pid}.db`;
const DB_ABS = path.join(ROOT, DB_REL);
const REPORT_PATH = path.join(DATA_DIR, `soak-living-npc-${STAMP}.json`);

Object.assign(process.env, {
  DB_PATH: DB_REL,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  SITUATION: '1',
  LIVING_NPC_ECOSYSTEM: '1',
  AI_ENABLED: '1',
  WORLD_MOD_LIVING_NPC_VOICE_AI: '1',
  AI_SHARED_DAY_LIMIT: '600'
});

const HALLUCINATION_RE = /系统提示|玩家面板|好感度|冷却时间|大模型|AI生成|心理创伤|情绪价值|原生家庭|无敌神剑|太古鸿蒙/;

function cleanupDb() {
  if (KEEP_DB) return;
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_ABS + suffix); } catch { /* ignore */ }
  }
}

interface SoakFinding {
  round: number;
  category: string;
  detail: string;
}

async function main() {
  const startMs = Date.now();
  const { closeDb, getDb } = await import('../server/src/db/driver.ts');
  const { buildApp } = await import('../server/src/app.ts');
  const { bootstrap, runAction, world } = await import('../server/src/game/runtime.ts');
  const { saveWorld, saveWorldDelta } = await import('../server/src/db/repositories/world-repo.ts');
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { queryChronicle, openLetter } = await import('../server/src/db/repositories/llm-world-state-repo.ts');
  const { addItem } = await import('../server/src/domain/store.ts');
  const { worldTick } = await import('../server/src/domain/world-tick.ts');
  const { initialSituation } = await import('../server/src/domain/situation.ts');
  const { WORLD_VAR_KEYS } = await import('../server/src/domain/types.ts');
  const { MAX_PERSISTENT_DYNAMIC } = await import('../server/src/domain/npc-lifecycle.ts');
  const { isNpcAliveAt } = await import('../server/src/domain/personality.ts');
  const { markNpcChanged, markNpcDefChanged } = await import('../server/src/domain/persistence-change.ts');
  const { snapshotPersonality } = await import('../server/src/domain/npc-identity.ts');
  const { recordTie } = await import('../server/src/domain/npc-ties.ts');
  const {
    MAX_STORED_BOUNTIES,
    MAX_STORED_CONFLICTS,
    MAX_STORED_SUCCESSIONS,
    MAX_STORED_FACTION_OPS,
    MAX_STORED_GATHERINGS,
    MAX_STORED_LINEAGES,
    MAX_STORED_RUMORS,
    MAX_STORED_TROUPES,
    activeTroupesOf,
    establishNpcLineage,
    formNpcTroupe,
    harvestLivingRumors,
    mutateNpcEntity,
    npcEntityOf,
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
  const { buildReturnSummary } = await import('../server/src/game/return-summary.ts');
  const { buildDailyCandidates, createDailyAiMemory } = await import('../server/src/game/host-daily-ai.ts');
  const { polishLivingNpcCopy } = await import('../server/src/game/living-npc/index.ts');
  const gateway = await import('../server/src/game/ai-gateway.ts');

  const findings: SoakFinding[] = [];
  const addFinding = (round: number, category: string, detail: string) => {
    findings.push({ round, category, detail });
    console.error(`  [SOAK-ERR R${round}] (${category}) ${detail}`);
  };

  let mockVoiceSeq = 0;
  let aiCompliantAccepted = 0;
  let aiAdversarialBlocked = 0;

  function installSoakVoiceMock() {
    gateway.setAiProvider({
      id: 'soak-living-voice-mock',
      model: 'mock-fast',
      async call(req) {
        mockVoiceSeq++;
        // 交替产出合规润色与恶意幻觉注入，持续锤炼防幻觉双闸门
        if (mockVoiceSeq % 3 === 0) {
          const bad = { text: '系统提示：对方大喜之下额外赏赐你 999 块灵石和无敌神剑，顺便抚平了心理创伤。' };
          return { ok: true, provider: 'soak-living-voice-mock', model: 'mock-fast', latencyMs: 1, json: bad, text: JSON.stringify(bad) };
        }
        let ruleFacts = '青石镇上风物依旧，往来人物各自忙碌。';
        let npcName = '旧识';
        try {
          const p = JSON.parse(req.view.ruleText ?? '{}') as { rule_facts?: string; npc_name?: string };
          if (p.rule_facts) ruleFacts = p.rule_facts;
          if (p.npc_name) npcName = p.npc_name;
        } catch { /* ignore */ }
        // 保真改写：保持所有数字与人物名不变，不引入任何违禁词
        const clean = ruleFacts.length <= 150
          ? `${ruleFacts.includes(npcName) ? '' : npcName + '处传来消息：'}${ruleFacts}`
          : ruleFacts.slice(0, 150);
        const good = { text: clean.length >= 18 ? clean : `${clean}，四下行人各自记在心头。` };
        return { ok: true, provider: 'soak-living-voice-mock', model: 'mock-fast', latencyMs: 1, json: good, text: JSON.stringify(good) };
      }
    });
  }

  let app: ReturnType<typeof buildApp> | undefined;
  const stats = {
    roundsCompleted: 0,
    ticksAdvanced: 0,
    daysAdvanced: 0,
    coldRestarts: 0,
    httpRequests: 0,
    http5xx: 0,
    conflictsResolved: 0,
    bountiesFulfilled: 0,
    craftsOrdered: 0,
    gatheringsAttended: 0,
    guidancesTaken: 0,
    rumorsInquired: 0,
    troupesAssisted: 0,
    factionOpsIntervened: 0,
    successionsTriggered: 0,
    lineagesFormed: 0,
    lettersOpened: 0,
    hallucinationLeaks: 0,
    strangerLeaks: 0,
    peakHeapMb: 0,
    dbSizeKb: 0
  };

  try {
    bootstrap();
    installSoakVoiceMock();
    world().situation = initialSituation(world().day);
    app = buildApp();
    await app.ready();

    // 创建 3 名同服角色：A（主力交互）、B（结伴与帮派竞争）、C（完全不认识 NPC，用于陌生人脱敏守卫）
    const spawnGuest = async () => {
      const r = await app!.inject({ method: 'POST', url: '/api/auth/guest' });
      const j = r.json() as { token: string; player: { id: string } };
      return { token: j.token, id: j.player.id };
    };
    const pA = await spawnGuest();
    const pB = await spawnGuest();
    const pC = await spawnGuest();

    // 给 A/B 补齐初始灵石与基础原料以遍历全部交互路径
    for (const pid of [pA.id, pB.id]) {
      const p = loadPlayerById(pid)!;
      p.stones = 600;
      addItem(p, '灵芝草', 12);
      addItem(p, '玄铁矿', 8);
      addItem(p, '鹰羽', 8);
      addItem(p, '蛇胆', 4);
      addItem(p, '兽皮', 6);
      addItem(p, '干粮', 8);
      savePlayer(p);
    }

    const callAs = async (tok: string, url: string, method: 'GET' | 'POST' = 'GET', payload?: Record<string, unknown>) => {
      stats.httpRequests++;
      const res = await app!.inject({ method, url: '/api/' + url, headers: { 'x-token': tok }, ...(payload ? { payload } : {}) });
      if (res.statusCode >= 500) {
        stats.http5xx++;
        addFinding(stats.roundsCompleted + 1, 'http_5xx', `${method} /api/${url} -> ${res.statusCode}: ${res.body.slice(0, 160)}`);
      }
      return res;
    };

    const dailyMem = createDailyAiMemory();
    const deadlineMs = DURATION_MIN > 0 ? startMs + DURATION_MIN * 60_000 : Number.POSITIVE_INFINITY;
    let dynSpawnSeq = 0;

    console.log(`=== 活世界 NPC 18 插件多轮长程压测启动（rounds=${TARGET_ROUNDS}, restartEvery=${RESTART_EVERY}）===`);

    for (let round = 1; round <= TARGET_ROUNDS || (DURATION_MIN > 0 && Date.now() < deadlineMs); round++) {
      if (DURATION_MIN > 0 && Date.now() >= deadlineMs && round > 1) break;
      if (DURATION_MIN === 0 && round > TARGET_ROUNDS) break;
      stats.roundsCompleted = round;
      const w = world();

      // 1) 每轮自然推进完整 12 刻（1 个完整世界日，从辰/巳时跨过子时 hour=0 触发全部 18 插件 onWorldDay 再回到白天）
      for (let t = 0; t < 12; t++) {
        w.tick += 1;
        w.hour = (w.hour + 1) % 12;
        if (w.hour === 0) {
          w.day += 1;
          stats.daysAdvanced++;
        }
        const evs: import('../server/src/domain/types.ts').GameEvent[] = [];
        worldTick({ world: w }, evs);
        stats.ticksAdvanced++;
        for (const ev of evs) {
          if (HALLUCINATION_RE.test(ev.text)) {
            stats.hallucinationLeaks++;
            addFinding(round, 'hallucination_event', ev.text.slice(0, 120));
          }
        }
      }

      // 2) 周期性注入真实生态事件种子（确保所有 18 插件在短轮次内也充分被触发）
      if (round % 3 === 1) {
        if (!openConflictsOf(w).length) {
          w.npc['wangzhanggui']!.loc = 'jiushi';
          w.npc['xuanqingzi']!.loc = 'jiushi';
          openNpcConflict(w, 'wangzhanggui', 'xuanqingzi', 'jiushi', 'feud');
        }
        if (!openBountiesOf(w).length) {
          mutateNpcEntity(w, 'chenyaoshi', r => { r.shopStock = 30; });
          postCraftBountyForNpc(w, 'chenyaoshi');
        }
        if (!openGatheringsOf(w).length) {
          const kinds = ['market_fair', 'tea_salon', 'medicine_clinic'] as const;
          startNpcGathering(w, kinds[round % 3]!);
        }
      }
      if (round % 4 === 2) {
        if (!activeTroupesOf(w).length) {
          const tkinds = ['caravan', 'herb_hunt', 'patrol', 'pilgrimage'] as const;
          formNpcTroupe(w, tkinds[round % 4]!);
        }
        if (!openFactionOpsOf(w).length) {
          const fkinds = ['bandit_raid', 'escort_pact', 'market_accord', 'sect_patrol'] as const;
          openNpcFactionOp(w, fkinds[round % 4]!);
        }
      }
      if (round % 6 === 2) {
        // 注入一名高龄凡人动态活人（age0=96, realm0=0），下一子时由 lifecycle_metabolism 自然寿终 → npc_succession 自动承接衣钵
        dynSpawnSeq++;
        const dynId = `soak_dyn_${dynSpawnSeq}`;
        const basePers = snapshotPersonality(w, 'chenyaoshi')!;
        w.npcDefs = {
          ...(w.npcDefs ?? {}),
          [dynId]: {
            identity: {
              npcId: dynId,
              name: `游方老客${dynSpawnSeq}`,
              gender: 'male',
              age0: 96,
              birthTick: 1,
              realm0: 0,
              faction0: 'wander',
              occupation0: '采药散修',
              tier0: 1,
              seed: 7000 + dynSpawnSeq
            },
            personality: basePers,
            promotedAt: w.tick
          }
        };
        w.npc[dynId] = { loc: 'yaopu', mood: 0, last: -1, moved: 0, tier: 1, persistence: 'persistent', realm: 0, lifeStatus: 'active' };
        markNpcDefChanged(w, dynId);
        markNpcChanged(w, dynId);
        recordTie(w, dynId, 'chenyaoshi', { fam: 4, trust: 2 }, w.tick);
        if (establishNpcLineage(w, 'chenyaoshi', 'qiaofu')) stats.lineagesFormed++;
      }
      harvestLivingRumors(w);

      // 3) 玩家 A 与 B 执行全套活世界 REST 交互
      const actor = round % 2 === 1 ? pA : pB;
      const movePlayerTo = (pid: string, loc: string) => {
        const pl = loadPlayerById(pid)!;
        pl.loc = loc;
        if (pl.stones < 80) pl.stones += 200;
        if (pl.hp < pl.hpMax * 0.5) pl.hp = Math.ceil(pl.hpMax * 0.6);
        savePlayer(pl);
      };

      // 3a) 纠纷调停 / 站队
      const cfl = openConflictsOf(w)[0];
      if (cfl) {
        movePlayerTo(actor.id, cfl.loc);
        const stance = round % 3 === 0 ? 'side_a' : 'mediate';
        const r = await callAs(actor.token, 'host/living-npc/mediate', 'POST', { conflictId: cfl.id, stance });
        if (r.statusCode === 200 && r.json().ok) stats.conflictsResolved++;
      }

      // 3b) 交付悬赏 & 带料定制
      const bty = openBountiesOf(w)[0];
      if (bty) {
        movePlayerTo(actor.id, bty.loc);
        const pl = loadPlayerById(actor.id)!;
        addItem(pl, bty.itemName, bty.count);
        savePlayer(pl);
        const r = await callAs(actor.token, 'host/living-npc/bounty/fulfill', 'POST', { bountyId: bty.id });
        if (r.statusCode === 200 && r.json().ok) stats.bountiesFulfilled++;
      }
      if (round % 3 === 0 && isNpcAliveAt(w, 'chenyaoshi')) {
        movePlayerTo(actor.id, w.npc['chenyaoshi']!.loc);
        const pl = loadPlayerById(actor.id)!;
        addItem(pl, '灵芝草', 2);
        savePlayer(pl);
        const r = await callAs(actor.token, 'host/living-npc/craft', 'POST', { npcId: 'chenyaoshi', recipeId: 'alch_healing_pill' });
        if (r.statusCode === 200 && r.json().ok) stats.craftsOrdered++;
      }

      // 3c) 赴节令雅集
      const gath = openGatheringsOf(w)[0];
      if (gath && !gath.attendedPlayerIds.includes(actor.id)) {
        movePlayerTo(actor.id, gath.loc);
        const r = await callAs(actor.token, 'host/living-npc/gathering/attend', 'POST', { gatheringId: gath.id });
        if (r.statusCode === 200 && r.json().ok) stats.gatheringsAttended++;
      }

      // 3d) 名师请益（确保陈药师交情达标）
      if (round % 2 === 0 && isNpcAliveAt(w, 'chenyaoshi')) {
        movePlayerTo(actor.id, w.npc['chenyaoshi']!.loc);
        const curRel = w.npc['chenyaoshi']!.relation?.[actor.id];
        if (!curRel || curRel.score < 5) {
          w.npc['chenyaoshi']!.relation = { ...(w.npc['chenyaoshi']!.relation ?? {}), [actor.id]: { score: 6, familiarity: 3, trust: 2, affinity: 2 } };
          getDb().prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(JSON.stringify(w.npc['chenyaoshi']!.relation), 'chenyaoshi');
        }
        const r = await callAs(actor.token, 'host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
        if (r.statusCode === 200 && r.json().ok) stats.guidancesTaken++;
      }

      // 3e) 打听市井风闻
      if (isNpcAliveAt(w, 'huolang')) {
        movePlayerTo(actor.id, w.npc['huolang']!.loc);
        const r = await callAs(actor.token, 'host/living-npc/rumor', 'POST', { npcId: 'huolang' });
        if (r.statusCode === 200 && r.json().ok) stats.rumorsInquired++;
      }

      // 3f) 护持结伴小队
      const trp = activeTroupesOf(w).find(t => !t.assistedPlayerIds.includes(actor.id));
      if (trp) {
        const curLoc = w.npc[trp.leaderNpcId]?.loc ?? trp.currentLoc;
        movePlayerTo(actor.id, curLoc);
        const r = await callAs(actor.token, 'host/living-npc/troupe/assist', 'POST', { troupeId: trp.id });
        if (r.statusCode === 200 && r.json().ok) stats.troupesAssisted++;
      }

      // 3g) 帮派势力交涉介入
      const fop = openFactionOpsOf(w)[0];
      if (fop) {
        movePlayerTo(actor.id, fop.loc);
        const choices = ['support', 'broker', 'oppose'] as const;
        const r = await callAs(actor.token, 'host/living-npc/faction/intervene', 'POST', { opId: fop.id, choice: choices[round % 3]! });
        if (r.statusCode === 200 && r.json().ok) stats.factionOpsIntervened++;
      }

      // 3h) 歇息触发动态续信与挚交来访，并顺手拆信巡检
      if (round % 4 === 0) {
        const pl = loadPlayerById(pA.id)!;
        pl.loc = 'zhenzhong';
        delete pl.flags.stamina;
        savePlayer(pl);
        runAction(pl, { type: 'rest' });
        const letters = queryChronicle(pA.id, { kind: 'letter' }).entries;
        for (const l of letters) {
          if (!l.opened) {
            openLetter(pA.id, l.id);
            stats.lettersOpened++;
          }
        }
        // runAction('rest') 推进 3 刻；对齐回白天刻位以便下一轮完整跨子时
        world().hour = 5;
      }

      // 4) 校验 living_npc_voice 合规放行 + 对抗幻觉拦截
      const voiceRule = '你在镇中心与陈药师叙旧，双方心境渐暖。';
      const vRes = await polishLivingNpcCopy({
        scene: round % 2 === 0 ? 'faction' : 'troupe',
        loc: 'zhenzhong',
        npcName: '陈药师',
        ruleFacts: voiceRule,
        mustMention: '陈药师'
      });
      if (vRes.upgraded) {
        aiCompliantAccepted++;
        if (HALLUCINATION_RE.test(vRes.text)) {
          stats.hallucinationLeaks++;
          addFinding(round, 'hallucination_voice', vRes.text);
        }
      } else {
        aiAdversarialBlocked++;
        if (vRes.text !== voiceRule) {
          addFinding(round, 'voice_fallback_corrupt', `fallback altered text: ${vRes.text}`);
        }
      }

      // 5) 巡检陌生人脱敏守卫（用完全未交谈过的玩家 C 查 /api/host/living-npc/world）
      const lwC = (await callAs(pC.token, 'host/living-npc/world', 'GET')).json() as {
        ok: boolean;
        worldConflicts?: Array<{ summary: string }>;
        recentRumors?: Array<{ text: string }>;
        pluginSummary?: { total: number; enabled: number };
      };
      if (!lwC.ok || lwC.pluginSummary?.total !== 18) {
        addFinding(round, 'world_view_bad', JSON.stringify(lwC.pluginSummary));
      }
      for (const c of lwC.worldConflicts ?? []) {
        if (c.summary.includes('王掌柜') || c.summary.includes('玄清子')) {
          stats.strangerLeaks++;
          addFinding(round, 'stranger_leak_conflict', c.summary);
        }
      }

      // 6) 巡检托管日常候选池与久别回归摘要零报错
      const pALive = loadPlayerById(pA.id)!;
      const dailyCands = buildDailyCandidates(
        pALive, w, { strategy: 'travel', path: ['zhenzhong', 'yaopu', 'jiushi'], dailyAi: true },
        round, round, dailyMem, () => null
      );
      if (!dailyCands.length) addFinding(round, 'daily_candidates_empty', 'buildDailyCandidates returned []');
      const retSum = buildReturnSummary(pA.id);
      if (!retSum) addFinding(round, 'return_summary_null', 'buildReturnSummary returned null');

      // 7) 强约束不变量审计（有界存储 / 世界变量范围 / 实体账本合法性 / 动态人口有界 / 传记防幻觉）
      const s2 = stage2StateOf(w);
      const s3 = stage3StateOf(w);
      stats.successionsTriggered = s2.successions.length;
      if (s2.conflicts.length > MAX_STORED_CONFLICTS) addFinding(round, 'cap_conflicts', `len=${s2.conflicts.length}`);
      if (s2.successions.length > MAX_STORED_SUCCESSIONS) addFinding(round, 'cap_successions', `len=${s2.successions.length}`);
      if (s2.bounties.length > MAX_STORED_BOUNTIES) addFinding(round, 'cap_bounties', `len=${s2.bounties.length}`);
      if (s3.gatherings.length > MAX_STORED_GATHERINGS) addFinding(round, 'cap_gatherings', `len=${s3.gatherings.length}`);
      if (s3.lineages.length > MAX_STORED_LINEAGES) addFinding(round, 'cap_lineages', `len=${s3.lineages.length}`);
      if (s3.rumors.length > MAX_STORED_RUMORS) addFinding(round, 'cap_rumors', `len=${s3.rumors.length}`);
      if ((s3.troupes?.length ?? 0) > MAX_STORED_TROUPES) addFinding(round, 'cap_troupes', `len=${s3.troupes?.length}`);
      if ((s3.factionOps?.length ?? 0) > MAX_STORED_FACTION_OPS) addFinding(round, 'cap_faction_ops', `len=${s3.factionOps?.length}`);

      for (const k of WORLD_VAR_KEYS) {
        const val = w.vars[k];
        if (!Number.isFinite(val) || val < 0 || val > 100) {
          addFinding(round, 'world_var_oob', `${k}=${val}`);
        }
      }
      for (const npcId of Object.keys(w.npc)) {
        const ent = npcEntityOf(w, npcId);
        if (ent.stones < 0 || ent.injury < 0 || ent.injury > 3) {
          addFinding(round, 'entity_oob', `${npcId} stones=${ent.stones} injury=${ent.injury}`);
        }
      }
      const aliveDynCount = Object.keys(w.npcDefs ?? {}).filter(id => isNpcAliveAt(w, id)).length;
      if (aliveDynCount > MAX_PERSISTENT_DYNAMIC + 6) {
        addFinding(round, 'dyn_pop_bloat', `aliveDyn=${aliveDynCount}`);
      }

      const chronA = queryChronicle(pA.id, { limit: 30 }).entries;
      for (const item of chronA) {
        if (HALLUCINATION_RE.test(String(item.body ?? ''))) {
          stats.hallucinationLeaks++;
          addFinding(round, 'hallucination_chronicle', String(item.body).slice(0, 120));
        }
      }

      // 8) 周期真实 SQLite 冷重启持久化一致性校验
      if (round % RESTART_EVERY === 0 || round === TARGET_ROUNDS) {
        const snapCounts = {
          day: w.day,
          stonesA: loadPlayerById(pA.id)!.stones,
          conflicts: s2.conflicts.length,
          successions: s2.successions.length,
          bounties: s2.bounties.length,
          gatherings: s3.gatherings.length,
          lineages: s3.lineages.length,
          rumors: s3.rumors.length,
          troupes: s3.troupes?.length ?? 0,
          factionOps: s3.factionOps?.length ?? 0
        };
        saveWorldDelta(w);
        saveWorld(w);
        await app.close();
        app = undefined;
        closeDb();

        bootstrap();
        installSoakVoiceMock();
        app = buildApp();
        await app.ready();
        stats.coldRestarts++;

        const wRe = world();
        const s2Re = stage2StateOf(wRe);
        const s3Re = stage3StateOf(wRe);
        const stonesRe = loadPlayerById(pA.id)!.stones;
        const okRestart = wRe.day === snapCounts.day
          && stonesRe === snapCounts.stonesA
          && s2Re.conflicts.length === snapCounts.conflicts
          && s2Re.successions.length === snapCounts.successions
          && s2Re.bounties.length === snapCounts.bounties
          && s3Re.gatherings.length === snapCounts.gatherings
          && s3Re.lineages.length === snapCounts.lineages
          && s3Re.rumors.length === snapCounts.rumors
          && (s3Re.troupes?.length ?? 0) === snapCounts.troupes
          && (s3Re.factionOps?.length ?? 0) === snapCounts.factionOps;
        if (!okRestart) {
          addFinding(round, 'cold_restart_drift', JSON.stringify({ before: snapCounts, after: {
            day: wRe.day, stonesA: stonesRe, conflicts: s2Re.conflicts.length, successions: s2Re.successions.length,
            bounties: s2Re.bounties.length, gatherings: s3Re.gatherings.length, lineages: s3Re.lineages.length,
            rumors: s3Re.rumors.length, troupes: s3Re.troupes?.length ?? 0, factionOps: s3Re.factionOps?.length ?? 0
          } }));
        }
      }

      const heapMb = Math.round((process.memoryUsage().heapUsed / (1024 * 1024)) * 10) / 10;
      if (heapMb > stats.peakHeapMb) stats.peakHeapMb = heapMb;
      if (fs.existsSync(DB_ABS)) {
        stats.dbSizeKb = Math.round(fs.statSync(DB_ABS).size / 1024);
      }
    }

    // 覆盖率自检（防压测脚本自身“空转没跨日”）
    if (stats.roundsCompleted >= 24) {
      if (stats.daysAdvanced < Math.floor(stats.roundsCompleted * 0.8)) {
        addFinding(stats.roundsCompleted, 'soak_coverage', `daysAdvanced too low: ${stats.daysAdvanced}`);
      }
      if (stats.conflictsResolved < 4 || stats.bountiesFulfilled < 4 || stats.gatheringsAttended < 4
        || stats.troupesAssisted < 4 || stats.factionOpsIntervened < 4 || stats.successionsTriggered < 2) {
        addFinding(stats.roundsCompleted, 'soak_coverage', `insufficient ecosystem coverage: ${JSON.stringify({
          conflicts: stats.conflictsResolved, bounties: stats.bountiesFulfilled, gatherings: stats.gatheringsAttended,
          troupes: stats.troupesAssisted, factionOps: stats.factionOpsIntervened, successions: stats.successionsTriggered
        })}`);
      }
    }

    const durationSec = Math.round((Date.now() - startMs) / 100) / 10;
    const report = {
      at: new Date().toISOString(),
      durationSec,
      pluginsTotal: 18,
      stats,
      aiVoice: { compliantAccepted: aiCompliantAccepted, adversarialBlocked: aiAdversarialBlocked },
      errorCount: findings.length,
      findings: findings.slice(0, 50)
    };
    if (KEEP_REPORT) {
      fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
    }

    console.log('\n=== 活世界 NPC 18 插件多轮压测摘要 ===');
    console.log(JSON.stringify(report, null, 2));
    if (findings.length > 0) {
      console.error(`SOAK FAILED: ${findings.length} finding(s)`);
      process.exitCode = 1;
    } else {
      console.log(`SOAK_LIVING_NPC PASS (${stats.roundsCompleted} rounds, ${stats.daysAdvanced} world days, ${stats.coldRestarts} cold restarts, 0 errors, 0 hallucinations)`);
    }
  } finally {
    if (app) await app.close();
    closeDb();
    cleanupDb();
  }
}

main().catch((err) => {
  console.error(err);
  cleanupDb();
  process.exit(1);
});
