/** 独立临时库专项验收：NPC 快捷交互（赠礼、点到为止切磋、商铺货单、大模型随机 NPC 互动事件与规则兜底）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-npc-interaction-' + process.pid + '.db';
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
const store = await import('../server/src/domain/store.ts');
const free = await import('../server/src/game/free-encounter.ts');
const { listNpcBonds } = await import('../server/src/game/npc-bonds.ts');
const { REALM_TOKEN } = await import('../server/src/domain/data/secret-realms.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let lastSnapshot: Record<string, unknown> | null = null;
let mockMode: 'good' | 'bad_missing_npc' = 'good';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'free_encounter_proposal') {
      const snap = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastSnapshot = snap;
      const focus = snap.interaction_focus as { npc_id?: string; npc_name?: string } | undefined;
      const loc = String((snap.player as Record<string, unknown>).loc);
      const npcId = focus?.npc_id ?? 'chenyaoshi';
      const npcName = focus?.npc_name ?? '陈药师';
      if (mockMode === 'bad_missing_npc') {
        // 刻意不把焦点人物放进 involved_npcs，检验防跑偏兜底
        const bad = {
          schema_version: 2, event_type: 'social', tone: 'warm', title: '药铺闲谈',
          narrative: '药铺里药香氤氲，药柜木纹温润，窗外微风吹过青石街道，店内安安静静，柜台上的铜秤微微晃动，你驻足打量四周陈设。',
          involved_location_id: loc, involved_npcs: [],
          choices: [
            { id: 'A', label: '静候片刻', intent_tag: 'observe', risk_level: 'low', cost_hint: '稍作停顿', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
            { id: 'B', label: '转身离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再多留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
          ]
        };
        return { ...reply, json: bad, text: JSON.stringify(bad) };
      }
      const good = {
        schema_version: 2, event_type: 'social', tone: 'warm',
        title: `与${npcName}辨药论方`,
        narrative: `回春药铺内药香温润，${npcName}正把晒好的干草摊在竹筛上细细挑拣。见你走近，${npcName}抬眼含笑，顺手递来一味色泽微青的旧草，低声问你可辨得出这株药草的来处与性味。`,
        involved_location_id: loc,
        involved_npcs: [{ kind: 'npc', id: npcId, role: 'source' }],
        choices: [
          {
            id: 'A', label: '细辨药性并协助分拣', intent_tag: 'talk', risk_level: 'low',
            cost_hint: '耗费些许心神，可深交并悟道', check_req: { attr: 'insight', dc: 5 },
            effects: [
              { type: 'relation_delta', magnitude: 'medium', target: npcId },
              { type: 'cult_gain', magnitude: 'small' }
            ]
          },
          {
            id: 'B', label: '谦逊请教药理要诀', intent_tag: 'observe', risk_level: 'low',
            cost_hint: '稳妥周全，略增印象', check_req: null,
            effects: [{ type: 'relation_delta', magnitude: 'small', target: npcId }]
          },
          {
            id: 'C', label: '拱手辞别改日再访', intent_tag: 'avoid', risk_level: 'low',
            cost_hint: '不作停留', check_req: null,
            effects: [{ type: 'retreat', magnitude: 'small' }]
          }
        ]
      };
      return { ...reply, json: good, text: JSON.stringify(good) };
    }
    return { ...reply, text: '药香萦绕，二人相谈甚欢。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  const w = runtime.world();
  w.hour = 10;

  const g = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const token = g.token, pid = g.player.id;

  const p = players.loadPlayerById(pid)!;
  p.loc = 'yaopu';
  p.stones = 100;
  store.addItem(p, '灵芝草', 2);
  store.addItem(p, '干粮', 2);
  store.addItem(p, REALM_TOKEN, 1);
  players.savePlayer(p);
  w.npc.chenyaoshi!.loc = 'yaopu';
  w.npc.chenyaoshi!.departed = false;

  // 1) 查询陈药师快捷交互面板视图
  const actRes = await app.inject({ method: 'GET', url: '/api/host/npc/chenyaoshi/actions', headers: { 'x-token': token } });
  const actJson = actRes.json() as {
    ok: boolean;
    view: {
      shop: { hasShop: boolean; goods: Array<{ name: string }> };
      gift: { canGift: boolean; items: Array<{ name: string; preferred: boolean }> };
      spar: { canSpar: boolean };
      aiEvent: { canTrigger: boolean };
      party: { recruitable: boolean; roleLabel: string };
    };
  };
  check(actRes.statusCode === 200 && actJson.ok, 'GET /api/host/npc/chenyaoshi/actions 返回成功');
  check(
    actJson.view.shop.hasShop && actJson.view.shop.goods.some(x => x.name === '疗伤丹') && actJson.view.party.recruitable && actJson.view.party.roleLabel === '补给',
    '正确透出商铺货单与同行小队补给职能'
  );
  check(
    actJson.view.gift.items.some(i => i.name === '灵芝草' && i.preferred)
      && actJson.view.gift.items.some(i => i.name === '干粮' && !i.preferred)
      && !actJson.view.gift.items.some(i => i.name === REALM_TOKEN),
    '赠礼列表准确标出投其所好（灵芝草）并排除关键令牌（秘境令）'
  );

  // 1b) NPC 离场瞬间点击快捷交互卡：纯读接口返回 HTTP 200 + ok:false + unavailable:true（避免前端刷 400 红错）
  const awayRes = await app.inject({ method: 'GET', url: '/api/host/npc/wangzhanggui/actions', headers: { 'x-token': token } });
  const awayJson = awayRes.json() as { ok: boolean; error?: string; unavailable?: boolean; message?: string };
  check(
    awayRes.statusCode === 200 && awayJson.ok === false && awayJson.error === 'npc_not_here' && awayJson.unavailable === true && !!awayJson.message,
    'NPC 不在当前地点时 GET /actions 温和返回 200 unavailable（非 400）'
  );

  // 2) 赠礼（投其所好 + 普通 + 不可赠拦截 + 每日上限 2 次）
  const badGift = await app.inject({
    method: 'POST', url: '/api/host/npc/chenyaoshi/gift',
    headers: { 'x-token': token }, payload: { itemName: REALM_TOKEN }
  });
  check(badGift.statusCode === 400, '不可赠予的关键凭证被服务端拒绝 400');

  const g1 = await app.inject({
    method: 'POST', url: '/api/host/npc/chenyaoshi/gift',
    headers: { 'x-token': token }, payload: { itemName: '灵芝草' }
  });
  const g1Json = g1.json() as { ok: boolean; delta: number; trustDelta: number; preferred: boolean; scoreAfter: number; trustAfter: number };
  check(
    g1.statusCode === 200 && g1Json.ok && g1Json.preferred && g1Json.delta >= 4 && g1Json.trustDelta === 2
      && store.itemCount(players.loadPlayerById(pid)!, '灵芝草') === 1,
    '赠予投其所好物品扣除 1 份并获得更高交情与信任加成',
    `delta=+${g1Json.delta}, trust=+${g1Json.trustDelta}`
  );

  const g2 = await app.inject({
    method: 'POST', url: '/api/host/npc/chenyaoshi/gift',
    headers: { 'x-token': token }, payload: { itemName: '干粮' }
  });
  check(g2.statusCode === 200 && (g2.json() as { ok: boolean }).ok, '同日第二次赠礼成功');

  const g3 = await app.inject({
    method: 'POST', url: '/api/host/npc/chenyaoshi/gift',
    headers: { 'x-token': token }, payload: { itemName: '干粮' }
  });
  check(g3.statusCode === 400 && (g3.json() as { error: string }).error === 'gift_limit_today', '同日第三次赠礼被每日上限拦截 gift_limit_today');

  // 赠礼后好感与信任已满足组队入队门槛（score >= 4 && trust >= 2）
  const bondsAfterGift = listNpcBonds(pid);
  check(bondsAfterGift.some(b => b.npcId === 'chenyaoshi' && b.score >= 6), '赠礼同步写入 npc_bond_ledger 与 world_npcs.relation');
  check((w.npc.chenyaoshi!.memory?.length ?? 0) >= 1, '赠礼同步沉淀至陈药师长期记忆');

  // 3) 点到为止切磋（不致死 + 修为增长 + 每日一次防刷）
  const cultBefore = players.loadPlayerById(pid)!.cult;
  const sp1 = await app.inject({ method: 'POST', url: '/api/host/npc/chenyaoshi/spar', headers: { 'x-token': token }, payload: {} });
  const sp1Json = sp1.json() as { ok: boolean; cultGain: number; delta: number };
  check(
    sp1.statusCode === 200 && sp1Json.ok && players.loadPlayerById(pid)!.hp >= 1 && players.loadPlayerById(pid)!.cult > cultBefore,
    '点到为止切磋成功、不致死且获得修为与交情成长',
    `cult=+${sp1Json.cultGain}, delta=+${sp1Json.delta}`
  );
  const sp2 = await app.inject({ method: 'POST', url: '/api/host/npc/chenyaoshi/spar', headers: { 'x-token': token }, payload: {} });
  check(sp2.statusCode === 400 && (sp2.json() as { error: string }).error === 'spar_limit_today', '同日重复切磋被拦截 spar_limit_today');

  // 4) 大模型自动生成围绕陈药师的专属随机互动事件
  const ev1 = await app.inject({ method: 'POST', url: '/api/host/npc/chenyaoshi/event', headers: { 'x-token': token }, payload: {} });
  const ev1Json = ev1.json() as { ok: boolean; source: string; event_id: string; proposal: { title: string; involved_npcs: Array<{ kind: string; id?: string }> } };
  check(
    ev1.statusCode === 200 && ev1Json.ok && ev1Json.source === 'ai'
      && (lastSnapshot?.interaction_focus as { npc_id?: string } | undefined)?.npc_id === 'chenyaoshi'
      && ev1Json.proposal.involved_npcs.some(n => n.kind === 'npc' && n.id === 'chenyaoshi'),
    '大模型成功生成聚焦陈药师的专属随机互动事件，且快照注入 interaction_focus'
  );

  // 结算该随机互动事件（选择 A）
  const res1 = await app.inject({
    method: 'POST', url: '/api/free-encounter/resolve',
    headers: { 'x-token': token },
    payload: { choiceId: 'A', event_id: ev1Json.event_id }
  });
  check(res1.statusCode === 200 && (res1.json() as { ok: boolean }).ok, '玩家拍板结算 AI 人物互动事件成功');

  // 冷却门禁测试
  const evCd = await app.inject({ method: 'POST', url: '/api/host/npc/chenyaoshi/event', headers: { 'x-token': token }, payload: {} });
  check(evCd.statusCode === 400 && (evCd.json() as { error: string }).error === 'cooldown', '连续触发 NPC 随机互动事件受冷却保护');

  // 5) AI 跑偏/拒收时无缝降级规则专属互动事件
  free.resetNpcInteractEventCooldownForTests();
  mockMode = 'bad_missing_npc';
  const evFallback = await app.inject({ method: 'POST', url: '/api/host/npc/chenyaoshi/event', headers: { 'x-token': token }, payload: {} });
  const fbJson = evFallback.json() as { ok: boolean; source: string; proposal: { involved_npcs: Array<{ kind: string; id?: string }> } };
  check(
    evFallback.statusCode === 200 && fbJson.ok && fbJson.source === 'rule'
      && fbJson.proposal.involved_npcs.some(n => n.kind === 'npc' && n.id === 'chenyaoshi'),
    '大模型遗漏焦点人物被拒收后无缝降级为规则专属人物互动事件'
  );
  free.discardFreeEncounter(pid);

  // 6) 冷重启持久化验证
  await app.close();
  app = undefined;
  driver.closeDb();
  driver.migrate();
  const bondsReloaded = listNpcBonds(pid);
  check(bondsReloaded.some(b => b.npcId === 'chenyaoshi' && b.score >= 8), '冷重启后赠礼/切磋/互动事件累积的交情与台账完整保留');

  console.log(`\nALL ${passed}/${passed} npc-interaction checks PASSED.`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
}
