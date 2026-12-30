/**
 * 活世界 NPC 三期插件专项验收（零真模型请求，独立临时 SQLite，跑完自动清理）。
 *
 * 覆盖 3 大三期插件 + 联动二期衣钵承接 + REST API + SQLite 重载持久 + AI 润色扩展：
 * 1. 模块注册表完整透出全部 16 个活世界 NPC 插件（含三期 3 插件）；
 * 2. 节令雅集（`npc_gathering`）：发起回春义诊 → 白昼 `proposeDestination` 牵引受伤/游方 NPC 赴约 →
 *    异地赴会拦截 → 同地赴会疗伤回血、治愈在场带伤 NPC、提升交情并幂等防重；论道茶话获修为；
 * 3. 名师指点与师徒传承（`npc_mentorship`）：NPC 间结成师徒脉络 → 联动 `npc_succession` 使徒弟优先承接衣钵 →
 *    玩家请益（交情门槛、香火费、挚交免礼、修为增长、每日 1 次上限、3 次受业授「记名受业」）；
 * 4. 市井风闻网（`npc_rumor_network`）：自动采撷公开活世界事件 → 同地活人口耳相传 →
 *    `POST /api/host/living-npc/rumor` 零剧透返回公开风闻与已相识故人动向（不泄密陌生人）、每日 2 次限频；
 * 5. SQLite 冷重启持久（`living_npc_stage3` 下的 gatherings / lineages / rumors 零丢失）；
 * 6. `living_npc_voice` 扩展支持三期 `gathering / guidance / rumor` 润色与防幻觉回退。
 */
import fs from 'node:fs';
import path from 'node:path';

const dbFile = path.resolve(process.cwd(), `data/verify-living-npc-s3-${process.pid}.db`);
process.env.DB_PATH = dbFile;
process.env.AI_ENABLED = '1';
process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '0'; // 前 5 节保持纯规则，第 6 节开启验证 AI 润色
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
  const { closeDb, getDb } = await import('../server/src/db/driver.ts');
  const { buildApp } = await import('../server/src/app.ts');
  const { bootstrap, world } = await import('../server/src/game/runtime.ts');
  const { loadWorld, saveWorldDelta } = await import('../server/src/db/repositories/world-repo.ts');
  const { loadPlayerById, savePlayer } = await import('../server/src/db/repositories/player-repo.ts');
  const { queryChronicle } = await import('../server/src/db/repositories/llm-world-state-repo.ts');
  const { npcDefOf } = await import('../server/src/domain/npc-registry.ts');
  const { relationOf } = await import('../server/src/domain/relations.ts');
  const { recordTie } = await import('../server/src/domain/npc-ties.ts');
  const { setNpcLifeStatus } = await import('../server/src/domain/personality.ts');
  const {
    activeLineagesOf,
    activeRumorsOf,
    describeLivingNpc,
    establishNpcLineage,
    harvestLivingRumors,
    mentorProfileFor,
    mutateNpcEntity,
    npcEntityOf,
    openGatheringsOf,
    openNpcConflict,
    propagateLivingRumors,
    resolveLivingNpcDestination,
    rumorsKnownByNpc,
    settleNpcSuccession,
    startNpcGathering
  } = await import('../server/src/domain/living-npc/index.ts');
  const { polishLivingNpcCopy } = await import('../server/src/game/living-npc/index.ts');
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

    console.log('=== 1. 模块诊断接口透出全部 16 个活世界 NPC 插件 ===');
    const modJson = (await call('host/modules', 'GET')).json() as {
      ok: boolean; livingNpcPlugins: Array<{ id: string; enabled: boolean }>;
    };
    assert(modJson.ok && modJson.livingNpcPlugins.length === 16, 'GET /api/host/modules 透出全部 16 个活世界 NPC 插件', String(modJson.livingNpcPlugins?.length));
    assert(['npc_gathering', 'npc_mentorship', 'npc_rumor_network'].every(id => modJson.livingNpcPlugins.some(p => p.id === id && p.enabled)),
      '三期 3 大纯域插件默认全部开启并可见');

    console.log('=== 2. 节令雅集与回春义诊（赴约牵引 / 疗伤 / 幂等） ===');
    w.hour = 5;
    w.day = 3;
    const gClinic = startNpcGathering(w, 'medicine_clinic');
    assert(Boolean(gClinic && gClinic.status === 'open' && gClinic.loc === 'yaopu'), '确定性发起回春堂义诊药会');

    // 给樵夫挂伤势并置身镇中心，验证白昼赴约牵引
    w.npc['qiaofu']!.loc = 'zhenzhong';
    mutateNpcEntity(w, 'qiaofu', (rec) => { rec.injury = 2; });
    let attracted = false;
    for (let seq = 1; seq <= 20; seq++) {
      w.evolutionSeq = seq;
      const dest = resolveLivingNpcDestination(w, 'qiaofu', npcDefOf(w, 'qiaofu')!, 'zhenzhong', new Set());
      if (dest === 'yaopu') { attracted = true; break; }
    }
    assert(attracted, '白昼义诊开启时 proposeDestination 牵引带伤游方活人前往药铺');

    const descChen = describeLivingNpc(w, 'chenyaoshi', npcDefOf(w, 'chenyaoshi')!);
    assert(Boolean(descChen?.cues.some(c => c.includes('回春堂义诊药会'))), 'describeLivingNpc 透出主持义诊线索');

    // 异地赴会拦截
    const p1 = loadPlayerById(pid)!;
    p1.loc = 'guandao';
    p1.hp = Math.max(1, Math.floor(p1.hpMax * 0.4));
    savePlayer(p1);
    const wrongGath = await call('host/living-npc/gathering/attend', 'POST', { gatheringId: gClinic!.id });
    assert(wrongGath.statusCode === 400 && wrongGath.json().error === 'wrong_location', '不在聚会地界严禁远程赴会');

    // 移步药铺并让受伤樵夫同在药铺，赴会疗伤
    w.npc['qiaofu']!.loc = 'yaopu';
    p1.loc = 'yaopu';
    savePlayer(p1);
    const worldBefore = (await call('host/living-npc/world', 'GET')).json() as { localGatherings: Array<{ id: string; canAttend: boolean }> };
    assert(worldBefore.localGatherings.some(x => x.id === gClinic!.id && x.canAttend), 'GET /api/host/living-npc/world 透出当地开放雅集');

    const hpBefore = loadPlayerById(pid)!.hp;
    const attendRes = await call('host/living-npc/gathering/attend', 'POST', { gatheringId: gClinic!.id });
    const attendJson = attendRes.json() as { ok: boolean; healedHp?: number; healedNpcs?: string[] };
    assert(attendRes.statusCode === 200 && attendJson.ok, '同地赴回春义诊成功结算');
    assert(loadPlayerById(pid)!.hp > hpBefore && (attendJson.healedHp ?? 0) > 0, '义诊真实恢复玩家气血');
    assert(npcEntityOf(w, 'qiaofu').injury === 0 && (attendJson.healedNpcs ?? []).includes('qiaofu'), '义诊助治治愈同地受伤 NPC 实体伤势');
    assert(relationOf(w.npc['chenyaoshi']!, pid).score > 0, '赴会后与主事陈药师交情真实提升');

    const dupAttend = await call('host/living-npc/gathering/attend', 'POST', { gatheringId: gClinic!.id });
    assert(dupAttend.statusCode === 400 && dupAttend.json().error === 'already_attended', '同一场聚会拒绝重复参加');

    const gChron = queryChronicle(pid, { kind: 'milestone' });
    assert(gChron.entries.some((it: { event_type?: string | null }) => it.event_type === 'npc_gathering'), '赴会记入修仙纪 milestone（npc_gathering）');

    console.log('=== 3. 名师请益与师徒传承（衣钵第一顺位 + 3 次受业记名） ===');
    assert(mentorProfileFor(w, 'chenyaoshi')?.discipline === 'alchemy', 'mentorProfileFor 识别陈药师为丹道名师');
    w.npc['zhaotieshan']!.loc = 'tiepu';
    w.npc['qiaofu']!.loc = 'tiepu';
    const lin1 = establishNpcLineage(w, 'zhaotieshan', 'qiaofu');
    assert(Boolean(lin1 && lin1.active), '确定性建立赵铁山与樵夫师徒传承脉络');
    const descZhao = describeLivingNpc(w, 'zhaotieshan', npcDefOf(w, 'zhaotieshan')!);
    assert(Boolean(descZhao?.cues.some(c => c.includes('门下弟子'))), 'describeLivingNpc 透出门下弟子信息');

    // 验证师徒传承在 npc_succession 中享有衣钵第一顺位
    const dynMasterId = 'dyn_mentor_elder_s3';
    w.npcDefs = {
      ...(w.npcDefs ?? {}),
      [dynMasterId]: {
        key: dynMasterId,
        persistence: 'persistent',
        identity: {
          name: '白石老道',
          tier: 2,
          realm0: 4,
          occupation0: '游方散修',
          home: 'zhenzhong',
          bornTick: 0,
          origin: 'test',
          desc: '须发皆白的游方前辈'
        }
      }
    };
    w.npc[dynMasterId] = { loc: 'zhenzhong', mood: 0, last: -1, moved: 0, tier: 2, persistence: 'persistent', realm: 4, lifeStatus: 'alive' };
    w.npc['menghe']!.loc = 'zhenzhong';
    w.npc['wangzhanggui']!.loc = 'zhenzhong';
    // 王掌柜虽熟络度更高，但孟禾是白石老道的记名弟子，应当优先承接衣钵
    recordTie(w, dynMasterId, 'wangzhanggui', { fam: 4, trust: 2 }, w.tick);
    const linMaster = establishNpcLineage(w, dynMasterId, 'menghe');
    assert(Boolean(linMaster && linMaster.apprenticeNpcId === 'menghe'), '高境动态活人收徒成功');
    setNpcLifeStatus(w, dynMasterId, 'dead');
    const suc = settleNpcSuccession(w, dynMasterId);
    assert(Boolean(suc && suc.heirNpcId === 'menghe'), '师父寿终后，记名弟子在 npc_succession 中享有衣钵第一顺位', suc?.heirNpcId);

    // 玩家向陈药师请益（先验交情门槛 → 再达标请益 → 每日限 1 次 → 挚交免礼 + 3 次记名受业）
    const p2 = loadPlayerById(pid)!;
    p2.loc = 'yaopu';
    p2.stones = 60;
    const cultBefore = p2.cult;
    savePlayer(p2);
    // 先把陈药师交情降到 1 测门槛
    w.npc['chenyaoshi']!.relation = { ...(w.npc['chenyaoshi']!.relation ?? {}), [pid]: { score: 1, familiarity: 1, trust: 0, affinity: 0 } };
    getDb().prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(JSON.stringify(w.npc['chenyaoshi']!.relation), 'chenyaoshi');
    const lowRelGuide = await call('host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
    assert(lowRelGuide.statusCode === 400 && lowRelGuide.json().error === 'relation_too_low', '交情不足时名师婉拒请益');

    // 达标（score=5）首次请益
    w.npc['chenyaoshi']!.relation = { ...(w.npc['chenyaoshi']!.relation ?? {}), [pid]: { score: 5, familiarity: 3, trust: 2, affinity: 2 } };
    getDb().prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(JSON.stringify(w.npc['chenyaoshi']!.relation), 'chenyaoshi');
    const g1 = await call('host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
    const g1Json = g1.json() as { ok: boolean; cultGain?: number; feePaid?: number; sessions?: number };
    assert(g1.statusCode === 200 && g1Json.ok && (g1Json.cultGain ?? 0) >= 15, '名师请益成功并真实增加修为');
    const pAfterG1 = loadPlayerById(pid)!;
    assert(pAfterG1.cult > cultBefore && pAfterG1.cult <= pAfterG1.cultNeed, '玩家修为经统一奖励服务安全增涨并严格守界');
    assert((g1Json.feePaid ?? 0) > 0, '普通熟客请益收取适度茶仪灵石');

    // 同日第二次请益被每日上限拦截
    const gDup = await call('host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
    assert(gDup.statusCode === 400 && gDup.json().error === 'guidance_limit_today', '每日请益上限（1 次/日）严格生效');

    // 跨日至挚交（score=15）再请益两次，验证免礼 + 第 3 次授「记名受业」
    w.npc['chenyaoshi']!.relation = { ...(w.npc['chenyaoshi']!.relation ?? {}), [pid]: { score: 15, familiarity: 6, trust: 5, affinity: 5 } };
    getDb().prepare('UPDATE world_npcs SET relation=? WHERE id=?').run(JSON.stringify(w.npc['chenyaoshi']!.relation), 'chenyaoshi');
    w.day += 1;
    const g2 = await call('host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
    assert(g2.statusCode === 200 && g2.json().feePaid === 0, '挚交知己请益免收茶仪灵石');
    w.day += 1;
    const g3 = await call('host/living-npc/guidance', 'POST', { npcId: 'chenyaoshi' });
    assert(g3.statusCode === 200 && g3.json().sessions === 3 && g3.json().recognized === true, '累计受教 3 次正式获得「记名受业」认可');

    const npcCardAfter = (await call('host/npc/chenyaoshi/actions', 'GET')).json() as {
      ok: boolean; view: { guidance?: { isMentor: boolean; recognized: boolean }; rumor?: { enabled: boolean } };
    };
    assert(npcCardAfter.ok && npcCardAfter.view.guidance?.isMentor && npcCardAfter.view.guidance.recognized,
      'NPC 快捷交互卡准确透出名师请益与记名受业状态');

    console.log('=== 4. 市井风闻网（自动采撷 / 口耳相传 / 零剧透打听与限频） ===');
    w.npc['wangzhanggui']!.loc = 'jiushi';
    w.npc['xuanqingzi']!.loc = 'jiushi';
    openNpcConflict(w, 'wangzhanggui', 'xuanqingzi', 'jiushi', 'feud');
    const harvested = harvestLivingRumors(w);
    assert(harvested >= 1 && activeRumorsOf(w).length >= 2, '风闻网自动采撷真实公开聚会/纠纷/师承为风闻包');

    // 把货郎移到酒肆与王掌柜同地，验证口耳相传传播至货郎
    w.npc['huolang']!.loc = 'jiushi';
    const spread = propagateLivingRumors(w);
    assert(spread > 0 && rumorsKnownByNpc(w, 'huolang').length > 0, '同地清醒活人之间自然口耳相传风闻');

    // 设置玩家只认识陈药师（在药铺），不认识渡夫沈泊（在清河渡），验证打听只报已知故人动向不剧透陌生人
    w.npc['shenbo']!.loc = 'qinghedu';
    w.npc['shenbo']!.relation = {};
    const p3 = loadPlayerById(pid)!;
    p3.loc = 'jiushi';
    savePlayer(p3);

    const r1 = await call('host/living-npc/rumor', 'POST', { npcId: 'huolang' });
    const r1Json = r1.json() as {
      ok: boolean; text?: string; rumors?: Array<{ text: string }>; whereabouts?: Array<{ npcId: string }>; usedToday?: number;
    };
    assert(r1.statusCode === 200 && r1Json.ok && (r1Json.rumors?.length ?? 0) >= 1, '向在场活人打听风闻返回真实公开市井消息');
    assert((r1Json.whereabouts ?? []).some(x => x.npcId === 'chenyaoshi'), '打听风闻准确透露已知故人陈药师所在去处');
    assert(!(r1Json.whereabouts ?? []).some(x => x.npcId === 'shenbo'), '零剧透：绝不透露未相识陌生人的行踪');

    const r2 = await call('host/living-npc/rumor', 'POST', { npcId: 'huolang' });
    const r3 = await call('host/living-npc/rumor', 'POST', { npcId: 'huolang' });
    assert(r2.statusCode === 200 && r3.statusCode === 400 && r3.json().error === 'rumor_limit_today', '同一 NPC 每日打听风闻严格限 2 次');

    console.log('=== 5. SQLite 重载持久化验证（living_npc_stage3） ===');
    saveWorldDelta(w);
    const reloaded = loadWorld();
    assert(openGatheringsOf(reloaded).some(g => g.id === gClinic!.id && g.attendedPlayerIds.includes(pid)), '雅集记录与参与名单跨 SQLite 重载完整保留');
    assert(activeLineagesOf(reloaded).some(l => l.masterNpcId === 'zhaotieshan' && l.apprenticeNpcId === 'qiaofu'), '师徒脉络跨 SQLite 重载完整保留');
    assert(activeRumorsOf(reloaded).length >= 2, '市井风闻包与知情者名单跨 SQLite 重载完整保留');

    console.log('=== 6. living_npc_voice 三期场景 AI 润色与防幻觉校验 ===');
    process.env.WORLD_MOD_LIVING_NPC_VOICE_AI = '1';
    let mockText = '';
    gateway.setAiProvider({
      id: 'mock-living-voice-s3',
      model: 'mock-fast',
      async call() {
        return { ok: true, provider: 'mock-living-voice-s3', model: 'mock-fast', text: mockText, json: JSON.parse(mockText), latencyMs: 6 };
      }
    });
    try {
      const ruleGuide = '你向陈药师诚心请益「辨药控火指点」，对方念旧免了茶仪，一番点拨下茅塞顿开。';
      // 合法润色（保留人名与事实边界、无现代词/幻觉奖励）
      mockText = JSON.stringify({
        text: '你向陈药师诚心请益辨药控火之法，对方念旧免了茶仪，细细拆解药性火候，一番点拨令你豁然开朗。'
      });
      const goodRes = await polishLivingNpcCopy({
        scene: 'guidance', loc: 'yaopu', npcName: '陈药师', ruleFacts: ruleGuide, mustMention: '陈药师'
      });
      assert(goodRes.ok && goodRes.upgraded && goodRes.text.includes('陈药师'), '三期 guidance 场景合规润色通过双闸门', JSON.stringify(goodRes));

      // 幻觉润色（私自塞入灵石数字）被拦截回退原文
      mockText = JSON.stringify({
        text: '陈药师听后大喜，随手赐你九百九十九块灵石，又赠你太古神剑一柄。'
      });
      const badRes = await polishLivingNpcCopy({
        scene: 'guidance', loc: 'yaopu', npcName: '陈药师', ruleFacts: ruleGuide, mustMention: '陈药师'
      });
      assert(!badRes.upgraded && badRes.text === ruleGuide, '三期场景幻觉润色被双闸门拦下并静默回退规则原文', badRes.reason);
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
