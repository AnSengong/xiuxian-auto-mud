/**
 * ★ **T-099：AI 连通性自测**（页面上那个「测一下」按钮）。
 *
 * ## 三条口径（每一条都对应一个"不做会怎样"）
 *
 * 1. **走唯一 Gateway**（`requestAi`）而不是自己 `fetch` ——
 *    铁律 7 要求每次 AI 调用都记 Usage；自己发请求就等于开了第二条 AI 出口，
 *    那条出口不记账、不守 kind 白名单、也不走统一超时与降级。
 * 2. **不发明第 8 个 kind**：借用既有的 `event_polish`（一份"把这段规则文本润色成叙述"的载荷）。
 *    `AI_KINDS.length === 7` 是一条守卫；为一个运维按钮去动它，等于给"新增 kind 要有摩擦"
 *    这条纪律开口子（而真正的收益只是台账里多一个分类）。
 * 3. **结果丢弃**：它是探活，不是玩法 —— 不写事件、不改世界、不落展示。
 *    唯一的副作用是 `ai_usage` 多一行（那正是我们要的"可计费、可追溯"）。
 *
 * ## 它回答的问题
 *
 * "现在这套 endpoint / key / model，**真的能打通吗**？" —— 换接口之后最容易踩的坑是
 * "保存成功了、页面看着对，但调用一直 401/超时"，而那种坏法在日志里只表现为"AI 没说话"。
 */
import { AI_TIMEOUT_MS } from '../shared/config.ts';
import { isAiEnabled, requestAi } from './ai-gateway.ts';
import { aiSettings } from './ai-settings.ts';

export interface AiSelfTestResult {
  ok: boolean;
  /** 本次用的是哪个模型（页面直接显示，便于确认"档位/覆盖"生效） */
  model: string;
  latencyMs: number;
  /** 失败分类（`ai_disabled` / `http_401` / `timeout` / `network` / `empty_text` …） */
  error?: string;
  /** 人话解释（页面直接渲染；**不含任何密钥**） */
  note: string;
}

/** 自测超时：取全局 AI 超时的更小者，且夹在 1~10 秒（探活不该让页面转圈太久） */
const SELFTEST_TIMEOUT_MS = Math.min(10000, Math.max(1000, AI_TIMEOUT_MS));

export async function selfTestAi(): Promise<AiSelfTestResult> {
  const s = aiSettings();
  if (!isAiEnabled()) {
    return {
      ok: false, model: s.model, latencyMs: 0, error: 'ai_disabled',
      note: '总开关未开或没有 Provider ⇒ 自测**不发请求**（AI_ENABLED 是部署开关，页面上不可改）'
    };
  }
  const r = await requestAi({
    kind: 'event_polish',
    view: { kind: 'event_polish', ruleText: '（运维连通性自测，请把这句改写成一个短句）', audience: 'world' },
    budget: { maxModelCalls: 1, timeoutMs: SELFTEST_TIMEOUT_MS, profile: 'light', reasoning: 'off' }
  });
  return r.ok
    ? { ok: true, model: r.model, latencyMs: r.latencyMs, note: '通路正常（本次调用已记进 ai_usage）' }
    : {
        ok: false, model: r.model, latencyMs: r.latencyMs, error: r.error,
        note: '调用失败：' + (r.error ?? 'unknown') + '（已按既有降级链静默回退，不影响玩法）'
      };
}
