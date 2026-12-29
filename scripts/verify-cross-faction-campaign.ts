/** 独立临时库专项验收：阶段四 · 破隐出世跨势力战役（隐世家族 × 宗门 × 全服四阶段协同与世界反哺）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-cross-faction-campaign-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '0',
  DB_PATH: file,
  NODE_ENV: 'test',
  SITUATION: '1',
  WORLD_INCIDENT_WINDOW_SCALE: '0.001',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const clanSvc = await import('../server/src/game/hidden-clans-service.ts');
const campSvc = await import('../server/src/game/clan-campaigns-service.ts');
const { activeGlobalPulseOf } = await import('../server/src/game/world-pulse.ts');
const { buildReturnSummary } = await import('../server/src/game/return-summary.ts');
const { initialSituation } = await import('../server/src/domain/situation.ts');
const { pairKey } = await import('../server/src/domain/data/faction-relations.ts');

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

  const w = runtime.world();
  if (!w.situation) w.situation = initialSituation(w.day);

  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gC = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const tokenA = gA.token, idA = gA.player.id;
  const tokenB = gB.token, idB = gB.player.id;
  const tokenC = gC.token, idC = gC.player.id;

  // 给 A/B 充裕灵石以便参与筹捐
  for (const id of [idA, idB]) {
    const p = players.loadPlayerById(id)!;
    p.stones = 60;
    players.savePlayer(p);
  }

  // 1) 自然触发门禁：危机未达标不触发；qingyun_anomaly >= 55 时触发破隐护脉战役
  w.vars.qingyun_anomaly = 20;
  w.vars.bandit_power = 20;
  const noTrig = campSvc.maybeTriggerClanCampaign();
  check(!noTrig.triggered, '世道平稳时不触发跨势力战役');

  w.vars.qingyun_anomaly = 65;
  const anomalyBefore = w.vars.qingyun_anomaly;
  const trig = campSvc.maybeTriggerClanCampaign();
  check(trig.triggered && !!trig.campaignId, '灵脉异动达阈值自动开启跨势力「破隐出世」战役', trig.campaignId ?? '');
  const campId = trig.campaignId!;

  // 2) 隐世家族自动全服破隐出世（未曾探查过的玩家 C 也立即可见）
  const visibleForC = clanSvc.listVisibleHiddenClansForPlayer(idC);
  check(visibleForC.length >= 1 && visibleForC.some(c => c.revealedGlobally), '开启战役后对应隐世家族自动全服破隐出世（revealed_globally=1）');
  const revealedClan = visibleForC.find(c => c.revealedGlobally)!;
  const sitKey = pairKey(revealedClan.alliedSectId, revealedClan.rivalSectId);
  const sitBefore = w.situation.relations[sitKey] ?? 0;

  // 3) world-pulse 与久别归来摘要联动
  const pulse = activeGlobalPulseOf(w, { loc: 'zhenzhong', player: players.loadPlayerById(idA)! });
  check(pulse.majorWorldIncidents.some(m => m.id === campId), 'world-pulse 自动播报活跃跨势力战役');
  const rs = buildReturnSummary(idA);
  check(!!rs && rs.globalAlerts.some(a => a.title.includes(revealedClan.name) || a.summary.includes(revealedClan.name)), 'return-summary.globalAlerts 自动播报破隐出世战役');

  // 4) 阶段一（rumor）：A 查探风声（12）+ 规则 NPC 支援（8）= 20 -> 自动推进至 investigation
  const r1 = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'scout', side: 'clan', idempotencyKey: 'k_r1' });
  check(r1.ok && r1.npcAssisted !== undefined && r1.phase === 'investigation', '阶段一 rumor 经玩家 + 规则 NPC 策应达标并推进至 investigation');

  // 5) 阶段二（investigation）：单人上限保护 + 幂等键重放 + 多人接力推进至 preparation
  const i1 = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'investigate', side: 'clan', idempotencyKey: 'k_i1' });
  check(i1.ok && i1.pointsAdded === 12 && i1.npcAssisted?.points === 16 && i1.phase === 'investigation', '阶段二首次贡献触发 ≤50% 规则 NPC 策应（16/40）且未单人独刷结案');

  const i1Replay = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'investigate', side: 'clan', idempotencyKey: 'k_i1' });
  check(i1Replay.ok && i1Replay.idempotentReplay === true, '相同 idempotencyKey 幂等重放不重复记分');

  const i2 = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'confirm', side: 'clan', idempotencyKey: 'k_i2' });
  check(i2.ok && i2.pointsAdded === 8, '玩家 A 第二次贡献受单人上限（20）钳制仅补足 8 分');

  const iCap = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'confirm', side: 'clan', idempotencyKey: 'k_i3' });
  check(!iCap.ok && iCap.error === 'phase_actor_cap', '玩家 A 超出本阶段个人上限被拦截 phase_actor_cap');

  const iB = campSvc.contributeClanCampaign(idB, { campaignId: campId, contribKind: 'investigate', side: 'sect', idempotencyKey: 'k_ib1' });
  check(iB.ok && iB.phase === 'preparation', '玩家 B 接力贡献使阶段二满 40 分并推进至 preparation');

  // 6) 阶段三（preparation）：筹捐扣灵石 + 规则 NPC 支援 + 双人接力推进至 confrontation
  const stonesABefore = players.loadPlayerById(idA)!.stones;
  const p1 = campSvc.contributeClanCampaign(idA, { campaignId: campId, contribKind: 'donate', side: 'clan', idempotencyKey: 'k_p1' });
  check(p1.ok && players.loadPlayerById(idA)!.stones === stonesABefore - 5 && p1.npcAssisted?.points === 20, '筹捐精确扣除 5 灵石并触发规则 NPC 策应（20/50）');
  const p2 = campSvc.contributeClanCampaign(idB, { campaignId: campId, contribKind: 'donate', side: 'sect', idempotencyKey: 'k_p2' });
  const p3 = campSvc.contributeClanCampaign(idB, { campaignId: campId, contribKind: 'repair', side: 'sect', idempotencyKey: 'k_p3' });
  check(p2.ok && p3.ok && p3.phase === 'confrontation', '阶段三筹备达标推进至 confrontation 决战');

  // 7) 阶段四（confrontation）：经 REST 接口提交决战贡献 -> 协力平息（success）
  const c1 = await app.inject({
    method: 'POST', url: '/api/host/campaigns/contribute',
    headers: { 'x-token': tokenA },
    payload: { campaignId: campId, contribKind: 'combat', side: 'clan', idempotencyKey: 'k_c1' }
  });
  check(c1.statusCode === 200, '玩家 A 经 REST 提交决战贡献成功');
  const c2 = await app.inject({
    method: 'POST', url: '/api/host/campaigns/contribute',
    headers: { 'x-token': tokenB },
    payload: { campaignId: campId, contribKind: 'combat', side: 'neutral', idempotencyKey: 'k_c2' }
  });
  const c3 = await app.inject({
    method: 'POST', url: '/api/host/campaigns/contribute',
    headers: { 'x-token': tokenB },
    payload: { campaignId: campId, contribKind: 'relief', side: 'neutral', idempotencyKey: 'k_c3' }
  });
  const c3Json = c3.json() as { ok: boolean; status: string; outcome: string };
  check(c2.statusCode === 200 && c3.statusCode === 200 && c3Json.status === 'settled' && c3Json.outcome === 'success', '阶段四决战达标并以 success 落幕');

  // 8) 世界联动校验：world.vars 下降、w.situation 关系变动、阵营声望差异
  check(w.vars.qingyun_anomaly === anomalyBefore - 22, '战役胜利显著平息世界变量 qingyun_anomaly (-22)', `${anomalyBefore} -> ${w.vars.qingyun_anomaly}`);
  const sitAfter = w.situation.relations[sitKey] ?? 0;
  check(sitAfter === sitBefore + 8, '战役胜利推动关联与竞争宗门局势关系 (+8)', `${sitBefore} -> ${sitAfter}`);

  const standA = clanSvc.listVisibleHiddenClansForPlayer(idA).find(c => c.clanId === revealedClan.clanId)!.relation.standing;
  const standB = clanSvc.listVisibleHiddenClansForPlayer(idB).find(c => c.clanId === revealedClan.clanId)!.relation.standing;
  check(standA > standB && standB > 0, '选择助世家（A）比助宗门（B）获得更高隐世家族声望', `A=${standA}, B=${standB}`);

  // 9) 功赏幂等领取 & 未参战者拦截
  const stonesPreClaim = players.loadPlayerById(idA)!.stones;
  const claimA1 = await app.inject({
    method: 'POST', url: '/api/host/campaigns/claim',
    headers: { 'x-token': tokenA },
    payload: { campaignId: campId }
  });
  const claimA1Json = claimA1.json() as { ok: boolean; alreadyClaimed: boolean; stones: number; cult: number };
  check(
    claimA1.statusCode === 200 && claimA1Json.ok && !claimA1Json.alreadyClaimed && players.loadPlayerById(idA)!.stones === stonesPreClaim + claimA1Json.stones,
    '参战玩家 A 首次领取战役功赏入账成功'
  );

  const claimA2 = await app.inject({
    method: 'POST', url: '/api/host/campaigns/claim',
    headers: { 'x-token': tokenA },
    payload: { campaignId: campId }
  });
  check(
    claimA2.statusCode === 200 && (claimA2.json() as { alreadyClaimed: boolean }).alreadyClaimed === true && players.loadPlayerById(idA)!.stones === stonesPreClaim + claimA1Json.stones,
    '重复领取战役功赏幂等返回且不重复发奖'
  );

  const claimC = await app.inject({
    method: 'POST', url: '/api/host/campaigns/claim',
    headers: { 'x-token': tokenC },
    payload: { campaignId: campId }
  });
  check(claimC.statusCode === 400, '未参战玩家 C 领取战役功赏被拒 400');

  // 10) 世界主循环自动触发与冷却期验证（修复原孤儿函数漏接 Bug）
  w.vars.qingyun_anomaly = 75;
  const cdRes = campSvc.openClanCampaign({ force: false });
  check(!cdRes.ok && cdRes.error === 'campaign_cooldown', '刚结算后处于冷却期内不立即连刷战役', !cdRes.ok ? cdRes.error : '');

  w.tick += campSvc.CLAN_CAMPAIGN_COOLDOWN_TICKS + 1;
  runtime.evolveWorldOnce();
  const autoOpened = campSvc.listClanCampaignsForPlayer(idA).find(c => c.status === 'active' && c.campaignId !== campId);
  check(!!autoOpened, '冷却期过后由 runtime.evolveWorldOnce() 世界主循环自动开启新一轮跨势力战役', autoOpened?.campaignId ?? '');

  // 11) 冷重启持久化验证
  await app.close();
  app = undefined;
  driver.closeDb();
  driver.migrate();
  const afterReload = campSvc.listClanCampaignsForPlayer(idA).find(c => c.campaignId === campId);
  check(!!afterReload && afterReload.status === 'settled' && afterReload.outcome === 'success' && afterReload.rewardClaimed, '冷重启后战役结局与已领功赏回执完整保留');

  console.log(`\nALL ${passed}/${passed} cross-faction-campaign checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
