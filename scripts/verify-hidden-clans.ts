/** 独立临时库专项验收：阶段三 · 隐世家族（零剧透门禁、神识察微、多人引荐拜帖、客卿密托与 AI 深化冻结）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-hidden-clans-' + process.pid + '.db';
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
const worldMods = await import('../server/src/shared/world-modules.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const clanDomain = await import('../server/src/domain/hidden-clans.ts');
const clanSvc = await import('../server/src/game/hidden-clans-service.ts');
const free = await import('../server/src/game/free-encounter.ts');
const store = await import('../server/src/domain/store.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');
const { NPCS } = await import('../server/src/domain/world-data.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let forgeCalls = 0;
let nextForgeReply: (() => unknown) | null = null;
let lastEncounterSnap: Record<string, unknown> | null = null;
const cleanNarrative = '山林晨雾尚未散去，石阶两侧古柏苍翠，林间偶有白鹤长鸣掠过山岚。你驻足细看崖壁上斑驳的青苔旧痕，山风轻拂袖角，四周溪声潺潺，草木气息格外清冽宁静。';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'hidden_clan_forge') {
      forgeCalls++;
      const payload = JSON.parse(req.view.ruleText) as { surname: string };
      const s = payload.surname;
      const json = nextForgeReply ? nextForgeReply() : {
        name: `${s}氏隐庐`,
        creed: '藏锋守静，不涉红尘纷争，唯护祖脉长青。',
        secretIntro: `隐于山雾深处的${s}氏旧族，世代闭门参研古术，外人纵然行经近旁，也只觉林气森然难辨门庭。`,
        patriarchName: `${s}知玄`,
        elderName: `${s}清音`,
        heirloomArt: '玄雾藏锋诀'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnap = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      const json = {
        schema_version: 2, event_type: 'social', tone: 'warm', title: '山林偶感', narrative: cleanNarrative,
        involved_location_id: loc, involved_npcs: [],
        choices: [
          { id: 'A', label: '凝神察看', intent_tag: 'observe', risk_level: 'low', cost_hint: '稍费心神', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
          { id: 'B', label: '转身离去', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不作停留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '山风渐息，林木复归宁静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) AI 注册与模块登记检查
  check(
    gateway.isAllowedKind('hidden_clan_forge')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('hidden_clan_forge') === 'fast'
      && slots.isStructuredKind('hidden_clan_forge')
      && worldMods.worldModulesSnapshot().modules.some(m => m.id === 'hidden_clans'),
    'hidden_clan_forge 已完整登记于网关、兜底表、fast 槽位与 world-modules'
  );

  runtime.bootstrap();
  app = buildApp();

  // 2) 确定性 3 座隐世家族生成 + 全局防重名检查
  const clans = clanSvc.ensureHiddenClansSync();
  check(clans.length === 3, '默认生成 3 座隐世家族', clans.map(c => `${c.name}@${c.anchorLoc}`).join(', '));
  const staticNames = new Set(Object.values(NPCS).map(n => n.name));
  const clanNames = new Set(clans.map(c => c.name));
  const personNames = new Set(clans.flatMap(c => [c.patriarchName, c.elderName]));
  check(
    clanNames.size === 3 && personNames.size === 6
      && ![...personNames].some(n => staticNames.has(n)),
    '隐世家族名与家主/长老名均互不重复且不与静态 NPC 撞名'
  );

  // 创建玩家 A（主测）与玩家 B（联机被推荐人）
  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const tokenA = gA.token, idA = gA.player.id;
  const tokenB = gB.token, idB = gB.player.id;

  const targetClan = clans[0]!;
  const pA = players.loadPlayerById(idA)!;
  pA.loc = targetClan.anchorLoc;
  pA.realm = 0;
  pA.cultivation = stageFromLegacyRealm(0);
  pA.cult = 0;
  pA.flags.fate = { ...(pA.flags.fate ?? { root: 10, body: 10, insight: 10, sense: 8, luck: 10 }), sense: 8 };
  players.savePlayer(pA);

  // 3) 严格零剧透边界检查（未识破玩家拿不到名称/家主/AI深化/奇遇上下文）
  check(clanSvc.listVisibleHiddenClansForPlayer(idA).length === 0, '未识破玩家可见隐世家族列表为空');
  check(clanSvc.visibleHiddenClanAtLocation(targetClan.anchorLoc, idA) === null, '未识破玩家在锚点拿不到隐世家族实体信息');

  const hint = clanSvc.hiddenClanProbeHintAt(idA, targetClan.anchorLoc);
  check(
    !!hint && !hint.canProbe && !hint.hint.includes(targetClan.name) && !hint.hint.includes(targetClan.patriarchName),
    '未识破提示仅呈现模糊隐阵意象，绝不剧透家族名与家主名'
  );

  const forgeDeny = await app.inject({
    method: 'POST', url: '/api/host/hidden-clans/forge',
    headers: { 'x-token': tokenA },
    payload: { clanId: targetClan.clanId }
  });
  check(forgeDeny.statusCode === 403, '未识破玩家调用 /host/hidden-clans/forge 被拒 403');

  // 奇遇快照不注入未识破隐世家族，且防剧透守卫拒绝正文中偷跑未识破家主名
  const roll0 = await free.requestFreeProposal(idA);
  check(roll0.ok && lastEncounterSnap !== null && !('hidden_clan' in lastEncounterSnap), '未识破时奇遇快照绝不注入 hidden_clan 剧透字段');
  free.discardFreeEncounter(idA);

  const leakCheck = free.inspectFreeEncounterProposal({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '林间遇人',
    narrative: `你在山林雾气深处隐约听说${targetClan.patriarchName}正在暗中布阵，林间古松影影绰绰，阵意森然难以捉摸，山风轻拂袖角，四周溪声潺潺，你驻足打量前方青石古道。`,
    involved_location_id: targetClan.anchorLoc, involved_npcs: [],
    choices: [
      { id: 'A', label: '凝神察看', intent_tag: 'observe', risk_level: 'low', cost_hint: '稍费心神', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '转身退开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再停留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  }, {
    loc: targetClan.anchorLoc, aliveNpcIds: new Set(),
    offsiteSectLeaderNames: new Set([targetClan.patriarchName, targetClan.elderName])
  });
  check(!leakCheck.ok && leakCheck.error === 'unlisted_name', '奇遇防剧透守卫成功拦截未识破隐世家族家主名泄漏');

  // 4) 神识察微门禁：神识/境界不足时识破失败；达标后识破成功并写修仙纪
  const probeFail = clanSvc.probeHiddenClan(idA);
  check(!probeFail.ok && (probeFail.error === 'realm_too_low' || probeFail.error === 'sense_too_low'), '神识/境界不足时察微识破被拒');

  const pA2 = players.loadPlayerById(idA)!;
  pA2.realm = Math.max(2, targetClan.minRealm);
  pA2.cultivation = stageFromLegacyRealm(pA2.realm);
  pA2.cult = 0;
  pA2.flags.fate = { ...(pA2.flags.fate ?? { root: 10, body: 10, insight: 10, sense: 18, luck: 10 }), sense: targetClan.senseThreshold + 2 };
  players.savePlayer(pA2);

  const probeOk = clanSvc.probeHiddenClan(idA);
  check(probeOk.ok && probeOk.discovered === true, '神识与境界达标后成功识破隐世家族门庭');
  check(clanSvc.visibleHiddenClanAtLocation(targetClan.anchorLoc, idA)?.clanId === targetClan.clanId, '识破后锚点立即可见该隐世家族');

  // 5) 日常客卿互动 + 每日防刷 + 交付密托消耗物品与升档客卿
  const act1 = clanSvc.interactHiddenClan(idA, targetClan.clanId, 'pay_respect');
  check(act1.ok, '首次登门拜会论道成功');
  const actDup = clanSvc.interactHiddenClan(idA, targetClan.clanId, 'consult_lore');
  check(!actDup.ok && actDup.error === 'interacted_today', '同日重复拜会返回 interacted_today 防刷');

  // 推进到次日，测密托缺物拦截 + 携物消耗 + 达到客卿声望>=8
  runtime.world().day += 1;
  const errandMiss = clanSvc.interactHiddenClan(idA, targetClan.clanId, 'secret_errand');
  check(!errandMiss.ok && errandMiss.error === 'missing_errand_item', '无密托所需物资时返回 missing_errand_item');

  const pA3 = players.loadPlayerById(idA)!;
  store.addItem(pA3, targetClan.errandItem, 2);
  players.savePlayer(pA3);
  const stonesBefore = players.loadPlayerById(idA)!.stones;
  const errandOk = clanSvc.interactHiddenClan(idA, targetClan.clanId, 'secret_errand');
  const pAAfterErrand = players.loadPlayerById(idA)!;
  check(
    errandOk.ok && store.itemCount(pAAfterErrand, targetClan.errandItem) === 1 && pAAfterErrand.stones > stonesBefore,
    '交付家族密托精确扣除 1 份物品并原子发放灵石与修为'
  );

  // 确保达到客卿档位（>=8）以测试多人引荐拜帖
  driver.getDb().prepare('UPDATE hidden_clan_relations SET standing=10 WHERE player_id=? AND clan_id=?').run(idA, targetClan.clanId);

  // 6) 多人引荐拜帖：不在同地被拒；同地引荐成功，B 立即识破，同日二次引荐被拒
  const refFar = clanSvc.issueClanReferral(idA, idB, targetClan.clanId);
  check(!refFar.ok && refFar.error === 'target_not_here', '对方不在当前地点时签发引荐拜帖被拒');

  const pB = players.loadPlayerById(idB)!;
  pB.loc = targetClan.anchorLoc;
  players.savePlayer(pB);

  const refOk = await app.inject({
    method: 'POST', url: '/api/host/hidden-clans/refer',
    headers: { 'x-token': tokenA },
    payload: { clanId: targetClan.clanId, targetPlayerId: idB }
  });
  check(refOk.statusCode === 200 && (refOk.json() as { ok: boolean }).ok === true, '客卿 A 当面签发引荐拜帖给同地好友 B 成功');
  const visB = clanSvc.listVisibleHiddenClansForPlayer(idB);
  check(visB.some(c => c.clanId === targetClan.clanId && c.relation.invitedBy === pA3.name), '好友 B 立即识破该隐世家族并记录引荐人');

  const refDup = clanSvc.issueClanReferral(idA, idB, targetClan.clanId);
  check(!refDup.ok && (refDup.error === 'referred_today' || refDup.error === 'already_discovered'), '同日重复引荐被拒');

  // 7) AI 底蕴深化：幻觉/错姓拒收回退；合法 JSON 深化冻结且不重复调模型；冷重启持久不丢
  nextForgeReply = () => ({
    name: '绝世神族999',
    creed: '系统奖励灵石100块并必得太古神器。',
    secretIntro: '这是一段带有心理创伤和数字999的幻觉描写，长度超过三十二个字用来测试防幻觉守卫是否拦截。',
    patriarchName: '王不合姓',
    elderName: '张乱编',
    heirloomArt: '神级大法'
  });
  const badForge = await clanSvc.enrichHiddenClanWithAi(targetClan.clanId);
  check(badForge.ok && !badForge.upgraded && badForge.clan?.source === 'rule', '幻觉/错姓 AI 深化被守卫拒收并安全保留规则文本');

  nextForgeReply = null;
  const goodForge = await clanSvc.enrichHiddenClanWithAi(targetClan.clanId);
  check(goodForge.ok && goodForge.upgraded && goodForge.clan?.source === 'ai', '合法 AI 底蕴深化通过校验并冻结为 source=ai');
  const callsAfterForge = forgeCalls;
  const secondForge = await clanSvc.enrichHiddenClanWithAi(targetClan.clanId);
  check(secondForge.ok && !secondForge.upgraded && forgeCalls === callsAfterForge, '已冻结家族不再重复消耗 AI 调用');
  const forgedName = goodForge.clan!.name;

  // 验证防幻觉纯函数覆盖
  check(clanDomain.validateHiddenClanCopy({ name: `${targetClan.surname}氏别院` }, targetClan.surname, new Set(), new Set()) === null, '缺键载荷被 validateHiddenClanCopy 拒绝');

  // 8) 冷重启持久化核对
  await app.close();
  app = undefined;
  driver.closeDb();
  driver.migrate();
  const reloadedClans = clanSvc.listVisibleHiddenClansForPlayer(idB);
  check(reloadedClans.some(c => c.clanId === targetClan.clanId && c.name === forgedName && c.source === 'ai'), '冷重启后隐世家族 AI 深化名号与好友识破关系完整保留');

  console.log(`\nALL ${passed}/${passed} hidden-clans checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
