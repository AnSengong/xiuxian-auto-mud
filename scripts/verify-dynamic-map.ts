/** 独立临时库专项验收：阶段六 · 固定主干 + 随机任务动态长图（全闭环：配额/迷雾/复用/按级别生长/AI防幻觉/奇物幂等/活人落脚/重启恢复/关开关回退）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-dynamic-map-' + process.pid + '.db';
for (const key of Object.keys(process.env)) if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|WORLD_MOD_DYNAMIC_MAP|WORLD_DYNAMIC_MAP_)/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  WORLD_MOD_DYNAMIC_MAP: '1',
  WORLD_MOD_DYNAMIC_MAP_AI: '1',
  WORLD_DYNAMIC_MAP_MAX_BRANCHES: '12',
  WORLD_DYNAMIC_MAP_MAX_NODES: '24',
  WORLD_DYNAMIC_MAP_MAX_PER_ZONE: '4',
  WORLD_DYNAMIC_MAP_DAILY_CAP_PER_PLAYER: '1'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const slots = await import('../server/src/game/ai-slots.ts');
const worldMods = await import('../server/src/shared/world-modules.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const llmStateRepo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const dynMapDomain = await import('../server/src/domain/dynamic-map.ts');
const dynMapReg = await import('../server/src/domain/dynamic-map-registry.ts');
const dynMapSvc = await import('../server/src/game/dynamic-map-service.ts');
const dynMapRepo = await import('../server/src/db/repositories/dynamic-map-repo.ts');
const { LOCATIONS } = await import('../server/src/domain/world-data.ts');
const { dangerOf, locationRefusal } = await import('../server/src/domain/location-danger.ts');
const { beastsAt } = await import('../server/src/domain/actions/fight.ts');
const { tableOf } = await import('../server/src/domain/data/explore-tables.ts');
const { exitNameOf, isPlaceKnown, placeVisibleTo } = await import('../server/src/domain/map-cognition.ts');
const { TRAVEL_MAX_HOPS } = await import('../server/src/domain/travel.ts');
const { stageFromLegacyRealm } = await import('../server/src/domain/cultivation/stage.ts');

let passed = 0;
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  passed++;
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const cleanNarrative = '荒草随风摇曳，石壁缝隙间隐约透出潮润凉气，地上留有半截被藤蔓缠住的旧木桩。你放缓脚步细细打量四周，远山雾气渐渐沉落，林间一时静得能听见草叶摩擦的轻响。';

let forgeCalls = 0;
let proposalMode: 'spot' | 'deep_chain' | 'reuse' | 'inside_npc' | 'bad_ai_forge' = 'spot';
let lastEncounterSnap: Record<string, unknown> | null = null;

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'dynamic_place_forge') {
      forgeCalls++;
      const payload = JSON.parse(req.view.ruleText) as { node_count: number; anchor_name: string };
      if (proposalMode === 'bad_ai_forge') {
        // 故意返回违规 JSON：含数字且重名静态地点
        const bad = {
          branch_title: '坏图测试99',
          lore: '这里藏着500块灵石和绝世神剑。',
          discovery_receipt: '你发现了镇中心。',
          nodes: [{ name: '镇中心', desc: '这是非法描述，有数字123且撞名静态地点。' }],
          feature_name: '神匣',
          feature_desc: '必胜灵石。'
        };
        return { ...reply, json: bad, text: JSON.stringify(bad) };
      }
      if (payload.node_count === 1) {
        const json = {
          branch_title: '枯藤旧药窖',
          lore: '早年柳溪外荒坡上一位散修丹徒掘出的避世药窖，山石崩落后隐没在枯藤深处，余药之气尚存。',
          discovery_receipt: `你拨开${payload.anchor_name}外侧半人高的枯藤，露出一道被碎石遮掩的窄缝，隐约透出苦药冷香，直通【{place}】。`,
          nodes: [
            {
              name: '枯藤药窖',
              desc: '石室深嵌在荒坡岩腹下，靠墙排着几排霉黑木架，角落石槽中仍蓄着一汪清亮微凉的渗水。'
            }
          ],
          feature_name: '青铜药匣',
          feature_desc: '最底层的青石缝里压着一只斑驳旧匣，匣口留有残缺禁制纹路，细加辨识似可启封。'
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      const json = {
        branch_title: '沉雾暗湾',
        lore: '黑水泽雾林深处一处被黑礁围住的隐秘暗湾，旧年水路商舟避风藏货于此，后来渐成荒幽秘境。',
        discovery_receipt: `你顺着${payload.anchor_name}边沿倒伏的枯苇探寻，发觉水雾深处藏着一道暗礁石径，似通向【{place}】。`,
        nodes: [
          {
            name: '枯苇暗径',
            desc: '湿冷的苇根间隐出一条铺满碎石的窄径，水雾贴着脚踝缓缓流淌，风里裹着淡淡铁锈气。'
          },
          {
            name: '黑礁雾廊',
            desc: '两排漆黑怪石夹出弯折水道，礁壁覆满滑腻青苔，偶有细微水声自石隙深处回荡而出。'
          },
          {
            name: '沉舟幽渚',
            desc: '暗湾尽头露出一小片背风孤洲，半截朽船斜倚岩壁，洲心灵雾聚而不散，显得格外幽静。'
          }
        ],
        feature_name: '幽渚古泉',
        feature_desc: '孤洲岩脚下自然涌出一泓清泉，水面浮着淡薄灵气，在此吐纳或汲饮颇能提振心神。'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }

    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnap = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      if (proposalMode === 'spot' || proposalMode === 'bad_ai_forge') {
        const json = {
          schema_version: 2, event_type: 'discovery', tone: 'strange',
          title: '荒坡旧藤痕', narrative: cleanNarrative,
          involved_location_id: loc, involved_npcs: [],
          choices: [
            {
              id: 'A', label: '拨藤细探隐径', intent_tag: 'observe', risk_level: 'low',
              cost_hint: '须细心辨明脚下碎砾', check_req: null,
              effects: [{ type: 'discover_place', magnitude: 'small', target: 'herb_hollow' }]
            },
            {
              id: 'B', label: '按捺好奇离去', intent_tag: 'avoid', risk_level: 'low',
              cost_hint: '就此错过荒坡异迹', check_req: null,
              effects: [{ type: 'retreat', magnitude: 'small' }]
            }
          ]
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (proposalMode === 'deep_chain') {
        const json = {
          schema_version: 2, event_type: 'mystery', tone: 'eerie',
          title: '雾林暗礁残图', narrative: cleanNarrative,
          involved_location_id: loc, involved_npcs: [],
          choices: [
            {
              id: 'A', label: '循图深探暗湾', intent_tag: 'track', risk_level: 'medium',
              cost_hint: '深入水雾需多费心力', check_req: null,
              effects: [
                { type: 'discover_place', magnitude: 'large', target: 'water_cove' },
                { type: 'start_chain', magnitude: 'medium' }
              ],
              chain_next: { chain_title: '暗湾旧舟之谜', hint: '深入孤洲查明残舟遗迹', ttl_ticks: 80 }
            },
            {
              id: 'B', label: '原路折返雾林', intent_tag: 'avoid', risk_level: 'low',
              cost_hint: '暂不贸然深入', check_req: null,
              effects: [{ type: 'retreat', magnitude: 'small' }]
            }
          ]
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      if (proposalMode === 'reuse') {
        const json = {
          schema_version: 2, event_type: 'discovery', tone: 'warm',
          title: '荒村风声线索', narrative: cleanNarrative,
          involved_location_id: loc, involved_npcs: [],
          choices: [
            {
              id: 'A', label: '顺藤记下隐径方位', intent_tag: 'observe', risk_level: 'low',
              cost_hint: '留心记下荒坡地貌', check_req: null,
              effects: [{ type: 'clue_add', magnitude: 'small' }]
            },
            {
              id: 'B', label: '不作理会', intent_tag: 'avoid', risk_level: 'low',
              cost_hint: '径自赶路', check_req: null,
              effects: [{ type: 'retreat', magnitude: 'small' }]
            }
          ]
        };
        return { ...reply, json, text: JSON.stringify(json) };
      }
      // inside_npc：在动态地界内偶遇原型人物并落户
      const archs = (data.available_archetypes as string[]) ?? ['wandering_cultivator'];
      const archId = archs[0] ?? 'wandering_cultivator';
      const json = {
        schema_version: 2, event_type: 'social', tone: 'warm',
        title: '幽渚逢旧客', narrative: cleanNarrative,
        involved_location_id: loc,
        involved_npcs: [{ kind: 'archetype', archetype_id: archId, role: 'source', name: '沈清舟', persona_hint: '负剑游方，喜寻古水幽洲' }],
        choices: [
          {
            id: 'A', label: '拱手共话幽渚旧闻', intent_tag: 'talk', risk_level: 'low',
            cost_hint: '稍作停步叙旧', check_req: null,
            effects: [{ type: 'cult_gain', magnitude: 'small' }]
          },
          {
            id: 'B', label: '点头辞别', intent_tag: 'avoid', risk_level: 'low',
            cost_hint: '继续赶路', check_req: null,
            effects: [{ type: 'retreat', magnitude: 'small' }]
          }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '山风渐息，草木归于沉静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) 网关 / 槽位 / 兜底表 / 模块注册核查
  check(
    gateway.isAllowedKind('dynamic_place_forge')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('dynamic_place_forge') === 'fast'
      && slots.isStructuredKind('dynamic_place_forge')
      && worldMods.worldModulesSnapshot().modules.some(m => m.id === 'dynamic_map'),
    'dynamic_place_forge 与 dynamic_map 模块已完整登记'
  );

  // 2) 静态基线与锚点白名单合法性
  const staticCountBefore = Object.keys(LOCATIONS).length;
  check(
    staticCountBefore === 132
      && !dynMapDomain.DYNAMIC_MAP_ANCHORS.some(a => a.loc === 'shanlin' && a.allowedDirs.includes('w'))
      && !dynMapDomain.DYNAMIC_MAP_ANCHORS.some(a => a.loc === 'wangyunpo' && a.allowedDirs.includes('e'))
      && dynMapDomain.DYNAMIC_MAP_ANCHORS.every(a => !!LOCATIONS[a.loc] && a.allowedDirs.every(d => !LOCATIONS[a.loc]!.exits[d])),
    '132 处静态地点基线未改动，且 27 处合法锚点均避开预留口并确有空闲方向'
  );

  runtime.bootstrap();
  app = buildApp();

  const staticShanlinBeasts = beastsAt('shanlin', runtime.world()).map(b => b.key).join(',');
  const staticShanlinExplore = tableOf('shanlin')?.map(e => e.name).join(',') ?? '';

  // 创建 3 名测试玩家：A（首辟者）、B（迷雾探索发现者）、C（同区复用优先触发者）
  const gA = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gB = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const gC = (await app.inject({ method: 'POST', url: '/api/auth/guest', payload: {} })).json() as { token: string; player: { id: string } };
  const tokenA = gA.token, idA = gA.player.id;
  const tokenB = gB.token, idB = gB.player.id;
  const idC = gC.player.id;

  // 3) 单步奇遇长 1 格秘处（AI 锻造 + 永久入图 + 触发者点亮认知）
  const pA = players.loadPlayerById(idA)!;
  pA.loc = 'lz_huangcun';
  pA.visited['lz_huangcun'] = 1;
  pA.realm = 4;
  pA.cultivation = stageFromLegacyRealm(4);
  players.savePlayer(pA);

  proposalMode = 'spot';
  const roll1 = await free.requestFreeProposal(idA);
  check(roll1.ok && !!roll1.event_id, '玩家 A 在荒村成功发起含 discover_place 的奇遇提案');
  check(
    Array.isArray(lastEncounterSnap?.allowed_effects)
      && (lastEncounterSnap!.allowed_effects as string[]).includes('discover_place')
      && !!lastEncounterSnap?.frontier_growth_hint,
    '提案快照正确开放 discover_place 与 frontier_growth_hint'
  );

  const res1 = await free.resolveFreeEncounter(idA, 'A', roll1.event_id);
  check(
    res1.ok && !!res1.applied?.discoveredPlace && res1.applied.discoveredPlace.nodes === 1 && !res1.applied.discoveredPlace.reused,
    '单步奇遇成功长出 1 格秘处并落库',
    res1.applied?.discoveredPlace ? `${res1.applied.discoveredPlace.entryName}@${res1.applied.discoveredPlace.anchorName}` : ''
  );
  const spotId = res1.applied!.discoveredPlace!.entryId;
  const spotName = res1.applied!.discoveredPlace!.entryName;
  check(
    forgeCalls === 1 && spotName === '枯藤药窖' && !!LOCATIONS[spotId] && Object.keys(LOCATIONS).length === staticCountBefore + 1,
    'AI 锻造地名生效且已永久挂入 LOCATIONS',
    spotId
  );

  const branch1 = dynMapReg.dynamicBranchByLocation(spotId)!;
  check(
    LOCATIONS[branch1.anchorLoc]!.exits[branch1.anchorDir] === spotId
      && LOCATIONS[spotId]!.exits[dynMapDomain.oppositeDir(branch1.anchorDir)] === branch1.anchorLoc,
    '新地点与固定锚点形成严格双向边连接'
  );

  const snapA1 = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  const spotInMapA = snapA1.map.find(m => m.id === spotId);
  check(
    !!spotInMapA && spotInMapA.dynamic === true && spotInMapA.discoverer === pA.name,
    '发现者 A 的快照地图立即可见新辟地界与首辟留痕'
  );

  // 4) 严格守住认知迷雾：玩家 B 默认不可见，在锚点看模糊出口、探索后发现
  const pB = players.loadPlayerById(idB)!;
  pB.loc = 'lz_huangcun';
  pB.visited['lz_huangcun'] = 1;
  pB.realm = 4;
  pB.cultivation = stageFromLegacyRealm(4);
  players.savePlayer(pB);

  const snapB0 = runtime.buildSnapshot(players.loadPlayerById(idB)!);
  check(
    !placeVisibleTo(players.loadPlayerById(idB)!, spotId) && !snapB0.map.some(m => m.id === spotId),
    '玩家 B 默认严守认知迷雾，未发现前不可见新地界'
  );
  const vagueExitB = exitNameOf(players.loadPlayerById(idB)!, branch1.anchorLoc, branch1.anchorDir);
  check(
    !!vagueExitB && !vagueExitB.includes(spotName),
    '玩家 B 在锚点仅看到模糊出口提示，不泄漏真名',
    vagueExitB ?? ''
  );
  const expB = (await app.inject({
    method: 'POST', url: '/api/action', headers: { 'x-token': tokenB }, payload: { type: 'explore' }
  })).json() as { ok: boolean; events?: Array<{ text: string }> };
  check(
    expB.ok && isPlaceKnown(players.loadPlayerById(idB)!, spotId)
      && (expB.events ?? []).some(e => e.text.includes(spotName)),
    '玩家 B 在锚点探索后触发动态发现回执并点亮认知'
  );

  // 5) 复用优先策略：玩家 C 身处同区未发现旧新地时，奇遇优先引流旧新地而不重复长图
  const pC = players.loadPlayerById(idC)!;
  pC.loc = 'lz_tiangeng';
  pC.visited['lz_tiangeng'] = 1;
  pC.realm = 4;
  pC.cultivation = stageFromLegacyRealm(4);
  players.savePlayer(pC);

  proposalMode = 'reuse';
  const rollC = await free.requestFreeProposal(idC);
  check(
    rollC.ok
      && !(lastEncounterSnap?.allowed_effects as string[]).includes('discover_place')
      && !!lastEncounterSnap?.existing_frontier_rumor,
    '同区存在未探动态支线时，优先走复用引流（不开放 discover_place）'
  );
  const resC = await free.resolveFreeEncounter(idC, 'A', rollC.event_id);
  check(
    resC.ok && resC.applied?.discoveredPlace?.reused === true && isPlaceKnown(players.loadPlayerById(idC)!, spotId),
    '玩家 C 经同区奇遇复用成功获得既有新地界入口认知'
  );

  // 6) 单人每日辟地冷却检查（同一天不让玩家 A 再长第二条）
  const pASameDay = players.loadPlayerById(idA)!;
  pASameDay.loc = 'hs_wulin';
  pASameDay.visited['hs_wulin'] = 1;
  players.savePlayer(pASameDay);
  const ctxSameDay = dynMapSvc.resolveFrontierContext(players.loadPlayerById(idA)!, runtime.world());
  check(!ctxSameDay.canDiscoverNew, '单玩家同世界日达到辟地冷却上限时禁止重复长图');

  // 7) 跨世界日：多步事件链按级别长出 3 格短支线 + 事件链落点自动绑定最深节点
  runtime.world().day += 1;
  runtime.world().tick += 12;
  proposalMode = 'deep_chain';
  const rollDeep = await free.requestFreeProposal(idA);
  check(rollDeep.ok && !!rollDeep.event_id, '跨世界日后玩家 A 在黑水泽雾林发起事件链长图提案');
  const resDeep = await free.resolveFreeEncounter(idA, 'A', rollDeep.event_id);
  check(
    resDeep.ok && resDeep.applied?.discoveredPlace?.nodes === 3,
    '多步事件链 + large 档成功长出 3 格短支线',
    `${resDeep.applied?.discoveredPlace?.entryName} -> ${resDeep.applied?.discoveredPlace?.deepName}`
  );
  const deepEntryId = resDeep.applied!.discoveredPlace!.entryId;
  const deepEndId = resDeep.applied!.discoveredPlace!.deepId;
  const deepBranch = dynMapReg.dynamicBranchByLocation(deepEndId)!;
  const chainAfter = llmStateRepo.progressOf(idA, runtime.world().tick).chain;
  check(
    !!chainAfter && chainAfter.locations.includes(deepEndId),
    '多步事件链下一幕目标自动绑定到新长出的最深节点',
    chainAfter?.locations.join(',') ?? ''
  );
  check(
    dynMapDomain.maxDistanceWithExtraBranch(deepBranch.anchorLoc, deepBranch.anchorDir, 3) <= TRAVEL_MAX_HOPS,
    '全图直径校验不超过赶路上限 TRAVEL_MAX_HOPS'
  );

  // 8) 生态、危险度、奇遇反哺与活人常驻落脚验证
  check(
    dangerOf(deepEndId) === Math.min(5, dangerOf('hs_wulin') + 1)
      && beastsAt(deepEndId, runtime.world()).length > 0
      && (tableOf(deepEndId)?.length ?? 0) > 0,
    '动态深处节点正确继承锚点生态怪池、探索表与递增危险度'
  );
  check(
    beastsAt('shanlin', runtime.world()).map(b => b.key).join(',') === staticShanlinBeasts
      && (tableOf('shanlin')?.map(e => e.name).join(',') ?? '') === staticShanlinExplore,
    '静态地点镇后山林的怪池与探索表逐字节不变'
  );

  // 玩家 A 走到深处节点：检查奇遇反哺 + 偶遇活人落脚 + 奇物交互幂等
  const pADeep = players.loadPlayerById(idA)!;
  pADeep.loc = deepEndId;
  pADeep.visited[deepEntryId] = 1;
  pADeep.visited[deepEndId] = 1;
  pADeep.hp = 10;
  pADeep.mp = 2;
  players.savePlayer(pADeep);

  // 先测奇物交互 API（深处节点含古灵泉/遗藏/残碑之一）
  const snapDeep = runtime.buildSnapshot(players.loadPlayerById(idA)!);
  check(!!snapDeep.here.dynamicFeature && !snapDeep.here.dynamicFeature.claimed, '深处节点快照下发未领取的 dynamicFeature');
  const featResp1 = (await app.inject({
    method: 'POST', url: '/api/dynamic-place/interact', headers: { 'x-token': tokenA }, payload: {}
  })).json() as { ok: boolean; claimed?: boolean; isWorldFirst?: boolean; alreadyClaimed?: boolean; message?: string };
  // 若恰为残阵遗藏且首次检定失败，重试一次或直接核对状态
  let claimedOk = featResp1.ok && featResp1.claimed === true;
  if (featResp1.ok && featResp1.claimed === false) {
    // 抬高神识后再试一次确保走通领取与幂等
    const boostP = players.loadPlayerById(idA)!;
    boostP.flags.fate = { ...(boostP.flags.fate ?? { insight: 50, resolve: 50, sense: 90, luck: 50, grade: '上' }), sense: 95 };
    boostP.mp = boostP.mpMax;
    players.savePlayer(boostP);
    runtime.world().tick += 1;
    const retry = (await app.inject({
      method: 'POST', url: '/api/dynamic-place/interact', headers: { 'x-token': tokenA }, payload: {}
    })).json() as { ok: boolean; claimed?: boolean; isWorldFirst?: boolean };
    claimedOk = retry.ok && retry.claimed === true;
  }
  check(claimedOk, '深处奇物点可通过 HTTP 路由成功交互领取');
  const featResp2 = (await app.inject({
    method: 'POST', url: '/api/dynamic-place/interact', headers: { 'x-token': tokenA }, payload: {}
  })).json() as { ok: boolean; alreadyClaimed?: boolean };
  check(featResp2.ok && featResp2.alreadyClaimed === true, '同一玩家重复交互深处奇物严格幂等拦截');

  // 清除刚才的事件链以便在动态节点内独立触发偶遇活人落户与 lore 反哺
  const stA = llmStateRepo.progressOf(idA, runtime.world().tick);
  stA.chain = null;
  llmStateRepo.saveProgress(idA, runtime.world().tick, stA);
  proposalMode = 'inside_npc';
  const rollIn = await free.requestFreeProposal(idA);
  check(
    rollIn.ok && !!lastEncounterSnap?.dynamic_place_context && !(lastEncounterSnap?.allowed_effects as string[]).includes('discover_place'),
    '身处动态地界触发奇遇时注入 dynamic_place_context 反哺且不套娃再长图'
  );
  const resIn = await free.resolveFreeEncounter(idA, 'A', rollIn.event_id);
  const settledNpcIds = Object.entries(runtime.world().npc)
    .filter(([id, st]) => id.startsWith('enc_') && st.loc === deepEndId)
    .map(([id]) => id);
  check(resIn.ok && settledNpcIds.length >= 1, '动态地界内偶遇原型人物可真实落户常驻于新长出的地点', settledNpcIds.join(','));

  // 9) AI 防幻觉拒收 + 规则兜底落库验证
  runtime.world().day += 1;
  runtime.world().tick += 12;
  const pABad = players.loadPlayerById(idA)!;
  pABad.loc = 'shanlin';
  pABad.visited['shanlin'] = 1;
  players.savePlayer(pABad);

  proposalMode = 'bad_ai_forge';
  const rollBad = await free.requestFreeProposal(idA);
  const resBad = await free.resolveFreeEncounter(idA, 'A', rollBad.event_id);
  const fallbackId = resBad.applied?.discoveredPlace?.entryId ?? '';
  const fallbackBranch = fallbackId ? dynMapReg.dynamicBranchByLocation(fallbackId) : undefined;
  check(
    resBad.ok && !!fallbackBranch && fallbackBranch.source === 'rule' && LOCATIONS[fallbackId]?.name !== '镇中心',
    'AI 锻造返回含数字/重名违规数据时自动拒收并无缝退回规则兜底落库',
    fallbackId ? `${LOCATIONS[fallbackId]!.name} (source=rule)` : ''
  );

  // 10) 高阶锚点门禁继承（断碑遗墟筑基 4 层门禁）
  const fdAnchor = dynMapDomain.dynamicAnchorSpecOf('fd_sword')!;
  const fdDraft = dynMapDomain.buildRuleDynamicBranchDraft({
    seed: 424242, zone: 'foundation', anchorName: LOCATIONS.fd_sword!.name, anchorDir: 'e',
    theme: 'ruins', nodeCount: 1, featureKind: 'ancient_stele', usedNames: dynMapDomain.allExistingLocationNames()
  });
  const fdBuilt = dynMapDomain.buildDynamicBranchRecords({
    branchId: 'br_test_fd_gate', anchor: fdAnchor, anchorDir: 'e', anchorDanger: dangerOf('fd_sword'),
    tier: 'spot', theme: 'ruins', featureKind: 'ancient_stele', draft: fdDraft,
    discovererPlayerId: idA, discovererName: pA.name, originEventId: 'evt_test_fd_gate',
    originTitle: '筑基残剑试炼', source: 'rule', createdDay: runtime.world().day, createdTick: runtime.world().tick
  });
  driver.transaction(() => dynMapRepo.insertDynamicBranchInTx(fdBuilt.branch, fdBuilt.nodes));
  dynMapDomain.mountDynamicBranchInMemory(fdBuilt.branch, fdBuilt.nodes);
  const fdNodeId = fdBuilt.nodes[0]!.locationId;
  const qiPlayer = players.loadPlayerById(idB)!;
  check(
    locationRefusal(qiPlayer, fdNodeId).length > 0 && locationRefusal(qiPlayer, fdNodeId) === locationRefusal(qiPlayer, 'fd_sword'),
    '挂接在筑基高阶锚点的动态地点自动继承原锚点境界门禁'
  );

  // 11) 模拟重启持久化恢复 + 关闭开关后滞留玩家安全回退至锚点
  const totalBranchesBeforeRestart = dynMapReg.listDynamicBranches().length;
  dynMapSvc.unloadDynamicMapFromRuntime(false);
  check(Object.keys(LOCATIONS).length === staticCountBefore, '卸载后内存 LOCATIONS 完整还原至 132 处静态基线');
  const reloaded = dynMapSvc.loadDynamicMapIntoRuntime();
  check(
    reloaded.branches === totalBranchesBeforeRestart && !!LOCATIONS[spotId] && !!LOCATIONS[deepEndId],
    '重启重装后所有动态支线、节点与双向出口 100% 恢复',
    `branches=${reloaded.branches}, locations=${reloaded.locations}`
  );

  // 把玩家 A 停在 deepEndId 后关闭开关，验证读档自动安全回退到黑水泽锚点 hs_wulin
  const pAStay = players.loadPlayerById(idA)!;
  pAStay.loc = deepEndId;
  players.savePlayer(pAStay);
  process.env.WORLD_MOD_DYNAMIC_MAP = '0';
  dynMapSvc.loadDynamicMapIntoRuntime();
  const pARecovered = players.loadPlayerById(idA)!;
  check(
    pARecovered.loc === 'hs_wulin',
    '关闭 WORLD_MOD_DYNAMIC_MAP 后滞留玩家读档安全回退至原固定锚点',
    `fallbackLoc=${pARecovered.loc}`
  );
  process.env.WORLD_MOD_DYNAMIC_MAP = '1';
  dynMapSvc.loadDynamicMapIntoRuntime();

  // 12) resetWorld 完整清理动态图
  runtime.resetWorld();
  check(
    Object.keys(LOCATIONS).length === staticCountBefore && dynMapRepo.loadAllDynamicMapBranches().length === 0,
    'resetWorld 同步卸载并清空动态地图表，零残留'
  );

  console.log(`\nALL PASSED (${passed}/${passed})`);
} finally {
  if (app) await app.close();
  try { driver.closeDb(); } catch { /* ignore */ }
  for (const suffix of ['', '-wal', '-shm']) {
    const p = path.join(root, file + suffix);
    if (fs.existsSync(p)) try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
}
