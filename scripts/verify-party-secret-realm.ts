/** 独立临时库专项验收：同行小队扩充名单（10位静态+奇遇动态故人）、友好度/信任门禁、组队下秘境与单人秘境视图。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-party-secret-realm-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|LGE_PARTY|RED_EDGE_PARTY)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '0',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const cfg = await import('../server/src/shared/config.ts');
const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const partyRuntime = await import('../server/src/game/party-runtime.ts');
const partyNpcs = await import('../server/src/domain/data/party-npcs.ts');
const { partyDungeon } = await import('../server/src/domain/data/party-dungeons.ts');
const { partyEntryLoc } = await import('../server/src/domain/party/entry.ts');
const { npcPartyRefusal } = await import('../server/src/domain/party/contracts.ts');
const { npcInvitationFactsOf } = await import('../server/src/domain/party/invitation-relation.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');
const store = await import('../server/src/domain/store.ts');
const { REALM_TOKEN } = await import('../server/src/domain/data/secret-realms.ts');
const { saveWorld } = await import('../server/src/db/repositories/world-repo.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let reqSeq = 0;
async function partyAct(
  app: ReturnType<typeof buildApp>,
  token: string,
  ctl: { type: string; payload: Record<string, unknown> }
) {
  const payload = { ...ctl.payload, requestId: `test_req_${++reqSeq}` };
  return app.inject({
    method: 'POST',
    url: '/api/action',
    headers: { 'x-token': token },
    payload: { type: ctl.type, text: JSON.stringify(payload) }
  });
}

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) 默认开关与名单扩充核对
  check(partyRuntime.partyEnabled() === true, '同行小队开关默认开启（可用 LGE_PARTY=0 关闭）');
  check(cfg.RED_EDGE_PARTY_RELATION_ENABLED === true, 'NPC 组队友好度门禁默认开启（可用 RED_EDGE_PARTY_RELATION_ENABLED=0 关闭）');

  const companionIds = Object.keys(partyNpcs.PARTY_COMPANIONS);
  check(companionIds.length === 10, '静态可邀 NPC 名单已扩充至 10 位', companionIds.join(', '));
  check(
    Object.keys(partyNpcs.PARTY_NPC_EXCLUDED).every(id => !partyNpcs.partyNpcRoleOf(id))
      && !partyNpcs.partyNpcRoleOf('limubai')
      && !partyNpcs.partyNpcRoleOf('fangshouyi'),
    '排除名单、tier3 核心角色与固定岗位职责人仍严格不可入队'
  );

  runtime.bootstrap();
  app = buildApp();
  const w = runtime.world();
  // 白天时辰避免 NPC 夜间归巢/入睡干扰
  w.hour = 10;

  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const tokenA = gA.token, idA = gA.player.id;
  const idB = gB.player.id;

  // 把玩家 A 与玄清子放到酒肆
  const pA = players.loadPlayerById(idA)!;
  pA.loc = 'jiushi';
  pA.realm = 2;
  pA.cultivation = stageFromLegacyRealm(2);
  pA.cult = 0;
  store.addItem(pA, REALM_TOKEN, 2);
  players.savePlayer(pA);
  w.npc.xuanqingzi!.loc = 'jiushi';
  w.npc.xuanqingzi!.departed = false;

  // 2) 创建队伍
  const snap0 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const createCtl = snap0.partyUi?.controls.find(c => c.type === 'party_create');
  check(!!createCtl && createCtl.enabled, '快照 partyUi 正确呈现「创建队伍」控件');
  const createRes = await partyAct(app, tokenA, createCtl!);
  check(createRes.statusCode === 200, '玩家 A 成功创建同行小队');

  // 3) 静态 NPC（老道士·玄清子）友好度与信任门禁测试
  const snap1 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const candXqz0 = snap1.partyUi?.candidates.find(c => c.id === 'npc:xuanqingzi');
  check(
    !!candXqz0 && candXqz0.role === '阵法' && !candXqz0.control.enabled && (candXqz0.control.reason ?? '').includes('交情与信任'),
    '陌生/低信任静态 NPC 在候选中灰态并提示需先积累交情与信任',
    candXqz0?.control.reason ?? ''
  );

  // 直接绕过按钮发请求也必须被服务端拒收
  const denyUnfamiliar = await partyAct(app, tokenA, candXqz0!.control);
  check(denyUnfamiliar.statusCode !== 200 || (denyUnfamiliar.json() as { ok: boolean }).ok === false, '服务端严格拦截陌生 NPC 入队请求');

  // 交恶态（score < 0）触发 relation_hostile
  w.npc.xuanqingzi!.relation = w.npc.xuanqingzi!.relation ?? {};
  w.npc.xuanqingzi!.relation[idA] = { score: -5, familiarity: 2, trust: 0, affinity: -3, obligation: 0 };
  const hostileRefusal = npcPartyRefusal(npcInvitationFactsOf(w, 'xuanqingzi', { inviterId: idA, inviterLoc: 'jiushi', occupancy: {} }));
  check(hostileRefusal === 'relation_hostile', '与 NPC 交恶时明确返回 relation_hostile');

  // 提升交情与信任至达标（score >= 4 && trust >= 2）后成功入队
  w.npc.xuanqingzi!.relation[idA] = { score: 7, familiarity: 5, trust: 3, affinity: 4, obligation: 0 };
  const snap2 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const candXqz1 = snap2.partyUi?.candidates.find(c => c.id === 'npc:xuanqingzi');
  check(!!candXqz1 && candXqz1.control.enabled, '交情与信任达标后玄清子变为可邀请状态');
  const invXqz = await partyAct(app, tokenA, candXqz1!.control);
  check(invXqz.statusCode === 200 && (invXqz.json() as { ok: boolean }).ok === true, '成功邀请老道士·玄清子加入同行小队');

  // 4) 奇遇落户动态活人（enc_*）自动职能映射 + 友好度门禁 + 入队
  const dynId = 'enc_herb_gatherer_test01';
  w.npcDefs = w.npcDefs ?? {};
  w.npcDefs[dynId] = {
    identity: {
      id: dynId,
      name: '沈青松',
      desc: '常在山林采药的温和郎中，颇通疗伤回气之道。',
      realm: 2,
      home: 'jiushi',
      origin: 'wanderer',
      age0: 32,
      birthTick: 0
    },
    tier: 1,
    persistence: 'persistent',
    anchored: false,
    personality: { warmth: 70, caution: 55, pride: 40, greed: 30, honesty: 80 }
  } as unknown as NonNullable<typeof w.npcDefs>[string];
  w.npc[dynId] = {
    loc: 'jiushi',
    mood: '平和',
    last: 0,
    moved: 0,
    departed: false,
    tier: 1,
    persistence: 'persistent',
    realm: 2,
    relation: {},
    memory: [],
    knowledge: [],
    ties: {}
  } as unknown as (typeof w.npc)[string];

  const dynRole = partyNpcs.partyNpcRoleFor(dynId, {
    anchored: false, tier: 1, persistence: 'persistent', name: '沈青松', desc: '山林采药郎中'
  });
  check(dynRole === 'support' && !!partyNpcs.partyNpcKitFor(dynId, dynRole), '奇遇落户采药客动态 NPC 自动映射为补给职能并配独立随队配置');

  const snapDyn0 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const candDyn0 = snapDyn0.partyUi?.candidates.find(c => c.id === 'npc:' + dynId);
  check(
    !!candDyn0 && candDyn0.role === '补给' && !candDyn0.control.enabled,
    '未达友好度的奇遇动态活人同样受交情门禁拦截'
  );

  w.npc[dynId]!.relation[idA] = { score: 8, familiarity: 6, trust: 4, affinity: 5, obligation: 0 };
  saveWorld(w);
  const snapDyn1 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const candDyn1 = snapDyn1.partyUi?.candidates.find(c => c.id === 'npc:' + dynId);
  check(!!candDyn1 && candDyn1.control.enabled, '动态故人达标交情与信任后开放邀请');
  const invDyn = await partyAct(app, tokenA, candDyn1!.control);
  check(invDyn.statusCode === 200 && (invDyn.json() as { ok: boolean }).ok === true, '成功将奇遇动态故人「沈青松」邀入小队');

  // 5) 集合至药谷秘境入口、确认准备、进入同行试炼并打一回合协同战斗
  const yaogu = partyDungeon('yaogu_party')!;
  const entryLoc = partyEntryLoc(yaogu)!;
  const pA2 = players.loadPlayerById(idA)!;
  pA2.loc = entryLoc;
  players.savePlayer(pA2);
  w.npc.xuanqingzi!.loc = entryLoc;
  w.npc[dynId]!.loc = entryLoc;
  saveWorld(w);

  const snapPrep = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const readyCtl = snapPrep.partyUi?.preparation?.controls.find(c => c.type === 'party_ready');
  check(!!readyCtl && readyCtl.enabled, '到达秘境入口后可点击确认准备', `entry=${entryLoc}`);
  const readyRes = await partyAct(app, tokenA, readyCtl!);
  check(readyRes.statusCode === 200 && (readyRes.json() as { ok: boolean }).ok === true, '确认准备成功');

  const snapEnter = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const enterCtl = snapEnter.partyUi?.preparation?.controls.find(c => c.type === 'party_enter');
  check(!!enterCtl && enterCtl.enabled, '全员就绪后「进入试炼」按钮开放');
  const enterRes = await partyAct(app, tokenA, enterCtl!);
  check(enterRes.statusCode === 200 && (enterRes.json() as { ok: boolean }).ok === true, '带静态 NPC + 奇遇动态故人成功进入药谷同行试炼');

  const snapBattle = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const battle = snapBattle.partyUi?.battle;
  check(
    snapBattle.partyUi?.active === true
      && !!battle
      && snapBattle.partyUi.members.length === 3
      && battle.controls.some(c => c.type === 'party_round' && c.enabled),
    '试炼回合战视图完整输出 3 人编队（玩家+玄清子+动态故人）与可出招控件'
  );

  const roundCtl = battle!.controls.find(c => c.type === 'party_round' && c.enabled)!;
  const roundRes = await partyAct(app, tokenA, roundCtl);
  check(roundRes.statusCode === 200 && (roundRes.json() as { ok: boolean }).ok === true, '提交第一回合指令成功，两名 NPC 队友自动协同出手');

  const snapAfterRound = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  check(
    (snapAfterRound.partyUi?.battle?.history.length ?? 0) >= 1,
    '战报记录已产出回合交手结果'
  );

  // 6) 单人秘境入口视图验证（玩家 B 站在药谷入口）
  const pB = players.loadPlayerById(idB)!;
  pB.loc = entryLoc;
  pB.realm = 2;
  pB.cultivation = stageFromLegacyRealm(2);
  pB.cult = 0;
  store.addItem(pB, REALM_TOKEN, 1);
  players.savePlayer(pB);

  const snapSr = runtime.buildSnapshot(players.loadPlayerById(idB)!);
  check(
    !!snapSr.secretRealm?.entrance && snapSr.secretRealm.entrance.key === 'yaogu' && snapSr.secretRealm.entrance.ok === true,
    '单人秘境 snapshot.secretRealm.entrance 完整输出入口与进入控件'
  );

  console.log(`\nALL ${passed}/${passed} party-secret-realm checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
