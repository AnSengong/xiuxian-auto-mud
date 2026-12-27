/**
 * 独立临时库专项验收：阶段六·二期
 * 1. NPC 支线探秘委托联动动态长图（城镇 NPC 可触达 3 跳外固定锚点、长图 + 落原生 field_inquiry 委托、细搜推进 → 回禀自动发奖、多人复用优先、重复/休眠/满栏防呆）；
 * 2. 动态地界双轨水墨底图（昼/夜读定制水墨 SVG、路径防穿越校验、AI 文生图坏字节拦截、有效 PNG 原子缓存、幂等防重复、重启恢复）。
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dbFile = 'data/verify-dynamic-map-p2-' + process.pid + '.db';
const artDir = path.join(root, 'data', 'verify-dynamic-map-art-' + process.pid);

for (const key of Object.keys(process.env)) {
  if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|WORLD_MOD_DYNAMIC_MAP|WORLD_DYNAMIC_MAP_|DYNAMIC_MAP_ART_DIR)/.test(key)) {
    delete process.env[key];
  }
}
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  DB_PATH: dbFile,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  WORLD_MOD_DYNAMIC_MAP: '1',
  WORLD_MOD_DYNAMIC_MAP_AI: '1',
  WORLD_MOD_DYNAMIC_MAP_IMAGE_AI: '0',
  DYNAMIC_MAP_ART_DIR: artDir,
  WORLD_DYNAMIC_MAP_MAX_BRANCHES: '12',
  WORLD_DYNAMIC_MAP_MAX_NODES: '24',
  WORLD_DYNAMIC_MAP_MAX_PER_ZONE: '4',
  WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER: '1'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const dynMapReg = await import('../server/src/domain/dynamic-map-registry.ts');
const dynMapSvc = await import('../server/src/game/dynamic-map-service.ts');
const dynArtSvc = await import('../server/src/game/dynamic-map-art-service.ts');
const { LOCATIONS } = await import('../server/src/domain/world-data.ts');
const { tableOf } = await import('../server/src/domain/data/explore-tables.ts');
const { isPlaceKnown } = await import('../server/src/domain/map-cognition.ts');
const { applyQuestProposal, MAX_QUEST_LOG } = await import('../server/src/domain/quest-proposal.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let forgeCalls = 0;
gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'dynamic_place_forge') {
      forgeCalls++;
      const payload = JSON.parse(req.view.ruleText) as { node_count: number; anchor_name: string };
      const nodes = payload.node_count >= 2
        ? [
          {
            name: '青苔石阶',
            desc: '石阶顺着断崖北侧缓缓下行，苔痕湿滑，石缝里长满细长蕨草，风中隐约飘来古木陈香。'
          },
          {
            name: '雾隐古碑坡',
            desc: '坡心立着半截风化青碑，四周老松环抱，晨雾聚在碑脚低洼处久久不散，格外清幽。'
          }
        ]
        : [
          {
            name: '雾隐古碑坡',
            desc: '坡心立着半截风化青碑，四周老松环抱，晨雾聚在碑脚低洼处久久不散，格外清幽。'
          }
        ];
      const json = {
        branch_title: '雾隐古碑坡',
        lore: '青石镇外山林边沿隐着一处旧年散修立碑记脉的幽坡，近来山岚翻涌，才重见天日。',
        discovery_receipt: `你拨开${payload.anchor_name}外围湿冷松枝，显出一条青苔隐径，直通【{place}】。`,
        nodes,
        feature_name: '断碑灵泉',
        feature_desc: '残碑侧畔石隙渗出一泓清冽山泉，细观水纹间似有微弱灵息流转。',
        poem_line: '断碑凝古雾，青藓映松风',
        palette: 'mist_jade'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '风过林梢，一切如常。' };
  }
});

// 有效最小 PNG 头字节（含 PNG 签名 + IHDR 片段，超过 16 字节校验阈值）
const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde
]);

let app: ReturnType<typeof buildApp> | undefined;

async function registerPlayer(name: string): Promise<{ token: string; playerId: string }> {
  const res = await app!.inject({ method: 'POST', url: '/api/auth/guest', payload: { name } });
  const body = res.json() as { token: string; player: { id: string } };
  return { token: body.token, playerId: body.player.id };
}

async function reqJson(
  method: 'GET' | 'POST',
  url: string,
  token?: string,
  payload?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (token) headers['X-Token'] = token;
  const res = await app!.inject({ method, url, headers, ...(payload !== undefined ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  // 保证当前为白天且王掌柜在悦来酒肆清醒在岗
  const w = runtime.world();
  w.hour = 6;
  w.npcSchedule = true;
  if (w.npc.wangzhanggui) {
    w.npc.wangzhanggui.loc = 'jiushi';
    w.npc.wangzhanggui.departed = false;
  }

  const pA = await registerPlayer('林问径');
  const pB = await registerPlayer('苏听风');
  const pC = await registerPlayer('沈迟步');

  for (const pid of [pA.playerId, pB.playerId, pC.playerId]) {
    const pl = players.loadPlayerById(pid)!;
    pl.loc = 'jiushi';
    players.savePlayer(pl);
  }

  // 1) 城镇 NPC（悦来酒肆·王掌柜）经 3 跳锚点半径可开放探秘委托（grow 模式）
  const actA1 = await reqJson('GET', '/api/host/npc/wangzhanggui/actions', pA.token);
  const fqViewA1 = (actA1.body.view as Record<string, unknown>).frontierQuest as Record<string, unknown>;
  check(actA1.status === 200 && fqViewA1.canRequest === true && fqViewA1.mode === 'grow',
    '1. 悦来酒肆王掌柜开放探秘委托（grow 模式）', `mode=${fqViewA1.mode}`);

  // 2) 玩家 A 发起探秘委托：自动长出 1~2 格动态支线 + 写入原生 field_inquiry 委托 + 诗句/色系入库
  const fqResA = await reqJson('POST', '/api/host/npc/wangzhanggui/frontier-quest', pA.token);
  check(fqResA.status === 200 && fqResA.body.ok === true && fqResA.body.reused === false,
    '2. 玩家 A 承接探秘委托并成功开辟新地界', `branch=${fqResA.body.branchId} nodes=${fqResA.body.nodes} source=${fqResA.body.source}`);
  const branchId = String(fqResA.body.branchId ?? '');
  const entryId = String(fqResA.body.entryId ?? '');
  const targetId = String(fqResA.body.targetId ?? '');
  const questIdA = String(fqResA.body.questId ?? '');
  check(forgeCalls === 1 && fqResA.body.source === 'ai',
    '3. 探秘委托调用 dynamic_place_forge（AI 路线）', `forgeCalls=${forgeCalls}`);
  check(!!LOCATIONS[entryId] && !!LOCATIONS[targetId] && !!tableOf(targetId),
    '4. 新地界入口与深处节点已挂载 LOCATIONS 与探索表', `${entryId} -> ${targetId}`);

  const branchRec = dynMapReg.dynamicBranchOf(branchId);
  check(!!branchRec && branchRec.artPoem === '断碑凝古雾，青藓映松风' && branchRec.artPalette === 'mist_jade' && branchRec.artSource === 'svg',
    '5. LLM 水墨题诗与青岚烟雾色系正确落库并挂载', `poem=${branchRec?.artPoem} palette=${branchRec?.artPalette}`);

  const freshA = players.loadPlayerById(pA.playerId)!;
  const questA = (freshA.flags.questLog ?? []).find(q => q.id === questIdA);
  check(!!questA && questA.combination?.family === 'field_inquiry' && questA.combination.targetId === targetId && questA.combination.stage === 0,
    '6. 原生 field_inquiry 委托正确写入任务簿且指向新地界深处', `title=${questA?.combination?.title}`);
  check(isPlaceKnown(freshA, entryId) && isPlaceKnown(freshA, targetId),
    '7. 玩家 A 地图认知已点亮入口与深处秘地');

  // 重复承接守卫：未完成同一 NPC 委托时不可再次接取
  const dupResA = await reqJson('POST', '/api/host/npc/wangzhanggui/frontier-quest', pA.token);
  check(dupResA.status === 400 && dupResA.body.ok === false,
    '8. 同一 NPC 委托未了结时拦截重复承接', `err=${dupResA.body.error}`);

  // 3) 严守认知迷雾：玩家 B 在接委托前看不见玩家 A 新辟地界
  const freshB0 = players.loadPlayerById(pB.playerId)!;
  check(!isPlaceKnown(freshB0, entryId) && !isPlaceKnown(freshB0, targetId),
    '9. 玩家 B 接委托前严守认知迷雾，看不到新辟地界');

  // 4) 玩家 A 前往新地界深处，校验 snapshot.here.dynamicPlace + map 扩展字段 + 细搜推进任务 → 回悦来酒肆交谈自动结算领奖
  freshA.loc = targetId;
  players.savePlayer(freshA);
  const snapAtTarget = runtime.buildSnapshot(players.loadPlayerById(pA.playerId)!);
  const dynView = snapAtTarget.here.dynamicPlace;
  check(!!dynView && dynView.branchId === branchId && dynView.artUrl === `/api/dynamic-map/art/${branchId}` && dynView.artSource === 'svg' && dynView.artPoem === '断碑凝古雾，青藓映松风' && dynView.canGenerateAiArt === false,
    '10. snapshot.here.dynamicPlace 透出水墨绘卷元数据与关闭态 canGenerateAiArt=false');
  const mapTargetEntry = snapAtTarget.map.find(m => m.id === targetId);
  check(!!mapTargetEntry && mapTargetEntry.dynamic === true && mapTargetEntry.branchId === branchId && mapTargetEntry.artUrl === `/api/dynamic-map/art/${branchId}`,
    '11. snapshot.map 动态节点透出 branchId/artUrl/lore 元数据');

  const searchRes = await reqJson('POST', '/api/action', pA.token, { type: 'search' });
  check(searchRes.status === 200, '12. 玩家 A 在新地界深处执行细搜（search）成功');
  const afterSearchA = players.loadPlayerById(pA.playerId)!;
  const qAfterSearch = (afterSearchA.flags.questLog ?? []).find(q => q.id === questIdA);
  check(qAfterSearch?.combination?.stage === 1,
    '13. 细搜自动将原生 field_inquiry 委托推进至 stage=1（待回报）', `stage=${qAfterSearch?.combination?.stage}`);

  // 返回悦来酒肆向王掌柜回报交谈，验证原生 settleCompletedQuests 自动结算并发放灵石
  afterSearchA.loc = 'jiushi';
  const stonesBefore = afterSearchA.stones;
  players.savePlayer(afterSearchA);
  const talkRes = await reqJson('POST', '/api/action', pA.token, { type: 'talk', id: 'wangzhanggui' });
  check(talkRes.status === 200, '14. 玩家 A 返回悦来酒肆向王掌柜回报交谈');
  const afterSettleA = players.loadPlayerById(pA.playerId)!;
  const qAfterSettle = (afterSettleA.flags.questLog ?? []).find(q => q.id === questIdA);
  check(qAfterSettle?.settledTick !== undefined && afterSettleA.stones > stonesBefore,
    '15. 回报后原生委托自动结算并到账灵石奖励', `settledTick=${qAfterSettle?.settledTick} stones=${stonesBefore}->${afterSettleA.stones}`);

  // 5) 复用优先：玩家 B 在悦来酒肆看到 reuse 模式，接委托复用玩家 A 的支线且不重复生长
  const actB1 = await reqJson('GET', '/api/host/npc/wangzhanggui/actions', pB.token);
  const fqViewB1 = (actB1.body.view as Record<string, unknown>).frontierQuest as Record<string, unknown>;
  check(actB1.status === 200 && fqViewB1.canRequest === true && fqViewB1.mode === 'reuse',
    '16. 玩家 B 看到王掌柜探秘委托为 reuse（复用优先）模式', `mode=${fqViewB1.mode}`);

  const fqResB = await reqJson('POST', '/api/host/npc/wangzhanggui/frontier-quest', pB.token);
  check(fqResB.status === 200 && fqResB.body.ok === true && fqResB.body.reused === true && fqResB.body.branchId === branchId,
    '17. 玩家 B 接取委托复用已有动态支线，未重复长图', `branch=${fqResB.body.branchId}`);
  check(dynMapReg.listDynamicBranches().length === 1 && forgeCalls === 1,
    '18. 全服动态支线数仍为 1 且未再次触发锻造 AI', `branches=${dynMapReg.listDynamicBranches().length}`);
  const freshB1 = players.loadPlayerById(pB.playerId)!;
  check(isPlaceKnown(freshB1, entryId) && isPlaceKnown(freshB1, targetId),
    '19. 玩家 B 接委托后已点亮该既有动态支线坐标');

  // 6) 守卫检查：夜间 NPC 休眠拦截 & 委托簿满栏拦截
  w.hour = 1; // 丑时，王掌柜在落脚点酒肆歇下
  const sleepResC = await reqJson('POST', '/api/host/npc/wangzhanggui/frontier-quest', pC.token);
  check(sleepResC.status === 400 && sleepResC.body.error === 'frontier_quest_unavailable',
    '20. 夜间 NPC 休眠时拦截探秘委托请求', `msg=${sleepResC.body.message}`);

  w.hour = 6; // 恢复白天，测试委托簿满栏拦截（用真实 applyQuestProposal 填满 8 条合法未完成委托）
  const plC = players.loadPlayerById(pC.playerId)!;
  const otherNpcId = Object.keys(w.npc).find(id => id !== 'wangzhanggui' && w.npc[id] && !w.npc[id]!.departed && w.npc[id]!.loc) ?? 'xuanqingzi';
  const fillerLocs = ['zhenzhong', 'tiejiangpu', 'yaopu', 'guandao', 'shanlin', 'pomeao', 'xikou', 'wangyunpo'].filter(l => !!LOCATIONS[l]);
  const fillerPremises = ['镇中旧事待核', '官道脚印待查', '山林雾气待探', '破庙残碑待录', '溪口异响待察', '药铺采药待问', '坡顶风声待听', '坊市流言待辨'];
  for (let i = 0; i < MAX_QUEST_LOG; i++) {
    const loc = fillerLocs[i % fillerLocs.length] ?? 'zhenzhong';
    const applied = applyQuestProposal(w, plC, {
      questType: 'investigate',
      issuerNpcId: otherNpcId,
      premise: fillerPremises[i] ?? '近郊异动待查',
      motivation: '测试委托簿满栏守卫',
      requiredKnownFacts: [],
      objectives: [{ kind: 'go', locId: loc }],
      involvedNpcIds: [otherNpcId],
      involvedLocations: [w.npc[otherNpcId]!.loc, loc],
      possibleConsequences: ['knowledge_gain'],
      allowedRewardTags: ['stones_minor'],
      mainlineHooks: [],
      worldVarEffects: [],
      expiryCondition: { ticks: 144 },
      threatTier: 'NORMAL',
      progressionBudget: { power: 1, narrative: 1 }
    });
    if (!applied.ok) throw new Error(`filler quest ${i} failed: ${applied.rejected.join(',')}`);
  }
  players.savePlayer(plC);
  const fullResC = await reqJson('POST', '/api/host/npc/wangzhanggui/frontier-quest', pC.token);
  check(fullResC.status === 400 && fullResC.body.error === 'frontier_quest_unavailable' && String(fullResC.body.message).includes('已满'),
    '21. 委托簿满栏（MAX_QUEST_LOG）时拦截探秘委托请求', `msg=${fullResC.body.message}`);

  // 7) 轨道一：定制水墨 SVG 卷轴（昼读 / 夜读双主题 + 防路径穿越）
  const svgPaper = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${branchId}?theme=paper` });
  const svgInk = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${branchId}?theme=ink` });
  const paperText = svgPaper.body;
  const inkText = svgInk.body;
  check(svgPaper.statusCode === 200 && String(svgPaper.headers['content-type']).includes('image/svg+xml')
    && paperText.includes('<svg') && paperText.includes('雾隐古碑坡') && paperText.includes('断碑凝古雾，青藓映松风'),
    '22. 昼读定制水墨 SVG 卷轴返回 200 并嵌入支线名与题诗');
  check(svgInk.statusCode === 200 && String(svgInk.headers['content-type']).includes('image/svg+xml')
    && inkText !== paperText && inkText.includes('雾隐古碑坡'),
    '23. 夜读定制水墨 SVG 卷轴随主题独立配色渲染');

  const badIdRes = await app.inject({ method: 'GET', url: '/api/dynamic-map/art/..%2F..%2Fetc' });
  const missingIdRes = await app.inject({ method: 'GET', url: '/api/dynamic-map/art/br_nonexistent_999' });
  check(badIdRes.statusCode === 400 && missingIdRes.statusCode === 404,
    '24. 非法 branchId（路径穿越）拦截 400，未知支线返回 404', `bad=${badIdRes.statusCode} missing=${missingIdRes.statusCode}`);

  const genDisabled = await reqJson('POST', `/api/dynamic-map/art/${branchId}/generate`, pA.token);
  check(genDisabled.status === 400 && genDisabled.body.error === 'image_ai_not_configured',
    '25. 未开启 AI 文生图开关时 POST generate 返回 400 且不写盘');

  // 8) 轨道二：开启 AI 文生图开关 → 坏字节拦截 → 有效 PNG 原子缓存 → 幂等防重复 → 重启恢复
  process.env.WORLD_MOD_DYNAMIC_MAP_IMAGE_AI = '1';

  let genCalls = 0;
  dynArtSvc.setDynamicArtGenerator(async () => {
    genCalls++;
    return { bytes: Buffer.from('corrupt-not-a-valid-image-buffer-12345') };
  });

  const statusBefore = await reqJson('GET', '/api/dynamic-map/status', pA.token);
  check(statusBefore.status === 200 && statusBefore.body.imageAiConfigured === true,
    '26. 开启开关并注入生图器后 /dynamic-map/status 报告 imageAiConfigured=true');

  // 站在动态地界内此时应暴露 canGenerateAiArt = true
  const tmpA = players.loadPlayerById(pA.playerId)!;
  tmpA.loc = targetId;
  players.savePlayer(tmpA);
  const snapCanGen = runtime.buildSnapshot(players.loadPlayerById(pA.playerId)!);
  check(snapCanGen.here.dynamicPlace?.canGenerateAiArt === true,
    '27. 未升格 AI 位图前 snapshot.here.dynamicPlace.canGenerateAiArt=true');

  const corruptRes = await reqJson('POST', `/api/dynamic-map/art/${branchId}/generate`, pA.token);
  check(corruptRes.status === 502 && corruptRes.body.error === 'invalid_image_bytes',
    '28. AI 返回损坏/非图片字节时被魔数校验拒绝（invalid_image_bytes）');
  const stillSvg = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${branchId}` });
  check(stillSvg.statusCode === 200 && String(stillSvg.headers['content-type']).includes('image/svg+xml'),
    '29. 生图被拒后无损保留内置水墨 SVG 卷轴');

  // 注入返回合法 PNG 的模拟生图器
  dynArtSvc.setDynamicArtGenerator(async () => {
    genCalls++;
    return { bytes: VALID_PNG_BYTES };
  });
  const okGen = await reqJson('POST', `/api/dynamic-map/art/${branchId}/generate`, pA.token);
  check(okGen.status === 200 && okGen.body.ok === true && okGen.body.upgraded === true && okGen.body.artSource === 'ai_image',
    '30. 合法 PNG 经魔数校验通过并原子落盘缓存为 ai_image');

  const expectedPngPath = path.join(artDir, `${branchId}.png`);
  const dirFiles = fs.existsSync(artDir) ? fs.readdirSync(artDir) : [];
  check(fs.existsSync(expectedPngPath) && !dirFiles.some(f => f.includes('.tmp.')),
    '31. 磁盘存在目标 PNG 且无遗留 .tmp 临时文件', `files=${dirFiles.join(',')}`);

  const servedPng = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${branchId}` });
  check(servedPng.statusCode === 200 && servedPng.headers['content-type'] === 'image/png'
    && Buffer.compare(servedPng.rawPayload, VALID_PNG_BYTES) === 0,
    '32. GET /api/dynamic-map/art/:branchId 现直出缓存 PNG 字节流');

  const callsBeforeRepeat = genCalls;
  const repeatGen = await reqJson('POST', `/api/dynamic-map/art/${branchId}/generate`, pA.token);
  check(repeatGen.status === 200 && repeatGen.body.upgraded === false && genCalls === callsBeforeRepeat,
    '33. 重复调用 generate 严格幂等（upgraded=false，不重复调生图器）');

  const snapAfterGen = runtime.buildSnapshot(players.loadPlayerById(pA.playerId)!);
  check(snapAfterGen.here.dynamicPlace?.artSource === 'ai_image' && snapAfterGen.here.dynamicPlace?.canGenerateAiArt === false,
    '34. 升格 AI 水墨图后 snapshot.here.dynamicPlace 更新 artSource=ai_image 且隐藏重复按钮');

  // 9) 重启恢复：卸载动态地图后从 SQLite 重新挂载，验证水墨题诗/色系/AI位图路径完整留存
  dynMapSvc.unloadDynamicMapFromRuntime(false);
  dynMapSvc.loadDynamicMapIntoRuntime();
  const reloaded = dynMapReg.dynamicBranchOf(branchId);
  check(!!reloaded && reloaded.artSource === 'ai_image' && reloaded.artFile === `${branchId}.png` && reloaded.artPoem === '断碑凝古雾，青藓映松风',
    '35. 重启重挂载后动态支线水墨元数据与 AI 图片路径完整恢复');
  const servedAfterReload = await app.inject({ method: 'GET', url: `/api/dynamic-map/art/${branchId}` });
  check(servedAfterReload.statusCode === 200 && servedAfterReload.headers['content-type'] === 'image/png',
    '36. 重启恢复后水墨底图接口仍直出已缓存 PNG');

  console.log(`\nALL PASSED (${passed}/${passed})`);
} finally {
  dynArtSvc.setDynamicArtGenerator(null);
  if (app) await app.close();
  try { driver.closeDb(); } catch { /* ignore */ }
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, dbFile + suffix);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
  if (fs.existsSync(artDir)) fs.rmSync(artDir, { recursive: true, force: true });
}
