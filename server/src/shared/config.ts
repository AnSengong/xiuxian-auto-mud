/**
 * 服务端配置。所有可调项集中在此，禁止散落在业务代码里读 process.env。
 */
import { AI_PLANNING_PRICES } from '../domain/data/ai-planning-prices.ts';

/** WORLD-01-D: 大型世界事件默认开启（设 LGE_WORLD_INCIDENT=0 可关闭）。 */
export const LGE_WORLD_INCIDENT_ENABLED = process.env.LGE_WORLD_INCIDENT !== '0';
/** 独立项目：大型世界事件与跨势力战役行动窗口缩放倍率（默认 1 保持 48~72h 契约；朋友小服推荐 0.05 ≈ 2.4~3.6h）。 */
export const WORLD_INCIDENT_WINDOW_SCALE: number = (() => {
  const n = Number(process.env.WORLD_INCIDENT_WINDOW_SCALE);
  return Number.isFinite(n) && n > 0 && n <= 1 ? Math.max(0.0005, n) : 1;
})();
export const VERSION = '0.2.93';
/** Chapter coupling: private, rule-backed callbacks opt in; no automatic old-save rewards. */
export const CHAPTER_COUPLING_ENABLED = process.env.CHAPTER_COUPLING_ENABLED === '1';
/** FLYING-SWORD-01 御剑飞行：**默认开**，`FLYING_SWORD_ENABLED=0` 关（AnSen 2026-11-02）；关闭时不报价、不兑换、不炼器，已有存档与行程不受影响。 */
export const FLYING_SWORD_ENABLED = process.env.FLYING_SWORD_ENABLED !== '0';
/** PGX new admission is opt-in; definitions and existing receipts remain readable. */
export const PGX_ENABLED = process.env.PGX_ENABLED === '1';
/** Player forging; independent of original alchemy and NPC commission production. */
export const PGX_FORGE = process.env.PGX_FORGE === '1';
export const PGX_COMPETITIONS = process.env.PGX_COMPETITIONS === '1';
export const PGX_COMPETITION_CRAFT = process.env.PGX_COMPETITION_CRAFT === '1';
export const PGX_COMPETITION_TEAM = process.env.PGX_COMPETITION_TEAM === '1';
export const PGX_FORTUNE = process.env.PGX_FORTUNE === '1';
/** LGE B01 private alchemy: opt in only, AI independent. */
export const LGE_ALCHEMY_ENABLED = process.env.LGE_ALCHEMY === '1';
/** AUC-01：坊市寄售（默认开启；设为 0 关闭）。 */
export const LGE_AUCTION_ENABLED = process.env.LGE_AUCTION !== '0';
/** AUC-02：真竞价（默认开启；设为 0 关闭）。 */
export const LGE_AUCTION_BID_ENABLED = process.env.LGE_AUCTION_BID !== '0';
/** D-323：坊市 NPC 竞价（默认开启；设为 0 关闭）。 */
export const LGE_AUCTION_NPC_BID_ENABLED = process.env.LGE_AUCTION_NPC_BID !== '0';
/** FAIR: 专场拍卖会（默认开启；设为 0 关闭）。 */
export const LGE_AUCTION_FAIR_ENABLED = process.env.LGE_AUCTION_FAIR !== '0';

/** HTTP 服务端口（新项目默认 3100） */
export const PORT: number = Number(process.env.PORT ?? 3100);
/** Local Chinese matching. Gameplay reads a prepared cache; opt in after calibration. */
export const NPC_INTENT_SEMANTIC = process.env.NPC_INTENT_SEMANTIC === '1';
export const NPC_INTENT_CACHE_DIR = process.env.NPC_INTENT_CACHE_DIR ?? '';
export const NPC_INTENT_TIMEOUT_MS = Math.min(1000, Math.max(50, Number(process.env.NPC_INTENT_TIMEOUT_MS) || 300));

/** 监听地址：默认只监听本机，需要给同局域网手机试玩时设 HOST=0.0.0.0 */
export const HOST: string = process.env.HOST ?? '127.0.0.1';

/** 数据库文件路径（相对项目根目录） */
export const DB_PATH: string = process.env.DB_PATH ?? 'data/xiuxian.db';

/**
 * AI 网关配置。
 * 铁律：Key 只允许存在于服务端环境变量，绝不能下发到客户端。
 * Alpha 默认关闭 —— 关闭时全部走规则文本。
 */
export const AI_ENABLED: boolean = process.env.AI_ENABLED === '1';
export const LLM_WORLD_ENGINE_ENABLED = AI_ENABLED && (process.env.LLM_WORLD_ENGINE_ENABLED ?? '1') === '1';
export const LLM_WORLD_EVENT_GAUGE_THRESHOLD = Math.max(2, nonNegativeIntEnv('LLM_WORLD_EVENT_GAUGE_THRESHOLD', 4));
export const LLM_WORLD_EVENT_COOLDOWN_STEPS = nonNegativeIntEnv('LLM_WORLD_EVENT_COOLDOWN_STEPS', 2);
export const LEGACY_STORY_TEXT_ENABLED = !LLM_WORLD_ENGINE_ENABLED || process.env.LEGACY_STORY_TEXT_ENABLED === '1';
/** 托管日常「规则+大模型」随机性与途中手记开关（默认开；HOST_DAILY_AI_ENABLED=0 可全局关闭）。 */
export const HOST_DAILY_AI_ENABLED: boolean = process.env.HOST_DAILY_AI_ENABLED !== '0';
/** 托管日常快模型「自主念头」最小步数间隔（默认每 3 步）。 */
export const HOST_DAILY_INTENT_EVERY_STEPS: number = Math.max(1, nonNegativeIntEnv('HOST_DAILY_INTENT_EVERY_STEPS', 3));
/** 托管「途中手记」攒步阈值（默认每 4 步汇总一次真实行历）。 */
export const HOST_TRAVEL_NOTE_EVERY_STEPS: number = Math.max(2, nonNegativeIntEnv('HOST_TRAVEL_NOTE_EVERY_STEPS', 4));
/** 托管日常快模型超时（毫秒，默认 4000ms，超时即回退规则不阻塞托管）。 */
export const HOST_DAILY_AI_TIMEOUT_MS: number = Math.max(500, Number(process.env.HOST_DAILY_AI_TIMEOUT_MS) || 4000);
export const AI_ENDPOINT: string = process.env.AI_ENDPOINT ?? '';
export const AI_API_KEY: string = process.env.AI_API_KEY ?? '';
export const AI_MODEL: string = process.env.AI_MODEL ?? 'deepseek-v4-flash-0731';
/** 新项目：可选显式 HTTP 代理（Gemini 等海外直连需要；国产直连留空或写进 AI_NO_PROXY）。 */
export const AI_PROXY: string = process.env.AI_PROXY ?? '';
/** 新项目：跳过代理的主机列表（逗号分隔，默认 localhost,127.0.0.1；支持子域后缀匹配）。 */
export const AI_NO_PROXY: string = process.env.AI_NO_PROXY ?? 'localhost,127.0.0.1';
/** 新项目：可选只让指定槽位走代理（fast,narrative,judge；留空=全部走代理）。 */
export const AI_PROXY_SLOTS: string = process.env.AI_PROXY_SLOTS ?? '';
/** 新项目：可选按槽位覆盖端点（国产/海外不同 host 共存；留空回落 AI_ENDPOINT）。 */
export const AI_SLOT_FAST_ENDPOINT: string = process.env.AI_SLOT_FAST_ENDPOINT ?? '';
export const AI_SLOT_NARRATIVE_ENDPOINT: string = process.env.AI_SLOT_NARRATIVE_ENDPOINT ?? '';
export const AI_SLOT_JUDGE_ENDPOINT: string = process.env.AI_SLOT_JUDGE_ENDPOINT ?? '';
/** 新项目：可选按槽位覆盖 Key（跨厂商多 Key 共存；留空回落页面/env 的 apiKey）。 */
export const AI_SLOT_FAST_API_KEY: string = process.env.AI_SLOT_FAST_API_KEY ?? '';
export const AI_SLOT_NARRATIVE_API_KEY: string = process.env.AI_SLOT_NARRATIVE_API_KEY ?? '';
export const AI_SLOT_JUDGE_API_KEY: string = process.env.AI_SLOT_JUDGE_API_KEY ?? '';
/** 新项目：单次调用级备用模型（主模型超时/5xx/JSON 失败时切换）。 */
export const AI_FALLBACK_MODEL: string = process.env.AI_FALLBACK_MODEL ?? '';
/** 新项目：三槽位模型（未配置时回落到 AI_MODEL / 既有档位）。 */
export const AI_SLOT_FAST_MODEL: string = process.env.AI_SLOT_FAST_MODEL ?? '';
export const AI_SLOT_NARRATIVE_MODEL: string = process.env.AI_SLOT_NARRATIVE_MODEL ?? '';
export const AI_SLOT_JUDGE_MODEL: string = process.env.AI_SLOT_JUDGE_MODEL ?? '';

/**
 * AI 超时（毫秒）—— M5-A / T-038。
 *
 * 现状原本是 `ai-provider.ts` 里硬编码的 `TIMEOUT_MS = 8000`（D-044 决策一要求搬到这里）。
 * 默认值 **8000 与原来一致**，所以本项只是把常量搬到配置层，**行为不变**。
 * 下限 500ms —— 再低就变成"还没发出请求就判定超时"，那不是降级，是自残。
 */
export const AI_TIMEOUT_MS: number = Math.max(500, Number(process.env.AI_TIMEOUT_MS) || 8000);

/**
 * 重试上限（**只对网络类错误**，超时不重试 —— D-046 决策七的降级口径）。
 * 取值夹在 0~3：0 = 不重试，3 是防"配错环境变量导致风暴"的上限。
 */
export const AI_MAX_RETRIES: number = Math.min(3, Math.max(0, Number(process.env.AI_MAX_RETRIES) || 1));

/**
 * 远程大模型并发槽位上限（多账号并发友好，同时为前台自由对话/裁决保留专属余量）：
 * - `AI_MAX_REMOTE_IN_FLIGHT`：总在飞上限，默认 6（夹在 2..16）；
 * - `AI_MAX_BACKGROUND_IN_FLIGHT`：后台任务（托管日常/奇遇/认知/润色等）在飞上限，默认 4（严格小于总上限，确保前台对话不被挤占）。
 */
export const AI_MAX_REMOTE_IN_FLIGHT: number = Math.min(16, Math.max(2, Number(process.env.AI_MAX_REMOTE_IN_FLIGHT) || 6));
export const AI_MAX_BACKGROUND_IN_FLIGHT: number = Math.min(
  Math.max(1, AI_MAX_REMOTE_IN_FLIGHT - 1),
  Math.max(1, Number(process.env.AI_MAX_BACKGROUND_IN_FLIGHT) || 4)
);

/**
 * ★ **M5-F / T-081：自由对话这一条路自己的超时**（毫秒）。
 *
 * 用户口径："此路径单独设超时（明显短于 T-070 用的 20s），超时直接走现有台词兜底"。
 * 默认 6000（见 `dialogue-runner.DIALOGUE_TIMEOUT_MS` 的三条理由）。
 * 下限 500ms —— 与 `AI_TIMEOUT_MS` 同一条纪律：再低就变成"还没发出请求就判超时"。
 *
 * ⚠️ 这个旋钮**只影响对话**，不动 `AI_TIMEOUT_MS`（认知 / 润色仍按各自的档位走）。
 */
export const AI_DIALOGUE_TIMEOUT_MS: number =
  Math.max(500, Number(process.env.AI_DIALOGUE_TIMEOUT_MS) || 6000);

/**
 * 模型档位（**按 purpose，不按厂商** —— 架构 §24.2）。
 *
 * ⚠️ 当前这不是"路由"：External-only 阶段两个档位都打到同一个 `AI_ENDPOINT`，
 * 只是选不同的 `model` 值。它未来才承担 Local / External 的分流语义（D-046 决策五）。
 * 默认都取 `AI_MODEL`，因此**这里不引入任何新的厂商名**。
 */
const AI_PROFILE_LIGHT: string = process.env.AI_PROFILE_LIGHT ?? AI_MODEL;
const AI_PROFILE_HEAVY: string = process.env.AI_PROFILE_HEAVY ?? AI_MODEL;

/**
 * ★ **T-099：这两个档位是不是"部署方显式定的"**。
 *
 * 为什么需要它：`AI_PROFILE_*` 的默认值就是 `AI_MODEL`（上面那两行），
 * 于是"页面上把**默认模型**改掉"这件事**必须**能带动两个档位 —— 否则用户改了模型、
 * 调用却还用旧模型（"保存成功但没生效"，正是最该避免的那种体验）。
 *
 * 优先级（`game/ai-settings.ts` 的 `resolveProfile()` 是唯一实现）：
 *   `页面单独覆盖该档` > `部署方显式定的该档（本标志）` > `页面覆盖的默认模型` > `env 默认`
 *
 * 用"是否显式设过"当判据，而不是"值是否等于 AI_MODEL" ——
 * 后者在"显式把档位设成与默认模型同名"时会误判（那种情况下部署方的意图应当被尊重）。
 */
export const AI_PROFILE_LIGHT_EXPLICIT: boolean =
  (process.env.AI_PROFILE_LIGHT ?? '') !== '';
export const AI_PROFILE_HEAVY_EXPLICIT: boolean =
  (process.env.AI_PROFILE_HEAVY ?? '') !== '';

/**
 * 把 `a, b, c` 解析成模型名数组：去空白、去空项、**去重且保序**。
 *
 * 去重是必须的：池里写两遍同一个模型，会让"轮询"变成"两次里有一次还是它"，
 * 而 round-robin 的公平性一旦被这种脏数据破坏，表现是"某个模型调用量莫名其妙偏多"，
 * 极难反查。这里一次收干净，路由层只管下标。
 */
function parseModelList(raw: string): readonly string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const v = part.trim();
    if (v !== '' && !out.includes(v)) out.push(v);
  }
  return Object.freeze(out);
}

/**
 * ★ **AI-MODELS：同厂商多模型轮询池**（逗号分隔，例如 `m-a,m-b,m-c`）。
 *
 * 目的只有一个：**省钱**。多个模型轮流用，但**同一个话题必须一直用同一个模型** ——
 * 对端的前缀缓存（prompt cache）是 **per-model** 的，换模型就等于缓存全丢，
 * 省下来的单价会被丢掉的缓存折扣吃掉。轮询与粘性的唯一实现在 `game/ai-router.ts`。
 *
 * 四条口径：
 *  1. **空 = 不轮询**：池空时行为与改动前**逐字节一致**（只用 `AI_MODEL` / 两个档位模型）；
 *  2. **按档分池**：`AI_MODELS` 是轻档池；`AI_MODELS_HEAVY` 留空 ⇒ 沿用 `AI_MODELS`
 *     （只填一个池就能用，两个都空才回落到 `AI_PROFILE_*` 单模型）；
 *  3. **只填模型名**：endpoint / apiKey 仍只有一份（同厂商多模型，不做跨厂商切换）；
 *  4. **顺序就是轮询顺序**，去重保序。
 */
export const AI_MODELS: readonly string[] = parseModelList(process.env.AI_MODELS ?? '');
export const AI_MODELS_HEAVY: readonly string[] = parseModelList(process.env.AI_MODELS_HEAVY ?? '');

/**
 * ★ **AI-MODELS-THINKING：只给"允许思考"的链路用的补充池**（逗号分隔）。
 *
 * ## 为什么会有这一档（2026-11-02 实测逼出来的）
 *
 * `AI_MODELS` 里的模型必须能接受 `AI_REASONING_OFF`（默认 `reasoning_effort=none`）：
 * 仓里 16 条 AI 链路中有 15 条关思考（闲聊 / 对话 / 润色 / 摘要 / 拍卖 / 宗门台词…），
 * 只有 `cognition` 不传该字段（它要真思考才做得出决策）。
 *
 * 实测（对端同一网关）：
 *
 * | 模型 | `reasoning_effort=none` | 复测日期 |
 * |---|---|---|
 * | `deepseek-v4.1-flash` | ~~200，思考 0~~ ⇒ **403 该令牌无权访问** | 11-02 ⇒ 11-06 |
 * | `qwen3.8-flash` | **200，思考 0 token**（现行主池） | 11-06 |
 * | `glm-5.3-flash` | 200不代表关思考：74响应中39条有思考/1366 token；该型号不支持关闭 | 11-07订正 |
 * | `deepseek-v4.1-flash-1017` | ~~400（只认 high/max/low/medium/xhigh）~~ ⇒ **200，思考 0** | 11-02 ⇒ 11-06 |
 *
 * 而 `medium` / `low` **不是**"关思考"：真实任务上 reasoning 直接打满 `max_tokens`，
 * 正文返回空串 —— 比 400 更坏（静默走 `empty_text` 回退，台账上归因极难）。
 *
 * ⚠️ **11-06 订正**：`1017` 已被厂商放开 `none`，严格说现在可以回主池；它仍留在这一档
 * 只是沿用 11-02 定下的分流（AnSen「先这样」），不是仍有技术必要。分池机制本身保留，
 * 以便将来再遇到不接受 `none` 的模型时有个安全落点。
 *
 * ## 四条口径
 *
 * 1. **空 = 不启用**（默认）：`poolOf(..., allowThinking)` 在空时与只有主池**逐字节一致**；
 * 2. **只服务不关思考的链路**：`budget.reasoning === 'off'` 时**永远不取**这一档；
 * 3. **粘性按维度分开**：关思考与允许思考**各有一套绑定**，同一话题不会在两个维度间来回换模型
 *    （否则缓存刚热就被打散）；
 * 4. **顺序就是轮询顺序**，与主池**去重合并**（同一模型写两遍不会出现两次）。
 */
export const AI_MODELS_THINKING: readonly string[] =
  parseModelList(process.env.AI_MODELS_THINKING ?? '');

/** D-NPC-SIM-P6-06-FIX-01: reviewed QA binding only, never a default route or NPC grant.
 * One historical sample is not calibration. No environment override widens these checks. */
export const NPC_SIMULATION_QA_METER_BINDING = Object.freeze({
  model: 'qwen3.8-flash',
  endpoint: 'https://www.dmxapi.cn/v1/chat/completions',
  counterRelativePath: '../../../../tools/npc-simulation/qwen-lw-count.py',
  counterSha256: '8726ba599c4f383a9519a84a96de4b8924a9e3ca4db7e2f697755f9daba0104a',
});

/**
 * ★ **话题粘性的有效期（毫秒）**，默认 6 小时。
 *
 * 为什么要有 TTL：粘性表是**内存**的，绑定的全部意义只是"趁对端缓存还没过期，别换模型"。
 * 超过缓存窗口再粘着没有收益，反而会让"某个模型临时不可用"的话题一直打不通。
 * 下限 60s —— 再短就接近"每次都重新轮询"，粘性失去意义。
 */
export const AI_STICKY_TTL_MS: number =
  Math.max(60_000, Number(process.env.AI_STICKY_TTL_MS) || 6 * 60 * 60 * 1000);

/**
 * ★ **T-099：AI 配置的「env 默认」快照**（部署默认值）。
 *
 * 为什么要有它：AI 的五个关键项（endpoint / apiKey / model / 两个档位）现在**可以在页面上改**
 * （覆盖落在 `world_meta` 的 `ai:config` 键，见 `game/ai-settings.ts`）。
 * 为了让"读 env"只发生一次、且让 `AI_API_KEY` 这个字面量**不扩散到新文件**里
 * （有一条 grep 守卫钉着它的出现范围），这里把默认值收成一个对象：
 * 业务层一律问 `aiSettings()`，不再直接读上面那几个常量。
 *
 * ⚠️ 它是**默认值**，不是当前生效值 —— 当前生效值 = 本对象 ⊕ 页面覆盖。
 * ⚠️ **总开关 `AI_ENABLED` 不在其中**：它是部署开关（D-046 口径"这条链路存不存在"），
 * 页面上只显示、不可改。
 */
export const AI_DEFAULTS: Readonly<{
  endpoint: string;
  apiKey: string;
  model: string;
  profileLight: string;
  profileHeavy: string;
  models: readonly string[];
  modelsHeavy: readonly string[];
  modelsThinking: readonly string[];
}> = Object.freeze({
  endpoint: AI_ENDPOINT,
  apiKey: AI_API_KEY,
  model: AI_MODEL,
  profileLight: AI_PROFILE_LIGHT,
  profileHeavy: AI_PROFILE_HEAVY,
  models: AI_MODELS,
  modelsHeavy: AI_MODELS_HEAVY,
  modelsThinking: AI_MODELS_THINKING
});

/**
 * 世界时钟周期（毫秒）—— M4 / T-024。
 *
 * 一次触发 = **1 个 tick = 1 个时辰**；当前生产玩家动作不推进全服时间。
 * 一个游戏日（12 时辰）默认约现实30分钟；无人在线仍遵守原空服冻结。
 *
 * T-175 当前默认每时辰 **2.5 分钟**，一世界日30分钟（过密推进会让
 * 传闻与李慕白的耐心消耗得快很多，M4 的数值还没按那个节奏校准过）。
 *
 * 可配是为了**可观测**：探针（tools/probe-clock-http.cjs）把它压到 1~2 秒，
 * 就能在几秒内拿到「世界确实在无人在线时也演化」的证据。
 * 下限 200ms —— 再低就变成拿世界演化去打满 event loop 了。
 */
export const WORLD_TICK_MS: number = Math.max(
  200,
  /* ★ T-174b → T-175（AnSen 2026-10-01：「30 分钟左右一天」）：**1 个时辰 = 2.5 分钟**，一世界日 = 30 分钟。
     玩家动作不再推进世界钟之后，世界的节奏全靠这一拍（设计稿 docs/TIME-MODEL-SPEC.md §2.1 / §3.1）。
     理由：NPC 挪窝更稳（跑一圈回来人还在）、李慕白 3 小时才换一处；嫌静可以用环境变量调快，不改代码。 */
  Number(process.env.WORLD_TICK_MS) || 150 * 1000
);

/**
 * CORS 白名单（RC-04）。
 * 逗号分隔；留空时**开发期放开、生产期一律拒绝**（见 app.ts 的策略）。
 * 之前的实现是无条件反射 `req.headers.origin`，等于对任何站点开放。
 */
export const CORS_ORIGINS: string[] = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** 是否生产环境。生产下 CORS 必须有显式白名单，不接受"默认放开"。 */
export const IS_PROD: boolean = process.env.NODE_ENV === 'production';

/**
 * 运维令牌（默认空 = 管理端点整体关闭）。
 * 目前只用于 `POST /admin/reset-world`，让验收探针能从一个**确定的世界状态**开始。
 * 留空时该端点返回 403 —— 宁可不给，也不要默认开一个能重置世界的口子。
 */
export const ADMIN_TOKEN: string = process.env.ADMIN_TOKEN ?? '';

/**
 * 领域日志开关（P4 / 真人试玩第二轮）。默认**开**（开发/测试/试玩都要可诊断），
 * `DOMAIN_LOG=0` 关闭。只影响 `game/domain-log.ts` 的单行 JSON 日志，
 * 不涉及任何敏感值（见该文件头的安全清单）。
 */
export const DOMAIN_LOG_OFF: boolean = process.env.DOMAIN_LOG === '0';

/**
 * 世界是否**自己长出「生面孔」**（transient 随机路人）—— M5-B / T-048。
 *
 * 默认**关闭**，而且是刻意的（D-055 决策二）：
 *
 * 1. `tools/parity-check.ts` 把整个 `w.npc` 喂进哈希。只要生成默认开着，
 *    parity 立刻 DIFF —— 而那是**真的变了**，不是哈希无谓漂移；
 *    于是"本次改动行为零变化"这句话会当场失去字节级证据。
 * 2. `newWorld()` 也**不预置**这个开关（`WorldState.npcSpawn` 可选），
 *    所以域层与探针路径拿到的是"原样"的世界。
 * 3. 自动人口刷新本身是**产品参数**（多久一个、什么节奏），T-048 只交付
 *    "生成能力 + 唯一调用点 + 配额接线"；开与不开由部署方在这里决定。
 *
 * 开启姿势：`NPC_SPAWN=1`（真进程验收探针 `tools/probe-t048-spawn.cjs` 就是这么开的）。
 */
export const NPC_SPAWN_ENABLED: boolean = process.env.NPC_SPAWN !== '0';

/**
 * 世界是否跑**周期性「世界演化」规则**（势力 / 地区状态）—— M5-D / T-056。
 *
 * 默认**关闭**，理由与 `NPC_SPAWN_ENABLED` **逐字相同**（见上），不是偷懒：
 *
 * 1. `tools/parity-check.ts` 把 `performAction` 的**返回事件**整个喂进哈希，
 *    而演化会在世界日边界上产出权威事件 ⇒ 默认开着，"本次改动行为零变化"
 *    这句话会当场失去字节级证据（而且那是**真的**变了，不是哈希无谓漂移）；
 * 2. 域层与探针路径拿到的是"原样"的世界（`newWorld()` 不预置这个开关）；
 * 3. 演化的**节奏**（一个世界日一次）与**定量表**是产品参数 ——
 *    T-056 交付的是"周期生产者 + 规则闭环 + 状态真的影响后续规则"，
 *    开与不开由部署方在这里决定（同一个 `NPC_SPAWN` 的口径）。
 *
 * 开启姿势：`WORLD_EVOLUTION=1`。
 * ⚠️ 关着时 `tickWorldEvolution` 是**纯 no-op**：不改世界、不产事件、连状态都不建，
 * 所以关与开之间**没有**"半开"的中间态。
 */
export const WORLD_EVOLUTION_ENABLED: boolean = process.env.WORLD_EVOLUTION !== '0';

/**
 * SITUATION-v2：局势层（势力关系日级结算 + 云集坊市府衙告示）。依据 docs/world-situation/PLAN.md。
 *
 * 默认**关闭**，理由同 `WORLD_EVOLUTION`：开着会在世界日边界上多出权威事件，影响 parity 探针路径；
 * 开关由部署方决定，不落库、`newWorld()` 不预置。关着时 `tickSituation` 是纯 no-op（连状态对象都不建）。
 * 与 `WORLD_EVOLUTION` 独立，但建议同开：关系的推力读的是演化会改写的世界变量。
 * 开启姿势：`SITUATION=1`。
 */
export const SITUATION_ENABLED: boolean = process.env.SITUATION !== '0';

/**
 * ★ T-179 / D-198：**NPC 机缘**（极少数 NPC 因机缘修为 +1）。**默认开**，`NPC_FORTUNE=0` 关。
 * 与 `WORLD_EVOLUTION` 默认关的理由不同：这条规则只在装配层注入 `WorldState.npcFortune` 时才跑，
 * parity 探针走 `newWorld()`（不注入）⇒ 零影响；而它是 AnSen 点名要的「世界在变」的一部分，不是可选观赏参数。
 */
export const NPC_FORTUNE_ENABLED: boolean = process.env.NPC_FORTUNE !== '0';

/**
 * ★ T-191 / D-207 / D-210：**机缘自述走 AI**（普通 NPC 撞上机缘后，讲他自己那一桩；每桩机缘一生至多一次调用）。
 * **默认开**，`FORTUNE_TALE=0` 关（关了 ⇒ 他照旧讲，只是规则台词）。AI 本身关着时它自然不生效。
 */
export const FORTUNE_TALE_ENABLED: boolean = process.env.FORTUNE_TALE !== '0';
/** 机缘自述的超时（毫秒）。缺省 6s；等不到就上规则台词 */
export const AI_FORTUNE_TALE_TIMEOUT_MS: number = Math.max(200, Number(process.env.AI_FORTUNE_TALE_TIMEOUT_MS) || 6000);

/**
 * ★ T-181 / D-200：**NPC 近况线**（按现实日推进，空服期间的日子在有人回来时补结，最多补 3 天）。
 * **默认开**，`NPC_LIFE=0` 关。测试入口（`tests/run.ts`）默认关 —— 它按真实日期换日，
 * 全套测试跨过零点会多出事件；定向测试用 `runtime.setNpcLifeClock` 注入假时钟。
 */
export const NPC_LIFE_ENABLED: boolean = process.env.NPC_LIFE !== '0';

/**
 * ★ 永不枯竭的 NPC 随机生活引擎（规则为骨，零 LLM 也能持续推进日常小事、双人偶遇与活跃态）。
 * 默认开，`NPC_RANDOM_LIFE=0` 关；仅由装配层注入 `WorldState.npcRandomLife`，不落库、`newWorld()` 不预置。
 */
export const NPC_RANDOM_LIFE_ENABLED: boolean = process.env.NPC_RANDOM_LIFE !== '0';

/**
 * ★ 模块化活世界 NPC 插件生态总开关（动态活人平权、自主意图执行器、情绪目标、大势迁徙、
 * 生死新陈代谢、轻量实体账本、挚交宿敌主动因果与事件驱动续信）。
 * 默认开，`LIVING_NPC_ECOSYSTEM=0` 一键关闭；子插件开关见 `shared/world-modules.ts`。
 */
export const LIVING_NPC_ECOSYSTEM_ENABLED: boolean = process.env.LIVING_NPC_ECOSYSTEM !== '0';

/**
 * ★ T-193 / D-210：**NPC 作息**（子、丑、寅三个时辰睡下；按世界时辰，不按真实时间）。**默认开**，`NPC_SCHEDULE=0` 关。
 * 只在装配层注入 `WorldState.npcSchedule` 时生效 ⇒ parity 探针与纯领域测试零影响。
 */
export const NPC_SCHEDULE_ENABLED: boolean = process.env.NPC_SCHEDULE !== '0';

/**
 * ★ T-183 / D-202：**玩家侧真实时间的加速倍数 —— 只给隔离测试环境用**（AnSen 2026-10-02：「测试环境加一个加速开关」）。
 *
 * 设成 N（1 ~ 1000）⇒ 只算在玩家自己身上的四种真实时间等待都缩短 N 倍：
 * 精力自然回复（30 秒 / 点）· 歇息回精力的冷却（60 秒）· 赶路每格（5 秒）· 两次奇遇的最短间隔（10 分钟）。
 * **不管**：世界钟（它有自己的 `WORLD_TICK_MS`）、近况线 / 认人 /「你不在时」（那些按日历算，缩了语义就错了）。
 *
 * 缺省 / 非法值 ⇒ **1**（与改动前逐字节相同）。部署的 `.env` **不许**设它；设了服务启动时会打一行醒目的警告。
 * 存在理由：第一章真浏览器探针在 T-174 的精力模型下，一局要一个多小时（T-183 实测），三局 + 双人局跑不动。
 */
export const PLAYER_TIME_SCALE: number = ((): number => {
  const n = Number(process.env.PLAYER_TIME_SCALE);
  return Number.isFinite(n) && n >= 1 ? Math.min(1000, n) : 1;
})();

/**
 * ★ **M5-E / T-059：认知节流的两个参数**（架构 §16.2「节流」）。
 *
 * 域层**不读 env**（`domain/cognition.ts` 只认注入进来的 `CognitionLimits`），
 * 所以这两个值在这里读、由装配层（M5-E 的 T-062 runner）传进去。
 * 默认值与架构 §16.2 的原文**逐字一致**：全局每世界日 60 次、同 NPC 最小间隔 6 刻。
 *
 * ⚠️ 它们**当前没有生产调用方**（T-059 是纯新增模块，未接线时零影响）——
 * 接线归 T-062（异步 Cognition 框架）。这不是"空壳"：T-059 的节流实现与定向测试
 * 已经全部就位，这两个常量是它**唯一的部署旋钮**。
 */
export const AI_DAILY_CALL_CAP: number = Math.max(0, Number(process.env.AI_DAILY_CALL_CAP) || 60);
export const COGNITION_MIN_GAP_TICKS: number = Math.max(0, Number(process.env.COGNITION_MIN_GAP_TICKS) || 6);

/**
 * ★ **M5-G / T-070：估算成本用的定价表 —— 刻意"没有默认价格"**。
 *
 * ## 为什么不把价格写进代码
 *
 * 价格是**外部事实**，会变。写进源码的那一天就开始失真，而且失真得很安静：
 * 统计照常出数，只是数不对。所以本项是**显式可更新配置**：
 *
 * ```
 * AI_PRICE_TABLE={"<model>":{"inputPerM":<每百万 input token 单价>,"outputPerM":<每百万 output token 单价>}}
 * ```
 *
 * 价格按 **model 名**索引（与 `ai_usage.model` 同一个值 —— 那是 provider 实际用的模型）。
 *
 * ## 三条纪律
 *
 * 1. **没配 ⇒ 不猜**：`estimatedCost` 为 `null`（= `cost_unknown`），而不是 0。
 *    把"不知道"记成 0 会**低估真实成本**（用户 §9 明令）。
 * 2. **价格只用于估算**：它是 `estimated_cost`，**不是** Provider 的最终账单。
 * 3. **不带任何厂商名**：仓库里不出现"某厂某型号多少钱"这种会被时间打脸的常量。
 *
 * 解析失败（不是合法 JSON / 字段不是数）一律**退化成空表**（= 不猜），绝不抛异常 ——
 * 配置错误不能让服务起不来，只能让成本变成"不知道"。
 *
 * 来源 / 版本 / 生效日由下面两项**如实登记**（写进 `GET /admin/ai-stats` 的回显里），
 * 于是"这个数是怎么算出来的"永远可追溯。
 */
function parsePriceTable(raw: string): Record<string, { inputPerM: number; outputPerM: number }> {
  const out: Record<string, { inputPerM: number; outputPerM: number }> = {};
  if (!raw) return out;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  for (const [model, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!model || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const e = v as Record<string, unknown>;
    const i = Number(e['inputPerM']);
    const o = Number(e['outputPerM']);
    if (!Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0) continue;
    out[model] = { inputPerM: i, outputPerM: o };
  }
  return out;
}

export const AI_PRICE_TABLE: Record<string, { inputPerM: number; outputPerM: number }> =
  { ...AI_PLANNING_PRICES, ...parsePriceTable(process.env.AI_PRICE_TABLE ?? '') };
/** C2-74 excludes planning defaults from observed-cost reports. Metadata is checked by the admin route. */
export const AI_OBSERVATION_PRICE_TABLE = parsePriceTable(process.env.AI_PRICE_TABLE ?? '');
/** 价格来源（例：`官网 pricing 页`）；空 = 未登记 */
export const AI_PRICE_SOURCE: string = process.env.AI_PRICE_SOURCE ?? '';
/** 价格的生效日期（例：`2026-09-23`）；空 = 未登记。**不是**抓取时间，是价格本身的生效日 */
export const AI_PRICE_AS_OF: string = process.env.AI_PRICE_AS_OF ?? '';

/**
 * ★ **T-087：Ambient Chat 的三个旋钮**（普通 NPC 的轻量闲聊）。
 *
 * ## `AMBIENT_CHAT_ENABLED` —— 为什么**默认开**
 *
 * 与 `NPC_SPAWN` / `WORLD_EVOLUTION` 默认关的理由不同（那两个默认开会让 parity 当场 DIFF），
 * 这一条的 parity 风险是**零**，而且原因在结构里：
 *
 *   · 领域层那条分支的判据是**注入的布尔** `GameState.ambientChat`；
 *   · 注入只发生在 `runAction` 的 `talk` 分支，且要求 `isAiEnabled()`；
 *   · `tools/parity-check.ts` 走的是 `performAction`（**根本不注入**），
 *     而测试环境 `AI_ENABLED` 恒为 0 ⇒ 这个布尔永远 `undefined` ⇒ `talk` 逐字节不变。
 *
 * 所以它默认开是正确的：关掉它需要 `AMBIENT_CHAT=0`（与 `DOMAIN_LOG=0` 同一种写法）。
 *
 * ## `AI_AMBIENT_TIMEOUT_MS` —— 为什么比 T-081 的 6s 还短
 *
 * 闲聊是**最可弃**的一条：等不到就让规则台词顶上，玩家几乎无感。
 * 实测（2026-09-24，关思考后）单次 1.15s，4s 已是 p95 的宽裕上界。
 *
 * ## `AI_REASONING_OFF` —— **字段名是配置，不是硬编码**
 *
 * 写法 `键=值`（值会被 JSON 解析，解析不了就当字符串）。默认 `reasoning_effort=none`。
 * 为什么可配：`ai-provider.ts` 是**与对端之间的 wire 契约**，且仓库有一条
 * "业务代码不得出现厂商名"的 grep 守卫 —— 把某个厂商专有的参数名写死进源码，
 * 正是那条守卫要防的形状。换对端时改**这一个环境变量**即可，代码不动。
 *
 * ⚠️ 它**只在 `budget.reasoning === 'off'` 时**被发出（今天是 Ambient Chat 一条路径）。
 * 其余四条链路（润色 / 认知 / 自由应答 / 结构化）的请求体**逐字节不变**。
 */
export const AMBIENT_CHAT_ENABLED: boolean = process.env.AMBIENT_CHAT !== '0';
export const AI_AMBIENT_TIMEOUT_MS: number =
  Math.max(500, Number(process.env.AI_AMBIENT_TIMEOUT_MS) || 4000);

/**
 * ★ **SOC（T-154~T-158）：社会场景对白这一条路自己的超时**（毫秒）。
 *
 * 与 Ambient 同档（都关思考、都产出短句），但多一点点余量：它一次要出 2~4 句
 * （产出量略大），而 5s 仍远在关思考后的 p95 之外。默认 5000。
 *
 * ⚠️ **部署闸门沿用 `AMBIENT_CHAT`**（不新增 env）：关掉闲聊的部署方，
 * 也不想要"NPC 之间"的闲聊 —— 名单与闸门是同一份。
 */
export const AI_SCENE_TIMEOUT_MS: number =
  Math.max(500, Number(process.env.AI_SCENE_TIMEOUT_MS) || 5000);

/**
 * ★ **M7-07：AI 支线（`AI_SIDEQUEST`）**。
 *
 * ## 为什么它**默认关**（与 `AMBIENT_CHAT` 的"默认开"正好相反）
 *
 * 两条链路的**风险面**不一样：
 *
 * | | Ambient Chat | AI 支线 |
 * |---|---|---|
 * | 它写什么 | 一句闲聊（**展示通道**） | 一条任务（**写 `player.flags.questLog`**） |
 * | 最坏的坏法 | 说了句怪话 | 任务簿里多出一条不该存在的委托 |
 * | 能否回滚 | 不用回滚（不是真值） | 要玩家自己删，或等它过期 |
 *
 * ⇒ 一条**会写玩家状态**的 AI 链路，默认必须是关的（规格 §8.4 也是这么写的）。
 * 开启姿势：`AI_SIDEQUEST=1`（与 `AI_ENABLED` 同一种写法：**显式 `1` 才算开**）。
 *
 * ⚠️ 与 `AMBIENT_CHAT` 的 `=0` 写法**刻意不同**：那个是"默认开、给一条硬闸"，
 * 这个是"默认关、给一条显式闸"。两者要的语义不一样，写法就不该统一。
 *
 * ## 关闭时的行为
 *
 * `dispatch()` 第一行返回、`takeReady()` 恒 `null` ⇒ 同步路径走的还是**既有规则模板**
 * ⇒ 与"这条链路不存在"**逐字节一致**（parity / determinism 结构性不变）。
 */
export const AI_SIDEQUEST: boolean = process.env.AI_SIDEQUEST === '1';
export const AI_SIDEQUEST_TIMEOUT_MS: number =
  Math.max(500, Number(process.env.AI_SIDEQUEST_TIMEOUT_MS) || 6000);

function parseReasoningOff(raw: string): { key: string; value: unknown } {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(raw.trim());
  if (!m) return { key: 'reasoning_effort', value: 'none' };
  const raw2 = m[2]!.trim();
  let value: unknown = raw2;
  try { value = JSON.parse(raw2); } catch { /* 不是 JSON ⇒ 就当字符串（`none` / `disabled` 都是合法值） */ }
  return { key: m[1]!, value };
}

/** 关闭思考时附加的那个字段（键 + 值）。默认 `reasoning_effort=none`。 */
export const AI_REASONING_OFF: { key: string; value: unknown } =
  parseReasoningOff(process.env.AI_REASONING_OFF ?? 'reasoning_effort=none');

/** D-NPC-MODEL-REPAIR-05: exact model IDs explicitly allowed to use minimum thinking.
 * Empty by default. These models use reasoning_effort=low on ordinary Chat Completions;
 * strict no-thinking adjudication/LW admission refuses them. Low does not mean off. */
export const AI_REASONING_LOW_MODELS: readonly string[] =
  parseModelList(process.env.AI_REASONING_LOW_MODELS ?? '');

/** 读一个**非负整数**环境变量：未设 / 空串 / 非法 / 负数 ⇒ 默认值（`0` 是合法值）。 */
function nonNegativeIntEnv(name: string, dflt: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return dflt;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : dflt;
}

/**
 * ★ **World Idle Freeze**（Friends Alpha 运营规则，2026-09-24）：无人在线时暂停世界。
 *
 * 要解决的问题**不是玩法**：3~10 人的共享世界若 24 小时空转，一晚就会自己跑掉
 * 几十个时辰、大量 NPC 行动 / 事件 / AI 调用 —— 而没有一个玩家看见过。
 *
 * ## `WORLD_IDLE_FREEZE_ENABLED` —— 默认**开**
 *
 * 与 `AMBIENT_CHAT` / `DOMAIN_LOG` 同一种写法（`=0` 关，其余都算开），
 * 于是既有部署（`.env` 里没有这个键）自动获得该行为，而"我不想要这条运营规则"
 * 有一条硬闸。规格里写的开启姿势 `WORLD_IDLE_FREEZE_ENABLED=1` 也算开。
 *
 * ## `WORLD_IDLE_FREEZE_GRACE_MS` —— 为什么默认 **180000（3 分钟）**
 *
 * 在线判定本身有一条 **90 秒心跳窗口**（`player-repo.STALE_MS`），所以"页面刷新 /
 * 短暂断网 / 切后台"这些临时掉线本来就不会立刻被判离线；3 分钟留的是**第二层**
 * 缓冲，专治"我切个标签页回来看一眼"这种抖动（否则世界会 freeze→resume 反复）。
 * 上限不设：部署方可以按需要更长。下限只保护"0"这个合法值（= 立刻冻结）。
 */
export const WORLD_IDLE_FREEZE_ENABLED: boolean =
  process.env.WORLD_IDLE_FREEZE_ENABLED === undefined
    ? false
    : process.env.WORLD_IDLE_FREEZE_ENABLED === '1';
export const WORLD_IDLE_FREEZE_GRACE_MS: number =
  nonNegativeIntEnv('WORLD_IDLE_FREEZE_GRACE_MS', 180000);

/**
 * ★ **无操作自动下线**（T-106，用户 2026-09-26）：`IDLE_KICK_MS`，默认 **1800000（30 分钟）**，`0` = 关。
 *
 * 为什么要它：上面的 Idle Freeze 只看"在线人数"，而**开着的页面每 3 秒轮询一次**，
 * 一个忘了关的标签页就能让世界一直跑（测试服实测：10:01 恢复后两个多小时没有冻结）。
 * 这里补一条：多久没有**真操作**（动作 / 说话 / 进入），服务端就把他请下线 ——
 * 之后世界照 Idle Freeze 的口径再过 3 分钟冻结。什么算操作见 `game/idle-kick.ts`。
 */
export const IDLE_KICK_MS: number =
  process.env.IDLE_KICK_ENABLED === '1' ? nonNegativeIntEnv('IDLE_KICK_MS', 30 * 60 * 1000) : 0;
/** 独立项目：背包格容量（按不同堆叠计；满格时奖励转入待领收据）。 */
export const BAG_CAPACITY: number = Math.max(1, nonNegativeIntEnv('BAG_CAPACITY', 200));

/** LW-1 requires both switches and a reviewed roster. Defaults grant no autonomy. */
export const LIVING_WORLD_ENABLED = process.env.LIVING_WORLD_ENABLED === '1';
/** Reviewed Zhao/Wang rule-only exchange; independent of all LLM capabilities. Default ON (`=0` to disable). */
export const NPC_SOCIAL_EXCHANGE_ENABLED = process.env.NPC_SOCIAL_EXCHANGE_ENABLED !== '0';
/** Rule-only daily life foundation (P1B). Default ON (`=0` to disable). */
export const NPC_DAILY_LIFE_ENABLED = process.env.NPC_DAILY_LIFE_ENABLED !== '0';
export const LIVING_WORLD_NEWS_ENABLED = process.env.LIVING_WORLD_NEWS_ENABLED === '1';
/** LW-4 internal receipts only; does not enable the original evolution clock or any AI. */
export const LIVING_WORLD_EVOLUTION_EVIDENCE_ENABLED = process.env.LIVING_WORLD_EVOLUTION_EVIDENCE_ENABLED === '1';
/** LW-5 private drafts; opt-in, no model permission. */
export const LIVING_WORLD_CREATIONS_ENABLED = process.env.LIVING_WORLD_CREATIONS_ENABLED === '1';
export const LIVING_WORLD_PUBLIC_CREATIONS_ENABLED = process.env.LIVING_WORLD_PUBLIC_CREATIONS_ENABLED === '1';
export const LIVING_WORLD_CAUSAL_ENABLED = process.env.LIVING_WORLD_CAUSAL_ENABLED === '1';
export const LIVING_WORLD_NPCS = (process.env.LIVING_WORLD_NPCS ?? '').split(',').map(s => s.trim()).filter(Boolean);
export const LIVING_WORLD_TIER1_REVIEWED = process.env.LIVING_WORLD_TIER1_REVIEWED === '1';

/** LW-7 independent worlds; production stays off unless explicitly enabled. */
export const LIVING_WORLD_INSTANCES_ENABLED = process.env.LIVING_WORLD_INSTANCES_ENABLED === '1';

/** G4 staged feature, explicitly enabled only in an authorized host. */
export const CH3_SCHOOL_ENABLED=process.env.CH3_SCHOOL_ENABLED==='1';
/** Independent reviewed mentor movement; guidance permission never enables this. */
export const CH3_MENTOR_LIFE_ENABLED=process.env.CH3_MENTOR_LIFE_ENABLED==='1';

/** G5 public reception, opt-in. No tier1 AI capability. */
export const CH3_TOURNAMENT_ENABLED = process.env.CH3_TOURNAMENT_ENABLED === '1';
export const CH3_CLINIC_ENABLED = process.env.CH3_CLINIC_ENABLED === '1';
/** CH3-GOLDEN-CORE-01：金丹期总开关（默认关；关闭时金丹境界、烬灯原、结丹雷劫对所有玩家等同不存在） */
export const CH3_GOLDEN_ENABLED = process.env.CH3_GOLDEN_ENABLED === '1';
/** CH3-SPAR-01：切磋（同门 / 长老，含压境）总开关，默认关 */
export const CH3_SPAR_ENABLED = process.env.CH3_SPAR_ENABLED === '1';

/** G7 causal chain integration: independent default OFF, also requires G5. */
export const CH3_CAUSAL_ENABLED=process.env.CH3_CAUSAL_ENABLED==='1';

export const P0_PLEDGE_ENABLED = process.env.P0_PLEDGE_ENABLED === '1';

/** EXP-SECT-01：新增宗门（SectConfig.expansion）的入宗与办理开关，默认关；关闭只禁新准入 / 新结算，已有宗籍、账目、地点与路径照旧。 */
export const LGE_SECT_EXPANSION_ENABLED = process.env.LGE_SECT_EXPANSION === '1';

/** Red-edge batch 1: forge inputs, arena contributions and board publisher outcomes. Default OFF. */
export const RED_EDGE_FIX_ENABLED = process.env.RED_EDGE_FIX_ENABLED === '1';
/** Red-edge batch two: 组队好感门禁默认开启（设为 0 可关闭）；其余两项维持默认关闭。 */
export const RED_EDGE_PARTY_RELATION_ENABLED = process.env.RED_EDGE_PARTY_RELATION_ENABLED !== '0';
export const RED_EDGE_CUSTOMER_PRICE_ENABLED = process.env.RED_EDGE_CUSTOMER_PRICE_ENABLED === '1';
export const RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED = process.env.RED_EDGE_INCIDENT_CONTRIBUTION_ENABLED === '1';
