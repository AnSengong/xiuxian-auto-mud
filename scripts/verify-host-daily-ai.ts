/** 独立临时库验收：托管日常「规则+大模型」随机念头（host_daily_intent）与途中手记（host_travel_note）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-daily-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|HOST_DAILY_|HOST_TRAVEL_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  LLM_WORLD_ENGINE_ENABLED: '0',
  HOST_DAILY_AI_ENABLED: '1',
  HOST_DAILY_INTENT_EVERY_STEPS: '2',
  HOST_TRAVEL_NOTE_EVERY_STEPS: '3',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  NPC_SCHEDULE: '1'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const slots = await import('../server/src/game/ai-slots.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const host = await import('../server/src/game/host-runner.ts');
const daily = await import('../server/src/game/host-daily-ai.ts');
const { setEncounterChanceForTest } = await import('../server/src/domain/encounter.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let intentMode: 'valid' | 'bad_choice' | 'hallucination' | 'timeout' = 'valid';
let noteMode: 'valid' | 'hallucination' | 'timeout' = 'valid';
let intentCalls = 0;
let noteCalls = 0;

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'host_daily_intent') {
      intentCalls++;
      if (intentMode === 'timeout') return { ...reply, ok: false, error: 'timeout' };
      const data = JSON.parse(req.view.ruleText) as { candidates: Array<{ id: string }> };
      if (intentMode === 'bad_choice') {
        const json = { choice: 'C99', thought: '四下静悄悄的，且先往边上走走看。' };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (intentMode === 'hallucination') {
        const json = { choice: data.candidates[0]!.id, thought: '顺手获得三块灵石，直接突破炼气。' };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      const chosen = data.candidates[data.candidates.length > 1 ? 1 : 0]!.id;
      const json = { choice: chosen, thought: '街巷风清，先顺势驻足细看一番动静。' };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'host_travel_note') {
      noteCalls++;
      if (noteMode === 'timeout') return { ...reply, ok: false, error: 'timeout' };
      if (noteMode === 'hallucination') {
        return { ...reply, text: '行至镇中时你意外得到三块灵石，又斩杀妖兽得以突破。' };
      }
      return { ...reply, text: '一路穿行镇巷与道旁，你时而驻足观望，时而迈步前行，心境渐趋沉稳。' };
    }
    return { ...reply, text: '风止雾散。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  setEncounterChanceForTest(0);
  const db = driver.getDb();
  const w = runtime.world();

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' | 'PATCH' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  // 1) AI 注册与 fast 槽位路由
  check(
    gateway.isAllowedKind('host_daily_intent')
    && gateway.isAllowedKind('host_travel_note')
    && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
    && slots.slotOfKind('host_daily_intent') === 'fast'
    && slots.slotOfKind('host_travel_note') === 'fast'
    && slots.isStructuredKind('host_daily_intent')
    && !slots.isStructuredKind('host_travel_note'),
    'AI_KINDS 登记完整且均路由至 fast 槽位'
  );

  // 2) 安全候选池构造 + 夜里不吵醒睡者 + 低血量优先歇息
  const g = (await call('auth/guest')).json();
  const token = g.token as string;
  const p = players.loadPlayerById(g.player.id)!;
  p.loc = 'zhenzhong';
  p.hp = p.hpMax;
  p.arts = ['yin_qi_jue'];
  players.savePlayer(p);

  const mem = daily.createDailyAiMemory();
  w.hour = 6; // 午时，清醒
  if (w.npc.wangzhanggui) w.npc.wangzhanggui.loc = 'zhenzhong';
  const candsOpen = daily.buildDailyCandidates(
    p, w, { strategy: 'travel', path: ['zhenzhong', 'guandao', 'shanlin'], dailyAi: true }, 1, 1, mem, () => 's'
  );
  check(
    candsOpen.length >= 3
    && candsOpen.every(c => ['move', 'explore', 'search', 'talk', 'cultivate', 'rest'].includes(c.action.type)),
    '游历模式构造多项安全日常候选且无越权动作',
    candsOpen.map(c => `${c.id}:${c.tag}`).join(',')
  );

  // 关闭 dailyAi 后退回单一主路线候选
  const candsOff = daily.buildDailyCandidates(
    p, w, { strategy: 'travel', path: ['zhenzhong', 'guandao', 'shanlin'], dailyAi: false }, 1, 1, mem, () => 's'
  );
  check(candsOff.length === 1 && candsOff[0]!.tag === 'route', '关闭 dailyAi 后退回单一确定性路线动作');

  // 夜里睡下的 NPC 不进入 talk 候选
  w.hour = 0; // 子时
  if (w.npc.wangzhanggui) w.npc.wangzhanggui.loc = 'jiushi';
  p.loc = 'jiushi';
  const candsNight = daily.buildDailyCandidates(
    p, w, { strategy: 'travel', path: ['zhenzhong', 'guandao'], dailyAi: true }, 0, 1, mem, () => 'w'
  );
  check(!candsNight.some(c => c.tag === 'talk' && c.action.id === 'wangzhanggui'), '夜里不将睡下的 NPC 纳入日常搭话候选');
  w.hour = 6;
  p.loc = 'zhenzhong';

  // 低气血强制只给 rest
  const hurt = { ...p, hp: 1 };
  const candsHurt = daily.buildDailyCandidates(
    hurt, w, { strategy: 'travel', path: ['zhenzhong', 'guandao'], dailyAi: true }, 0, 1, mem, () => 's'
  );
  check(candsHurt.length === 1 && candsHurt[0]!.action.type === 'rest', '低气血强制收束为歇息调息');

  // 规则加权随机在多个 rng 值下可产生不同选择
  const picks = new Set([0.05, 0.45, 0.72, 0.95].map(r => daily.pickRuleCandidate(candsOpen, () => r).id));
  check(picks.size >= 2, '规则加权随机可从安全候选中自然分化', [...picks].join(','));

  // 3) Validator 防幻觉严格校验
  check(daily.validateDailyIntent({ choice: 'C1', thought: '风色正好，且沿着青石小道细看。' }, candsOpen).ok, '合法自主念头通过校验');
  check(!daily.validateDailyIntent({ choice: 'C9', thought: '四下风平浪静。' }, candsOpen).ok, '越界候选 ID 被拒');
  check(!daily.validateDailyIntent({ choice: 'C1', thought: '去找3块灵石吧。' }, candsOpen).ok, '含阿拉伯数字念头被拒');
  check(!daily.validateDailyIntent({ choice: 'C1', thought: '顺手获得三块灵石。' }, candsOpen).ok, '含中文数量词/强宣称念头被拒');
  check(!daily.validateDailyIntent({ choice: 'C1', thought: '减少内耗先走走看。' }, candsOpen).ok, '含现代心理学术语念头被拒');
  check(!daily.validateDailyIntent({ choice: 'C1', thought: '去寻一把太古神剑。' }, candsOpen).ok, '含虚构极品法宝念头被拒');

  const sampleFacts = '镇中心：你漫步街巷，四下如常。；南去官道：你驻足细看道旁草木。';
  check(daily.validateTravelNote(sampleFacts, '走过镇中与南去官道，街巷平和，你驻足细观草木动静，心神渐定。').ok, '忠实事实的途中手记通过防幻觉闸门');
  check(!daily.validateTravelNote(sampleFacts, '走过镇中时意外获得三块灵石，修为大涨。').ok, '虚构发奖的途中手记被防幻觉闸门拦截');
  check(!daily.validateTravelNote(sampleFacts, '行至南去官道时你斩杀两名匪徒并突破。').ok, '虚构战果的途中手记被防幻觉闸门拦截');

  // 4) 接口配置开关校验
  const badCfg = await call('host/config', token, { dailyAi: 'yes' }, 'PATCH');
  check(badCfg.statusCode === 400 && !badCfg.json().ok, 'PATCH /host/config 拒绝非布尔 dailyAi');
  const offCfg = await call('host/config', token, { strategy: 'travel', aiEncounterChance: 0, dailyAi: false }, 'PATCH');
  check(offCfg.statusCode === 200 && host.hostStatus(p.id).config.dailyAi === false, 'PATCH /host/config 可关闭 dailyAi');

  // dailyAi=false 时跑 4 步不触发 daily AI 调用
  for (let i = 0; i < 4; i++) {
    const cur = players.loadPlayerById(p.id)!;
    delete cur.flags.stamina; cur.hp = cur.hpMax; players.savePlayer(cur);
    const step = await host.hostStep(p.id);
    check(step.ok && !step.paused, `关闭 dailyAi 第 ${i + 1} 步纯规则顺畅推进`);
  }
  check(intentCalls === 0 && noteCalls === 0, '关闭 dailyAi 时零日常大模型调用');

  // 5) 开启 dailyAi 后端到端跑 4 步：触发自主念头（thought）与途中手记（note）
  await call('host/config', token, { dailyAi: true, strategy: 'travel', aiEncounterChance: 0, path: ['zhenzhong', 'guandao', 'shanlin'] }, 'PATCH');
  intentMode = 'valid';
  noteMode = 'valid';
  for (let i = 0; i < 4; i++) {
    const cur = players.loadPlayerById(p.id)!;
    delete cur.flags.stamina; cur.hp = cur.hpMax; players.savePlayer(cur);
    const step = await host.hostStep(p.id);
    check(step.ok && !step.paused, `开启 dailyAi 第 ${i + 1} 步推进成功`, step.action);
  }
  const st1 = host.hostStatus(p.id);
  const thoughts = st1.logs.filter(l => l.kind === 'thought');
  const notes = st1.logs.filter(l => l.kind === 'note');
  check(intentCalls >= 1 && thoughts.length >= 1 && thoughts[0]!.ai === true, '日常托管触发快模型起心动念并写入日志', `calls=${intentCalls}, thoughts=${thoughts.length}`);
  check(noteCalls >= 1 && notes.length >= 1 && !!notes[0]!.ruleFact && notes[0]!.ai === true, '攒够步数触发途中手记且附带可核对规则事实', `calls=${noteCalls}, notes=${notes.length}`);

  // 6) 幻觉与超时兜底：绝不阻塞托管、绝不写入污染日志
  const notesBeforeBad = notes.length;
  const thoughtsBeforeBad = thoughts.length;
  intentMode = 'hallucination';
  noteMode = 'hallucination';
  for (let i = 0; i < 3; i++) {
    const cur = players.loadPlayerById(p.id)!;
    delete cur.flags.stamina; cur.hp = cur.hpMax; players.savePlayer(cur);
    const step = await host.hostStep(p.id);
    check(step.ok && !step.paused, `模型幻觉场景第 ${i + 1} 步仍无缝回退规则推进`);
  }
  const st2 = host.hostStatus(p.id);
  check(
    st2.logs.filter(l => l.kind === 'thought').length === thoughtsBeforeBad
    && st2.logs.filter(l => l.kind === 'note').length === notesBeforeBad,
    '模型幻觉被完全拦截，不写入念头或污染手记'
  );

  // 7) ai_usage 可观测性：均落入 fast 槽位
  const usageRows = db.prepare("SELECT kind, slot FROM ai_usage WHERE kind IN ('host_daily_intent','host_travel_note')").all() as Array<{ kind: string; slot: string }>;
  check(
    usageRows.some(r => r.kind === 'host_daily_intent' && r.slot === 'fast')
    && usageRows.some(r => r.kind === 'host_travel_note' && r.slot === 'fast'),
    'ai_usage 正确记录 host_daily_intent 与 host_travel_note 的 fast 槽位',
    `rows=${usageRows.length}`
  );

  console.log(`\nHOST_DAILY_AI_PASS ${results.length}/${results.length}`);
} finally {
  host.hostResetForTests();
  try { await app?.close(); } catch { /* ignore */ }
  try { driver.closeDb(); } catch { /* ignore */ }
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    try { if (fs.existsSync(target)) fs.rmSync(target); } catch { /* ignore */ }
  }
}
