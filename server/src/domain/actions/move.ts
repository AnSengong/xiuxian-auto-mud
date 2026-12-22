import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../../shared/config.ts';
/**
 * MOVE —— 移动。**1 耗时**。
 *
 * 事件分三类（组 A 修正的要点 + 真人试玩第二轮 D 项补全）：
 *   - 我自己的叙述（"你从东边走进了【悦来酒肆】"）= self，别人看不到
 *   - "谢长宁从东边走了进来"（新地点）= scene，目标地点的人都看到
 *   - "谢长宁向西去了"（旧地点）= scene，原地点的人都看到 —— **此前缺失**，
 *     真人试玩发现原地点的人只看见别人凭空消失，补上这一半。
 *
 * 方向词全部按**实际地图边与移动方向**计算（OPPOSITE 表），不硬编码。
 * 语义（以从 A 向东走到 B 为例，dir=e）：
 *   - 原地点 A 的人看到：「某某向东去了」   —— 移动方向（DIRNAME[dir]）
 *   - 本人 / 目标地点 B 的人看到：「（你/某某）从西边走（了）进（来）」 —— 来向（DIRNAME[OPPOSITE[dir]]，
 *     A 在 B 的西边，所以他是从西边来的）
 * 两个旁观视角用的是同一张 OPPOSITE 表 —— 同一次移动，
 * 「向东去了」与「从西边走了进来」必然成对出现，不可能都含"东"。
 *
 * `memo: true`（我的行迹）：本人移动叙述 + 初至 + 初见李慕白 ——
 * "你从北边进入了悦来酒肆""你第一次遇见李慕白"正是行迹该记的事（P3）。
 */
import type { ExitDir, GameEvent, GameState } from '../types.ts';
import { LOCATIONS, DIRNAME } from '../world-data.ts';
import { npcDefsAt } from '../npc-registry.ts';
import { hiddenAsleep } from '../npc-schedule.ts';   /* ★ T-197 */
import { locationTraceOf } from '../incident.ts';
import { arrivalReactionOf } from '../npc-react.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { ensureSectMembership } from '../sect-membership.ts';
import { dangerWarningOf, locationRefusal } from '../location-danger.ts';
import { sectAtLocation } from '../data/sects.ts';
/* ★ 首期地图认知：抵达即知名 + 记下真实走通的这一步（只写 flags.mapKnowledge，与 visited / 门禁分开） */
import { noteArrival } from '../map-cognition.ts';
/* ★ GUIDE-CLUE-04：首次走到线索指向地 ⇒ 一行私有回声（只用线表原文） */
import { clueEchoAt } from '../questline.ts';
import { closePeerInvitation } from '../sect-peer-interaction.ts';
import { onSectArrival } from '../sect-proactive.ts';

/**
 * 每次走进青云山脚都有的一句景语（`epic`）。★ T-163：赶路据此认出它 —— 途经的地方都去过，
 * 这句是**重复的景**，不是世界新演出的故事，不该把赶路拦在山脚（否则去山门以上每趟都要点两次）。
 */
export const SHANXIA_GAZE = '石阶尽头的雾里，似乎有个人在看你。你回头看，什么也没有。';

export function doMove(state: GameState, events: GameEvent[], dir?: ExitDir, peerArrival=true): void {
  const p = state.player;
  const l = LOCATIONS[p.loc]!;

  if (!dir) {
    events.push({ t: 'sys', text: '往哪走？', loc: p.loc, actor: p.id });
    return;
  }
  const to = l.exits[dir];
  if (!to || !LOCATIONS[to]) {
    events.push({ t: 'sys', text: '这边过不去。', loc: p.loc, actor: p.id });
    return;
  }

  const from = p.loc;
  /* ★ C2-23 / D-294：宗门入宗门禁 + 地点门禁（境界 / 职阶 / 主线）的唯一判据 */
  const refusal = locationRefusal(p, to);
  if (refusal) { events.push({ t: 'sys', text: refusal, loc: p.loc, actor: p.id }); return; }
  closePeerInvitation(p,state.world,'leave');
  p.loc = to;
  if (sectAtLocation(to)) ensureSectMembership(p);
  /* 「我去过哪」记在玩家身上（组 A 修正：之前错记在全局 WORLD.visited） */
  p.visited[to] = (p.visited[to] ?? 0) + 1;
  /* ★ 首期地图认知：这一步真的走通了 ⇒ 目的地知名 + 本步与回程都算"走过"（幂等，重复走不重复写） */
  noteArrival(p, from, dir, to);
  const nl = LOCATIONS[to]!;
  const firstTime = p.visited[to] === 1;

  /* 经注册表解析（T-071）：随机路人也该被「你看见：」列名 */
  const here = npcDefsAt(state.world, to);

  /* ---- 给原地点其他人看：他朝移动方向离开了（P1/D 补全，此前缺失） ---- */
  const OPPOSITE: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  events.push({
    t: 'leave',
    text: p.name + '向' + DIRNAME[dir] + '去了。',
    loc: from, actor: p.id, audience: 'scene'
  });

  /* ---- 我自己的叙述：self（句式按真人试玩反馈改为"从×边走进"） ---- */
  events.push({
    t: 'move',
    text: '你从' + DIRNAME[OPPOSITE[dir]] + '边走进了【' + nl.name + '】。',
    loc: to, actor: p.id, audience: 'self',
    memo: true
  });
  events.push({ t: 'sys', text: nl.desc, loc: to, actor: p.id, audience: 'self' });

  /* ★ T-197：睡着、还没被你叫醒的人看不见（门上了板 / 缩在角落里）—— 他们在场景栏里另起一行 */
  const seen = here.filter((d) => !hiddenAsleep(state.world, p, d.id));
  if (seen.length) {
    events.push({
      t: 'sys',
      text: '你看见：' + seen.map((d) => d.name).join('、'),
      loc: to, actor: p.id, audience: 'self'
    });
  }
  if (firstTime) {
    events.push({ t: 'good', text: '（初至此处）', loc: to, actor: p.id, audience: 'self', memo: true });
  }
  /* ★ C2-23 / D-294：走进更危险的地方、境界又不够 ⇒ 提示一句（只提示，不禁入） */
  const warning = dangerWarningOf(p, from, to);
  if (warning) events.push({ t: 'bad', text: warning, loc: to, actor: p.id, audience: 'self', memo: true });
  /* ★ T-117：地点痕迹（这里出过的事留在地上）—— 读的是世界状态，不是新发生的事 ⇒ 走展示通道、不占事件号 */
  const trace = locationTraceOf(state.world, to, p.id);
  if (trace) events.push({ t: 'sys', text: trace, loc: to, actor: p.id, audience: 'self', presentation: true });
  /* ★ T-125：认得你的人见你进门，会有反应（招呼 / 问伤 / 夜深 / 冷脸）—— 展示事件，至多一位，一天一次 */
  const greeted = peerArrival && onSectArrival(state,events);
  const reaction = greeted ? null : arrivalReactionOf(state.world, p, to);
  if (reaction) events.push(reaction);
  if (storyEnabled && to === 'shanxia') {
    events.push({
      t: 'epic',
      text: SHANXIA_GAZE,
      loc: to, actor: p.id, audience: 'self'
    });
  }
  /*
   * ★ 2026-09-26（真人试玩 BUG-3）：这句白描**断言"他在场"**，所以它必须读世界真值。
   *
   * 此前判据只有 `to === 'pomeao'`，**完全没有看他此刻在不在** ⇒ 他离场后
   * （`tickCausal`：`departed = true` 且 `loc = 'shanxia'`）玩家初至破庙仍会读到
   * 「庙中供桌前坐着一个人…」，而 `/api/world` 的 `npcs` 是 `[]`、页面上一个可交谈的人都没有：
   * **叙事与世界状态自相矛盾** —— 而主线第 5 级正卡在这一步（玩家被引导条指到破庙，却点不到人）。
   *
   * 判据直接取上面那个 `here`（`npcDefsAt(state.world, to)`）：它与「你看见：」那一句、
   * 与快照的 `npcs` 是**同一份事实**，不另立第二套"谁在场"的口径
   * （`opening.ts` 的 `strangerHere()` 是同一个思想的另一处落点 —— 一处用了、一处漏了）。
   *
   * `met`（"我见过他"）只在**真的见到**时才写：`tickCausal` 的私密台词以它为闸门，
   * 写假了会让"他在场"在另一个文件里复活。
   */
  const limubaiHere = here.some((d) => d.id === 'limubai');
  if (to === 'pomeao' && limubaiHere && !(p.flags.met['limubai'] ?? 0)) {
    p.flags.met['limubai'] = 1;
    /* ★ T-173：开场他坐在酒肆 —— 在那儿跟他说过话（甚至被他传过功）的人，到破庙不该再读一遍
       「坐着一个人…像是什么都知道了」这种**初见**白描（审查 P0-2）。认得他 ⇒ 认出他。 */
    const knownFace = (p.flags.limubai ?? 0) > 0;
    if (storyEnabled) events.push({
      t: 'epic',
      text: knownFace
        ? '供桌前坐着的，正是酒肆里那个青衣人。剑还是搁在膝上，他没有回头。'
        : '庙中供桌前坐着一个人。青色的衣裳，一柄没有鞘的长剑搁在膝上。他没有回头，却像是什么都知道了。',
      loc: to, actor: p.id, audience: 'self',
      memo: true
    });
  }

  /* ★ GUIDE-CLUE-04：第一次走到线索指着的地方 —— 你自己把"听来的"和"眼前的"对上了。
     只在首次到访给一次，文案直接用线表 hint，不编第二份。 */
  if (firstTime) {
    const echo = clueEchoAt(p, to, state.world);
    if (echo) events.push({ t: 'sys', text: echo, loc: to, actor: p.id, audience: 'self', memo: true });
  }

  /* ---- 给同地点其他人看：scene（第三人称，不是"你…"）----
     到达方向 = 移动方向的反方向（从北边进来 = 刚才是朝南走的），
     与上面"向×去了"同一张 OPPOSITE 表。 */
  events.push({
    t: 'join',
    text: p.name + '从' + DIRNAME[OPPOSITE[dir]] + '边走了进来。',
    loc: to, actor: p.id, audience: 'scene'
  });

  afterAction(state, events, 1);
}

registerAction('move', (state, events, action) => doMove(state, events, action.dir));
