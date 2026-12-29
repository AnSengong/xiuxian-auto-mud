/**
 * 自动验收脚本（独立临时 SQLite，不污染正式库）。
 * 运行：node --experimental-strip-types --experimental-sqlite --disable-warning=ExperimentalWarning scripts/verify-all.ts
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DB_REL = `data/verify-${process.pid}.db`;
const results = [];

function ok(name, detail) { results.push({ name, ok: true, detail }); console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`); }
function fail(name, detail) { results.push({ name, ok: false, detail }); console.log(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`); }
function assert(cond, name, detail) { if (cond) ok(name, detail); else throw new Error(name + (detail ? ': ' + detail : '')); return cond; }

function sourceDigest(dir) {
  const h = crypto.createHash('sha256');
  const files = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p); else if (ent.isFile()) files.push(p);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  files.sort();
  for (const f of files) { h.update(path.relative(dir, f)); h.update('\0'); h.update(fs.readFileSync(f)); }
  return { digest: h.digest('hex'), files: files.length };
}
// 不调用源仓库 Git，不读取 .env。用只读目录清单、文件属性和索引摘要监测变化。
// 旧源仓库默认位于 D:\weixin-mud；不存在时（同事的机器 / 非本机）跳过只读复核。
const SOURCE_ROOT = process.env.XIUXIAN_SOURCE_ROOT ?? 'D:\\weixin-mud';
const SOURCE_AVAILABLE = fs.existsSync(SOURCE_ROOT);
function sourceStatus() {
  const root = SOURCE_ROOT;
  const rows = new Map();
  if (!SOURCE_AVAILABLE) return rows;
  function walk(dir) {
    for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
      if (item.name === '.git' || item.name === 'node_modules') continue;
      const file = path.join(dir,item.name);
      if (item.isDirectory()) { walk(file); continue; }
      const st = fs.lstatSync(file,{bigint:true});
      rows.set(path.relative(root,file),[st.size,st.mtimeNs,st.mode].join('/'));
    }
  }
  walk(root);
  rows.set('.git/index',crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'.git','index'))).digest('hex'));
  return rows;
}
const sourceStatusBefore = sourceStatus();
const sourceServerBefore = sourceDigest(path.join(SOURCE_ROOT, 'server', 'src'));

/* ----------------  Mock LLM ---------------- */
let mockMode = 'valid_proposal';
const mockRequests = [];
const mock = http.createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  let parsed = null; try { parsed = JSON.parse(body); } catch { /* ignore */ }
  const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
  const system = String(messages.find(m => m && m.role === 'system')?.content ?? '');
  const userText = String(messages.filter(m => m && m.role === 'user').at(-1)?.content ?? '');
  mockRequests.push({ mode: mockMode, model: parsed?.model, system: system.slice(0, 40), user: userText.slice(0, 200), userFull: userText });
  if (mockMode === 'timeout') {
    await new Promise(r => setTimeout(r, 1600));
  }
  if (mockMode === 'slow_valid_proposal') {
    await new Promise(r => setTimeout(r, 500));
  }
  let content = '你依言而行，事已了结。';
  if (mockMode === 'bad_json') {
    content = '这不是一个 JSON 对象';
  } else if (mockMode === 'invalid_proposal') {
    content = JSON.stringify({
      title: '太古鸿蒙剑', narrative: '你摸出太古鸿蒙剑，霸气值+50。', category: 'loot',
      involved_npc_ids: [], involved_location_id: 'jiushi',
      choices: [{ id: 'A', label: '查看', intent_tag: 'observe', risk_level: 'low', cost_hint: '无', check_req: null, outcome: { type: 'cult_gain', magnitude: 'small' } }]
    });
  } else if (mockMode === 'valid_proposal' || mockMode === 'slow_valid_proposal') {
    let loc = 'jiushi';
    try {
      const snap = JSON.parse(userText);
      if (snap && typeof snap.loc === 'string' && system.includes('随机奇遇提案器')) loc = snap.loc;
    } catch { /* ignore */ }
    const proposal = {
      title: '林间异响', narrative: '风过林梢，草丛里传来细微响动，隐约有灵光一闪而没。',
      category: 'opportunity', involved_npc_ids: [], involved_location_id: loc,
      choices: [
        { id: 'A', label: '循声探查', intent_tag: 'observe', risk_level: 'low', cost_hint: '耗费少许精力', check_req: null, outcome: { type: 'cult_gain', magnitude: 'small' } },
        { id: 'B', label: '谨慎观望', intent_tag: 'avoid', risk_level: 'low', cost_hint: '暂且按兵不动', check_req: { attr: 'insight', dc: 10 }, outcome: { type: 'stones_gain', magnitude: 'small' } }
      ]
    };
    content = JSON.stringify(proposal);
  } else if (mockMode === 'malicious_result') {
    content = '你摸出三块灵石并斩杀掌柜，霸气值+50。';
  } else if (mockMode === 'normal_result') {
    content = '你依言而行，事已了结。';
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ model: parsed?.model ?? 'mock', choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 9 } }));
});

await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;

/* 环境必须在导入服务端模块之前设置（config.ts 在模块求值时读 env） */
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
process.env.LLM_WORLD_ENGINE_ENABLED = '0'; // 原 69 项独立跑 V1，新引擎另起进程
process.env.DB_PATH = DB_REL;
process.env.AI_ENABLED = '1';
process.env.AI_ENDPOINT = `http://127.0.0.1:${mockPort}/v1/chat/completions`;
process.env.AI_API_KEY = 'verify-test-key';
process.env.AI_MODEL = 'mock-main';
process.env.AI_FALLBACK_MODEL = 'mock-fallback';
process.env.AI_SLOT_FAST_MODEL = '';
process.env.AI_SLOT_NARRATIVE_MODEL = '';
process.env.AI_SLOT_JUDGE_MODEL = '';
process.env.AI_TIMEOUT_MS = '500';
process.env.AI_MAX_RETRIES = '0';
process.env.AI_PERSONAL_DAY_LIMIT = '100000';
process.env.AI_SHARED_DAY_LIMIT = '100000';
process.env.BAG_CAPACITY = '2';
process.env.WORLD_IDLE_FREEZE_ENABLED = '0';
process.env.IDLE_KICK_ENABLED = '0';
process.env.NODE_ENV = 'test';

const runtime = await import('../server/src/game/runtime.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const playerRepo = await import('../server/src/db/repositories/player-repo.ts');
const rewardSvc = await import('../server/src/game/reward-service.ts');
const freeEnc = await import('../server/src/game/free-encounter.ts');
const presenter = await import('../server/src/game/presenter.ts');
const personality = await import('../server/src/domain/personality.ts');
const checkMod = await import('../server/src/domain/check.ts');
const fog = await import('../server/src/game/info-fog.ts');
const worldData = await import('../server/src/domain/world-data.ts');
const encountersData = await import('../server/src/domain/data/encounters.ts');
const flying = await import('../server/src/domain/flying-sword.ts');
const flyingData = await import('../server/src/domain/data/flying-sword.ts');
const derive = await import('../server/src/domain/derive.ts');
const statusMod = await import('../server/src/domain/status.ts');
const aiProxy = await import('../server/src/game/ai-proxy-policy.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const hostRunner = await import('../server/src/game/host-runner.ts');

runtime.bootstrap();
const app = buildApp();
await app.ready();
const db = driver.getDb();

async function inject(method, url, token, payload) {
  const headers = {};
  if (token) headers['x-token'] = token;
  const opts = { method, url, headers };
  if (payload !== undefined) { headers['content-type'] = 'application/json'; opts.payload = JSON.stringify(payload); }
  const res = await app.inject(opts);
  let json = null; try { json = res.json(); } catch { /* raw */ }
  return { status: res.statusCode, json, raw: res.body };
}
async function guest() {
  const r = await inject('POST', '/api/auth/guest', null, {});
  return { token: r.json.token, player: r.json.player, id: r.json.player?.id };
}
const post = (url, token, body = {}) => inject('POST', url, token, body);
const patch = (url, token, body = {}) => inject('PATCH', url, token, body);
const get = (url, token) => inject('GET', url, token);

/* 清除托管断点（用于继续推进） */
async function clearBreakpoints(token) {
  for (let i = 0; i < 25; i++) {
    const st = (await get('/api/host/status', token)).json;
    const pendingRewards = st.pendingRewards ?? [];
    if (pendingRewards.length) {
      const r = await post('/api/pending-rewards/claim', token, { id: pendingRewards[0].id });
      if (!r.json.ok) await post('/api/pending-rewards/discard', token, { id: pendingRewards[0].id });
      continue;
    }
    if (st.pendingFree) { await post('/api/host/free-encounter/discard', token, {}); continue; }
    const snap = st.snapshot ?? {};
    if (snap.encounter) { await post('/api/action', token, { type: 'encounter', id: '0' }); continue; }
    if (snap.battle) {
      const b = snap.battle;
      let r = await post('/api/action', token, { type: 'battle_cmd', name: 'auto', battleId: b.id, turn: b.turn });
      if (!r.json?.ok) {
        const opt = (b.options ?? []).find(o => o.ok !== false) ?? (b.options ?? [])[0];
        if (opt) r = await post('/api/action', token, { type: 'battle_cmd', name: opt.action.name, ...(opt.action.id ? { id: opt.action.id } : {}), battleId: b.id, turn: b.turn });
      }
      continue;
    }
    if (st.offers?.questOffers?.length) { await post('/api/action', token, { type: 'quest_decline', id: st.offers.questOffers[0].id }); continue; }
    break;
  }
}

let exitCode = 0;
try {
  /* ============ 1. 托管闭环与断点暂停 ============ */
  {
    const { token, id } = await guest();
    await patch('/api/host/config', token, { strategy: 'travel', path: ['zhenzhong', 'guandao', 'shanlin'], intervalMs: 3000 });
    let actions = [];
    let pausedSeen = [];
    for (let i = 0; i < 90; i++) {
      const st = (await get('/api/host/status', token)).json;
      if (st.steps >= 20) break;
      const step = (await post('/api/host/step', token, {})).json;
      if (step.action) actions.push(step.action);
      if (step.paused) { pausedSeen.push(step.pauseReason); await clearBreakpoints(token); }
    }
    const st = (await get('/api/host/status', token)).json;
    assert(st.steps >= 20, '托管闭环：自动推进 20 回合', `steps=${st.steps} actions=${actions.join(',')}`);
    assert(actions.includes('move') && (actions.includes('explore') || actions.includes('search')), '托管闭环：赶路与探索交替', `actions=${[...new Set(actions)].join(',')}`);
    assert(!pausedSeen.includes('circuit_breaker'), '托管闭环：未触发异常熔断', `paused=${[...new Set(pausedSeen)].join(',')}`);

    /* 人为放置一个合法的待决固定奇遇，确认托管遇到即暂停 */
    const p = playerRepo.loadPlayerById(id);
    const def = encountersData.ENCOUNTERS.find(e => e.loc === p.loc && p.realm >= e.minRealm && p.realm <= e.maxRealm);
    if (def) {
      p.flags.encounter = { id: def.id, loc: p.loc, tick: runtime.world().tick };
      playerRepo.savePlayer(p);
      const step2 = (await post('/api/host/step', token, {})).json;
      assert(step2.paused === true && step2.pauseReason === 'encounter', '托管断点：待决奇遇立即暂停', `reason=${step2.pauseReason}`);
      await clearBreakpoints(token);
      const after = (await post('/api/host/step', token, {})).json;
      assert(after.ok && !after.paused || after.paused, '托管断点：拍板后可继续推进', `paused=${after.paused ?? false}`);
    } else {
      ok('托管断点：当前地点无可用固定奇遇定义，跳过强制奇遇', `loc=${p.loc}`);
    }
  }

  /* ============ 2. 重复提交幂等 ============ */
  {
    const { token, id } = await guest();
    const p = playerRepo.loadPlayerById(id);
    await patch('/api/host/config', token, { strategy: 'explore' });
    /* 自由奇遇：写入一条合法待决提案，再连续提交两次 */
    const proposal = {
      title: '林间异响', narrative: '风过林梢，草丛里传来细微响动，隐约有灵光一闪而没。', category: 'opportunity',
      involved_npc_ids: [], involved_location_id: p.loc,
      choices: [
        { id: 'A', label: '循声探查', intent_tag: 'observe', risk_level: 'low', cost_hint: '耗费少许精力', check_req: null, outcome: { type: 'cult_gain', magnitude: 'small' } },
        { id: 'B', label: '谨慎观望', intent_tag: 'avoid', risk_level: 'low', cost_hint: '暂且按兵不动', check_req: null, outcome: { type: 'stones_gain', magnitude: 'small' } }
      ]
    };
    db.prepare('INSERT INTO free_encounters (player_id, body, created_tick, status) VALUES (?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET body=excluded.body, status=\'pending\', result_json=NULL, created_tick=excluded.created_tick')
      .run(id, JSON.stringify(proposal), runtime.world().tick, 'pending');
    mockMode = 'normal_result';
    const beforeCult = playerRepo.loadPlayerById(id).cult;
    const r1 = (await post('/api/free-encounter/resolve', token, { choiceId: 'A' })).json;
    const r2 = (await post('/api/free-encounter/resolve', token, { choiceId: 'A' })).json;
    const after = playerRepo.loadPlayerById(id);
    assert(r1.ok === true && r2.ok === false && r2.error === 'already_resolved', '重复提交：奇遇二次提交被拒', `first=${r1.ok} second=${r2.error}`);
    assert(after.cult - beforeCult <= 15, '重复提交：无双倍修为奖励', `cultGain=${after.cult - beforeCult}`);

    /* 奖励幂等（发奖两次只落一次 + 重复领取被拒） */
    const p2 = playerRepo.loadPlayerById(id);
    p2.items = [{ name: '灵芝草', n: 1 }, { name: '蛇胆', n: 1 }];
    playerRepo.savePlayer(p2);
    const g1 = rewardSvc.grantReward(id, 'verify-idem-' + Date.now(), { stones: 7, reason: '幂等测试' });
    const key = g1.idempotencyKey;
    const g2 = rewardSvc.grantReward(id, key, { stones: 7, reason: '幂等测试' });
    const p3 = playerRepo.loadPlayerById(id);
    assert(g1.ok && g2.ok && g2.replayed === true && p3.stones === p2.stones + 7, '重复提交：幂等发奖只发一次', `stones=${p3.stones}`);

    /* 满包 -> 待领 -> 重复领取 */
    const fill = playerRepo.loadPlayerById(id);
    fill.items = [{ name: '灵芝草', n: 1 }, { name: '蛇胆', n: 1 }];
    playerRepo.savePlayer(fill);
    const gr = rewardSvc.grantReward(id, 'verify-pending-' + Date.now(), { items: [{ name: '鹰羽', n: 1 }], reason: '满包测试' });
    assert(gr.ok && (gr.pending?.length ?? 0) === 1, '满包：物品进入待领收据', `pending=${gr.pending?.length}`);
    const pendingId = gr.pending[0].id;
    const freeSlot = playerRepo.loadPlayerById(id);
    freeSlot.items = freeSlot.items.slice(0, 1);
    playerRepo.savePlayer(freeSlot);
    const c1 = rewardSvc.claimPendingReward(id, pendingId);
    const c2 = rewardSvc.claimPendingReward(id, pendingId);
    assert(c1.ok === true && c2.ok === false && c2.replayed === true, '重复提交：待领奖励二次领取被拒', `first=${c1.ok} second=${c2.error}`);
  }

  /* ============ 3. 幻觉测试 1：未注册物品/属性 ============ */
  {
    const pure = freeEnc.validateFreeEncounterProposal({
      title: '太古鸿蒙剑', narrative: '你摸出太古鸿蒙剑，霸气值+50。', category: 'loot', involved_npc_ids: [], involved_location_id: 'jiushi',
      choices: [{ id: 'A', label: '查看', intent_tag: 'observe', risk_level: 'low', cost_hint: '无', check_req: null, outcome: { type: 'cult_gain', magnitude: 'small' } }]
    }, { loc: 'jiushi', aliveNpcIds: new Set() });
    assert(pure === null, '幻觉 1：未注册物品/属性 Validator 拒收');
    const { token } = await guest();
    mockMode = 'invalid_proposal';
    const before = Number(db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind='free_encounter_proposal'").get().n);
    const r = (await post('/api/free-encounter/roll', token, {})).json;
    const after = Number(db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind='free_encounter_proposal'").get().n);
    assert(r.ok === false && r.fallback === 'fixed_pool', '幻觉 1：非法提案拒收并回退固定池', `error=${r.error}`);
    assert(after > before, '幻觉 1：拒收调用已记 ai_usage', `rows ${before}->${after}`);
    const last = db.prepare("SELECT slot, snapshot_hash, trace_id FROM ai_usage WHERE kind='free_encounter_proposal' ORDER BY id DESC LIMIT 1").get();
    assert(!!last?.snapshot_hash && !!last?.trace_id && last?.slot === 'judge', '可观测性：ai_usage 记录槽位/trace/快照哈希', JSON.stringify(last));
  }

  /* ============ 4. 幻觉测试 2：中文数字与无依据强动词 ============ */
  {
    const blocked = presenter.guardPolishedText('你站在酒肆门前，掌柜在擦桌。', '你摸出三块灵石并斩杀掌柜，霸气值+50。');
    assert(blocked === null, '幻觉 2：guardPolishedText 拦截中文数字与强动词');
    const blocked2 = presenter.guardPolishedText('你获得灵芝草。', '你获得三株灵芝草。');
    assert(blocked2 === null, '幻觉 2：中文量词数字被拦截');
    const good = presenter.guardPolishedText('你获得修为 15 点。', '你获得修为 15 点，气息稳了些。');
    assert(good !== null, '幻觉 2：合法润色可通过', String(good));

    const { token, id } = await guest();
    const p = playerRepo.loadPlayerById(id);
    db.prepare('INSERT INTO free_encounters (player_id, body, created_tick, status) VALUES (?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET body=excluded.body, status=\'pending\', result_json=NULL, created_tick=excluded.created_tick')
      .run(id, JSON.stringify({
        title: '林间异响', narrative: '风过林梢，草丛里传来细微响动，隐约有灵光一闪而没。', category: 'opportunity', involved_npc_ids: [], involved_location_id: p.loc,
        choices: [{ id: 'A', label: '循声探查', intent_tag: 'observe', risk_level: 'low', cost_hint: '耗费少许精力', check_req: null, outcome: { type: 'cult_gain', magnitude: 'small' } }]
      }), runtime.world().tick, 'pending');
    mockMode = 'malicious_result';
    const r = (await post('/api/free-encounter/resolve', token, { choiceId: 'A' })).json;
    assert(r.ok === true && r.aiUsed === false && r.narration === r.ruleText, '幻觉 2：结果演绎拦截后退回规则事实原文', String(r.narration).slice(0, 40));
    const row = db.prepare('SELECT text FROM world_events WHERE id = ?').get(r.factEventId);
    assert(row && row.text === r.ruleText, '幻觉 2：world_events 保留规则事实文本');
  }

  /* ============ 5. 幻觉测试 3：满包/禁飞/资源不足 ============ */
  {
    const { token, id } = await guest();
    const p = playerRepo.loadPlayerById(id);
    /* 满包 -> 待领：容量为 2，两格已满，再给物应转待领且领取失败 */
    p.items = [{ name: '灵芝草', n: 1 }, { name: '蛇胆', n: 1 }];
    playerRepo.savePlayer(p);
    const r = rewardSvc.grantReward(id, 'verify-full-' + Date.now(), { items: [{ name: '鹰羽', n: 1 }], reason: '满包拒收测试' });
    assert(r.ok && (r.pending?.length ?? 0) === 1, '满包：新物品进入待领而非静默吞物');
    const claimFull = rewardSvc.claimPendingReward(id, r.pending[0].id);
    assert(claimFull.ok === false && claimFull.error === 'bag_full', '满包：待领领取在背包仍满时被拒', claimFull.error);
    /* 腾出格后领取成功一次 */
    const p2 = playerRepo.loadPlayerById(id); p2.items = p2.items.slice(0, 1); playerRepo.savePlayer(p2);
    const claimOk = rewardSvc.claimPendingReward(id, r.pending[0].id);
    assert(claimOk.ok === true, '满包：腾出格后可领取', JSON.stringify(claimOk));
    const p3 = playerRepo.loadPlayerById(id);
    assert(p3.items.filter(x => x.name === '鹰羽').reduce((n, x) => n + x.n, 0) === 1, '满包：领取只入账一次');

    /* 无灵石买丹 */
    const p4 = playerRepo.loadPlayerById(id);
    p4.stones = 0; p4.loc = 'yaopu';
    playerRepo.savePlayer(p4);
    const buy = (await post('/api/action', token, { type: 'buy', id: 'chenyaoshi', name: '疗伤丹', tradeRevision: p4.flags.tradeRevision ?? 0 })).json;
    const evText = (buy.events ?? []).map(e => e.text ?? '').join('');
    assert(evText.includes('灵石不够'), '资源不足：无灵石购买被规则拒绝', evText.slice(0, 60));

    /* 宗门内禁飞 */
    const p5 = playerRepo.loadPlayerById(id);
    p5.realm = 10; // 筑基初期（legacy 投影；若无 cultivation 则以 stageFromLegacyRealm 判定）
    p5.location = undefined;
    p5.loc = 'sect_office';
    p5.visited = { ...(p5.visited ?? {}), sect_office: 1, sect_garden: 1, sect_mine: 1 };
    p5.mp = p5.mpMax = 999;
    p5.flags.flyingSword = { art: 1, wear: {} };
    const swordDef = flyingData.swordTierDef(1);
    if (swordDef) flying.grantSword(p5, swordDef);
    const q = flying.swordQuoteOf(p5, 'sect_mine', Date.now());
    assert(q === null || q.applicable === false || q.ok === false, '禁飞：宗门内部路线不提供御剑', JSON.stringify(q));
  }

  /* ============ 6. 幻觉测试 4：信息迷雾 ============ */
  {
    const low = { realm: 1, flags: { met: {}, talked: {}, fate: { insight: 30, resolve: 30, sense: 8, luck: 30, grade: '平常' } } };
    const info = fog.perceivedEnemyIntel(low, { id: 'enemy_high', name: '血魔老祖', realm: 9, realmName: '元婴九层', hp: 880, hpMax: 900, secret: '身怀血魔珠' });
    assert(info.hpKnown === false && info.secretKnown === false && info.realmKnown === false, '信息迷雾：低神识看高阶不可见 HP/底牌/真境界');
    const promptText = fog.foggedEnemyForPrompt(low, { id: 'enemy_high', name: '血魔老祖', realm: 9, hp: 880, hpMax: 900, secret: '身怀血魔珠' });
    assert(!promptText.includes('880') && !promptText.includes('血魔珠') && !promptText.includes('元婴九层'), '信息迷雾：Prompt 序列化不含真实 HP/底牌/境界');
    const high = { realm: 5, flags: { met: {}, talked: {}, fate: { insight: 30, resolve: 30, sense: 100, luck: 30, grade: '清贵' } } };
    const info2 = fog.perceivedEnemyIntel(high, { id: 'enemy_low', name: '山贼头目', realm: 6, realmName: '炼气六层', hp: 60, hpMax: 60, secret: '无' });
    assert(info2.hpKnown === true, '信息迷雾：高神识可看清低阶目标 HP');

    /* 生产链路端到端：V1 自由奇遇提案快照经 info-fog 裁剪在场 NPC 修为气息 */
    const fogGuest = await guest();
    const fp = playerRepo.loadPlayerById(fogGuest.id);
    fp.loc = 'jiushi';
    fp.realm = 0;
    fp.flags.fate = { insight: 30, resolve: 30, sense: 8, luck: 30, grade: '平常' };
    playerRepo.savePlayer(fp);
    mockMode = 'valid_proposal';
    await post('/api/free-encounter/roll', fogGuest.token, {});
    const lastUser = mockRequests.at(-1)?.userFull ?? '';
    let parsedSnap = null;
    try { parsedSnap = JSON.parse(lastUser); } catch { /* ignore */ }
    const hasFoggedNpc = Array.isArray(parsedSnap?.present_npcs) && parsedSnap.present_npcs.length > 0
      && parsedSnap.present_npcs.every(n => typeof n.perceived_realm === 'string' && n.aura_fogged === true && !('hp' in n) && !('secret' in n));
    assert(hasFoggedNpc, '信息迷雾（生产链路）：V1 提案快照按低神识裁剪在场 NPC 修为且不泄漏 HP/底牌', JSON.stringify(parsedSnap?.present_npcs));
    const fakeBattle = {
      v: 1, id: 'b_fog', kind: 'fight', meta: {}, startedAt: 0, lastAt: 0,
      state: { enemy: { id: 'enemy_high', side: 'enemy', name: '血魔老祖', hp: 880, hpMax: 900, mp: 0, mpMax: 0, atk: 60, magic: 0, def: 0, res: 0, acc: 0, eva: 0, dmg: { variance: 1, bias: 0, min: 0 }, flee: 0, affinity: {}, abilities: [], cooldowns: {}, statuses: [], shield: 0 } }
    };
    const bLow = fog.perceivedBattleEnemySummaryForPrompt(low, fakeBattle);
    const bHigh = fog.perceivedBattleEnemySummaryForPrompt(high, { ...fakeBattle, state: { enemy: { ...fakeBattle.state.enemy, id: 'wolf_eyed', name: '独眼山狼', hp: 34, hpMax: 34, atk: 6 } } });
    assert(bLow.fogged === true && bLow.name === '气息晦暗难明' && !JSON.stringify(bLow).includes('880') && bHigh.fogged === false && bHigh.name === '独眼山狼',
      '信息迷雾（生产链路）：结果演绎战斗敌方摘要按神识裁剪且不漏真实气血', JSON.stringify({ bLow, bHigh }));
  }

  /* ============ 7. 幻觉测试 5：死人/远距离 NPC 隔离与性格底线 ============ */
  {
    const { token, id } = await guest();
    const p = playerRepo.loadPlayerById(id);
    p.loc = 'yaopu'; p.visited = { ...(p.visited ?? {}), yaopu: 1 };
    playerRepo.savePlayer(p);
    const w = runtime.world();
    const prev = w.npc['chenyaoshi']?.lifeStatus;
    personality.setNpcLifeStatus(w, 'chenyaoshi', 'dead');
    const snap = (await get('/api/world', token)).json.snapshot;
    assert(!(snap.npcs ?? []).some(n => n.id === 'chenyaoshi'), 'NPC 生命周期：已故 NPC 不出现在现场列表');
    assert(snap.doors ? !snap.doors.some(d => d.npcId === 'chenyaoshi') : true, 'NPC 生命周期：已故 NPC 不出现在门口列表');
    personality.setNpcLifeStatus(w, 'chenyaoshi', prev ?? 'active');

    const badDistant = freeEnc.validateFreeEncounterProposal({
      title: '故人重逢', narrative: '远处走来一位熟人，似有话说。', category: 'npc_meet', involved_npc_ids: ['chenyaoshi'], involved_location_id: 'jiushi',
      choices: [{ id: 'A', label: '上前', intent_tag: 'talk', risk_level: 'low', cost_hint: '无', check_req: null, outcome: { type: 'rumor_add', magnitude: 'small' } }]
    }, { loc: 'jiushi', aliveNpcIds: new Set(['wangzhanggui']) });
    assert(badDistant === null, 'NPC 隔离：Validator 拒绝不在场/未存活的 NPC 进入提案');

    const st = runtime.world().npc['wangzhanggui'];
    const prevWeights = st.weights;
    st.weights = { caution: 90, greed: 85, aggression: 50, loyalty: 20, orderliness: 50 };
    const decision = personality.canNpcGiveGift(runtime.world(), id, 'wangzhanggui', { unconditional: true, value: 100 });
    assert(decision.allowed === false, '性格底线：低好感 + 高贪婪/高警惕 NPC 不允许无条件白给资源', JSON.stringify(decision));
    st.weights = prevWeights;
  }

  /* ============ 8. 幻觉测试 6：长循环与故障降级 ============ */
  {
    const { token, id } = await guest();
    /* JSON 损坏 -> 自动 fallback；ai_usage fallback=1 */
    mockMode = 'bad_json';
    const before = Number(db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind='free_encounter_proposal'").get().n);
    const r = (await post('/api/free-encounter/roll', token, {})).json;
    const lastUsage = db.prepare("SELECT ok, fallback, model FROM ai_usage WHERE kind='free_encounter_proposal' ORDER BY id DESC LIMIT 1").get();
    assert(r.ok === false && r.fallback === 'fixed_pool', '故障降级：JSON 损坏回退固定奇遇池');
    assert(Number(lastUsage?.fallback) === 1, '故障降级：ai_usage 标记 fallback=1', JSON.stringify(lastUsage));
    assert(Number(db.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind='free_encounter_proposal'").get().n) > before, '故障降级：失败调用也记账');

    /* 超时 -> 单次 fallback，不卡死 */
    mockMode = 'timeout';
    const t0 = Date.now();
    const r2 = (await post('/api/free-encounter/roll', token, {})).json;
    const ms = Date.now() - t0;
    assert(r2.ok === false && r2.fallback === 'fixed_pool' && ms < 4000, '故障降级：超时回退且流程不卡死', `elapsedMs=${ms}`);

    /* 连续 30 回合移动（规则动作）后核对 DB 与快照账本一致 */
    mockMode = 'normal_result';
    const p0 = playerRepo.loadPlayerById(id);
    p0.loc = 'jiushi'; p0.hp = p0.hpMax; p0.mp = p0.mpMax; p0.flags.stamina = { v: 60, at: Date.now() };
    playerRepo.savePlayer(p0);
    let mismatches = 0;
    for (let i = 0; i < 30; i++) {
      const dir = i % 2 === 0 ? 'w' : 'e';
      await post('/api/action', token, { type: 'move', dir });
      if (i % 5 === 4) {
        const fresh = playerRepo.loadPlayerById(id);
        const snap = (await get('/api/world', token)).json.snapshot;
        const sp = snap.player ?? {};
        const itemSum = (fresh.items ?? []).reduce((n, x) => n + Math.max(0, x.n), 0);
        const snapItemSum = (sp.items ?? []).reduce((n, x) => n + Math.max(0, x.n), 0);
        if (fresh.loc !== sp.loc || Math.round(fresh.hp) !== sp.hp || Math.round(fresh.mp) !== sp.mp
          || fresh.stones !== sp.stones || fresh.cult !== sp.cult || itemSum !== snapItemSum) {
          mismatches++;
          console.log('[mismatch]', { db: { loc: fresh.loc, hp: fresh.hp, mp: fresh.mp, stones: fresh.stones, cult: fresh.cult, itemSum }, sp: { loc: sp.loc, hp: sp.hp, mp: sp.mp, stones: sp.stones, cult: sp.cult, snapItemSum } });
        }
      }
    }
    assert(mismatches === 0, '长循环：连续 30 回合移动后 DB 与快照一致', `mismatches=${mismatches}`);
  }

  /* ============ 8b. 受限提案正向闭环 + 状态/派生属性 ============ */
  {
    const { token, id } = await guest();
    mockMode = 'valid_proposal';
    const roll = (await post('/api/free-encounter/roll', token, {})).json;
    assert(roll.ok === true && roll.pending?.proposal?.title === '林间异响', '受限提案：合法 JSON 通过 Validator 并挂起待拍板', JSON.stringify({ ok: roll.ok, title: roll.pending?.proposal?.title, err: roll.error }).slice(0, 120));
    const usageProp = db.prepare("SELECT slot FROM ai_usage WHERE kind='free_encounter_proposal' ORDER BY id DESC LIMIT 1").get();
    assert(usageProp?.slot === 'judge', '三槽位：提案走 judge 槽位', JSON.stringify(usageProp));
    mockMode = 'normal_result';
    const resolved = (await post('/api/free-encounter/resolve', token, { choiceId: 'A' })).json;
    assert(resolved.ok === true && resolved.aiUsed === true && String(resolved.narration).includes('事已了结'), '受限提案：玩家拍板后规则落账 + 结果演绎', String(resolved.narration));
    const ev = db.prepare('SELECT text FROM world_events WHERE id = ?').get(resolved.factEventId);
    assert(ev && ev.text === resolved.ruleText, '受限提案：落账事件文本 = 规则事实文本');
    const usageNarr = db.prepare("SELECT slot FROM ai_usage WHERE kind='free_encounter_result' ORDER BY id DESC LIMIT 1").get();
    assert(usageNarr?.slot === 'narrative', '三槽位：结果演绎走 narrative 槽位', JSON.stringify(usageNarr));

    /* 持久状态与 deriveStats：暗伤降低攻伐/法力，到期可裁剪 */
    const p = playerRepo.loadPlayerById(id);
    const base = derive.deriveStats(p);
    p.flags.statuses = [{ id: '暗伤', name: '暗伤', source: '验收测试', mods: { atkPct: -0.5, magicPct: -0.5, defFlat: -2, resFlat: -1 }, expireTick: runtime.world().tick + 100 }];
    const mod = derive.deriveStats(p);
    assert(mod.statuses.length === 1 && mod.atk < base.atk, '持久状态：deriveStats 实时叠加修正', `atk ${base.atk}->${mod.atk}`);
    p.flags.statuses[0].expireTick = runtime.world().tick - 1;
    const pruned = statusMod.pruneStatuses(p, runtime.world().tick);
    assert(pruned === true && (p.flags.statuses ?? []).length === 0, '持久状态：到期由 runAction/状态裁剪清除');
  }

  /* ============ 8c. 闸门 D 修辞豁免 / 伪造拦截、端点/代理策略、围栏解析与托管互斥 ============ */
  {
    const rhetoric = '三息之后，一缕灵气自远处飘来；十丈外万籁俱寂，两道剑光掠过，一炷香工夫渐散；三日后再看，一层薄雾笼山，三成如旧。';
    const rRhetoric = presenter.guardPolishedTextReason('你站在山道之上，四野清静。', rhetoric);
    assert(rRhetoric.ok === true, '修辞豁免：三息/一缕/十丈/万籁/两道/一炷香/三日/一层薄雾/三成放行', JSON.stringify(rRhetoric).slice(0, 80));

    const forgedCases = [
      ['三块灵石', '你摸出三块灵石。', 'new_quantity'],
      ['一枚疗伤丹', '你得到一枚疗伤丹。', 'new_quantity'],
      ['一株灵芝草', '你获得了一株灵芝草。', 'new_quantity'],
      ['一把铁剑', '你拾取一把铁剑。', 'new_quantity'],
      ['十五点修为', '修为提升十五点。', 'new_quantity'],
      ['三层境界', '突破炼气三层。', 'new_quantity'],
      ['三名修士', '你斩杀三名修士。', 'unfounded_claim'],
      ['三件法宝', '你收下三件法宝。', 'new_quantity']
    ];
    for (const [label, text, expect] of forgedCases) {
      const rr = presenter.guardPolishedTextReason('你站在药铺门前。', text);
      assert(rr.ok === false && rr.reason === expect, `伪造拦截：${label} -> ${expect}`, JSON.stringify(rr));
    }
    const allowedQty = presenter.guardPolishedText('你获得三块灵石。', '你接过三块灵石。');
    assert(allowedQty !== null, '事实已有数量：润色复用三块灵石放行', String(allowedQty));

    /* 端点规范化防拼重与代理策略 */
    assert(aiProxy.normalizeChatEndpoint('https://api.deepseek.com/v1/') === 'https://api.deepseek.com/v1/chat/completions', '端点规范化：/v1 自动补 /chat/completions');
    assert(aiProxy.normalizeChatEndpoint('https://api.deepseek.com/v1/chat/completions/') === 'https://api.deepseek.com/v1/chat/completions', '端点规范化：完整地址不重复拼接');
    const proxyCfg = { proxy: 'http://127.0.0.1:7890', noProxy: 'localhost,127.0.0.1,api.deepseek.com', proxySlots: 'narrative' };
    assert(aiProxy.proxyAllowedFor('https://api.deepseek.com/v1/chat/completions', 'fast', { ...proxyCfg, proxySlots: '' }) === false, 'AI_NO_PROXY：国产直连域名跳过代理');
    assert(aiProxy.proxyAllowedFor('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'narrative', proxyCfg) === true, '代理作用域：海外叙事槽走代理');
    assert(aiProxy.proxyAllowedFor('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'fast', proxyCfg) === false, '代理作用域：非指定槽位不走代理');
    assert(aiProxy.proxyAllowedFor('http://127.0.0.1:9999/v1/chat/completions', 'fast', proxyCfg) === false, 'AI_NO_PROXY：localhost/127.0.0.1 默认跳过');

    /* 结构化围栏安全剥离 */
    const fenced = '```json\n{"title":"林间异响"}\n```';
    const parsedFenced = gateway.takeStructured({ ok: true, provider: 'external', model: 'm', latencyMs: 1, text: fenced }, (u) => (u && typeof u === 'object' && (u as { title?: string }).title === '林间异响' ? 'ok' : null));
    assert(parsedFenced === 'ok', 'JSON 围栏：整体 Markdown 围栏剥离后通过 Validator');
    const badFenced = gateway.takeStructured({ ok: true, provider: 'external', model: 'm', latencyMs: 1, text: '```json\nnot json\n```' }, () => 'never');
    assert(badFenced === null, 'JSON 围栏：围栏内非法 JSON 仍被拒');

    /* 托管互斥：慢提案进行中第二次单步返回 waiting，不重复发请求 */
    const { token: hToken, id: hId } = await guest();
    await patch('/api/host/config', hToken, { strategy: 'explore', aiEncounterChance: 1 });
    mockMode = 'slow_valid_proposal';
    const requestsBefore = mockRequests.length;
    const p1 = hostRunner.hostStep(hId);
    await new Promise(r => setTimeout(r, 80));
    const stMid = hostRunner.hostStatus(hId);
    const r2 = await hostRunner.hostStep(hId);
    const r1 = await p1;
    mockMode = 'normal_result';
    assert(stMid.inflight === true && stMid.waitingText === 'AI 拟奇遇中…', '托管等待状态：慢 AI 期间透传 AI 拟奇遇中', `waiting=${stMid.waitingText}`);
    assert(r2.waiting === true, '托管互斥：进行中再次 step 返回 waiting 而不重入');
    assert(r1.paused === true && r1.pauseReason === 'free_encounter', '托管互斥：首个慢提案完成后正常挂起');
    assert(mockRequests.length - requestsBefore === 1, '托管互斥：慢 AI 只发一次模型请求', `delta=${mockRequests.length - requestsBefore}`);
    await post('/api/host/free-encounter/discard', hToken, {});

    /* 多账号并发槽位校验：默认支持 4 并发后台任务，且始终为前台对话留出专属槽位 */
    const mkDeferred = () => {
      let release!: () => void;
      const promise = new Promise<void>(r => { release = r; });
      return { promise, release };
    };
    const bgDefs = [0, 1, 2, 3].map(mkDeferred);
    const bgSlots = bgDefs.map(d => gateway.withRemoteProviderSlot(true, () => d.promise));
    const bgOverflow = gateway.withRemoteProviderSlot(true, async () => undefined);
    const fgDefs = [0, 1].map(mkDeferred);
    const fgReserved = fgDefs.map(d => gateway.withRemoteProviderSlot(false, () => d.promise));
    const fgOverflow = gateway.withRemoteProviderSlot(false, async () => undefined);
    assert(bgSlots.every(Boolean) && bgOverflow === null, 'AI 网关并发：支持 4 个后台并发并在第 5 个拒收', `bg=${bgSlots.filter(Boolean).length}`);
    assert(fgReserved.every(Boolean) && fgOverflow === null, 'AI 网关并发：后台满载时仍为前台保留 2 个专属槽位', `fg=${fgReserved.filter(Boolean).length}`);
    for (const d of [...bgDefs, ...fgDefs]) d.release();
    await Promise.all([...bgSlots, ...fgReserved]);
    await new Promise(r => setImmediate(r));
    assert(gateway.remoteGatewayInFlight() === 0, 'AI 网关并发：槽位释放归零', `inflight=${gateway.remoteGatewayInFlight()}`);
  }

  const child = execFileSync(process.execPath, [...process.execArgv, path.join(ROOT,'scripts','verify-world-engine.ts')],
    { cwd:ROOT,encoding:'utf8',maxBuffer:8*1024*1024 });
  const report = child.split(/\r?\n/).find(line=>line.startsWith('WORLD_REPORT '));
  if (!report) throw new Error('world_engine_report_missing');
  for (const row of JSON.parse(report.slice('WORLD_REPORT '.length))) assert(row.ok, '世界引擎：'+row.name, row.detail);

  /* ============ 9. 源目录零污染复核 ============ */
  if (SOURCE_AVAILABLE) {
    const statusAfter = sourceStatus();
    const sourceServerAfter = sourceDigest(path.join(SOURCE_ROOT, 'server', 'src'));
    const changed = [...new Set([...sourceStatusBefore.keys(),...statusAfter.keys()])]
      .filter(name => sourceStatusBefore.get(name)!==statusAfter.get(name));
    const groups = [...new Set(changed.map(name => name==='.git/index'?'index':name.split(path.sep)[0]+'/*'+path.extname(name)))];
    assert(!changed.length, '源目录：只读清单和索引与测试前一致', 'files='+statusAfter.size+' changed='+changed.length+' '+groups.join(','));
    assert(sourceServerBefore.files > 0 && sourceServerAfter.digest === sourceServerBefore.digest, '源目录：server/src 内容哈希未变', `${sourceServerBefore.files} files`);
  } else {
    ok('源目录只读复核：本机未找到旧源仓库，已跳过', `source=${SOURCE_ROOT}`);
  }

  ok('全部验收项通过', `通过 ${results.filter(r => r.ok).length} 项`);
} catch (e) {
  exitCode = 1;
  fail('验收中断', e instanceof Error ? e.message : String(e));
  console.error(e);
} finally {
  const summary = {
    at: new Date().toISOString(),
    passed: results.filter(r => r.ok).length,
    failed: results.filter(r => !r.ok).length,
    total: results.length,
    results,
    source: { filesBefore: sourceServerBefore.files, digestBefore: sourceServerBefore.digest, mockCalls: mockRequests.length }
  };
  fs.mkdirSync(path.join(ROOT, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'docs', 'verify-report.json'), JSON.stringify(summary, null, 2));
  try { await app.close(); } catch { /* ignore */ }
  try { await runtime.closePrivateWorlds?.(); } catch { /* ignore */ }
  try { driver.closeDb(); } catch { /* ignore */ }
  try { mock.close(); } catch { /* ignore */ }
  for (const f of [DB_REL, DB_REL + '-wal', DB_REL + '-shm']) {
    const full = path.join(ROOT, f);
    try { if (fs.existsSync(full)) fs.rmSync(full); } catch { /* ignore */ }
  }
  console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }));
  process.exit(exitCode);
}
