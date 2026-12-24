/**
 * 专项验收：手动行动触发主奇遇机缘槽（异步不阻塞） + 奇遇反推宏观世界演化（world_shift 与 persistBatch 级联）。
 * 使用独立临时 SQLite 库与本地 Mock Provider，零真实模型调用、绝不污染正式库。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-manual-world-shift-' + process.pid + '.db';
for (const key of Object.keys(process.env)) {
  if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|WORLD_MOD_)/.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  WORLD_EVOLUTION: '1',
  SITUATION: '0'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const { evolutionReceiptByEventId } = await import('../server/src/db/repositories/event-repo.ts');
const host = await import('../server/src/game/host-runner.ts');
const free = await import('../server/src/game/free-encounter.ts');
const { selectSource } = await import('../server/src/game/llm-world-engine.ts');
const { evaluateAutoChoice } = await import('../server/src/domain/host-policy.ts');
const { opportunitiesOf } = await import('../server/src/domain/quest-opportunity.ts');
const { LOCATIONS } = await import('../server/src/domain/world-data.ts');
const { setEncounterChanceForTest } = await import('../server/src/domain/encounter.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(pass: boolean, name: string, detail = ''): void {
  if (!pass) throw new Error(`${name}${detail ? ': ' + detail : ''}`);
  results.push({ name, ok: true, detail });
}

let mode: 'valid' | 'slow' | 'invalid' = 'valid';
let slowStarted: (() => void) | null = null;
let slowRelease: (() => void) | null = null;
let customProposal: ((snap: Record<string, unknown>) => Record<string, unknown>) | null = null;
const capturedSnapshots: Array<Record<string, unknown>> = [];

const baseShiftProposal = (loc: string, target = 'route_safety:down', mag: 'small' | 'medium' | 'large' = 'large', dc: number | null = null) => ({
  schema_version: 2,
  event_type: 'hazard',
  tone: 'tense',
  title: '官道断车风波',
  narrative: '薄暮时分，官道转弯处翻了一辆运货木车，车辕斜插进路旁泥沟。几个赶车的伙计脸色发白，正手忙脚乱把滚落的麻袋拖回道边。林影深处传来几声呼哨，马匹不安地刨着蹄子。远处尘头隐约扬起，路过商旅纷纷勒住缰绳观望。',
  involved_location_id: loc,
  involved_npcs: [],
  choices: [
    {
      id: 'A',
      label: '出面示警并放话传讯',
      intent_tag: 'help',
      risk_level: 'high',
      cost_hint: '可能惊动暗中盯梢之人并牵动商路风声',
      check_req: dc === null ? null : { attr: 'resolve', dc },
      effects: [
        { type: 'world_shift', magnitude: mag, target },
        { type: 'rumor_add', magnitude: 'small' }
      ]
    },
    {
      id: 'B',
      label: '静观其变绕道而行',
      intent_tag: 'avoid',
      risk_level: 'low',
      cost_hint: '错过出手之机',
      check_req: null,
      effects: [{ type: 'retreat', magnitude: 'small' }]
    }
  ]
});

const provider = {
  id: 'mock',
  model: 'mock',
  async call(req: { kind: string; view: { ruleText: string } }) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') {
      return { ...reply, text: '风声很快顺着官道传了出去。' };
    }
    const snap = JSON.parse(req.view.ruleText) as Record<string, unknown>;
    capturedSnapshots.push(snap);
    if (mode === 'slow') {
      slowStarted?.();
      await new Promise<void>(resolve => { slowRelease = resolve; });
    }
    if (mode === 'invalid') return { ...reply, text: '{bad_json' };
    const loc = String((snap.player as { loc?: string })?.loc ?? 'guandao');
    const json = customProposal ? customProposal(snap) : baseShiftProposal(loc);
    return { ...reply, json, text: JSON.stringify(json) };
  }
};

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  gateway.setAiProvider(provider as never);
  app = buildApp();
  await app.ready();

  const call = async (url: string, token = '', payload: Record<string, unknown> = {}, method: 'POST' | 'GET' = 'POST') =>
    (await app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload })).json();

  async function createPlayer(loc = 'guandao') {
    const g = await call('auth/guest');
    const p = players.loadPlayerById(g.player.id)!;
    p.loc = loc;
    delete p.flags.stamina;
    players.savePlayer(p);
    return { id: p.id, token: String(g.token) };
  }

  /* ================= 1. 手动行动累计机缘槽与非阻塞异步触发 ================= */
  const p1 = await createPlayer('jiushi');
  const exitDir = Object.keys(LOCATIONS.jiushi!.exits)[0]!;
  const moveRes = await call('action', p1.token, { type: 'move', dir: exitDir });
  check(
    moveRes.ok && !moveRes.worldEventTriggered && moveRes.worldEngineGauge?.gauge === 3,
    '手动移动正确累计 3 点机缘，未满槽不触发',
    JSON.stringify(moveRes.worldEngineGauge)
  );

  const restRes = await call('action', p1.token, { type: 'rest' });
  check(
    restRes.ok && !restRes.worldEventTriggered && restRes.worldEngineGauge?.gauge === 4,
    '手动歇息累计满 4 点机缘但不打断静修',
    JSON.stringify(restRes.worldEngineGauge)
  );

  // 移动到官道（已满 4 点，且 move 属活跃触发动作），验证异步自动触发且立即返回不阻塞
  const p1Loaded = players.loadPlayerById(p1.id)!;
  p1Loaded.loc = 'guandao';
  delete p1Loaded.flags.stamina;
  players.savePlayer(p1Loaded);

  mode = 'slow';
  const startedPromise = new Promise<void>(resolve => { slowStarted = resolve; });
  const expRes = await call('action', p1.token, { type: 'explore' });
  check(expRes.ok && expRes.worldEventTriggered === true, '手动探索满机缘立即异步返回 worldEventTriggered=true');
  await Promise.race([startedPromise, new Promise((_, rej) => setTimeout(() => rej(new Error('slow_not_started')), 2000))]);
  check(host.hostStatus(p1.id).inflight === true && host.hostStatus(p1.id).waitingText === 'AI 拟奇遇中…', '后台异步提案期间状态展示等待文案且互斥生效');

  const concurrentRoll = await call('free-encounter/roll', p1.token);
  check(!concurrentRoll.ok && concurrentRoll.error === 'inflight', '后台手动提案期间禁止并发重入 roll');

  slowRelease?.();
  await host.waitManualWorldEvent(p1.id);
  const pending1 = free.getPendingFreeEncounter(p1.id);
  check(
    !!pending1 && 'schema_version' in pending1.proposal && pending1.proposal.title === '官道断车风波',
    '异步提案落定后自动挂起 V2 奇遇卡并消耗机缘槽',
    JSON.stringify(repo.progressOf(p1.id, runtime.world().tick))
  );
  check(
    repo.progressOf(p1.id, runtime.world().tick).gauge === 0 && repo.progressOf(p1.id, runtime.world().tick).cooldown === 2,
    '异步挂起后正确清零机缘并进入 2 步冷却'
  );

  /* ================= 2. 慢提案期间移位自动作废 & 失败显式回退旧池 ================= */
  const p2 = await createPlayer('guandao');
  repo.saveProgress(p2.id, runtime.world().tick, { ...repo.progressOf(p2.id, runtime.world().tick), gauge: 4, cooldown: 0 });
  mode = 'slow';
  const started2 = new Promise<void>(resolve => { slowStarted = resolve; });
  await call('action', p2.token, { type: 'explore' });
  await started2;
  const p2Moved = players.loadPlayerById(p2.id)!;
  p2Moved.loc = 'shanlin';
  players.savePlayer(p2Moved);
  slowRelease?.();
  await host.waitManualWorldEvent(p2.id);
  check(!free.getPendingFreeEncounter(p2.id), '异步手动提案返回前玩家换地点则安全丢弃过期提案');

  const p3 = await createPlayer('guandao');
  setEncounterChanceForTest(1);
  repo.saveProgress(p3.id, runtime.world().tick, { ...repo.progressOf(p3.id, runtime.world().tick), gauge: 4, cooldown: 0 });
  mode = 'invalid';
  await call('action', p3.token, { type: 'explore' });
  await host.waitManualWorldEvent(p3.id);
  check(!!players.loadPlayerById(p3.id)!.flags.encounter, '手动异步提案非 JSON 时安全回退固定奇遇池');
  mode = 'valid';

  /* ================= 3. world_shift 严格校验与托管硬红线 ================= */
  const lastSnap = capturedSnapshots[0]!;
  const shifts = lastSnap.allowed_world_shifts as Array<{ target: string; label: string; current_band: string }>;
  check(
    Array.isArray(shifts) && shifts.some(s => s.target === 'route_safety:down') && !shifts.some(s => s.target.startsWith('qingyun_spirit:')),
    'V2 快照只注入当前区域允许的 world_shift 白名单与定性档位（无原始数字）',
    JSON.stringify(shifts)
  );
  check(shifts.every(s => !/[0-9]/.test(s.current_band + s.label)), 'world_shift 快照绝不泄漏原始数值');

  const badRegion = free.inspectFreeEncounterProposal(baseShiftProposal('guandao', 'qingyun_spirit:up'), {
    loc: 'guandao',
    aliveNpcIds: new Set()
  });
  const badDir = free.inspectFreeEncounterProposal(baseShiftProposal('guandao', 'route_safety:huge'), {
    loc: 'guandao',
    aliveNpcIds: new Set()
  });
  check(!badRegion.ok && badRegion.error === 'world_shift_target' && !badDir.ok && badDir.error === 'world_shift_target',
    '跨区域或非法方向的 world_shift 提案被 Validator 严格拒收');

  const policyDecision = evaluateAutoChoice(baseShiftProposal('guandao').choices, 'ambient', {
    allowSafeObserve: true,
    allowSafeRetreat: true,
    allowSafeClaim: true
  });
  check(
    policyDecision.choiceId === null && policyDecision.blockReason === 'world_shift_requires_confirm',
    '涉及 world_shift 的提案触发托管硬红线，绝不自动替玩家改世界',
    JSON.stringify(policyDecision)
  );

  /* ================= 4. world_shift 结算、跨档演化回执、NPC 观察、机会队列与持久重载 ================= */
  const w = runtime.world();
  w.worldEvolution = true;
  w.tick = Math.max(w.tick, 24); // cycle = 2，确保跨档与非跨档回执均满足契约
  w.vars.route_safety = 31; // 跌 3 点到 28，跨过 <30 门槛进入 unsafe 档！
  // 放一位清醒 NPC 在官道现场，验证 persistBatch -> deriveObservation 真实沉淀知识
  w.hour = 5; // 巳时，清醒时段
  w.npc.wangzhanggui!.loc = 'guandao';
  const knowledgeBefore = (w.npc.wangzhanggui!.knowledge ?? []).length;

  const res1 = await call('free-encounter/resolve', p1.token, { event_id: pending1!.event_id, choiceId: 'A' });
  check(
    res1.ok && res1.applied?.worldShift?.key === 'route_safety' && res1.applied?.worldShift?.delta === -3 && w.vars.route_safety === 28,
    'world_shift 结算准确将 route_safety 从 31 降至 28（-3）并跨入 unsafe 档',
    JSON.stringify({ res1: res1.applied, route_safety: w.vars.route_safety })
  );
  check(
    res1.applied.worldShift.beforeBand === 'steady' && res1.applied.worldShift.afterBand === 'unsafe',
    '结算回执准确记录跨档前后档位',
    JSON.stringify(res1.applied.worldShift)
  );

  // 验证重复提交幂等，不二次扣减
  const replay = await call('free-encounter/resolve', p1.token, { event_id: pending1!.event_id, choiceId: 'A' });
  check(!replay.ok && w.vars.route_safety === 28, 'world_shift 重复结算幂等，不二次变动世界变量');

  // 验证 persistBatch 级联：NPC 观察到公开变故 + 世界机会队列自动长出 world_threshold 机会
  const knowledgeAfter = (w.npc.wangzhanggui!.knowledge ?? []).length;
  check(knowledgeAfter > knowledgeBefore, '在场清醒 NPC 通过 persistBatch 真实观察并记下本次奇遇引发的世局变故', `${knowledgeBefore}->${knowledgeAfter}`);

  const opps = opportunitiesOf(w);
  const thresholdOpp = opps.find(o => o.kind === 'world_threshold' && o.location === 'guandao');
  check(!!thresholdOpp && !!evolutionReceiptByEventId(thresholdOpp.relatedEventId), '跨档 world_shift 自动写入演化回执并进入共享世界机会队列', JSON.stringify(thresholdOpp));

  // 另一名玩家抵达官道，验证能把刚产生的世界变故选为下一次奇遇的真实前因
  const bystander = await createPlayer('guandao');
  const pickedSource = selectSource(players.loadPlayerById(bystander.id)!, repo.progressOf(bystander.id, w.tick));
  check(
    pickedSource.mode === 'opportunity' && pickedSource.kind === 'world_threshold' && pickedSource.summary.includes('官道'),
    '其他玩家随后抵达官道可将本次奇遇引发的世局变动选为真实前因',
    JSON.stringify(pickedSource)
  );

  /* ================= 5. 每日上限防刷（WORLD_SHIFT_DAILY_CAP = 6）& 检定失败不改世界 ================= */
  // p1 当天已用 3 点，再来一次 large (-3) 达到 6 点上限，第三次应被钳制为 0
  customProposal = () => baseShiftProposal('guandao', 'route_safety:down', 'large', null);
  const r2 = await call('free-encounter/roll', p1.token);
  check(r2.ok, '第二次手动 roll 成功');
  const s2 = await call('free-encounter/resolve', p1.token, { event_id: r2.pending.event_id, choiceId: 'A' });
  check(s2.ok && s2.applied?.worldShift?.delta === -3 && w.vars.route_safety === 25, '第二次 world_shift 正常生效至 25（累计 6/6）');

  const r3 = await call('free-encounter/roll', p1.token);
  check(r3.ok, '第三次手动 roll 成功');
  const s3 = await call('free-encounter/resolve', p1.token, { event_id: r3.pending.event_id, choiceId: 'A' });
  check(
    s3.ok && !s3.applied?.worldShift && w.vars.route_safety === 25 && String(s3.ruleText).includes('今日已多次牵动世局'),
    '单日 world_shift 触及 6 点上限后自动钳制，防止刷爆世界变量',
    JSON.stringify({ applied: s3.applied, var: w.vars.route_safety, text: s3.ruleText })
  );

  // 检定失败不改世界变量（使用极高难度 dc=25 且新玩家确保可测：换用低属性或校验规则）
  const pFail = await createPlayer('guandao');
  const pFailRec = players.loadPlayerById(pFail.id)!;
  pFailRec.flags.fate = { insight: 1, resolve: 1, sense: 1, luck: 1, grade: '薄命' };
  players.savePlayer(pFailRec);
  customProposal = () => baseShiftProposal('guandao', 'bandit_power:down', 'large', 25);
  const beforeBandit = w.vars.bandit_power;
  const rFail = await call('free-encounter/roll', pFail.token);
  const sFail = await call('free-encounter/resolve', pFail.token, { event_id: rFail.pending.event_id, choiceId: 'A' });
  check(
    sFail.ok && (sFail.check?.outcome === 'fail' || sFail.check?.outcome === 'crit_fail') && w.vars.bandit_power === beforeBandit,
    '检定失败时 world_shift 不生效，世界变量保持不变',
    JSON.stringify({ check: sFail.check, before: beforeBandit, after: w.vars.bandit_power })
  );

  /* ================= 6. 重启重载持久化校验 ================= */
  driver.closeDb();
  runtime.bootstrap();
  check(runtime.world().vars.route_safety === 25, '重开数据库并 bootstrap 后，奇遇改写的世界变量（route_safety=25）持久保留');

  console.log(`VERIFY_MANUAL_WORLD_SHIFT PASS ${results.length}/${results.length}`);
  for (const r of results) console.log(`  [PASS] ${r.name}`);
} finally {
  host.hostResetForTests();
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(path.join(root, file + suffix), { force: true });
  }
}
