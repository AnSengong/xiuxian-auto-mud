/**
 * 活世界 NPC 五期插件专项验收（NPC 结伴出行 + 帮派势力互动，独立临时 SQLite，零真模型请求）。
 *
 * 覆盖：
 * 1. 模块注册表完整透出全部 18 个活世界 NPC 插件（含五期 2 插件）；
 * 2. NPC 结伴出行（`npc_companion_travel`）：组队 → 白昼领队按路线推进、同伴跟随领队 →
 *    异地护持拦截 → 同地护持发奖/全队涨交情/记传记/幂等防重 → 抵达终点自动完结并互增 `ties`；
 * 3. 帮派势力互动（`npc_faction_dynamics`）：开启官道剿匪令与坊市共市议 → 异地拦截 →
 *    `support` 助阵真实撬动 `world.vars`（商路安全 +4 / 黑风寨 -4）并提使者交情 → 防重放 →
 *    `oppose` 反向撬动 `world.vars` 与 `situation.relations` 并令使者交恶 → 未解匪患到期略损商路；
 * 4. `world-pulse` / `npc_rumor_network` / `/api/host/living-npc/world` 陌生人脱敏与 SQLite 冷重启持久；
 * 5. `living_npc_voice` 扩展支持五期 `troupe / faction` 润色与防幻觉拦截。
 */
import fs from 'node:fs';
import path from 'node:path';

const dbFile = path.resolve(process.cwd(), `data/verify-living-npc-s5-${process.pid}.db`);
process.env.DB_PATH = dbFile;
process.env.AI_ENABLED = '1';
process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0';
process.env.LIVING_NPC_ECOSYSTEM = '1';
process.env.SITUATION = '1';

function cleanup() {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(dbFile + suffix); } catch { /* ignore */ }
  }
}

let passed = 0;
let failed = 0;
function assert(cond: unknown, label: string, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${label}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${label}${detail ? ' — ' + detail : ''}`);
  }
}

async function main() {
  const { closeDb } = await import('../server/src/db/driver.ts');
  const { buildApp } = await import('../server/src/app.ts');
  const { bootstrap, world } = await import('../server/src/game/runtime.ts');
  const { loadWorld, saveWorldDelta } = await import('../server/src/db/repositories/world-repo.ts');
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { queryChronicle } = await import('../server/src/db/repositories/llm-world-state-repo.ts');
  const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
  const { relationOf } = await import('../server/src/domain/relations.ts');
  const { famOf } = await import('../server/src/domain/npc-ties.ts');
  const { initialSituation } = await import('../server/src/domain/situation.ts');
  const { pairKey } = await import('../server/src/domain/data/faction-relations.ts');
  const {
    activeTroupesOf,
    describeLivingNpc,
    formNpcTroupe,
    harvestLivingRumors,
    openFactionOpsOf,
    openNpcFactionOp,
    resolveLivingNpcDestination,
    runLivingNpcWorldHooks
  } = await import('../server/src/domain/living-npc/index.ts');
  const { activeGlobalPulseOf } = await import('../server/src/game/world-pulse.ts');
  const { polishLivingNpcCopy } = await import('../server/src/game/living-npc/index.ts');
  const gateway = await import('../server/src/game/ai-gateway.ts');

  try {
    bootstrap();
    const w = world();
    w.situation = initialSituation(w.day);
    const app = await buildApp();
    await app.ready();

    const gRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
    const gJson = gRes.json() as { token: string; player: { id: string } };
    const token = gJson.token;
    const pid = gJson.player.id;
    const call = async (url: string, method: 'GET' | 'POST' = 'GET', payload?: Record<string, unknown>) =>
      app.inject({ method, url: '/api/' + url, headers: { 'x-token': token }, ...(payload ? { payload } : {}) });

    console.log('=== 1. 模块诊断接口透出全部 18 个活世界 NPC 插件 ===');
    const modJson = (await call('host/modules', 'GET')).json() as {
      ok: boolean; livingNpcPlugins: Array<{ id: string; enabled: boolean }>;
    };
    assert(modJson.ok && modJson.livingNpcPlugins.length === 18, 'GET /api/host/modules 透出全部 18 个活世界 NPC 插件', String(modJson.livingNpcPlugins?.length));
    assert(['npc_companion_travel', 'npc_faction_dynamics'].every(id => modJson.livingNpcPlugins.some(p => p.id === id && p.enabled)),
      '五期 2 大纯域插件默认全部开启并可见');

    console.log('=== 2. NPC 结伴出行（协同移动 / 沿途护持 / 完结涨交情） ===');
    w.day = 3;
    w.hour = 5;
    w.npc['huolang']!.loc = 'zhenzhong';
    w.npc['menghe']!.loc = 'hewan';
    w.npc['qiaofu']!.loc = 'zhenzhong';
    const trp = formNpcTroupe(w, 'caravan', undefined, ['huolang', 'menghe', 'qiaofu']);
    assert(Boolean(trp && trp.status === 'active' && trp.memberNpcIds.length === 3), '确定性组建 3 人商旅结伴小队');

    // 领队货郎在镇中心应指向下一站（guandao），落单同伴孟禾在河湾村应优先向领队所在（zhenzhong）靠拢
    const leaderDest = resolveLivingNpcDestination(w, 'huolang', npcDefOf(w, 'huolang')!, 'zhenzhong', new Set());
    const memberDest = resolveLivingNpcDestination(w, 'menghe', npcDefOf(w, 'menghe')!, 'hewan', new Set());
    assert(leaderDest === trp!.route[trp!.routeIdx], '白昼领队 proposeDestination 指向路线下一站点', String(leaderDest));
    assert(memberDest === 'zhenzhong', '白昼同伴 proposeDestination 自动向领队所在地点靠拢', String(memberDest));

    const descHuolang = describeLivingNpc(w, 'huolang', npcDefOf(w, 'huolang')!);
    assert(Boolean(descHuolang?.cues.some(c => c.includes('青石商旅结伴队'))), 'describeLivingNpc 透出结伴出行线索');

    // 异地护持被拒
    const p1 = loadPlayerById(pid)!;
    p1.loc = 'shanlin';
    savePlayer(p1);
    const wrongAssist = await call('host/living-npc/troupe/assist', 'POST', { troupeId: trp!.id });
    assert(wrongAssist.statusCode === 400 && wrongAssist.json().error === 'wrong_location', '不在结伴队伍所在地点严禁远程护持');

    // 同地护持成功：获灵石 + 全队涨交情 + 记传记 + 幂等防重
    p1.loc = 'zhenzhong';
    const stonesBefore = p1.stones;
    savePlayer(p1);
    const routeSafetyBefore = w.vars.route_safety ?? 55;
    const assistRes = await call('host/living-npc/troupe/assist', 'POST', { troupeId: trp!.id });
    const assistJson = assistRes.json() as { ok: boolean; stonesGain?: number };
    assert(assistRes.statusCode === 200 && assistJson.ok && (assistJson.stonesGain ?? 0) >= 14, '同地护持结伴商队成功并获酬劳');
    assert(loadPlayerById(pid)!.stones === stonesBefore + (assistJson.stonesGain ?? 0), '护持灵石酬劳经统一发奖通道落库');
    assert((w.vars.route_safety ?? 0) > routeSafetyBefore, '护持商队温和提升商路安全度');
    assert(relationOf(w.npc['huolang']!, pid).score > 0 && relationOf(w.npc['qiaofu']!, pid).score > 0, '护持后全队成员交情同步提升');

    const dupAssist = await call('host/living-npc/troupe/assist', 'POST', { troupeId: trp!.id });
    assert(dupAssist.statusCode === 400 && dupAssist.json().error === 'already_assisted', '同一结伴小队拒绝重复护持');

    // 模拟领队走完全程终点，验证完结结算互增 ties
    const famBefore = famOf(w, 'huolang', 'qiaofu');
    trp!.routeIdx = trp!.route.length - 1;
    w.npc['huolang']!.loc = trp!.route[trp!.routeIdx]!;
    const tickEvents: import('../server/src/domain/types.ts').GameEvent[] = [];
    runLivingNpcWorldHooks({ world: w }, tickEvents, new Set(['huolang']));
    assert(trp!.status === 'completed' && famOf(w, 'huolang', 'qiaofu') > famBefore, '领队抵达终点后小队完结并加深同伴间 ties');
    assert(tickEvents.some(e => e.audience === 'world' && e.text.includes('青石商旅结伴队')), '结伴抵埠发布 world 级完成播报');

    // 再建一支活跃小队用于后续持久化与视图校验
    w.day = 4;
    const trp2 = formNpcTroupe(w, 'herb_hunt', undefined, ['zhoudatyan', 'qiaofu']);
    assert(Boolean(trp2 && activeTroupesOf(w).length === 1), '完结旧队后可正常组建新结伴小队');

    console.log('=== 3. 帮派势力互动（助阵 / 反制 / 世局撬动 / 过期恶化） ===');
    w.vars.route_safety = 50;
    w.vars.bandit_power = 50;
    w.vars.market_material_price = 50;
    const opBandit = openNpcFactionOp(w, 'bandit_raid');
    const opMarket = openNpcFactionOp(w, 'market_accord');
    assert(Boolean(opBandit && opMarket && openFactionOpsOf(w).length === 2), '确定性开启两桩帮派交涉事件（官道剿匪令 + 坊市共市议）');

    const descEnvoy = describeLivingNpc(w, opBandit!.envoyNpcId, npcDefOf(w, opBandit!.envoyNpcId)!);
    assert(Boolean(descEnvoy?.cues.some(c => c.includes('官道剿匪护商令'))), 'describeLivingNpc 透出帮派使者线索');

    // 异地介入拦截
    const p2 = loadPlayerById(pid)!;
    p2.loc = 'yaopu';
    savePlayer(p2);
    const wrongOp = await call('host/living-npc/faction/intervene', 'POST', { opId: opBandit!.id, choice: 'support' });
    assert(wrongOp.statusCode === 400 && wrongOp.json().error === 'wrong_location', '不在帮派事发地界严禁远程介入');

    // 同地助阵剿匪令：商路安全 +4，黑风寨势力 -4，使者好感提升
    p2.loc = opBandit!.loc;
    savePlayer(p2);
    const envoyScoreBefore = relationOf(w.npc[opBandit!.envoyNpcId]!, pid).score;
    const supRes = await call('host/living-npc/faction/intervene', 'POST', { opId: opBandit!.id, choice: 'support' });
    assert(supRes.statusCode === 200 && supRes.json().ok && supRes.json().status === 'supported', '助阵官道剿匪令成功结案');
    assert(w.vars.route_safety === 54 && w.vars.bandit_power === 46, '助阵真实撬动世界变量（route_safety=54, bandit_power=46）', `${w.vars.route_safety}/${w.vars.bandit_power}`);
    assert(relationOf(w.npc[opBandit!.envoyNpcId]!, pid).score > envoyScoreBefore, '助阵后帮派派驻使者交情提升');

    // 重复介入被拦截
    const dupOp = await call('host/living-npc/faction/intervene', 'POST', { opId: opBandit!.id, choice: 'broker' });
    assert(dupOp.statusCode === 400 && dupOp.json().error === 'faction_op_not_open', '已结案帮派交涉拒绝重复介入');

    // 移步坊市共市议所在地，执行暗中反制（oppose）：灵材价 +4，使者交恶，局势关系降温
    const p3 = loadPlayerById(pid)!;
    p3.loc = opMarket!.loc;
    savePlayer(p3);
    const sitKey = pairKey(opMarket!.factionId, opMarket!.targetFactionId);
    const sitBefore = w.situation!.relations[sitKey]!;
    const marketEnvoyBefore = relationOf(w.npc[opMarket!.envoyNpcId]!, pid).score;
    const oppRes = await call('host/living-npc/faction/intervene', 'POST', { opId: opMarket!.id, choice: 'oppose' });
    assert(oppRes.statusCode === 200 && oppRes.json().ok && oppRes.json().status === 'opposed', '暗中反制帮派交涉成功结算');
    assert(w.vars.market_material_price === 54, '暗中反制真实推高坊市灵材价', String(w.vars.market_material_price));
    assert(relationOf(w.npc[opMarket!.envoyNpcId]!, pid).score < marketEnvoyBefore, '反制导致派驻使者交情下降');
    assert(w.situation!.relations[sitKey]! < sitBefore, '反制真实同步降温 world.situation 双方势力关系');

    // 检验传记 milestone 留档
    const chronTypes = queryChronicle(pid, { kind: 'milestone' }).entries.map((e: { event_type?: string | null }) => e.event_type);
    assert(chronTypes.includes('npc_troupe') && chronTypes.includes('npc_faction'), '结伴护持与帮派交涉全部记入修仙纪 milestone');

    // 检验未处理黑风寨袭扰到期恶化商路安全
    w.day = 5;
    const opExpire = openNpcFactionOp(w, 'bandit_raid');
    assert(Boolean(opExpire && opExpire.status === 'open'), '新一日可再开黑风寨袭扰事件');
    const rsBeforeExp = w.vars.route_safety;
    w.day = opExpire!.expiresDay + 1;
    w.hour = 0;
    w.tick += 1;
    runLivingNpcWorldHooks({ world: w }, [], new Set());
    assert(opExpire!.status === 'expired' && w.vars.route_safety === rsBeforeExp - 2, '无人协防的匪患到期后真实恶化商路安全 (-2)');

    console.log('=== 4. 脉搏反哺、全服脱敏视图与 SQLite 冷重启持久 ===');
    assert(trp2!.status === 'disbanded', '超期结伴小队随跨日演化自动散队');
    w.day += 1;
    const trpLive = activeTroupesOf(w)[0] ?? formNpcTroupe(w, 'herb_hunt', undefined, ['zhoudatyan', 'qiaofu']);
    const opView = openFactionOpsOf(w)[0] ?? openNpcFactionOp(w, 'escort_pact');
    harvestLivingRumors(w);
    const pulse = activeGlobalPulseOf(w, { loc: p3.loc, player: p3 });
    assert(pulse.livingHighlights.some(h => h.includes(opView!.title) || h.includes(trpLive!.title)),
      'world-pulse 脉搏自动纳入活跃结伴小队与帮派交涉', JSON.stringify(pulse.livingHighlights));

    const lw = (await call('host/living-npc/world', 'GET')).json() as {
      ok: boolean;
      activeTroupes: Array<{ id: string }>;
      worldFactionOps: Array<{ id: string; summary: string }>;
      pluginSummary: { total: number; enabled: number };
    };
    assert(lw.ok && lw.activeTroupes.some(x => x.id === trpLive!.id) && lw.worldFactionOps.some(x => x.id === opView!.id),
      'GET /api/host/living-npc/world 透出活跃结伴小队与帮派交涉');
    assert(lw.pluginSummary.total === 18, '全服视图 pluginSummary 准确透出 18 个活世界插件');

    saveWorldDelta(w);
    const reloaded = loadWorld();
    assert(activeTroupesOf(reloaded).some(x => x.id === trpLive!.id), '结伴小队跨 SQLite 冷重启完整保留');
    assert(openFactionOpsOf(reloaded).some(x => x.id === opView!.id), '帮派交涉事件跨 SQLite 冷重启完整保留');

    console.log('=== 5. living_npc_voice 扩展支持五期场景润色与防幻觉 ===');
    process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '1';
    let mockText = '';
    gateway.setAiProvider({
      id: 'mock-living-voice-s5',
      model: 'mock-fast',
      async call() {
        return { ok: true, provider: 'mock-living-voice-s5', model: 'mock-fast', text: mockText, json: JSON.parse(mockText), latencyMs: 5 };
      }
    });
    try {
      const ruleFact = '你在官道出面力挺青岚郡府办成护商急令，陆迟拱手称谢。';
      mockText = JSON.stringify({
        text: '官道尘烟未散，你挺身助青岚郡府稳住护商急令，陆迟郑重拱手致谢，记下了这份担当。'
      });
      const good = await polishLivingNpcCopy({
        scene: 'faction', loc: 'guandao', npcName: '陆迟', ruleFacts: ruleFact, mustMention: '陆迟'
      });
      assert(good.ok && good.upgraded && good.text.includes('陆迟'), '五期 faction 场景合规润色通过双闸门', JSON.stringify(good));

      mockText = JSON.stringify({
        text: '陆迟大喜之下触发系统奖励，额外赏你八百块灵石与无敌神剑！'
      });
      const bad = await polishLivingNpcCopy({
        scene: 'faction', loc: 'guandao', npcName: '陆迟', ruleFacts: ruleFact, mustMention: '陆迟'
      });
      assert(!bad.upgraded && bad.text === ruleFact, '五期场景幻觉润色被双闸门拦下并静默回退原文', bad.reason);
    } finally {
      gateway.setAiProvider(null);
      process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0';
    }

    await app.close();
  } finally {
    closeDb();
    cleanup();
  }

  console.log(`\n总计：${passed}/${passed + failed} 通过（失败 ${failed}）`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
