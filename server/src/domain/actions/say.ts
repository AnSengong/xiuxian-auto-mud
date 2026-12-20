/**
 * SAY —— 附近聊天。**0 耗时**（聊天不该推进世界时钟，RB-11）。
 *
 * 真人试玩第二轮（P2）：支持「对谁说」——
 *   - 不带目标 = 对附近所有人说（既有语义，行为不变）
 *   - target=npc  = 对在场 NPC 说（校验 `w.npc[id].loc === p.loc`，纯内存可判）
 *   - target=player = 对同地点在线玩家说（校验 `state.peers`，由 runtime 注入 —— domain 无 IO）
 *
 * 注意：**附近聊天仍按地点可见，目标只是"话语指向"，不是私聊**（本轮明令不做私聊）。
 * 对 NPC 的**交谈**（有回应、耗时）走 `talk`，不走本动作。
 *
 * 本模块只产出事件，**不落库** —— 持久化由路由层负责（domain 保持 IO-free）。
 * 可见范围 = 同地点，由路由层按 loc 过滤。
 */
import type { GameEvent, GameState } from '../types.ts';
import { npcDefOf } from '../npc-registry.ts';
import { registerAction } from '../action-kernel.ts';
import { sayAllowed } from '../say-limit.ts';
import { scrubInvisible } from '../../shared/text-scrub.ts';
import { SAY_TOO_FAST_TEXT } from '../data/chat-limits.ts';

/** 解析结果：{ whom } = 合法目标；null = 无目标；{ error } = 非法目标 */
type TargetRes =
  | { whom: null }
  | { whom: { type: 'player' | 'npc'; id: string; name: string } }
  | { error: string };

/**
 * 目标解析与校验 —— 规则留在 domain（"目标必须在场"是游戏规则，不是参数格式）。
 * 判据全部来自内存状态：NPC 查 `w.npc`，玩家查 runtime 注入的 `state.peers`。
 */
function resolveTarget(
  state: GameState,
  targetId?: string,
  targetType?: 'player' | 'npc'
): TargetRes {
  if (targetId === undefined || targetId === '') return { whom: null };

  if (targetType === 'npc') {
    const def = npcDefOf(state.world, targetId);
    const st = state.world.npc[targetId];
    if (!def || !st) return { error: '此人不在这里。' };
    if (st.loc !== state.player.loc) return { error: '此人不在这里。' };
    return { whom: { type: 'npc', id: targetId, name: def.name } };
  }

  if (targetType === 'player') {
    /* peers 未注入（runtime 只在有玩家目标时才查库）或查无此人 = 不在场 */
    const peer = state.peers?.find((x) => x.id === targetId);
    if (!peer) return { error: '那人不在近处。' };
    return { whom: { type: 'player', id: targetId, name: peer.name } };
  }

  return { error: '要对谁说？' };
}

function doSay(
  state: GameState,
  events: GameEvent[],
  raw: string,
  targetId?: string,
  targetType?: 'player' | 'npc'
): void {
  const p = state.player;
  /* C2-73：不可见 / 方向控制字符先剥（防 RTL 覆盖冒充别人发言、零宽字符拆词绕过守卫） */
  const msg = scrubInvisible(raw ?? '').trim();
  if (!msg) {
    events.push({ t: 'sys', text: '你要说什么？', loc: p.loc, actor: p.id });
    return;
  }
  if (msg.length > 200) {
    events.push({ t: 'bad', text: '话太长了，没人听得完。（上限 200 字）', loc: p.loc, actor: p.id });
    return;
  }

  /* ---- 目标校验先于发话：目标不在场，这句话就没说出口（不产生 chat 事件） ---- */
  const res = resolveTarget(state, targetId, targetType);
  if ('error' in res) {
    events.push({ t: 'bad', text: res.error, loc: p.loc, actor: p.id });
    return;
  }

  /* ★ T-251：发言限速（8 句 / 10 秒，滑动窗口；被拒的话不入窗口、不产生 chat 事件、不入库） */
  /* 只在调用方给了真实时钟（runtime 总是给）时限速：domain 不自己读墙钟，纯函数调用（parity 探针 / 单测）保持确定性 */
  if (state.now !== undefined && !sayAllowed(p.id, state.now)) {
    // T244: this request was refused; no world fact happened. Keep the hint
    // private in the bounded presentation channel, without a persistent event ID.
    events.push({ t: 'bad', text: SAY_TOO_FAST_TEXT, loc: p.loc, actor: p.id, audience: 'self', presentation: true });
    return;
  }

  /* 显示名由服务端拼（铁律 6）：不带目标 = 原样；带目标 = "对某某说：" 前缀。
     chat 面板按 speaker 渲染，target 信息走结构化字段（前端可自行选择怎么摆）。 */
  const text = res.whom ? '对' + res.whom.name + '说：' + msg : msg;
  const ev: GameEvent = {
    t: 'chat',
    text,
    loc: p.loc,
    actor: p.id,
    speaker: p.name,
    /* ★ T-089（F-1）：公开发言**显式**标 scene —— 此前靠"有 speaker 就广播"的启发式兜底，
       F-1 移除启发式后必须显式声明（chat 本就是公共行为）。 */
    audience: 'scene'
  };
  if (res.whom) {
    ev.targetId = res.whom.id;
    ev.targetType = res.whom.type;
    ev.targetName = res.whom.name;
  }
  events.push(ev);
}

registerAction('say', (state, events, action) =>
  doSay(state, events, action.text ?? '', action.targetId, action.targetType));
