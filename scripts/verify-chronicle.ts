/** 独立临时库验收：修仙纪 / 人生传记多维筛选、权限隔离、事实追溯与放弃/过期留档（零网络）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-chronicle-' + process.pid + '.db';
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
const scarce = await import('../server/src/game/scarce-resources.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const sample = (loc: string, npcId?: string) => ({
  schema_version: 2,
  event_type: 'social',
  tone: 'warm',
  title: '酒肆闲谈',
  narrative: '午后酒肆里茶香袅袅，窗外檐角挂着未干的雨珠。木柜台边摆着两只刚擦亮的粗瓷碗，伙计在门边收起湿布。你靠着桌沿坐下，听见外头石板路上传来一阵轻快的脚步声，随后又慢慢远去。屋里一时静了下来，只剩壶嘴里细细的白气缓缓升起，把窗纸映得微暖。',
  involved_location_id: loc,
  involved_npcs: npcId ? [{ kind: 'npc', id: npcId, role: 'witness' }] : [],
  choices: [
    { id: 'A', label: '坐下浅谈', intent_tag: 'talk', risk_level: 'low', cost_hint: '耗费少许工夫', check_req: null, effects: [{ type: 'stones_gain', magnitude: 'small' }] },
    { id: 'B', label: '起身告辞', intent_tag: 'avoid', risk_level: 'low', cost_hint: '错过交谈', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
  ]
});

let currentNpc: string | undefined;
gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '茶烟渐散。' };
    const data = JSON.parse(req.view.ruleText);
    const json = sample(data.player.loc, currentNpc);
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

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  async function guest(name: string, loc = 'jiushi') {
    const g = (await call('auth/guest')).json();
    const p = players.loadPlayerById(g.player.id)!;
    p.name = name; p.loc = loc; players.savePlayer(p);
    return { id: p.id, token: g.token as string };
  }

  // 1) 未登录 401
  check((await call('host/chronicle', '', undefined, 'GET')).statusCode === 401, '未登录访问传记接口返回 401');

  const a = await guest('甲修', 'jiushi');
  const b = await guest('乙修', 'jiushi');
  w.npc.wangzhanggui.loc = 'jiushi';
  w.day = 2; w.tick = 12;

  // 2) 未拆信 + 秘密事实隔离
  const mailFact = appendEventsWithIds(w, [{ t: 'sys', actor: a.id, loc: 'zhenzhong', audience: 'self', memo: true, text: '保密信件事实正文' }]).ids[0]!;
  repo.rememberEntry(a.id, {
    id: 'mail_test_1', tick: w.tick, day: 2, title: '王掌柜的来信',
    body: '见字如晤，秘密信件内容。', factId: mailFact, sender: 'wangzhanggui'
  });
  const sealedList = (await call('host/chronicle?kind=letter', a.token, undefined, 'GET')).json();
  check(sealedList.ok && sealedList.entries.length === 1 && sealedList.entries[0].body === null && sealedList.entries[0].personId === 'wangzhanggui',
    '未拆信在传记列表中不泄露正文且保留人物归类');
  const sealedTrace = (await call('host/chronicle/mail_test_1/fact', a.token, undefined, 'GET')).json();
  check(sealedTrace.ok && sealedTrace.sealed === true && sealedTrace.fact === null && !JSON.stringify(sealedTrace).includes('秘密信件'),
    '未拆信追溯接口不泄露正文与原事件内容');

  // 3) 跨角色越权拦截
  const cross = await call('host/chronicle/mail_test_1/fact', b.token, undefined, 'GET');
  check(cross.statusCode === 404, '他人越权追溯传记事实被 404 拦截');

  // 4) 拆信 + 重逢（subjectId 不污染 sender_id 寄信规则）
  await call('host/letter/open', a.token, { id: 'mail_test_1' });
  w.day = 3; w.tick = 24;
  const reunionFact = appendEventsWithIds(w, [{ t: 'sys', actor: a.id, loc: 'jiushi', audience: 'self', memo: true, causeEventId: mailFact, text: '王掌柜与你重逢，提起旧信。' }]).ids[0]!;
  repo.rememberEntry(a.id, {
    id: 'reunion_mail_test_1', tick: w.tick, day: 3, title: '重逢 · 王掌柜',
    body: '王掌柜与你重逢，提起旧信。', eventType: 'reunion', subjectId: 'wangzhanggui', factId: reunionFact
  });
  check(repo.maySendLetter(a.id, 4) === true && repo.maySendLetter(a.id, 4, 'wangzhanggui') === false,
    'reunion 的 subject_id 不误污染 sender_id 寄信规则');
  const wangTrace = (await call('host/chronicle/reunion_mail_test_1/fact', a.token, undefined, 'GET')).json();
  check(wangTrace.ok && !wangTrace.sealed && wangTrace.fact?.id === reunionFact && wangTrace.fact?.causeEventId === mailFact && wangTrace.fact?.locName === '悦来酒肆',
    '已拆信与重逢可准确追溯到权威事实与因果编号');

  // 5) 主动放弃奇遇 → 记入 missed/discarded；NPC 离场导致过期 → 记入 missed/expired
  w.day = 4; w.tick = 36;
  currentNpc = 'wangzhanggui';
  const r1 = await free.requestFreeProposal(a.id);
  check(r1.ok && r1.event_id, '生成含在场真实 NPC 的 V2 奇遇');
  const discRes = (await call('host/free-encounter/discard', a.token, { event_id: r1.event_id })).json();
  check(discRes.ok === true, '主动放弃奇遇成功');
  const r2 = await free.requestFreeProposal(a.id);
  w.npc.wangzhanggui.loc = 'zhenzhong';
  const released = free.releaseInvalidProposal(players.loadPlayerById(a.id)!);
  check(r2.ok && released === true, 'NPC 离场后失效卡自动释放');
  w.npc.wangzhanggui.loc = 'jiushi';

  // 6) 含真实 NPC 的正常抉择 + 稀缺资源竞争结果
  w.day = 5; w.tick = 48;
  const r3 = await free.requestFreeProposal(a.id);
  await free.resolveFreeEncounter(a.id, 'A', r3.event_id);
  scarce.openScarceResource({
    resourceId: 'sc_bio_test', title: '酒肆 · 残局棋谱', kind: 'relic', mode: 'instant',
    loc: 'jiushi', reward: { reason: '传记测试', stones: 5 }, fallbackLoc: 'zhenzhong', fallbackHint: '回镇另寻。', ttlTicks: 10
  });
  scarce.bidScarceResource(b.id, 'sc_bio_test');
  scarce.bidScarceResource(a.id, 'sc_bio_test');

  // 7) 校验多维筛选与 facet 计数准确
  const all = (await call('host/chronicle', a.token, undefined, 'GET')).json();
  const byWang = (await call('host/chronicle?person=wangzhanggui', a.token, undefined, 'GET')).json();
  const byMissed = (await call('host/chronicle?kind=missed', a.token, undefined, 'GET')).json();
  const byPeriod = (await call('host/chronicle?fromDay=3&toDay=4', a.token, undefined, 'GET')).json();
  const byDecision = (await call('host/chronicle?kind=decision', a.token, undefined, 'GET')).json();
  check(all.facets.counts.letter === 1 && all.facets.counts.reunion === 1 && all.facets.counts.decision === 1 && all.facets.counts.missed === 2,
    '传记类型计数准确', JSON.stringify(all.facets.counts));
  check(byWang.entries.length === 5 && byWang.facets.people.some((p: { id: string; count: number }) => p.id === 'wangzhanggui' && p.count === 5),
    '按人物筛选同时覆盖书信、重逢、抉择、放弃与散去', `count=${byWang.entries.length}`);
  check(byMissed.entries.every((e: { event_type: string }) => ['discarded', 'expired', 'scarce_loss'].includes(e.event_type)),
    '错过与放弃筛选只返回 discarded/expired/scarce_loss');
  check(byPeriod.entries.every((e: { day: number }) => e.day >= 3 && e.day <= 4) && byPeriod.entries.length === 3,
    '按世界日时期筛选准确', `count=${byPeriod.entries.length}`);
  check(byDecision.entries.length === 1 && byDecision.entries[0].personId === 'wangzhanggui',
    '正常抉择筛选不包含重逢/放弃/散去');

  // 8) recentDecisions 不被 reunion / discarded / expired 污染
  const recent = repo.recentDecisions(a.id) as Array<{ event_type: string }>;
  check(recent.length === 1 && recent[0]!.event_type === 'social',
    'recentDecisions 不被非奇遇传记记录污染', JSON.stringify(recent));

  // 9) 旧数据兼容（subject_id 为 NULL 时仍回退 sender_id）+ 事实隐私边界
  const foreignFact = appendEventsWithIds(w, [{ t: 'sys', actor: b.id, loc: 'jiushi', audience: 'self', text: '乙修绝密事件' }]).ids[0]!;
  db.prepare(`INSERT INTO player_chronicle (player_id,entry_id,kind,tick,day,title,body,fact_id,sender_id,subject_id,event_type,opened)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(a.id, 'legacy_null_subject', 'letter', 1, 1, '旧信', '旧正文', foreignFact, 'chenyaoshi', null, null, 1);
  const chen = (await call('host/chronicle?person=chenyaoshi', a.token, undefined, 'GET')).json();
  const foreignTrace = (await call('host/chronicle/legacy_null_subject/fact', a.token, undefined, 'GET')).json();
  check(chen.entries.length === 1 && foreignTrace.ok && foreignTrace.fact === null && !JSON.stringify(foreignTrace).includes('绝密事件'),
    '旧数据 NULL subject_id 回退 sender_id，且不泄露他人私有 world_events');

  // 10) 重开临时库持久化一致
  driver.closeDb();
  const reloaded = repo.queryChronicle(a.id, { person: 'wangzhanggui' });
  check(reloaded.entries.length === 5, '重开临时库后多维传记查询一致');

  console.log(`CHRONICLE_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  host.hostResetForTests();
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
