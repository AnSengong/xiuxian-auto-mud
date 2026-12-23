/** 独立临时库验收：志向差异化解法（7 志向各异、剑修/丹修同卡不同解、改志向不改旧经历、幂等与检定加值透明）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-aspiration-' + process.pid + '.db';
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
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const { appendEventsWithIds } = await import('../server/src/db/repositories/event-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const host = await import('../server/src/game/host-runner.ts');
const { checkAttr } = await import('../server/src/domain/check.ts');
const { ASPIRATION_LENSES, aspirationChoiceOf } = await import('../server/src/domain/aspiration-lens.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const sample = (loc: string) => ({
  schema_version: 2,
  event_type: 'social',
  tone: 'tense',
  title: '官道旁的药篓',
  narrative: '雨刚停，官道边的车辙里积着浑黄的雨水。路旁倒扣着一只藤编药篓，几株带泥的草茎散在石缝之间。远处林叶沙沙作响，雾气沿着坡面缓缓压低。你站在路边，听见风里夹着若有若无的药草苦香，又似有人在不远处轻轻咳嗽了一声，一时看不清来路。',
  involved_location_id: loc,
  involved_npcs: [{ kind: 'archetype', archetype_id: 'herb_gatherer', role: 'source', name: '阿芩' }],
  choices: [
    { id: 'A', label: '停步观察', intent_tag: 'observe', risk_level: 'low', cost_hint: '耗费少许工夫', check_req: null, effects: [{ type: 'clue_add', magnitude: 'small' }] },
    { id: 'B', label: '沿路绕行', intent_tag: 'avoid', risk_level: 'low', cost_hint: '错过查问机会', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ]
});

const capturedSnapshots: Array<Record<string, unknown>> = [];
gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '风止雾散。' };
    const data = JSON.parse(req.view.ruleText);
    capturedSnapshots.push(data);
    const json = sample(data.player.loc);
    return { ...reply, json, text: JSON.stringify(json) };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' | 'PATCH' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  // 1) 七种志向各自生成不同专属选项
  const keys = Object.keys(ASPIRATION_LENSES) as Array<keyof typeof ASPIRATION_LENSES>;
  const labels = new Set(keys.map(k => aspirationChoiceOf(k, { hasItemPool: true, hasClueRoom: true, realNpcId: 'wangzhanggui' }).label));
  check(keys.length === 7 && labels.size === 7, '七种志向各自拥有不同的专属解法标签');

  // 2) 剑修与丹修面对同一张「官道旁的药篓」卡，可见且仅见自己当前志向的专属做法
  const g = (await call('auth/guest')).json();
  const p = players.loadPlayerById(g.player.id)!;
  p.loc = 'guandao'; p.mp = 20; players.savePlayer(p);
  const token = g.token as string;

  // 预先存入一条旧经历，验证切换志向不改写旧经历
  const oldFact = appendEventsWithIds(w, [{ t: 'sys', actor: p.id, loc: 'guandao', audience: 'self', text: '旧日游历经历原话。' }]).ids[0]!;
  repo.rememberEntry(p.id, { id: 'old_entry_1', tick: w.tick, day: w.day, title: '旧日游历', body: '旧日游历经历原话。', factId: oldFact, eventType: 'discovery' });

  await call('host/config', token, { aspiration: 'sword' }, 'PATCH');
  const roll = await free.requestFreeProposal(p.id);
  check(roll.ok && roll.event_id, '官道 V2 提案挂起成功');
  check((capturedSnapshots[0]?.aspiration_lens as { preferredAttr?: string })?.preferredAttr === 'constitution',
    '提案裁剪快照注入 aspiration_lens 且不含休眠属性', JSON.stringify(capturedSnapshots[0]?.aspiration_lens));
  const swordView = host.hostStatus(p.id).pendingFree?.aspirationChoice;
  check(swordView?.aspiration === 'sword' && swordView.check_req.attr === 'constitution' && swordView.checkBonus === 2,
    '剑修在同一张卡上看到体魄向剑道解法');

  // 切换志向为寻药炼丹 → 同卡立即变为丹修解法，但旧经历完好无损
  await call('host/config', token, { aspiration: 'alchemy' }, 'PATCH');
  const alchemyView = host.hostStatus(p.id).pendingFree?.aspirationChoice;
  const oldEntryAfter = (await call('host/chronicle', token, undefined, 'GET')).json().entries.find((e: { id: string }) => e.id === 'old_entry_1');
  check(alchemyView?.aspiration === 'alchemy' && alchemyView.check_req.attr === 'insight' && alchemyView.effects.some((e: { type: string }) => e.type === 'item_roll'),
    '切换为丹修后同卡立即切换为辨药采撷解法');
  check(oldEntryAfter?.body === '旧日游历经历原话。', '切换志向不改写旧经历');

  // 3) 校验 checkAttr bonusMod 透明度
  const baseCheck = checkAttr(p, 'insight', 12, 'seed-x');
  const boostedCheck = checkAttr(p, 'insight', 12, 'seed-x', 2);
  check(boostedCheck.bonus === baseCheck.bonus + 2 && boostedCheck.total === baseCheck.total + 2,
    '志向检定加值透明计入 bonus 与 total');

  // 4) 通过 HTTP 结算 ASP 选项 + 重复提交幂等拦截
  const res = (await call('free-encounter/resolve', token, { choiceId: 'ASP', event_id: roll.event_id })).json();
  const replay = (await call('free-encounter/resolve', token, { choiceId: 'ASP', event_id: roll.event_id })).json();
  check(res.ok && res.choiceId === 'ASP' && res.ruleText.includes('志向「寻药炼丹」契合（检定 +2）') && players.loadPlayerById(p.id)!.mp === 16,
    'HTTP 结算 ASP 选项成功并在规则事实中写明志向契合加值');
  check(!replay.ok && replay.error === 'already_resolved', 'ASP 选项重复提交幂等拦截');

  // 5) 无真实 NPC 的 sect 志向自动降级为 clue_add 而非伪造 relation_delta
  const sectOpt = aspirationChoiceOf('sect', { hasItemPool: false, hasClueRoom: true });
  const sectWithNpc = aspirationChoiceOf('sect', { hasItemPool: false, hasClueRoom: true, realNpcId: 'wangzhanggui' });
  check(sectOpt.effects.every(e => e.type !== 'relation_delta') && sectWithNpc.effects.some(e => e.type === 'relation_delta' && e.target === 'wangzhanggui'),
    '求师解法在无在场 NPC 时不伪造交情效果');

  console.log(`ASPIRATION_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  host.hostResetForTests();
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
