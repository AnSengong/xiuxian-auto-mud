/**
 * ★ **AI-ROUTER：多模型轮询 + 话题粘性**（唯一实现，一处决策别处不许再算）。
 *
 * ## 它解决的是什么
 *
 * 只有一个模型时，"这次用谁"不是问题。一旦池里有几个模型，"怎么选"就同时牵动两件事：
 *
 * | 目标 | 手段 | 冲突点 |
 * |---|---|---|
 * | 摊平单价 / 分摊限流 | **轮询**：新话题依次取下一个模型 | 每次换模型 ⇒ 缓存全丢 |
 * | 吃到对端缓存折扣 | **粘性**：同一话题永远用同一个模型 | 都会挤到同一个模型上 |
 *
 * 冲突的解法只有一条：**轮询只负责"新话题"，粘性负责"老话题"**。
 * 于是"轮询"实际上发生在**话题第一次出现时**，之后这个话题就不再参与轮询。
 *
 * ## 为什么缓存与"同模型"绑死
 *
 * 对端的前缀缓存（prompt cache / context caching）是 **per-model** 的：
 * 同一个 system 前缀打到 A 模型有折扣，打到 B 模型就是一次全新的全价 prefill。
 * 而"同一个话题"的连续调用，前缀重合度最高（同一个 NPC、同一个玩家、同一套规则文本），
 * 所以**话题级粘性**才是真正省钱的那一刀；单纯的 per-call 轮询在缓存这件事上是纯亏。
 *
 * ## 话题 key 怎么定（**顺序固定，别改成别的形状**）
 *
 * ```
 * npc:<npcId>@<playerId>   ← 对话线：同一 NPC 对同一玩家（最重要的一档，前缀重合最多）
 * npc:<npcId>              ← 只知 NPC（认知线没有玩家字段，天然落在这一档）
 * kind:<kind>              ← 无主语（事件润色、摘要、自测…）
 * ```
 *
 * 为什么不加 `loc` / `tick` / 文本 hash：那会让粘性退化成"每次都是新话题"，
 * 等于关掉粘性 —— 而这类"看起来更精确"的 key 恰恰最花钱。
 *
 * ## 四条边界
 *
 * 1. **池空 ⇒ 单模型**：`poolOf()` 在池空时返回 `[profileLight]` / `[profileHeavy]`，
 *    与改动前**逐字节一致**（`AI_MODELS` 不填就等于这个功能不存在）。
 * 2. **粘性表是内存的**：重启即丢。这不是缺陷 —— 绑定的意义只是"趁缓存还没过期别换"，
 *    而重启后本来就该重新均衡。**不落库**，免得为省钱引入一套需要迁移的持久状态。
 * 3. **配置变更自动失效**：页面把某个模型从池里删掉，旧绑定指到这个模型时
 *    `pool.includes()` 判否 ⇒ 立即重新分配，不会继续拿一个已下线的模型发请求。
 * 4. **永不抛**：本模块是纯计算 + 一张 Map，任何异常都会把 AI 链路变成"没有模型可用"，
 *    所以下标运算全部 `??` 兜底到池首项。
 */
import { AI_STICKY_TTL_MS } from '../shared/config.ts';
import type { AiProfile, AiRequest } from './ai-gateway.ts';
import type { AiSettings } from './ai-settings.ts';

/** 只在路由层需要的池（`AiSettings` 的超集，便于测试直接喂一个最小对象） */
export interface AiModelPools {
  /** 主池：**必须**能接受 `AI_REASONING_OFF`（15/16 条链路关思考） */
  readonly models: readonly string[];
  readonly modelsHeavy: readonly string[];
  /** 补充池：只给不关思考的链路（当前只有 cognition）。空 = 不启用 */
  readonly modelsThinking: readonly string[];
  readonly profileLight: string;
  readonly profileHeavy: string;
}

export interface AiModelChoice {
  /** 本次请求使用的模型名 */
  readonly model: string;
  /** 粘性 key（记进诊断 / 日志用，**不含任何玩家私有字段**，只有 id） */
  readonly stickyKey: string;
  /** `true` = 复用已有绑定；`false` = 这个话题第一次出现（真正参与了一次轮询） */
  readonly reused: boolean;
}

/**
 * 粘性绑定表。`Map` 保序 ⇒ 超上限时删最旧的那条（够用的 LRU 近似）。
 *
 * 上限 1024 是量级估计：一个 10 人小服，话题 = NPC×玩家 的组合，远到不了 1024；
 * 设上限只是为了"永远不会有东西无界增长"这条纪律，而不是为了省那点内存。
 */
const MAX_BINDINGS = 1024;
const bindings = new Map<string, { model: string; at: number }>();

/** 每个档位各自的轮询游标（轻档转得快、重档转得慢，不该互相带动） */
const cursor: Record<AiProfile, number> = { light: 0, heavy: 0 };

/* ---------------- 话题 key ---------------- */

/** `AiRequest.view` 里**允许**用来分流的那几个 id（没有就退到下一档） */
interface StickyViewShape {
  readonly npc?: { readonly id?: string };
  readonly player?: { readonly id?: string };
}

function keyOf(kind: string, view: unknown): string {
  const v = (view && typeof view === 'object' ? view : {}) as StickyViewShape;
  const npc = typeof v.npc?.id === 'string' && v.npc.id !== '' ? v.npc.id : null;
  const player = typeof v.player?.id === 'string' && v.player.id !== '' ? v.player.id : null;
  if (npc && player) return 'npc:' + npc + '@' + player;
  if (npc) return 'npc:' + npc;
  return 'kind:' + kind;
}

/** 从完整请求派生话题 key */
export function stickyKeyOf(req: AiRequest): string {
  return keyOf(req.kind, req.view);
}

/**
 * 给"只有 kind + 视图"的旧调用点派生话题 key（legacy provider 路径走这条）。
 * 与 `stickyKeyOf()` 共用 `keyOf()` —— 两条路径的 key 必须同形，否则同一话题会被判成两个。
 */
export function stickyKeyOfView(kind: string, view: unknown): string {
  return keyOf(kind, view);
}

/* ---------------- 池 ---------------- */

/**
 * 取某个档位当前可用的模型池。
 *
 * 解析顺序（**这是唯一实现**，别在 provider / 页面里再算一遍）：
 *
 * ```
 * light:  AI_MODELS 非空 ? AI_MODELS : [profileLight]
 * heavy:  AI_MODELS_HEAVY 非空 ? AI_MODELS_HEAVY
 *        : AI_MODELS 非空 ? AI_MODELS
 *        : [profileHeavy]
 * ```
 *
 * 第二档（`AI_MODELS` 非空时 heavy 也用它）是刻意的：只填一个池就能开轮询，
 * 不必为了让重档不空着而把同一个列表抄两遍；真要分档再填 `AI_MODELS_HEAVY`。
 */
export function poolOf(profile: AiProfile, s: AiModelPools, allowThinking = false): readonly string[] {
  const safe = safePool(profile, s);
  if (!allowThinking || s.modelsThinking.length === 0) return safe;
  /*
   * 合并：主池在前（顺序即轮询顺序），思考池只补"主池没有的"。
   * 去重是必须的 —— 同一个模型写进两个池，会让它的调用量凭空翻倍，
   * 而"某个模型莫名其妙多跑了一半"是极难反查的一类偏差。
   */
  const out = [...safe];
  for (const m of s.modelsThinking) if (!out.includes(m)) out.push(m);
  return Object.freeze(out);
}

/** 只含"能安全关思考"的模型（`AI_MODELS_THINKING` 永不参与关思考的链路） */
function safePool(profile: AiProfile, s: AiModelPools): readonly string[] {
  const light = s.models.length > 0 ? s.models : Object.freeze([s.profileLight]);
  if (profile === 'light') return light;
  if (s.modelsHeavy.length > 0) return s.modelsHeavy;
  if (s.models.length > 0) return s.models;
  return Object.freeze([s.profileHeavy]);
}

/* ---------------- 选模型 ---------------- */

/**
 * 选模型：**先查粘性，再轮询**。
 *
 * - 池里只有一个模型 ⇒ 直接返回它，**不写绑定**（没有比"只有它"更稳的绑定）；
 * - 已有绑定且未过期且该模型仍在池里 ⇒ 复用，并**滑动续期**（活跃话题一直粘着）；
 * - 其余 ⇒ 取本档游标指向的模型，然后游标前移。
 *
 * `now` 可注入：TTL 过期这条分支在真实时钟下要等 6 小时，测不到就等于没写。
 */
export function pickModel(
  profile: AiProfile,
  stickyKey: string,
  s: AiModelPools,
  now: number = Date.now(),
  allowThinking = false
): AiModelChoice {
  const pool = poolOf(profile, s, allowThinking);
  const first = pool[0] ?? s.profileLight;
  /*
   * 绑定 key 带**能力维度**：`o` = 只许关思考安全的模型，`t` = 可含思考池。
   *
   * 为什么必须分维度：同一话题可能既走 cognition（允许思考）又走 dialogue（关思考），
   * 若共用一条绑定，两个维度会互相把对方"合法的模型"判成越界、来回重新分配，
   * 缓存刚热就被打散 —— 那正好抵消了这个功能存在的理由。
   */
  const key = profile + '|' + (allowThinking ? 't' : 'o') + '|' + stickyKey;

  /*
   * 单模型：直接用它，**不写绑定**（"只有它"比任何绑定都稳）。
   * 但仍要看一眼旧绑定 —— 池从 [a,b] 缩成 [b] 时，旧绑定还指着 a，
   * 若不比对 `reused` 就会谎报"复用了"，而下线模型的机会正是诊断最需要的信号。
   */
  if (pool.length <= 1) {
    const prev = bindings.get(key);
    if (prev && prev.model !== first) {
      bindings.delete(key);
      return { model: first, stickyKey, reused: false };
    }
    if (prev) prev.at = now;
    return { model: first, stickyKey, reused: true };
  }

  const hit = bindings.get(key);
  if (hit && now - hit.at < AI_STICKY_TTL_MS && pool.includes(hit.model)) {
    /* 滑动续期：让"一直在聊"的话题不会因为超过 TTL 被重新洗牌 */
    hit.at = now;
    return { model: hit.model, stickyKey, reused: true };
  }

  const idx = cursor[profile] % pool.length;
  cursor[profile] = (idx + 1) % pool.length;
  const model = pool[idx] ?? first;

  /* 覆盖写：过期 / 已下线模型的旧绑定在这里被同一条记录替换 */
  bindings.delete(key);
  bindings.set(key, { model, at: now });
  while (bindings.size > MAX_BINDINGS) {
    const oldest = bindings.keys().next();
    if (oldest.done) break;
    bindings.delete(oldest.value);
  }
  return { model, stickyKey, reused: false };
}

/* ---------------- 诊断 / 测试 ---------------- */

/** 清空绑定与游标（测试用；生产没有调用点 —— 重启就等于它） */
export function resetAiRouter(): void {
  bindings.clear();
  cursor.light = 0;
  cursor.heavy = 0;
}

/** 只读快照（页面 / 自检展示"现在粘着谁"，**不含任何密钥**） */
export interface AiRouterStatus {
  readonly bindings: number;
  readonly maxBindings: number;
  readonly ttlMs: number;
  readonly cursor: Readonly<Record<AiProfile, number>>;
}

export function aiRouterStatus(): AiRouterStatus {
  return Object.freeze({
    bindings: bindings.size,
    maxBindings: MAX_BINDINGS,
    ttlMs: AI_STICKY_TTL_MS,
    cursor: Object.freeze({ light: cursor.light, heavy: cursor.heavy })
  });
}
