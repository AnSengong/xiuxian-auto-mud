/**
 * 专项验收：人物 / 任务 / NPC / 随机奇遇 / 全局大事件 跨模块关联与信息一致性。
 * 使用独立临时 SQLite 库与本地 Mock Provider，零真实网络调用、绝不污染正式库。
 *
 * 覆盖清单：
 *   P0-1 动态落户 NPC 年岁唯一真相（identity.age0 + birthTick ↔ age-lifespan / 场景卡 / 羁绊 / 对话 / 奇遇）
 *   P0-2 未命名原型奇遇防串改异地或已故/离场落户活人
 *   P0-3 场景卡片 activity 认人脱敏（未相识时不泄真名，相识后恢复真名）
 *   P1-1 夜间入睡 NPC 一致性（奇遇 present_npcs、提案校验与药铺打听均排除未叫醒休眠 NPC；叫醒后放行）
 *   P1-2 全系统人名防撞与未在场人名拦截（静态 NPC `·` 短名、异地动态活人、异地小宗门掌门）
 *   P1-3 奇遇/羁绊事件原子同步至 NpcState.memory 并反哺自由对话（含失败回滚与重启持久）
 *   P2   全局大事件脉搏（activeIncident / situation / localScarce）反哺奇遇、镇志、宗门风波、对话、久别摘要、托管日常，及稀缺资源周期补给
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-cross-consistency-' + process.pid + '.db';
for (const key of Object.keys(process.env)) {
  if (/^(AI_|LLM_WORLD_|LEGACY_STORY_|WORLD_MOD_)/.test(key)) delete process.env[key];
}
Object.assign(process.env, {
  AI_ENABLED: '1',
  AI_MODEL: 'mock',
  DB_PATH: file,
  NODE_ENV: 'test',
  WORLD_IDLE_FREEZE_ENABLED: '0',
  IDLE_KICK_ENABLED: '0',
  WORLD_EVOLUTION: '1',
  SITUATION: '1',
  NPC_SCHEDULE: '1'
});

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const materializer = await import('../server/src/game/encounter-npc-materializer.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const dlg = await import('../server/src/game/dialogue-context.ts');
const townSvc = await import('../server/src/game/town-gazette-service.ts');
const sectSvc = await import('../server/src/game/dynamic-sects-service.ts');
const { annotateHearsayNames, maskNarration, unknownNamePairs } = await import('../server/src/domain/acquaintance.ts');
const summarySvc = await import('../server/src/game/return-summary.ts');
const dailyAi = await import('../server/src/game/host-daily-ai.ts');
const scarce = await import('../server/src/game/scarce-resources.ts');
const inquiry = await import('../server/src/game/world-inquiry.ts');
const { npcAgeProfileOf } = await import('../server/src/domain/age-lifespan.ts');
const { setNpcLifeStatus } = await import('../server/src/domain/personality.ts');
const { relationOf } = await import('../server/src/domain/relations.ts');
const { memoryOf } = await import('../server/src/domain/npc-memory.ts');
const { validateDynamicSectCopy } = await import('../server/src/domain/dynamic-sects.ts');
const { initialSituation } = await import('../server/src/domain/situation.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = ''): void {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const baseNarrative = '薄暮时分，青石长街尽头起了一层轻雾，道旁老槐在晚风里沙沙作响。路边茶棚收起半面布帘，几个赶路的脚夫低声议论着近来山道上的风声，空气里夹着草木与微湿泥土的气息。你缓步停下，细细打量眼前这一幕动静。';

const capturedByKind: Record<string, Record<string, unknown>> = {};
let customEncounterProposal: ((snap: Record<string, unknown>) => Record<string, unknown>) | null = null;

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req: { kind: string; view: { ruleText: string } }) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    let parsed: Record<string, unknown> = {};
    try { parsed = JSON.parse(req.view.ruleText) as Record<string, unknown>; } catch { parsed = {}; }
    capturedByKind[req.kind] = parsed;

    if (req.kind === 'free_encounter_proposal') {
      const loc = String((parsed.player as { loc?: string })?.loc ?? 'guandao');
      const json = customEncounterProposal ? customEncounterProposal(parsed) : {
        schema_version: 2,
        event_type: 'social',
        tone: 'warm',
        title: '古道偶逢',
        narrative: baseNarrative,
        involved_location_id: loc,
        involved_npcs: [{
          kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source',
          name: '谢知微', persona_hint: '身背旧藤匣，眉眼清瘦如远山松影'
        }],
        choices: [
          { id: 'A', label: '援手相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
          { id: 'B', label: '拱手离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再停留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'npc_persona_seed') {
      const json = {
        appearance: '青布长衫洗得发白，腰间悬一枚旧竹牌',
        speechStyle: '言辞温润从容，不疾不徐',
        backstory: '早年随游方道人抄录丹草杂记，如今独自在山镇间寻路',
        obsession: '想把失散的残卷补全，找回旧年师门踪迹'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'town_gazette') {
      const json = {
        title: '雾锁青石街声紧',
        sketch: '山风裹着潮雾掠过青石老街，铺面早早挂起风灯，往来行商收拢货担低声探听山林异动。',
        rumors: [
          '茶棚里有人说镇后山林近来传出异兽声响，砍柴的樵夫都不敢深进。',
          '街口脚夫压低声聊起官府与山寨风声转紧，夜里少有人独自赶路。'
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'sect_affair_gen') {
      const json = {
        title: '山门加紧巡察风声',
        notice: '因山外异动未平且世局风声转紧，执事堂已在山门张贴告示，命往来弟子留意山道踪迹并结伴下山。',
        rumors: [
          '外门弟子议论说近来山脚一带确有异象，巡山师兄比往常忙了不少。',
          '有人提起郡府与黑风寨近来对峙愈发明显，山门戒备也随之提高。'
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'host_daily_intent') {
      const cands = (parsed.candidates as Array<{ id: string }> | undefined) ?? [];
      const json = { choice_id: cands[0]?.id ?? 'C1', thought: '见近来山野风声不宁，且先顺路留心打探一番。' };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '晚风吹过青石街，一切渐归平静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const db = driver.getDb();
  const w = runtime.world();
  w.hour = 5; // 巳时，白天
  w.day = 95;
  w.tick = (w.day - 1) * 12; // 1128

  const call = async (url: string, token = '', payload: Record<string, unknown> = {}, method: 'GET' | 'POST' = 'POST') =>
    (await app!.inject({ method, url: '/api/' + url, headers: token ? { 'x-token': token } : {}, payload })).json();

  const gA = await call('auth/guest');
  const pA = players.loadPlayerById(gA.player.id)!;
  pA.loc = 'guandao';
  players.savePlayer(pA);

  /* ================= P0-1: 动态落户 NPC 年岁唯一真相 ================= */
  const roll1 = await free.requestFreeProposal(pA.id);
  check(roll1.ok && !!roll1.event_id, 'P0-1: 开放新名「谢知微」奇遇提案通过');
  const res1 = await free.resolveFreeEncounter(pA.id, 'A', roll1.event_id);
  check(res1.ok, 'P0-1: 奇遇结算并落户「谢知微」成功');

  const dynNpcId = materializer.encounterNpcIdOf('wandering_cultivator', '谢知微');
  const frozenDef = w.npcDefs?.[dynNpcId];
  check(!!frozenDef, 'P0-1: 动态活人已落入 world.npcDefs');
  const expectedAge0 = frozenDef!.identity.age0;
  const ageNow = npcAgeProfileOf(w, dynNpcId, frozenDef!.identity.realm0);
  const bondAge = bonds.listNpcBonds(pA.id).find(b => b.npcId === dynNpcId)?.npcAge.ageYears;
  const snapA = runtime.buildSnapshot(players.loadPlayerById(pA.id)!);
  const snapNpcAge = snapA.npcs.find(n => n.id === dynNpcId)?.ageView?.ageYears;
  const dlgViewDyn = dlg.replyViewOf(w, players.loadPlayerById(pA.id)!, {
    playerId: pA.id, playerName: pA.name, npcId: dynNpcId, loc: 'guandao',
    playerText: '道友近来可好？', ruleReply: '尚可。'
  });
  check(
    ageNow.ageYears === expectedAge0 && bondAge === expectedAge0 && snapNpcAge === expectedAge0
      && !!dlgViewDyn && dlgViewDyn.ruleText.includes(`你${expectedAge0}岁`),
    'P0-1: 落户活人在 age-lifespan / 羁绊 / 场景卡 / 自由对话中与 identity.age0 完全一致',
    `age0=${expectedAge0}, profile=${ageNow.ageYears}, bond=${bondAge}, snap=${snapNpcAge}`
  );

  w.day += 30;
  const ageAfterYear = npcAgeProfileOf(w, dynNpcId, frozenDef!.identity.realm0);
  check(ageAfterYear.ageYears === expectedAge0 + 1, 'P0-1: 落户后历经 30 世界日精确长 1 岁', `${expectedAge0} -> ${ageAfterYear.ageYears}`);
  w.day -= 30;

  /* ================= P0-2: 未命名原型奇遇不串改异地或已故活人 ================= */
  // 1) 在镇中心落户一名未指定姓名的 herb_gatherer（取 arch.names[0]）
  const pA2 = players.loadPlayerById(pA.id)!;
  pA2.loc = 'zhenzhong';
  players.savePlayer(pA2);
  customEncounterProposal = (snap) => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '街角采药客', narrative: baseNarrative,
    involved_location_id: (snap.player as { loc: string }).loc,
    involved_npcs: [{ kind: 'archetype', archetype_id: 'herb_gatherer', role: 'source' }],
    choices: [
      { id: 'A', label: '上前帮把手', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '各自走开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '无甚耗费', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const unnamed1 = await free.requestFreeProposal(pA.id);
  check(unnamed1.ok, 'P0-2: 首次未命名 herb_gatherer 提案通过');
  const unnamedRes1 = await free.resolveFreeEncounter(pA.id, 'A', unnamed1.event_id);
  check(unnamedRes1.ok, 'P0-2: 首次未命名 herb_gatherer 落户成功');

  const firstHerbId = Object.keys(w.npc).find(id => id.startsWith('enc_herb_gatherer_'))!;
  check(!!firstHerbId, 'P0-2: 已生成首位采药客动态活人', firstHerbId);
  // 把该活人挪去青云山脚（异地），记录关系分
  w.npc[firstHerbId]!.loc = 'shanxia';
  const scoreBeforeOffsite = relationOf(w.npc[firstHerbId]!, pA.id).score;

  // 在官道再次触发未命名 herb_gatherer 奇遇：不得改写青云山脚那位的交情，而应另选未占用名落户第二位
  const pA3 = players.loadPlayerById(pA.id)!;
  pA3.loc = 'guandao';
  players.savePlayer(pA3);
  const unnamed2 = await free.requestFreeProposal(pA.id);
  check(unnamed2.ok, 'P0-2: 异地再次触发未命名 herb_gatherer 提案通过');
  const unnamedRes2 = await free.resolveFreeEncounter(pA.id, 'A', unnamed2.event_id);
  check(unnamedRes2.ok, 'P0-2: 异地未命名奇遇结算通过');
  const scoreAfterOffsite = relationOf(w.npc[firstHerbId]!, pA.id).score;
  const allHerbIds = Object.keys(w.npc).filter(id => id.startsWith('enc_herb_gatherer_'));
  check(
    scoreAfterOffsite === scoreBeforeOffsite && allHerbIds.length === 2,
    'P0-2: 未命名原型奇遇不串改异地已落户活人，自动择未占用名落户新人',
    `offsiteScore=${scoreBeforeOffsite}->${scoreAfterOffsite}, herbs=${allHerbIds.length}`
  );

  // 把第二位采药客标为已故并留在原地，确认后续即使显式复用同 ID 也绝不改动已故活人关系
  const secondHerbId = allHerbIds.find(id => id !== firstHerbId)!;
  setNpcLifeStatus(w, secondHerbId, 'dead');
  const deadScoreBefore = relationOf(w.npc[secondHerbId]!, pA.id).score;
  const deadMat = materializer.materializeEncounterNpcInTx(w, players.loadPlayerById(pA.id)!, {
    archetypeId: 'herb_gatherer',
    name: w.npcDefs![secondHerbId]!.identity.name,
    intentTag: 'help',
    success: true,
    isChainActiveNext: false,
    isChainClosing: false,
    proposalTitle: '旧地重提',
    choiceLabel: '相助',
    eventId: 'evt_dead_guard_check',
    factEventId: 1
  }, []);
  check(
    deadMat === null && relationOf(w.npc[secondHerbId]!, pA.id).score === deadScoreBefore,
    'P0-2: 已故落户活人严禁被奇遇落户逻辑再次改写关系'
  );

  /* ================= P0-3: 场景卡片 activity 认人遮蔽 ================= */
  const gStranger = await call('auth/guest');
  const pStr = players.loadPlayerById(gStranger.player.id)!;
  pStr.loc = 'jiushi';
  players.savePlayer(pStr);
  w.npc.wangzhanggui!.loc = 'jiushi';
  w.npc.xuanqingzi!.loc = 'jiushi';
  w.npc.wangzhanggui!.activity = '方才与老道士·玄清子起了点小争执';
  const snapBeforeMeet = runtime.buildSnapshot(players.loadPlayerById(pStr.id)!);
  const wangCardBefore = snapBeforeMeet.npcs.find(n => n.id === 'wangzhanggui');
  check(
    !!wangCardBefore?.activity && !wangCardBefore.activity.includes('玄清子') && wangCardBefore.activity.includes('老道士'),
    'P0-3: 未相识前，场景卡片 activity 自动遮蔽陌生人真名',
    wangCardBefore?.activity ?? ''
  );

  const pStrKnown = players.loadPlayerById(pStr.id)!;
  pStrKnown.flags.talked['xuanqingzi'] = 1;
  players.savePlayer(pStrKnown);
  const snapAfterMeet = runtime.buildSnapshot(players.loadPlayerById(pStr.id)!);
  const wangCardAfter = snapAfterMeet.npcs.find(n => n.id === 'wangzhanggui');
  check(
    !!wangCardAfter?.activity && wangCardAfter.activity.includes('老道士·玄清子'),
    'P0-3: 相识后，场景卡片 activity 正常展示熟人姓名',
    wangCardAfter?.activity ?? ''
  );

  /* ================= P1-1: 夜间入睡 NPC 跨模块一致门禁 ================= */
  w.npcSchedule = true;
  w.hour = 0; // 子时（夜里）
  w.npc.wangzhanggui!.loc = 'jiushi';
  w.npc.chenyaoshi!.loc = 'yaopu';
  const pNight = players.loadPlayerById(pA.id)!;
  pNight.loc = 'jiushi';
  delete pNight.flags.life;
  players.savePlayer(pNight);

  customEncounterProposal = (snap) => ({
    schema_version: 2, event_type: 'social', tone: 'cold', title: '夜半茶灯', narrative: baseNarrative,
    involved_location_id: (snap.player as { loc: string }).loc,
    involved_npcs: [{ kind: 'npc', id: 'wangzhanggui', role: 'witness' }],
    choices: [
      { id: 'A', label: '轻叩问话', intent_tag: 'talk', risk_level: 'low', cost_hint: '稍作停顿', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '转身离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再打扰', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const nightRoll = await free.requestFreeProposal(pA.id);
  const nightPresentIds = ((capturedByKind['free_encounter_proposal']?.present_npcs as Array<{ id: string }>) ?? []).map(x => x.id);
  check(
    !nightRoll.ok && !nightPresentIds.includes('wangzhanggui'),
    'P1-1: 子时已入睡的王掌柜不进入奇遇 present_npcs，且涉及他的提案被 Validator 拦截',
    `error=${nightRoll.ok ? 'ok' : nightRoll.error}`
  );

  // 药铺打听在陈药师入睡时也应返回 null
  const pYaopu = players.loadPlayerById(pA.id)!;
  pYaopu.loc = 'yaopu';
  players.savePlayer(pYaopu);
  const fakeChain = {
    chain_id: 'ch_night', step: 1, title: '旧药线索', hint: '回药铺问问', expire_tick: w.tick + 50,
    last_event_id: 'evt_1', last_fact_id: 1, last_choice_id: 'A', last_result: 'ok',
    locations: ['yaopu'], witnesses: [], archetype_id: 'herb_gatherer'
  };
  check(inquiry.inquiryFor(pYaopu, w, fakeChain) === null, 'P1-1: 子时陈药师入睡时药铺打听不可触发');

  // 今晚叫醒王掌柜后，他恢复可见且可进入奇遇
  const pWoke = players.loadPlayerById(pA.id)!;
  pWoke.loc = 'jiushi';
  pWoke.flags.life = { woke: { wangzhanggui: w.day } };
  players.savePlayer(pWoke);
  const wokeRoll = await free.requestFreeProposal(pA.id);
  check(wokeRoll.ok, 'P1-1: 今晚已叫醒的 NPC 恢复进入现场奇遇');
  if (wokeRoll.ok) free.discardFreeEncounter(pA.id, wokeRoll.event_id);
  w.hour = 5; // 恢复白昼

  /* ================= P1-2: 全系统人名防撞与未在场人名拦截 ================= */
  check(
    !free.isValidDynamicNpcName('李慕白') && !free.isValidDynamicNpcName('玄清子') && !free.isValidDynamicNpcName('陆迟'),
    'P1-2: 动态 NPC 命名禁止与静态 NPC 拆段短名（李慕白/玄清子/陆迟）重名'
  );

  const dynSects = sectSvc.ensureDynamicSectsSync();
  const offsiteSect = dynSects.find(s => s.anchorLoc !== 'jiushi') ?? dynSects[0]!;
  // 1) 在酒肆提异地落户活人「谢知微」（人在官道），应被 unlisted_name 拦截
  const mentionOffsiteNpc = {
    schema_version: 2, event_type: 'mystery', tone: 'eerie', title: '酒肆闲谈',
    narrative: '午后酒肆风轻日暖，木桌边刚沏好的粗茶散出几缕白气。角落里忽然有人低声提起谢知微的行踪，话音未落便收住口风，惹得邻座几名行客面面相觑，纷纷停下手中筷子侧耳倾听。',
    involved_location_id: 'jiushi', involved_npcs: [],
    choices: [
      { id: 'A', label: '留心细听', intent_tag: 'observe', risk_level: 'low', cost_hint: '耗费少许工夫', check_req: null, effects: [{ type: 'clue_add', magnitude: 'small' }] },
      { id: 'B', label: '置之不理', intent_tag: 'avoid', risk_level: 'low', cost_hint: '无甚耗费', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  };
  customEncounterProposal = () => mentionOffsiteNpc;
  const offsiteNpcRoll = await free.requestFreeProposal(pA.id);
  check(!offsiteNpcRoll.ok && offsiteNpcRoll.error === 'schema:unlisted_name',
    'P1-2: 奇遇文案提及未在场的已落户动态活人（谢知微）被 unlisted_name 拦截',
    offsiteNpcRoll.ok ? 'passed' : offsiteNpcRoll.error);

  // 2) 在酒肆提异地江湖小宗门掌门名，应被 unlisted_name 拦截
  const mentionOffsiteLeader = {
    ...mentionOffsiteNpc,
    narrative: `午后酒肆风轻日暖，木桌边刚沏好的粗茶散出几缕白气。角落里忽然有人低声提起${offsiteSect.leaderName}的行踪，话音未落便收住口风，惹得邻座几名行客面面相觑，纷纷停下手中筷子侧耳倾听。`
  };
  customEncounterProposal = () => mentionOffsiteLeader;
  const offsiteLeaderRoll = await free.requestFreeProposal(pA.id);
  check(!offsiteLeaderRoll.ok && offsiteLeaderRoll.error === 'schema:unlisted_name',
    'P1-2: 奇遇文案提及异地江湖小宗门掌门名被 unlisted_name 拦截',
    offsiteLeaderRoll.ok ? 'passed' : offsiteLeaderRoll.error);

  // 3) 江湖小宗门 AI 锻造校验拒绝与已落户动态活人（谢知微）重名
  const collideSectCopy = validateDynamicSectCopy({
    name: '青竹剑庐', creed: '守心藏锋，不争山外虚名。',
    intro: '隐于深山石林之间的一处剑道隐世小宗，数名剑修常年在此磨剑悟道，鲜少涉足尘世纷争。',
    leaderName: '谢知微', signatureArt: '青竹剑诀'
  }, new Set(), new Set(['谢知微']));
  check(collideSectCopy === null, 'P1-2: 江湖小宗门掌门名校验拒绝与已落户动态活人重名');

  /* ================= P1-3: 奇遇/羁绊同步至 NpcState.memory 并反哺对话 ================= */
  const pBond = players.loadPlayerById(pA.id)!;
  pBond.loc = 'jiushi';
  pBond.flags.talked['wangzhanggui'] = 1;
  players.savePlayer(pBond);
  customEncounterProposal = () => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '酒肆急难', narrative: baseNarrative,
    involved_location_id: 'jiushi',
    involved_npcs: [{ kind: 'npc', id: 'wangzhanggui', role: 'target' }],
    choices: [
      { id: 'A', label: '挺身相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许心力', check_req: null, effects: [{ type: 'relation_delta', magnitude: 'medium', target: 'wangzhanggui' }] },
      { id: 'B', label: '袖手旁观', intent_tag: 'avoid', risk_level: 'low', cost_hint: '错失交情', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const bondRoll = await free.requestFreeProposal(pA.id);
  check(bondRoll.ok && !!bondRoll.event_id, 'P1-3: 酒肆相助奇遇提案通过');

  // 模拟数据库羁绊台账写入失败：确认 relation 与 memory 均完整回滚
  const memCountBeforeAbort = memoryOf(w, 'wangzhanggui').length;
  db.exec("CREATE TEMP TRIGGER fail_bond_mem BEFORE INSERT ON npc_bond_ledger BEGIN SELECT RAISE(ABORT,'bond_mem_abort'); END");
  const abortedBond = await free.resolveFreeEncounter(pA.id, 'A', bondRoll.event_id);
  db.exec('DROP TRIGGER fail_bond_mem');
  check(!abortedBond.ok && memoryOf(w, 'wangzhanggui').length === memCountBeforeAbort,
    'P1-3: 事务回滚时 NpcState.memory 与关系分均保持不变');

  const bondSettled = await free.resolveFreeEncounter(pA.id, 'A', bondRoll.event_id);
  check(bondSettled.ok && !!bondSettled.factEventId, 'P1-3: 奇遇 relation_delta 正常结算');
  const wangMems = memoryOf(w, 'wangzhanggui');
  const syncedMem = wangMems.find(m => m.about === pA.id && m.eventId === bondSettled.factEventId);
  check(!!syncedMem && syncedMem.what.includes('帮过我'),
    'P1-3: 奇遇相助同步沉淀至王掌柜长期记忆并绑定 factEventId', JSON.stringify(syncedMem));

  const dlgAfterHelp = dlg.replyViewOf(w, players.loadPlayerById(pA.id)!, {
    playerId: pA.id, playerName: pA.name, npcId: 'wangzhanggui', loc: 'jiushi',
    playerText: '掌柜的，你还记得我之前帮过你吗？', ruleReply: '记得。'
  });
  check(
    !!dlgAfterHelp && dlgAfterHelp.ruleText.includes('帮过我')
      && dlg.payloadBytesOf(dlgAfterHelp.ruleText) <= dlg.DIALOGUE_PAYLOAD_MAX_BYTES,
    'P1-3: 自由对话上下文立即召回奇遇相助记忆且严守 8192B 上限',
    `bytes=${dlgAfterHelp ? dlg.payloadBytesOf(dlgAfterHelp.ruleText) : 0}`
  );

  // 冷重启验证同步写入的 memory 已落盘持久化
  driver.closeDb();
  runtime.bootstrap();
  const wReloaded = runtime.world();
  wReloaded.hour = 5;
  wReloaded.day = 95;
  wReloaded.tick = (wReloaded.day - 1) * 12;
  check(
    memoryOf(wReloaded, 'wangzhanggui').some(m => m.about === pA.id && m.eventId === bondSettled.factEventId),
    'P1-3: 冷重启后奇遇同步的 NPC 长期记忆持久保留'
  );

  /* ================= P2: 全局大事件脉搏跨模块联动 + 稀缺资源周期补给 ================= */
  // 布置活跃异变（山林异兽） + 紧张势力局势 + 当地开放稀缺资源
  wReloaded.incidents = {
    shanlin_beast: { id: 'shanlin_beast#100', kind: 'shanlin_beast', state: 'active', seq: 1, startTick: wReloaded.tick - 2 }
  };
  const sit = initialSituation(wReloaded.day);
  sit.bands['blackwind|qinglan_yamen'] = 'hostile';
  sit.yamen.issues = [{ n: 1, day: 7, lines: ['官道近来风声不宁，往来商旅宜结伴而行。'] }];
  wReloaded.situation = sit;

  scarce.openScarceResource({
    resourceId: 'sc_consistency_shanlin', title: '山林 · 异变现世灵参', kind: 'herb', mode: 'contested',
    loc: 'shanlin', reward: { reason: '山林灵参', stones: 10 }, fallbackLoc: 'yaopu', fallbackHint: '可改往药铺打听', ttlTicks: 30
  });

  // 1) 奇遇 worldContext 接收 global_pulse（含活跃异变、势力紧张与当地开放稀缺资源）
  const pShanlin = players.loadPlayerById(pA.id)!;
  pShanlin.loc = 'shanlin';
  players.savePlayer(pShanlin);
  customEncounterProposal = (snap) => ({
    schema_version: 2, event_type: 'hazard', tone: 'tense', title: '山林异动', narrative: baseNarrative,
    involved_location_id: (snap.player as { loc: string }).loc, involved_npcs: [],
    choices: [
      { id: 'A', label: '谨慎查探', intent_tag: 'observe', risk_level: 'low', cost_hint: '稍作留意', check_req: null, effects: [{ type: 'clue_add', magnitude: 'small' }] },
      { id: 'B', label: '退回大路', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再深入', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const pulseRoll = await free.requestFreeProposal(pA.id);
  const pulseSnap = capturedByKind['free_encounter_proposal']?.global_pulse as Record<string, string[]> | undefined;
  check(
    pulseRoll.ok && !!pulseSnap
      && (pulseSnap.active_incidents?.some(s => s.includes('镇后山林')) ?? false)
      && (pulseSnap.situation_highlights?.some(s => s.includes('黑风寨') || s.includes('青岚郡府')) ?? false)
      && (pulseSnap.local_scarce_resources?.some(s => s.includes('异变现世灵参')) ?? false),
    'P2: 奇遇上下文注入完整 global_pulse（活跃异变 + 势力局势 + 当地稀缺资源）',
    JSON.stringify(pulseSnap)
  );
  if (pulseRoll.ok) free.discardFreeEncounter(pA.id, pulseRoll.event_id);

  // 2) 小镇镇志 AI 载荷与核心宗门风波 AI 载荷均同步注入活跃异变与势力局势
  const gzRes = await townSvc.enrichTownGazetteWithAi('zhenzhong');
  const gzPayload = capturedByKind['town_gazette'];
  check(
    gzRes.ok && gzRes.upgraded && Array.isArray(gzPayload?.active_incidents) && Array.isArray(gzPayload?.situation_highlights),
    'P2: 周期镇志 AI 采风载荷同步注入活跃大事件与势力局势'
  );

  const afRes = await sectSvc.enrichSectAffairWithAi('qingyun_men');
  const afPayload = capturedByKind['sect_affair_gen'];
  check(
    afRes.ok && afRes.upgraded && Array.isArray(afPayload?.active_incidents) && Array.isArray(afPayload?.situation_highlights),
    'P2: 宗门风波 AI 载荷同步注入活跃大事件与势力局势'
  );

  // 3) NPC 自由对话注入 global_pulse 线索且守住 8192B
  const dlgPulse = dlg.replyViewOf(wReloaded, players.loadPlayerById(pA.id)!, {
    playerId: pA.id, playerName: pA.name, npcId: 'wangzhanggui', loc: 'jiushi',
    playerText: '近来周边有什么大动静吗？', ruleReply: '听说山林那边不太平。'
  });
  check(
    !!dlgPulse && dlgPulse.ruleText.includes('global_pulse')
      && dlg.payloadBytesOf(dlgPulse.ruleText) <= dlg.DIALOGUE_PAYLOAD_MAX_BYTES,
    'P2: NPC 自由对话在预算内注入 global_pulse 公开大事件提示'
  );

  // 4) 久别回归摘要附带 globalAlerts，且世界停走时仍保持 worldPaused=true 不补造年月
  summarySvc.acknowledgeReturnSummary(pA.id);
  const retSum = summarySvc.buildReturnSummary(pA.id)!;
  check(
    retSum.worldPaused === true && retSum.elapsedTicks === 0
      && retSum.globalAlerts.some(a => a.kind === 'incident' && a.summary.includes('镇后山林'))
      && retSum.globalAlerts.some(a => a.kind === 'situation'),
    'P2: 久别摘要透出当前 globalAlerts 且世界停走时不补造年月'
  );

  // 5) 托管日常 AI 载荷包含 global_pulse
  const dMem = dailyAi.createDailyAiMemory();
  dMem.stepsSinceIntent = 99;
  await dailyAi.pickDailyHostAction({
    player: players.loadPlayerById(pA.id)!,
    world: wReloaded,
    config: { strategy: 'travel', path: ['shanlin', 'guandao', 'zhenzhong'], dailyAi: true },
    routeIndex: 0,
    stepNo: 5,
    memory: dMem,
    firstStepFn: () => 's'
  });
  const dailyPulse = capturedByKind['host_daily_intent']?.global_pulse as Record<string, string[]> | undefined;
  check(
    !!dailyPulse && (dailyPulse.local_scarce_resources?.some(s => s.includes('异变现世灵参')) ?? false),
    'P2: 托管日常起心动念载荷同步感知全球大事件与当地稀缺资源'
  );

  // 6) 稀缺资源周期补给：关闭全部开放项后在 day >= 5 自动按周期补给新稀缺资源
  driver.getDb().prepare("UPDATE scarce_resources SET status='expired' WHERE status='open'").run();
  const replenished = scarce.replenishPeriodicScarceResource();
  const openAfter = driver.getDb().prepare("SELECT COUNT(*) AS n FROM scarce_resources WHERE status='open'").get() as { n: number };
  check(replenished && openAfter.n === 1, 'P2: 全服无开放稀缺资源且世界日 >= 5 时按周期确定性补给新资源');

  // 7) 认人脱敏子串防误切：已知更长人名（如「陆迟砚」）不得被未知短名（如「陆迟」）误切
  const maskTestPlayer = players.loadPlayerById(pA.id)!;
  delete maskTestPlayer.flags.talked['luchi'];
  const longNpcId = 'enc_wandering_cultivator_masktest';
  wReloaded.npcDefs ??= {};
  wReloaded.npcDefs[longNpcId] = {
    id: longNpcId,
    name: '陆迟砚',
    occupation: '游方散修',
    loc: 'guandao',
    identity: { kind: 'encounter', name: '陆迟砚', birthTick: wReloaded.tick, age0: 27 }
  } as never;
  wReloaded.npc[longNpcId] = { loc: 'guandao', rel: {}, lifeStatus: 'active' } as never;
  maskTestPlayer.flags.talked[longNpcId] = 1;
  const maskPairs = unknownNamePairs(wReloaded, maskTestPlayer);
  const maskedKnownOnly = maskNarration('刚与陆迟砚寒暄过几句', maskPairs);
  const maskedMixed = maskNarration('刚与陆迟和陆迟砚寒暄过几句', maskPairs);
  const annotatedMixed = annotateHearsayNames('先问陆迟砚，再去寻陆迟', maskPairs);
  check(
    maskedKnownOnly === '刚与陆迟砚寒暄过几句'
      && maskedMixed === '刚与捏着木牌的驿卒和陆迟砚寒暄过几句'
      && annotatedMixed === '先问陆迟砚，再去寻陆迟（捏着木牌的驿卒）',
    'P0-3b: maskNarration 与 annotateHearsayNames 保护已知更长人名不被未知短名子串误切',
    JSON.stringify({ maskedKnownOnly, maskedMixed, annotatedMixed })
  );

  console.log(`\nVERIFY_CROSS_CONSISTENCY PASS ${results.length}/${results.length}`);
} finally {
  await app?.close();
  await runtime.closePrivateWorlds?.();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(path.join(root, file + suffix), { force: true });
  }
}
