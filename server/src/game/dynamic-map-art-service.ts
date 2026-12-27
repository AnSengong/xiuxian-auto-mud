/**
 * 阶段六·二期：动态地界水墨意境底图服务（双轨架构：内置定制水墨 SVG 卷轴 + 可选真实 AI 文生图缓存）。
 *
 * 纪律：
 * 1. 未配置或关闭 `WORLD_MOD_DYNAMIC_MAP_IMAGE_AI` 时，零外部网络请求，实时返回适配昼/夜读主题的定制水墨 SVG；
 * 2. 配置真实生图服务（OpenAI `/images/generations` 或 Gemini 原生图像输出）后，按支线维度生成并落盘缓存，
 *    经魔数校验（PNG/JPEG/WEBP）与 4MB 上限拦截，原子 rename 落盘，严防路径穿越与损坏图片；
 * 3. 生图失败/超时静默保留内置水墨 SVG 卷轴，永不阻塞主流程。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateDynamicBranchArt } from '../db/repositories/dynamic-map-repo.ts';
import { buildInkPaintingPrompt, renderDynamicInkSvg } from '../domain/dynamic-map-art.ts';
import {
  dynamicBranchOf,
  dynamicNodesOfBranch,
  updateDynamicBranchArtInRegistry,
  type DynamicLocationRecord,
  type DynamicMapBranchRecord
} from '../domain/dynamic-map-registry.ts';
import { isDynamicMapEnabled, isDynamicMapImageAiEnabled } from '../shared/world-modules.ts';
import { domainLog } from './domain-log.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(HERE, '..', '..', '..');
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const SAFE_BRANCH_ID_RE = /^br_[A-Za-z0-9_]{3,48}$/;
const SAFE_FILE_RE = /^br_[A-Za-z0-9_]{3,48}\.(png|jpg|webp)$/;

export type DynamicArtGeneratorFn = (input: {
  branch: DynamicMapBranchRecord;
  nodes: readonly DynamicLocationRecord[];
  prompt: string;
}) => Promise<{ bytes: Buffer; mime?: string } | null>;

let customGenerator: DynamicArtGeneratorFn | null = null;
const inFlightBranches = new Set<string>();

/** 测试或自定义宿主注入模拟生图器；传 null 恢复默认 HTTP 生图路径。 */
export function setDynamicArtGenerator(fn: DynamicArtGeneratorFn | null): void {
  customGenerator = fn;
}

export function dynamicArtDir(): string {
  const raw = process.env.DYNAMIC_MAP_ART_DIR?.trim();
  if (raw) return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
  return path.join(PROJECT_ROOT, 'data', 'dynamic-map-art');
}

export function isDynamicImageGenConfigured(): boolean {
  if (!isDynamicMapEnabled() || !isDynamicMapImageAiEnabled()) return false;
  if (customGenerator) return true;
  const endpoint = process.env.AI_IMAGE_ENDPOINT?.trim() ?? '';
  const model = process.env.AI_IMAGE_MODEL?.trim() ?? '';
  return endpoint.length > 0 && model.length > 0;
}

function detectImageType(bytes: Buffer): { ext: 'png' | 'jpg' | 'webp'; contentType: string } | null {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > MAX_IMAGE_BYTES) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { ext: 'png', contentType: 'image/png' };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

async function fetchImageFromProvider(prompt: string): Promise<Buffer | null> {
  const provider = (process.env.AI_IMAGE_PROVIDER?.trim() || 'openai').toLowerCase();
  const endpoint = process.env.AI_IMAGE_ENDPOINT?.trim() ?? '';
  const model = process.env.AI_IMAGE_MODEL?.trim() ?? '';
  const apiKey = (process.env.AI_IMAGE_API_KEY?.trim() || process.env.AI_API_KEY?.trim() || '');
  const timeoutMs = Math.max(5000, Math.min(60000, Number.parseInt(process.env.AI_IMAGE_TIMEOUT_MS ?? '25000', 10) || 25000));
  if (!endpoint || !model) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (provider === 'gemini') {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['x-goog-api-key'] = apiKey;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseModalities: ['IMAGE'] }
        })
      });
      if (!res.ok) return null;
      const data = await res.json() as {
        candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string } }> } }>;
      };
      const b64 = data.candidates?.[0]?.content?.parts?.find(p => typeof p.inlineData?.data === 'string')?.inlineData?.data;
      return b64 ? Buffer.from(b64, 'base64') : null;
    }

    // 默认 OpenAI 兼容 /images/generations 协议
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        prompt,
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json'
      })
    });
    if (!res.ok) return null;
    const data = await res.json() as { data?: Array<{ b64_json?: string; url?: string }> };
    const first = data.data?.[0];
    if (typeof first?.b64_json === 'string' && first.b64_json.length > 0) {
      return Buffer.from(first.b64_json, 'base64');
    }
    if (typeof first?.url === 'string' && /^https?:\/\//.test(first.url)) {
      const imgRes = await fetch(first.url, { signal: controller.signal });
      if (!imgRes.ok) return null;
      const arrBuf = await imgRes.arrayBuffer();
      return Buffer.from(arrBuf);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface DynamicArtResponse {
  readonly ok: boolean;
  readonly error?: string;
  readonly contentType?: string;
  readonly bytes?: Buffer;
  readonly source?: 'svg' | 'ai_image';
}

/** 读取指定动态支线的水墨意境图：若已有落盘真 AI 水墨图则返回该位图，否则实时渲染适配昼/夜读的定制 SVG 卷轴。 */
export function resolveDynamicBranchArtResponse(
  branchId: string,
  themeMode: 'paper' | 'ink' = 'paper'
): DynamicArtResponse {
  if (!SAFE_BRANCH_ID_RE.test(branchId)) return { ok: false, error: 'bad_branch_id' };
  const branch = dynamicBranchOf(branchId);
  if (!branch) return { ok: false, error: 'branch_not_found' };

  if (branch.artSource === 'ai_image' && branch.artFile && SAFE_FILE_RE.test(branch.artFile)) {
    const full = path.join(dynamicArtDir(), branch.artFile);
    if (fs.existsSync(full)) {
      try {
        const bytes = fs.readFileSync(full);
        const detected = detectImageType(bytes);
        if (detected) {
          return { ok: true, contentType: detected.contentType, bytes, source: 'ai_image' };
        }
      } catch { /* 文件异常时优雅退回内置水墨 SVG */ }
    }
  }

  const nodes = dynamicNodesOfBranch(branchId);
  const svg = renderDynamicInkSvg(branch, nodes, themeMode);
  return {
    ok: true,
    contentType: 'image/svg+xml; charset=utf-8',
    bytes: Buffer.from(svg, 'utf8'),
    source: 'svg'
  };
}

export interface GenerateDynamicArtResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly upgraded?: boolean;
  readonly artSource?: 'svg' | 'ai_image';
  readonly artUrl?: string;
}

/** 为指定动态支线触发一次 AI 水墨底图生成并持久化缓存（幂等；校验魔数与上限；失败静默保留 SVG 卷轴）。 */
export async function generateDynamicBranchInkArt(branchId: string): Promise<GenerateDynamicArtResult> {
  if (!SAFE_BRANCH_ID_RE.test(branchId)) return { ok: false, error: 'bad_branch_id' };
  const branch = dynamicBranchOf(branchId);
  if (!branch) return { ok: false, error: 'branch_not_found' };

  if (branch.artSource === 'ai_image' && branch.artFile && SAFE_FILE_RE.test(branch.artFile)) {
    const full = path.join(dynamicArtDir(), branch.artFile);
    if (fs.existsSync(full)) {
      return { ok: true, upgraded: false, artSource: 'ai_image', artUrl: `/api/dynamic-map/art/${branchId}` };
    }
  }

  if (!isDynamicImageGenConfigured()) {
    return { ok: false, error: 'image_ai_not_configured' };
  }
  if (inFlightBranches.has(branchId)) {
    return { ok: false, error: 'already_generating' };
  }

  inFlightBranches.add(branchId);
  try {
    const nodes = dynamicNodesOfBranch(branchId);
    const prompt = buildInkPaintingPrompt(branch, nodes);
    const raw = customGenerator
      ? (await customGenerator({ branch, nodes, prompt }))?.bytes ?? null
      : await fetchImageFromProvider(prompt);

    if (!raw) {
      domainLog('DYNAMIC_MAP_ART_FAILED', { branchId, reason: 'empty_response' });
      return { ok: false, error: 'image_generation_failed' };
    }
    const detected = detectImageType(raw);
    if (!detected) {
      domainLog('DYNAMIC_MAP_ART_REJECTED', { branchId, reason: 'invalid_image_bytes', size: raw.length });
      return { ok: false, error: 'invalid_image_bytes' };
    }

    const dir = dynamicArtDir();
    fs.mkdirSync(dir, { recursive: true });
    const fileName = `${branchId}.${detected.ext}`;
    const target = path.join(dir, fileName);
    const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, raw);
    fs.renameSync(tmp, target);

    updateDynamicBranchArt(branchId, fileName, 'ai_image');
    updateDynamicBranchArtInRegistry(branchId, fileName, 'ai_image');
    domainLog('DYNAMIC_MAP_ART_GENERATED', { branchId, fileName, bytes: raw.length });

    return {
      ok: true,
      upgraded: true,
      artSource: 'ai_image',
      artUrl: `/api/dynamic-map/art/${branchId}`
    };
  } catch (e) {
    domainLog('DYNAMIC_MAP_ART_ERROR', { branchId, reason: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: 'image_generation_error' };
  } finally {
    inFlightBranches.delete(branchId);
  }
}

/** 新地界落库后在后台静默尝试 AI 绘景（仅当配置且启用时执行，永不抛出或阻塞主事务）。 */
export function maybeScheduleDynamicBranchInkArt(branchId: string): void {
  if (!isDynamicImageGenConfigured()) return;
  void generateDynamicBranchInkArt(branchId);
}
