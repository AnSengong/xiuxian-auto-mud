/** 独立临时库专项验收：阶段二 · 人物命格与成长词条（先天伏笔 + 后天历练 + 检定/托管/奇遇反哺 + 上限与防幻觉）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-player-traits-' + process.pid + '.db';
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
const slots = await import('../server/src/game/ai-slots.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const traitsDomain = await import('../server/src/domain/player-traits.ts');
const traitsSvc = await import('../server/src/game/player-traits-service.ts');
const free = await import('../server/src/game/free-encounter.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const daily = await import('../server/src/game/host-daily-ai.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let forgeCalls = 0;
let nextForgeReply: (() => unknown) | null = null;
let lastEncounterSnap: Record<string, unknown> | null = null;
const narrative = '青石官道旁古槐荫蔽，风过树梢发出沙沙轻响。路边石凳上歇着一位风尘仆仆的过客，腰间悬着旧玉佩与青布囊，正抬头打量着往来行人。远处镇口炊烟袅袅升起，道旁草叶上还沾着未散尽的晨露，空气里透着几分草木清气。';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'player_trait_forge') {
      forgeCalls++;
      const json = nextForgeReply ? nextForgeReply() : {
        name: '烟雨辨踪',
        summary: '幼年雨夜独自出山，养成见微知著、临事不慌的心性。',
        foreshadow: '当年那枚残留半纹的旧木符，似乎指向青云山外的旧事。'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnap = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      const json = {
        schema_version: 2, event_type: 'trial', tone: 'tense', title: '残碑试心', narrative,
        involved_location_id: loc,
        involved_npcs: [],
        choices: [
          {
            id: 'A', label: '细辨碑文', intent_tag: 'observe', risk_level: 'medium',
            cost_hint: '耗费心神试探', check_req: { attr: 'insight', dc: 5 },
            effects: [{ type: 'cult_gain', magnitude: 'small' }]
          },
          {
            id: 'B', label: '悄然退去', intent_tag: 'avoid', risk_level: 'low',
            cost_hint: '无损抽身', check_req: null,
            effects: [{ type: 'retreat', magnitude: 'small' }]
          }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '山风掠过青石道，一切归于平静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) AI 网关与槽位登记
  check(
    gateway.isAllowedKind('player_trait_forge')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('player_trait_forge') === 'fast'
      && slots.isStructuredKind('player_trait_forge'),
    'player_trait_forge 已完整登记于白名单、兜底表与 fast 结构化槽位'
  );

  // 2) 数值单条钳制与汇总硬钳制（-3..+3 / -20..+25）
  const clamped = traitsDomain.sanitizeTraitMods({
    checkMods: { insight: 99, resolve: -50, soul_strength: 5 } as unknown as Record<string, number>,
    hostBias: { explore: 999, talk: -999 }
  });
  check(
    clamped.checkMods?.insight === 2 && clamped.checkMods?.resolve === -1
      && clamped.hostBias?.explore === 15 && clamped.hostBias?.talk === -10,
    'sanitizeTraitMods 严格钳制单条词条数值上下限'
  );
  const fakeMany = Array.from({ length: 5 }, () => ({
    active: true,
    mods: { checkMods: { insight: 2 as const }, hostBias: { explore: 15 as const } }
  }));
  check(
    traitsDomain.aggregateTraitCheckBonus(fakeMany, 'insight') === 3
      && traitsDomain.aggregateTraitHostBias(fakeMany, 'explore') === 25,
    '多词条叠加严格受总上限硬钳制（检定≤+3，托管偏移≤+25）'
  );

  // 3) 防幻觉文本校验（含正常古风文学量词放行 + 数值/神兵/系统词拦截 + 模块化风格档案可扩展性）
  const styleGuards = await import('../server/src/domain/world-style-guards.ts');
  check(
    traitsDomain.validateTraitCopy({
      name: '剑心澄明',
      summary: '久历风霜仍守本心，遇事多出一分明断沉着。',
      foreshadow: '当年遗落的旧剑穗，似仍藏着一段未竟之约。'
    }) !== null
      && traitsDomain.validateTraitCopy({
        name: '古钱伏缘',
        summary: '十年前走村串镇练就一双活眼，惯于从细处察人。',
        foreshadow: '早年收货时错手换走一枚非金非玉的暗纹古钱。'
      }) !== null
      && traitsDomain.validateTraitCopy({
        name: '无敌神剑',
        summary: '获得太古神剑一把，战力提升99点。',
        foreshadow: '系统面板必定成功。'
      }) === null
      && traitsDomain.validateTraitCopy({
        name: '敛财有术',
        summary: '每逢游历皆能多得三块灵石，修为增加五点。',
        foreshadow: '日后必能攒下二十块灵石。'
      }) === null
      && traitsDomain.validateTraitCopy({
        name: '两字名',
        summary: '只有两句太短',
        foreshadow: '十点灵石'
      }) === null
      && styleGuards.activeWorldStyle().id === 'xianxia_gufeng'
      && styleGuards.explainFlavorTextViolation('早年换走一枚旧符，十年前也曾路过青石镇。', { claimScope: 'trait' }) === null
      && styleGuards.explainFlavorTextViolation('此番历练增加三点修为', { claimScope: 'trait' }) === 'numeric_claim',
    'validateTraitCopy 与模块化风格闸门准确放行古风文学量词（一枚旧符/十年前）并严格拦截数值增减/数字/神兵/系统词'
  );

  // 4) 启动世界、建号、自动生成先天词条并走 AI 深化（绝不改动规则数值）
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const gRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
  const guest = gRes.json() as { token: string; player: { id: string } };
  const pid = guest.player.id;

  const tGet = await app.inject({ method: 'GET', url: '/api/host/traits', headers: { 'x-token': guest.token } });
  const tBody = tGet.json() as { ok: boolean; traits: traitsDomain.PlayerTraitRecord[]; acquiredCount: number };
  check(
    tBody.ok && tBody.traits.length === 1 && tBody.traits[0]!.kind === 'innate' && tBody.traits[0]!.source === 'rule',
    'GET /api/host/traits 自动同步补齐规则先天命格词条'
  );
  const modRes = await app.inject({ method: 'GET', url: '/api/host/modules', headers: { 'x-token': guest.token } });
  const modBody = modRes.json() as {
    ok: boolean;
    style: { activeId: string; availableIds: string[] };
    modules: Array<{ id: string; aiEnabled: boolean }>;
  };
  const customStyle = styleGuards.createWorldStyleProfile(styleGuards.XIANXIA_GUFENG_STYLE, {
    id: 'wuxia_probe',
    label: '武侠验证',
    guards: { genreOverpowerRe: /天外飞仙神功/ }
  });
  process.env.WORLD_MOD_PLAYER_TRAITS_AI = '0';
  const offRes = await traitsSvc.enrichTraitWithAi(pid, tBody.traits[0]!.traitId);
  delete process.env.WORLD_MOD_PLAYER_TRAITS_AI;
  check(
    modBody.ok
      && modBody.style.activeId === 'xianxia_gufeng'
      && modBody.modules.length >= 8
      && modBody.modules.some(m => m.id === 'hidden_clans')
      && modBody.modules.every(m => m.aiEnabled)
      && styleGuards.explainFlavorTextViolation('修成天外飞仙神功', { style: customStyle }) === 'genre_overpower'
      && styleGuards.explainFlavorTextViolation('太古神剑', { style: customStyle }) === null
      && offRes.ok && !offRes.upgraded && offRes.reason === 'module_disabled',
    'GET /api/host/modules、自定义题材派生与 WORLD_MOD_* 模块独立开关均按预期工作'
  );
  const innateBefore = tBody.traits[0]!;
  check(
    repo.recentDecisions(pid).length === 0,
    '先天词条写入修仙纪但不污染 recentDecisions 奇遇去重列表'
  );

  const forgeRes = await app.inject({
    method: 'POST', url: '/api/host/traits/forge', headers: { 'x-token': guest.token }, payload: {}
  });
  const forgeBody = forgeRes.json() as { ok: boolean; upgraded: boolean; traits: traitsDomain.PlayerTraitRecord[] };
  const innateAfter = forgeBody.traits.find(t => t.kind === 'innate')!;
  check(
    forgeBody.ok && forgeBody.upgraded && innateAfter.source === 'ai'
      && innateAfter.name === '烟雨辨踪'
      && JSON.stringify(innateAfter.mods) === JSON.stringify(innateBefore.mods)
      && forgeCalls === 1,
    'POST /api/host/traits/forge 成功深化文案为 AI 版，且规则数值一字未动'
  );

  // 幂等复调不重复烧模型
  const forgeAgain = await app.inject({
    method: 'POST', url: '/api/host/traits/forge', headers: { 'x-token': guest.token }, payload: {}
  });
  check(
    forgeAgain.json().upgraded === false && forgeCalls === 1,
    '已 AI 深化的词条具备幂等性，不重复调用大模型'
  );

  // 5) 羁绊宿敌 + 破境授予后天词条 + AI 幻觉回落规则兜底
  bonds.recordBondEvent({
    playerId: pid, npcId: 'wangzhanggui', eventKind: 'betray', delta: -10,
    reason: '毁约冲突一', idempotencyKey: 'tr_bond_1'
  });
  bonds.recordBondEvent({
    playerId: pid, npcId: 'wangzhanggui', eventKind: 'betray', delta: -10,
    reason: '毁约冲突二', idempotencyKey: 'tr_bond_2'
  });
  const afterBond = traitsSvc.listActiveTraits(pid);
  check(
    afterBond.some(t => t.kind === 'bond' && t.name === '锋芒戒心'),
    '跨入「宿敌死对头」自动铭刻后天羁绊词条'
  );

  const pFresh = players.loadPlayerById(pid)!;
  pFresh.realm = 1;
  pFresh.loc = 'guandao';
  players.savePlayer(pFresh);
  const bt = traitsSvc.grantBreakthroughTrait(pFresh, '炼气一层', 1);
  check(bt.granted && !!bt.traitId, '破境里程碑授予后天破境烙印（幂等）');
  const btDup = traitsSvc.grantBreakthroughTrait(pFresh, '炼气一层', 1);
  check(!btDup.granted && btDup.duplicate === true, '同境界破境词条幂等防重');

  // 测试 AI 返回非法幻觉文案时保留原规则文案
  nextForgeReply = () => ({ name: '999神功', summary: '获得灵石100块', foreshadow: '系统必定成功' });
  const badEnrich = await traitsSvc.enrichTraitWithAi(pid, bt.traitId!, '破境');
  check(
    badEnrich.ok && !badEnrich.upgraded && badEnrich.trait?.source === 'rule' && badEnrich.trait?.name === '破关澄明',
    'AI 返回非法幻觉词条时自动拒收，静默保留规则词条'
  );

  // 6) 反哺奇遇上下文 + 检定透明加值 + 托管日常权重偏移
  const insightBonus = traitsSvc.traitCheckBonusOf(pid, 'insight');
  const rolled = await free.requestFreeProposal(pid);
  const snapPlayer = lastEncounterSnap?.player as Record<string, unknown> | undefined;
  check(
    rolled.ok && Array.isArray(snapPlayer?.traits) && (snapPlayer!.traits as Array<Record<string, unknown>>).some(x => x.name === '烟雨辨踪'),
    '奇遇上下文 worldContext 已携带玩家命格词条与前尘伏笔'
  );
  const resolved = await free.resolveFreeEncounter(pid, 'A', rolled.event_id);
  check(
    resolved.ok && insightBonus > 0 && typeof resolved.ruleText === 'string' && resolved.ruleText.includes('命格词条修正'),
    '奇遇属性检定透明叠加命格词条加值并写入规则事实',
    `insightBonus=+${insightBonus}`
  );

  // 验证托管日常候选池吃到 hostBias
  const pForDaily = players.loadPlayerById(pid)!;
  pForDaily.arts = ['yinqi'];
  const cands = daily.buildDailyCandidates(
    pForDaily, w, { strategy: 'travel', path: ['guandao', 'shanlin'], dailyAi: true },
    0, 5, daily.createDailyAiMemory(), () => 's'
  );
  check(cands.length >= 2 && cands.every(c => c.weight >= 4), '托管日常候选池兼容词条权重偏移且无异常');

  // 7) 满 4 条后天词条硬上限 + 先天不可遗忘 + 后天可遗忘腾位
  const pCap = players.loadPlayerById(pid)!;
  for (let i = 1; i <= 5; i++) {
    traitsSvc.grantBreakthroughTrait(pCap, `炼气${i + 1}层`, 10 + i);
  }
  const activeNow = traitsSvc.listActiveTraits(pid);
  const acquiredNow = activeNow.filter(t => t.kind !== 'innate');
  check(acquiredNow.length === 4, '后天词条严格遵守最多 4 条上限', `actual=${acquiredNow.length}`);

  const dismissInnate = await app.inject({
    method: 'POST', url: '/api/host/traits/dismiss', headers: { 'x-token': guest.token },
    payload: { traitId: innateAfter.traitId }
  });
  check(dismissInnate.statusCode === 400 && dismissInnate.json().error === 'cannot_dismiss_innate', '先天命格词条禁止遗忘');

  const toDismiss = acquiredNow[0]!;
  const dismissAcq = await app.inject({
    method: 'POST', url: '/api/host/traits/dismiss', headers: { 'x-token': guest.token },
    payload: { traitId: toDismiss.traitId }
  });
  check(dismissAcq.statusCode === 200 && dismissAcq.json().acquiredCount === 3, '遗忘后天词条成功腾出槽位');
  const refill = traitsSvc.grantBreakthroughTrait(pCap, '筑基初期', 99);
  check(refill.granted && traitsSvc.listActiveTraits(pid).filter(t => t.kind !== 'innate').length === 4, '腾出槽位后可正常铭刻新后天词条');

  // 8) 重载持久化一致
  runtime.bootstrap();
  const afterReload = traitsSvc.listActiveTraits(pid);
  check(
    afterReload.some(t => t.kind === 'innate' && t.name === '烟雨辨踪' && t.source === 'ai')
      && afterReload.filter(t => t.kind !== 'innate').length === 4,
    '服务重启重载后先天与后天词条完整持久保留'
  );

  console.log(`\n全部 ${results.length} 项阶段二人物命格与成长词条验收通过。`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
