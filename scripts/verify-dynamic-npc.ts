/** 独立临时库专项验收：阶段一 · 动态 NPC 扩展（开放古风命名 + persona_hint + npc_persona_seed 冻结人设 + 对话/来信/羁绊/再遇反哺）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-dynamic-npc-' + process.pid + '.db';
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
const free = await import('../server/src/game/free-encounter.ts');
const materializer = await import('../server/src/game/encounter-npc-materializer.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const letters = await import('../server/src/game/personal-letter.ts');
const dialogueCtx = await import('../server/src/game/dialogue-context.ts');
const { dossierOf, identityOf, personalityOf } = await import('../server/src/domain/npc-identity.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

const narrative = '青石官道旁古槐荫蔽，风过树梢发出沙沙轻响。路边石凳上歇着一位风尘仆仆的过客，腰间悬着旧玉佩与青布囊，正抬头打量着往来行人。远处镇口炊烟袅袅升起，道旁草叶上还沾着未散尽的晨露，空气里透着几分草木清气。';

let nextProposal: ((loc: string, view: Record<string, unknown>) => Record<string, unknown>) | null = null;
let nextPersonaSeed: (() => unknown) | null = null;
let personaSeedCalls = 0;
let lastEncounterSnapshot: Record<string, unknown> | null = null;

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'npc_persona_seed') {
      personaSeedCalls++;
      const json = nextPersonaSeed ? nextPersonaSeed() : {
        appearance: '青衫洗得微白，腰间悬一只旧铜葫芦',
        speechStyle: '语速偏慢，开口常带几分淡然自嘲',
        backstory: '早年曾在南方小坊市替人抄录丹方，后因战乱流落江湖四处游历',
        obsession: '寻得一处灵气安稳的清静山谷安心筑基'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnapshot = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      const json = nextProposal ? nextProposal(loc, data) : {
        schema_version: 2, event_type: 'social', tone: 'warm', title: '古槐问路', narrative,
        involved_location_id: loc,
        involved_npcs: [{
          kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source',
          name: '沈清秋', persona_hint: '身背旧竹笠，袖口染着淡墨与药香'
        }],
        choices: [
          { id: 'A', label: '引路相助', intent_tag: 'help', risk_level: 'low', cost_hint: '耗费些许工夫', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
          { id: 'B', label: '拱手告辞', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再停留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '山风掠过青石道，一切归于平静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) AI 网关与槽位完整登记检查
  check(
    gateway.isAllowedKind('npc_persona_seed')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('npc_persona_seed') === 'fast'
      && slots.isStructuredKind('npc_persona_seed'),
    'npc_persona_seed 已完整登记于白名单、兜底表与 fast 结构化槽位'
  );

  // 2) 开放命名与 persona_hint 校验边界
  check(
    free.isValidDynamicNpcName('沈清秋')
      && free.isValidDynamicNpcName('顾长川')
      && !free.isValidDynamicNpcName('不存在的人')
      && !free.isValidDynamicNpcName('王掌柜')
      && !free.isValidDynamicNpcName('黑衣人')
      && !free.isValidDynamicNpcName('路人甲')
      && !free.isValidDynamicNpcName('沈3')
      && !free.isValidDynamicNpcName('清')
      && free.isValidDynamicNpcName('旧名', { lockedName: '旧名' })
      && !free.isValidDynamicNpcName('新名', { lockedName: '旧名' }),
    '开放古风姓名校验放行合法新名并严格拦截泛称/重名/数字/改名'
  );

  const sampleWith = (patch: Record<string, unknown>) => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '道旁偶遇', narrative,
    involved_location_id: 'guandao',
    involved_npcs: [{ kind: 'archetype', archetype_id: 'wandering_cultivator', role: 'source', ...patch }],
    choices: [
      { id: 'A', label: '上前搭话', intent_tag: 'talk', risk_level: 'low', cost_hint: '耗费少许精力', check_req: null, effects: [{ type: 'cult_gain', magnitude: 'small' }] },
      { id: 'B', label: '绕道而行', intent_tag: 'avoid', risk_level: 'low', cost_hint: '无甚耗费', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  check(
    free.inspectFreeEncounterProposal(sampleWith({ name: '顾长川', persona_hint: '衣襟沾着松脂，腰挂半枚裂玉' }), { loc: 'guandao', aliveNpcIds: new Set() }).ok
      && !free.inspectFreeEncounterProposal(sampleWith({ name: '顾长川', persona_hint: '系统赠送三枚灵石' }), { loc: 'guandao', aliveNpcIds: new Set() }).ok
      && !free.inspectFreeEncounterProposal(sampleWith({ name: '顾长川', persona_hint: '云'.repeat(37) }), { loc: 'guandao', aliveNpcIds: new Set() }).ok,
    'archetype.persona_hint 合法白描放行，含数字/系统词/超长均被拦截'
  );

  // 3) 启动世界并创建角色，验证「开放姓名奇遇 → 结算落户 → npc_persona_seed AI 深化冻结」
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const guestRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
  const guest = guestRes.json() as { token: string; player: { id: string } };
  const p0 = players.loadPlayerById(guest.player.id)!;
  p0.loc = 'guandao';
  players.savePlayer(p0);

  const rolled = await free.requestFreeProposal(p0.id);
  check(rolled.ok && !!rolled.event_id, '开放古风新名「沈清秋」奇遇提案成功通过校验', rolled.ok ? rolled.event_id : rolled.error);
  const resolved = await free.resolveFreeEncounter(p0.id, 'A', rolled.event_id);
  check(resolved.ok, '奇遇结算成功');

  const npcId = materializer.encounterNpcIdOf('wandering_cultivator', '沈清秋');
  const idBefore = identityOf(w, npcId);
  const perBefore = personalityOf(w, npcId);
  const dossier = dossierOf(w, npcId);
  check(
    !!w.npc[npcId] && !!dossier && dossier.source === 'ai'
      && dossier.appearance.includes('旧铜葫芦')
      && dossier.obsession.includes('筑基')
      && personaSeedCalls === 1,
    '新落户活人已冻结 AI 深化人设档案（npc_persona_seed）',
    `${npcId} source=${dossier?.source}`
  );

  // 4) 幂等性：对已有 AI 档案的活人再次调用不重复烧模型，也不改 identity / personality
  const again = await materializer.enrichDynamicNpcDossier({
    npcId, loc: 'guandao', proposalTitle: '重复测试', choiceLabel: '相助', intentTag: 'help'
  });
  check(
    again.ok && !again.upgraded && again.reason === 'already_ai' && personaSeedCalls === 1
      && JSON.stringify(identityOf(w, npcId)) === JSON.stringify(idBefore)
      && JSON.stringify(personalityOf(w, npcId)) === JSON.stringify(perBefore),
    'npc_persona_seed 具备幂等性，且绝不改动已冻结的 identity 与 personality'
  );

  // 5) 反哺：对话上下文 + 羁绊视图 + 异地来信 + 再遇奇遇上下文
  const freshP = players.loadPlayerById(p0.id)!;
  const voice = dialogueCtx.voiceOf(w, npcId, freshP);
  const replyView = dialogueCtx.replyViewOf(w, freshP, {
    npcId, playerId: freshP.id, playerName: freshP.name, loc: 'guandao',
    playerText: '道友近来可好？', ruleReply: '还好。'
  });
  check(
    !!voice.hint && voice.hint.includes('淡然自嘲')
      && !!replyView && replyView.ruleText.includes('抄录丹方') && replyView.ruleText.includes('筑基'),
    '冻结人设档案已自动反哺对话口吻（voice）与来历执念（past）'
  );

  const bondList = bonds.listNpcBonds(freshP.id);
  const bondItem = bondList.find(b => b.npcId === npcId);
  check(
    !!bondItem?.dossier && bondItem.dossier.source === 'ai' && bondItem.dossier.obsession.includes('筑基'),
    '故人与宿敌只读视图（listNpcBonds）已透出冻结档案'
  );

  // 玩家离开官道去镇中心，验证落户故人寄信带入其执念
  freshP.loc = 'zhenzhong';
  players.savePlayer(freshP);
  letters.deliverLetter(freshP, w);
  const letterEntries = repo.queryChronicle(freshP.id, { kind: 'letter' }).entries;
  check(letterEntries.length >= 1, '新落户活人异地寄出故人首信');
  await app.inject({ method: 'POST', url: '/api/host/letter/open', headers: { 'x-token': guest.token }, payload: { id: letterEntries[0]!.id } });
  const openedLetter = repo.queryChronicle(freshP.id, { kind: 'letter' }).entries[0]!;
  check(
    typeof openedLetter.body === 'string' && openedLetter.body.includes('寻得一处灵气安稳的清静山谷安心筑基'),
    '故人来信自然引用其冻结档案中的当下执念'
  );

  // 玩家回到官道，验证再遇奇遇快照中 present_npcs 携带该活人档案且 existing_dynamic_names 防重名
  freshP.loc = 'guandao';
  players.savePlayer(freshP);
  nextProposal = (loc) => ({
    schema_version: 2, event_type: 'social', tone: 'warm', title: '道旁再逢', narrative,
    involved_location_id: loc,
    involved_npcs: [{ kind: 'npc', id: npcId, role: 'witness' }],
    choices: [
      { id: 'A', label: '叙旧论道', intent_tag: 'talk', risk_level: 'low', cost_hint: '耗费少许工夫', check_req: null, effects: [{ type: 'relation_delta', magnitude: 'small', target: npcId }] },
      { id: 'B', label: '点头致意', intent_tag: 'avoid', risk_level: 'low', cost_hint: '不再多留', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const rolled2 = await free.requestFreeProposal(freshP.id);
  const snapNpcs = (lastEncounterSnapshot?.present_npcs as Array<Record<string, unknown>> | undefined) ?? [];
  const snapSelf = snapNpcs.find(x => x.id === npcId);
  check(
    rolled2.ok && !!snapSelf && String(snapSelf.appearance ?? '').includes('旧铜葫芦')
      && Array.isArray(lastEncounterSnapshot?.existing_dynamic_names)
      && (lastEncounterSnapshot!.existing_dynamic_names as string[]).includes('沈清秋'),
    '再遇奇遇上下文携带在场落户活人的外貌/口吻/执念及已占名字表'
  );
  free.discardFreeEncounter(freshP.id, rolled2.event_id);

  // 6) AI 返回幻觉档案时防线拦截并回落规则档案（保留 persona_hint）
  nextPersonaSeed = () => ({
    appearance: '身穿太古神甲，战力999',
    speechStyle: '开口就提系统面板',
    backstory: '已经突破成功并已赠予玩家灵石',
    obsession: '寻找无敌神剑'
  });
  nextProposal = (loc) => ({
    schema_version: 2, event_type: 'trade', tone: 'warm', title: '山道药客', narrative,
    involved_location_id: loc,
    involved_npcs: [{
      kind: 'archetype', archetype_id: 'herb_gatherer', role: 'source',
      name: '林栖月', persona_hint: '斜挎旧藤篓，眉梢总带着几分山间晨雾气'
    }],
    choices: [
      { id: 'A', label: '公平交易', intent_tag: 'trade', risk_level: 'low', cost_hint: '以物易物', check_req: null, effects: [{ type: 'stones_gain', magnitude: 'small' }] },
      { id: 'B', label: '谢绝离开', intent_tag: 'avoid', risk_level: 'low', cost_hint: '无损抽身', check_req: null, effects: [{ type: 'retreat', magnitude: 'small' }] }
    ]
  });
  const rolled3 = await free.requestFreeProposal(freshP.id);
  check(rolled3.ok, '第二位开放新名「林栖月」奇遇提案通过');
  const resolved3 = await free.resolveFreeEncounter(freshP.id, 'A', rolled3.event_id);
  check(resolved3.ok, '第二位奇遇结算通过');
  const npcId2 = materializer.encounterNpcIdOf('herb_gatherer', '林栖月');
  const d2 = dossierOf(w, npcId2);
  check(
    !!d2 && d2.source === 'rule' && d2.appearance.includes('斜挎旧藤篓'),
    'AI 返回幻觉/数字人设时自动拦截，保留规则兜底并继承 persona_hint'
  );

  // 7) 重载持久化一致
  runtime.bootstrap();
  const wAfter = runtime.world();
  check(
    dossierOf(wAfter, npcId)?.source === 'ai'
      && dossierOf(wAfter, npcId)?.appearance.includes('旧铜葫芦')
      && dossierOf(wAfter, npcId2)?.source === 'rule',
    '服务重启重载后，AI 深化档案与规则兜底档案均完整持久保留'
  );

  console.log(`\n全部 ${results.length} 项阶段一动态 NPC 扩展验收通过。`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
