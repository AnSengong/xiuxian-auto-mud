/**
 * ★ **C2-59b / D-CH2-M5-AI-CONTENT-01：旧识专线台词的提示与审核**（纯函数，可单测）。
 *
 * 与 C2-58b 的奇遇白描**共用一份判据**（`spoken-rewrite-guard.ts`）——这里只回答
 * "本子模板的 label 是什么、上限多少"：label = 台词开头的 `⟨名字⟩`（`talk.ts` 推事件时的口径），
 * 上限 = `REUNION_VOICE_MAX_CHARS`。
 *
 * 规则先定：说哪一场（`reunionSceneFor`）、哪一句（池 + 哈希）都由 `npc-life.ts` 决定；
 * AI 只换语气与措辞，审核不过**整句回退规则原文**。
 */
import { REUNION_VOICE_MAX_CHARS } from '../domain/data/reunion-voice.ts';
import { guardSpokenRewrite } from './spoken-rewrite-guard.ts';

/** 说话人前缀口径（与 `actions/talk.ts` 推事件时同一处：`⟨名字⟩` + 空格） */
const SPEAKER_RE = /^⟨[^⟩]{1,16}⟩/;

/** 取出原文的 `⟨名字⟩` 前缀；取不到 ⇒ `null`（这种原文不该被改写） */
export function reunionSpeakerLabelOf(original: string): string | null {
  const m = SPEAKER_RE.exec(original.trim());
  return m ? m[0] : null;
}

/** 发给 `event_polish` 的规则底稿（system 提示已要求"不新增数字、不改事实"；这里只补本子模板口径） */
export function reunionVoicePrompt(original: string): string {
  return '改写这位旧识的开场台词，只换语气与措辞，说的意思一个字不改。要求：'
    + '保留开头的「⟨名字⟩」原样；不写数字，不添原文没有的人、地、物；不作任何承诺；'
    + '一段话，' + REUNION_VOICE_MAX_CHARS + ' 字以内。原文：' + original;
}

/**
 * 审核一段改写结果。
 *
 * @returns 通过 ⇒ 规范化后的文本；不通过 ⇒ `null`（调用方保留规则原文）
 */
export function guardReunionVoice(original: string, text: unknown): string | null {
  const label = reunionSpeakerLabelOf(original);
  if (!label) return null;
  return guardSpokenRewrite(original, text, { label, maxChars: REUNION_VOICE_MAX_CHARS });
}
