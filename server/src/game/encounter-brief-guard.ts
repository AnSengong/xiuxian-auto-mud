/**
 * ★ **C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描的提示与审核**（纯函数，可单测）。
 *
 * 与 `sect-task-voice-text.ts` 同一条模式、同一个理由：**规则先定事实，AI 只换说法**。
 * 五道判据本身住在 **`spoken-rewrite-guard.ts`**（与 C2-59b 的旧识专线共用一份，
 * 这里只回答"本子模板的 label 是什么、上限多少"）——**没有第二套判据**。
 *
 * ⚠️ 覆盖边界与不掩瞒的那一条见共用模块的文件头：拦得住新数字 / 新专名 / 禁词 / 结构破坏，
 * 拦不住"用普通词汇编一句原文里没有的事实"；数值与结算本来就不在这条线上。
 */
import { ENCOUNTER_AI_MAX_CHARS } from '../domain/data/encounter-ai.ts';
import { guardSpokenRewrite } from './spoken-rewrite-guard.ts';

/** 标题口径（与 `encounter.ts` 推白描时用的前缀同一处真相） */
const TITLE_RE = /^【奇遇 · [^】]{1,24}】/;
export const ENCOUNTER_BRIEF_PREFIX = '【奇遇 · ';

/** 取出原文的标题段（`【奇遇 · 标题】`）；取不到 ⇒ `null`（这种原文不该被改写） */
export function encounterBriefTitleOf(original: string): string | null {
  const m = TITLE_RE.exec(original.trim());
  return m ? m[0] : null;
}

/** 发给 `event_polish` 的规则底稿：只补本子模板的口径（system 提示已要求"不新增数字、不改事实"） */
export function encounterBriefPrompt(original: string): string {
  return '改写这段奇遇的白描，只换景物、光线与口吻，发生的事情一句不增、一句不减。要求：'
    + '保留开头的「' + ENCOUNTER_BRIEF_PREFIX + '标题」原样；不写数字，不添原文没有的人、地、物与声音；'
    + '不用引号之外的标点做分隔，一段话，' + ENCOUNTER_AI_MAX_CHARS + ' 字以内。原文：' + original;
}

/**
 * 审核一段改写结果。
 *
 * @returns 通过 ⇒ 规范化后的文本；不通过 ⇒ `null`（调用方保留规则原文）
 */
export function guardEncounterBrief(original: string, text: unknown): string | null {
  const title = encounterBriefTitleOf(original);
  if (!title) return null;
  return guardSpokenRewrite(original, text, { label: title, maxChars: ENCOUNTER_AI_MAX_CHARS });
}
