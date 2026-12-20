/** Separate JSON/64 capability. Reuses an offline counter, never LW authorization. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AiProvider, AiRequest, AiResult, LivingWorldTokenInput } from './ai-gateway.ts';
import type { PinnedLocalWireCounter } from './living-world-token-meter.ts';
import { createAsyncPinnedWireCounter } from './living-world-meter-service.ts';
import { CHAT_ADJUDICATION_ASSETS, reviewedChatAdjudicationModel, NPC_CHAT_ADJUDICATION_USAGE_POLICY,
  CHAT_ADJUDICATION_INPUT_TOLERANCE, chatAdjudicationInputMatches } from '../shared/npc-chat-adjudication-config.ts';

export const CHAT_ADJUDICATION_FRAMING = 'system_user_json_off_none_64_v1';
export interface AdjudicationCalibrationSample {
  wireSha256: string;
  inputTokens: number;
  reportedInputTokens: number;
  outputTokens: number;
  returnedModel: string;
  reasoningTokens?: 0;
  reasoningPresent: false;
  finishReason: 'stop';
}
export interface ChatAdjudicationMeterConfig {
  schema: 1;
  kind: 'npc_chat_adjudication';
  framing: typeof CHAT_ADJUDICATION_FRAMING;
  trustBasis: 'calibrated_usage' | 'empirical_QA' | 'provider_usage';
  binding: { certificateId: string; endpoint: string; resolvedModel: string };
  pinned: PinnedLocalWireCounter;
  calibration?: { samples: AdjudicationCalibrationSample[] };
}
export interface ChatAdjudicationMeterOptions { empiricalQa?: true; providerUsage?: true; }
export type ChatAdjudicationCount = (input: Readonly<LivingWorldTokenInput>) => Promise<number | null>;
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const digest = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const integer = (v: unknown, maximum: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= maximum;
const keys = (v: object, expected: string[]) => JSON.stringify(Object.keys(v).sort()) === JSON.stringify(expected.sort());

function validateConfig(config: ChatAdjudicationMeterConfig, options: ChatAdjudicationMeterOptions): void {
  if (config.schema !== 1 || config.kind !== 'npc_chat_adjudication' || config.framing !== CHAT_ADJUDICATION_FRAMING
    || !config.binding?.certificateId || !reviewedChatAdjudicationModel(config.binding.resolvedModel)) throw Error('meter_config_invalid');
  const u = new URL(config.binding.endpoint);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash
    || !u.pathname.endsWith('/chat/completions')) throw Error('meter_config_invalid');
  const p = config.pinned, a = CHAT_ADJUDICATION_ASSETS;
  if (!p || p.modelRevision !== a.modelRevision || p.tokenizerSha256 !== a.tokenizerSha256
    || p.encoderSha256 !== a.encoderSha256 || p.tokenizersVersion !== a.tokenizersVersion) throw Error('meter_assets_unreviewed');
  if (config.trustBasis === 'provider_usage') {
    if (NPC_CHAT_ADJUDICATION_USAGE_POLICY !== 'dmx_usage' && options.providerUsage !== true)
      throw Error('meter_provider_usage_not_authorized');
    // An operator policy binding, explicitly not a successful exact calibration certificate.
    if (config.calibration !== undefined) throw Error('meter_provider_usage_cannot_claim_calibration');
    return;
  }
  if (config.trustBasis === 'empirical_QA') {
    if (options.empiricalQa !== true) throw Error('meter_calibration_required');
    return;
  }
  if (config.trustBasis !== 'calibrated_usage') throw Error('meter_calibration_required');
  const samples = config.calibration?.samples;
  if (!Array.isArray(samples) || samples.length < 3 || samples.length > 20
    || new Set(samples.map(s => s.wireSha256)).size < 3 || samples.some(s =>
      !digest(s.wireSha256) || !integer(s.inputTokens, 1000) || s.inputTokens !== s.reportedInputTokens
      || !integer(s.outputTokens, 64) || s.returnedModel !== config.binding.resolvedModel
      || (s.reasoningTokens !== undefined && s.reasoningTokens !== 0)
      || s.reasoningPresent !== false || s.finishReason !== 'stop')) throw Error('meter_calibration_required');
}

/** Pure scope/framing guard. It performs no IO and gives no token estimate. */
export function chatAdjudicationWireInput(req: AiRequest, provider: AiProvider,
  binding: ChatAdjudicationMeterConfig['binding']): Readonly<LivingWorldTokenInput> | null {
  try {
    if (req.kind !== 'npc_chat_adjudication' || req.view.kind !== req.kind || req.budget.reasoning !== 'off'
      || req.budget.maxRetries !== 0 || req.budget.maxOutputTokens !== 64 || !req.budget.adjudicationWireKey) return null;
    const input = provider.adjudicationTokenInput?.(req);
    if (!input || input.wire !== 'chat_completions' || input.endpoint !== binding.endpoint
      || input.resolvedModel !== binding.resolvedModel || input.wireFingerprint !== req.budget.adjudicationWireKey
      || !digest(input.wireFingerprint) || Buffer.byteLength(input.finalBody, 'utf8') > 262144) return null;
    const body = JSON.parse(input.finalBody) as Record<string, unknown>;
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || !keys(body, ['model', 'stream', 'max_tokens', 'messages', 'reasoning_effort', 'response_format'])
      || body.model !== binding.resolvedModel || body.stream !== false || body.max_tokens !== 64 || body.reasoning_effort !== 'none'
      || !body.response_format || typeof body.response_format !== 'object' || Array.isArray(body.response_format)
      || !keys(body.response_format, ['type']) || (body.response_format as {type: unknown}).type !== 'json_object'
      || !Array.isArray(body.messages) || body.messages.length !== 2) return null;
    for (let i = 0; i < 2; i++) {
      const m = body.messages[i] as Record<string, unknown>;
      if (!m || typeof m !== 'object' || Array.isArray(m) || !keys(m, ['role', 'content'])
        || m.role !== (i === 0 ? 'system' : 'user') || typeof m.content !== 'string') return null;
    }
    if ((body.messages[1] as {content: string}).content !== req.view.ruleText) return null;
    return Object.freeze({...input});
  } catch { return null; }
}

/** In-memory prepared counts are single-use and expire. Raw queries are never retained in state. */
export function createChatAdjudicationMeterService(config: ChatAdjudicationMeterConfig,
  count: ChatAdjudicationCount, options: ChatAdjudicationMeterOptions = {}) {
  const reviewed = structuredClone(config); validateConfig(reviewed, options);
  const tolerance = reviewed.trustBasis === 'provider_usage' ? CHAT_ADJUDICATION_INPUT_TOLERANCE : 0;
  let disabledReason: string | null = null, generation = 0, measured = 0, checked = 0, attempts = 0;
  const samples: AdjudicationCalibrationSample[] = [];
  let cached: {provider: AiProvider; wireKey: string; bodyHash: string; tokens: number; expires: number} | null = null;
  const available = () => !disabledReason && (reviewed.trustBasis !== 'empirical_QA' || attempts < 3);
  function entry(req: AiRequest, provider: AiProvider) {
    if (!available() || !cached || cached.provider !== provider || cached.expires < Date.now()) return null;
    const input = chatAdjudicationWireInput(req, provider, reviewed.binding);
    return input && input.wireFingerprint === cached.wireKey && sha(input.finalBody) === cached.bodyHash ? cached : null;
  }
  async function prepare(req: AiRequest, provider: AiProvider): Promise<void> {
    const own = ++generation; cached = null;
    try {
      if (!available()) return;
      const input = chatAdjudicationWireInput(req, provider, reviewed.binding); if (!input) return;
      const tokens = await count(input);
      const current = chatAdjudicationWireInput(req, provider, reviewed.binding);
      if (!available() || generation !== own || !integer(tokens, 1000 - tolerance) || !current
        || current.wireFingerprint !== input.wireFingerprint || current.finalBody !== input.finalBody) return;
      cached = {provider, wireKey: input.wireFingerprint, bodyHash: sha(input.finalBody), tokens, expires: Date.now() + 10000}; measured++;
    } catch { if (generation === own) cached = null; }
  }
  const meter = (req: AiRequest, provider: AiProvider): number | null => {
    try { return entry(req, provider)?.tokens ?? null; } catch { return null; }
  };
  function wrap(original: AiProvider): AiProvider {
    const wrapped: AiProvider = {...original, async call(req) {
      if (req.kind !== 'npc_chat_adjudication') return original.call(req);
      const expected = entry(req, wrapped);
      if (!expected) return {ok: false, provider: 'none', model: reviewed.binding.resolvedModel,
        latencyMs: 0, error: 'token_measurement_unavailable'};
      cached = null; attempts++;
      let result: AiResult;
      try { result = await original.call(req); } catch {
        result = {ok: false, provider: original.id, model: reviewed.binding.resolvedModel, latencyMs: 0, error: 'network'};
      }
      checked++;
      let anomaly = result.billingAnomaly;
      if (!anomaly && (!integer(result.inputTokens, 1000) || !integer(result.outputTokens, 64)))
        anomaly = result.outputTokens !== undefined && result.outputTokens > 64 ? 'output_limit' : 'usage_missing';
      if (!anomaly && !chatAdjudicationInputMatches(expected.tokens, result.inputTokens, tolerance)) anomaly = 'usage_mismatch';
      if (!anomaly && (result.model !== reviewed.binding.resolvedModel || result.returnedModel !== reviewed.binding.resolvedModel)) anomaly = 'model_mismatch';
      if (!anomaly && (result.reasoningPresent !== false || (result.reasoningTokens !== undefined && result.reasoningTokens !== 0))) anomaly = 'reasoning_present';
      if (anomaly) {
        disabledReason = 'token_measurement_mismatch'; cached = null;
        return {...result, ok: false, text: undefined, json: undefined, billingAnomaly: anomaly, error: disabledReason};
      }
      if (reviewed.trustBasis !== 'provider_usage') samples.push({wireSha256: expected.bodyHash, inputTokens: expected.tokens, reportedInputTokens: result.inputTokens!,
        outputTokens: result.outputTokens!, returnedModel: result.returnedModel!,
        ...(result.reasoningTokens === 0 ? {reasoningTokens: 0 as const} : {}),
        reasoningPresent: false, finishReason: 'stop'});
      if (samples.length > 3) samples.shift();
      return result;
    }};
    return wrapped;
  }
  return {prepare, meter, wrap, state: () => ({status: disabledReason ? 'disabled' : available() ? 'installed' : 'calibration_limit',
    disabledReason, trustBasis: reviewed.trustBasis, servingRevision: 'UNVERIFIED', measured, checked, attempts,
    inputTolerance: tolerance, calibrationSamples: structuredClone(samples)}), close() {disabledReason = 'closed'; cached = null; generation++;}};
}

/** Explicit loader only. No default files, automatic installation, network or model calls. */
export async function loadChatAdjudicationMeter(configPath: string, options: ChatAdjudicationMeterOptions = {}) {
  if (!configPath || !isAbsolute(configPath)) throw Error('meter_configuration_unavailable');
  const bytes = await readFile(configPath); if (bytes.length > 32768) throw Error('meter_config_invalid');
  const config = JSON.parse(bytes.toString('utf8')) as ChatAdjudicationMeterConfig; validateConfig(config, options);
  if (NPC_CHAT_ADJUDICATION_USAGE_POLICY === 'dmx_usage' && config.trustBasis !== 'provider_usage')
    throw Error('meter_usage_policy_binding_mismatch');
  const p = config.pinned;
  for (const [file, expected] of [[p.pythonPath, p.pythonSha256], [p.scriptPath, p.scriptSha256], [p.manifestPath, p.manifestSha256]]) {
    if (!isAbsolute(file) || !digest(expected) || sha(await readFile(file)) !== expected) throw Error('meter_assets_unavailable');
  }
  const reviewedScript = fileURLToPath(new URL('../../../tools/npc-chat-adjudication/count-wire.py', import.meta.url));
  if (p.scriptSha256 !== sha(await readFile(reviewedScript))) throw Error('meter_script_unreviewed');
  const manifest = JSON.parse((await readFile(p.manifestPath)).toString('utf8'));
  const a = CHAT_ADJUDICATION_ASSETS;
  if (!manifest || manifest.schema !== 1 || manifest.repository !== a.repository || manifest.revision !== a.modelRevision
    || manifest.framing !== CHAT_ADJUDICATION_FRAMING || manifest.tokenizersVersion !== a.tokenizersVersion
    || manifest.encoder !== a.encoder || manifest.jinjaVersion !== a.jinjaVersion
    || JSON.stringify(manifest.wireModels) !== JSON.stringify([config.binding.resolvedModel])
    || manifest.sha256?.['tokenizer.json'] !== a.tokenizerSha256
    || manifest.sha256?.['tokenizer_config.json'] !== a.tokenizerConfigSha256
    || manifest.sha256?.[a.encoder] !== a.encoderSha256
    || !keys(manifest.sha256, ['tokenizer.json', 'tokenizer_config.json', a.encoder])) throw Error('meter_manifest_unreviewed');
  const root = resolve(dirname(p.manifestPath), manifest.assetRoot);
  const rootRelative = relative(dirname(p.manifestPath), root);
  if (rootRelative.startsWith('..') || isAbsolute(rootRelative)) throw Error('meter_assets_unavailable');
  for (const [name, expected] of Object.entries(manifest.sha256)) {
    const path = resolve(root, name), rel = relative(root, path);
    if (rel.startsWith('..') || isAbsolute(rel) || sha(await readFile(path)) !== expected) throw Error('meter_assets_unavailable');
  }
  return createChatAdjudicationMeterService(config, createAsyncPinnedWireCounter(p), options);
}
