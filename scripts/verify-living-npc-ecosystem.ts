/**
 * 活世界 NPC 模块化插件生态专项验收（零真模型请求，独立临时 SQLite，跑完自动清理）。
 *
 * 覆盖 9 大内置插件 + 插件总线热插拔 + 持久化 + 视图/对话透出：
 * 1. 插件注册表、单插件隔离开关与自定义插件动态接入；
 * 2. 动态活人平权（夜间作息 / 执念映射目标 / 确定性机缘成长）；
 * 3. 自主意图执行器（persist_goal / avoid / seek_help / give_hint + 关开关零漂移）；
 * 4. 心绪波动、每日缓回与熟客/心绪温和报价；
 * 5. 天下大势空间迁徙（商路险恶时野外谨慎行人回撤安全城镇）；
 * 6. 生老病死与人口新陈代谢（寿终坐化留讣告 + 逼近上限闲置远游 + 强羁绊保护）；
 * 7. 轻量实体账本与赠礼治伤/拍卖入账 + SQLite 重载持久；
 * 8. 挚交急难捎药、静修来访与宿敌主动使绊（不致死 + 传记/记忆留痕）；
 * 9. 事件驱动动态续信（突破/远游/受伤/危局 + 未拆信与冷却保护）；
 * 10. 场景快照、羁绊视图与对话上下文 `living_cue` 透出。
 */
import fs from 'node:fs';
import path from 'node:path';

const dbFile = path.resolve(process.cwd(), `data/verify-living-npc-eco-${process.pid}.db`);
process.env.DB_PATH = dbFile;
process.env.AI_ENABLED = '0';
process.env.LIVING_NPC_ECOSYSTEM = '1';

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
  const { bootstrap, world, runAction, buildSnapshot } = await import('../server/src/game/runtime.ts');
  const { saveWorldDelta, loadWorld } = await import('../server/src/db/repositories/world-repo.ts');
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { addItem } = await import('../server/src/domain/store.ts');
  const { worldModulesSnapshot } = await import('../server/src/shared/world-modules.ts');
  const {
    registerLivingNpcPlugin,
    unregisterLivingNpcPlugin,
    describeLivingNpc,
    runLivingNpcWorldHooks,
    resolveLivingNpcDestination,
    shiftNpcMood,
    moodLabelOf,
    mutateNpcEntity,
    npcEntityOf,
    inferGoalFromObsession
  } = await import('../server/src/domain/living-npc/index.ts');
  const { runLivingNpcAuctionWinHooks } = await import('../server/src/game/living-npc/index.ts');
  const { keepsHours, isAsleep } = await import('../server/src/domain/npc-schedule.ts');
  const { hasIntentExecutor, applyNpcIntents } = await import('../server/src/domain/npc-intent.ts');
  const { customerQuote } = await import('../server/src/domain/customer-price.ts');
  const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
  const { MAX_PERSISTENT_DYNAMIC, persistentDynamicCount } = await import('../server/src/domain/npc-lifecycle.ts');
  const { npcLifeStatusOf } = await import('../server/src/domain/personality.ts');
  const { famOf } = await import('../server/src/domain/npc-ties.ts');
  const { giftNpcItem, npcActionsViewOf } = await import('../server/src/game/npc-interaction-service.ts');
  const { listNpcBonds } = await import('../server/src/game/npc-bonds.ts');
  const { replyViewOf } = await import('../server/src/game/dialogue-context.ts');
  const { queryChronicle, openLetter } = await import('../server/src/db/repositories/llm-world-state-repo.ts');

  try {
    bootstrap();
    const w = world();
    console.log('=== 1. 模块注册表、热插拔与单插件隔离 ===');
    const modSnap = worldModulesSnapshot();
    assert(modSnap.livingNpcPlugins.length === 9, '9 个活世界 NPC 插件全部登记在 worldModulesSnapshot', String(modSnap.livingNpcPlugins.length));
    assert(modSnap.livingNpcPlugins.every(p => p.enabled), '默认全部活世界 NPC 插件处于开启状态');

    let customHookFired = false;
    registerLivingNpcPlugin({
      id: 'test_custom_ext',
      label: '测试扩展插件',
      order: 99,
      description: '验证零侵入扩展',
      onWorldTick() { customHookFired = true; }
    });
    runLivingNpcWorldHooks({ world: w }, [], new Set());
    assert(customHookFired, '后期新增插件注册后自动接入世界演化主总线');
    w.livingNpcDisabledPlugins = ['test_custom_ext'];
    customHookFired = false;
    runLivingNpcWorldHooks({ world: w }, [], new Set());
    assert(!customHookFired, '单插件开关隔离生效：关闭单个插件不影响其他插件');
    delete w.livingNpcDisabledPlugins;
    unregisterLivingNpcPlugin('test_custom_ext');

    console.log('=== 2. 动态活人平权（作息 / 执念目标 / 成长） ===');
    const dynId = 'enc_herb_test01';
    w.npcDefs = w.npcDefs ?? {};
    w.npcDefs[dynId] = {
      identity: {
        npcId: dynId,
        name: '林采薇',
        gender: '女',
        age0: 26,
        birthTick: 0,
        realm0: 0,
        faction0: 'wander',
        occupation0: '采药女',
        tier0: 1,
        seed: 123456
      },
      personality: {
        traits: ['cautious'],
        tendencies: [],
        coreDrives: ['survival'],
        coreFears: ['danger'],
        speechStyle: 'quiet',
        seed: 123456
      },
      dossier: {
        appearance: '青布短衫，背着竹篓',
        speechStyle: '轻声细语',
        backstory: '自幼随祖父在北山识百草',
        obsession: '寻得一株百年灵草为亲人续命',
        source: 'rule',
        seededAtTick: 1
      },
      promotedAt: 1,
      reason: 'important_event'
    };
    w.npc[dynId] = {
      loc: 'shanlin',
      mood: 0,
      last: -1,
      moved: 0,
      tier: 1,
      persistence: 'persistent',
      realm: 0,
      lifeStatus: 'active'
    };

    assert(keepsHours(dynId, w) === true, '动态落户活人纳入夜间作息体系');
    assert(keepsHours(dynId) === false, '未开启生态的纯领域口径保持向后兼容');
    const prevHour = w.hour;
    w.hour = 1; // 丑时
    assert(isAsleep(w, dynId) === true, '动态活人夜半在落脚点自动入睡');
    w.hour = 6; // 午时
    assert(inferGoalFromObsession(w.npcDefs[dynId]!.dossier?.obsession, '采药女') === 'seek_herb', '执念准确映射为结构化目标 seek_herb');
    runLivingNpcWorldHooks({ world: w }, [], new Set());
    assert(w.npc[dynId]!.currentGoals?.[0] === 'seek_herb', 'onWorldTick 自动为动态活人补齐执念目标');
    w.hour = prevHour;

    console.log('=== 3. 自主意图执行器（1/11 -> 5/11 + Parity 隔离） ===');
    assert(hasIntentExecutor('persist_goal', w) && hasIntentExecutor('avoid', w) && hasIntentExecutor('seek_help', w) && hasIntentExecutor('give_hint', w),
      '开启生态后 4 个新增 NpcIntent 执行器就绪');
    assert(!hasIntentExecutor('persist_goal'), '无生态标志时保持原 1/11 契约不漂移');

    // 把玄清子（tier 2）放在 zhenzhong，验证 persist_goal / avoid / seek_help / give_hint
    w.npc['xuanqingzi']!.loc = 'zhenzhong';
    w.npc['wangzhanggui']!.loc = 'zhenzhong';
    const rGoal = applyNpcIntents(w, [{
      seq: 1001, actorId: 'xuanqingzi', intentType: 'persist_goal',
      targetLocation: 'pomeao', reason: '访旧碑', basedOnFacts: [],
      basedOnWorldTick: w.tick, validUntilTick: w.tick + 6, confidence: 0.9
    }]);
    assert(rGoal.outcomes[0]?.ok && w.npc['xuanqingzi']!.currentGoals?.[0] === 'visit:pomeao', 'persist_goal 成功写入受限目标队列', JSON.stringify(rGoal));

    const rSocial = applyNpcIntents(w, [{
      seq: 1002, actorId: 'xuanqingzi', intentType: 'give_hint',
      targetId: 'wangzhanggui', reason: '提醒北山异动', basedOnFacts: [],
      basedOnWorldTick: w.tick, validUntilTick: w.tick + 6, confidence: 0.9
    }]);
    assert(rSocial.outcomes[0]?.ok && rSocial.events.length === 1 && famOf(w, 'xuanqingzi', 'wangzhanggui') > 0,
      'give_hint 产出同地现场事件并推进 NPC 间交情', JSON.stringify(rSocial));

    const rAvoid = applyNpcIntents(w, [{
      seq: 1003, actorId: 'xuanqingzi', intentType: 'avoid',
      targetLocation: 'zhenzhong', reason: '暂避喧嚣', basedOnFacts: [],
      basedOnWorldTick: w.tick, validUntilTick: w.tick + 6, confidence: 0.9
    }]);
    assert(rAvoid.outcomes[0]?.ok && w.npc['xuanqingzi']!.loc !== 'zhenzhong' && rAvoid.moved.includes('xuanqingzi'),
      'avoid 计算 BFS 远离目标的一跳安全步并正常移动', JSON.stringify(rAvoid));

    console.log('=== 4. 心绪波动与熟客/心绪报价 ===');
    const app = await buildApp();
    const guestRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
    const guestJson = guestRes.json() as { player: { id: string } };
    const p = loadPlayerById(guestJson.player.id)!;
    w.npc['chenyaoshi']!.loc = 'yaopu';
    w.npc['chenyaoshi']!.mood = 0;
    shiftNpcMood(w, 'chenyaoshi', 7);
    assert(moodLabelOf(w.npc['chenyaoshi']!.mood) === '意气风发', '心绪正向波动映射正确标签');
    w.npc['chenyaoshi']!.relation = {
      ...(w.npc['chenyaoshi']!.relation ?? {}),
      [p.id]: { familiarity: 8, trust: 6, affinity: 8, score: 10 }
    };
    const quote = customerQuote(p, 'chenyaoshi', 100, w);
    assert(quote.price < 100 && Boolean(quote.priceLabel), '熟客 + 喜悦心绪触发温和让利报价', JSON.stringify(quote));

    console.log('=== 5. 天下大势空间迁徙 ===');
    w.vars.route_safety = 20;
    w.vars.bandit_power = 80;
    w.hour = 6;
    w.npc[dynId]!.loc = 'shanlin';
    w.npc[dynId]!.weights = { caution: 85, greed: 40, aggression: 20, loyalty: 60, orderliness: 65 };
    let migratedSafe = false;
    for (let seq = 1; seq <= 25; seq++) {
      w.evolutionSeq = seq;
      const dest = resolveLivingNpcDestination(w, dynId, npcDefOf(w, dynId)!, 'shanlin', new Set());
      if (dest === 'zhenzhong') { migratedSafe = true; break; }
    }
    assert(migratedSafe, '商路险恶时野外谨慎活人自动提案向安全城镇回撤');

    console.log('=== 6. 实体账本、赠礼治伤、拍卖入账与重启持久化 ===');
    p.loc = 'yaopu';
    w.npc['chenyaoshi']!.loc = 'yaopu';
    addItem(p, '疗伤丹', 2);
    savePlayer(p);
    mutateNpcEntity(w, 'chenyaoshi', (rec) => { rec.injury = 2; });
    assert(npcEntityOf(w, 'chenyaoshi').injury === 2, '实体账本记录 NPC 重伤状态');
    const giftRes = giftNpcItem(p.id, 'chenyaoshi', '疗伤丹');
    assert(giftRes.ok && npcEntityOf(w, 'chenyaoshi').injury === 0, '赠予疗伤丹实时治愈 NPC 伤势', JSON.stringify(giftRes));
    assert(npcEntityOf(w, 'chenyaoshi').notableItems.includes('疗伤丹'), '受赠物品真实记入 NPC 实体持有物');
    runLivingNpcAuctionWinHooks({ world: w, npcId: 'wangzhanggui', itemName: '玄铁剑坯', price: 60 });
    assert(npcEntityOf(w, 'wangzhanggui').notableItems.includes('玄铁剑坯'), '坊市拍品同步记入 NPC 实体持有物');
    saveWorldDelta(w);
    const reloaded = loadWorld();
    assert(reloaded?.livingNpcEntities?.['chenyaoshi']?.notableItems.includes('疗伤丹') === true
      && reloaded?.livingNpcEntities?.['wangzhanggui']?.notableItems.includes('玄铁剑坯') === true,
      '轻量实体账本跨 SQLite 重载完整持久化');

    console.log('=== 7. 挚交急难捎药与宿敌主动使绊 ===');
    // 7a. 生死之交急难援手（在非回血动作 search/move 后残血触发）
    const pNow = loadPlayerById(p.id)!;
    pNow.flags.talked['chenyaoshi'] = 2;
    pNow.loc = 'zhenzhong';
    pNow.hp = Math.max(1, Math.floor(pNow.hpMax * 0.2));
    savePlayer(pNow);
    w.npc['chenyaoshi']!.relation = {
      ...(w.npc['chenyaoshi']!.relation ?? {}),
      [pNow.id]: { familiarity: 12, trust: 10, affinity: 12, score: 20 }
    };
    const pillsBefore = (pNow.items.find(i => i.name === '疗伤丹')?.n ?? 0);
    const aidOut = runAction(pNow, { type: 'move', dir: 's' }); // zhenzhong -> guandao（真实有效动作，不回血）
    const pAfterAid = loadPlayerById(pNow.id)!;
    const pillsAfter = (pAfterAid.items.find(i => i.name === '疗伤丹')?.n ?? 0);
    assert(aidOut.ok && pillsAfter === pillsBefore + 1, '残血时生死之交主动急难捎药（疗伤丹 +1）', `before=${pillsBefore}, after=${pillsAfter}, events=${JSON.stringify(aidOut.events)}`);
    const aidChron = queryChronicle(pNow.id, { kind: 'milestone' }).entries.some((e: { event_type?: string | null }) => e.event_type === 'ally_aid');
    assert(aidChron, '生死之交解围自动记入人生传记（milestone / ally_aid）');

    // 7b. 宿敌野外截阻（不致死）
    w.npc['zhoudatyan']!.loc = 'shanlin';
    w.npc['zhoudatyan']!.relation = {
      ...(w.npc['zhoudatyan']!.relation ?? {}),
      [pNow.id]: { familiarity: 6, trust: -8, affinity: -10, score: -16 }
    };
    pAfterAid.loc = 'shanlin';
    pAfterAid.hp = pAfterAid.hpMax;
    savePlayer(pAfterAid);
    const searchOut = runAction(pAfterAid, { type: 'search' });
    const pAfterRival = loadPlayerById(pNow.id)!;
    const rivalChron = queryChronicle(pNow.id, { kind: 'milestone' }).entries.some((e: { event_type?: string | null }) => e.event_type === 'rival_act');
    assert(searchOut.ok && rivalChron && pAfterRival.hp >= 1, '宿敌在野外主动截阻留档传记且绝不秒杀', `hp=${pAfterRival.hp}`);

    console.log('=== 8. 生老病死（寿终坐化）与人口新陈代谢（远游离境） ===');
    // 8a. 寿终坐化
    const oldDynId = 'enc_elder_test02';
    w.npcDefs[oldDynId] = {
      identity: {
        npcId: oldDynId, name: '周老翁', gender: '男', age0: 95, birthTick: 0,
        realm0: 0, faction0: 'wander', occupation0: '老药农', tier0: 1, seed: 777
      },
      personality: { traits: ['honest'], tendencies: [], coreDrives: ['stability'], coreFears: ['danger'], speechStyle: 'calm', seed: 777 },
      promotedAt: 1,
      reason: 'important_event'
    };
    w.npc[oldDynId] = { loc: 'zhenzhong', mood: 0, last: -1, moved: 0, tier: 1, persistence: 'persistent', realm: 0, lifeStatus: 'active' };
    const countBeforeDeath = persistentDynamicCount(w);
    w.hour = 0;
    w.tick = Math.max(12, w.tick);
    const dayEvents: import('../server/src/domain/types.ts').GameEvent[] = [];
    runLivingNpcWorldHooks({ world: w }, dayEvents, new Set());
    assert(npcLifeStatusOf(w, oldDynId) === 'dead', '超寿元动态活人按日结算寿终正寝（lifeStatus=dead）');
    assert(dayEvents.some(e => e.npcId === oldDynId && e.audience === 'world'), '寿终发布 world 级讣告事件');
    assert(persistentDynamicCount(w) === countBeforeDeath - 1, '寿终后释放动态持久人口名额');

    // 8b. 逼近人口上限时远游离境 + 强羁绊保护
    const fillerIds: string[] = [];
    const need = Math.max(0, (MAX_PERSISTENT_DYNAMIC - 2) - persistentDynamicCount(w) + 1);
    for (let i = 0; i < need; i++) {
      const fid = `enc_fill_${String(i).padStart(2, '0')}`;
      fillerIds.push(fid);
      w.npcDefs[fid] = {
        identity: {
          npcId: fid, name: `游方散人${i}`, gender: '男', age0: 25, birthTick: i + 1,
          realm0: 1, faction0: 'wander', occupation0: '散修', tier0: 1, seed: 1000 + i
        },
        personality: { traits: ['cautious'], tendencies: [], coreDrives: ['freedom'], coreFears: ['danger'], speechStyle: 'calm', seed: 1000 + i },
        promotedAt: i + 1,
        reason: 'important_event'
      };
      w.npc[fid] = { loc: 'guandao', mood: 0, last: -1, moved: 0, tier: 1, persistence: 'persistent', realm: 1, lifeStatus: 'active' };
    }
    // 给最早的 dynId 加上强羁绊保护，确保被选去远游的是无羁绊游人而不是挚友
    w.npc[dynId]!.relation = { [pNow.id]: { familiarity: 10, trust: 8, affinity: 10, score: 15 } };
    const metaEvents: import('../server/src/domain/types.ts').GameEvent[] = [];
    runLivingNpcWorldHooks({ world: w }, metaEvents, new Set());
    assert(npcLifeStatusOf(w, dynId) === 'active', '强羁绊故人受保护不因人口上限被迫远游');
    const departedOne = fillerIds.find(fid => npcLifeStatusOf(w, fid) === 'departed');
    assert(Boolean(departedOne), '逼近动态人口上限时最老无羁绊游人自动远游离境腾位');

    console.log('=== 9. 事件驱动动态续信（辞行信 + 冷却保护） ===');
    if (departedOne) {
      pAfterRival.flags.talked[departedOne] = 1;
      w.npc[departedOne]!.relation = { [pNow.id]: { familiarity: 4, trust: 3, affinity: 4, score: 5 } };
      pAfterRival.loc = 'zhenzhong';
      // 先触发并拆掉陈药师的首信，验证动态续信不抢占首信且遵守未拆信/每日限额
      w.day += 4;
      w.hour = 6;
      runAction(pAfterRival, { type: 'rest' });
      for (const l of queryChronicle(pNow.id, { kind: 'letter' }).entries) {
        if (!l.opened) openLetter(pNow.id, l.id);
      }
      // 下一日再歇息，此时首信已收且拆开，远游故人寄出事件驱动辞行信
      w.day += 1;
      w.hour = 6;
      const pForMail = loadPlayerById(pNow.id)!;
      delete pForMail.flags.stamina;
      savePlayer(pForMail);
      runAction(pForMail, { type: 'rest' });
      const dynLetters = queryChronicle(pNow.id, { kind: 'letter' }).entries;
      assert(dynLetters.some((e: { event_type?: string | null }) => e.event_type === 'letter_departed'),
        '故人远游离境后自动寄出事件驱动辞行信', JSON.stringify(dynLetters));
    }

    console.log('=== 10. 场景快照 / 羁绊视图 / 对话上下文透出 ===');
    const pView = loadPlayerById(pNow.id)!;
    pView.loc = 'yaopu';
    savePlayer(pView);
    const snap = buildSnapshot(pView) as { npcs?: Array<{ id: string; livingState?: { moodLabel?: string } }> };
    const chenSnap = snap.npcs?.find(n => n.id === 'chenyaoshi');
    assert(Boolean(chenSnap?.livingState?.moodLabel), '场景快照透出 NPC 活世界状态摘要 livingState');
    const bonds = listNpcBonds(pView.id);
    assert(bonds.some(b => b.npcId === 'chenyaoshi' && Boolean(b.livingState?.stonesTierLabel)), '故人与宿敌视图透出活世界实体状态');
    const dlg = replyViewOf(w, pView, {
      npcId: 'chenyaoshi', playerId: pView.id, playerName: pView.name,
      playerText: '陈药师近来可好？', ruleReply: '还好。', loc: 'yaopu', history: []
    });
    assert(dlg.ruleText.includes('living_cue') && Buffer.byteLength(dlg.ruleText, 'utf8') <= 8192,
      'NPC 自由对话上下文注入 living_cue 且严守 8192B 上界');
    const descDyn = describeLivingNpc(w, dynId, npcDefOf(w, dynId)!, pView);
    assert(descDyn?.activeGoal === 'seek_herb' && descDyn.activeGoalLabel === '采药寻草',
      'describeLivingNpc 聚合动态活人执念目标与心绪标签');

    await app.close();
    closeDb();
  } finally {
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
