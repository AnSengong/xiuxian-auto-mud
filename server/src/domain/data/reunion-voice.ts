/**
 * ★ **C2-59b / D-CH2-M5-AI-CONTENT-01：山下旧识专线的 AI 措辞 —— 名单与口径**（数据层，纯常量）。
 *
 * 一行 = 一次评审（与 `SECT_VOICE` / `ENCOUNTER_AI_LOCATIONS` 同一种做法）：
 * **只有名单里的三位旧识**（玄清子 / 周大眼 / 王掌柜）的开场台词可以交给 AIGateway
 * `event_polish` 的个人子模板 `reunion_voice` 换一种说法；名单外的人照旧走既有线
 * （tier ≥ 2 的走 `npc_dialogue`，tier ≤ 1 的不润色 —— 一个字不改）。
 *
 * 名单与**内容池**同源（`REUNION_LINE_NPCS`）：想让谁有专线，改的是那一行；
 * 这里只是把"允许改措辞"这件事也跟到同一行上。
 *
 * ⚠️ 为什么王掌柜（tier 1）以前不被润色、现在会：铁律 8 的例外必须**显式成名单** ——
 * AnSen 2026-10-08 已把"山下旧识专线 × AI 措辞"写进 D-CH2-M5-AI-CONTENT-01；
 * 本文件就是那条决策的执行处，**不是**"tier1 可以调 LLM"的普遍放宽。
 */
import { REUNION_LINE_NPCS } from './npc-life-lines.ts';

/** 子模板名（预算表 `POLISH_SUBTEMPLATES` 与 `accounting.subtemplate` 两侧必须同名） */
export const REUNION_VOICE_SUBTEMPLATE = 'reunion_voice';
/** 每人每**现实日**的改写次数（同 C2-58b 口径：2 次）；执行处是预算表的同值行 */
export const REUNION_VOICE_PER_DAY = 2;
/** 台词上限（含 `⟨名字⟩` 前缀） */
export const REUNION_VOICE_MAX_CHARS = 100;
/** 允许改措辞的旧识（与专线内容同源） */
export const REUNION_VOICE_NPCS: readonly string[] = REUNION_LINE_NPCS;

/** 这位旧识允不允许改措辞（名单闭集；名单外一律 `false`） */
export function reunionVoiceAllowed(npcId: string | undefined): boolean {
  return typeof npcId === 'string' && REUNION_VOICE_NPCS.includes(npcId);
}
