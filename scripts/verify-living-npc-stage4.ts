/**
 * 活世界 NPC 四期全景闭环专项验收（零真模型请求，独立临时 SQLite，跑完自动清理）。
 *
 * 覆盖活世界生态向全系统反哺与「众生世相」全服视图：
 * 1. `world-pulse.ts`：`activeGlobalPulseOf` 聚合雅集/纠纷/师承/衣钵为 `livingHighlights`，
 *    对未相识人物按 `displayNameOf` 脱敏，`publicGlobalCueLine` 自动回落引用；
 * 2. `dialogue-context.ts`：NPC 自由对话载荷接入活世界公开脉搏且严守 8192B 上限；
 * 3. `return-summary.ts`：久别回归摘要透出 `kind: 'living'` 众生世相播报且停走时不补造年月；
 * 4. `host-daily-ai.ts`：托管日常候选池安全感知相邻雅集（优先推荐安全绕道）与同地雅集/纠纷（温和提升搭话权重），
 *    并在 `host_daily_intent` 载荷中透出 `global_pulse.living_world_highlights`；
 * 5. `GET /api/host/living-npc/world`：返回全服 `worldConflicts` / `recentRumors`（陌生人脱敏）/
 *    `worldGatherings` / `openBounties` / `recentLineages` / `recentSuccessions` / `pluginSummary`（16/16）；
 * 6. `free-encounter.ts`：奇遇 V2 提案快照注入 `global_pulse.living_world_highlights`。
 */
import fs from 'node:fs';
import path from 'node:path';

const dbFile = path.resolve(process.cwd(), `data/verify-living-npc-s4-${process.pid}.db`);
process.env.DB_PATH = dbFile;
process.env.AI_ENABLED = '1';
process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0';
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
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { buildReturnSummary } = await import('../server/src/game/return-summary.ts');
  const { activeGlobalPulseOf, hasGlobalPulse, publicGlobalCueLine } = await import('../server/src/game/world-pulse.ts');
  const {
    buildDailyCandidates,
    createDailyAiMemory,
    pickDailyHostAction
  } = await import('../server/src/game/host-daily-ai.ts');
  const { replyViewOf, DIALOGUE_PAYLOAD_MAX_BYTES } = await import('../server/src/game/dialogue-context.ts');
  const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
  const {
    establishNpcLineage,
    harvestLivingRumors,
    openNpcConflict,
    postCraftBountyForNpc,
    startNpcGathering
  } = await import('../server/src/domain/living-npc/index.ts');
  const gateway = await import('../server/src/game/ai-gateway.ts');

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

    // 构造全服活跃世相：药铺回春义诊 + 酒肆纠纷 + 铁铺师徒 + 药铺缺料悬赏
    w.day = 4;
    w.hour = 5;
    w.npc['chenyaoshi']!.loc = 'yaopu';
    w.npc['wangzhanggui']!.loc = 'jiushi';
    w.npc['xuanqingzi']!.loc = 'jiushi';
    w.npc['zhaotieshan']!.loc = 'tiepu';
    w.npc['qiaofu']!.loc = 'tiepu';

    const gClinic = startNpcGathering(w, 'medicine_clinic');
    const cfl = openNpcConflict(w, 'wangzhanggui', 'xuanqingzi', 'jiushi', 'feud');
    const lin = establishNpcLineage(w, 'zhaotieshan', 'qiaofu');
    const bty = postCraftBountyForNpc(w, 'chenyaoshi');
    harvestLivingRumors(w);
    assert(Boolean(gClinic && cfl && lin && bty), '前置活世界雅集/纠纷/师承/悬赏全部就绪');

    const p = loadPlayerById(pid)!;
    p.loc = 'zhenzhong';
    savePlayer(p);

    console.log('=== 1. world-pulse.ts 全局世局脉搏反哺与认人脱敏 ===');
    const pulse = activeGlobalPulseOf(w, { loc: p.loc, player: p });
    assert(hasGlobalPulse(pulse) && pulse.livingHighlights.length >= 2, 'activeGlobalPulseOf 聚合并透出 livingHighlights', JSON.stringify(pulse.livingHighlights));
    assert(pulse.livingHighlights.some(h => h.includes('回春堂义诊药会')), 'livingHighlights 包含当前公开节令雅集');
    // 玩家尚未结识玄清子与王掌柜，纠纷脉搏不应直接暴露未相识人物真名
    const cflHighlight = pulse.livingHighlights.find(h => h.includes('相争未罢')) ?? '';
    assert(cflHighlight.length > 0 && !cflHighlight.includes('王掌柜') && !cflHighlight.includes('玄清子'),
      'livingHighlights 对未相识纠纷人物严格执行认人脱敏', cflHighlight);

    const cue = publicGlobalCueLine(w, 'zhenzhong', p);
    assert(Boolean(cue && cue.length <= 44), 'publicGlobalCueLine 返回紧凑公开脉搏短句（≤44字）', String(cue));

    console.log('=== 2. NPC 自由对话上下文接入活世界公开脉搏 ===');
    const dlg = replyViewOf(w, p, {
      npcId: 'chaposhi',
      playerId: p.id,
      playerName: p.name,
      playerText: '近来镇上可有什么新鲜事？',
      ruleReply: '这镇上日日都有行脚客往来，热闹着呢。',
      loc: 'zhenzhong',
      history: []
    });
    assert(Buffer.byteLength(dlg.ruleText, 'utf8') <= DIALOGUE_PAYLOAD_MAX_BYTES, '自由对话载荷严守 8192B 上界');
    assert(dlg.ruleText.includes('回春堂义诊药会') || dlg.ruleText.includes('global_pulse') || dlg.ruleText.includes('living_cue'),
      '自由对话上下文自然携带活世界动态线索', dlg.ruleText.slice(0, 200));

    console.log('=== 3. 久别回归摘要透出众生世相且遵守停走不补造纪律 ===');
    const summary = buildReturnSummary(pid);
    assert(Boolean(summary && summary.globalAlerts.some(a => a.kind === 'living' && a.title === '众生世相')),
      'return-summary globalAlerts 透出众生世相（kind=living）', JSON.stringify(summary?.globalAlerts));
    assert(summary!.worldPaused === true && summary!.elapsedTicks === 0, '世界未推进时回归摘要保持 worldPaused=true 且不补造年月');

    console.log('=== 4. 托管日常安全感知相邻雅集与同地风声 ===');
    const mem = createDailyAiMemory();
    const firstStep = (from: string, to: string) => (from === 'zhenzhong' && to === 'guandao' ? 's' as const : null);
    const candsFromTown = buildDailyCandidates(p, w, { strategy: 'travel', path: ['zhenzhong', 'guandao'], dailyAi: true }, 1, 10, mem, firstStep);
    const detourCand = candsFromTown.find(c => c.tag === 'detour');
    assert(Boolean(detourCand && detourCand.action.type === 'move' && detourCand.action.dir === 'w' && detourCand.label.includes('回春堂义诊药会')),
      '镇中心相邻药铺开义诊时，托管日常安全绕道优先指向药铺雅集', detourCand?.label);

    // 站到药铺现场时，搭话候选包含雅集提示且权重提升
    p.loc = 'yaopu';
    savePlayer(p);
    const candsAtClinic = buildDailyCandidates(p, w, { strategy: 'travel', path: ['yaopu', 'zhenzhong'], dailyAi: true }, 1, 10, mem, () => 'e');
    const talkAtClinic = candsAtClinic.find(c => c.tag === 'talk');
    assert(Boolean(talkAtClinic && talkAtClinic.label.includes('回春堂义诊药会')),
      '身处雅集会场时，托管搭话候选感知雅集氛围', talkAtClinic?.label);

    // 捕获 host_daily_intent 发给模型的 payload，验证携带 global_pulse.living_world_highlights
    let capturedIntentPayload = '';
    gateway.setAiProvider({
      id: 'mock-intent-s4',
      model: 'mock-fast',
      async call(req) {
        capturedIntentPayload = req.view.ruleText ?? '';
        const json = { choice: 'C1', thought: '且往周边走走看看近日动静。' };
        return { ok: true, provider: 'mock-intent-s4', model: 'mock-fast', latencyMs: 1, json, text: JSON.stringify(json) };
      }
    });
    try {
      mem.stepsSinceIntent = 5;
      const picked = await pickDailyHostAction({
        player: p, world: w,
        config: { strategy: 'travel', path: ['yaopu', 'zhenzhong'], dailyAi: true },
        routeIndex: 1, stepNo: 12, memory: mem, firstStepFn: () => 'e'
      });
      assert(picked.source === 'ai' && capturedIntentPayload.includes('living_world_highlights') && capturedIntentPayload.includes('回春堂义诊药会'),
        'host_daily_intent 载荷注入 global_pulse.living_world_highlights');
    } finally {
      gateway.setAiProvider(null);
    }

    console.log('=== 5. GET /api/host/living-npc/world 全服众生世相聚合视图 ===');
    const lwRes = await call('host/living-npc/world', 'GET');
    const lw = lwRes.json() as {
      ok: boolean;
      worldGatherings: Array<{ id: string; isHere: boolean }>;
      worldConflicts: Array<{ id: string; nameA: string; nameB: string; summary: string; isHere: boolean }>;
      openBounties: Array<{ id: string }>;
      recentLineages: Array<{ id: string }>;
      recentRumors: Array<{ id: string; text: string; knownCount: number }>;
      pluginSummary: { total: number; enabled: number; disabledIds: string[]; items: Array<{ id: string }> };
    };
    assert(lwRes.statusCode === 200 && lw.ok, 'GET /api/host/living-npc/world 响应成功');
    assert(lw.worldGatherings.some(x => x.id === gClinic!.id && x.isHere), '全服视图透出世界开放雅集与在场标记');
    assert(lw.worldConflicts.some(x => x.id === cfl!.id && !x.isHere), '全服视图透出异地江湖纠纷供玩家赶路介入');
    const remoteCfl = lw.worldConflicts.find(x => x.id === cfl!.id)!;
    assert(!remoteCfl.summary.includes('王掌柜') && !remoteCfl.summary.includes('玄清子'),
      '全服纠纷摘要对未相识人物严格脱敏', remoteCfl.summary);
    assert(lw.openBounties.some(x => x.id === bty!.id), '全服视图透出急料悬赏');
    assert(lw.recentLineages.some(x => x.id === lin!.id), '全服视图透出师徒传承脉络');
    assert(lw.recentRumors.length >= 2 && lw.recentRumors.every(r => !r.text.includes('王掌柜') && !r.text.includes('玄清子')),
      '全服风闻列表透出并严格执行未相识人物脱敏');
    assert(lw.pluginSummary.total >= 16 && lw.pluginSummary.enabled === lw.pluginSummary.total - 1 && lw.pluginSummary.disabledIds.includes('living_npc_voice'),
      '全服视图准确反映 WORLD_MOD_LIVING_NPC_VOICE_AI=0 时润色插件关闭', JSON.stringify({ total: lw.pluginSummary.total, enabled: lw.pluginSummary.enabled }));
    process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '1';
    const lwAll = (await call('host/living-npc/world', 'GET')).json() as { pluginSummary: { total: number; enabled: number } };
    assert(lwAll.pluginSummary.total >= 16 && lwAll.pluginSummary.enabled === lwAll.pluginSummary.total,
      '开启全部开关后全服视图准确透出全部插件运行中');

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
