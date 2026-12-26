/** 独立临时库专项验收：阶段二 · 全服/宗门世界事件节奏缩放、前端快照投影与久别摘要播报。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-world-incident-ui-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '0',
  DB_PATH: file,
  NODE_ENV: 'test',
  LGE_WORLD_INCIDENT: '1',
  WORLD_INCIDENT_WINDOW_SCALE: '0.001',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0'
});

const cfg = await import('../server/src/shared/config.ts');
const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const { SECTS } = await import('../server/src/domain/data/sects.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');
const { ensureSectMembership } = await import('../server/src/domain/sect-membership.ts');
const eventRepo = await import('../server/src/db/repositories/event-repo.ts');
const wiRuntime = await import('../server/src/game/world-incident-runtime.ts');
const wiRepo = await import('../server/src/db/repositories/world-incident-repo.ts');
const { HEISHUI_SURGE } = await import('../server/src/domain/data/world-incidents.ts');
const { activeGlobalPulseOf } = await import('../server/src/game/world-pulse.ts');
const { buildReturnSummary } = await import('../server/src/game/return-summary.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let app: ReturnType<typeof buildApp> | undefined;
try {
  check(cfg.LGE_WORLD_INCIDENT_ENABLED === true, 'LGE_WORLD_INCIDENT 开关已开启');
  check(Math.abs(cfg.WORLD_INCIDENT_WINDOW_SCALE - 0.001) < 1e-6, 'WORLD_INCIDENT_WINDOW_SCALE=0.001 生效');

  runtime.bootstrap();
  app = buildApp();

  const g1 = await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} });
  const g1Json = g1.json() as { token: string; player: { id: string } };
  const tokenA = g1Json.token;
  const playerAId = g1Json.player.id;

  // 让玩家处于青云外门宗门身份以便接收完整世界事件行动控件
  const pA = players.loadPlayerById(playerAId)!;
  const qyAdm = SECTS.qingyun!.admission;
  pA.realm = Math.max(2, qyAdm.minRealm);
  pA.cultivation = stageFromLegacyRealm(pA.realm);
  pA.cult = 0;
  pA.stones = 60;
  pA.quests[qyAdm.questLine] = Math.max(pA.quests[qyAdm.questLine] ?? 0, qyAdm.minStage);
  ensureSectMembership(pA);
  players.savePlayer(pA);

  const w = runtime.world();
  const causeId = eventRepo.appendEventsWithIds(w, [{
    t: 'bad', actor: 'system', loc: 'hs_waiyan', audience: 'world', memo: true,
    text: '黑水泽外沿妖气翻涌，商路受阻。'
  }]).ids[0]!;

  const t0 = Date.now();
  const opened = wiRuntime.openWorldIncident(
    { world: w, nowUtc: t0, worldFrozen: false },
    { templateId: HEISHUI_SURGE.id, causeEventIds: [causeId], rootCauseId: 'route_unsafe:' + causeId, hop: 0, triggerFactTrue: true }
  );
  check(opened.ok, '成功开启全服世界事件 heishui_surge', opened.ok ? opened.incidentId : opened.reason);
  const incId = opened.ok ? opened.incidentId : '';

  // 推进流言阶段至查探（investigation）阶段，核对时限窗口被 WORLD_INCIDENT_WINDOW_SCALE=0.001 缩放
  w.tick += HEISHUI_SURGE.rumorTicks + 2;
  const evRes = wiRuntime.evaluateWorldIncident({ world: w, nowUtc: t0 + 1000, worldFrozen: false }, incId);
  check(evRes.ok, '流言期结束自动推进至查探阶段');

  const ledger = wiRepo.loadIncidentLedger(incId)!;
  const deadlineMs = (ledger.record.incident.phaseDeadlineUtc ?? 0) - (t0 + 1000);
  check(
    ledger.record.incident.phase === 'investigation' && Number.isFinite(deadlineMs) && deadlineMs > 0 && deadlineMs < 4 * 3600_000,
    '阶段时限已被 WORLD_INCIDENT_WINDOW_SCALE 缩放（远小于原版 48h）',
    `phase=${ledger.record.incident.phase}, windowMs=${deadlineMs}`
  );

  // 校验前端快照 worldIncidentUi 投影与可执行控件
  const snap = runtime.buildSnapshot(players.loadPlayerById(playerAId)!);
  const ui = snap.worldIncidentUi;
  check(!!ui && ui.cards.length >= 1, 'snapshot.worldIncidentUi 正确输出卡片给前端「天下大势」面板');
  const card = ui!.cards[0]!;
  check(card.controls.length >= 1, '世界事件卡片附带可点击控件列表', `controls=${card.controls.length}`);

  // 若控件需要玩家在指定地点，先核对或直接通过 /api/action 提交第一个可用控件
  const enabledCtl = card.controls.find(c => c.enabled);
  if (enabledCtl) {
    const actRes = await app.inject({
      method: 'POST', url: '/api/action',
      headers: { 'x-token': tokenA },
      payload: enabledCtl.action
    });
    check(actRes.statusCode === 200, '通过卡片控件 action 经 /api/action 提交世界事件贡献成功');
  } else {
    check(card.controls.every(c => typeof c.reason === 'string' && c.reason.length > 0), '未满足条件的控件均有清晰中文 reason 提示');
  }

  // 校验 world-pulse 与 return-summary.globalAlerts 同步联动
  const pulse = activeGlobalPulseOf(w, { loc: pA.loc, player: players.loadPlayerById(playerAId)! });
  check(pulse.majorWorldIncidents.some(m => m.id === incId), 'world-pulse 自动同步活跃全服世界事件');

  const rs = buildReturnSummary(playerAId);
  check(
    !!rs && rs.globalAlerts.some(a => a.title.includes(card.title) || a.summary.includes(card.title)),
    '久别归来摘要 return-summary.globalAlerts 自动播报全服大事件'
  );

  console.log(`\nALL ${passed}/${passed} world-incident-ui checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
