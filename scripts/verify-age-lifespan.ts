/** 独立临时库验收：骨龄与寿元体系（混合流逝、境界增寿、延寿丹上限、奇遇损寿红线、NPC年岁、传记纪年、AI上下文预算与持久化）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-age-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const host = await import('../server/src/game/host-runner.ts');
const policyMod = await import('../server/src/domain/host-policy.ts');
const ageMod = await import('../server/src/domain/age-lifespan.ts');
const bondsMod = await import('../server/src/game/npc-bonds.ts');
const summaryMod = await import('../server/src/game/return-summary.ts');
const letterMod = await import('../server/src/game/personal-letter.ts');
const dlgMod = await import('../server/src/game/dialogue-context.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const baseNarrative = '暮色四合，山风自林梢掠过，吹得残碑上的枯草沙沙作响。石阶缝隙里隐约透出一缕微弱灵光，似有古修遗下的阵纹尚未完全散尽，静静横亘在山道转角处。你驻足凝望片刻，只觉周身气机隐隐随之共鸣，隐约透着几分岁月沧桑之气。';
let capturedWorldContext: Record<string, unknown> | null = null;
let nextEffects: Array<{ type: string; magnitude: string }> = [{ type: 'lifespan_cost', magnitude: 'small' }, { type: 'cult_gain', magnitude: 'medium' }];

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '山风渐息，残光散入暮色。' };
    const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
    capturedWorldContext = data;
    const loc = String((data.player as Record<string, unknown>).loc);
    const json = {
      schema_version: 2, event_type: 'omen', tone: 'eerie', title: '古碑余晖', narrative: baseNarrative,
      involved_location_id: loc, involved_npcs: [],
      choices: [
        { id: 'A', label: '引灵参悟', intent_tag: 'risk', risk_level: 'high', cost_hint: '恐有岁月反噬', check_req: null, effects: nextEffects },
        { id: 'B', label: '收手退开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '错失残碑机缘', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
      ]
    };
    return { ...reply, json, text: JSON.stringify(json) };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' | 'PATCH' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  // 1) 建号初始骨龄与境界寿元
  const g = (await call('auth/guest')).json();
  const token = g.token as string;
  const pid = g.player.id as string;
  let p = players.loadPlayerById(pid)!;
  const initAge = ageMod.playerAgeViewOf(p, w.day);
  check(initAge.birthAge >= 18 && initAge.birthAge <= 35 && initAge.ageYears === initAge.birthAge && initAge.lifespanMax >= 77,
    '建号自动落盘初始骨龄与凡人寿元上限', `${initAge.ageLabel} / ${initAge.lifespanMax}岁`);

  const snap0 = (await call('host/status', token, undefined, 'GET')).json();
  check(snap0.age?.ageYears === initAge.ageYears && snap0.snapshot?.player?.age?.lifespanMax === initAge.lifespanMax,
    'hostStatus 与 snapshot 同步投影骨龄与寿元');

  // 2) 混合流速：世界日推进 30 日 + 有效修炼推进月数
  w.day += 30;
  const afterWorldYear = ageMod.playerAgeViewOf(p, w.day);
  check(afterWorldYear.ageYears === initAge.ageYears + 1 && afterWorldYear.worldMonths === 12,
    '世界日推进 30 日自然增长 1 岁');

  p.loc = 'pomeao';
  p.arts = ['yinqijue'];
  p.cult = 0;
  p.hp = p.hpMax;
  players.savePlayer(p);
  runtime.runAction(players.loadPlayerById(pid)!, { type: 'cultivate' });
  runtime.runAction(players.loadPlayerById(pid)!, { type: 'cultivate' });
  p = players.loadPlayerById(pid)!;
  const afterCult = ageMod.playerAgeViewOf(p, w.day);
  check(afterCult.eventMonths === 2 && afterCult.ageMonthsRemainder === 2,
    '有效打坐修炼显式累加修仙月数', `eventMonths=${afterCult.eventMonths}, ${afterCult.ageLabel}`);

  // 3) 破境增寿：凡人服引气丹踏入炼气一层（+3 月 & 寿元上限提升 +24 年）
  p.cult = p.cultNeed;
  p.items = [{ name: '引气丹', n: 1 }, { name: '长青灵露', n: 1 }, { name: '固元延寿丹', n: 8 }];
  players.savePlayer(p);
  const beforeQi = ageMod.playerAgeViewOf(p, w.day);
  const qiRes = runtime.runAction(players.loadPlayerById(pid)!, { type: 'use', name: '引气丹' });
  p = players.loadPlayerById(pid)!;
  const afterQi = ageMod.playerAgeViewOf(p, w.day);
  check(p.realm === 1 && afterQi.eventMonths === beforeQi.eventMonths + 3 && afterQi.lifespanMax === beforeQi.lifespanMax + 24
    && qiRes.events.some(e => e.text.includes('寿元增至')),
    '引气丹破境入炼气一层耗 3 月且寿元上限增加 24 年', `${beforeQi.lifespanMax}→${afterQi.lifespanMax}`);

  // 4) 延寿丹药与 60 年凡丹上限保护（超限拒收且不扣丹）
  const beforePill = ageMod.playerAgeViewOf(p, w.day);
  runtime.runAction(players.loadPlayerById(pid)!, { type: 'use', name: '长青灵露' });
  p = players.loadPlayerById(pid)!;
  check(ageMod.playerAgeViewOf(p, w.day).lifespanMax === beforePill.lifespanMax + 3,
    '长青灵露正确延寿 3 年');

  for (let i = 0; i < 6; i++) {
    runtime.runAction(players.loadPlayerById(pid)!, { type: 'use', name: '固元延寿丹' });
  }
  p = players.loadPlayerById(pid)!;
  const cappedView = ageMod.playerAgeViewOf(p, w.day);
  const leftPillsBeforeCap = p.items.find(x => x.name === '固元延寿丹')?.n ?? 0;
  const capRes = runtime.runAction(players.loadPlayerById(pid)!, { type: 'use', name: '固元延寿丹' });
  p = players.loadPlayerById(pid)!;
  const leftPillsAfterCap = p.items.find(x => x.name === '固元延寿丹')?.n ?? 0;
  check(cappedView.pillExtendedYears === ageMod.PILL_LIFESPAN_CAP_YEARS
    && leftPillsAfterCap === leftPillsBeforeCap
    && capRes.events.some(e => e.text.includes('未消耗丹药')),
    '凡丹延寿达到 60 年上限后拒收且不消耗丹药', `pillExtended=${cappedView.pillExtendedYears}, 剩丹=${leftPillsAfterCap}`);

  // 5) 奇遇损寿/延寿与托管红线拦截 + AI 上下文注入
  const allOn = { allowSafeRetreat: true, allowSafeObserve: true, allowSafeClaim: true };
  const lossPolicy = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'risk', risk_level: 'high', check_req: null, effects: [{ type: 'lifespan_cost', magnitude: 'small' }] },
    { id: 'B', intent_tag: 'avoid', risk_level: 'low', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ], 'ambient', allOn);
  const gainPolicy = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'observe', risk_level: 'low', check_req: null, effects: [{ type: 'lifespan_gain', magnitude: 'small' }] }
  ], 'ambient', allOn);
  check(lossPolicy.choiceId === null && lossPolicy.blockReason === 'lifespan_cost_requires_confirm'
    && gainPolicy.choiceId === null && gainPolicy.blockReason === 'lifespan_gain_requires_confirm',
    '托管授权边界将损寿/延寿列为不可绕过硬红线');

  p.loc = 'jiushi'; players.savePlayer(p);
  const prop = await free.requestFreeProposal(pid);
  check(prop.ok && !!capturedWorldContext, '自由奇遇提案生成并捕获裁剪上下文');
  const ctxPlayer = (capturedWorldContext as Record<string, unknown>).player as Record<string, unknown>;
  const ctxNpcs = (capturedWorldContext as Record<string, unknown>).present_npcs as Array<Record<string, unknown>>;
  check(typeof ctxPlayer.age_years === 'number' && typeof ctxPlayer.lifespan_max === 'number' && typeof ctxPlayer.life_stage === 'string'
    && ctxNpcs.length > 0 && typeof ctxNpcs[0]!.age_years === 'number' && typeof ctxNpcs[0]!.address_hint === 'string',
    '自由奇遇 AI 上下文注入玩家骨龄寿元与在场 NPC 年岁及称呼指引');

  const maxBeforeLoss = ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day).lifespanMax;
  const resolvedLoss = await free.resolveFreeEncounter(pid, 'A', prop.ok ? prop.event_id : undefined);
  const maxAfterLoss = ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day).lifespanMax;
  check(resolvedLoss.ok && resolvedLoss.applied?.lifespanDelta === -1 && maxAfterLoss === maxBeforeLoss - 1
    && (resolvedLoss.ruleText ?? '').includes('折损寿元 1 年'),
    '奇遇损寿效果按规则扣减寿元上限并落库事实');

  // 传记纪年验证
  const chron = repo.queryChronicle(pid, { kind: 'all' });
  check(chron.entries.length > 0 && chron.entries[0]!.playerAge === ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day).ageYears,
    '修仙纪传记自动记录事件发生时的玩家骨龄', `playerAge=${chron.entries[0]!.playerAge}`);

  // 6) 寿元将尽托管警示暂停（先轻后重，不删档）
  p = players.loadPlayerById(pid)!;
  const curV = ageMod.playerAgeViewOf(p, w.day);
  ageMod.adjustPlayerLifespan(p, w.day, -(curV.remainingYears - 6)); // 将余寿调至 6 年（<= 10）
  players.savePlayer(p);
  const lowStep = await host.hostStep(pid);
  check(lowStep.paused && lowStep.pauseReason === 'lifespan_low' && !!players.loadPlayerById(pid),
    '余寿进入警戒线（<=10年）时托管自动暂停警示且保留存档');

  // 恢复寿元后解除警示状态
  p = players.loadPlayerById(pid)!;
  ageMod.adjustPlayerLifespan(p, w.day, 30);
  players.savePlayer(p);
  check(!ageMod.shouldPauseForLifespan(p, w.day), '延寿回升后自动解除大限警示');

  // 7) NPC 年岁体系、凡人/修士区分、羁绊投影与称呼推导
  const wang = ageMod.npcAgeProfileOf(w, 'wangzhanggui', 0);
  const chen = ageMod.npcAgeProfileOf(w, 'chenyaoshi', 0);
  const xuan = ageMod.npcAgeProfileOf(w, 'xuanqingzi', 3);
  check(wang.ageYears === 49 && !wang.isCultivator && chen.ageYears === 63 && xuan.isCultivator && xuan.lifespanMax > wang.lifespanMax,
    'NPC 随世界日同步长岁且区分凡人/修士寿元', `王掌柜=${wang.ageLabel}，陈药师=${chen.ageLabel}，玄清子=${xuan.ageLabel}/${xuan.lifespanMax}岁`);

  const honorElder = ageMod.honorificGuidanceOf({ npcAge: 62, npcRealm: 0, playerAge: 22, playerRealm: 0, playerGender: '男' });
  const honorHigh = ageMod.honorificGuidanceOf({ npcAge: 48, npcRealm: 0, playerAge: 24, playerRealm: 5, playerGender: '男' });
  check(honorElder.npcCallsPlayer === '后生' && honorHigh.npcCallsPlayer === '道长',
    '称呼指引同时兼顾凡俗年齿与修仙界达者为先');

  bondsMod.recordBondEvent({
    playerId: pid, npcId: 'wangzhanggui', eventKind: 'coop', delta: 5,
    reason: '同御恶客', idempotencyKey: 'age-test-bond-1'
  });
  const bondList = bondsMod.listNpcBonds(pid);
  const wangBond = bondList.find(b => b.npcId === 'wangzhanggui');
  check(!!wangBond && wangBond.npcAge.ageYears === wang.ageYears,
    '故人与宿敌视图附带对方当前年岁与老态状态');

  // 8) 故人来信与久别摘要
  p = players.loadPlayerById(pid)!;
  p.flags.talked['wangzhanggui'] = 1;
  p.flags.met['wangzhanggui'] = 1;
  p.loc = 'zhenzhong';
  players.savePlayer(p);
  letterMod.deliverLetter(players.loadPlayerById(pid)!, w);
  const letters = repo.queryChronicle(pid, { kind: 'letter' }).entries;
  check(letters.length === 1 && letters[0]!.playerAge === ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day).ageYears,
    '故人来信写入修仙纪并记录当时骨龄');

  const retSum = summaryMod.buildReturnSummary(pid)!;
  check(retSum.ageSummary.ageYears === ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day).ageYears
    && retSum.ageSummary.lifespanMax > 0,
    '久别回归摘要包含当前骨龄与寿元状态');

  // 9) 对话上下文注入 age_cue 且严守 8192B 总预算
  const dlgView = dlgMod.replyViewOf(w, players.loadPlayerById(pid)!, {
    playerId: pid, playerName: p.name, npcId: 'wangzhanggui', loc: 'jiushi',
    playerText: '掌柜近来身子骨可还硬朗？', ruleReply: '还凑合，老骨头经不起折腾了。'
  });
  check(!!dlgView && dlgView.ruleText.includes('age_cue') && dlgMod.payloadBytesOf(dlgView.ruleText) <= dlgMod.DIALOGUE_PAYLOAD_MAX_BYTES,
    'NPC 对话载荷注入 age_cue 且满足 8192B 字节上限', `bytes=${dlgView ? dlgMod.payloadBytesOf(dlgView.ruleText) : 0}`);

  const hugeBody = {
    age_cue: '你62岁(暮年)，对方24岁(风华)，宜称「后生」',
    filler: '字'.repeat(2800)
  };
  const trimmed = dlgMod.renderLifeBudgetedPayload(hugeBody, 8192);
  check(!trimmed.includes('age_cue'), '对话载荷超总预算时优先裁去 age_cue 不挤占既有事实');

  // 10) 重启读库持久化一致性
  const beforeReload = ageMod.playerAgeViewOf(players.loadPlayerById(pid)!, w.day);
  const savedDay = w.day;
  driver.closeDb();
  runtime.bootstrap();
  runtime.world().day = savedDay;
  const reloadedP = players.loadPlayerById(pid)!;
  const afterReload = ageMod.playerAgeViewOf(reloadedP, savedDay);
  check(afterReload.ageYears === beforeReload.ageYears && afterReload.eventMonths === beforeReload.eventMonths
    && afterReload.lifespanMax === beforeReload.lifespanMax && afterReload.pillExtendedYears === beforeReload.pillExtendedYears,
    '关闭重开 SQLite 后骨龄、修仙月数与寿元上限完全一致');

  console.log(`\nALL PASS: ${results.length}/${results.length}`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
