/** Explicitly installed server-only counter. No model/default/byte-length estimates. */
import type { AiProvider, AiRequest, LivingWorldTokenInput } from './ai-gateway.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';

export interface PinnedLocalWireCounter {
  readonly pythonPath: string;
  readonly scriptPath: string;
  readonly manifestPath: string;
  readonly pythonSha256: string;
  readonly scriptSha256: string;
  readonly manifestSha256: string;
  readonly modelRevision: string;
  readonly tokenizerSha256: string;
  readonly encoderSha256: string;
  readonly tokenizersVersion: string;
}

/** Offline synchronous port, invoked before any budget transaction or physical slot.
 * Installing this counter alone does not certify the upstream service's framing. */
export function createPinnedLocalWireCounter(options: PinnedLocalWireCounter):
  (input: Readonly<LivingWorldTokenInput>) => number | null {
  const pinned = structuredClone(options);
  const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  return input => {
    try {
      if (Buffer.byteLength(input.finalBody, 'utf8') > 262144) return null;
      for (const [file, hash] of [[pinned.pythonPath, pinned.pythonSha256],
        [pinned.scriptPath, pinned.scriptSha256], [pinned.manifestPath, pinned.manifestSha256]]) {
        if (!isAbsolute(file!) || !/^[a-f0-9]{64}$/.test(hash!) || digest(readFileSync(file!)) !== hash) return null;
      }
      // The worker needs no application configuration or credentials.
      const env: Record<string, string> = {};
      for (const key of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP']) {
        if (process.env[key]) env[key] = process.env[key]!;
      }
      const child = spawnSync(pinned.pythonPath, ['-I', '-B', '-X', 'utf8', pinned.scriptPath,
        '--manifest', pinned.manifestPath], { input: input.finalBody, encoding: 'utf8',
        timeout: 2000, maxBuffer: 4096, windowsHide: true, shell: false, env });
      if (child.error || child.signal || child.status !== 0 || child.stderr) return null;
      const result: unknown = JSON.parse(child.stdout);
      if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
      const measured = result as Record<string, unknown>;
      if (JSON.stringify(Object.keys(measured).sort()) !== JSON.stringify(['ok', 'inputTokens',
        'modelRevision', 'tokenizerSha256', 'encoderSha256', 'tokenizersVersion', 'wireSha256'].sort())
        || measured.ok !== true || measured.modelRevision !== pinned.modelRevision
        || measured.tokenizerSha256 !== pinned.tokenizerSha256 || measured.encoderSha256 !== pinned.encoderSha256
        || measured.tokenizersVersion !== pinned.tokenizersVersion || measured.wireSha256 !== digest(input.finalBody)) return null;
      return typeof measured.inputTokens === 'number' && Number.isSafeInteger(measured.inputTokens)
        && measured.inputTokens >= 0 ? measured.inputTokens : null;
    } catch { return null; }
  };
}

export interface VerifiedWireBinding {
  readonly endpoint: string;
  readonly resolvedModel: string;
  readonly certificateId: string;
  readonly reasoningOff: Readonly<{ key: string; value: unknown }>;
}

/** Callers certify actual service, pinned assets and framing before constructing this port. */
export function createVerifiedLivingWorldInputTokenMeter(binding: VerifiedWireBinding,
  count: (input: Readonly<LivingWorldTokenInput>) => number | null
): (req: AiRequest, provider: AiProvider) => number | null {
  const reviewed = structuredClone(binding);
  return (req, provider) => {
    try {
      if (!reviewed.certificateId || !reviewed.resolvedModel || req.kind !== 'cognition'
        || req.budget.reasoning !== 'off' || req.budget.maxOutputTokens !== 500
        || req.budget.maxRetries !== 0 || !req.budget.livingWorldWireKey) return null;
      const input = provider.livingWorldTokenInput?.(req);
      if (!input || input.wire !== 'chat_completions' || input.endpoint !== reviewed.endpoint
        || input.resolvedModel !== reviewed.resolvedModel || input.wireFingerprint !== req.budget.livingWorldWireKey) return null;
      const endpoint = new URL(input.endpoint);
      if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash
        || !['https:', 'http:'].includes(endpoint.protocol)) return null;
      const body: unknown = JSON.parse(input.finalBody);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
      const wire = body as Record<string, unknown>;
      const key = reviewed.reasoningOff.key;
      if (!key || ['model', 'messages', 'stream', 'max_tokens', '__proto__', 'constructor', 'prototype'].includes(key)) return null;
      const expected = ['model', 'stream', 'max_tokens', 'messages', key].sort();
      if (JSON.stringify(Object.keys(wire).sort()) !== JSON.stringify(expected)
        || wire.model !== reviewed.resolvedModel || wire.stream !== false || wire.max_tokens !== 500
        || JSON.stringify(wire[key]) !== JSON.stringify(reviewed.reasoningOff.value)
        || !Array.isArray(wire.messages) || wire.messages.length !== 2) return null;
      for (let i = 0; i < 2; i++) {
        const message: unknown = wire.messages[i];
        if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
        const m = message as Record<string, unknown>;
        if (JSON.stringify(Object.keys(m).sort()) !== '["content","role"]'
          || m.role !== (i === 0 ? 'system' : 'user') || typeof m.content !== 'string') return null;
      }
      const measured = count(Object.freeze({ ...input }));
      return typeof measured === 'number' && Number.isSafeInteger(measured) && measured >= 0 ? measured : null;
    } catch { return null; }
  };
}
