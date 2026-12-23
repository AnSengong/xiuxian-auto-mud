/** 独立临时库验收：离线/久别回归摘要（不补造年月、严防泄密、ack 不污染进度、零网络）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-return-' + process.pid + '.db';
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
const { appendEventsWithIds } = await import('../server/src/db/repositories/event-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const scarce = await import('../server/src/game/scarce-resources.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  async function guest(name: string, loc: string) {
    const g = (await call('auth/guest')).json();
    const p = players.loadPlayerById(g.player.id)!;
    p.name = name; p.loc = loc; players.savePlayer(p);
    return { id: p.id, token: g.token as string };
  }

  // 1) 未登录 401
  check((await call('host/return-summary', '', undefined, 'GET')).statusCode === 401, '未登录访问久别摘要返回 401');

  const a = await guest('甲修', 'zhenzhong');
  const b = await guest('乙修', 'shanlin');

  // 2) 世界停走时不补造年月
  const paused = (await call('host/return-summary', a.token, undefined, 'GET')).json();
  check(paused.ok && paused.worldPaused === true && paused.elapsedTicks === 0 && paused.elapsedDays === 0 && paused.worldChanges.length === 0,
    '世界时钟未推进时不补造任何年月与变化');

  // 3) 保存志向/机缘槽/冷却，确保 ack 不覆盖
  repo.saveProgress(a.id, w.tick, {
    ...repo.progressOf(a.id, w.tick),
    gauge: 3, cooldown: 1, aspiration: 'sword',
    chain: null, clues: [], seen: [], lastTick: w.tick
  });

  // 4) 推进世界刻，混合写入：甲私有、乙私有、异地 scene、同地 scene、公开 world、未拆信
  w.tick = 10; w.day = 2;
  appendEventsWithIds(w, [
    { t: 'sys', actor: a.id, loc: 'zhenzhong', audience: 'self', text: '甲修本人亲历事件' },
    { t: 'sys', actor: b.id, loc: 'shanlin', audience: 'self', text: '乙修绝密事件' },
    { t: 'sys', loc: 'shanlin', audience: 'scene', text: '山林异地场景变动' },
    { t: 'sys', loc: 'zhenzhong', audience: 'scene', text: '镇中心本地公开变动' },
    { t: 'sys', loc: 'guandao', audience: 'world', delivery: { kind: 'world', family: 'world_incident' }, text: '全服公开世局公告' }
  ]);
  const mailFact = appendEventsWithIds(w, [{ t: 'sys', actor: a.id, loc: 'zhenzhong', audience: 'self', text: '你收到一封旧识寄来的信。' }]).ids[0]!;
  repo.rememberEntry(a.id, {
    id: 'mail_ret_1', tick: 10, day: 2, title: '王掌柜的来信',
    body: '绝密未拆信正文', factId: mailFact, sender: 'wangzhanggui'
  });

  // 5) 稀缺资源在期间落定（乙先手、甲错过）
  scarce.openScarceResource({
    resourceId: 'sc_ret_test', title: '镇中 · 旧书匣', kind: 'cache', mode: 'instant',
    loc: 'zhenzhong', reward: { reason: '摘要测试', stones: 8 }, fallbackLoc: 'yaopu', fallbackHint: '可改往药铺打听。', ttlTicks: 10
  });
  const moveB = players.loadPlayerById(b.id)!; moveB.loc = 'zhenzhong'; players.savePlayer(moveB);
  scarce.bidScarceResource(b.id, 'sc_ret_test');
  scarce.bidScarceResource(a.id, 'sc_ret_test');

  const summary = (await call('host/return-summary', a.token, undefined, 'GET')).json();
  const dumped = JSON.stringify(summary);
  check(summary.ok && !summary.worldPaused && summary.elapsedTicks === 10 && summary.elapsedDays === 1,
    '正确计算实际经过的世界刻与世界日');
  check(dumped.includes('甲修本人亲历事件') && dumped.includes('镇中心本地公开变动') && dumped.includes('全服公开世局公告'),
    '摘要包含本人亲历、当地公开与全服公开变化', JSON.stringify(summary.worldChanges.map((x: { text: string }) => x.text)));
  check(!dumped.includes('乙修绝密事件') && !dumped.includes('山林异地场景变动'),
    '严格隔离他人私有事件与异地未目击场景');
  check(summary.sealedLetters.length === 1 && summary.sealedLetters[0].title === '王掌柜的来信' && !dumped.includes('绝密未拆信正文'),
    '未拆信只显示标题数量，绝不泄露正文');
  check(summary.scarceUpdates.length === 1 && summary.scarceUpdates[0].claimStatus === 'missed' && summary.scarceUpdates[0].fallbackLocName === '回春药铺',
    '期间落定的本人稀缺争锋结果与替代去处准确展示');

  // 6) ack 只推进 last_seen_tick/day，不污染机缘槽/冷却/志向；旧事件不再重复出现
  const ack = (await call('host/return-summary/ack', a.token, {})).json();
  const progress = repo.progressOf(a.id, w.tick);
  const afterAck = (await call('host/return-summary', a.token, undefined, 'GET')).json();
  check(ack.ok && ack.worldTick === 10 && progress.gauge === 3 && progress.cooldown === 1 && progress.aspiration === 'sword',
    'ack 仅更新查阅刻度，不污染机缘槽、冷却与志向');
  check(afterAck.worldPaused === true && afterAck.worldChanges.length === 0 && afterAck.scarceUpdates.length === 0 && afterAck.sealedLetters.length === 1,
    'ack 后旧变动不再重复展示，未拆信仍保留提醒');

  // 7) 再次推进只呈现新增变化，重开临时库持久化一致
  w.tick = 15;
  appendEventsWithIds(w, [{ t: 'sys', loc: 'guandao', audience: 'world', delivery: { kind: 'world', family: 'world_incident' }, text: '新增世局公告' }]);
  driver.closeDb();
  const next = (await call('host/return-summary', a.token, undefined, 'GET')).json();
  check(next.elapsedTicks === 5 && next.worldChanges.length === 1 && next.worldChanges[0].text === '新增世局公告',
    '重开临时库后 last_seen_tick 持久化一致，仅汇总新增变化');

  console.log(`RETURN_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
