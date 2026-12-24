/** 独立临时库验收：活世界 NPC 三合一升级（默认活世界开关、永不枯竭随机生活引擎、奇遇人物落户为世界活人、夜半敲门与重载持久）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-living-world-' + process.pid + '.db';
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
const free = await import('../server/src/game/free-encounter.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const letters = await import('../server/src/game/personal-letter.ts');
const { newWorld } = await import('../server/src/domain/store.ts');
const { transientCount } = await import('../server/src/domain/npc-lifecycle.ts');
const { tickNpcRandomLife, RANDOM_LIFE_RUMOR_HOUR, tickNpcRandomLifeRumor } = await import('../server/src/domain/npc-random-life.ts');
const { encounterNpcIdOf } = await import('../server/src/game/encounter-npc-materializer.ts');
const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

type ProposalBuilder = (loc: string) => Record<string, unknown>;
let nextProposal: ProposalBuilder | null = null;
const narrative = '青石官道旁古槐荫蔽，风过树梢发出沙沙轻响。路边石凳上歇着一位风尘仆仆的过客，腰间悬着旧玉佩与青布囊，正抬头打量着往来行人。远处镇口炊烟袅袅升起，道旁草叶上还沾着未散尽的晨露，空气里透着几分草木清气。';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '山风掠过青石道，一切归于平静。' };
    const data = JSON.parse(req.view.ruleText);
    const json = nextProposal ? nextProposal(data.player.loc) : {
      schema_version: 2, event_type: 'social', tone: 'warm', title: '道旁偶遇', narrative,
      involved_location_id: data.player.loc,
      involved_npcs: [{ kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source', name: '许行舟' }],
      choices: [
        { id: 'A', label: '出手相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
        { id: 'B', label: '拱手离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再多言', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
      ]
    };
    return { ...reply, json, text: JSON.stringify(json) };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) newWorld() 不预置装配开关（保持纯领域 parity 安全）
  const bare = newWorld(12345);
  check(bare.npcRandomLife === undefined && bare.npcSpawn === undefined && bare.worldEvolution === undefined,
    'newWorld() 保持纯净，不预置活世界装配开关');

  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const db = driver.getDb();
  const w = runtime.world();

  // 2) 默认装配开启全部活世界开关
  check(
    w.npcSpawn === true && w.npcDailyLifeEnabled === true && w.npcSocialExchangeEnabled === true
      && w.worldEvolution === true && w.situationOn === true && w.npcRandomLife === true
      && w.npcSchedule === true && w.npcFortune === true,
    '默认装配已全面开启活世界与 NPC 随机生活开关'
  );

  // 3) 连续世界演化：生面孔路人自动生成 + NPC 随机生活态持续运转 + 双人互动推进 ties
  let sawActivities = 0;
  let sawRumor = false;
  let peakTransients = 0;
  for (let i = 0; i < 64; i++) {
    runtime.evolveWorldOnce();
    peakTransients = Math.max(peakTransients, transientCount(w));
    if (w.hour === RANDOM_LIFE_RUMOR_HOUR) {
      const rumorEvents: import('../server/src/domain/types.ts').GameEvent[] = [];
      const who = tickNpcRandomLifeRumor({ world: w }, rumorEvents);
      if (who && rumorEvents.length === 1 && rumorEvents[0]!.audience === 'world') sawRumor = true;
    }
    if (i >= 15 && peakTransients > 0 && sawRumor) break;
  }
  for (const id of Object.keys(w.npc)) {
    if (typeof w.npc[id]?.activity === 'string' && w.npc[id]!.activity!.trim().length > 0) sawActivities++;
  }
  check(sawActivities >= 3, '多轮演化后多名 NPC 持续拥有随机生活态', `active=${sawActivities}`);
  check(peakTransients > 0, '世界时钟自动长出生面孔流动路人', `peakTransient=${peakTransients}`);
  check(sawRumor, '午时稳定产出随机生活世界级风闻');

  // 关闭开关时随机生活为纯 no-op
  const offWorld = newWorld(42);
  const offEvents: import('../server/src/domain/types.ts').GameEvent[] = [];
  const offTouched = tickNpcRandomLife({ world: offWorld }, offEvents);
  check(offTouched.length === 0 && offEvents.length === 0, 'npcRandomLife 关闭时随机生活引擎为纯 no-op');

  const call = async (url: string, token = '', payload?: Record<string, unknown>, method: 'GET' | 'POST' = 'POST') =>
    app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload });

  const g = (await call('auth/guest')).json();
  const p = players.loadPlayerById(g.player.id)!;
  p.loc = 'jiushi';
  players.savePlayer(p);

  // 4) 快照透出 NPC 随机生活态与夜半敲门（doors）
  w.hour = 6;
  w.npc.wangzhanggui.loc = 'jiushi';
  w.npc.wangzhanggui.activity = '泡了壶粗茶，趁闲歇口气';
  const daySnap = runtime.buildSnapshot(players.loadPlayerById(p.id)!);
  const clerkDay = daySnap.npcs.find(n => n.id === 'wangzhanggui');
  check(!!clerkDay && (!!clerkDay.dailyActivity || clerkDay.activity === '泡了壶粗茶，趁闲歇口气'),
    '白日场景快照向前端透出在场 NPC 的实时活计');

  w.hour = 0; // 子时入夜
  const nightSnap = runtime.buildSnapshot(players.loadPlayerById(p.id)!);
  check(nightSnap.doors.some(d => d.npcId === 'wangzhanggui' && d.label === '敲门'),
    '夜半时辰快照返回 doors 敲门提示');
  w.hour = 6;

  // 5) 奇遇人物落户：抽身离开 / 幼兽不落户
  const p2 = players.loadPlayerById(p.id)!;
  p2.loc = 'guandao';
  players.savePlayer(p2);

  nextProposal = (loc) => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '道旁偶遇', narrative,
    involved_location_id: loc,
    involved_npcs: [{ kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source', name: '许行舟' }],
    choices: [
      { id: 'A', label: '出手相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '拱手离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再多言', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const encId = encounterNpcIdOf('wandering_cultivator', '许行舟');
  const rAvoidProp = await free.requestFreeProposal(p.id);
  const rAvoid = await free.resolveFreeEncounter(p.id, 'B', rAvoidProp.event_id);
  check(rAvoid.ok && !w.npc[encId], '抽身离开不会把临时奇遇人物落户到世界');

  // 幼兽不落户
  nextProposal = (loc) => ({
    schema_version: 2, event_type: 'chance', tone: 'warm', title: '林边幼兽', narrative,
    involved_location_id: loc,
    involved_npcs: [{ kind: 'archetype', archetype_id: 'beast_cub', role: 'source', name: '阿团' }],
    choices: [
      { id: 'A', label: '喂些干粮', intent_tag: 'help', risk_level: 'low', cost_hint: '顺手相助', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '悄悄退开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不惊动它', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const cubId = encounterNpcIdOf('beast_cub', '阿团');
  const rCubProp = await free.requestFreeProposal(p.id);
  const rCub = await free.resolveFreeEncounter(p.id, 'A', rCubProp.event_id);
  check(rCub.ok && !w.npc[cubId], '非人型原型（幼兽）不注册为可对话世界 NPC');

  // 6) 事务回滚保护：末尾失败时绝不污染世界与数据库
  nextProposal = (loc) => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '散修托付', narrative,
    involved_location_id: loc,
    involved_npcs: [{ kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source', name: '许行舟' }],
    choices: [
      { id: 'A', label: '出手相助', intent_tag: 'help', risk_level: 'low', cost_hint: '顺手帮一把', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '拱手离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不插手', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const rFailProp = await free.requestFreeProposal(p.id);
  db.exec("CREATE TEMP TRIGGER fail_mat BEFORE INSERT ON player_chronicle BEGIN SELECT RAISE(ABORT,'mat_abort'); END");
  const rFail = await free.resolveFreeEncounter(p.id, 'A', rFailProp.event_id);
  db.exec('DROP TRIGGER fail_mat');
  const dbNpcAfterFail = db.prepare('SELECT id FROM world_npcs WHERE id=?').get(encId);
  check(!rFail.ok && !w.npc[encId] && !w.npcDefs?.[encId] && !dbNpcAfterFail,
    '结算事务失败时奇遇活人落户在内存与 SQLite 均完整回滚');

  // 7) 正常结缘落户为世界活人：可对话、进故人与宿敌、支持同人复遇叠加不重造
  const rMat = await free.resolveFreeEncounter(p.id, 'A', rFailProp.event_id);
  const matDef = npcDefOf(w, encId);
  const bondList = bonds.listNpcBonds(p.id);
  const matBond = bondList.find(b => b.npcId === encId);
  check(
    rMat.ok && !!w.npc[encId] && w.npc[encId]!.persistence === 'persistent'
      && !!w.npcDefs?.[encId] && matDef?.name === '许行舟' && matDef?.roam === true
      && matDef?.currentOccupation === '游方散修' && !w.npc['wandering_cultivator']
      && !!matBond && matBond.score === 4 && matBond.isHere === true,
    '奇遇出手相助后人物落户为持久活人，进入故人与宿敌且不污染原型 ID'
  );

  // 直接对话此活人 + 自由追问「在忙什么」结合真实随机生活态作答（不回落「这事我不清楚」）
  const talkRes = await call('action', g.token, { type: 'talk', id: encId });
  check(talkRes.statusCode === 200 && JSON.stringify(talkRes.json()).includes('许行舟'),
    '奇遇落户活人可直接在当前场景对话');

  const askBusyRes = await call('action', g.token, { type: 'talk', id: encId, text: '道友近来在此地忙些什么？' });
  const askBusyBody = JSON.stringify(askBusyRes.json());
  check(askBusyRes.statusCode === 200 && askBusyBody.includes('落脚调息') && !askBusyBody.includes('这事我不清楚'),
    '追问奇遇落户活人「在忙什么」结合其当下真实 activity 自然作答');

  const { randomLifeReplyFor } = await import('../server/src/domain/npc-random-life.ts');
  check(randomLifeReplyFor(w, players.loadPlayerById(p.id)!, encId, '我要买疗伤丹') === undefined,
    '买卖等功能性语句绝不被随机生活寒暄抢占');

  // 再次偶遇同一人物：不重造分身，叠加交情
  const scoreBeforeSecond = bonds.listNpcBonds(p.id).find(b => b.npcId === encId)?.score ?? 0;
  const rSecondProp = await free.requestFreeProposal(p.id);
  const rSecond = await free.resolveFreeEncounter(p.id, 'A', rSecondProp.event_id);
  const bondAfterSecond = bonds.listNpcBonds(p.id).find(b => b.npcId === encId);
  check(rSecond.ok && bondAfterSecond?.score === scoreBeforeSecond + 4,
    '再次偶遇同一奇遇人物复用原活人并叠加交情');

  // 8) 异地收信与重启重载持久性
  const movedP = players.loadPlayerById(p.id)!;
  movedP.loc = w.npc[encId]!.loc === 'zhenzhong' ? 'jiushi' : 'zhenzhong';
  players.savePlayer(movedP);
  w.day += 5;
  letters.deliverLetter(players.loadPlayerById(p.id)!, w);
  const mailRow = db.prepare("SELECT sender_id, title FROM player_chronicle WHERE player_id=? AND kind='letter' AND sender_id=?")
    .get(p.id, encId) as { sender_id?: string; title?: string } | undefined;
  const chrono = repo.queryChronicle(p.id, { kind: 'letter' });
  check(mailRow?.sender_id === encId && mailRow?.title === '许行舟的来信'
    && chrono.entries.some(e => e.personName === '许行舟'),
    '奇遇落户活人在异地能向玩家寄来私人书信，且传记正确显示其姓名');

  // 模拟重启 bootstrap() 重新从 SQLite 载入
  runtime.bootstrap();
  const wReloaded = runtime.world();
  const reloadedDef = npcDefOf(wReloaded, encId);
  check(
    !!wReloaded.npc[encId] && wReloaded.npc[encId]!.persistence === 'persistent'
      && reloadedDef?.name === '许行舟' && reloadedDef?.currentOccupation === '游方散修'
      && reloadedDef?.roam === true,
    '服务重启重载后奇遇落户活人完整保留身份、职业、游走属性与关系'
  );

  console.log(`\nALL PASSED (${results.length}/${results.length})`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const sfx of ['', '-wal', '-shm']) {
    const target = path.join(root, file + sfx);
    if (fs.existsSync(target)) fs.rmSync(target, { force: true });
  }
}
