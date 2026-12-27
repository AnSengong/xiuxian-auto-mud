/**
 * MEDITATE —— 闭关。**最多 3 时辰**（T-162 / D-186）。
 *
 * ## 它是什么：**连续打坐**，不是新的收益来源
 *
 * 一次闭关 ≡ 连续按至多 3 次「修炼」：**每个时辰都是一次完整的 `cultivateOnce`**
 * （同一份收益公式、同一套随机、同一次 `afterAction` —— 世界一个时辰一个时辰地走，
 * NPC 照常走动、时钟照常判定）。它不多给修为、不省时间；省的只是玩家连点的手。
 *
 * ## 什么时候出定（每个时辰之后判一次）
 *
 *   ① 冲过了境界门槛 —— 这是一个自然的停点（值得让玩家看一眼）；
 *   ② 此地的人变了（有人走进来 / 走开）—— "被打扰"；
 *   ③ 世界在这一刻演出了故事（`epic` 事件）—— 别让玩家在入定里错过一幕；
 *   ④ 气息太虚（`weak`）—— 与单次修炼同一条线；
 *   ⑤ 凡人气已满盈（修为封顶在上限，再坐也涨不了 —— M7-02：得服引气丹才能冲关）；
 *   ⑥ 已经坐满 `MEDITATE_MAX_HOURS`。
 *
 * ⑤ 是闭关**独有**的体贴：单次「修炼」在封顶时照旧只是白耗一个时辰（既有行为不动），
 * 但连坐三个时辰去撞一堵已知的墙，就不该了。
 *
 * ## 为什么上限是 3（与「歇息」同）
 *
 * 玩家的每个耗时动作都会推进**整个共享世界**的时钟（D-033）。一次能睡进去的时辰越多，
 * 一个人替所有人"快进"的幅度就越大。3 = 目前世上单个动作最长的时间块（`rest`），不更长。
 *
 * ## 边界
 *
 * 没有功法 ⇒ 被拒，与「修炼」一字不差（复用 `cultivateOnce` 的门槛）；被拒**不推进时间**。
 */
import type { GameEvent, GameState } from '../types.ts';
import { npcDefsAt } from '../npc-registry.ts';
import { MEDITATE_MAX_HOURS } from '../quick-actions.ts';
import { registerAction } from '../action-kernel.ts';
import { cultivateOnce } from './cultivate.ts';
import { trainingRefusal } from '../training-place.ts';
import { sectMeditationMultiplier } from '../sect-construction.ts';
import { selectedSectId } from '../sect-account.ts';
import { trainingRoomDrained } from '../sect-world-effects.ts';
import { SECT_WORLD_EFFECT_TEXT } from '../data/sect-world-effects.ts';
import { dynamicMeditationMultiplierAt } from '../dynamic-map-registry.ts';

/** 此地此刻有谁（排序后的 id 串）—— 判"人变了没有"，与遍历顺序无关 */
function whoIsHere(state: GameState): string {
  return npcDefsAt(state.world, state.player.loc).map((d) => d.id).sort().join(',');
}

function doMeditate(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  if (!Array.isArray(p.arts) || p.arts.length === 0) {
    /* 没功法：让单次修炼自己回答（同一段拒绝文案，不推进时间） */
    cultivateOnce(state, events);
    return;
  }

  const placeReason = trainingRefusal(p, 'quiet');
  if (placeReason) { events.push({ t: 'sys', text: placeReason, ...at }); return; }
  events.push({ t: 'sys', text: '你闭上眼，让心神一点一点沉下去。', ...at });
  /* ★ C2-47b：灵脉告急（本宗灵气 < 30）⇒ 修炼室的加成失效；在修炼室里才说一声 */
  const sectId = selectedSectId(p), room = sectMeditationMultiplier(state.world, p.loc, sectId);
  const drained = room > 1 && trainingRoomDrained(state.world, sectId);
  if (drained) events.push({ t: 'sys', text: SECT_WORLD_EFFECT_TEXT.trainingDrained + '。', ...at });
  const springMul = dynamicMeditationMultiplierAt(p.loc);
  const effectiveMul = drained ? 1 : Math.max(room, springMul);

  let hours = 0;
  let why: 'full' | 'breakthrough' | 'capped' | 'disturbed' | 'story' | 'weak' = 'full';
  for (let i = 0; i < MEDITATE_MAX_HOURS; i++) {
    const before = whoIsHere(state);
    const mark = events.length;
    const r = cultivateOnce(state, events, effectiveMul);
    hours += 1;

    if (r.outcome === 'weak') { why = 'weak'; break; }
    if (r.outcome === 'refused') break;                       /* 走不到：上面已判过功法 */
    if (r.breakthrough) { why = 'breakthrough'; break; }
    if (p.cult >= p.cultNeed) { why = 'capped'; break; }
    if (whoIsHere(state) !== before) { why = 'disturbed'; break; }
    /* 本时辰里世界演出的故事（cultivateOnce 自己只会在破境时写 epic，破境已在上一行处理） */
    if (events.slice(mark).some((e) => e.t === 'epic')) { why = 'story'; break; }
  }

  const tail: Record<typeof why, string> = {
    /* ★ T-174b：真实时间模型下世界钟并没有因此走（闭关 = 连修几遍，耗的是精力）⇒ 不说「过去了 N 个时辰」 */
    full: state.now !== undefined ? '你缓缓睁开眼，一口气走了 ' + hours + ' 遍周天。' : '你缓缓睁开眼，过去了 ' + hours + ' 个时辰。',
    breakthrough: '你从入定里醒来，一口长气吐出去，才觉出身子轻了。',
    capped: '丹田里的气已经满盈，再坐也添不进半分 —— 缺的是那一道门，不是功夫。',
    disturbed: '身边的动静把你从入定里拉了出来。',
    story: '你被眼前的动静惊动，睁开了眼。',
    weak: '气息一虚，你只得停下。'
  };
  events.push({ t: 'sys', text: tail[why], ...at });
}

registerAction('meditate', doMeditate);
