import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../../shared/config.ts';
/**
 * CULTIVATE —— 打坐修炼。**1 耗时**。
 *
 * T-015 落点（PRD §29：「玩家必须先获得功法才能修炼」）：
 *   修之前这里**无条件可修** —— 凡人一路打坐就能摸到筑基，功法系统形同虚设（P0）。
 *   现在门槛卡在 `p.arts` 上：没学过任何功法就只能枯坐。
 *   只读 `arts` 而不看别的，是因为「学没学过」只有这一个权威来源
 *   （`learn` 会把已得授的功法写进去，资格判据见 data/gongfa.ts）。
 *
 * 收益公式抽到 `gongfa.cultGainOf`，本文件只负责取随机 base 与推时间 ——
 * 功法加成是否生效因此可以被精确断言，而不是靠跑一遍看个大概。
 */
import type { GameEvent, GameState } from '../types.ts';
import { REALM_COST, REALMS } from '../world-data.ts';
import { gainCult, realmGainText, rootOf, statSnap, itemCount } from '../store.ts';
import { cultGainOf } from '../data/gongfa.ts';
import { text } from '../ai.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { trainingRefusal } from '../training-place.ts';
import { realmPill } from '../data/realm-pills.ts';
import { gainGanwu } from '../breakthrough.ts';
import { cultivationEffect } from '../sect-world-effects.ts';
import { hasAdvancedStage, playerStage } from '../cultivation/player-stage.ts';
import { goldenCoreEnabled } from '../cultivation/golden-gate.ts';
import { qiCultivationSupportOf } from '../cultivation/stage-effects.ts';
import { expandedCultivationRefusal } from '../cultivation/expanded-action.ts';
import { isExpandedRealm } from '../data/realm-expansion.ts';
import { cultivationName } from '../cultivation/stage.ts';
import { advancePlayerEventMonths } from '../age-lifespan.ts';

/**
 * 一次打坐的结局 —— 给 `meditate`（闭关）复用同一份结算，不另抄一遍公式。
 *   · `refused`：没有功法，被拒，**不推进时间**；
 *   · `weak`：气息太虚，只推进了 1 时辰；
 *   · `done`：正常修了一次（`breakthrough` = 本次冲过了境界门槛）。
 */
interface CultivateOutcome {
  outcome: 'refused' | 'weak' | 'done';
  breakthrough: boolean;
}

export function cultivateOnce(state: GameState, events: GameEvent[], facilityMultiplier = 1): CultivateOutcome {
  const p = state.player;
  const expandedReason = expandedCultivationRefusal(p, state.world);
  if (expandedReason) {
    events.push({ t: 'sys', text: expandedReason, loc: p.loc, actor: p.id, audience: 'self' });
    return { outcome: 'refused', breakthrough: false };
  }
  const stage = playerStage(p);
  if (isExpandedRealm(stage.realmId) && p.cult >= p.cultNeed) {
    events.push({ t: 'sys', text: cultivationName(stage) + '修为已经蓄满，请在修行页查看晋升准备。', loc: p.loc, actor: p.id, audience: 'self' });
    return { outcome: 'refused', breakthrough: false };
  }

  /* 门槛放在最前：连「怎么引气」都不知道时，气血虚实是更后面的事。
     被拒**不推进时间** —— 与 hunt 的伤重 / 地点不符拒绝同一惯例。 */
  if (!Array.isArray(p.arts) || p.arts.length === 0) {
    events.push({
      t: 'bad',
      text: '你盘膝坐下，试着照记忆里的样子引气。气在胸口转了一圈，散了。',
      loc: p.loc, actor: p.id
    });
    /* ★ T-173：已经得授（青衣客教过口诀）却还没参悟的人，再听「得先有人教你」就是在否认刚才那一幕
       （审查 P0-4：传功之后立刻打坐，提示说"镇上懂这个的，多半在山里或庙里"）。下一步其实是「参悟」。 */
    events.push({
      t: 'sys',
      text: p.flags.taught === true
        ? '口诀你已经听过了，可还没真正记下 —— 先在行事栏点「参悟《引气诀》」，把它参悟成功法，打坐才有门路。'
        : '没有功法，打坐只是枯坐。得先有人教你引气之法——镇上懂这个的，多半在山里或庙里。',
      loc: p.loc, actor: p.id
    });
    return { outcome: 'refused', breakthrough: false };
  }

  const placeReason = trainingRefusal(p, 'quiet');
  if (placeReason) {
    events.push({ t: 'sys', text: placeReason, loc: p.loc, actor: p.id });
    return { outcome: 'refused', breakthrough: false };
  }
  if (p.hp < p.hpMax * 0.25) {
    events.push({ t: 'bad', text: '你气息太虚，强运周天只会伤及经脉。先歇一歇。', loc: p.loc, actor: p.id });
    /* ★ T-174b：真实时间模型下这是一次**被拒**（不推时辰、不扣精力）；确定性驱动照旧耗 1 时辰 */
    if (state.now === undefined) afterAction(state, events, 1);
    return { outcome: 'weak', breakthrough: false };
  }

  if (p.realm >= 1 && p.cult >= p.cultNeed) {
    events.push({ t: 'sys', text: hasAdvancedStage(p) ? (playerStage(p).realmId === 'golden' ? (playerStage(p).layer >= 9 ? '金丹九层修为已经圆满。' : '金丹修为已经蓄满，可在修行页确认晋升下一层。') : playerStage(p).layer >= 9 ? (goldenCoreEnabled() ? '筑基九层修为已经圆满，可在修行页准备结丹。' : '筑基九层修为已经圆满，结丹尚未开放。') : '筑基修为已经蓄满，可在修行页确认晋升下一层。') : '修为已经蓄满，可在修行页准备冲关。', loc: p.loc, actor: p.id });
    return { outcome: 'refused', breakthrough: false };
  }
  const first = p.realm === 0 && !p.flags.chapter1?.firstCultivated;
  if (first) p.flags.chapter1 = { ...p.flags.chapter1, firstCultivated: true };
  const narrative: GameEvent = { t: 'sys', text: first && storyEnabled ? '你照口诀闭上眼。什么都没有——只有自己的心跳，和身外的风。你几乎要睁眼了，小腹下方忽然有一粒米大的凉意，一闪就没了。' : text('cultivate', { player: p }), loc: p.loc, actor: p.id, ...(first && storyEnabled ? { chapterScene: true } : {}) };
  events.push(narrative);

  const base = 7 + Math.floor(Math.random() * 4);
  const support = qiCultivationSupportOf(p);
  const pill = support ? realmPill(support.name)?.realmPill?.value ?? 0 : 0;
  /* ★ C2-47b：本宗灵气高低改修炼速度（只对已入宗弟子；第一章恒 ×1） */
  const spirit = cultivationEffect(state.world, p);
  const gain = Math.max(1, Math.round(cultGainOf(p, base, rootOf(p).cult) * (1 + pill) * facilityMultiplier * spirit.mul));
  const cultBefore = p.cult;
  const before = statSnap(p);
  const reached = gainCult(p, gain);
  const actual = p.cult - cultBefore;
  if (actual > 0) {
    gainGanwu(p);
    advancePlayerEventMonths(p, state.world.day, 1);
    if (support && --support.remaining <= 0) delete p.flags.chapter2!.breakthrough!.cultivation;
  }
  p.mp = Math.min(p.mpMax, p.mp + 2);
  if (p.realm === 0 && p.cult >= REALM_COST[0]!) {
    if (storyEnabled) narrative.chapterScene = true;
    narrative.text += !storyEnabled ? '修为蓄满，可服引气丹辅助突破。' : '\n那粒凉意越聚越多，在丹田外绕着圈，就是进不去。像隔着一层纸——你需要一点外力。' + (itemCount(p, '引气丹') > 0 ? '服下引气丹试试。' : '引气丹可从交代商队旧案、陈药师的药单或药铺购买取得。');
  }

  events.push({ t: 'good', text: '修为 +' + actual + (spirit.note ? '（' + spirit.note + '）' : ''), loc: p.loc, actor: p.id });
  for (const r of reached) {
    events.push({ t: 'epic', text: text('breakthrough', { realm: r, player: p }), loc: p.loc, actor: p.id, memo: true });
    /* ★ T-176：最后一层报出这次一共长了多少（连跳多层时中间几层只报名字） */
    events.push({
      t: 'epic', text: r === reached[reached.length - 1] ? realmGainText(before, p) : '（境界提升：' + (REALMS[r] ?? '') + '）',
      loc: p.loc, actor: p.id, memo: true
    });
    /*
     * ★ **T-089（F-1）**：破境是**公共可见**的高信号行为 —— 补一条**第三人称**目击事件 +
     * `semantic`，同地点的 NPC 因此能"看懂"成「有人在破境」（`breakthrough` 档）。
     * 玩家自己看的仍是上面两条；破境**罕见**，所以补这条不会给旁观者刷屏。
     */
    events.push({
      t: 'epic',
      text: p.name + '周身忽然鼓荡起一股气，隔着老远也觉得发闷。',
      loc: p.loc,
      actor: p.id,
      audience: 'scene',
      othersOnly: true,          /* ★ T-173：写给旁人看的；本人已有「（境界提升）」那两条 */
      semantic: { kind: 'breakthrough' }
    });
  }

  afterAction(state, events, 1);
  return { outcome: 'done', breakthrough: reached.length > 0 };
}

function doCultivate(state: GameState, events: GameEvent[]): void {
  cultivateOnce(state, events);
}

registerAction('cultivate', doCultivate);
