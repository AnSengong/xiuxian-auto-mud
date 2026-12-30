/**
 * 活世界 NPC 二期插件专项验收（零真模型请求，独立临时 SQLite，跑完自动清理）。
 *
 * 覆盖 3 大二期插件 + HTTP REST 接口 + SQLite 重载持久化：
 * 1. 模块注册表完整透出 12 个活世界 NPC 插件（含二期 3 插件）；
 * 2. NPC 间恩怨冲突与玩家调停（`mediate` 居中劝和 + `side_a` 选边站队 + 异地/重放拦截）；
 * 3. 寿终衣钵承接（`lifecycle_metabolism` → `npc_succession` 同日串联，按亲疏选继承人、
 *    托付旧物/灵石/遗志、防重复结算）；
 * 4. 实体缺料悬赏（缺料触发 → NPC 交互卡透出 → 缺物拦截 → 原子交付领酬补库存 + 幂等）；
 * 5. 向药师/铁匠/道士带料定制（交情门槛、熟客/心绪折扣、扣料发成品、每日 2 次上限）；
 * 6. SQLite 重载持久化（conflicts / successions / bounties 零丢失）。
 */
import fs from 'node:fs';
import path from 'node:path';

const dbFile = path.resolve(process.cwd(), `data/verify-living-npc-s2-${process.pid}.db`);
process.env.DB_PATH = dbFile;
process.env.AI_ENABLED = '1';
process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0'; // 前 6 节保持纯规则，第 7 节显式开启验证 AI 润色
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
  const { bootstrap, world } = await import('../server/src/game/runtime.ts');
  const { loadWorld, saveWorldDelta } = await import('../server/src/db/repositories/world-repo.ts');
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { queryChronicle } = await import('../server/src/db/repositories/llm-world-state-repo.ts');
  const { addItem, itemCount } = await import('../server/src/domain/store.ts');
  const { recordTie, trustOf } = await import('../server/src/domain/npc-ties.ts');
  const { relationOf } = await import('../server/src/domain/relations.ts');
  const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
  const { npcLifeStatusOf } = await import('../server/src/domain/personality.ts');
  const {
    describeLivingNpc,
    mutateNpcEntity,
    npcEntityOf,
    openBountiesOf,
    openNpcConflict,
    postCraftBountyForNpc,
    recordNpcNotableItem,
    runLivingNpcWorldHooks,
    successionsOf
  } = await import('../server/src/domain/living-npc/index.ts');
  const {
    polishLivingNpcCopy,
    schedulePolishChronicleAndEvent,
    validateLivingNpcVoiceCopy
  } = await import('../server/src/game/living-npc/index.ts');
  const gateway = await import('../server/src/game/ai-gateway.ts');
  const { getDb } = await import('../server/src/db/driver.ts');

  try {
    bootstrap();
    const w = world();
    const app = await buildApp();
    await app.ready();

    const gRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
    const gJson = gRes.json() as { token: string; player: { id: string } };
    const token = gJson.token;
    const pid = gJson.player.id;
    const call = async (url: string, method: 'GET' | 'POST' = 'GET', payload?: Record<string, unknown>) =>
      app.inject({ method, url: '/api/' + url, headers: { 'x-token': token }, ...(payload ? { payload } : {}) });

    console.log('=== 1. 模块诊断接口透出 13 个活世界 NPC 插件 ===');
    const modJson = (await call('host/modules', 'GET')).json() as {
      ok: boolean; livingNpcPlugins: Array<{ id: string; enabled: boolean }>; modules: Array<{ id: string; aiEnabled: boolean }>;
    };
    assert(modJson.ok && modJson.livingNpcPlugins.length >= 13, 'GET /api/host/modules 透出全部活世界 NPC 插件（含二期与润色）', String(modJson.livingNpcPlugins?.length));
    assert(['npc_rivalry', 'npc_succession', 'npc_craft_service'].every(id => modJson.livingNpcPlugins.some(p => p.id === id && p.enabled)),
      '二期 3 大纯域插件默认全部开启并可见');
    assert(modJson.modules.some(m => m.id === 'living_npc_voice' && !m.aiEnabled),
      'WORLD_MOD_LIVING_NPC_VOICE_AI=0 时模块诊断准确反映润色关闸状态');

    console.log('=== 2. NPC 间恩怨冲突与玩家调停 / 选边站队 ===');
    w.hour = 6;
    w.npc['wangzhanggui']!.loc = 'zhenzhong';
    w.npc['zhaotieshan']!.loc = 'zhenzhong';
    const c1 = openNpcConflict(w, 'wangzhanggui', 'zhaotieshan', 'zhenzhong', 'price_clash');
    assert(Boolean(c1 && c1.status === 'open'), '确定性建立 NPC 间纠纷记录');
    const descWang = describeLivingNpc(w, 'wangzhanggui', npcDefOf(w, 'wangzhanggui')!);
    assert(Boolean(descWang?.cues.some(c => c.includes('闹着不快'))), 'describeLivingNpc 透出当前纠纷线索');

    // 异地拦截
    const p1 = loadPlayerById(pid)!;
    p1.loc = 'guandao';
    savePlayer(p1);
    const wrongLocMed = await call('host/living-npc/mediate', 'POST', { conflictId: c1!.id, stance: 'mediate' });
    assert(wrongLocMed.statusCode === 400 && wrongLocMed.json().error === 'wrong_location', '不在事发地界严禁远程调停');

    // 同地居中调停
    p1.loc = 'zhenzhong';
    savePlayer(p1);
    const trustBefore = trustOf(w, 'wangzhanggui', 'zhaotieshan');
    const worldBefore = (await call('host/living-npc/world', 'GET')).json() as { localConflicts: Array<{ id: string }> };
    assert(worldBefore.localConflicts.some(c => c.id === c1!.id), 'GET /api/host/living-npc/world 透出当地开放纠纷');

    const medRes = await call('host/living-npc/mediate', 'POST', { conflictId: c1!.id, stance: 'mediate' });
    const medJson = medRes.json() as { ok: boolean; status?: string };
    assert(medRes.statusCode === 200 && medJson.ok && medJson.status === 'mediated', '居中调停成功并结案');
    assert(trustOf(w, 'wangzhanggui', 'zhaotieshan') > trustBefore, '调停后双方 NPC 间信任提升');
    assert(relationOf(w.npc['wangzhanggui']!, pid).score > 0 && relationOf(w.npc['zhaotieshan']!, pid).score > 0, '调停后玩家与双方交情双双提升');
    const dupMed = await call('host/living-npc/mediate', 'POST', { conflictId: c1!.id, stance: 'mediate' });
    assert(dupMed.statusCode === 400 && dupMed.json().error === 'conflict_not_open', '已结案纠纷拒绝重复调停');

    // 选边站队
    w.npc['chenyaoshi']!.loc = 'yaopu';
    w.npc['qier']!.loc = 'yaopu';
    const c2 = openNpcConflict(w, 'chenyaoshi', 'qier', 'yaopu', 'turf_dispute');
    const p2 = loadPlayerById(pid)!;
    p2.loc = 'yaopu';
    savePlayer(p2);
    const sideRes = await call('host/living-npc/mediate', 'POST', { conflictId: c2!.id, stance: 'side_a' });
    assert(sideRes.statusCode === 200 && sideRes.json().ok, '选边站队成功结算');
    const relA = relationOf(w.npc[c2!.npcA]!, pid).score;
    const relB = relationOf(w.npc[c2!.npcB]!, pid).score;
    assert(relA >= 4 && relB <= -3, '站队使偏向方大增好感、对立方结怨交恶', `relA=${relA}, relB=${relB}`);

    console.log('=== 3. 寿终衣钵承接与旧物托付 ===');
    const elderId = 'enc_master_s2';
    w.npcDefs = w.npcDefs ?? {};
    w.npcDefs[elderId] = {
      identity: {
        npcId: elderId, name: '沈药翁', gender: '男', age0: 96, birthTick: 0,
        realm0: 0, faction0: 'wander', occupation0: '老药师', tier0: 1, seed: 888
      },
      personality: { traits: ['honest'], tendencies: [], coreDrives: ['stability'], coreFears: ['danger'], speechStyle: 'calm', seed: 888 },
      dossier: {
        appearance: '白发苍苍，腰悬药葫芦',
        speechStyle: '和蔼沉稳',
        backstory: '游历四方悬壶济世半生',
        obsession: '把一卷秘传药方传给有心人',
        source: 'rule',
        seededAtTick: 1
      },
      promotedAt: 1,
      reason: 'important_event'
    };
    w.npc[elderId] = { loc: 'yaopu', mood: 0, last: -1, moved: 0, tier: 1, persistence: 'persistent', realm: 0, lifeStatus: 'active' };
    recordNpcNotableItem(w, elderId, '古玉药碾', 80);
    recordTie(w, elderId, 'chenyaoshi', { fam: 10, trust: 5 }, w.tick);

    w.hour = 0;
    w.tick = Math.max(24, w.tick);
    const dayEvs: import('../server/src/domain/types.ts').GameEvent[] = [];
    runLivingNpcWorldHooks({ world: w }, dayEvs, new Set());
    assert(npcLifeStatusOf(w, elderId) === 'dead', '超寿元动态活人寿终正寝');
    const suc = successionsOf(w).find(s => s.fromNpcId === elderId);
    assert(Boolean(suc && suc.heirNpcId === 'chenyaoshi'), '衣钵承接按亲疏精准选定最亲近的陈药师为继承人', JSON.stringify(suc));
    assert(npcEntityOf(w, 'chenyaoshi').notableItems.includes('古玉药碾'), '逝者标志旧物真实移交至继承人实体账本');
    assert(Boolean(w.npc['chenyaoshi']!.currentGoals?.some(g => g.includes('沈药翁'))), '逝者遗志写入继承人 currentGoals');
    assert(dayEvs.some(e => e.audience === 'world' && e.text.includes('古玉药碾')), '衣钵托付发布 world 级传承事件');
    const sucCountBefore = successionsOf(w).length;
    runLivingNpcWorldHooks({ world: w }, [], new Set());
    assert(successionsOf(w).length === sucCountBefore, '衣钵承接幂等不重复触发');

    console.log('=== 4. 实体缺料悬赏生成与原子交付 ===');
    w.hour = 6;
    mutateNpcEntity(w, 'chenyaoshi', (rec) => { rec.shopStock = 30; });
    const bounty = openBountiesOf(w, { npcId: 'chenyaoshi' })[0] ?? postCraftBountyForNpc(w, 'chenyaoshi');
    assert(Boolean(bounty && bounty.status === 'open'), '缺料状态下存在真实开放收料悬赏单', JSON.stringify(bounty));

    const actViewBefore = (await call('host/npc/chenyaoshi/actions', 'GET')).json() as {
      ok: boolean; view: { bounty?: { id: string; canFulfill: boolean }; craft?: { recipes: Array<{ id: string }> } };
    };
    assert(actViewBefore.ok && actViewBefore.view.bounty?.id === bounty!.id && actViewBefore.view.bounty?.canFulfill === false,
      'NPC 快捷卡透出悬赏且无料时标注不可交付');

    const failBty = await call('host/living-npc/bounty/fulfill', 'POST', { bountyId: bounty!.id });
    assert(failBty.statusCode === 400 && failBty.json().error === 'missing_materials', '缺原料交付悬赏被规则拒收');

    const p3 = loadPlayerById(pid)!;
    addItem(p3, bounty!.itemName, bounty!.count);
    const stonesBeforeBty = p3.stones;
    savePlayer(p3);
    const okBty = await call('host/living-npc/bounty/fulfill', 'POST', { bountyId: bounty!.id });
    assert(okBty.statusCode === 200 && okBty.json().ok === true, '足料交付悬赏成功结算');
    const pAfterBty = loadPlayerById(pid)!;
    assert(pAfterBty.stones === stonesBeforeBty + bounty!.rewardStones && itemCount(pAfterBty, bounty!.itemName) === 0,
      '悬赏原子扣料并发放对应灵石酬劳');
    assert((npcEntityOf(w, 'chenyaoshi').shopStock ?? 0) >= 55, '交付悬赏后 NPC 商铺库存实质回升 (+25)');
    const dupBty = await call('host/living-npc/bounty/fulfill', 'POST', { bountyId: bounty!.id });
    assert(dupBty.statusCode === 400 && dupBty.json().error === 'bounty_not_open', '已交付悬赏拒绝重复领取');

    console.log('=== 5. 带料定制（门槛 / 扣料 / 发成品 / 每日 2 次上限） ===');
    // 准备原料与灵石，先测交情门槛（把交情降为 0 测 alch_huichun 被拒）
    const pCraft = loadPlayerById(pid)!;
    pCraft.stones = 200;
    addItem(pCraft, '灵芝草', 6);
    addItem(pCraft, '青芝', 1);
    addItem(pCraft, '血参', 1);
    savePlayer(pCraft);
    w.npc['chenyaoshi']!.relation = { ...(w.npc['chenyaoshi']!.relation ?? {}), [pid]: { familiarity: 1, trust: 0, affinity: 0, score: 0 } };
    const lowRelCraft = await call('host/living-npc/craft', 'POST', { npcId: 'chenyaoshi', recipeId: 'alch_huichun' });
    assert(lowRelCraft.statusCode === 400 && lowRelCraft.json().error === 'relation_too_low', '高阶配方严格校验交情门槛');

    // 正常定制 2 次疗伤丹，第 3 次触发每日上限
    const pillsStart = itemCount(loadPlayerById(pid)!, '疗伤丹');
    const cr1 = await call('host/living-npc/craft', 'POST', { npcId: 'chenyaoshi', recipeId: 'alch_healing_pill' });
    const cr2 = await call('host/living-npc/craft', 'POST', { npcId: 'chenyaoshi', recipeId: 'alch_healing_pill' });
    const cr3 = await call('host/living-npc/craft', 'POST', { npcId: 'chenyaoshi', recipeId: 'alch_healing_pill' });
    assert(cr1.statusCode === 200 && cr2.statusCode === 200, '药师带料定制两炉疗伤丹成功');
    assert(cr3.statusCode === 400 && cr3.json().error === 'craft_limit_today', '每日每匠师定制上限 2 次严格拦截第 3 次');
    const pAfterCraft = loadPlayerById(pid)!;
    assert(itemCount(pAfterCraft, '疗伤丹') === pillsStart + 2 && itemCount(pAfterCraft, '灵芝草') === 2,
      '定制精准扣除原料并交付 2 颗疗伤丹');
    const chronTypes = queryChronicle(pid, { kind: 'milestone' }).entries.map((e: { event_type?: string | null }) => e.event_type);
    assert(chronTypes.includes('npc_mediate') && chronTypes.includes('npc_bounty') && chronTypes.includes('npc_craft'),
      '调停、悬赏、定制全部写入人生传记 milestone 分类');

    console.log('=== 6. SQLite 重载持久化 ===');
    saveWorldDelta(w);
    const reloaded = loadWorld();
    assert(Boolean(reloaded?.livingNpcStage2?.conflicts.some(c => c.id === c1!.id && c.status === 'mediated')),
      '冲突结案状态跨 SQLite 重载持久保留');
    assert(Boolean(reloaded?.livingNpcStage2?.successions.some(s => s.fromNpcId === elderId && s.heirNpcId === 'chenyaoshi')),
      '衣钵传承记录跨 SQLite 重载持久保留');
    assert(Boolean(reloaded?.livingNpcStage2?.bounties.some(b => b.id === bounty!.id && b.status === 'fulfilled')),
      '悬赏交付记录跨 SQLite 重载持久保留');

    console.log('=== 7. living_npc_voice AI 润色与防幻觉双闸门 ===');
    const ruleSample = '你在镇中心从容折中劝解，王掌柜与赵铁山各自松口罢手，两下皆承了你的情。';
    const disabledRes = await polishLivingNpcCopy({
      scene: 'conflict_resolve', loc: 'zhenzhong', npcName: '王掌柜', otherName: '赵铁山', ruleFacts: ruleSample
    });
    assert(!disabledRes.upgraded && disabledRes.reason === 'disabled' && disabledRes.text === ruleSample,
      'AI 关闭时 living_npc_voice 零请求静默保留规则原文');

    // 防幻觉校验器专项：多余键 / 虚构灵石数字 / 现代心理热词 / 漏写主人物名一律拦截
    const vExtra = validateLivingNpcVoiceCopy({ text: '王掌柜拱手罢手。', stones: 999 }, undefined, {
      scene: 'conflict_resolve', loc: 'zhenzhong', npcName: '王掌柜', ruleFacts: ruleSample, mustMention: '王掌柜'
    });
    assert(!vExtra.ok && vExtra.reason === 'bad_schema_keys', '防幻觉拦截多余数值键');
    const vNum = validateLivingNpcVoiceCopy({ text: '王掌柜听罢大喜，当场赏你九百九十九块灵石以作酬谢，并与赵铁山重归于好。' }, undefined, {
      scene: 'conflict_resolve', loc: 'zhenzhong', npcName: '王掌柜', ruleFacts: ruleSample, mustMention: '王掌柜'
    });
    assert(!vNum.ok, '防幻觉拦截虚构灵石奖励与未出现数字', JSON.stringify(vNum));
    const vModern = validateLivingNpcVoiceCopy({ text: '王掌柜意识到彼此都存在心理创伤，决定放下焦虑与赵铁山深度共情和解。' }, undefined, {
      scene: 'conflict_resolve', loc: 'zhenzhong', npcName: '王掌柜', ruleFacts: ruleSample, mustMention: '王掌柜'
    });
    assert(!vModern.ok, '防幻觉拦截现代心理学术语', JSON.stringify(vModern));
    const vMissingName = validateLivingNpcVoiceCopy({ text: '长街暮色微沉，两人听完劝解各自收敛锋芒，拱手散去不再争执。' }, undefined, {
      scene: 'conflict_resolve', loc: 'zhenzhong', npcName: '王掌柜', ruleFacts: ruleSample, mustMention: '王掌柜'
    });
    assert(!vMissingName.ok && vMissingName.reason === 'missing_subject_name', '防幻觉拦截丢失主人物名');

    // 接入本地 Mock AI Provider 并开启 WORLD_MOD_LIVING_NPC_VOICE_AI=1，验证合规润色异步升级 chronicle 与 world_events
    let mockVoiceCalls = 0;
    const polishedLine = '青石街边晚风微拂，你在旁几句切中要害的劝说让王掌柜与赵铁山各自缓下神色，终是拱手罢手，两下皆承了这份情分。';
    gateway.setAiProvider({
      id: 'mock-voice',
      model: 'mock-fast',
      async call() {
        mockVoiceCalls++;
        const json = { text: polishedLine };
        return { ok: true, provider: 'mock-voice', model: 'mock-fast', latencyMs: 1, json, text: JSON.stringify(json) };
      }
    });
    process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '1';
    try {
      const medEntryId = `med_${c1!.id}_${pid}`;
      const rowBefore = getDb().prepare('SELECT fact_id, body FROM player_chronicle WHERE player_id=? AND entry_id=?')
        .get(pid, medEntryId) as { fact_id: number; body: string };
      const up = await schedulePolishChronicleAndEvent({
        playerId: pid,
        entryId: medEntryId,
        factId: rowBefore.fact_id,
        scene: 'conflict_resolve',
        loc: 'zhenzhong',
        npcName: '王掌柜',
        otherName: '赵铁山',
        ruleText: rowBefore.body
      });
      const rowAfter = getDb().prepare('SELECT body FROM player_chronicle WHERE player_id=? AND entry_id=?')
        .get(pid, medEntryId) as { body: string };
      const evAfter = getDb().prepare('SELECT text FROM world_events WHERE id=?')
        .get(rowBefore.fact_id) as { text: string };
      assert(up.ok && up.upgraded && mockVoiceCalls === 1 && rowAfter.body === polishedLine && evAfter.text === polishedLine,
        '合规快模型润色通过双闸门校验并异步升级传记与事件正文', JSON.stringify(up));

      // 单独关闭 WORLD_MOD_LIVING_NPC_VOICE_AI=0 时即使 AI_ENABLED=1 也不调用模型
      process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0';
      const gatedRes = await polishLivingNpcCopy({
        scene: 'letter', loc: 'yaopu', npcName: '陈药师', ruleFacts: '近日药铺安稳，望道友珍重。'
      });
      assert(!gatedRes.upgraded && gatedRes.reason === 'disabled' && mockVoiceCalls === 1,
        'WORLD_MOD_LIVING_NPC_VOICE_AI=0 独立关闸生效，零模型调用');
    } finally {
      delete process.env.WORLD_MOD_LIVING_NPC_VOICE_AI;
      gateway.setAiProvider(null);
    }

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
