import {SECT_VOICE_LIMITS} from '../domain/data/sect-voice-settings.ts';
import {SECTS} from '../domain/data/sects.ts';
import {sectVoiceReviewed} from '../domain/sect-voice-policy.ts';
import { scrubDeep, scrubInvisible } from '../shared/text-scrub.ts';
/**
 * AI Gateway —— 五种用途的**唯一入口**（M5-A / T-038）。
 *
 * ## 它守的三条边界（D-046）
 *
 * 1. **供应商无感**：业务代码不得出现任何具体模型厂商名的分支
 *    （有 grep 守卫扫全仓，见 `tests/ai-gateway.test.ts`）。
 *    供应商差异只允许存在于 `game/ai-provider.ts`（传输层）之内。
 * 2. **部署形态无感**：业务层不感知当前是 External API、未来的 Local Worker 还是别的 API。
 *    `AiResult.provider` **只用于记账与归因**，不得成为业务分支条件。
 * 3. **kind 严格白名单**：不在 `AI_KINDS` 里的用途一律**不发请求**。
 *    新增 kind 必须**显式登记**到 `AI_KINDS`（并给它写一条规则/用途说明）。
 *
 * ## 当前形态：External API only
 *
 * `game/ai-provider.ts` 的 `ExternalProvider` 是本期唯一实现（D-046 决策一）。
 * 本文件只为未来的 `LocalWorkerProvider` **留接口位**，本轮零 Local Worker 代码。
 *
 * ## ★ 结构化输出不是 Domain 数据（用户明列的硬约束）
 *
 * `AiResult.json` 的类型是 **`unknown`**，而且**只能**经 `takeStructured()` +
 * 调用方自己的 schema Validator 才能变成领域数据。
 * 即：**Provider 输出 ≠ 已生效的事实**。这条在 M5-E（`NpcIntent`）与
 * M5-F（`QuestProposal`）里由各自的 Validator 兑现（架构 §18.2 / §20）。
 *
 * ## 失败纪律
 *
 * - `requestAi()` **永不抛异常**（超时、网络错、Provider 抛错都收敛成 `ok:false`）。
 * - **超时不重试**，网络类错误最多重试 `AI_MAX_RETRIES` 次。
 * - **usage 写入失败绝不影响调用结果**（try/catch 包住 sink）。
 */
import { AI_ENABLED, AI_FALLBACK_MODEL, AI_MAX_BACKGROUND_IN_FLIGHT, AI_MAX_REMOTE_IN_FLIGHT, AI_MAX_RETRIES, AI_TIMEOUT_MS } from '../shared/config.ts';
import { createHash } from 'node:crypto';
import { currentRid } from './request-context.ts';
import { slotOfKind, isStructuredKind } from './ai-slots.ts';
import { kindOfView, type AgentView } from '../domain/ai-view.ts';
import type { LwResult, LwReservation } from '../domain/living-world/contracts.ts';
import { LivingWorldBudgetError } from './ai-budget.ts';
import { lifeDayOf } from '../domain/npc-life.ts';
import { reviewedChatAdjudicationNpc } from '../domain/data/npc-chat-adjudication.ts';
import { NPC_CHAT_ADJUDICATION_ENABLED, NPC_CHAT_ADJUDICATION_USAGE_POLICY,
  CHAT_ADJUDICATION_INPUT_TOLERANCE, chatAdjudicationInputMatches } from '../shared/npc-chat-adjudication-config.ts';
import { randomUUID } from 'node:crypto';
import { domainLog } from './domain-log.ts';
import {
  AI_CALL_LIMITS, AI_PERSONAL_DAY_LIMIT, AI_SHARED_DAY_LIMIT, AI_SHARED_POLISH_LIMIT, POLISH_SUBTEMPLATES,
  CHAT_ADJUDICATION_LIMITS,
  type AiAccounting, type AiBudgetDeps, type AiBudgetReservation
} from './ai-budget.ts';

/* ================= kind 白名单 ================= */

/**
 * 允许的 AI 用途。**新增 kind 必须改这里**（这是刻意的摩擦：
 * 每一个 kind 都对应一份预算与一条降级路径，不该被随手加出来）。
 */
export const AI_KINDS = [
  'npc_dialogue',    // NPC 对话润色（M5-A / T-041）
  'memory_summary',  // 记忆摘要（M5-C）
  'quest_proposal',  // 任务提案（M5-F）
  'cognition',       // 核心 NPC 认知（M5-E）
  'event_polish',    // 事件叙述润色（M5-A / T-041）
  'npc_mentor_guidance', // Explicit active tier2 teacher, finite advice selection; no grants.
  'npc_reply',       // ★ NPC 自由应答（M5-F / T-081）—— "回答"而不是"润色"
  /*
   * ★ **普通 NPC 的轻量闲聊**（T-087）—— 与 `npc_reply` 刻意并列而不合并：
   * 认领判据（显式名单 vs tier2）、上界（2 轮 vs 4 轮）、时限（4s vs 6s）、
   * 以及"关不关 thinking"**四项都不同**。一个 kind 对应一份预算与一条降级路径 ——
   * 这正是本白名单刻意有摩擦的理由（见本文件头 §3）。
   */
  'npc_ambient_chat',
  /*
   * ★ **SOC / T-157：NPC ↔ NPC 的社会场景对白**（2~4 句）。
   *
   * 与 `npc_ambient_chat` 刻意并列而不合并：**那一句是"对玩家说"的**，
   * 这里是一段**两个 NPC 之间**的对话（多人、多句、结构化输出）——
   * system 指令、输出形状（JSON lines）、speaker 约束三样都不同。
   * "一个 kind = 一份预算 + 一条降级路径"是白名单刻意有摩擦的理由（见文件头 §3）。
   */
  'social_scene',
  /*
   * ★ **T-191 / D-207 / D-210：机缘自述** —— 普通 NPC 撞上机缘后，讲他自己的那一桩（铁律 8 的第二个显式例外）。
   * 与 `npc_ambient_chat` 并列而不合并：认领判据（撞上机缘 vs 显式名单）、上界（**每桩机缘一生至多一次** vs 每轮）、
   * 输出（第一人称讲一件已发生的事 vs 接一句闲聊）三项都不同。
   */
  'npc_fortune_tale',
  'sect_facility_voice', // D-263①: two reviewed facility roles, dedicated personal budget.
  'sect_deed_retell_voice', // D-263②/C2-48c: reviewed deed-retell speakers, shared pool, closed candidates only.
  'sect_task_voice', // D-263: explicit four-scene wording, never structure selection.
  'sect_proactive_voice', // D-263③: protected rule-owned opening, closed wording candidates only.
  'sect_rumor_reason', // C2-45: rule-owned public rumor wording, no NPC autonomy.
  'auction_voice', // D-322: rule-owned auction scene line; AI may only rephrase, never decide.
  'auction_bid_decision', // D-323: choose one index from rule-owned legal bid options; never returns money.
  'npc_chat_adjudication', // D-NPC-LIFE-09: reviewed closed question selection; rule reply only.
  'npc_life_ai_arc', // D-NPC-LIFE-AI-01: background life-arc draft; rule validator decides, never numbers/items/rewards.
  'playtest_agent', // T-139: isolated browser player tooling, never NPC autonomy.
  /* 独立项目新增：受限 JSON 随机奇遇提案 + 规则结算后的结果演绎 */
  'free_encounter_proposal',
  'free_encounter_result',
  /* 独立项目新增：托管日常自主念头（候选择行）+ 途中手记（行旅微叙事） */
  'host_daily_intent',
  'host_travel_note',
  /* 独立项目新增：动态落户 NPC 人设深化（外貌/口吻/身世/执念受限 JSON） */
  'npc_persona_seed',
  /* 独立项目新增：人物先天命格与后天历练词条执笔（词条名/批注/伏笔受限 JSON） */
  'player_trait_forge',
  /* 独立项目新增：小镇周期风貌与坊间流言执笔（全服按周期共享受限 JSON） */
  'town_gazette',
  /* 独立项目新增：核心宗门动态风波 + 江湖随机中小宗门 + 隐世家族执笔（全服共享受限 JSON） */
  'sect_affair_gen',
  'dynamic_sect_forge',
  'hidden_clan_forge',
  /* 独立项目新增：阶段六固定主干外围动态地界锻造（受限 JSON） */
  'dynamic_place_forge',
  /* 独立项目新增：活世界 NPC 事件文案 AI 润色（动态续信 / 纠纷调停 / 寿终衣钵 / 挚交宿敌台词，受限 JSON） */
  'living_npc_voice'
] as const;
export type AiKind = (typeof AI_KINDS)[number];

/**
 * kind → **中文标签**（只给管理面用：`/admin/ai` 的「用量（按用途）」那一张表）。
 *
 * 与 `AI_KEY_LABELS`（`game/ai-settings.ts`）同一条口径：标签是**展示用**的，
 * 不参与任何判定，也**不进请求体**（wire 里只有 `purpose` / `kind`）。
 *
 * ⚠️ 它必须**恰好覆盖** `AI_KINDS` —— 少一个，页面会把英文键直接显示给运维看
 * （"cognition 花了 12 万 token"），而这种坏法不会有任何报错；多一个则是没人读的死标签。
 * 两侧由 `tests/ai-config.test.ts` 的 F④ 逐键比对钉住。
 */
export const AI_KIND_LABELS: Readonly<Record<AiKind, string>> = Object.freeze({
  npc_dialogue: 'NPC 台词润色',
  memory_summary: '记忆摘要',
  quest_proposal: 'AI 支线（委托）',
  cognition: 'NPC 决策（世界演化）',
  event_polish: '事件叙述润色',
  npc_mentor_guidance:'师傅修行指导',
  npc_reply: '自由对话（重要 NPC）',
  npc_ambient_chat: '闲谈（普通 NPC）',
  social_scene: 'NPC 之间（社会场景）',
  npc_fortune_tale: '机缘自述（普通 NPC）',
  sect_task_voice: '宗门任务职责措辞',
  sect_facility_voice:'宗门设施职责措辞',
  sect_deed_retell_voice:'同门事迹转述措辞',
  sect_proactive_voice: '同门主动开场措辞',
  sect_rumor_reason: '宗门风声事由措辞',
  auction_voice: '坊市拍卖台词措辞',
  auction_bid_decision: '坊市 NPC 竞价选择',
  npc_chat_adjudication: 'NPC 问话闭集补判',
  npc_life_ai_arc: 'NPC 生活自动续写',
  playtest_agent: '隔离试玩玩家',
  free_encounter_proposal: '随机奇遇提案（受限 JSON）',
  free_encounter_result: '奇遇结果演绎（事实续写）',
  host_daily_intent: '托管日常念头（候选择行）',
  host_travel_note: '托管途中手记（行旅微叙事）',
  npc_persona_seed: '动态人物落户人设（受限 JSON）',
  player_trait_forge: '人物命格与历练词条（受限 JSON）',
  town_gazette: '小镇周期风貌志（受限 JSON）',
  sect_affair_gen: '核心宗门周期风波（受限 JSON）',
  dynamic_sect_forge: '江湖随机小宗门执笔（受限 JSON）',
  hidden_clan_forge: '隐世家族底蕴执笔（受限 JSON）',
  dynamic_place_forge: '随机任务动态地界锻造（受限 JSON）',
  living_npc_voice: '活世界 NPC 叙事润色（受限 JSON）'
});

/**
 * ★ **T-231 / D-254：AI 任务兜底登记表** —— kind → 失败 / 超时 / 关闭时走的**确定性规则兜底**（含落点模块 / 函数）。
 *
 * 文件头 §3 说"一个 kind = 一份预算 + 一条降级路径"；这张表把"降级路径"从口头约定变成**必须登记的条目**：
 * 新增 kind 而不在这里写一行，`tests/t231-ai-fallbacks.test.ts` 当场变红（判定见 `missingFallbacks`）。
 *
 * 只是**说明**，不参与任何运行期判定，也不进请求体。每一条都对着代码核实过（T-231 施工时 grep 各 runner）。
 */
export const AI_FALLBACKS: Readonly<Record<AiKind, string>> = Object.freeze({
  npc_chat_adjudication: '`npc-chat-adjudication#runWithNpcChatAdjudication`：只选已允许事实；关闭/预算/故障/越界/失效返回原规则，不生成事实或执行操作。',
  npc_life_ai_arc: '不生成：`npc-life-ai#validateLifeAiArc` 拒收或关闭/超时/预算耗尽时什么都不写，NPC 照作者内容与规则生活。',
  npc_mentor_guidance:'`ch3-mentor-guidance-runner#generateMentorGuidance`：关闭/超时/预算耗尽/越界选择保留规则建议，不阻断教学或授予。',
  playtest_agent: '只按当前可见按钮选择：`tools/ai-playtest/agent#fallbackDecision`；失败标记fallback，不读内部状态、不终止批次。',
  sect_deed_retell_voice:'保留已提交规则转述：`sect-voice-runner#createSectVoiceDispatcher` 闭集及来源重验失败不写回；30候选，不改变事迹账或任何数值。',
  sect_facility_voice:'保留已提交规则模板：`sect-voice-runner#createSectVoiceDispatcher` 闭集及来源重验失败不写回；30候选，不改变设施或领取。',
  sect_task_voice: '保留四态规则模板（每池30条）：`presenter#polishAll` 专用事实保护失败即不写回，不影响任务结算。',
  sect_proactive_voice: '保留已提交规则开场：`sect-peer-voice#createPeerVoiceDispatcher` 候选与当前邀请回验失败不写回；每池30条，不影响委托。',
  sect_rumor_reason: '保留已提交风声规则文本：`sect-rumor-voice#createSectRumorVoiceDispatcher` 只接同一事由候选，失败不写回，不改变事实与数值。',
  auction_voice: '保留规则模板台词：`auction-voice-runner#polishAuctionVoice` 事实守卫（物品名/数量/金额必须原样）失败即不写回；AI 关闭走 30 条模板，不影响成交与钱物。',
  auction_bid_decision: '保留规则最小合法加价：`auction-bid-ai#requestNpcBidChoice` 只接受 options 序号，越界/超时/关闭一律 pass；AI 关闭时 `placeNpcBid` 走确定性最小加价。',
  npc_dialogue:
    '保留规则台词原文、不写回：`presenter#polishAll` 在 !r.ok / 空文本 / `presenter#guardPolishedText` 判不安全时跳过。',
  memory_summary:
    '规则摘要：`pair-summary#ruleSummaryOf` 每场先以 source=rule 落库（`summary-runner#createSessionSummarySink`）；'
    + 'AI 关闭 / 失败 / 超时 / `summary-runner#validateSummary` 不过闸时保留它，不重试。',
  quest_proposal:
    '同目标规则委托：`sidequest-ai-runner#queueFallback` 排入 `sidequest-context#sideQuestPlanOf` 的规则方案；'
    + '关闭时不请求，走 `quest-runner#publishQuestsForPlayer` 既有模板。',
  cognition:
    '不产出 Intent（`cognition-runner#intentFromCognition` 遇 !ok 返回 null）；'
    + 'NPC 行为照常由规则 tick `npc-move#tickNpcMove` / `npc-action#tickNpcAction` 驱动。',
  event_polish:
    '保留规则叙述原文、不写回：`presenter#polishAll` 在 !r.ok / 空文本 / `presenter#guardPolishedText` 判不安全时跳过。',
  npc_reply:
    '规则台词 req.ruleReply：`dialogue-runner#createDialogueRunner` 在抛错 / !ok / 无视图 / 同组在飞时 emit 兜底，'
    + '并经 `chapter-guard#guardChapterReply` / `dialogue-runner#sanitizeReply` 收口；关闭时 `dialogue-runner#dialogueCovers` 不认领，talk 走规则台词。',
  npc_ambient_chat:
    '规则台词 req.ruleReply：`ambient-runner#createAmbientRunner` 在抛错 / !ok / 无视图 / 同组在飞时 emit 兜底，'
    + '并经 `ambient-context#sanitizeAmbientReply` 收口；关闭时不认领，talk 走规则台词。',
  social_scene:
    '规则对白 req.ruleLines：`social-scene-runner#createSocialSceneRunner` 内 emitFallback 发出 '
    + '`social-scene-runner#materializeSocialScene` 的规则脚本。',
  npc_fortune_tale:
    '规则台词 req.ruleReply：`fortune-tale-runner#createFortuneTaleRunner` 在抛错 / !ok / '
    + '`fortune-tale-context#sanitizeFortuneTale` 不过时以 rule 口径 emit。',
  free_encounter_proposal:
    '不生成提案：`free-encounter#tryCreateFreeEncounter` 在关闭/超时/预算耗尽/校验不过时直接回退原有 21 条固定奇遇池（explore 规则路径）。',
  free_encounter_result:
    '保留规则事实原文：`free-encounter#resolveFreeEncounter` 在 !ok/审核不过时返回已落库的 `rule_text`，绝不改变结算。',
  host_daily_intent:
    '回落规则加权选择：`host-daily-ai#pickDailyHostAction` 在关闭/超时/预算耗尽/非法 JSON/越界候选时直接按规则权重执行合法动作，不中断托管。',
  host_travel_note:
    '跳过途中手记：`host-daily-ai#maybeGenerateTravelNote` 在关闭/超时/预算耗尽或审核不过时静默保留原有规则日志，不改事实。',
  npc_persona_seed:
    '保留规则人设：`encounter-npc-materializer#enrichDynamicNpcDossier` 在关闭/超时/预算耗尽或校验不过时静默保留落户时已提交的确定性规则档案，不改 identity 与 personality。',
  player_trait_forge:
    '保留规则词条：`player-traits-service#enrichTraitWithAi` 在关闭/超时/预算耗尽或校验不过时静默保留规则生成的词条名、批注与伏笔，绝不改动规则数值修正。',
  town_gazette:
    '保留规则镇志：`town-gazette-service#enrichTownGazetteWithAi` 在关闭/超时/预算耗尽或校验不过时静默保留本周期规则生成的风貌与流言，绝不改动时局种子与数值修正。',
  sect_affair_gen:
    '保留规则宗门风波：`dynamic-sects-service#enrichSectAffairWithAi` 在关闭/超时/预算耗尽或校验不过时静默保留本周期规则生成的宗门告示与同门议论，不改风波类型与数值修正。',
  dynamic_sect_forge:
    '保留规则江湖小宗门：`dynamic-sects-service#enrichDynamicSectWithAi` 在关闭/超时/预算耗尽或校验不过时静默保留规则生成的宗门名号、祖训与秘传名，绝不改动流派、倾向与准入境界。',
  hidden_clan_forge:
    '保留规则隐世家族：`hidden-clans-service#enrichHiddenClanWithAi` 在关闭/超时/预算耗尽或校验不过时静默保留规则生成的氏族名号、家主长老名、家规秘闻与家传秘术，绝不改动锚点、发现门禁与数值规则。',
  dynamic_place_forge:
    '保留规则动态地界：`dynamic-map-service#forgeDynamicBranchDraft` 在关闭/超时/预算耗尽或防幻觉/重名校验不过时静默退回确定性规则地名、白描与奇物文案，绝不改动拓扑、门禁与生态规则。',
  living_npc_voice:
    '保留规则模板文案：`living-npc/plugins/living-npc-voice.ts` 在关闭/超时/预算耗尽或防幻觉校验不过时静默保留已落库的规则书信/纠纷/衣钵/挚交宿敌原文，绝不改动任何数值、物品与关系结算。'
});

/**
 * 覆盖判定（纯函数，T-231 测试与定向用例共用）：返回 `kinds` 里**没有登记非空兜底**的项，按 `kinds` 顺序。
 * 刻意接受任意 `kinds` / `table`，好让测试喂一份"多出一个 kind 的白名单副本"证明它会报缺。
 */
export function missingFallbacks(
  kinds: readonly string[],
  table: Readonly<Record<string, string | undefined>>
): string[] {
  return kinds.filter((k) => {
    const v = Object.prototype.hasOwnProperty.call(table, k) ? table[k] : undefined;
    return typeof v !== 'string' || v.trim().length === 0;
  });
}

const KIND_SET: ReadonlySet<string> = new Set<string>(AI_KINDS as readonly string[]);

/** 判断一个 kind 是否已登记（业务层与测试都用它，不另写一份判断） */
export function isAllowedKind(kind: string): boolean {
  return KIND_SET.has(kind);
}

/* ================= 视图（T-042 起来自 domain/ai-view.ts） ================= */

/*
 * 交给 Provider 的上下文**只能是** `AgentView` —— 一个按 kind 分开的**只读判别联合**。
 *
 * T-042 起它住在 `domain/ai-view.ts`（与契约同居，便于"新增 kind 必须显式登记"这条纪律就近生效）。
 * 关键性质（每一条都有守卫，见 `tests/ai-view.test.ts`）：
 *   · 只有原始值 + `Object.freeze` ⇒ **拿不到任何修改世界状态的能力**；
 *   · 不含 `token` / `flags` / Repo / 可变引用；
 *   · 按 kind 分开，**不是**一个"万能大 Context"；
 *   · 运行期还会校验 `view.kind === req.kind`，串台发不出去。
 */
export type {
  AgentView, CognitionView, DialogueView, NarrativeView, NpcView, PlayerView
} from '../domain/ai-view.ts';
export { kindOfView } from '../domain/ai-view.ts';

/* ================= 契约 ================= */

/** 未来 Local / External 的分流标签。当前 Provider **忽略**它（D-046 决策四） */
export type AiRouteHint = 'prefer_local' | 'prefer_external';

export type AiProfile = 'heavy' | 'light';

export interface AiRequest {
  /** D-NPC-SIM-P7-24, independently authorized life-plan protocol using the existing shared reservation. */
  purpose?:'npc_life_plan';
  /** 独立项目：单次调用级备用模型（主模型失败/JSON 无效时由 Gateway 自动切换）。 */
  modelOverride?: string;
  /** 独立项目：是否已使用备用模型（仅观测，不进业务结算）。 */
  fallbackUsed?: boolean;
  /** Server-only optional owner attribution; never forwarded in a model prompt. */
  planningAttribution?: import('../domain/living-world/contracts.ts').LwPlanningAttribution;
  /** Trace metadata, never included in a model payload. */
  talkTurnId?: string;
  kind: AiKind;
  /** Server-only accounting metadata; not part of AgentView or Provider payload. */
  accounting?: AiAccounting;
  /** **必须**与 `kind` 匹配（运行期校验，串台直接拒） */
  view: AgentView;
  budget: {
    /** 单次决策只允许 1 次模型调用（借鉴 StoryForge director-harness） */
    maxModelCalls: 1;
    timeoutMs: number;
    profile: AiProfile;
    /**
     * ★ **是否关闭对端的思考 / 推理**（T-087）。
     *
     * `'off'` ⇒ 传输层在请求体里附加**一个**中性字段（具体字段名与取值来自配置
     * `AI_REASONING_OFF`，默认 `reasoning_effort=none`）；缺省 / `'on'` ⇒ **一个字节都不加**
     * （既有四条链路的请求体逐字节不变，有定向断言）。
     *
     * 为什么放在**契约**里而不是按 kind 在传输层硬编码：
     * 它是**预算**的一部分（关思考 = 更短延迟 + 更少 token），而"要不要关"是**调用方**
     * 根据路径性质定的（闲聊等不到就回退规则台词 ⇒ 值得关）。传输层只做翻译。
     */
    reasoning?: 'on' | 'off';
    /** Per-request override; LW always zero without changing ordinary retry policy. */
    maxRetries?: 0;
    /** 1200 is reserved for `npc_life_ai_arc` (D-NPC-LIFE-AI-01 D5). */
    maxOutputTokens?: 64 | 200 | 500 | 1024 | 1200;
    livingWorldWireKey?: string;
    adjudicationWireKey?: string;
  };
  routeHint?: AiRouteHint;
}

/**
 * 统一出参。**业务层不关心**实际调用的是 External、Local 还是别的 API。
 * `provider` / `model` 只用于记账与归因。
 */
export interface AiResult {
  ok: boolean;
  /** 润色类产出的文本 */
  text?: string;
  /**
   * 结构化类的**原始输出**。类型是 `unknown` —— 必须经 `takeStructured()` +
   * Validator 才能变成领域数据（见文件头）。
   */
  json?: unknown;
  provider: string;
  model: string;
  latencyMs: number;
  /** 独立项目：本次成功结果是否由备用模型产出（仅观测，不参与结算）。 */
  fallbackUsed?: boolean;
  /** 排队等待。External-only 阶段恒 undefined；Local Worker 未来才有意义 */
  queueMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Actual response metadata for calibrated LW accounting. Server-only, never a world fact. */
  returnedModel?: string;
  reasoningPresent?: boolean;
  reasoningTokens?: number;
  billingAnomaly?: 'usage_missing' | 'usage_mismatch' | 'output_limit' | 'reasoning_present' | 'model_mismatch' | 'finish_invalid';
  /** Numeric fields only: distinguish upstream count conflicts without retaining a raw response. */
  billingUsageAudit?: Record<'topInput' | 'topOutput' | 'prompt' | 'completion' | 'input' | 'output' | 'total', number | 'absent' | 'invalid'>;
  /** 失败原因分类。**不落敏感内容**（只放分类名，不放原始报文） */
  error?: string;
}

/** Server-only final transport projection. Never part of AgentView, Usage or HTTP. */
export interface LivingWorldTokenInput {
  readonly wire: 'chat_completions';
  readonly endpoint: string;
  readonly resolvedModel: string;
  readonly finalBody: string;
  readonly wireFingerprint: string;
}

/** Provider 抽象：未来的 LocalWorkerProvider 实现同一个接口即可，业务层零改动 */
export interface AiProvider {
  /** Independent closed-chat wire projection; does not grant LW or general remote authority. */
  adjudicationTokenInput?: (req: AiRequest) => Readonly<LivingWorldTokenInput> | null;
  /** Fingerprint of the exact model, endpoint and final wire payload. */
  livingWorldWireKey?: (req: AiRequest) => string;
  /** Exact dispatch body and resolved profile model; unsupported transport returns null. */
  livingWorldTokenInput?: (req: AiRequest) => Readonly<LivingWorldTokenInput> | null;
  /** Transport can enforce the supplied hard output cap; unsupported wires refuse LW. */
  supportsOutputLimit?: (req: AiRequest) => boolean;
  /** 用于记账与归因，例如 'external' / 'local' */
  readonly id: string;
  /** 默认模型标识；动态路由的实际模型由本次 dispatch 回报。 */
  readonly model: string;
  /** 在发出远端请求前回报本次模型，供外层超时/异常归因；不得修改共享 model。 */
  call(req: AiRequest, onDispatch?: (model: string) => void): Promise<AiResult>;
}

/* ================= Provider 装配 ================= */

let provider: AiProvider | null = null;

export function setAiProvider(p: AiProvider | null): void {
  provider = p;
}
export function getAiProvider(): AiProvider | null {
  return provider;
}
/** AI 是否可用：总开关 + 是否有 Provider（二者缺一都不可用） */
export function isAiEnabled(): boolean {
  return AI_ENABLED && provider !== null;
}

/* ================= Usage ================= */

export interface AiUsageRecord {
  kind: AiKind | LocalEncoderKind;
  provider: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  queueMs?: number;
  /** 拿不到就留空（用户明确允许）—— External-only 阶段的常见情形 */
  inputTokens?: number;
  outputTokens?: number;
  chars: number;
  npcId?: string;
  playerId?: string;
  /** Closed accounting metadata, persisted in existing ai_usage.note. */
  note?: string;
  /** 独立项目观测字段：请求 id / 路由槽位 / 快照哈希 / 备用模型标记。 */
  rid?: string;
  traceId?: string;
  slot?: string;
  snapshotHash?: string;
  fallback?: boolean;
}
/** 独立项目：trace 编号（请求内用 rid，独立调用生成新 id）。 */
export function traceIdOf(rid: string | undefined): string {
  return rid ?? createHash('sha1').update(String(Date.now()) + ':' + Math.random()).digest('hex').slice(0, 16);
}

let budgetDeps: AiBudgetDeps | null = null;
/** Runtime installs an authoritative clock and durable Repository admission counter. */
export function configureAiBudget(deps: AiBudgetDeps | null): void { budgetDeps = deps; }

type ChatInputMeter = (req: AiRequest, provider: AiProvider) => number | null;
let chatInputMeter: ChatInputMeter | null = null;
let chatTokenPreparation: ((req: AiRequest, provider: AiProvider) => Promise<void>) | null = null;
const adjudicationPlayers = new Set<string>();
const adjudicationAccountingBlocked = new Set<number>();
const chatAdjudicationProcessId = randomUUID();
const adjudicationRequests = new WeakSet<AiRequest>();
/** Explicit, independent counter installation. No tokenizer or certified binding means zero remote calls. */
export function configureChatAdjudicationMeter(meter: ChatInputMeter | null,
  prepare: ((req: AiRequest, provider: AiProvider) => Promise<void>) | null = null): void {
  chatInputMeter = meter; chatTokenPreparation = prepare;
}

/** The only admission for this purpose. Ordinary requestAi/callBudgetedProvider cannot bypass it. */
export async function requestChatAdjudication(req: AiRequest, attemptId: string,canDispatch:()=>boolean=()=>true): Promise<AiResult> {
  const denied = (error: string): AiResult => {
    // Admission denials are diagnostic events, not fictitious model Usage.
    domainLog('CHAT_ADJUDICATION_DENIED', {ok:false,reason:error,
      npc:req.view.kind==='npc_chat_adjudication'?req.view.npc.id:undefined,
      actor:req.view.kind==='npc_chat_adjudication'?req.view.player?.id:undefined});
    return {ok:false,provider:'none',model:'',latencyMs:0,error};
  };
  if(!canDispatch())return denied('request_deadline');
  const p = provider;
  if (!AI_ENABLED || !NPC_CHAT_ADJUDICATION_ENABLED || !p) return denied('ai_disabled');
  if (!usageSink) return denied('usage_unavailable');
  if (!budgetDeps?.now || !budgetDeps.settleChatAdjudication || !chatInputMeter) return denied('budget_or_meter_unavailable');
  if (req.kind !== 'npc_chat_adjudication' || req.view.kind !== 'npc_chat_adjudication'
    || !reviewedChatAdjudicationNpc(req.view.npc.id, req.view.sectId)
    || req.accounting?.scope !== 'shared' || req.accounting.playerId !== undefined
    || req.accounting.npcId !== req.view.npc.id || !req.view.player.id
    || req.budget.maxModelCalls !== 1 || req.budget.maxRetries !== 0 || req.budget.reasoning !== 'off'
    || req.budget.maxOutputTokens !== 64 || req.budget.profile !== 'light'
    || req.budget.timeoutMs <= 0 || req.budget.timeoutMs > 6000) return denied('scope_denied');
  const playerId = req.view.player.id;
  if (adjudicationPlayers.has(playerId) || remoteInFlight >= AI_MAX_REMOTE_IN_FLIGHT) return denied('gateway_busy');
  adjudicationPlayers.add(playerId);
  let reserved = false, usageRecorded = false;
  let reservedDay: number | undefined;
  let dispatched = false;
  let result: AiResult = {ok:false,provider:'none',model:'',latencyMs:0,error:'budget_unavailable'};
  let detached: AiRequest | undefined;
  try {
    detached = structuredClone(req);
    const input = p.adjudicationTokenInput?.(detached);
    if (!input) return denied('token_measurement_unavailable');
    detached.budget.adjudicationWireKey = input.wireFingerprint;
    await chatTokenPreparation?.(detached, p);
    if(!canDispatch())return denied('request_deadline');
    if (!NPC_CHAT_ADJUDICATION_ENABLED || provider !== p || !AI_ENABLED) return denied('ai_disabled');
    const freeze = (v: object): void => { for (const c of Object.values(v)) if (c && typeof c === 'object') freeze(c); Object.freeze(v); };
    freeze(detached);
    const tokens = chatInputMeter(detached, p);
    if (!Number.isSafeInteger(tokens) || tokens === null || tokens < 0) return denied('token_measurement_unavailable');
    const inputTolerance = NPC_CHAT_ADJUDICATION_USAGE_POLICY === 'dmx_usage' ? CHAT_ADJUDICATION_INPUT_TOLERANCE : 0;
    if (tokens + inputTolerance > CHAT_ADJUDICATION_LIMITS.inputTokens) return denied('input_token_limit');
    if (!p.supportsOutputLimit?.(detached)) return denied('output_token_limit');
    if(!canDispatch())return denied('request_deadline');
    // Tokenization awaits local IO. Foreground work can fill all slots meanwhile.
    if (remoteInFlight >= AI_MAX_REMOTE_IN_FLIGHT) return denied('gateway_busy');
    const day = lifeDayOf(budgetDeps.now());
    for (const previous of adjudicationAccountingBlocked) if (previous < day - 1) adjudicationAccountingBlocked.delete(previous);
    if (adjudicationAccountingBlocked.has(day)) return denied('budget_unavailable');
    if (!budgetDeps.reserve({ day, owner: 'shared', scope: 'shared', kind: 'npc_chat_adjudication',
      limit: CHAT_ADJUDICATION_LIMITS.dailyAttempts, totalLimit: AI_SHARED_DAY_LIMIT,
      chatAdjudication: { id: attemptId, playerId, npcId: req.view.npc.id, processId: chatAdjudicationProcessId } })) return denied('budget_exceeded');
    reserved = true;
    reservedDay = day;
    const currentWire = p.adjudicationTokenInput?.(detached);
    if (!currentWire || currentWire.wireFingerprint !== detached.budget.adjudicationWireKey) result = denied('wire_changed');
    else {
      adjudicationRequests.add(detached);
      result = await callProvider(detached, { ...p, model: input.resolvedModel, async call(request, onDispatch) {
        if(!canDispatch())return denied('request_deadline');
        dispatched = true; return p.call(request, onDispatch);
      } });
    }
    const trusted = !result.billingAnomaly && result.model === input.resolvedModel
      && chatAdjudicationInputMatches(tokens, result.inputTokens, inputTolerance) && Number.isSafeInteger(result.outputTokens)
      && result.outputTokens! >= 0 && result.outputTokens! <= 64
      && result.reasoningPresent === false && (result.reasoningTokens === undefined || result.reasoningTokens === 0)
      && result.returnedModel === input.resolvedModel;
    if (!trusted && dispatched) result = { ...result, ok: false, json: undefined, text: undefined,
      error: result.error ?? 'token_measurement_mismatch' };
    // This flag flips before entering Provider.call. False proves no physical call,
    // for a capacity race. Wire-integrity failures keep their existing fail-closed policy.
    const knownZero = !dispatched && (result.error === 'gateway_busy'||result.error==='request_deadline');
    if (knownZero) result = {...result,inputTokens:0,outputTokens:0};
    const usage = usageFrom(detached, result, (result.text ?? '').length);
    usage.note = JSON.stringify({ code: result.error ?? 'chat_adjudication', attemptId, realDay: day, ...(req.talkTurnId?{talkTurnId:req.talkTurnId}:{}),
      reservedTokens: 1064, reservedMicroYuan: 2512, billingVerified: trusted, dispatched,
      settlementBasis: knownZero ? 'not_dispatched' : trusted ? 'provider_usage' : 'unknown',
      ...(inputTolerance ? { billingSource: knownZero ? 'not_dispatched' : 'dmx_usage', inputTokenEstimate: tokens, inputTokenTolerance: inputTolerance,
        responseAudit: { anomaly: result.billingAnomaly ?? null, returnedModel: result.returnedModel ?? null,
          reasoningPresent: result.reasoningPresent ?? null, reasoningTokens: result.reasoningTokens ?? null,
          ...(result.billingUsageAudit ? { usageCounts: result.billingUsageAudit } : {}) },
        ...(dispatched && Number.isSafeInteger(result.inputTokens) ? { inputTokenDelta: result.inputTokens! - tokens } : {}) } : {}) });
    usageRecorded = recordUsage(usage);
    budgetDeps.settleChatAdjudication(attemptId,
      knownZero ? 0 : trusted && usageRecorded ? result.inputTokens! : null,
      knownZero ? 0 : trusted && usageRecorded ? result.outputTokens! : null);
    return usageRecorded ? result : { ...result, ok: false, json: undefined, text: undefined, error: 'usage_unavailable' };
  } catch {
    if (reserved) {
      if (reservedDay !== undefined) adjudicationAccountingBlocked.add(reservedDay);
      if (!usageRecorded && detached) recordUsage({ ...usageFrom(detached, result, 0),
        note: JSON.stringify({ code: 'chat_adjudication_accounting_failed', attemptId }) });
      try { budgetDeps?.settleChatAdjudication?.(attemptId, null, null); } catch { /* Repository remains fail closed. */ }
    }
    return denied('budget_unavailable');
  } finally { adjudicationPlayers.delete(playerId); if (detached) adjudicationRequests.delete(detached); }
}

export type AiUsageSink = (r: AiUsageRecord) => void;

let usageSink: AiUsageSink | null = null;

export function setAiUsageSink(fn: AiUsageSink | null): void {
  usageSink = fn;
}

/**
 * 记账。**写入失败绝不能影响玩法**（用户明列的硬约束）：
 * sink 抛异常一律吞掉 —— 记账是观测手段，不是业务路径。
 */
function recordUsage(r: AiUsageRecord): boolean {
  if (!usageSink) return false;
  try {
    usageSink(r);
    return true;
  } catch {
    /* 记账失败不能让 AI 调用 / 游戏 Action 失败 */
    return false;
  }
}

/** Opaque server admission; copying its public shape never grants a request. */
export interface LivingWorldAiGrant { readonly reservation: LwReservation }
type GrantState = { req: AiRequest; provider: AiProvider; consumed: boolean; settled: boolean; usageRecorded: boolean; result?: AiResult };
const livingWorldGrants = new WeakMap<LivingWorldAiGrant, GrantState>();
let inputTokenMeter: ((req: AiRequest, provider: AiProvider) => number | null) | null = null;
/** Only a verified model tokenizer/counting service may be installed. Default fails closed. */
export function setLivingWorldInputTokenMeter(meter: typeof inputTokenMeter): void { inputTokenMeter = meter; }

let tokenPreparation: ((req: AiRequest, provider: AiProvider) => Promise<void>) | null = null;
export function setLivingWorldTokenPreparation(prepare: typeof tokenPreparation): void { tokenPreparation = prepare; }
/** Only prepares a count; no budget, Usage, remote slot or model request is allocated. */
export async function prepareLivingWorldAi(req: AiRequest): Promise<void> {
  // Let an immediately completed background call release before synchronous admission.
  // One event-loop turn only; held capacity still fails before metering or reservation.
  if (AI_ENABLED && provider && (remoteInFlight >= AI_MAX_REMOTE_IN_FLIGHT || remoteBackgroundInFlight >= AI_MAX_BACKGROUND_IN_FLIGHT))
    await new Promise<void>(resolve => setImmediate(resolve));
  if (!AI_ENABLED || !provider || !tokenPreparation) return;
  try {
    const detached = structuredClone(req);
    if (provider.livingWorldWireKey) detached.budget.livingWorldWireKey = provider.livingWorldWireKey(detached);
    await tokenPreparation(detached, provider);
  } catch { /* Admission below remains fail closed. */ }
}

export function admitLivingWorldAi(req: AiRequest, attemptId: string): LwResult<LivingWorldAiGrant> {
  if (!AI_ENABLED || !provider) return { ok: false, reason: 'ai_disabled' };
  if (!usageSink) return { ok: false, reason: 'usage_unavailable' };
  if (!budgetDeps?.now || !budgetDeps.settleLivingWorld) return { ok: false, reason: 'budget_unavailable' };
  if (req.kind !== 'cognition' || req.view.kind !== 'cognition' || req.accounting?.scope !== 'shared'
    || req.accounting.playerId !== undefined || req.accounting.npcId !== req.view.npc.id
    || req.budget.maxRetries !== 0 || req.budget.maxOutputTokens !== 500) return { ok: false, reason: 'scope_denied' };
  if (remoteInFlight >= AI_MAX_REMOTE_IN_FLIGHT || remoteBackgroundInFlight >= AI_MAX_BACKGROUND_IN_FLIGHT) return { ok: false, reason: 'gateway_busy' };
  try {
    const detached = structuredClone(req);
    if (provider.livingWorldWireKey) detached.budget.livingWorldWireKey = provider.livingWorldWireKey(detached);
    const freeze = (value: object): void => {
      for (const child of Object.values(value)) if (child && typeof child === 'object') freeze(child);
      Object.freeze(value);
    };
    freeze(detached);
    const tokens = inputTokenMeter?.(detached, provider) ?? null;
    if (tokens === null || !Number.isSafeInteger(tokens) || tokens < 0) return { ok: false, reason: 'token_measurement_unavailable' };
    if (tokens > 2000) return { ok: false, reason: 'input_token_limit' };
    if (!provider.supportsOutputLimit?.(detached)) return { ok: false, reason: 'output_token_limit' };
    const nowMs = budgetDeps.now();
    const original = budgetReservation(detached, { ...budgetDeps, day: () => lifeDayOf(nowMs) });
    const reservation: AiBudgetReservation = { ...original, npcId: detached.accounting!.npcId!,
      livingWorld: { reservationId: attemptId, npcId: detached.accounting!.npcId!, day: original.day,
        nowMs, inputTokens: tokens, outputLimit: 500 } };
    if (!budgetDeps.reserve(reservation)) return { ok: false, reason: 'budget_exceeded' };
    const grant = Object.freeze({ reservation: Object.freeze({ id: attemptId, reservedToken: 2500 as const }) });
    livingWorldGrants.set(grant, { req: detached, provider, consumed: false, settled: false, usageRecorded: false });
    return { ok: true, value: grant };
  } catch (error) {
    return { ok: false, reason: error instanceof LivingWorldBudgetError ? error.reason : 'budget_unavailable' };
  }
}

/** Uses the original Provider path without charging the already reserved call again. */
export async function invokeLivingWorldAi(grant: LivingWorldAiGrant): Promise<AiResult> {
  const state = livingWorldGrants.get(grant);
  if (!state || state.consumed || state.settled) return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'duplicate_event' };
  state.consumed = true;
  const result = !usageSink
    ? { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'usage_unavailable' }
    : !AI_ENABLED || provider !== state.provider
    || state.req.budget.livingWorldWireKey !== state.provider.livingWorldWireKey?.(state.req)
    ? { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'ai_disabled' }
    : await callProvider(state.req, state.provider);
  const usage = usageFrom(state.req, result, (result.text ?? '').length);
  usage.note = JSON.stringify({ code: 'living_world', attemptId: grant.reservation.id, reservedToken: 2500,
    ...(state.req.purpose?{purpose:state.req.purpose}:{}),
    ...(state.req.planningAttribution ? { owner: 'npc_simulation', ...state.req.planningAttribution,
      rootEventId: state.req.view.kind==='cognition'?state.req.view.relatedEventId:undefined } : {}) });
  state.usageRecorded = recordUsage(usage);
  state.result = Object.freeze({ ...result });
  // Budget retention alone does not make a proposal deliverable without durable Usage.
  return state.usageRecorded ? { ...result } : { ...result, ok: false, text: undefined, json: undefined, error: 'usage_unavailable' };
}

export function settleLivingWorldAi(grant: LivingWorldAiGrant): void {
  const state = livingWorldGrants.get(grant);
  if (!state || state.settled) return;
  state.settled = true;
  if (!budgetDeps?.settleLivingWorld) throw new LivingWorldBudgetError('budget_unavailable');
  // Usage failure/cancel/unknown must keep the whole reservation; never infer zero.
  const trusted = state.usageRecorded && state.result?.error !== 'token_measurement_mismatch';
  budgetDeps.settleLivingWorld(grant.reservation.id,
    trusted ? state.result?.inputTokens ?? null : null,
    trusted ? state.result?.outputTokens ?? null : null);
}

let remoteInFlight = 0;
let remoteBackgroundInFlight = 0;
/** D-NPC-LIFE-AI-01: life-arc drafts have their own single slot. They never count against the two shared by chat / adjudication / cognition, so a draft in flight can never make one of those answer gateway_busy. */
let remoteLifeInFlight = 0;
export function remoteGatewayInFlight(): number { return remoteInFlight; }

/** Wait before admission, without holding a slot, reserving budget or retrying a request. */
export async function waitForLivingWorldAiCapacity(current: () => boolean, timeoutMs = 10000): Promise<boolean> {
  const deadline = Date.now() + Math.min(10000, Math.max(0, timeoutMs));
  while (current()) {
    if (remoteInFlight < AI_MAX_REMOTE_IN_FLIGHT && remoteBackgroundInFlight < AI_MAX_BACKGROUND_IN_FLIGHT) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await new Promise<void>(resolve => setTimeout(resolve, Math.min(50, remaining)));
  }
  return false;
}

/** One physical slot lasts until the underlying promise settles, including timeout. */
export function withRemoteProviderSlot<T>(background: boolean, invoke: () => Promise<T>, lifeDraft = false): Promise<T> | null {
  if (lifeDraft) {
    if (remoteLifeInFlight >= 1) return null;
    remoteLifeInFlight++;
    const draft = Promise.resolve().then(invoke);
    const done = () => { remoteLifeInFlight--; };
    void draft.then(done, done);
    return draft;
  }
  if (remoteInFlight >= AI_MAX_REMOTE_IN_FLIGHT || (background && remoteBackgroundInFlight >= AI_MAX_BACKGROUND_IN_FLIGHT)) return null;
  remoteInFlight++;
  if (background) remoteBackgroundInFlight++;
  const actual = Promise.resolve().then(invoke);
  const release = () => { remoteInFlight--; if (background) remoteBackgroundInFlight--; };
  void actual.then(release, release);
  return actual;
}

/** NPC-CN-INTENT-01: closed, non-generative local encoder purposes.
 * Kept out of AI_KINDS deliberately: requestAi must never forward these to an LLM.
 * One request, no retry; service limits concurrency to one and terminates on timeout.
 */
export const LOCAL_ENCODER_KINDS = ['npc_cn_intent', 'npc_cn_intent_prepare'] as const;
export type LocalEncoderKind = typeof LOCAL_ENCODER_KINDS[number];
export const LOCAL_ENCODER_FALLBACKS: Readonly<Record<LocalEncoderKind, string>> = Object.freeze({
  npc_cn_intent: 'No scores: existing Chinese rules or clarification; no action execution by the encoder.',
  npc_cn_intent_prepare: 'Keep model unavailable; gameplay continues with rules.'
});
export async function requestLocalEncoder<T>(req: {
  kind: LocalEncoderKind; model: string; timeoutMs: number;
  playerId?: string; npcId?: string; inputChars: number;
  talkTurnId?: string;
  purpose?: 'life_retrieval'; candidateCount?: number;
}, invoke: () => Promise<T>, accepted: (value: T) => boolean): Promise<T | undefined> {
  if (!(LOCAL_ENCODER_KINDS as readonly string[]).includes(req.kind)) return;
  const start = performance.now();
  let value: T | undefined, ok = false, outcome = 'fallback';
  try {
    value = await withTimeout(invoke(), req.timeoutMs);
    ok = accepted(value); outcome = ok ? 'completed' : 'fallback';
  } catch { outcome = 'error_or_timeout'; }
  recordUsage({ kind: req.kind, provider: 'local_encoder', model: req.model, ok,
    latencyMs: performance.now() - start, queueMs: 0, outputTokens: 0, chars: 0,
    playerId: req.playerId, npcId: req.npcId,
    note: JSON.stringify({ outcome, inputChars: req.inputChars, nonGenerative: true, ...(req.talkTurnId?{talkTurnId:req.talkTurnId}:{}),
      ...(req.purpose?{purpose:req.purpose,candidateCount:req.candidateCount??0}:{}) }) });
  return value;
}

/* ================= 超时与调用 ================= */

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ai_timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    );
  });
}

/** 只放**分类名**，不落原始报文（避免把 Header / Key 之类的东西带进库） */
function classifyError(e: Error): string {
  return e.message === 'ai_timeout' ? 'timeout' : 'error';
}

function usageFrom(
  req: AiRequest,
  r: AiResult,
  chars: number
): AiUsageRecord {
  const rec: AiUsageRecord = {
    kind: req.kind,
    provider: r.provider,
    model: r.model,
    ok: r.ok,
    latencyMs: r.latencyMs,
    chars,
    rid: currentRid(),
    traceId: traceIdOf(currentRid()),
    slot: slotOfKind(req.kind),
    snapshotHash: createHash('sha256').update(JSON.stringify({ kind: req.kind, view: req.view })).digest('hex').slice(0, 16),
    fallback: req.fallbackUsed === true || r.fallbackUsed === true,
    ...(req.talkTurnId?{note:JSON.stringify({talkTurnId:req.talkTurnId})}:{})
  };
  if (r.queueMs !== undefined) rec.queueMs = r.queueMs;
  if (r.inputTokens !== undefined) rec.inputTokens = r.inputTokens;
  if (r.outputTokens !== undefined) rec.outputTokens = r.outputTokens;
  /* 归因字段从**视图**里取（视图是按 kind 分开的，取法也就得分开） */
  if (req.view.kind === 'npc_dialogue' || req.view.kind === 'sect_proactive_voice' || req.view.kind === 'sect_facility_voice' || req.view.kind === 'sect_deed_retell_voice') {
    rec.npcId = req.view.npc.id;
    if ('player' in req.view && req.view.player) rec.playerId = req.view.player.id;
  }
  /*
   * ★ M5-E / T-062：认知调用也必须能回答"**谁**调的"（AGENTS 铁律 7 的原文）。
   * 这里**不新增字段**（`AiUsageRecord.npcId` 早就有），只是把它填上 ——
   * 与 `npc_dialogue` 那一支同一条口径：归因从视图里取，视图按 kind 取。
   */
  if (req.view.kind === 'cognition') {
    rec.npcId = req.view.npc.id;
  }
  // Mentor advice uses a dedicated view; its teacher must remain attributable on success and failure.
  if (req.view.kind === 'npc_mentor_guidance') {
    rec.npcId = req.view.npc.id;
  }
  /* ★ T-081：自由应答同样要能回答"谁说的"（与上面两支同一条归因口径） */
  if (req.view.kind === 'npc_reply') {
    rec.npcId = req.view.npc.id;
    if (req.view.player) rec.playerId = req.view.player.id;
  }
  // C4专项验收需把委托调用归到原发布者与玩家，避免Usage只有总数。
  if (req.view.kind === 'quest_proposal') {
    rec.npcId = req.view.npc.id;
    if (req.view.player) rec.playerId = req.view.player.id;
  }
  /*
   * ★ T-087：Ambient Chat 也必须能回答"**哪个 NPC、对哪个玩家**" —— 口径与前四支逐字相同。
   * 这一支是**必须**有的：`npc_ambient_chat` 是本轮唯一新增的 kind，而它的成本归因
   * 正是本 TASK 的验收项之一（"ai usage 前后增量"）；漏了这一支，`/admin/ai-stats`
   * 会显示"有调用、但不知道是谁调的"。
   */
  if (req.view.kind === 'npc_ambient_chat') {
    rec.npcId = req.view.npc.id;
    if (req.view.player) rec.playerId = req.view.player.id;
  }
  /* ★ T-235：会话摘要同样归到「哪个 NPC、对哪个玩家」（口径同上） */
  if (req.view.kind === 'memory_summary') {
    rec.npcId = req.view.npc.id;
    if (req.view.player) rec.playerId = req.view.player.id;
  }
  /* D-322：坊市台词也要能回答“哪一位 NPC 说的”。 */
  if (req.view.kind === 'auction_voice') rec.npcId = req.view.npc.id;
  if (req.view.kind === 'auction_bid_decision') rec.npcId = req.view.npc.id;
  if (req.view.kind === 'npc_chat_adjudication') { rec.npcId = req.view.npc.id; rec.playerId = req.view.player.id; }
  if (req.view.kind === 'npc_life_ai_arc') rec.npcId = req.view.npcId;
  if (req.accounting?.scope !== 'shared' && req.accounting?.playerId) rec.playerId = req.accounting.playerId;
  return rec;
}

function budgetReservation(req: AiRequest, deps: AiBudgetDeps): AiBudgetReservation {
  const view = req.view;
  const viewPlayer = 'player' in view ? view.player?.id : undefined;
  const playerId = req.accounting?.playerId ?? viewPlayer;
  if (view.kind === 'event_polish' && view.audience === 'self' && !playerId) throw new Error('ai_budget_owner_missing');
  if (playerId && viewPlayer && playerId !== viewPlayer) throw new Error('ai_budget_owner_mismatch');
  const scope = req.accounting?.scope ?? (playerId ? 'personal' : 'shared');
  if (req.kind === 'playtest_agent' && scope !== 'personal') throw new Error('ai_budget_owner_missing');
  if (scope === 'personal' && !playerId) throw new Error('ai_budget_owner_missing');
  if (scope === 'shared' && playerId) throw new Error('ai_budget_owner_mismatch');
  /* C2-04b / D-265：日子只认服务端的现实日钟，请求方不能自带（防止误传世界日） */
  const day = deps.day();
  if (!Number.isSafeInteger(day) || day < 1) throw new Error('ai_budget_day_invalid');
  const subtemplate = req.kind === 'event_polish' ? (req.accounting?.subtemplate ?? 'generic') :
    req.kind === 'sect_facility_voice' || req.kind === 'sect_deed_retell_voice' || req.kind === 'sect_task_voice' || req.kind === 'sect_proactive_voice' || req.kind === 'sect_rumor_reason'
      ? req.accounting?.subtemplate
      : req.kind === 'auction_voice' ? req.accounting?.subtemplate : undefined;
  if (req.kind === 'sect_rumor_reason' && (scope !== 'shared' || playerId || req.accounting?.npcId
    || subtemplate !== 'sect_rumor_reason' || view.kind !== 'sect_rumor_reason'
    || req.accounting?.instanceId !== view.instanceId)) throw new Error('ai_budget_template_invalid');
  if (req.kind === 'sect_proactive_voice' && (scope !== 'personal' || subtemplate !== 'sect_proactive_opening'
    || view.kind !== 'sect_proactive_voice' || req.accounting?.npcId !== view.npc.id)) throw new Error('ai_budget_template_invalid');
  if(req.kind==='sect_deed_retell_voice'&&(scope!=='shared'||playerId||subtemplate!=='deed_retell'||view.kind!=='sect_deed_retell_voice'
    ||req.accounting?.npcId!==view.npc.id||!sectVoiceReviewed({scene:'deed_retell',sectId:view.sectId,npcId:view.npc.id})))throw new Error('ai_budget_template_invalid');
  if(req.kind==='sect_facility_voice'&&(scope!=='personal'||subtemplate!=='sect_facility'||view.kind!=='sect_facility_voice'
    ||req.accounting?.npcId!==view.npc.id||!sectVoiceReviewed({scene:'facility',sectId:view.sectId,npcId:view.npc.id})))throw new Error('ai_budget_template_invalid');
  if (req.kind === 'sect_task_voice' && (!subtemplate || !['sect_task_offered', 'sect_task_active', 'sect_task_ready', 'sect_task_completed'].includes(subtemplate))) throw new Error('ai_budget_template_invalid');
  if (req.kind === 'event_polish' && (subtemplate?.startsWith('sect_task_') || subtemplate === 'sect_facility' || subtemplate === 'deed_retell' || subtemplate === 'sect_proactive_opening' || subtemplate === 'sect_rumor_reason' || subtemplate === 'auction_voice')) throw new Error('ai_budget_template_invalid');
  if (req.kind === 'auction_voice' && (scope !== 'shared' || playerId || subtemplate !== 'auction_voice'
    || view.kind !== 'auction_voice' || req.accounting?.instanceId !== view.instanceId)) throw new Error('ai_budget_template_invalid');
  if (req.kind === 'auction_bid_decision' && (scope !== 'shared' || playerId || subtemplate
    || view.kind !== 'auction_bid_decision' || req.accounting?.npcId !== view.npc.id)) throw new Error('ai_budget_template_invalid');
  // D-NPC-LIFE-AI-01: one shared, retry-free, thinking-off background draft; the 1200 cap belongs to it alone.
  if (req.budget.maxOutputTokens === 1024 && req.kind !== 'free_encounter_proposal') throw new Error('ai_budget_template_invalid');
  if ((req.kind === 'npc_life_ai_arc') !== (req.budget.maxOutputTokens === 1200)) throw new Error('ai_budget_template_invalid');
  if (req.kind === 'npc_life_ai_arc' && (scope !== 'shared' || playerId || subtemplate || view.kind !== 'npc_life_ai_arc'
    || req.budget.maxRetries !== 0 || req.budget.reasoning !== 'off')) throw new Error('ai_budget_template_invalid');
  const template = subtemplate ? POLISH_SUBTEMPLATES[subtemplate] : undefined;
  if (subtemplate && !template) throw new Error('ai_budget_template_invalid');
  if (template && template.scope !== 'either' && template.scope !== scope) throw new Error('ai_budget_owner_mismatch');
  const instanceId = req.accounting?.instanceId;
  if (instanceId !== undefined && (typeof instanceId !== 'string' || !instanceId || instanceId.length > 120)) {
    throw new Error('ai_budget_instance_invalid');
  }
  const perInstance = !!template && 'perInstance' in template && template.perInstance;
  const oncePerInstance = !!template && 'oncePerInstance' in template && template.oncePerInstance;
  if ((perInstance || oncePerInstance) && !instanceId) throw new Error('ai_budget_instance_invalid');
  return {
    day, owner: scope === 'personal' ? 'player:' + playerId : 'shared', scope,
    kind: req.kind, limit: req.kind === 'npc_chat_adjudication' ? CHAT_ADJUDICATION_LIMITS.dailyAttempts
      : scope === 'shared' && req.kind === 'event_polish' ? AI_SHARED_POLISH_LIMIT : AI_CALL_LIMITS[req.kind],
    totalLimit: req.kind === 'playtest_agent' ? 300 : scope === 'personal' ? AI_PERSONAL_DAY_LIMIT : AI_SHARED_DAY_LIMIT,
    ...(subtemplate ? { subtemplate } : {}), ...(instanceId ? { instanceId } : {}),
    ...(template ? { templateLimit: subtemplate === 'generic' && scope === 'shared' ? AI_SHARED_POLISH_LIMIT : template.limit } : {}),
    ...(template && 'lifetime' in template ? { lifetime: template.lifetime } : {}),
    ...(perInstance ? { perInstance: true } : {}),
    ...(oncePerInstance ? { oncePerInstance: true } : {}),
    ...(req.kind === 'sect_proactive_voice' ? { npcId: req.accounting!.npcId!, npcLimit: SECT_VOICE_LIMITS.proactive.perNpc } : {}),
    ...(req.kind==='sect_facility_voice'&&view.kind==='sect_facility_voice'?{npcId:view.npc.id,npcLimit:SECT_VOICE_LIMITS.facility.perRole[SECTS[view.sectId]!.roles.gardener===view.npc.id?'gardener':'miner']}: {})
  };
}

/** Same admission path used by requestAi; export mirrors callProvider for deterministic tests. */
export async function callBudgetedProvider(req: AiRequest, p: AiProvider): Promise<AiResult> {
  if (req.kind === 'npc_chat_adjudication') return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'adjudication_admission_required' };
  let reservation: AiBudgetReservation | undefined;
  let error: string | undefined;
  if((req.kind==='sect_facility_voice'||req.kind==='sect_deed_retell_voice')&&!budgetDeps)error='budget_unavailable';
  if (budgetDeps) {
    try {
      reservation = budgetReservation(req, budgetDeps);
      if (!budgetDeps.reserve(reservation)) error = 'budget_exceeded';
    } catch { error = 'budget_unavailable'; }
  }
  const r: AiResult = error
    ? { ok: false, provider: 'none', model: '', latencyMs: 0, inputTokens: 0, outputTokens: 0, error }
    : await callProvider(req, p);
  const usage = usageFrom(req, r, (r.text ?? '').length);
  if (reservation || error) usage.note = JSON.stringify({
    ...(req.talkTurnId?{talkTurnId:req.talkTurnId}:{}),
    code: error ?? 'budget_reserved', realDay: reservation?.day,
    scope: reservation?.scope, subtemplate: reservation?.subtemplate,
    instanceId: reservation?.instanceId, npcId: reservation?.npcId
  });
  recordUsage(usage);
  return r;
}

/**
 * 真正发起调用的那一段：**带硬超时 + 有限重试**（仅网络类错误）。
 *
 * 为什么单独导出：`requestAi()` 前面还有一道「AI_ENABLED 总开关」，而那个开关是
 * 模块级常量 —— 测试环境里 AI 恒为关闭，超时 / 重试这些**降级纪律**就永远测不到。
 * 把它们放在**不受开关 gate 的**函数里，纪律才有可测性（不靠往产品代码里塞 test-only 开关）。
 */
export async function callProvider(req: AiRequest, p: AiProvider): Promise<AiResult> {
  if (req.kind === 'npc_chat_adjudication') {
    if (!adjudicationRequests.has(req)) return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'adjudication_admission_required' };
    adjudicationRequests.delete(req);
  }
  const fallback = AI_FALLBACK_MODEL.trim();
  const baseTimeout = req.budget.timeoutMs || AI_TIMEOUT_MS;
  /* 主备切换总时间封顶（最多 20s，小超时单测保留 2 倍余量），避免单次请求拖成 45s+ 雪崩。 */
  const totalDeadline = Date.now() + Math.min(20000, Math.max(baseTimeout * 2, baseTimeout + 100));
  const runModel = async (override: string | undefined, maxAttempts: number, fallbackUsed: boolean): Promise<AiResult> => {
    const attempts = maxAttempts;
    let last: AiResult = {
      ok: false,
      provider: p.id,
      model: p.model,
      latencyMs: 0,
      error: 'error',
      ...(fallbackUsed ? { fallbackUsed: true } : {})
    };

    for (let i = 0; i < attempts; i++) {
      const remaining = totalDeadline - Date.now();
      if (remaining <= 0) {
        last = { ok: false, provider: p.id, model: override ?? p.model, latencyMs: 0, error: 'timeout', ...(fallbackUsed ? { fallbackUsed: true } : {}) };
        break;
      }
      const attemptTimeout = Math.min(baseTimeout, remaining);
      const attemptReq: AiRequest = {
        ...req,
        budget: { ...req.budget, timeoutMs: attemptTimeout },
        ...(override ? { modelOverride: override } : {}),
        ...(fallbackUsed ? { fallbackUsed: true } : {})
      };
      const t0 = Date.now();
      // Metadata belongs to this attempt, never to a shared Provider or a later settings read.
      let attemptModel = p.model;
      const invoke = () => p.call(attemptReq, model => { attemptModel = model; });
      try {
        // Life-arc drafts are background work too: never take the foreground chat slot.
        const background = attemptReq.budget.maxOutputTokens === 500 || attemptReq.kind === 'npc_life_ai_arc'
          || attemptReq.kind === 'cognition' || attemptReq.kind === 'npc_dialogue' || attemptReq.kind === 'event_polish'
          || attemptReq.kind === 'free_encounter_proposal' || attemptReq.kind === 'free_encounter_result'
          || attemptReq.kind === 'host_daily_intent' || attemptReq.kind === 'host_travel_note';
        let physical = withRemoteProviderSlot(background, invoke, attemptReq.kind === 'npc_life_ai_arc');
        // A settled burst may release its slots on the next turn.
        // Recheck capacity once without retrying a physical call or queuing work.
        if (!physical) {
          await new Promise<void>(resolve => setImmediate(resolve));
          physical = withRemoteProviderSlot(background, invoke, attemptReq.kind === 'npc_life_ai_arc');
        }
        if (!physical) return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'gateway_busy' };
        const res = await withTimeout(physical, attemptTimeout);
        // Closed structured decisions require the raw keys/text for strict validation, never display them.
        if (attemptReq.kind === 'npc_chat_adjudication') return res;
        /* C2-73：出口统一剥不可见字符，下游所有文本守卫看到的都是干净文本 */
        let cleaned = res.ok ? { ...res, ...(res.text !== undefined ? { text: scrubInvisible(res.text) } : {}), ...(res.json !== undefined ? { json: scrubDeep(res.json) } : {}) } : res;
        if (cleaned.ok && isStructuredKind(attemptReq.kind) && (cleaned.json === undefined || cleaned.json === null)) {
          /* 独立项目：普通 Structured kind 的 Provider 只返回 text；先安全剥整体代码围栏，再 JSON.parse 后才交给 Validator。 */
          if (cleaned.text !== undefined) {
            const unfenced = stripWholeJsonFence(cleaned.text);
            try {
              const parsed: unknown = JSON.parse(unfenced);
              if (parsed !== null && typeof parsed === 'object') cleaned = { ...cleaned, text: unfenced, json: scrubDeep(parsed) };
              else cleaned = { ...cleaned, ok: false, error: 'invalid_json' };
            } catch {
              cleaned = { ...cleaned, ok: false, error: 'invalid_json' };
            }
          } else {
            cleaned = { ...cleaned, ok: false, error: 'invalid_json' };
          }
        }
        if (!cleaned.ok) {
          last = { ...cleaned, ...(fallbackUsed ? { fallbackUsed: true } : {}) };
          if (cleaned.error === 'invalid_json' || cleaned.error === 'timeout') break;
          continue;
        }
        if (cleaned.ok || cleaned.error === 'gateway_busy') return cleaned;
        last = cleaned;
      } catch (e) {
        const err = classifyError(e instanceof Error ? e : new Error(String(e)));
        last = { ok: false, provider: p.id, model: attemptModel, latencyMs: Date.now() - t0, error: err, ...(fallbackUsed ? { fallbackUsed: true } : {}) };
        /* ★ 超时不重试（D-046 决策七）：同一模型再试只会增加延迟；但仍允许外层切备用模型一次。 */
        if (err === 'timeout') break;
      }
    }
    return last;
  };

  const attempts = 1 + (req.budget.maxRetries === 0 ? 0 : Math.max(0, AI_MAX_RETRIES));
  const primary = await runModel(req.modelOverride, attempts, false);
  if (primary.ok || fallback === '' || req.modelOverride !== undefined) return primary;
  if (totalDeadline - Date.now() < 100) return primary;
  /* 独立项目：单次调用级故障切换（超时/5xx/网络/JSON 校验失败）只切一次备用模型。 */
  const fb = await runModel(fallback, 1, true);
  return fb.ok ? { ...fb, fallbackUsed: true } : { ...fb, error: fb.error ?? primary.error, fallbackUsed: true };
}

/**
 * 发一次 AI 请求。**永不抛异常**。
 *
 * 顺序：kind 白名单 → 总开关 → 调用（带硬超时）→ 重试（仅网络类）→ 记账 → 返回。
 */
export async function requestAi(req: AiRequest): Promise<AiResult> {
  /* ① 白名单：没登记的用途连请求都不发（也**不记账** —— 没有调用就不该有成本记录） */
  if (!isAllowedKind(req.kind)) {
    return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'kind_not_allowed' };
  }

  /*
   * ② view 与 kind **必须配对**（T-042）。
   *
   * 视图是按 kind 分开的（台词视图含 `npc`，叙述视图含 `audience`），
   * 拿错视图就等于用错上下文 —— 这类串台在类型上已经很难写出来，
   * 但类型会被人用 `as` 绕过去，所以运行期再挡一道。
   */
  if (kindOfView(req.view) !== req.kind) {
    return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'view_kind_mismatch' };
  }

  const p = provider;
  /* ③ 总开关：AI 关闭时静默不可用 —— 调用方一律用规则结果（D-046 决策六） */
  if (!AI_ENABLED || !p) {
    return { ok: false, provider: 'none', model: '', latencyMs: 0, error: 'ai_disabled' };
  }

  return callBudgetedProvider(req, p);
}

/* ================= 结构化输出：必须经过 Validator ================= */

/**
 * 把 Provider 的原始结构化输出变成**已校验的领域候选**。
 *
 * ★ 这是「AI 输出不能直接成为正式 Domain 数据」这条硬约束的落点：
 *    · `json` 的类型是 `unknown`，**没有 Validator 就用不了**；
 *    · Validator 返回 `null` ⇒ 结果是 `null`，调用方必须自行降级（通常是丢掉这次提案）；
 *    · 本函数**不写入任何世界状态** —— 它只做"能不能信"这一步。
 *
 * M5-E 用它校验 `NpcIntent`、M5-F 用它校验 `QuestProposal`。
 */
/**
 * 只剥“整段就是一组 Markdown 围栏”的包装；不改写内部文本、不做宽松提取。
 * 解析后的对象仍必须交给调用方 Validator 做严格 Schema/白名单校验。
 */
export function stripWholeJsonFence(raw: string): string {
  const t = (raw ?? '').trim();
  const m = t.match(/^```[A-Za-z0-9_-]*\s*\r?\n?([\s\S]*?)\r?\n?\s*```$/);
  return m ? m[1]!.trim() : t;
}

export function takeStructured<T>(r: AiResult, validate: (u: unknown) => T | null): T | null {
  if (!r.ok) return null;
  let json: unknown = r.json;
  if ((json === undefined || json === null) && typeof r.text === 'string' && r.text.trim() !== '') {
    try { json = JSON.parse(stripWholeJsonFence(r.text)); } catch { return null; }
  }
  if (json === undefined || json === null) return null;
  return validate(json);
}

/**
 * 便于业务层构造 budget（timeoutMs 缺省取配置）。
 *
 * `reasoning` 缺省 = `undefined` ⇒ 请求体**一个字节都不加**（既有四条链路逐字不变）。
 * 今天传 `'off'` 的调用方：Ambient Chat（T-087）· AI 支线 `quest_proposal`（T-102）· 自由应答 `npc_reply`（T-113）。
 */
export function aiBudget(
  profile: AiProfile,
  timeoutMs: number = AI_TIMEOUT_MS,
  reasoning?: 'on' | 'off'
): AiRequest['budget'] {
  return { maxModelCalls: 1, timeoutMs, profile, ...(reasoning ? { reasoning } : {}) };
}
