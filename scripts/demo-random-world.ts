/**
 * 「规则 + 大模型」渐进随机世界四阶段端到端演练脚本。
 *
 * 用法：
 *   npm run demo:world         （默认：零网络、零 Token，使用拟真 Mock 跑通全六幕并输出完整效果）
 *   npm run demo:world:live    （加 --live：加载 .env 调用真实模型，实测四阶段真模型产出效果）
 *
 * 安全边界：
 *   - 使用独立临时库 data/demo-random-world-<pid>.db，运行结束自动清理，绝不污染 data/xiuxian.db；
 *   - 绝不打印 AI_API_KEY / Authorization 等任何凭据。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LIVE = process.argv.includes('--live');
const DB_FILE = 'data/demo-random-world-' + process.pid + '.db';

function loadDotEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return false;
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let val = m[2]!.trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[m[1]!] === undefined) process.env[m[1]!] = val;
  }
  return true;
}

if (LIVE) {
  loadDotEnv();
  Object.assign(process.env, {
    DB_PATH: DB_FILE,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    WORLD_IDLE_FREEZE_ENABLED: '0',
    IDLE_KICK_ENABLED: '0'
  });
} else {
  for (const key of Object.keys(process.env)) {
    if (/^(AI_|LLM_WORLD_|LEGACY_STORY_)/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, {
    AI_ENABLED: '1',
    AI_MODEL: 'demo-mock',
    DB_PATH: DB_FILE,
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    WORLD_IDLE_FREEZE_ENABLED: '0',
    IDLE_KICK_ENABLED: '0'
  });
}

const runtime = await import('../server/src/game/runtime.ts');
const gateway = await import('../server/src/game/ai-gateway.ts');
const { buildApp } = await import('../server/src/app.ts');
const driver = await import('../server/src/db/driver.ts');
const players = await import('../server/src/db/repositories/player-repo.ts');
const repo = await import('../server/src/db/repositories/llm-world-state-repo.ts');
const free = await import('../server/src/game/free-encounter.ts');
const traitsSvc = await import('../server/src/game/player-traits-service.ts');
const townSvc = await import('../server/src/game/town-gazette-service.ts');
const sectSvc = await import('../server/src/game/dynamic-sects-service.ts');
const bonds = await import('../server/src/game/npc-bonds.ts');
const letters = await import('../server/src/game/personal-letter.ts');
const dialogueCtx = await import('../server/src/game/dialogue-context.ts');
const { dossierOf } = await import('../server/src/domain/npc-identity.ts');
const { bodyDef, originDef, rootDef } = await import('../server/src/domain/world-data.ts');

const banner = (title: string) => {
  console.log('\n' + '═'.repeat(66));
  console.log('  ' + title);
  console.log('═'.repeat(66));
};
async function waitGatewaySlot(maxWaitMs = 20000): Promise<void> {
  if (!LIVE) return;
  const deadline = Date.now() + maxWaitMs;
  while (gateway.remoteGatewayInFlight() > 0 && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 150));
  }
}
const passList: string[] = [];
const ok = (cond: unknown, label: string) => {
  if (!cond) throw new Error(`[DEMO FAIL] ${label}`);
  passList.push(label);
  console.log(`  [✓] ${label}`);
};

const callStats: Record<string, number> = {};

if (!LIVE) {
  gateway.setAiProvider({
    id: 'demo-mock',
    model: 'demo-mock',
    async call(req) {
      callStats[req.kind] = (callStats[req.kind] ?? 0) + 1;
      const base = { ok: true, provider: 'demo-mock', model: 'demo-mock', latencyMs: 12 };
      const data = (() => { try { return JSON.parse(req.view.ruleText) as Record<string, unknown>; } catch { return {}; } })();

      if (req.kind === 'player_trait_forge') {
        const kind = String(data.trait_kind ?? '');
        const json = kind.includes('先天')
          ? {
              name: '听雨识微',
              summary: '早年流离听惯檐下雨声，养成察言观色、遇险不乱的定力。',
              foreshadow: '当年雨夜拾得的半截青竹签，似与山外某脉散修有所牵连。'
            }
          : {
              name: '破雾初明',
              summary: '初涉仙途冲破凡俗桎梏，识海渐朗，对灵机流转愈发敏锐。',
              foreshadow: '迈入炼气之后，青云山外隐世门庭的风声开始传入耳中。'
            };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'town_gazette') {
        const town = String(data.town_name ?? '青石镇');
        const json = {
          title: `${town}晨雾飘药香`,
          sketch: `连日微雨润过青石街面，药铺后院的煎药雾气与茶摊炊烟缠在一处。外乡货郎早早支起担子，老槐树下三两散修压低声音议论山道近况。`,
          rumors: [
            `茶棚伙计说，近日山坡阴湿处长出了不少品相端正的野药，采药客天未亮就进了林。`,
            `有走方行商在酒肆闲谈，南去官道风声比前些天安稳了些，但也多了生面孔过客。`
          ]
        };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'free_encounter_proposal') {
        const pInfo = (data.player ?? {}) as Record<string, unknown>;
        const loc = String(pInfo.loc ?? 'guandao');
        const json = loc === 'guandao'
          ? {
              schema_version: 2,
              event_type: 'social',
              tone: 'warm',
              title: '槐荫借火逢散修',
              narrative: '南去官道旁的老槐树下，凉风穿林吹得枯叶沙沙作响。身背旧剑匣的散修正蹲在石阶旁拢火煮茶，火折子受潮屡屡难燃，眉间颇显无奈。他袖口隐约露出青竹纹络，抬头见你走近，便搁下茶壶起身拱手，似有意开口相询前路消息。',
              involved_location_id: loc,
              involved_npcs: [{
                kind: 'archetype',
                archetype_id: 'wandering_cultivator',
                role: 'source',
                name: '谢长风',
                persona_hint: '背负斑驳旧剑匣，袖口沾着山间青苔与松烟'
              }],
              choices: [
                {
                  id: 'A', label: '赠火相助并叙几句', intent_tag: 'help', risk_level: 'low',
                  cost_hint: '耗费些许脚程与心神', check_req: { attr: 'insight', dc: 8 },
                  effects: [{ type: 'cult_gain', magnitude: 'medium' }]
                },
                {
                  id: 'B', label: '旁观片刻便即离去', intent_tag: 'avoid', risk_level: 'low',
                  cost_hint: '无甚耗费，亦无结缘', check_req: null,
                  effects: [{ type: 'retreat', magnitude: 'small' }]
                }
              ]
            }
          : {
              schema_version: 2,
              event_type: 'trial',
              tone: 'grand',
              title: '石阶问心听松风',
              narrative: '山风自高处石阶灌下，松针落满青石板。阶旁旧碑在云雾中若隐若现，碑文虽经风雨侵蚀仍透出沉凝古意。过往行人多匆匆而过，唯独你停步细观时，忽觉周遭灵机与碑上旧痕隐隐呼应。',
              involved_location_id: loc,
              involved_npcs: [],
              choices: [
                {
                  id: 'A', label: '静立碑前参悟片刻', intent_tag: 'observe', risk_level: 'low',
                  cost_hint: '耗费些许心神', check_req: { attr: 'insight', dc: 8 },
                  effects: [{ type: 'cult_gain', magnitude: 'medium' }]
                },
                {
                  id: 'B', label: '收心继续赶路', intent_tag: 'avoid', risk_level: 'low',
                  cost_hint: '不再多留', check_req: null,
                  effects: [{ type: 'retreat', magnitude: 'small' }]
                }
              ]
            };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'npc_persona_seed') {
        const json = {
          appearance: '身着洗旧青灰道袍，背负磨亮边角的旧剑匣',
          speechStyle: '开口温和有礼，说到剑理时语速骤然利落',
          backstory: '早年曾在南方小剑庐做记名弟子，剑庐散伙后独自负剑游历四方寻访古碑',
          obsession: '补全师门残缺的青竹剑谱并寻一处清静山谷结庐'
        };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'sect_affair_gen') {
        const json = {
          title: '青云外门古阵共鸣',
          notice: '青云宗试炼石台近日拂晓时分屡现清越阵鸣，执事长老查验后确认无碍，特许外门弟子与过路有缘人于山脚台畔静观灵机。',
          rumors: [
            '听说几位久困瓶颈的外门师兄昨日在台边观阵半晌，回去打坐竟顺畅了不少。',
            '也有老执事私下摇头，说这般异动多半与山外地气起伏脱不开干系。'
          ]
        };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'dynamic_sect_forge') {
        const json = {
          name: '栖云剑庐',
          creed: '宁守拙剑岁久，不逐浮名片刻。',
          intro: '隐在望云坡松岚深处的青瓦剑庐，阶前古松斜倚，檐下悬着风蚀铁铃，往来散修若不细寻极易错身而过。',
          leaderName: '顾知微',
          signatureArt: '栖云听松剑'
        };
        return { ...base, json, text: JSON.stringify(json) };
      }

      if (req.kind === 'free_encounter_result') {
        return { ...base, text: '山风渐缓，这一番萍水相逢过后，你心头更添几分清明。' };
      }

      return { ...base, text: '风过青石，一切安然。' };
    }
  });
}

let app: ReturnType<typeof buildApp> | undefined;
try {
  console.log(`\n模式：${LIVE ? '真实大模型（--live，已自动加载 .env，密钥不输出）' : '本地拟真模拟（零 Token 体验完整闭环）'}`);
  runtime.bootstrap();
  app = buildApp();
  await app.ready();
  const w = runtime.world();

  /* ==================== 第一幕：建号掷命与先天命格（阶段二） ==================== */
  banner('第一幕 · 入世掷命与先天命格（阶段二）');
  const gRes = await app.inject({ method: 'POST', url: '/api/auth/guest' });
  const guest = gRes.json() as { token: string; player: { id: string; name: string } };
  const pid = guest.player.id;
  const p0 = players.loadPlayerById(pid)!;
  console.log(`  角色名：${p0.name}（${rootDef(p0.root).name} · ${bodyDef(p0.body).name} · ${originDef(p0.origin).name}）`);
  console.log(`  隐藏命格四维：悟性 ${p0.flags.fate?.insight} / 道心 ${p0.flags.fate?.resolve} / 神识 ${p0.flags.fate?.sense} / 气运 ${p0.flags.fate?.luck}（${p0.flags.fate?.grade}）`);

  const traitInit = (await app.inject({ method: 'GET', url: '/api/host/traits', headers: { 'x-token': guest.token } })).json();
  console.log(`  [规则先天词条] ${traitInit.traits[0].name}：${traitInit.traits[0].summary}`);
  await waitGatewaySlot();
  const traitForge = (await app.inject({ method: 'POST', url: '/api/host/traits/forge', headers: { 'x-token': guest.token }, payload: {} })).json();
  const innate = traitForge.traits[0];
  console.log(`  [AI 演命深化] (${innate.source}) 「${innate.name}」`);
  console.log(`    批注：${innate.summary}`);
  console.log(`    伏笔：${innate.foreshadow}`);
  console.log(`    规则效果（AI 不可改）：${innate.modsSummary}`);
  ok(traitInit.ok && !!innate, '先天命格生成与演命深化闭环');

  /* ==================== 第二幕：青石镇周期风貌与茶馆流言（阶段三） ==================== */
  banner('第二幕 · 青石镇周期风貌与茶馆流言（阶段三）');
  p0.loc = 'zhenzhong';
  players.savePlayer(p0);
  const gzBefore = (await app.inject({ method: 'GET', url: '/api/host/town-gazette', headers: { 'x-token': guest.token } })).json();
  console.log(`  [规则当期时局] ${gzBefore.gazette.townName} · 第 ${gzBefore.gazette.cycle} 周期 · 种子「${gzBefore.gazette.seedLabel}」`);
  console.log(`    规则效果：${gzBefore.gazette.modsSummary}`);
  await waitGatewaySlot();
  const gzAfter = (await app.inject({ method: 'POST', url: '/api/host/town-gazette/refresh', headers: { 'x-token': guest.token } })).json();
  const gz = gzAfter.gazette;
  console.log(`  [AI 采风镇志] (${gz.source}) 「${gz.title}」`);
  console.log(`    街景：${gz.sketch}`);
  console.log(`    茶馆流言 1：${gz.rumors[0]}`);
  console.log(`    茶馆流言 2：${gz.rumors[1]}`);
  const talkInTown = dialogueCtx.replyViewOf(w, players.loadPlayerById(pid)!, {
    npcId: 'wangzhanggui', playerId: pid, playerName: p0.name, loc: 'jiushi',
    playerText: '掌柜的，镇上近来有什么风声？', ruleReply: '还是老样子。'
  });
  ok(!!talkInTown && talkInTown.ruleText.includes(gz.title), '青石镇当期风貌与流言已自动接入镇上 NPC 自由对话');

  /* ==================== 第三幕：官道开放命名偶遇 → 落户活人 → 异地来信（阶段一） ==================== */
  banner('第三幕 · 官道偶遇开放新名 → 落户冻结人设 → 异地来信（阶段一）');
  const pRoad = players.loadPlayerById(pid)!;
  pRoad.loc = 'guandao';
  players.savePlayer(pRoad);
  let enc = await (async () => {
    await waitGatewaySlot();
    return free.requestFreeProposal(pid);
  })();
  for (let retry = 1; LIVE && !enc.ok && retry <= 2; retry++) {
    console.log(`  [校验拦截重试 #${retry}] 上次真模型提案被防幻觉闸门拦截（${enc.error}），自动重抽…`);
    await waitGatewaySlot();
    enc = await free.requestFreeProposal(pid);
  }
  ok(enc.ok && !!enc.event_id, '官道 V2 奇遇提案通过全部防幻觉校验');
  const proposal = enc.ok ? enc.proposal : null;
  let chosenId = 'A';
  if (proposal && 'schema_version' in proposal) {
    console.log(`  [奇遇提案] 「${proposal.title}」（${proposal.event_type} / ${proposal.tone}）`);
    console.log(`    白描：${proposal.narrative}`);
    console.log(`    涉事人物：${JSON.stringify(proposal.involved_npcs)}`);
    for (const c of proposal.choices) {
      console.log(`    选项 ${c.id}：${c.label}（${c.intent_tag} / ${c.risk_level} / ${c.cost_hint}）`);
    }
    const socialChoice = proposal.choices.find(c => ['help', 'talk', 'trade', 'bargain'].includes(c.intent_tag) && !c.effects.some(e => e.type === 'retreat'));
    const nonRetreat = proposal.choices.find(c => !c.effects.some(e => e.type === 'retreat'));
    chosenId = (socialChoice ?? nonRetreat ?? proposal.choices[0]!).id;
    console.log(`  [玩家拍板] 选择选项 ${chosenId}`);
  }
  await waitGatewaySlot();
  const settled = await free.resolveFreeEncounter(pid, chosenId, enc.ok ? enc.event_id : undefined);
  ok(settled.ok, '奇遇拍板由规则层先检定落库，再由 AI 演绎');
  console.log(`  [规则事实] ${settled.ruleText}`);
  console.log(`  [AI 演绎] ${settled.narration}`);

  const myBonds = bonds.listNpcBonds(pid);
  const dynamicBond = myBonds.find(b => b.npcId.startsWith('enc_'));
  if (dynamicBond) {
    const d = dossierOf(w, dynamicBond.npcId);
    console.log(`  [新落户活人] ${dynamicBond.npcName}（ID: ${dynamicBond.npcId}，交情 ${dynamicBond.score} · ${dynamicBond.bondLabel}）`);
    if (d) {
      console.log(`    人设来源：${d.source}`);
      console.log(`    外貌印象：${d.appearance}`);
      console.log(`    说话口吻：${d.speechStyle}`);
      console.log(`    前尘来历：${d.backstory}`);
      console.log(`    当下执念：${d.obsession}`);
    }
    // 玩家离开官道回镇中心，验证该落户活人寄来带执念的私人书信
    const pBack = players.loadPlayerById(pid)!;
    pBack.loc = 'zhenzhong';
    players.savePlayer(pBack);
    letters.deliverLetter(pBack, w);
    const mails = repo.queryChronicle(pid, { kind: 'letter' }).entries;
    if (mails.length) {
      await app.inject({ method: 'POST', url: '/api/host/letter/open', headers: { 'x-token': guest.token }, payload: { id: mails[0]!.id } });
      const opened = repo.queryChronicle(pid, { kind: 'letter' }).entries[0]!;
      console.log(`  [故人异地来信] 《${opened.title}》`);
      console.log('    ' + String(opened.body).replace(/\n/g, '\n    '));
      ok(typeof opened.body === 'string' && opened.body.length > 0, '落户活人成功异地寄出带执念的私人书信');
    }
  } else {
    console.log('  （注：真模型本次未选人型原型或未选社交动作，跳过落户展示；离线模拟模式下必触发落户）');
  }

  /* ==================== 第四幕：破境与宿敌铭刻后天词条（阶段二） ==================== */
  banner('第四幕 · 破境烙印与宿敌羁绊词条（阶段二）');
  const pGrow = players.loadPlayerById(pid)!;
  pGrow.realm = 1;
  players.savePlayer(pGrow);
  const btRes = traitsSvc.grantBreakthroughTrait(pGrow, '炼气一层', settled.factEventId ?? 1);
  if (btRes.granted && btRes.traitId) {
    await waitGatewaySlot();
    await traitsSvc.enrichTraitWithAi(pid, btRes.traitId, '破入炼气一层');
  }
  bonds.recordBondEvent({ playerId: pid, npcId: 'wangzhanggui', eventKind: 'betray', delta: -10, reason: '酒肆争执失约', idempotencyKey: 'demo_rival_1' });
  bonds.recordBondEvent({ playerId: pid, npcId: 'wangzhanggui', eventKind: 'rival_clash', delta: -10, reason: '当街翻脸结仇', idempotencyKey: 'demo_rival_2' });
  const tView = traitsSvc.playerTraitsViewOf(pid);
  console.log(`  当前词条（先天 1 + 后天 ${tView.acquiredCount}/${tView.maxAcquired}）：`);
  for (const t of tView.traits) {
    console.log(`    - [${t.kindLabel}/${t.source}] 「${t.name}」：${t.summary}（${t.modsSummary}）`);
  }
  console.log(`  汇总检定修正（硬钳制 -3..+3）：${JSON.stringify(tView.checkBonuses)}`);
  ok(tView.acquiredCount >= 2, '破境与宿敌里程碑均成功铭刻后天词条并汇总检定修正');

  /* ==================== 第五幕：青云宗周期动态风波（阶段四·上） ==================== */
  banner('第五幕 · 青云宗周期动态风波（阶段四·上）');
  const pSect = players.loadPlayerById(pid)!;
  pSect.loc = 'shanxia';
  players.savePlayer(pSect);
  await waitGatewaySlot();
  const afRes = (await app.inject({ method: 'POST', url: '/api/host/sect-affair/refresh', headers: { 'x-token': guest.token } })).json();
  const affair = afRes.affair;
  console.log(`  [青云宗当期风波] (${affair.source}) 「${affair.title}」 · 类型：${affair.affairLabel}`);
  console.log(`    宗门通告：${affair.notice}`);
  console.log(`    同门议论 1：${affair.rumors[0]}`);
  console.log(`    同门议论 2：${affair.rumors[1]}`);
  console.log(`    规则效果：${affair.modsSummary}`);
  const sectTalk = dialogueCtx.replyViewOf(w, players.loadPlayerById(pid)!, {
    npcId: 'yinjie_dizi', playerId: pid, playerName: p0.name, loc: 'shanxia',
    playerText: '师兄，山门近日可太平？', ruleReply: '一切照旧。'
  });
  ok(!!sectTalk && sectTalk.ruleText.includes(affair.title), '核心宗门风波已接入宗门 NPC 对话上下文');

  /* ==================== 第六幕：江湖随机中小宗门与拜山互动（阶段四·下） ==================== */
  banner('第六幕 · 江湖随机中小宗门与拜山论道（阶段四·下）');
  const dynList = (await app.inject({ method: 'GET', url: '/api/host/dynamic-sects', headers: { 'x-token': guest.token } })).json();
  console.log(`  本世界按 worldSeed 随机生成了 ${dynList.sects.length} 座江湖隐世小宗门：`);
  for (const s of dynList.sects) {
    console.log(`    - [${s.anchorLocName}] 「${s.name}」 · ${s.styleLabel} · ${s.alignmentLabel} · 门主 ${s.leaderTitle}${s.leaderName} · 招牌「${s.signatureArt}」`);
  }
  const firstSect = dynList.sects[0];
  await waitGatewaySlot();
  const forgedSect = (await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/forge', headers: { 'x-token': guest.token },
    payload: { sectId: firstSect.sectId }
  })).json();
  const s0 = forgedSect.sect;
  console.log(`\n  [AI 深化首座小宗门] (${s0.source}) 「${s0.name}」（锚点：${s0.anchorLocName}）`);
  console.log(`    流派/倾向（规则锁定）：${s0.styleLabel} · ${s0.alignmentLabel}`);
  console.log(`    宗风祖训：${s0.creed}`);
  console.log(`    山门白描：${s0.intro}`);
  console.log(`    门主与秘传：${s0.leaderTitle}${s0.leaderName} · 招牌「${s0.signatureArt}」`);

  // 前往锚点拜山论道
  const pAnchor = players.loadPlayerById(pid)!;
  pAnchor.loc = s0.anchorLoc;
  pAnchor.realm = Math.max(pAnchor.realm, s0.minRealm);
  players.savePlayer(pAnchor);
  const visited = (await app.inject({
    method: 'POST', url: '/api/host/dynamic-sects/visit', headers: { 'x-token': guest.token },
    payload: { sectId: s0.sectId, action: 'visit' }
  })).json();
  ok(visited.ok && visited.relation.standing > 0, '在锚点拜山论道成功推进修为与宗门立场');
  console.log(`  [拜山论道结算] ${visited.text}`);
  console.log(`    检定详情：${visited.check.attr} 1d20(${visited.check.roll}) + 加值(${visited.check.bonus}) = ${visited.check.total} vs DC ${visited.check.dc} → ${visited.check.outcome}`);

  /* ==================== 总结体检单 ==================== */
  banner('演练总结');
  console.log(`  通过检查项：${passList.length} / ${passList.length}`);
  if (!LIVE) {
    console.log('  各 AI_KINDS 模拟调用次数：' + JSON.stringify(callStats));
  }
  console.log('  提示：如需调用 .env 中配置的真实大模型体验真实文案效果，请运行：');
  console.log('        npm run demo:world:live');
} finally {
  if (app) await app.close();
  driver.closeDb();
  for (const suffix of ['', '-wal', '-shm']) {
    const target = path.join(ROOT, DB_FILE + suffix);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}
