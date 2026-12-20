/**
 * ★ **T-099：AI 运行时设置** —— 「env 默认 ⊕ 页面覆盖」的**唯一读写口**。
 *
 * ## 一句话
 *
 * 作者以前要换 AI 接口，得登服务器改 `.env` 再 `docker compose up -d` 重建容器。
 * 现在改成：**页面上改，改完即生效**（下一次 AI 调用就走新端点）。
 *
 * ```
 *   .env（部署默认，AI_DEFAULTS）
 *        │
 *        ├─ ◄── world_meta 的 `ai:config` 键（页面写的覆盖，T-099）
 *        ▼
 *   aiSettings()  ←── 唯一读口（**每次调用现读**，不做进程内缓存）
 *        │
 *        ├─► ai-provider.ts（拿 endpoint / apiKey / model 发请求）
 *        └─► routes/admin.ts（只读视图：**只给掩码，永不回显明文**）
 * ```
 *
 * ## 四条口径（每条都对应一条验收）
 *
 * 1. **每次现读，不缓存**：代价是一次 SQLite 点查（微秒级，而 AI 调用本来每分钟个位数），
 *    收益是"改完即生效"且**不存在缓存一致性问题** —— 另一条工作流改了库、或世界被重置，
 *    下一次调用立即看到新值。缓存换来的复杂度在这个量级上不值。
 * 2. **白名单键**：只有 `AI_EDITABLE_KEYS` 里的五项可改。未知键**明确拒绝**（不是静默忽略）——
 *    静默忽略会让页面显示"保存成功"而实际上什么都没变。
 * 3. **Key 只写不读**：本文件提供 `maskKey()`；读视图 `aiSettingsView()` **只有掩码**。
 *    `''` 的语义是"清除这一项的覆盖"（不是"把 key 清空"）—— 五项**统一**这条规则，
 *    因为 API 里没有比"空串 = 不覆盖"更省心的表达（`null` 会被 JSON 吃掉、`undefined` 会消失）。
 * 4. **总开关不在其中**：`AI_ENABLED` 是**部署开关**（D-046：它决定"这条链路存不存在"），
 *    页面上只显示、不可改。改它要动 `ai-gateway.isAiEnabled()` 的模块级常量，那是另一个决定。
 *
 * ## Key 的存放风险（如实登记，处置见 D-128）
 *
 * 覆盖值落在 SQLite 里**是明文**（本仓没有密钥管理服务，D-046 也不引入）。
 * 因此：读接口/页面永不回显；部署包**不含** `.env` 与 `data/`；`docs` 里不写任何真实值。
 */
import {
  AI_DEFAULTS, AI_ENABLED,
  AI_PROFILE_HEAVY_EXPLICIT, AI_PROFILE_LIGHT_EXPLICIT
} from '../shared/config.ts';
import { clearAiConfig, readAiConfig, writeAiConfig } from '../db/repositories/ai-config-repo.ts';
/* 池的回落规则只有一份实现（在 router 里）；本文件只读它，不重写一套 */
import { poolOf } from './ai-router.ts';

/** 当前生效的 AI 设置（endpoint / key 是**明文**，只允许留在服务端内存里） */
export interface AiSettings {
  endpoint: string;
  apiKey: string;
  model: string;
  profileLight: string;
  profileHeavy: string;
  /** ★ AI-ROUTER：轻档轮询池（**解析后**；空数组 = 不轮询，用 `profileLight`） */
  models: readonly string[];
  /** ★ AI-ROUTER：重档轮询池（空数组 = 沿用 `models`，两者都空才用 `profileHeavy`） */
  modelsHeavy: readonly string[];
  /**
   * ★ AI-ROUTER：**只给不关思考的链路**的补充池（空数组 = 不启用）。
   * 例：某些模型不接受 `reasoning_effort=none`，塞进主池会让 15/16 条链路 400。
   */
  modelsThinking: readonly string[];
}

/** 页面**可改**的键（白名单；顺序固定，便于页面与测试逐项对照） */
export const AI_EDITABLE_KEYS = [
  'endpoint', 'apiKey', 'model', 'profileLight', 'profileHeavy',
  'models', 'modelsHeavy', 'modelsThinking'
] as const;
export type AiEditableKey = (typeof AI_EDITABLE_KEYS)[number];

/** 值形态是「逗号分隔的模型名列表」的键（校验规则与单值键不同） */
export const AI_LIST_KEYS: readonly AiEditableKey[] =
  Object.freeze(['models', 'modelsHeavy', 'modelsThinking']);

/** 键 → 中文标签（只给页面用；**不含任何密钥值**） */
export const AI_KEY_LABELS: Readonly<Record<AiEditableKey, string>> = Object.freeze({
  endpoint: '接口地址',
  apiKey: 'API Key',
  model: '默认模型',
  profileLight: '轻档模型',
  profileHeavy: '重档模型',
  models: '轻档轮询池（逗号分隔）',
  modelsHeavy: '重档轮询池（逗号分隔）',
  modelsThinking: '允许思考池（逗号分隔）'
});

/**
 * 解析"逗号分隔的模型名列表"：去空白、去空项、**去重且保序**。
 *
 * 与 `shared/config.ts` 里的 `parseModelList()` 保持同一条规则（那一份给 env 默认，
 * 这一份给页面覆盖）—— 两处必须同形，否则"env 填的和页面填的"会被解析成不同的池。
 */
function splitModels(raw: string): readonly string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const v = part.trim();
    if (v !== '' && !out.includes(v)) out.push(v);
  }
  return Object.freeze(out);
}

/**
 * 档位模型的解析（**唯一实现**，两条规则别在别处再写一遍）：
 *
 * ```
 * 页面单独覆盖该档  >  部署方显式定的该档  >  页面覆盖的「默认模型」  >  env 默认
 * ```
 *
 * ⚠️ 第三条是**必须**的：`AI_PROFILE_*` 的 env 默认值就是 `AI_MODEL`，
 * 所以"页面上改默认模型"若不带动档位，就会出现"保存成功、调用却还用旧模型"——
 * 而那种坏法在页面上完全看不出来（掩码与 endpoint 都变对了）。
 */
function resolveProfile(
  over: Record<string, unknown>,
  key: 'profileLight' | 'profileHeavy',
  envValue: string,
  envExplicit: boolean,
  modelOverride: string | undefined
): string {
  const direct = over[key];
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim();
  if (envExplicit) return envValue;
  return modelOverride ?? envValue;
}

/**
 * **当前生效设置**（唯一读口）。
 *
 * 覆盖里**空串 / 非字符串**一律视为"这一项没被覆盖" —— 与 `saveAiSettings` 的清除语义一致，
 * 于是"库里有个空串"这种脏数据不会让 AI 静默失效（那是比报错更难查的一类坏法）。
 */
export function aiSettings(): AiSettings {
  const out: AiSettings = { ...AI_DEFAULTS };
  const over = readAiConfig() ?? {};

  const str = (k: string): string | undefined => {
    const v = over[k];
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
  };

  const model = str('model');
  const endpoint = str('endpoint');
  const apiKey = str('apiKey');
  if (endpoint) out.endpoint = endpoint;
  if (apiKey) out.apiKey = apiKey;
  if (model) out.model = model;
  out.profileLight = resolveProfile(over, 'profileLight', AI_DEFAULTS.profileLight, AI_PROFILE_LIGHT_EXPLICIT, model);
  out.profileHeavy = resolveProfile(over, 'profileHeavy', AI_DEFAULTS.profileHeavy, AI_PROFILE_HEAVY_EXPLICIT, model);
  /* ★ AI-ROUTER：两个轮询池。页面覆盖优先，空 ⇒ env 默认（空数组 = 不轮询） */
  const poolLightRaw = str('models');
  const poolHeavyRaw = str('modelsHeavy');
  out.models = poolLightRaw !== undefined ? splitModels(poolLightRaw) : AI_DEFAULTS.models;
  out.modelsHeavy = poolHeavyRaw !== undefined ? splitModels(poolHeavyRaw) : AI_DEFAULTS.modelsHeavy;
  const thinkingRaw = str('modelsThinking');
  out.modelsThinking = thinkingRaw !== undefined ? splitModels(thinkingRaw) : AI_DEFAULTS.modelsThinking;
  return out;
}

/** 目前被页面上覆盖过的键（诊断用，不做任何判定） */
export function aiOverriddenKeys(): AiEditableKey[] {
  const over = readAiConfig();
  if (!over) return [];
  return AI_EDITABLE_KEYS.filter((k) => typeof over[k] === 'string' && (over[k] as string).trim() !== '');
}

/**
 * 掩码：**只暴露末 4 位**，短 key 连末 4 位也不给（否则"12 位以内的 key"会被整体还原）。
 * 传入空串返回空串（页面据此显示"未设置"）。
 */
export function maskKey(key: string): string {
  if (!key) return '';
  if (key.length < 12) return '****';
  return '****' + key.slice(-4);
}

/** 只读视图（页面用）。**绝不含明文密钥** —— 只有 `keyMasked` */
export interface AiSettingsView {
  /** 总开关（部署值，不可改） */
  enabled: boolean;
  /** 覆盖来自哪里（`db` = 页面改过；`env` = 纯部署默认） */
  source: 'env' | 'db';
  endpoint: string;
  /** 只给主机名，便于快速辨认"接的是谁"（endpoint 本身不是秘密，但主机名更一眼） */
  endpointHost: string;
  model: string;
  profileLight: string;
  profileHeavy: string;
  /** ★ AI-ROUTER：表单值（逗号串，与 `editable` 键同名 ⇒ 页面直接回填） */
  models: string;
  modelsHeavy: string;
  modelsThinking: string;
  /** ★ AI-ROUTER：**解析后实际生效**的池（已含回落），页面展示「现在到底轮询谁」 */
  poolLight: readonly string[];
  poolHeavy: readonly string[];
  /** 允许思考的链路能看到的合并池（主池 + 思考池）；页面据此显示「多出来的那几个只服务 cognition」 */
  thinkingPool: readonly string[];
  keyMasked: string;
  /** 这一项的当前值来自哪一层（逐项给，因为可以只覆盖其中几项） */
  keyFrom: 'env' | 'db';
  overridden: AiEditableKey[];
  /** 可改键的清单（页面据此渲染表单，不用自己抄一份） */
  editable: readonly AiEditableKey[];
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint ? '(非法 URL)' : '(未设置)';
  }
}

/** 只读视图（**唯一**允许被下发到浏览器的东西） */
export function aiSettingsView(): AiSettingsView {
  const s = aiSettings();
  const overridden = aiOverriddenKeys();
  return {
    enabled: AI_ENABLED,
    source: overridden.length ? 'db' : 'env',
    endpoint: s.endpoint,
    endpointHost: hostOf(s.endpoint),
    model: s.model,
    profileLight: s.profileLight,
    profileHeavy: s.profileHeavy,
    models: s.models.join(','),
    modelsHeavy: s.modelsHeavy.join(','),
    modelsThinking: s.modelsThinking.join(','),
    /* 池的回落规则只在 `ai-router.poolOf()` 一处实现 —— 这里复用，避免两套规则打架。
       `poolLight`/`poolHeavy` 是**关思考链路**能用谁；`thinkingPool` 是允许思考的链路能用谁。 */
    poolLight: poolOf('light', s),
    poolHeavy: poolOf('heavy', s),
    thinkingPool: poolOf('light', s, true),
    keyMasked: maskKey(s.apiKey),
    keyFrom: overridden.includes('apiKey') ? 'db' : 'env',
    overridden,
    editable: AI_EDITABLE_KEYS
  };
}

/* ============================================================================
 * 写入
 * ========================================================================== */

export type SaveAiSettingsResult =
  | { ok: true; applied: AiEditableKey[]; cleared: AiEditableKey[]; overridden: AiEditableKey[] }
  | { ok: false; error: string; field?: string; hint?: string };

/** endpoint 必须是 http(s) 且非空 —— 别的形状一律拒（避免"保存成功但整条链路 400"） */
const ENDPOINT_RE = /^https?:\/\/\S+$/i;

/** 非 endpoint 的字符串项：非空、且不含空白（模型名与 key 都不该带空白） */
function badToken(v: string): boolean {
  return v === '' || /\s/.test(v);
}

/**
 * 逗号分隔的模型名列表：**每次都要能解析出至少一个合法模型名**。
 *
 * 校验口径与单值键一致（非空、不含空白），只是逐项查 —— 一个 `a, b c` 混进去，
 * 会在发请求时变成 400，而页面上看着"保存成功"。所以宁可在这里拒。
 */
function badModelList(v: string): boolean {
  const items = v.split(',').map((x) => x.trim()).filter((x) => x !== '');
  if (items.length === 0) return true;
  return items.some((x) => /\s/.test(x));
}

/**
 * 写覆盖（**唯一写口**）。
 *
 * - 只接受 `AI_EDITABLE_KEYS` 里的键；**未知键明确拒绝**（`unknown_field`）；
 * - `''` = 清除该键的覆盖（回落 env）；清除只影响这一项，其余保持；
 * - 校验失败 ⇒ **一个字节都不写**（先全量校验再落库），返回 `{ok:false, field}`；
 * - 全部清空 ⇒ 直接删掉 `ai:config` 键（不留 `{}` 这种"看着有覆盖其实没有"的残渣）。
 */
export function saveAiSettings(patch: Record<string, unknown>): SaveAiSettingsResult {
  const keys = Object.keys(patch);
  if (keys.length === 0) return { ok: false, error: 'empty_patch', hint: '至少给一个键' };
  for (const k of keys) {
    if (!(AI_EDITABLE_KEYS as readonly string[]).includes(k)) {
      return { ok: false, error: 'unknown_field', field: k, hint: '可改键：' + AI_EDITABLE_KEYS.join(' / ') };
    }
  }

  /* ---- ① 先全量校验（任何一项不合法 ⇒ 一个字节都不写） ---- */
  const normalized: Partial<Record<AiEditableKey, string>> = {};
  for (const k of keys as AiEditableKey[]) {
    const raw = patch[k];
    if (typeof raw !== 'string') {
      return { ok: false, error: 'bad_type', field: k, hint: '必须是字符串（清除用空串）' };
    }
    const v = raw.trim();
    if (v === '') { normalized[k] = ''; continue; }            /* 清除该键覆盖 */
    if (k === 'endpoint') {
      if (!ENDPOINT_RE.test(v)) {
        return { ok: false, error: 'bad_endpoint', field: k, hint: '必须是 http(s):// 开头的完整地址' };
      }
    } else if (AI_LIST_KEYS.includes(k)) {
      if (badModelList(v)) {
        return {
          ok: false, error: 'bad_model_list', field: k,
          hint: '必须是逗号分隔的模型名（至少一个，且每个都不含空白）'
        };
      }
    } else if (badToken(v)) {
      return { ok: false, error: 'bad_value', field: k, hint: '不能为空，也不能含空白字符' };
    }
    normalized[k] = v;
  }

  /* ---- ② 与既有覆盖合并（只动这次点名的键） ---- */
  const cur = readAiConfig() ?? {};
  const next: Record<string, string> = {};
  for (const k of AI_EDITABLE_KEYS) {
    const fromPatch = normalized[k];
    const prev = typeof cur[k] === 'string' ? (cur[k] as string).trim() : '';
    const v = fromPatch === undefined ? prev : fromPatch;
    if (v !== '') next[k] = v;
  }

  const applied = (Object.keys(normalized) as AiEditableKey[]).filter((k) => normalized[k] !== '');
  const cleared = (Object.keys(normalized) as AiEditableKey[]).filter((k) => normalized[k] === '');

  if (Object.keys(next).length === 0) clearAiConfig();
  else writeAiConfig(next);

  return { ok: true, applied, cleared, overridden: aiOverriddenKeys() };
}

/** 回退到 env 默认（页面上的「回退到 .env」按钮） */
export function resetAiSettings(): void {
  clearAiConfig();
}
