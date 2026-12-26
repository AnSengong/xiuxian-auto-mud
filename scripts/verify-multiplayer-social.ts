/** 独立临时库专项验收：阶段一 · 多人账号绑定/登录切换/改名 + 跨地点传音频道权限与防刷。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-multiplayer-social-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '0',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const store = await import('../server/src/domain/store.ts');
const { SECTS } = await import('../server/src/domain/data/sects.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');
const { ensureSectMembership } = await import('../server/src/domain/sect-membership.ts');
const clanSvc = await import('../server/src/game/hidden-clans-service.ts');
const chatSvc = await import('../server/src/game/world-chat-service.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();

  // 1) 游客入世 + 积累进度后绑定邮箱，不丢档
  const g1 = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} });
  check(g1.statusCode === 200, '游客 A 入世成功');
  const g1Json = g1.json() as { token: string; player: { id: string; name: string } };
  const tokenA = g1Json.token;
  const playerAId = g1Json.player.id;

  const pA0 = players.loadPlayerById(playerAId)!;
  pA0.stones += 77;
  store.gainCult(pA0, 35);
  players.savePlayer(pA0);

  const bindRes = await app.inject({
    method: 'POST', url: '/api/auth/bind-email',
    headers: { 'x-token': tokenA },
    payload: { email: 'daoA@example.com', password: 'password123' }
  });
  check(bindRes.statusCode === 200 && (bindRes.json() as { ok: boolean }).ok === true, '游客 A 绑定邮箱成功');

  const meRes = await app.inject({ method: 'GET', url: '/api/me', headers: { 'x-token': tokenA } });
  const meJson = meRes.json() as { ok: boolean; player?: { id: string; email?: string } };
  check(meRes.statusCode === 200 && meJson.player?.id === playerAId && meJson.player?.email === 'daoa@example.com', '/api/me 返回已绑定邮箱且角色 ID 不变');

  // 2) 错误密码统一 401；正确密码重新登录保留原有存档
  const badLogin = await app.inject({
    method: 'POST', url: '/api/auth/login',
    payload: { email: 'daoA@example.com', password: 'wrongpassword' }
  });
  check(badLogin.statusCode === 401, '错密码登录统一返回 401');

  const loginRes = await app.inject({
    method: 'POST', url: '/api/auth/login',
    payload: { email: 'daoA@example.com', password: 'password123' }
  });
  const loginJson = loginRes.json() as { ok: boolean; token: string; player: { id: string; stones: number; cult: number } };
  check(
    loginRes.statusCode === 200 && loginJson.player.id === playerAId && loginJson.player.stones === pA0.stones && loginJson.player.cult === pA0.cult,
    '重新登录完整保留绑定前灵石与修为存档'
  );
  const tokenA2 = loginJson.token;

  // 3) 改道号 + 注册第二位同服玩家 B（同地互见）
  const renameRes = await app.inject({
    method: 'POST', url: '/api/character/name',
    headers: { 'x-token': tokenA2 },
    payload: { name: '林青河' }
  });
  check(renameRes.statusCode === 200, '玩家 A 改道号为「林青河」');

  const regB = await app.inject({
    method: 'POST', url: '/api/auth/register',
    payload: { email: 'daoB@example.com', password: 'password456' }
  });
  check(regB.statusCode === 200, '玩家 B 独立注册成功');
  const regBJson = regB.json() as { token: string; player: { id: string } };
  const tokenB = regBJson.token;
  const playerBId = regBJson.player.id;
  check(playerBId !== playerAId, '玩家 A 与 B 为不同角色实体');

  const snapA = runtime.buildSnapshot(players.loadPlayerById(playerAId)!);
  check(snapA.players.some(p => p.id === playerBId), '同地玩家 A 快照中可见玩家 B');

  // 4) 跨地点全服传音（玩家 B 移到山林，依然可见 A 在酒肆发出的 world 传音，且不可见字符被清洗）
  const pB = players.loadPlayerById(playerBId)!;
  pB.loc = 'shanlin';
  players.savePlayer(pB);

  const sendWorld = await app.inject({
    method: 'POST', url: '/api/world-chat',
    headers: { 'x-token': tokenA2 },
    payload: { channel: 'world', text: '道友\u200b可安好？\u202e青云山下相聚！' }
  });
  check(sendWorld.statusCode === 200, '玩家 A 发送全服传音成功');

  const readB = await app.inject({
    method: 'GET', url: '/api/world-chat?channel=world',
    headers: { 'x-token': tokenB }
  });
  const readBJson = readB.json() as { ok: boolean; messages: Array<{ speaker: string; text: string }> };
  const worldMsg = readBJson.messages.find(m => m.speaker === '林青河');
  check(
    readB.statusCode === 200 && !!worldMsg && worldMsg.text === '道友可安好？青云山下相聚！',
    '不同地点的玩家 B 收到全服传音，且零宽/方向控制字符已清除'
  );

  // 5) 发言限频（2 秒冷却）拦截
  const rapid = await app.inject({
    method: 'POST', url: '/api/world-chat',
    headers: { 'x-token': tokenA2 },
    payload: { channel: 'world', text: '刷屏测试' }
  });
  check(rapid.statusCode === 429, '2 秒内连续传音返回 429 限频');
  chatSvc.resetWorldChatCooldownForTests();

  // 6) 同门频道权限校验：未入门 403，入门后可读可发，外人仍 403
  const sectDenyA = await app.inject({
    method: 'GET', url: '/api/world-chat?channel=sect:qingyun',
    headers: { 'x-token': tokenA2 }
  });
  check(sectDenyA.statusCode === 403, '未入青云宗玩家 A 访问 sect:qingyun 被拒 403');

  const pA1 = players.loadPlayerById(playerAId)!;
  const qyAdm = SECTS.qingyun!.admission;
  pA1.realm = Math.max(pA1.realm, qyAdm.minRealm);
  pA1.cultivation = stageFromLegacyRealm(pA1.realm);
  pA1.cult = 0;
  pA1.quests[qyAdm.questLine] = Math.max(pA1.quests[qyAdm.questLine] ?? 0, qyAdm.minStage);
  ensureSectMembership(pA1);
  players.savePlayer(pA1);

  const sectSendA = await app.inject({
    method: 'POST', url: '/api/world-chat',
    headers: { 'x-token': tokenA2 },
    payload: { channel: 'sect:qingyun', text: '青云同门请于山门集合' }
  });
  check(sectSendA.statusCode === 200, '已入宗玩家 A 可在 sect:qingyun 频道传音');

  const sectDenyB = await app.inject({
    method: 'GET', url: '/api/world-chat?channel=sect:qingyun',
    headers: { 'x-token': tokenB }
  });
  check(sectDenyB.statusCode === 403, '非本宗玩家 B 读取 sect:qingyun 被拒 403');

  // 7) 隐世家族客卿频道权限校验：未识破/声望<8 返回 403，声望>=8 开放
  const clans = clanSvc.ensureHiddenClansSync();
  const clan = clans[0]!;
  const clanCh = `clan:${clan.clanId}`;

  const clanDeny0 = await app.inject({
    method: 'GET', url: `/api/world-chat?channel=${encodeURIComponent(clanCh)}`,
    headers: { 'x-token': tokenA2 }
  });
  check(clanDeny0.statusCode === 403, '未识破隐世家族时访问 clan 频道返回 403');

  driver.getDb().prepare(
    `INSERT INTO hidden_clan_relations (player_id, clan_id, discovered, discovered_via, standing)
     VALUES (?, ?, 1, '测试识破', 4)`
  ).run(playerAId, clan.clanId);
  const clanDenyLow = await app.inject({
    method: 'GET', url: `/api/world-chat?channel=${encodeURIComponent(clanCh)}`,
    headers: { 'x-token': tokenA2 }
  });
  check(clanDenyLow.statusCode === 403, '隐世家族声望不足 8（未达客卿）仍返回 403');

  driver.getDb().prepare('UPDATE hidden_clan_relations SET standing=10 WHERE player_id=? AND clan_id=?').run(playerAId, clan.clanId);
  chatSvc.resetWorldChatCooldownForTests();
  const clanSendA = await app.inject({
    method: 'POST', url: '/api/world-chat',
    headers: { 'x-token': tokenA2 },
    payload: { channel: clanCh, text: '客卿传音：山林异动已查明' }
  });
  check(clanSendA.statusCode === 200, '达到世家客卿（声望>=8）后可发送 clan 频道传音');

  const clanReadA = await app.inject({
    method: 'GET', url: `/api/world-chat?channel=${encodeURIComponent(clanCh)}`,
    headers: { 'x-token': tokenA2 }
  });
  const clanReadJson = clanReadA.json() as { channels: Array<{ id: string }>; messages: Array<{ text: string }> };
  check(
    clanReadA.statusCode === 200
      && clanReadJson.channels.some(c => c.id === clanCh)
      && clanReadJson.messages.some(m => m.text.includes('客卿传音')),
    '客卿频道列表自动包含该世家且消息正常落库读回'
  );

  const clanDenyB = await app.inject({
    method: 'GET', url: `/api/world-chat?channel=${encodeURIComponent(clanCh)}`,
    headers: { 'x-token': tokenB }
  });
  check(clanDenyB.statusCode === 403, '外人玩家 B 无法窃听隐世家族客卿频道（403）');

  console.log(`\nALL ${passed}/${passed} multiplayer-social checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
