/** 独立临时库验收：托管低风险授权边界（默认全关、红线永不放行、唯一待领不自动拿、重启持久化）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-policy-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  BAG_CAPACITY: '2',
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

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const baseNarrative = '雨刚停，石板路上泛着淡淡的水光。路旁屋檐滴下水珠，远处市声隐隐传来。你停下脚步，看见青石台阶边缘搁着一只旧布囊，四周并无人影，风从巷口轻缓地吹过，带着湿润的草木气味。一时无声，唯有檐水滴答作响，落在浅浅的水洼里漾开细纹。';
let nextProposal: (loc: string) => Record<string, unknown> = loc => ({
  schema_version: 2, event_type: 'discovery', tone: 'cold', title: '路旁旧囊', narrative: baseNarrative,
  involved_location_id: loc, involved_npcs: [],
  choices: [
    { id: 'A', label: '细看拾起', intent_tag: 'observe', risk_level: 'low', cost_hint: '并无明显风险', check_req: null, effects: [{ type: 'stones_gain', magnitude: 'small' }] },
    { id: 'B', label: '抽身离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不取此物', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ]
});

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '风止雨歇。' };
    const data = JSON.parse(req.view.ruleText);
    const json = nextProposal(data.player.loc);
    return { ...reply, json, text: JSON.stringify(json) };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const db = driver.getDb();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' | 'PATCH' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  const g = (await call('auth/guest')).json();
  const p = players.loadPlayerById(g.player.id)!;
  p.loc = 'guandao'; p.stones = 10; p.items = []; players.savePlayer(p);
  const token = g.token as string;

  // 1) 默认三项授权全关
  const def = host.hostStatus(p.id).autoPolicy;
  check(!def.allowSafeRetreat && !def.allowSafeObserve && !def.allowSafeClaim, '托管授权边界默认全部关闭');

  // 2) 未授权时，即使是纯低风险无检定奇遇也强制暂停
  await free.requestFreeProposal(p.id);
  const paused0 = await host.hostStep(p.id);
  check(paused0.paused && paused0.pauseReason === 'free_encounter' && !!host.hostStatus(p.id).confirmReason,
    '未授权时低风险奇遇仍强制暂停并给出原因');

  // 3) 开启 allowSafeObserve 后，自动处理低风险无检定小收益
  await call('host/config', token, { autoPolicy: { allowSafeObserve: true } }, 'PATCH');
  const autoObs = await host.hostStep(p.id);
  check(!autoObs.paused && players.loadPlayerById(p.id)!.stones === 16 && !free.getPendingFreeEncounter(p.id),
    '开启 allowSafeObserve 后自动结算低风险无检定小收益');

  // 4) 开启 allowSafeRetreat 后，仅无红线且无 observe 匹配时自动抽身退开
  await call('host/config', token, { autoPolicy: { allowSafeObserve: false, allowSafeRetreat: true } }, 'PATCH');
  nextProposal = loc => ({
    schema_version: 2, event_type: 'omen', tone: 'eerie', title: '陌路异响', narrative: baseNarrative,
    involved_location_id: loc, involved_npcs: [],
    choices: [
      { id: 'A', label: '强行查探', intent_tag: 'observe', risk_level: 'medium', cost_hint: '可能惊动异物', check_req: { attr: 'sense', dc: 12 }, effects: [{ type: 'mp_cost', magnitude: 'small' }, { type: 'clue_add', magnitude: 'small' }] },
      { id: 'B', label: '绕道退开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '错过线索', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  await free.requestFreeProposal(p.id);
  const autoRet = await host.hostStep(p.id);
  check(!autoRet.paused && !free.getPendingFreeEncounter(p.id), '开启 allowSafeRetreat 后自动选择纯低风险退避');

  // 5) 三项授权全开时，硬红线（战斗/交情/开链/检定/高风险/灵气消耗）仍强制停下确认
  await call('host/config', token, { autoPolicy: { allowSafeRetreat: true, allowSafeObserve: true, allowSafeClaim: true } }, 'PATCH');
  const allOn = { allowSafeRetreat: true, allowSafeObserve: true, allowSafeClaim: true };
  const battleEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'risk', risk_level: 'high', check_req: null, effects: [{ type: 'trigger_battle', magnitude: 'small' }] },
    { id: 'B', intent_tag: 'avoid', risk_level: 'low', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ], 'ambient', allOn);
  const relEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'talk', risk_level: 'low', check_req: null, effects: [{ type: 'relation_delta', magnitude: 'small' }] }
  ], 'ambient', allOn);
  const chainEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'observe', risk_level: 'low', check_req: null, effects: [{ type: 'clue_add', magnitude: 'small' }] }
  ], 'chain', allOn);
  const startChainEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'observe', risk_level: 'low', check_req: null, effects: [{ type: 'start_chain', magnitude: 'small' }] },
    { id: 'B', intent_tag: 'avoid', risk_level: 'low', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ], 'ambient', allOn);
  const costEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'observe', risk_level: 'low', check_req: null, effects: [{ type: 'mp_cost', magnitude: 'small' }, { type: 'stones_gain', magnitude: 'small' }] }
  ], 'ambient', allOn);
  const checkEval = policyMod.evaluateAutoChoice([
    { id: 'A', intent_tag: 'observe', risk_level: 'low', check_req: { attr: 'sense', dc: 10 }, effects: [{ type: 'stones_gain', magnitude: 'small' }] }
  ], 'ambient', allOn);
  check(!battleEval.choiceId && battleEval.blockReason === 'trigger_battle_requires_confirm' &&
    !relEval.choiceId && relEval.blockReason === 'relation_delta_requires_confirm' &&
    !chainEval.choiceId && chainEval.blockReason === 'chain_requires_confirm' &&
    !startChainEval.choiceId && startChainEval.blockReason === 'start_chain_requires_confirm' &&
    !costEval.choiceId && costEval.blockReason === 'mp_cost_requires_confirm' &&
    !checkEval.choiceId && checkEval.blockReason === 'check_requires_confirm',
    '硬红线（战斗/交情/事件链/灵力消耗/属性检定）全开授权仍强制确认');

  // 6) 待领战利品：唯一物品不自动领，普通物品在有空位时自动领，满包暂停
  db.prepare(`INSERT INTO pending_rewards (player_id,kind,item_name,quantity,reason,idempotency_key,instance_id,chronicle_json,status,created_tick)
    VALUES (?,?,?,?,?,?,?,?, 'pending', ?)`).run(p.id, 'item', '灵芝草', 1, '唯一测试', 'uniq-1', 'inst-001', '["来源"]', w.tick);
  const uniqPause = await host.hostStep(p.id);
  check(uniqPause.paused && uniqPause.pauseReason === 'pending_reward', '唯一战利品（含 instanceId）永远强制确认');

  db.prepare("DELETE FROM pending_rewards WHERE player_id=?").run(p.id);
  db.prepare(`INSERT INTO pending_rewards (player_id,kind,item_name,quantity,reason,idempotency_key,instance_id,chronicle_json,status,created_tick)
    VALUES (?,?,?,?,?,?,NULL,NULL,'pending',?)`).run(p.id, 'item', '灵芝草', 1, '普通待领', 'norm-1', w.tick);
  const normStep = await host.hostStep(p.id);
  check(!normStep.paused && players.loadPlayerById(p.id)!.items.some(i => i.name === '灵芝草'),
    '普通待领物在背包有空位且开启授权时自动领取');

  // 6b) 背包满时即使开启授权也暂停于 pending_reward
  const fullP = players.loadPlayerById(p.id)!;
  fullP.items = [{ name: '蛇胆', n: 1 }, { name: '鹰羽', n: 1 }];
  players.savePlayer(fullP);
  db.prepare(`INSERT INTO pending_rewards (player_id,kind,item_name,quantity,reason,idempotency_key,instance_id,chronicle_json,status,created_tick)
    VALUES (?,?,?,?,?,?,NULL,NULL,'pending',?)`).run(p.id, 'item', '灵芝草', 1, '满包测试', 'full-1', w.tick);
  const fullPause = await host.hostStep(p.id);
  check(fullPause.paused && fullPause.pauseReason === 'pending_reward', '背包已满时停止自动领取并暂停确认');

  // 7) 持久化不污染其他进度列
  repo.saveProgress(p.id, w.tick, { ...repo.progressOf(p.id, w.tick), gauge: 2, cooldown: 1, aspiration: 'trade' });
  driver.closeDb();
  const afterReload = repo.autoPolicyOf(p.id);
  const progReload = repo.progressOf(p.id, w.tick);
  check(afterReload.allowSafeObserve && afterReload.allowSafeRetreat && afterReload.allowSafeClaim &&
    progReload.gauge === 2 && progReload.cooldown === 1 && progReload.aspiration === 'trade',
    '重开临时库后 autoPolicy 保留且不污染机缘槽/冷却/志向');

  console.log(`HOST_POLICY_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  host.hostResetForTests();
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
