/** 独立临时库验收：故人深化与宿敌成长（合作深交/失约结怨、单步限幅、幂等、行程状态、事务回滚、隐私隔离）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-bonds-' + process.pid + '.db';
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
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const free = await import('../server/src/game/free-encounter.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const narrative = '午后酒肆里茶烟细细，檐角雨水已干。木桌边放着刚拭过的粗瓷碗，掌柜站在柜台后翻看旧账。你走近桌沿，听见窗外街口传来一阵轻缓的驼铃声，随后又慢慢散入长街尽头。屋里一时静了下来，只余温茶轻晃的水影，阳光从木格窗斜洒在桌角。';
gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind !== 'free_encounter_proposal') return { ...reply, text: '茶烟渐散。' };
    const data = JSON.parse(req.view.ruleText);
    const json = {
      schema_version: 2, event_type: 'social', tone: 'warm', title: '酒肆托付', narrative,
      involved_location_id: data.player.loc,
      involved_npcs: [{ kind: 'npc', id: 'wangzhanggui', role: 'target' }],
      choices: [
        { id: 'A', label: '出手相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'relation_delta', magnitude: 'medium', target: 'wangzhanggui' }] },
        { id: 'B', label: '转身离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再插手', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
      ]
    };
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

  // 1) 未登录 401
  check((await call('host/bonds', '', undefined, 'GET')).statusCode === 401, '未登录访问故人与宿敌返回 401');

  const gA = (await call('auth/guest')).json();
  const gB = (await call('auth/guest')).json();
  const a = players.loadPlayerById(gA.player.id)!; a.loc = 'jiushi'; players.savePlayer(a);
  const b = players.loadPlayerById(gB.player.id)!; b.loc = 'jiushi'; players.savePlayer(b);
  w.npc.wangzhanggui.loc = 'jiushi';

  // 2) 单步限幅 + 幂等防重 + 深交晋升自动写修仙纪
  const r1 = bonds.recordBondEvent({ playerId: a.id, npcId: 'wangzhanggui', eventKind: 'coop', delta: 99, reason: '协力护送货箱', idempotencyKey: 'b1' });
  const r1Dup = bonds.recordBondEvent({ playerId: a.id, npcId: 'wangzhanggui', eventKind: 'coop', delta: 99, reason: '协力护送货箱', idempotencyKey: 'b1' });
  check(r1.ok && r1.scoreAfter === 10 && r1.tier === 'close' && r1Dup.duplicate === true && r1Dup.scoreAfter === 10,
    '单步限幅 +10 晋升故人知己且重复提交幂等');
  const r2 = bonds.recordBondEvent({ playerId: a.id, npcId: 'wangzhanggui', eventKind: 'promise_kept', delta: 9, reason: '如期归还信物', idempotencyKey: 'b2' });
  check(r2.ok && r2.scoreAfter === 19 && r2.tier === 'sworn', '再次守约晋升生死之交');
  const allyChron = repo.queryChronicle(a.id, { person: 'wangzhanggui' });
  check(allyChron.entries.some(e => e.event_type === 'bond_ally' && e.title.includes('生死之交')) &&
    repo.maySendLetter(a.id, w.day, 'wangzhanggui') === true,
    '跨入关键档位记入修仙纪且不误污染寄信规则');

  // 3) 乙与王掌柜失约/竞争演变为宿敌死对头 + 跨玩家隔离
  bonds.recordBondEvent({ playerId: b.id, npcId: 'wangzhanggui', eventKind: 'betray', delta: -10, reason: '半途失约', idempotencyKey: 'r1' });
  bonds.recordBondEvent({ playerId: b.id, npcId: 'wangzhanggui', eventKind: 'rival_clash', delta: -8, reason: '争抢稀缺灵草', idempotencyKey: 'r2' });
  const aView = (await call('host/bonds', gA.token, undefined, 'GET')).json();
  const bView = (await call('host/bonds', gB.token, undefined, 'GET')).json();
  check(aView.bonds.length === 1 && aView.bonds[0].bondTier === 'sworn' && aView.bonds[0].score === 19 &&
    bView.bonds.length === 1 && bView.bonds[0].bondTier === 'nemesis' && bView.bonds[0].score === -18 &&
    !JSON.stringify(aView).includes('半途失约'),
    '甲乙与同一名 NPC 可形成截然不同的挚友/宿敌关系且互相隔离');

  // 4) NPC 真实行程同步（移动/离场/死亡）
  w.npc.wangzhanggui.loc = 'zhenzhong';
  const movedView = bonds.listNpcBonds(a.id)[0]!;
  check(!movedView.isHere && movedView.locName === '镇中心', 'NPC 移动后羁绊视图同步反映真实位置');
  w.npc.wangzhanggui.loc = 'jiushi';

  // 5) 奇遇 settlement relation_delta 联动 npc_bond_ledger + 数据库失败原子回滚
  const roll = await free.requestFreeProposal(a.id);
  check(roll.ok && !!roll.event_id, '酒肆奇遇 V2 提案成功', JSON.stringify(roll));
  const scoreBefore = bonds.listNpcBonds(a.id)[0]!.score;
  db.exec("CREATE TEMP TRIGGER fail_bond BEFORE INSERT ON npc_bond_ledger BEGIN SELECT RAISE(ABORT,'bond_abort'); END");
  const broken = await free.resolveFreeEncounter(a.id, 'A', roll.event_id);
  db.exec('DROP TRIGGER fail_bond');
  check(!broken.ok && bonds.listNpcBonds(a.id)[0]!.score === scoreBefore && !!free.getPendingFreeEncounter(a.id),
    '羁绊台账写入失败时交情与待决卡完整原子回滚', JSON.stringify({ rollOk: roll.ok, broken, scoreBefore, scoreAfter: bonds.listNpcBonds(a.id)[0]!.score }));
  const okSettle = await free.resolveFreeEncounter(a.id, 'A', roll.event_id);
  const afterHistory = bonds.listNpcBonds(a.id)[0]!.history;
  check(okSettle.ok && afterHistory.some(h => h.reason.includes('酒肆托付') && h.factEventId === okSettle.factEventId),
    '奇遇 relation_delta 结算同步写入可追溯羁绊台账');

  // 6) 重开临时库后羁绊与历史台账完整保留
  driver.closeDb();
  const reloaded = bonds.listNpcBonds(b.id)[0]!;
  check(reloaded.bondTier === 'nemesis' && reloaded.history.length === 2, '重开临时库后宿敌档位与历史台账完整保留');

  console.log(`BONDS_REPORT PASSED ${results.length}/${results.length}`);
} finally {
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(root, file + suffix), { force: true });
}
