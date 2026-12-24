/** 独立临时库专项验收：阶段三 · 小镇随机风貌与时局（3 日周期共享 + 世界变量加权 + 防幻觉 + 奇遇/对话/托管/结算反哺）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-town-gazette-' + process.pid + '.db';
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
const slots = await import('../server/src/game/ai-slots.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const townDomain = await import('../server/src/domain/town-gazette.ts');
const townSvc = await import('../server/src/game/town-gazette-service.ts');
const free = await import('../server/src/game/free-encounter.ts');
const dialogueCtx = await import('../server/src/game/dialogue-context.ts');
const daily = await import('../server/src/game/host-daily-ai.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let gazetteAiCalls = 0;
let nextGazetteReply: (() => unknown) | null = null;
let lastEncounterSnap: Record<string, unknown> | null = null;
const narrative = '青石铺就的老街晨雾未散，两旁铺面陆续卸下门板。茶棚外炉火初旺，几名早起行脚的过客正低声交谈，街角枯井旁石阶微润，空气里混着淡淡药香与炊烟气息。';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'town_gazette') {
      gazetteAiCalls++;
      const json = nextGazetteReply ? nextGazetteReply() : {
        title: '青石街晨雾生香',
        sketch: '清晨薄雾掠过青石镇的老槐树梢，药铺后院飘出清苦草气，茶摊上早起的脚夫与散修议论着山脚近来的动静。',
        rumors: [
          '听说回春药铺近日收药价稳当，不少采药客天蒙蒙亮就往山坡上去了。',
          '有行商在酒肆闲聊时提起，南边官道这几日风声似比前些天平缓了些。'
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnap = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      const json = {
        schema_version: 2, event_type: 'trade', tone: 'warm', title: '街角议价', narrative,
        involved_location_id: loc,
        involved_npcs: [],
        choices: [
          {
            id: 'A', label: '顺势搭腔', intent_tag: 'trade', risk_level: 'low',
            cost_hint: '耗费些许精力', check_req: { attr: 'insight', dc: 5 },
            effects: [{ type: 'stones_gain', magnitude: 'medium' }]
          },
          {
            id: 'B', label: '拱手离开', intent_tag: 'avoid', risk_level: 'low',
            cost_hint: '无甚耗费', check_req: null,
            effects: [{ type: 'retreat', magnitude: 'small' }]
          }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '青石街风声渐息，一切如常。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) AI 网关与槽位登记
  check(
    gateway.isAllowedKind('town_gazette')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('town_gazette') === 'fast'
      && slots.isStructuredKind('town_gazette'),
    'town_gazette 已完整登记于白名单、兜底表与 fast 结构化槽位'
  );

  // 2) 世界变量加权与周期计算
  const wLean = townDomain.townSeedWeightsOf({ zhen_food_pressure: 80, zhen_prosperity: 25, route_safety: 30 });
  const wBoom = townDomain.townSeedWeightsOf({ zhen_food_pressure: 35, zhen_prosperity: 75, route_safety: 70 });
  check(
    wLean.lean_season > wBoom.lean_season
      && wBoom.merchant_fair > wLean.merchant_fair
      && townDomain.gazetteCycleOfDay(1) === 0
      && townDomain.gazetteCycleOfDay(3) === 0
      && townDomain.gazetteCycleOfDay(4) === 1,
    '世界变量（繁荣度/商路安全/粮压）正确加权影响时局抽签，且 3 日周期边界准确'
  );

  // 3) 防幻觉文本校验
  check(
    townDomain.validateGazetteCopy({
      title: '青石镇商旅渐旺',
      sketch: '连日晴好，外乡货郎陆续在老街落脚，茶摊前人声热闹，酒肆后厨的炊烟从清晨一直袅袅升到午后。',
      rumors: [
        '听茶棚伙计说，这批过路货郎带来了不少山外坊市的稀罕消息。',
        '有早起采药的镇民瞧见山脚雾气散得早，草木长势分外精神。'
      ]
    }) !== null
      && townDomain.validateGazetteCopy({
        title: '青石镇大爆炸999',
        sketch: '系统提示获得灵石100块，太古神剑现世屠镇灭门。',
        rumors: ['第一条流言有数字123', '第二条流言提系统面板']
      }) === null,
    'validateGazetteCopy 放行古风街景与流言，严格拦截数字/神兵/系统词/毁灭大灾'
  );

  // 4) 启动世界、验证全镇共享一份当期镇志 + AI 采风幂等
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const g1 = (await app.inject({ method: 'POST', url: '/api/auth/guest' })).json() as { token: string; player: { id: string } };
  const g2 = (await app.inject({ method: 'POST', url: '/api/auth/guest' })).json() as { token: string; player: { id: string } };

  const p1 = players.loadPlayerById(g1.player.id)!;
  const p2 = players.loadPlayerById(g2.player.id)!;
  p1.loc = 'zhenzhong';
  p2.loc = 'yaopu'; // 同属青石镇不同地点
  players.savePlayer(p1);
  players.savePlayer(p2);

  const gz1 = (await app.inject({ method: 'GET', url: '/api/host/town-gazette', headers: { 'x-token': g1.token } })).json();
  const gz2 = (await app.inject({ method: 'GET', url: '/api/host/town-gazette', headers: { 'x-token': g2.token } })).json();
  check(
    gz1.ok && gz1.gazette.townId === 'qingshi' && gz1.gazette.source === 'rule'
      && gz2.gazette.title === gz1.gazette.title && gz2.gazette.cycle === gz1.gazette.cycle,
    '同属青石镇的不同地点共享同一份本周期规则镇志'
  );

  // 非小镇地点（如官道）返回 null
  p2.loc = 'guandao';
  players.savePlayer(p2);
  const gzWild = (await app.inject({ method: 'GET', url: '/api/host/town-gazette', headers: { 'x-token': g2.token } })).json();
  check(gzWild.ok && gzWild.gazette === null, '非小镇荒野地点返回 null，不凭空造镇志');

  // 触发 AI 采风，校验不改 seedKind / mods，且二号玩家再调幂等不重复烧模型
  const ref1 = (await app.inject({ method: 'POST', url: '/api/host/town-gazette/refresh', headers: { 'x-token': g1.token } })).json();
  p2.loc = 'jiushi';
  players.savePlayer(p2);
  const ref2 = (await app.inject({ method: 'POST', url: '/api/host/town-gazette/refresh', headers: { 'x-token': g2.token } })).json();
  check(
    ref1.ok && ref1.upgraded === true && ref1.gazette.source === 'ai'
      && ref1.gazette.title === '青石街晨雾生香'
      && ref1.gazette.seedKind === gz1.gazette.seedKind
      && JSON.stringify(ref1.gazette.mods) === JSON.stringify(gz1.gazette.mods)
      && ref2.ok && ref2.upgraded === false && gazetteAiCalls === 1,
    'AI 采风全服共享且幂等（多人只烧一次），绝不改动规则时局种子与数值修正'
  );

  // 5) 反哺：奇遇上下文 + 对话上下文（不超 8192B）+ 托管日常 + 规则结算增益
  const rolled = await free.requestFreeProposal(p1.id);
  const gzSnap = lastEncounterSnap?.town_gazette as Record<string, unknown> | undefined;
  check(
    rolled.ok && !!gzSnap && gzSnap.title === '青石街晨雾生香' && Array.isArray(gzSnap.rumors) && gzSnap.rumors.length === 2,
    '奇遇上下文 worldContext 已携带当期小镇风貌与两条茶馆流言'
  );

  // 显式写入一个行商云集（stonesBonusPct=15）与 exploreCheckMod=1 校验结算真实生效
  driver.getDb().prepare("UPDATE town_gazettes SET seed_kind='merchant_fair', mods_json=? WHERE town_id='qingshi' AND cycle=?")
    .run(JSON.stringify({ stonesBonusPct: 15, exploreCheckMod: 1 }), gz1.gazette.cycle);
  const resolved = await free.resolveFreeEncounter(p1.id, 'A', rolled.event_id);
  check(
    resolved.ok && (resolved.applied?.stones ?? 0) > 12
      && typeof resolved.ruleText === 'string'
      && resolved.ruleText.includes('行商云集')
      && resolved.ruleText.includes('时局助力'),
    '当期小镇时局规则修正透明作用于奇遇检定与灵石收益结算',
    `stones=${resolved.applied?.stones}`
  );

  // 对话上下文自动带入当期流言且严守 8192B 上界
  const replyView = dialogueCtx.replyViewOf(w, players.loadPlayerById(p1.id)!, {
    npcId: 'wangzhanggui', playerId: p1.id, playerName: p1.name, loc: 'jiushi',
    playerText: '掌柜的，镇上最近有什么新鲜事？', ruleReply: '还是老样子。'
  });
  check(
    !!replyView && replyView.ruleText.includes('town_gazette') && replyView.ruleText.includes('青石街晨雾生香')
      && Buffer.byteLength(replyView.ruleText, 'utf8') <= dialogueCtx.DIALOGUE_PAYLOAD_MAX_BYTES,
    '镇上 NPC 自由对话上下文自动融入当期小镇流言，且严守 8192B 字节上界'
  );

  // 托管日常候选池兼容小镇权重偏移
  const cands = daily.buildDailyCandidates(
    players.loadPlayerById(p1.id)!, w, { strategy: 'travel', path: ['zhenzhong', 'yaopu'], dailyAi: true },
    0, 5, daily.createDailyAiMemory(), () => 'w'
  );
  check(cands.length >= 2 && cands.every(c => c.weight >= 4), '托管游历候选池兼容小镇风貌权重偏移');

  // 6) 进入下一 3 日周期（day=4, cycle=1）生成新周期镇志，且 AI 返回幻觉时安全回退规则版
  w.day = 4;
  nextGazetteReply = () => ({
    title: '系统神剑999', sketch: '获得灵石1000块屠镇灭门', rumors: ['流言1', '流言2']
  });
  const nextCycle = await townSvc.enrichTownGazetteWithAi('zhenzhong');
  check(
    nextCycle.ok && !nextCycle.upgraded && nextCycle.gazette?.cycle === 1 && nextCycle.gazette?.source === 'rule',
    '跨入新 3 日周期自动生成新周期镇志；AI 返回幻觉时安全拦截并保留规则版本'
  );

  // 7) 重载持久化一致
  w.day = 1;
  runtime.bootstrap();
  runtime.world().day = 1;
  const afterReload = townSvc.townGazetteForLocation('zhenzhong');
  check(
    afterReload?.cycle === 0 && afterReload?.source === 'ai' && afterReload?.title === '青石街晨雾生香',
    '服务重启重载后当期 AI 小镇风貌志完整持久保留'
  );

  console.log(`\n全部 ${results.length} 项阶段三小镇随机风貌与时局验收通过。`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
