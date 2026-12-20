/** Explicit new capability; configuration never inherits Ambient Chat permission or routing. */
export const NPC_CHAT_ADJUDICATION_ENABLED = process.env.NPC_CHAT_ADJUDICATION === '1';
/**
 * ★ 2026-11-06：原默认 `deepseek-v4.1-flash` 已被对端收回权限（403）。
 *
 * 实测同 wire（max_tokens=64 + response_format=json_object + reasoning_effort=none）：
 *   · qwen3.8-flash  200 / reasoning 0 / 纯 JSON / finish=stop   ⇒ 唯一合规候选
 *   · glm-5.3-flash  200 但 reasoning 27 token ⇒ 会触发 meter 的 reasoning_present 异常
 *
 * Qwen资产及模板在下方固定。默认仍要求精准校准；AnSen于2026-11-07另行授权
 * dmx_usage：本地估算允许最多8 token偏差，以DMX实际Usage结算，硬上限/缺项/思考守卫保持。
 */
export const NPC_CHAT_ADJUDICATION_MODEL = process.env.NPC_CHAT_ADJUDICATION_MODEL ?? 'qwen3.8-flash';
/** Historical operator approval: never follows environment/default/list changes. */
export const CHAT_ADJUDICATION_RECOVERY_MODEL_20261107 = 'qwen3.8-flash';
export const NPC_CHAT_ADJUDICATION_TIMEOUT_MS = 6000;
/** Empty means unavailable. Loading requires explicit Runtime installation. */
export const NPC_CHAT_ADJUDICATION_METER_BINDING = process.env.NPC_CHAT_ADJUDICATION_METER_BINDING ?? '';
/** Explicit operator opt-in. Unknown/missing values retain the original exact policy. */
export const NPC_CHAT_ADJUDICATION_USAGE_POLICY = process.env.NPC_CHAT_ADJUDICATION_USAGE_POLICY === 'dmx_usage'
  ? 'dmx_usage' : 'exact';
export const CHAT_ADJUDICATION_INPUT_TOLERANCE = 8;
export function chatAdjudicationInputMatches(estimate: number, actual: unknown, tolerance = 0): actual is number {
  return Number.isSafeInteger(estimate) && estimate >= 0 && estimate <= 1000
    && typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0 && actual <= 1000
    && Math.abs(actual - estimate) <= tolerance;
}
export const NPC_CHAT_ADJUDICATION_MODELS: readonly string[] = Object.freeze([
  'qwen3.8-flash',
]);
export function reviewedChatAdjudicationModel(model: string): boolean {
  return NPC_CHAT_ADJUDICATION_MODELS.includes(model);
}
/**
 * Public, pinned tokenizer configuration; this does not certify a remote service.
 *
 * encoderSha256绑定官方chat_template.jinja；只渲染已批准的system/user纯文本与关闭思考模式。
 * 本地开源资产不能证明DMX后端版本；精准模式逐次相等，显式DMX模式在8 token内按实际Usage记账。
 */
export const CHAT_ADJUDICATION_ASSETS = Object.freeze({
  repository: 'Qwen/Qwen3.8-Flash-Next',
  modelRevision: '7ecef55a2e549814c62143fcf8b5be457695e3b9',
  tokenizerSha256: '0997f410c57a1f4e53b09e4be8f4a172d90edd9564368fb0847030937229b9f3',
  tokenizerConfigSha256: 'b11349aafa7cdc6a320767cf7ceb29ed82f7eda5d65e8e0819e76f0ce947bf27',
  encoderSha256: 'c3cf9e34abf4f9e36c2d72165aa9c132d3e2a725b6c2586aaa3a8af9d7a81041',
  encoder: 'chat_template.jinja',
  tokenizersVersion: '0.22.2',
  jinjaVersion: '3.1.6',
});
