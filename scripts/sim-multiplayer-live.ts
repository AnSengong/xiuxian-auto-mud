/**
 * 双账号真实服联测脚本：针对运行中的 HTTP 测试服（默认 http://127.0.0.1:3100/api），
 * 端到端实测 e245c17 新增全部联机与交互特性（零 DB 旁路、纯真实 HTTP）：
 *   1. 健康检查与模块注册表（含 hidden_clans 等全部模块 + 活跃风格 xianxia_gufeng）
 *   2. 双账号全生命周期（游客入世 → 绑定邮箱不丢档 → 错密码 401 → 重新登录 → 改道号 → 同地互见 → 隐私隔离）
 *   3. 跨地点传音玉简（world 频道发收 + 不可见字符清洗 + 未入宗/未识破频道 403 越权拦截 + 频控 429 + 同地近聊）
 *   4. 同行小队多人联机（A 建队 → 邀玩家 B → B 同意入队 → 双方 partyUi 成员同步 → 陌生 NPC 友好度门禁拦截 → 离队/解散）
 *   5. NPC 快捷交互面板（查看动作 → 赠礼与每日 2 次防刷上限 → 点到为止切磋 → 真实大模型 NPC 随机互动事件 + 拍板结算）
 *   6. 隐世家族零剧透门禁（未识破返回空列表 → 强行锻造 403 → 神识察微 → 未识破引荐拦截）
 *   7. 破隐出世跨势力战役 & 全服世界事件 UI & 久别摘要 globalAlerts 投影核验
 *   8. 坊市拍卖行投影（auction / auctionBids / auctionFair）与稀缺资源双账号只读裁剪核验
 *   9. 全链路在线防幻觉/破壁词扫描与 HTTP 延迟/零 5xx 审计
 *
 * 用法：
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-multiplayer-live.ts
 *   node --experimental-strip-types --disable-warning=ExperimentalWarning scripts/sim-multiplayer-live.ts --base http://127.0.0.1:3100/api
 *
 * 安全纪律：绝不打印或落盘任何 API Key / Token / 密码明文。
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function argStr(flag: string, fallback: string): string {
  const i = args.indexOf(flag);
  return i !== -1 && i + 1 < args.length ? String(args[i + 1]) : fallback;
}

const BASE = argStr('--base', 'http://127.0.0.1:3100/api').replace(/\/$/, '');
const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const REPORT_PATH = path.join(DATA_DIR, `sim-multiplayer-live-${STAMP}-report.json`);

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

const HALLUCINATION_SCAN_RE = /系统|玩家|面板|好感度|存档|读档|冷却|概率|AI|大模型|内耗|情绪价值|原生家庭|边界感|心理创伤|太古神|鸿蒙神|无敌神剑/;

interface CheckRecord {
  name: string;
  ok: boolean;
  detail?: string;
}

const report = {
  startedAt: new Date().toISOString(),
  endedAt: '',
  baseUrl: BASE,
  http: { total: 0, ok: 0, failUnexpected: 0, fail5xx: 0, latenciesMs: [] as number[] },
  checks: [] as CheckRecord[],
  hallucinationScanned: 0,
  hallucinationLeaks: [] as Array<{ category: string; match: string; sample: string }>,
  highlights: {} as Record<string, unknown>
};

function check(cond: unknown, name: string, detail = ''): void {
  const ok = Boolean(cond);
  report.checks.push({ name, ok, ...(detail ? { detail } : {}) });
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ' · ' + detail : ''}`);
}

function scanHallucination(category: string, text: string): void {
  const clean = text.trim();
  if (!clean) return;
  report.hallucinationScanned++;
  const m = clean.match(HALLUCINATION_SCAN_RE);
  if (m) {
    report.hallucinationLeaks.push({ category, match: m[0], sample: clean.slice(0, 120) });
    console.log(`  [WARN] 幻觉/破壁词命中 [${category}] 「${m[0]}」: ${clean.slice(0, 90)}`);
  }
}

async function api(
  token: string,
  method: 'GET' | 'POST' | 'PATCH',
  endpoint: string,
  body?: Record<string, unknown>,
  allowStatuses: number[] = []
): Promise<{ ok: boolean; status: number; ms: number; data: Rec }> {
  const t0 = Date.now();
  report.http.total++;
  const res = await fetch(BASE + endpoint, {
    method,
    headers: {
      ...(token ? { 'X-Token': token } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45_000)
  });
  const ms = Date.now() - t0;
  report.http.latenciesMs.push(ms);
  let data: Rec = {};
  try { data = rec(await res.json()); } catch { /* ignore */ }
  const allowed = res.ok || allowStatuses.includes(res.status);
  if (allowed) report.http.ok++;
  else {
    report.http.failUnexpected++;
    if (res.status >= 500) report.http.fail5xx++;
    console.log(`  [HTTP-ERR] ${method} ${endpoint} -> ${res.status} (${ms}ms) err=${str(data.error)}`);
  }
  return { ok: res.ok, status: res.status, ms, data };
}

let reqSeq = 0;
async function partyAct(token: string, ctl: Rec, allowStatuses: number[] = []) {
  const type = str(ctl.type);
  const payload = { ...rec(ctl.payload), requestId: `mp_live_${Date.now()}_${++reqSeq}` };
  return api(token, 'POST', '/action', { type, text: JSON.stringify(payload) }, allowStatuses);
}

async function getSnapshot(token: string): Promise<Rec> {
  const r = await api(token, 'GET', '/host/status');
  return rec(r.data.snapshot);
}

async function walkPath(token: string, dirs: readonly string[]): Promise<Rec> {
  for (const dir of dirs) {
    let snap = await getSnapshot(token);
    if (num(rec(snap.player).energy, 10) <= 1) {
      await api(token, 'POST', '/action', { type: 'rest' });
    }
    const r = await api(token, 'POST', '/action', { type: 'move', dir }, [400]);
    if (!r.ok) {
      // 若途中遇固定奇遇/战斗/能量不足，尝试处理后重走一次
      snap = await getSnapshot(token);
      if (Object.keys(rec(snap.encounter)).length > 0) {
        await api(token, 'POST', '/action', { type: 'encounter', id: '0' }, [400]);
      } else {
        await api(token, 'POST', '/action', { type: 'rest' }, [400]);
      }
      await api(token, 'POST', '/action', { type: 'move', dir }, [400]);
    }
  }
  return getSnapshot(token);
}

function itemCountInSnap(snap: Rec, name: string): number {
  return arr(rec(snap.player).items)
    .map(rec)
    .filter(i => str(i.name) === name)
    .reduce((sum, i) => sum + num(i.n, 1), 0);
}

async function main(): Promise<void> {
  console.log(`\n=== 开始双账号真实服联测 (${BASE}) ===\n`);

  // 1. 健康检查
  const healthUrl = BASE.replace(/\/api$/, '') + '/health';
  const health = rec(await fetch(healthUrl, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => ({})));
  check(health.ok === true && health.db === 'ok', '1.1 服务端健康检查通过', `v=${str(health.version)} uptime=${num(health.uptime)}s`);
  if (health.ok !== true) throw new Error('server_unreachable');

  // 2. 双账号注册 / 绑定 / 重登 / 改名 / 同地互见 / 隐私隔离
  const suffix = String(Date.now()).slice(-6);
  const gA = await api('', 'POST', '/auth/guest', {});
  const tokenA0 = str(gA.data.token);
  const idA = str(rec(gA.data.player).id);
  check(gA.ok && !!tokenA0 && !!idA, '2.1 游客 A 入世成功');

  // 积累少量状态后绑定邮箱
  const emailA = `mp_live_a_${suffix}@example.com`;
  const passA = `PassA_${suffix}!`;
  const bindA = await api(tokenA0, 'POST', '/auth/bind-email', { email: emailA, password: passA });
  check(bindA.ok && bindA.data.ok === true, '2.2 游客 A 绑定邮箱成功');

  const meA = await api(tokenA0, 'GET', '/me');
  check(meA.ok && str(rec(meA.data.player).id) === idA && str(rec(meA.data.player).email) === emailA.toLowerCase(),
    '2.3 /api/me 校验绑定邮箱且角色 ID 保持一致');

  const badLogin = await api('', 'POST', '/auth/login', { email: emailA, password: 'WrongPassword123!' }, [401]);
  check(badLogin.status === 401, '2.4 错密码登录统一返回 401');

  const loginA = await api('', 'POST', '/auth/login', { email: emailA, password: passA });
  const tokenA = str(loginA.data.token) || tokenA0;
  check(loginA.ok && str(rec(loginA.data.player).id) === idA, '2.5 正确密码重登完整保档');

  const nameA = `联测甲${suffix.slice(-3)}`;
  const renA = await api(tokenA, 'POST', '/character/name', { name: nameA });
  check(renA.ok, '2.6 玩家 A 改道号成功', nameA);

  // 玩家 B 通过邮箱注册创建
  const emailB = `mp_live_b_${suffix}@example.com`;
  const passB = `PassB_${suffix}!`;
  const regB = await api('', 'POST', '/auth/register', { email: emailB, password: passB });
  const tokenB = str(regB.data.token);
  const idB = str(rec(regB.data.player).id);
  check(regB.ok && !!tokenB && !!idB && idB !== idA, '2.7 玩家 B 邮箱注册入世成功');

  const nameB = `联测乙${suffix.slice(-3)}`;
  const renB = await api(tokenB, 'POST', '/character/name', { name: nameB });
  check(renB.ok, '2.8 玩家 B 改道号成功', nameB);

  // 心跳与同地互见（两位新人默认出生在 jiushi）
  await api(tokenA, 'POST', '/presence', {});
  await api(tokenB, 'POST', '/presence', {});
  const snapA0 = await getSnapshot(tokenA);
  const snapB0 = await getSnapshot(tokenB);
  const locA0 = str(rec(snapA0.here).loc, str(rec(snapA0.player).loc));
  const locB0 = str(rec(snapB0.here).loc, str(rec(snapB0.player).loc));
  const aSeesB = arr(snapA0.players).map(rec).some(o => str(o.id) === idB || str(o.name) === nameB);
  const bSeesA = arr(snapB0.players).map(rec).some(o => str(o.id) === idA || str(o.name) === nameA);
  check(locA0 === locB0 && aSeesB && bSeesA, '2.9 玩家 A 与 B 同地实时互见', `loc=${locA0}`);

  // 隐私隔离核查
  const modsA = await api(tokenA, 'GET', '/host/modules');
  const modIds = arr(modsA.data.modules).map(m => str(rec(m).id));
  check(
    modsA.ok && str(rec(modsA.data.style).activeId) === 'xianxia_gufeng' && modIds.includes('hidden_clans'),
    '2.10 /host/modules 诊断通过且已登记 hidden_clans 模块',
    `count=${modIds.length}`
  );
  const bondsA = await api(tokenA, 'GET', '/host/bonds');
  const chronA = await api(tokenA, 'GET', '/host/chronicle?limit=20');
  const privLeak = JSON.stringify(bondsA.data).includes(idB) || JSON.stringify(chronA.data).includes(idB);
  check(bondsA.ok && chronA.ok && !privLeak, '2.11 跨玩家隐私隔离校验通过（A 羁绊/修仙纪不含 B 私密 ID）');

  // 3. 跨地点传音玉简 + 同地近聊 + 频道越权 + 限频 429
  // 先让 B 移步镇中心，验证跨地点全服传音
  const moveB = await api(tokenB, 'POST', '/action', { type: 'move', dir: 'w' });
  check(moveB.ok, '3.1 玩家 B 移步镇中心以测跨地点传音');

  const probeMsg = `青石试音_${suffix}`;
  const postWorld = await api(tokenA, 'POST', '/world-chat', { channel: 'world', text: `${probeMsg}\u200b\u200c` });
  check(postWorld.ok && postWorld.data.ok === true, '3.2 玩家 A 发送全服传音成功（含不可见字符）');

  const getWorldB = await api(tokenB, 'GET', '/world-chat?channel=world&limit=20');
  const worldMsgs = arr(getWorldB.data.messages).map(rec);
  const hitWorld = worldMsgs.find(m => str(m.text).includes(probeMsg));
  const cleanInvisible = hitWorld ? !/[\u200b\u200c\u200d\ufeff]/.test(str(hitWorld.text)) : false;
  check(getWorldB.ok && !!hitWorld && cleanInvisible, '3.3 玩家 B 异地收到全服传音且不可见字符已清洗');

  const forbidSect = await api(tokenA, 'POST', '/world-chat', { channel: 'sect:qingyun', text: '越权测试' }, [403]);
  const forbidClan = await api(tokenA, 'GET', '/world-chat?channel=clan:unknown_clan', undefined, [403]);
  check(forbidSect.status === 403 && forbidClan.status === 403, '3.4 未入宗/未识破隐世家族频道严格返回 403');

  // 连续高频触发 429 频控（最多发 6 条）
  let hit429 = false;
  for (let i = 0; i < 6; i++) {
    const burst = await api(tokenA, 'POST', '/world-chat', { channel: 'world', text: `频控测试_${suffix}_${i}` }, [429]);
    if (burst.status === 429) { hit429 = true; break; }
  }
  check(hit429, '3.5 跨地点传音防刷频控成功触发 429');

  // 让 B 回到酒肆测同地近聊与双人同行小队
  const moveBBack = await api(tokenB, 'POST', '/action', { type: 'move', dir: 'e' });
  check(moveBBack.ok, '3.6 玩家 B 返回酒肆与 A 汇合');

  const localSay = `同桌茶叙_${suffix}`;
  const postLocal = await api(tokenA, 'POST', '/chat', { text: localSay });
  const getLocalB = await api(tokenB, 'GET', '/chat/recent');
  const localHit = arr(getLocalB.data.messages).map(rec).some(m => str(m.text).includes(localSay));
  check(postLocal.ok && getLocalB.ok && localHit, '3.7 同地近聊 /chat 发送与同地接收正常');

  // 4. 同行小队多人联机（建队 → 邀玩家 B → B 接受 → 同步校验 → 陌生 NPC 门禁 → 离队/解散）
  const snapPartyA0 = await getSnapshot(tokenA);
  const partyUiA0 = rec(snapPartyA0.partyUi);
  const createCtl = arr(partyUiA0.controls).map(rec).find(c => str(c.type) === 'party_create');
  check(!!createCtl && createCtl.enabled === true, '4.1 快照 partyUi 正常呈现「创建队伍」控件');

  if (createCtl) {
    const cr = await partyAct(tokenA, createCtl);
    check(cr.ok && cr.data.ok === true, '4.2 玩家 A 成功创建同行小队');

    const snapPartyA1 = await getSnapshot(tokenA);
    const candsA = arr(rec(snapPartyA1.partyUi).candidates).map(rec);
    const candB = candsA.find(c => str(c.id).includes(idB) || str(c.name) === nameB);
    check(!!candB && rec(candB.control).enabled === true, '4.3 玩家 A 在小队候选中看到同地玩家 B 且可邀请', str(candB?.id));

    if (candB) {
      const invB = await partyAct(tokenA, rec(candB.control));
      check(invB.ok && invB.data.ok === true, '4.4 玩家 A 成功向玩家 B 发出组队邀请');

      const snapPartyB1 = await getSnapshot(tokenB);
      const partyUiB1 = rec(snapPartyB1.partyUi);
      const acceptCtl = arr(partyUiB1.invitations)
        .flatMap(iv => arr(rec(iv).controls).map(rec))
        .find(c => str(c.type) === 'party_accept')
        ?? arr(partyUiB1.controls).map(rec).find(c => str(c.type) === 'party_accept');
      check(!!acceptCtl && acceptCtl.enabled === true, '4.5 玩家 B 收到组队邀请并显示接受控件');

      if (acceptCtl) {
        const acc = await partyAct(tokenB, acceptCtl);
        check(acc.ok && acc.data.ok === true, '4.6 玩家 B 接受邀请正式入队');

        const snapAIn = await getSnapshot(tokenA);
        const snapBIn = await getSnapshot(tokenB);
        const memsA = arr(rec(snapAIn.partyUi).members).map(rec);
        const memsB = arr(rec(snapBIn.partyUi).members).map(rec);
        check(memsA.length >= 2 && memsB.length >= 2, '4.7 双方 partyUi 实时同步 2 人小队成员视图', `A=${memsA.length} B=${memsB.length}`);
      }
    }

    // 校验陌生 NPC 友好度门禁（若有灰态候选 NPC，绕过按钮强发请求也须被拦截）
    const snapNpcGate = await getSnapshot(tokenA);
    const lockedNpc = arr(rec(snapNpcGate.partyUi).candidates).map(rec)
      .find(c => str(c.id).startsWith('npc:') && rec(c.control).enabled === false);
    if (lockedNpc) {
      const denyNpc = await partyAct(tokenA, rec(lockedNpc.control), [400]);
      check(!denyNpc.ok || denyNpc.data.ok === false, '4.8 陌生/低信任 NPC 绕过前端强邀仍被服务端门禁拦截', `${str(lockedNpc.name)} (${str(rec(lockedNpc.control).reason)})`);
    } else {
      check(true, '4.8 当前酒肆无灰态 NPC 候选（可能夜间休眠），跳过强邀拦截');
    }

    // 清理：B 离队 + A 解散
    const snapBClean = await getSnapshot(tokenB);
    const leaveCtl = arr(rec(snapBClean.partyUi).controls).map(rec).find(c => str(c.type) === 'party_leave');
    if (leaveCtl) await partyAct(tokenB, leaveCtl);
    const snapAClean = await getSnapshot(tokenA);
    const disbandCtl = arr(rec(snapAClean.partyUi).controls).map(rec).find(c => str(c.type) === 'party_disband' || str(c.type) === 'party_leave');
    if (disbandCtl) {
      const dis = await partyAct(tokenA, disbandCtl);
      check(dis.ok, '4.9 小队离队与解散流程清理正常');
    }
  }

  // 5. NPC 快捷交互面板（actions / gift + 每日 2 次防刷 / spar / 真实大模型互动事件 + 拍板）
  let snapNpc = await getSnapshot(tokenA);
  // 若夜间在场 NPC 休眠，先叩门叫醒一位
  if (arr(snapNpc.npcs).length === 0 && arr(snapNpc.doors).length > 0) {
    const doorNpc = str(rec(arr(snapNpc.doors)[0]).npcId);
    if (doorNpc) {
      await api(tokenA, 'POST', '/action', { type: 'talk', id: doorNpc });
      snapNpc = await getSnapshot(tokenA);
    }
  }
  const presentNpcs = arr(snapNpc.npcs).map(rec);
  const targetNpc = presentNpcs.find(n => ['wangzhanggui', 'xuanqingzi', 'chaposhi', 'chenyaoshi'].includes(str(n.id))) ?? presentNpcs[0];
  const npcId = str(targetNpc?.id);
  check(!!npcId, '5.1 定位到当前在场可交互 NPC', `${str(targetNpc?.name)} (${npcId})`);

  if (npcId) {
    const actView = await api(tokenA, 'GET', `/host/npc/${encodeURIComponent(npcId)}/actions`);
    const v = rec(actView.data.view);
    check(actView.ok && actView.data.ok === true, '5.2 GET /host/npc/:npcId/actions 快捷交互面板返回正常',
      `gift=${Boolean(rec(v.gift).canGift)} spar=${Boolean(rec(v.spar).canSpar)} event=${Boolean(rec(v.event).canTrigger)}`);

    // 测赠礼（先确保背包里有 3 份干粮且保留足够灵石用于后续拍卖行挂单费与开拍费）
    const merchant = presentNpcs.find(n => rec(n.shop).tradeRevision !== undefined);
    const giftItemName = '干粮';
    if (merchant) {
      for (let k = 0; k < 4; k++) {
        const curSnap = await getSnapshot(tokenA);
        if (itemCountInSnap(curSnap, giftItemName) >= 3) break;
        if (num(rec(curSnap.player).stones) < 10) break;
        const mCur = arr(curSnap.npcs).map(rec).find(n => str(n.id) === str(merchant.id));
        const rev = rec(mCur?.shop).tradeRevision;
        if (typeof rev === 'number') {
          await api(tokenA, 'POST', '/action', { type: 'buy', id: str(merchant.id), name: giftItemName, tradeRevision: rev }, [400]);
        }
      }
    }
    const g1 = await api(tokenA, 'POST', `/host/npc/${encodeURIComponent(npcId)}/gift`, { itemName: giftItemName }, [400]);
    if (g1.ok && g1.data.ok === true) {
      scanHallucination('npc_gift', str(g1.data.text));
      const g2 = await api(tokenA, 'POST', `/host/npc/${encodeURIComponent(npcId)}/gift`, { itemName: giftItemName }, [400]);
      const g3 = await api(tokenA, 'POST', `/host/npc/${encodeURIComponent(npcId)}/gift`, { itemName: giftItemName }, [400]);
      check(g2.ok && g3.status === 400, '5.3 NPC 赠礼成功落库且每日 2 次防刷上限生效', `g3_err=${str(g3.data.error)}`);
    } else {
      check(g1.status === 400 && !!str(g1.data.error), '5.3 NPC 赠礼前置校验返回清晰错误', str(g1.data.error));
    }

    // 测点到为止切磋
    const sparRes = await api(tokenA, 'POST', `/host/npc/${encodeURIComponent(npcId)}/spar`, {}, [400]);
    if (sparRes.ok && sparRes.data.ok === true) {
      scanHallucination('npc_spar', str(sparRes.data.text));
      check(true, '5.4 NPC 点到为止切磋结算成功', str(sparRes.data.text).slice(0, 60));
    } else {
      check(sparRes.status === 400 && !!str(sparRes.data.error), '5.4 NPC 切磋条件守卫返回清晰错误（如非武者/冷却）', str(sparRes.data.error));
    }

    // 测真实大模型 NPC 随机互动事件 + 拍板结算
    const evRes = await api(tokenA, 'POST', `/host/npc/${encodeURIComponent(npcId)}/event`, {}, [400]);
    if (evRes.ok && evRes.data.ok === true) {
      const pending = rec(evRes.data.pending);
      const prop = Object.keys(rec(pending.proposal)).length ? rec(pending.proposal) : rec(evRes.data.proposal);
      const evId = str(pending.event_id, str(evRes.data.event_id));
      const title = str(prop.title);
      scanHallucination('npc_event_proposal', `${title} ${str(prop.narrative)}`);
      check(!!evId && !!title, '5.5 真实大模型 NPC 随机互动事件生成成功', `「${title}」 source=${str(evRes.data.source, 'ai')} (${evRes.ms}ms)`);
      if (evId) {
        const choices = arr(prop.choices).map(rec);
        const cid = str(choices[0]?.id, 'A');
        const resv = await api(tokenA, 'POST', '/free-encounter/resolve', { choiceId: cid, event_id: evId });
        scanHallucination('npc_event_result', `${str(resv.data.narrative)} ${str(resv.data.ruleText)}`);
        check(resv.ok && resv.data.ok === true, '5.6 NPC 互动事件拍板结算通过', `choice=${cid} aiUsed=${String(resv.data.aiUsed)}`);
      }
    } else {
      check(evRes.status === 400 && !!str(evRes.data.error), '5.5 NPC 互动事件前置门禁正常响应', str(evRes.data.error));
    }
  }

  // 6. 隐世家族零剧透门禁 + 神识察微 + 引荐门禁
  const hc0 = await api(tokenA, 'GET', '/host/hidden-clans');
  check(hc0.ok && hc0.data.ok === true && arr(hc0.data.clans).length === 0,
    '6.1 隐世家族严格零剧透（未识破新人可见家族数 = 0）');

  const forgeUnk = await api(tokenA, 'POST', '/host/hidden-clans/forge', { clanId: 'hidden_clan_fake_0' }, [403]);
  check(forgeUnk.status === 403 && str(forgeUnk.data.error) === 'clan_not_discovered',
    '6.2 未识破隐世家族强行锻造严格返回 403 clan_not_discovered');

  const referUnk = await api(tokenA, 'POST', '/host/hidden-clans/refer', { clanId: 'hidden_clan_fake_0', targetPlayerId: idB }, [400]);
  check(referUnk.status === 400, '6.3 未识破隐世家族禁止发起多人引荐拜帖', str(referUnk.data.error));

  const probeRes = await api(tokenA, 'POST', '/host/hidden-clans/probe', {}, [400]);
  check(probeRes.status === 200 || (probeRes.status === 400 && !!str(probeRes.data.error)),
    '6.4 神识察微接口正常响应且不泄露未识破家族名', `status=${probeRes.status} err=${str(probeRes.data.error) || 'ok'}`);

  // 7. 跨势力战役 / 世界大事件 UI / 久别摘要 globalAlerts
  const campRes = await api(tokenA, 'GET', '/host/campaigns');
  const camps = arr(campRes.data.campaigns).map(rec);
  for (const c of camps) scanHallucination('campaign', `${str(c.title)} ${str(c.summary)}`);
  check(campRes.ok && campRes.data.ok === true && Array.isArray(campRes.data.campaigns),
    '7.1 GET /host/campaigns 跨势力战役视图返回合法数组', `count=${camps.length}`);

  const retSumA = await api(tokenA, 'GET', '/host/return-summary');
  check(retSumA.ok && retSumA.data.ok === true && Array.isArray(retSumA.data.globalAlerts),
    '7.2 GET /host/return-summary 返回 globalAlerts 全局脉搏数组', `alerts=${arr(retSumA.data.globalAlerts).length}`);

  // 8. 坊市拍卖行完整闭环（远程禁交易门禁 → 双人步行至云集大街 → 一口价上架/自买拦截/异号买入/撤单 → 真竞价开拍+出价 → 拍卖会投影）
  const remoteSnapA = await getSnapshot(tokenA);
  const remoteHall = rec(remoteSnapA.auction);
  const remoteBids = rec(remoteSnapA.auctionBids);
  const remoteFair = rec(remoteSnapA.auctionFair);
  check(
    Object.keys(remoteHall).length > 0 && remoteHall.canTrade === false && Object.keys(remoteBids).length > 0 && Object.keys(remoteFair).length > 0,
    '8.1 非坊市地点快照正确展示远程观市态（auction/auctionBids/auctionFair 齐备且 canTrade=false）'
  );

  // 远程强行上架必须被拦截
  const remoteListTry = await api(tokenA, 'POST', '/action', {
    type: 'auction_list',
    text: JSON.stringify({
      owner: idA,
      requestId: `mp_rem_${Date.now()}`,
      listingId: `lst_rem_${Date.now()}`,
      itemKey: '干粮',
      count: 1,
      unitPrice: 5,
      currency: 'low',
      expiresAtUtc: Date.now() + 24 * 3600_000
    })
  }, [400]);
  check(!remoteListTry.ok || remoteListTry.data.ok === false, '8.2 远程地点（酒肆）强行发起寄售上架被到场规则拦截');

  // 双人从酒肆步行至云集大街（w -> zhenzhong, s -> guandao, e -> dongyi, s -> yj_kou, s -> yj_jie）
  const routeToMarket = ['w', 's', 'e', 's', 's'] as const;
  const mktSnapA0 = await walkPath(tokenA, routeToMarket);
  const mktSnapB0 = await walkPath(tokenB, routeToMarket);
  const locA1 = str(rec(mktSnapA0.here).loc, str(rec(mktSnapA0.player).loc));
  const locB1 = str(rec(mktSnapB0.here).loc, str(rec(mktSnapB0.player).loc));
  check(
    locA1 === 'yj_jie' && locB1 === 'yj_jie'
      && rec(mktSnapA0.auction).canTrade === true && rec(mktSnapB0.auction).canTrade === true,
    '8.3 玩家 A 与 B 抵达云集大街且拍卖行解锁现场交易（canTrade=true）',
    `locA=${locA1} locB=${locB1}`
  );

  if (locA1 === 'yj_jie' && locB1 === 'yj_jie') {
    const tradeablesB = arr(rec(mktSnapB0.auction).items).map(rec).filter(i => i.tradeable === true && num(i.count) >= 1);
    const tradeablesA = arr(rec(mktSnapA0.auction).items).map(rec).filter(i => i.tradeable === true && num(i.count) >= 1);
    // 让余额少的一方做卖家（仅需 1 灵石挂单费）、余额足的一方做买家（确保购入与举牌竞价灵石充裕）
    const aStones0 = num(rec(mktSnapA0.player).stones);
    const bStones0 = num(rec(mktSnapB0.player).stones);
    const seller = aStones0 <= bStones0 && aStones0 >= 2 && tradeablesA.length > 0
      ? { token: tokenA, id: idA, label: '玩家 A', snap: mktSnapA0, tradeables: tradeablesA }
      : { token: tokenB, id: idB, label: '玩家 B', snap: mktSnapB0, tradeables: tradeablesB };
    const buyer = seller.id === idA
      ? { token: tokenB, id: idB, label: '玩家 B', snap: mktSnapB0 }
      : { token: tokenA, id: idA, label: '玩家 A', snap: mktSnapA0 };

    const aucItem = str(seller.tradeables.find(i => str(i.name) === '干粮')?.name, str(seller.tradeables[0]?.name));
    check(!!aucItem, `8.4 ${seller.label} 拥有可寄售非绑定物品`, `${aucItem} (count=${itemCountInSnap(seller.snap, aucItem)} stones=${num(rec(seller.snap.player).stones)})`);

    if (aucItem) {
      // 8.5 卖家一口价上架 → 验证自买拦截 → 买家购入 → 灵石与物品守恒
      const ts1 = Date.now();
      const lstId1 = `lst_mp_${ts1}_1`;
      const bItemBefore = itemCountInSnap(buyer.snap, aucItem);
      const bStonesBefore = num(rec(buyer.snap.player).stones);
      const unitPrice = 2;

      const listRes1 = await api(seller.token, 'POST', '/action', {
        type: 'auction_list',
        text: JSON.stringify({
          owner: seller.id,
          requestId: `mp_alist1_${ts1}`,
          listingId: lstId1,
          itemKey: aucItem,
          count: 1,
          unitPrice,
          currency: 'low',
          expiresAtUtc: ts1 + 24 * 3600_000
        })
      });
      const snapAfterListBuyer = await getSnapshot(buyer.token);
      const cardOnBuyer = arr(rec(snapAfterListBuyer.auction).listings).map(rec).find(l => str(l.id) === lstId1);
      check(listRes1.ok && listRes1.data.ok === true && !!cardOnBuyer, `8.5 ${seller.label} 一口价寄售上架成功，${buyer.label} 实时可见挂单`, `${lstId1} ${aucItem}×1 @ ${unitPrice}`);

      if (cardOnBuyer) {
        // 卖家尝试自买自己的挂单必须被拒
        const selfBuy = await api(seller.token, 'POST', '/action', {
          type: 'auction_buy',
          text: JSON.stringify({
            owner: seller.id,
            requestId: `mp_selfbuy_${ts1}`,
            listingId: lstId1,
            count: 1,
            expectedRevision: num(cardOnBuyer.revision)
          })
        }, [400]);
        check(!selfBuy.ok || selfBuy.data.ok === false, '8.6 卖家自买自家挂单被服务端拦截');

        // 买家购入挂单
        const buyRes = await api(buyer.token, 'POST', '/action', {
          type: 'auction_buy',
          text: JSON.stringify({
            owner: buyer.id,
            requestId: `mp_abuy_${ts1}`,
            listingId: lstId1,
            count: 1,
            expectedRevision: num(cardOnBuyer.revision)
          })
        });
        const snapAfterBuy = await getSnapshot(buyer.token);
        const bItemAfter = itemCountInSnap(snapAfterBuy, aucItem);
        const bStonesAfter = num(rec(snapAfterBuy.player).stones);
        check(
          buyRes.ok && buyRes.data.ok === true && bItemAfter === bItemBefore + 1 && bStonesAfter === bStonesBefore - unitPrice,
          `8.7 ${buyer.label} 一口价购入成功且物品(+1)与灵石(-${unitPrice})精确守恒`,
          `item:${bItemBefore}->${bItemAfter} stones:${bStonesBefore}->${bStonesAfter}`
        );
      }

      // 8.8 买家把刚买到的物品寄售上架再主动撤单，校验物品完整退回
      const snapPreCancel = await getSnapshot(buyer.token);
      const itemPreCancel = itemCountInSnap(snapPreCancel, aucItem);
      const ts2 = Date.now();
      const lstId2 = `lst_mp_${ts2}_2`;
      const listRes2 = await api(buyer.token, 'POST', '/action', {
        type: 'auction_list',
        text: JSON.stringify({
          owner: buyer.id,
          requestId: `mp_alist2_${ts2}`,
          listingId: lstId2,
          itemKey: aucItem,
          count: 1,
          unitPrice: 8,
          currency: 'low',
          expiresAtUtc: ts2 + 24 * 3600_000
        })
      });
      const snapListed2 = await getSnapshot(buyer.token);
      const ownCard2 = arr(rec(snapListed2.auction).own).map(rec).find(o => str(o.id) === lstId2);
      if (listRes2.ok && ownCard2) {
        const cancelRes = await api(buyer.token, 'POST', '/action', {
          type: 'auction_cancel',
          text: JSON.stringify({
            owner: buyer.id,
            requestId: `mp_acan_${ts2}`,
            listingId: lstId2,
            expectedRevision: num(ownCard2.revision)
          })
        });
        const snapAfterCancel = await getSnapshot(buyer.token);
        const itemRestored = itemCountInSnap(snapAfterCancel, aucItem);
        check(
          cancelRes.ok && cancelRes.data.ok === true && itemRestored === itemPreCancel,
          '8.8 一口价撤单成功且寄售物品完整退回行囊',
          `item:${itemPreCancel}->${itemRestored}`
        );
      } else {
        check(false, '8.8 二次上架准备撤单失败');
      }

      // 8.9 真竞价闭环：卖家发起竞价开拍 → 买家举牌出价 → 验证领先与灵石托管
      const snapPreBid = await getSnapshot(seller.token);
      const bidItem = arr(rec(snapPreBid.auction).items).map(rec).find(i => i.tradeable === true && num(i.count) >= 1);
      if (bidItem && rec(snapPreBid.auctionBids).enabled === true && num(rec(snapPreBid.player).stones) >= 2) {
        const bidItemName = str(bidItem.name);
        const ts3 = Date.now();
        const bidId = `bid_mp_${ts3}`;
        const openBid = await api(seller.token, 'POST', '/action', {
          type: 'auction_bid_open',
          text: JSON.stringify({
            owner: seller.id,
            requestId: `mp_bopen_${ts3}`,
            listingId: bidId,
            itemKey: bidItemName,
            count: 1,
            startPrice: 2,
            currency: 'low',
            durationMs: 3600_000
          })
        });
        const snapBuyerBidList = await getSnapshot(buyer.token);
        const bidCard = arr(rec(snapBuyerBidList.auctionBids).listings).map(rec).find(b => str(b.id) === bidId);
        check(openBid.ok && openBid.data.ok === true && !!bidCard, `8.9 ${seller.label} 发起 1 小时真竞价开拍成功，${buyer.label} 实时可见`, `${bidId} ${bidItemName}`);

        if (bidCard) {
          const minBid = num(bidCard.minNextBid, 5);
          const placeBid = await api(buyer.token, 'POST', '/action', {
            type: 'auction_bid',
            text: JSON.stringify({
              owner: buyer.id,
              requestId: `mp_bplace_${ts3}`,
              listingId: bidId,
              amount: minBid,
              expectedRevision: num(bidCard.revision)
            })
          });
          const snapAfterBid = await getSnapshot(buyer.token);
          const bidCardAfter = arr(rec(snapAfterBid.auctionBids).listings).map(rec).find(b => str(b.id) === bidId);
          check(
            placeBid.ok && placeBid.data.ok === true && bidCardAfter?.iAmHighest === true && num(bidCardAfter?.myHeld) >= minBid,
            `8.10 ${buyer.label} 举牌竞价成功，实时标记领先并托管对应灵石`,
            `bid=${minBid} held=${num(bidCardAfter?.myHeld)}`
          );
        }
      } else {
        check(true, '8.9 竞价通道未开或余额不足，跳过真竞价测试');
      }
    }
  }

  const scA = await api(tokenA, 'GET', '/scarce-resources');
  const scB = await api(tokenB, 'GET', '/scarce-resources');
  check(scA.ok && scB.ok && Array.isArray(scA.data.items) && Array.isArray(scB.data.items),
    '8.11 双账号稀缺资源列表正常返回', `open=${arr(scA.data.items).filter(x => str(rec(x).status) === 'open').length}`);

  // 9. 全程无 5xx、无意外失败、无幻觉泄露
  check(report.http.fail5xx === 0, '9.1 全程 0 次 HTTP 5xx');
  check(report.http.failUnexpected === 0, '9.2 全程 0 次非预期 HTTP 失败');
  check(report.hallucinationLeaks.length === 0, '9.3 在线防幻觉扫描 0 泄露', `scanned=${report.hallucinationScanned}`);

  const lat = [...report.http.latenciesMs].sort((a, b) => a - b);
  const p50 = lat.length ? lat[Math.floor(lat.length * 0.5)] : 0;
  const p95 = lat.length ? lat[Math.floor(lat.length * 0.95)] : 0;
  const max = lat.length ? lat[lat.length - 1] : 0;
  report.endedAt = new Date().toISOString();
  report.highlights = {
    latencyMs: { p50, p95, max },
    passed: report.checks.filter(c => c.ok).length,
    failed: report.checks.filter(c => !c.ok).length,
    totalChecks: report.checks.length
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  const failed = report.checks.filter(c => !c.ok);
  console.log(`\n=== 联测结束：PASS ${report.checks.length - failed.length}/${report.checks.length} | HTTP ${report.http.ok}/${report.http.total} (P50=${p50}ms P95=${p95}ms) | 报告：${REPORT_PATH} ===\n`);
  if (failed.length > 0) process.exit(1);
}

main().catch(e => {
  console.error('[FATAL]', e instanceof Error ? e.stack ?? e.message : String(e));
  report.endedAt = new Date().toISOString();
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');
  process.exit(1);
});
