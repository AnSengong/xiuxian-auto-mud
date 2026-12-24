/** 独立临时库专项验收：阶段四 · 宗门随机化（核心宗门周期风波 + 江湖随机中小宗门/洞府 + 互动立场与全链路反哺）。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = 'data/verify-dynamic-sects-' + process.pid + '.db';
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
const sectDomain = await import('../server/src/domain/dynamic-sects.ts');
const sectSvc = await import('../server/src/game/dynamic-sects-service.ts');
const free = await import('../server/src/game/free-encounter.ts');
const dialogueCtx = await import('../server/src/game/dialogue-context.ts');

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(cond: unknown, name: string, detail = '') {
  if (!cond) throw new Error(`[FAIL] ${name}${detail ? ' · ' + detail : ''}`);
  results.push({ name, ok: true, detail });
  console.log(`[PASS] ${name}${detail ? ' · ' + detail : ''}`);
}

let affairAiCalls = 0;
let forgeAiCalls = 0;
let nextAffairReply: (() => unknown) | null = null;
let nextSectForgeReply: (() => unknown) | null = null;
let lastEncounterSnap: Record<string, unknown> | null = null;
const narrative = '山门青石阶在云气里隐约浮现，松风阵阵拂过旧牌坊。几名身着素袍的弟子正低声交谈，石壁上刻着沧桑的旧剑痕，山间空气格外清冽。';

gateway.setAiProvider({
  id: 'mock',
  model: 'mock',
  async call(req) {
    const reply = { ok: true, provider: 'mock', model: 'mock', latencyMs: 1 };
    if (req.kind === 'sect_affair_gen') {
      affairAiCalls++;
      const json = nextAffairReply ? nextAffairReply() : {
        title: '青云丹炉急收山草',
        notice: '青云宗丹房近日炉火连明，执事已在演武台旁张榜收罗品相洁净的山野灵草，外门弟子纷纷往林间寻苗。',
        rumors: [
          '听说丹房执事这回给的价钱公道，不少外门同门清晨便结伴下山采药去了。',
          '有人悄悄提起，似是内门几位师兄临近破境，丹药用度比往季紧了许多。'
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'dynamic_sect_forge') {
      forgeAiCalls++;
      const json = nextSectForgeReply ? nextSectForgeReply() : {
        name: '听松小筑',
        creed: '听松问心，守拙养剑，不逐浮名。',
        intro: '隐在望云坡山岚深处的清雅别院，石阶两侧遍植老松，檐角风铃随山风轻响，常有散修慕名登门求教。',
        leaderName: '裴知远',
        signatureArt: '松涛回风剑'
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    if (req.kind === 'free_encounter_proposal') {
      const data = JSON.parse(req.view.ruleText) as Record<string, unknown>;
      lastEncounterSnap = data;
      const loc = String((data.player as Record<string, unknown>).loc);
      const json = {
        schema_version: 2, event_type: 'trial', tone: 'grand', title: '山门试问', narrative,
        involved_location_id: loc,
        involved_npcs: [],
        choices: [
          {
            id: 'A', label: '凝神应试', intent_tag: 'observe', risk_level: 'low',
            cost_hint: '耗费些许心神', check_req: { attr: 'insight', dc: 5 },
            effects: [{ type: 'cult_gain', magnitude: 'small' }]
          },
          {
            id: 'B', label: '拱手告退', intent_tag: 'avoid', risk_level: 'low',
            cost_hint: '不再多留', check_req: null,
            effects: [{ type: 'retreat', magnitude: 'small' }]
          }
        ]
      };
      return { ...reply, json, text: JSON.stringify(json) };
    }
    return { ...reply, text: '山风掠过青石阶，一切复归清静。' };
  }
});

let app: ReturnType<typeof buildApp> | undefined;
try {
  // 1) AI 网关与槽位完整登记
  check(
    gateway.isAllowedKind('sect_affair_gen')
      && gateway.isAllowedKind('dynamic_sect_forge')
      && gateway.missingFallbacks(gateway.AI_KINDS, gateway.AI_FALLBACKS).length === 0
      && slots.slotOfKind('sect_affair_gen') === 'fast'
      && slots.slotOfKind('dynamic_sect_forge') === 'fast'
      && slots.isStructuredKind('sect_affair_gen')
      && slots.isStructuredKind('dynamic_sect_forge'),
    'sect_affair_gen 与 dynamic_sect_forge 已完整登记于白名单、兜底表与 fast 结构化槽位'
  );

  // 2) 防幻觉校验（核心宗门风波 + 江湖随机小宗门重名/神兵/数字拦截）
  check(
    sectDomain.validateSectAffairCopy({
      title: '青云外门演武论道',
      notice: '青云宗外门近日论道风气渐盛，演武台石阶旁常有三五同门拆招切磋，长老亦偶来驻足指点一二。',
      rumors: ['听说昨日有外门师兄领悟了几分剑意，惹得众人围观。', '执事堂提醒众人切磋点到为止，不可伤了同门和气。']
    }) !== null
      && sectDomain.validateSectAffairCopy({
        title: '青云灭门999', notice: '系统派发灵石100块并赠送太古神剑。', rumors: ['流言1', '流言2']
      }) === null
      && sectDomain.validateDynamicSectCopy({
        name: '栖霞剑庐', creed: '守心明剑，不欺暗室。',
        intro: '建在山崖松影间的青瓦小庐，门前石碑刻着几道凌厉旧剑痕，平日极少向外人敞开山门。',
        leaderName: '顾清尘', signatureArt: '栖霞拂剑式'
      }) !== null
      && sectDomain.validateDynamicSectCopy({
        name: '青云宗', creed: '不可与静态宗门重名。',
        intro: '建在山崖松影间的青瓦小庐，门前石碑刻着几道凌厉旧剑痕，平日极少向外人敞开山门。',
        leaderName: '顾清尘', signatureArt: '栖霞拂剑式'
      }) === null
      && sectDomain.validateDynamicSectCopy({
        name: '栖霞剑庐', creed: '不可与静态人物重名。',
        intro: '建在山崖松影间的青瓦小庐，门前石碑刻着几道凌厉旧剑痕，平日极少向外人敞开山门。',
        leaderName: '王掌柜', signatureArt: '栖霞拂剑式'
      }) === null,
    '宗门风波与随机小宗门防幻觉校验严格拦住重名、数字、系统词与神兵幻觉'
  );

  // 3) 启动世界、验证青云宗周期风波共享 + AI 深化幂等 + 对话/奇遇/结算反哺
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  const gRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
  const guest = gRes.json() as { token: string; player: { id: string } };
  const pid = guest.player.id;
  const p = players.loadPlayerById(pid)!;
  p.loc = 'shanxia';
  players.savePlayer(p);

  const af1 = (await app.inject({ method: 'GET', url: '/api/host/sect-affair', headers: { 'x-token': guest.token } })).json();
  check(af1.ok && af1.affair?.sectId === 'qingyun' && af1.affair?.source === 'rule', '核心宗门青云山脚同步产出本周期规则风波');

  const afRef1 = (await app.inject({ method: 'POST', url: '/api/host/sect-affair/refresh', headers: { 'x-token': guest.token } })).json();
  const afRef2 = (await app.inject({ method: 'POST', url: '/api/host/sect-affair/refresh', headers: { 'x-token': guest.token } })).json();
  check(
    afRef1.ok && afRef1.upgraded === true && afRef1.affair.source === 'ai'
      && afRef1.affair.title === '青云丹炉急收山草'
      && afRef1.affair.affairKind === af1.affair.affairKind
      && afRef2.ok && afRef2.upgraded === false && affairAiCalls === 1,
    '宗门风波 AI 深化全服共享且幂等，绝不改动规则风波类型与修正'
  );

  // 写入确定修正以验证奇遇检定 + 修为增益生效
  driver.getDb().prepare("UPDATE sect_affairs SET affair_kind='elder_lecture', mods_json=? WHERE sect_id='qingyun' AND cycle=?")
    .run(JSON.stringify({ cultBonusPct: 15, checkMod: 1 }), af1.affair.cycle);

  const rolledSect = await free.requestFreeProposal(pid);
  const snapAffair = lastEncounterSnap?.sect_affair as Record<string, unknown> | undefined;
  check(
    rolledSect.ok && !!snapAffair && snapAffair.title === '青云丹炉急收山草',
    '宗门地点奇遇上下文自动注入当期核心宗门风波'
  );
  const resolvedSect = await free.resolveFreeEncounter(pid, 'A', rolledSect.event_id);
  check(
    resolvedSect.ok && typeof resolvedSect.ruleText === 'string'
      && resolvedSect.ruleText.includes('风波助力') && resolvedSect.ruleText.includes('青云宗'),
    '核心宗门风波规则修正透明生效于奇遇检定与修为结算',
    `cult=${resolvedSect.applied?.cult}`
  );

  // 宗门 NPC 对话上下文融入当期宗门风波且不超 8192B
  const sectReply = dialogueCtx.replyViewOf(w, players.loadPlayerById(pid)!, {
    npcId: 'yinjie_dizi', playerId: pid, playerName: p.name, loc: 'shanxia',
    playerText: '师兄，近日宗门里可有什么大事？', ruleReply: '一切照旧。'
  });
  check(
    !!sectReply && sectReply.ruleText.includes('sect_affair') && sectReply.ruleText.includes('青云丹炉急收山草')
      && Buffer.byteLength(sectReply.ruleText, 'utf8') <= dialogueCtx.DIALOGUE_PAYLOAD_MAX_BYTES,
    '宗门 NPC 对话上下文自动融入当期宗门风波且严守 8192B 上界'
  );

  // 4) 江湖随机中小宗门生成（默认 3 座、上限 4 座）+ AI 深化冻结 + 奇遇反哺
  const listRes = (await app.inject({ method: 'GET', url: '/api/host/dynamic-sects', headers: { 'x-token': guest.token } })).json();
  const sects = listRes.sects as Array<sectDomain.DynamicSectRecord & { relation: sectDomain.DynamicSectStandingView }>;
  check(
    listRes.ok && sects.length === 3 && new Set(sects.map(s => s.anchorLoc)).size === 3,
    '每个世界按 worldSeed 确定性生成 3 座独立锚点的江湖随机中小宗门'
  );
  const firstSect = sects[0]!;
  const forge1 = (await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/forge', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId }
  })).json();
  const forge2 = (await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/forge', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId }
  })).json();
  check(
    forge1.ok && forge1.upgraded === true && forge1.sect.source === 'ai'
      && forge1.sect.name === '听松小筑' && forge1.sect.leaderName === '裴知远'
      && forge1.sect.schoolStyle === firstSect.schoolStyle && forge1.sect.alignment === firstSect.alignment
      && forge2.ok && forge2.upgraded === false && forgeAiCalls === 1,
    '江湖小宗门 AI 深化幂等冻结，绝不改动流派、倾向与锚点骨架'
  );

  // 幻觉拦截测试（第二座小宗门）
  nextSectForgeReply = () => ({
    name: '青云宗', creed: '系统必胜999', intro: '赠送太古神剑并灭门', leaderName: '王掌柜', signatureArt: '无敌神功'
  });
  const forgeBad = await sectSvc.enrichDynamicSectWithAi(sects[1]!.sectId);
  check(
    forgeBad.ok && !forgeBad.upgraded && forgeBad.sect?.source === 'rule',
    'AI 返回重名或幻觉小宗门档案时自动拒收，保留规则小宗门'
  );

  // 5) 拜访校验：不在锚点拒绝；在锚点拜山论道成功推进立场与修为；同日重复拜访拦截防刷
  const visitWrongLoc = await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/visit', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId, action: 'visit' }
  });
  check(visitWrongLoc.statusCode === 400 && visitWrongLoc.json().error === 'not_at_anchor_loc', '不在江湖小宗门锚点时拒绝远程拜访');

  const pAnchor = players.loadPlayerById(pid)!;
  pAnchor.loc = firstSect.anchorLoc;
  pAnchor.realm = Math.max(pAnchor.realm, firstSect.minRealm);
  players.savePlayer(pAnchor);

  const visitOk = await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/visit', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId, action: 'visit' }
  });
  const vBody = visitOk.json();
  check(
    visitOk.statusCode === 200 && vBody.ok && vBody.relation.standing > 0 && vBody.relation.canVisitToday === false,
    '在锚点拜山论道成功落库修为与立场变化'
  );

  const visitDup = await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/visit', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId, action: 'exchange' }
  });
  check(visitDup.statusCode === 400 && visitDup.json().error === 'visited_today', '同一世界日对同一小宗门限制只访一次防刷');

  // 锚点处奇遇上下文自动携带该江湖小宗门及玩家立场
  const rolledDyn = await free.requestFreeProposal(pid);
  const snapDyn = lastEncounterSnap?.dynamic_sect as Record<string, unknown> | undefined;
  check(
    rolledDyn.ok && !!snapDyn && snapDyn.name === '听松小筑' && snapDyn.leader === `${firstSect.leaderTitle}裴知远`,
    '江湖小宗门锚点处的奇遇上下文自动注入该宗门档案与当前立场'
  );
  free.discardFreeEncounter(pid, rolledDyn.event_id);

  // 6) 重载持久化一致
  runtime.bootstrap();
  const afterReloadAffair = sectSvc.sectAffairForLocation('shanxia');
  const afterReloadSect = sectSvc.dynamicSectAtLocation(firstSect.anchorLoc, pid);
  check(
    afterReloadAffair?.source === 'ai' && afterReloadAffair.title === '青云丹炉急收山草'
      && afterReloadSect?.source === 'ai' && afterReloadSect.name === '听松小筑'
      && (afterReloadSect.relation?.standing ?? 0) > 0,
    '服务重启重载后核心宗门风波、江湖随机小宗门与玩家立场完整持久保留'
  );

  console.log(`\n全部 ${results.length} 项阶段四宗门随机化验收通过。`);
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(root, file + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
