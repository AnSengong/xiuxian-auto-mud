/** 独立临时库验收：多人稀缺资源竞争裁定（纯规则、零网络、不污染正式库）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-scarce-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '0',
  BAG_CAPACITY: '2',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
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
  const db = driver.getDb();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  async function guest(name: string, loc: string, patch: Record<string, unknown> = {}) {
    const res = await call('auth/guest');
    const json = res.json();
    const p = players.loadPlayerById(json.player.id)!;
    p.name = name;
    p.loc = loc;
    Object.assign(p, patch);
    players.savePlayer(p);
    return { id: p.id, token: json.token as string, name };
  }

  // 1) 未登录 401 保护 + 默认资源投放
  const unauth = await call('scarce-resources', '', undefined, 'GET');
  check(unauth.statusCode === 401, '未登录访问稀缺资源返回 401');

  // 单独建三位干净测试角色
  const a = await guest('林甲', 'zhenzhong', { realm: 1, stones: 10, items: [{ name: '蛇胆', n: 1 }, { name: '鹰羽', n: 1 }] });
  const b = await guest('陈乙', 'shanlin', { realm: 3, stones: 10 });
  const c = await guest('周丙', 'shanlin', { realm: 3, stones: 10 });
  // 注意：Fate 必须带 grade，否则读档白名单（fateOf）会丢弃并回落到按随机 player_id 派生的 legacyBirth。
  const setFate = (id: string, fate: { insight: number; resolve: number; sense: number; luck: number; grade: string }) => {
    const p = players.loadPlayerById(id)!;
    p.flags.fate = fate;
    players.savePlayer(p);
  };
  setFate(a.id, { insight: 10, resolve: 10, sense: 10, luck: 10, grade: '中平' });
  setFate(b.id, { insight: 10, resolve: 12, sense: 12, luck: 12, grade: '中平' });
  // c 与 b 同境、同 resolve/sense，气运多 5 分刚好抵消 b 的先手 +5，构造同分并列。
  setFate(c.id, { insight: 10, resolve: 12, sense: 12, luck: 17, grade: '中平' });

  const initialList = (await call('scarce-resources', a.token, undefined, 'GET')).json();
  check(initialList.ok && initialList.items.length === 2, '首次查询自动投放默认两处稀缺资源');
  check(!JSON.stringify(initialList).includes('winner_id') && !JSON.stringify(initialList).includes('score'),
    '公开视图不包含内部 winner_id 与评分明细');

  // 2) 异地无法竞夺，且返回目标地点提示
  const offLoc = (await call('scarce-resources/bid', a.token, { resource_id: 'sc_shanlin_herb_1' })).json();
  check(!offLoc.ok && offLoc.error === 'not_at_location' && offLoc.message.includes('山林'),
    '异地角色无法竞夺并给出地点提示');

  // 3) 拒绝未注册地点与未注册物品
  check(!scarce.openScarceResource({
    resourceId: 'bad_loc', title: '坏地点', kind: 'herb', mode: 'instant',
    loc: 'nowhere', reward: { reason: '测试', stones: 5 }, fallbackLoc: 'zhenzhong', fallbackHint: '回镇', ttlTicks: 10
  }).ok && !scarce.openScarceResource({
    resourceId: 'bad_item', title: '坏物品', kind: 'herb', mode: 'instant',
    loc: 'shanlin', reward: { reason: '测试', items: [{ name: '太古神丹', n: 1 }] }, fallbackLoc: 'zhenzhong', fallbackHint: '回镇', ttlTicks: 10
  }).ok, '拒绝未注册地点和未注册物品');

  // 4) 多人 contested 竞夺：分数并列时先报名者胜出，败者拿到替代去处且不泄露他人 ID
  const moveA = players.loadPlayerById(a.id)!; moveA.loc = 'shanlin'; players.savePlayer(moveA);
  const contestedSpec = {
    resourceId: 'sc_tie_test',
    title: '山林 · 同分竞夺灵草',
    kind: 'herb' as const,
    mode: 'contested' as const,
    loc: 'shanlin',
    reward: { reason: '同分竞夺测试', stones: 12, items: [{ name: '灵芝草', n: 1 }] },
    fallbackLoc: 'yaopu',
    fallbackHint: '可去药铺另购药材或向陈药师打听。',
    ttlTicks: 20
  };
  check(scarce.openScarceResource(contestedSpec).ok, '创建多人竞夺测试资源');
  // a 低境晚报名；b 先报名得先手 +5，c 气运补足 5 分与 b 同分，验证同分同 tick 时先报名者（b）胜出
  const bBid = scarce.bidScarceResource(b.id, 'sc_tie_test');
  const cBid = scarce.bidScarceResource(c.id, 'sc_tie_test');
  const aBid = scarce.bidScarceResource(a.id, 'sc_tie_test');
  const dupBid = scarce.bidScarceResource(b.id, 'sc_tie_test');
  check(bBid.ok && cBid.ok && aBid.ok && !dupBid.ok && dupBid.error === 'already_bid',
    '三人报名成功且重复报名幂等拦截');

  // 5) 事务中途失败回滚：模拟 player_chronicle 写入失败
  const beforeStones = players.loadPlayerById(b.id)!.stones;
  db.exec("CREATE TEMP TRIGGER fail_scarce BEFORE INSERT ON player_chronicle BEGIN SELECT RAISE(ABORT,'scarce_abort'); END");
  const aborted = scarce.resolveScarceContention('sc_tie_test');
  db.exec('DROP TRIGGER fail_scarce');
  const openAfterAbort = db.prepare('SELECT status FROM scarce_resources WHERE resource_id=?').get('sc_tie_test') as { status: string };
  const pendingAfterAbort = db.prepare('SELECT COUNT(*) AS n FROM pending_rewards WHERE player_id=?').get(b.id) as { n: number };
  check(!aborted.ok && openAfterAbort.status === 'open' && players.loadPlayerById(b.id)!.stones === beforeStones && pendingAfterAbort.n === 0,
    '结算中途失败时资源、灵石与待领奖励完整回滚');

  // 6) 正式裁定：陈乙（先到+高境）胜出，周丙/林甲失利并拿到替代去处与修仙纪记录
  const claimScores = (db.prepare('SELECT player_name, score, bid_tick FROM scarce_claims WHERE resource_id=? ORDER BY rowid')
    .all('sc_tie_test') as Array<{ player_name: string; score: number; bid_tick: number }>)
    .map(x => `${x.player_name}:${x.score}@${x.bid_tick}`).join(',');
  const settled = scarce.resolveScarceContention('sc_tie_test');
  const replay = scarce.resolveScarceContention('sc_tie_test');
  check(settled.ok && settled.status === 'claimed' && settled.winnerName === '陈乙' && !replay.ok && replay.error === 'already_resolved',
    '多人竞夺严格裁出唯一胜者且重复裁定幂等',
    `winner=${settled.winnerName ?? '-'} ok=${settled.ok} replay=${replay.ok ? 'ok' : replay.error} reason=${settled.resolutionReason ?? settled.error ?? '-'} claims=${claimScores}`);
  check(players.loadPlayerById(b.id)!.stones === beforeStones + 12, '胜者灵石仅发一次');
  const bChron = repo.chronicleOf(b.id) as Array<{ event_type: string }>;
  const cChron = repo.chronicleOf(c.id) as Array<{ event_type: string; body: string }>;
  check(bChron.some(e => e.event_type === 'scarce_win') && cChron.some(e => e.event_type === 'scarce_loss' && e.body.includes('药铺')),
    '胜者与失利者均在修仙纪留痕，且失利记录含替代去处');

  // 7) 满包情况下 instant 资源先到先得：奖励物品进 pending_rewards，后至者明确被告知已归属
  const moveB = players.loadPlayerById(b.id)!; moveB.loc = 'guandao'; players.savePlayer(moveB);
  const moveAFull = players.loadPlayerById(a.id)!; moveAFull.loc = 'guandao'; players.savePlayer(moveAFull);
  scarce.openScarceResource({
    resourceId: 'sc_instant_full',
    title: '官道 · 满包检验灵匣',
    kind: 'cache',
    mode: 'instant',
    loc: 'guandao',
    reward: { reason: '先手夺匣', stones: 7, items: [{ name: '疗伤丹', n: 1 }] },
    fallbackLoc: 'zhenzhong',
    fallbackHint: '可回镇中心接取普通委托。',
    ttlTicks: 10
  });
  const firstGrab = (await call('scarce-resources/bid', a.token, { resource_id: 'sc_instant_full' })).json();
  const secondGrab = (await call('scarce-resources/bid', b.token, { resource_id: 'sc_instant_full' })).json();
  const pendingA = db.prepare("SELECT COUNT(*) AS n FROM pending_rewards WHERE player_id=? AND idempotency_key=?").get(a.id, 'scarce:sc_instant_full:' + a.id) as { n: number };
  check(firstGrab.ok && firstGrab.status === 'won' && firstGrab.rewardApplied?.pending === true && pendingA.n === 1,
    '先到先得满包物品转入待领收据，不静默吞物');
  check(!secondGrab.ok && secondGrab.error === 'already_claimed_by_other' && secondGrab.winnerName === '林甲' && secondGrab.fallbackLocName === '镇中心' && !JSON.stringify(secondGrab).includes(a.id),
    '后至者收到明确归属、替代去处且不泄露胜者内部 ID');

  // 8) 到期自动处理：无人报名→expired；有人报名→自动裁定唯一胜者
  scarce.openScarceResource({
    resourceId: 'sc_empty_expire',
    title: '破庙 · 无主石函',
    kind: 'relic',
    mode: 'contested',
    loc: 'pomeao',
    reward: { reason: '过期测试', stones: 20 },
    fallbackLoc: 'zhenzhong',
    fallbackHint: '可回镇中心另寻机缘。',
    ttlTicks: 3
  });
  scarce.openScarceResource({
    resourceId: 'sc_bid_expire',
    title: '官道 · 到期开奖匣',
    kind: 'cache',
    mode: 'contested',
    loc: 'guandao',
    reward: { reason: '到期开奖', stones: 9 },
    fallbackLoc: 'zhenzhong',
    fallbackHint: '回镇中心打探新消息。',
    ttlTicks: 3
  });
  scarce.bidScarceResource(b.id, 'sc_bid_expire');
  const bBeforeExpire = players.loadPlayerById(b.id)!.stones;
  w.tick += 5;
  const expiredViews = scarce.listScarceResources(c.id);
  const emptyView = expiredViews.find(x => x.resourceId === 'sc_empty_expire')!;
  const bidExpView = expiredViews.find(x => x.resourceId === 'sc_bid_expire')!;
  check(emptyView.status === 'expired' && !emptyView.winnerName && emptyView.fallbackLocName === '镇中心',
    '无人报名到期自动标 expired 且保留替代去处');
  check(bidExpView.status === 'claimed' && bidExpView.winnerName === '陈乙' && players.loadPlayerById(b.id)!.stones === bBeforeExpire + 9,
    '有人报名到期自动按规则裁定唯一胜者并发奖');

  // 9) 重开临时库持久化一致
  driver.closeDb();
  const reloaded = scarce.listScarceResources(b.id);
  check(reloaded.find(x => x.resourceId === 'sc_tie_test')?.isWinner === true &&
        reloaded.find(x => x.resourceId === 'sc_instant_full')?.myClaim?.status === 'missed',
    '重开临时库后稀缺资源裁定结果与失利记录完整保留');

  console.log(`SCARCE_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
