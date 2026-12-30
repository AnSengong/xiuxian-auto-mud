import {SECT_VOICE_LIMITS} from '../domain/data/sect-voice-settings.ts';
import type { LwBudgetInput, LwError } from '../domain/living-world/contracts.ts';
export class LivingWorldBudgetError extends Error {
  readonly reason: LwError;
  constructor(reason: LwError) { super(reason); this.reason = reason; }
}
/** C2-05: admission counts are planning limits, not Provider prices or gameplay rules.
 * C2-04b / D-265: every window below is a **real day** (Beijing midnight, `lifeDayOf`), never a world day.
 * Initial values = the former per-world-day limits x4; recalibrate with Usage in C2-74.
 * D-311（2026-10-06 测试期）: 个人 `event_polish` 24 → 96（`generic` 子模板档同步，两处缺一不可）——
 * 线上实测重度试玩 75 分钟打满 24 次后全天被拒（artifacts/budget-audit-20261006/）；终值由 C2-74 校准。
 */
export const AI_CALL_LIMITS = Object.freeze({
  npc_dialogue: 32, memory_summary: 16, quest_proposal: 4, cognition: 1024,
  /* D-311：测试期 24 → 96（与下方 generic 档同步；终值 C2-74 定） */
  event_polish: 96, npc_mentor_guidance: 12, npc_reply: 48, npc_ambient_chat: 16, social_scene: 96,
  npc_fortune_tale: 4, sect_task_voice: 8, sect_facility_voice: SECT_VOICE_LIMITS.facility.daily, sect_deed_retell_voice: 24, sect_proactive_voice: SECT_VOICE_LIMITS.proactive.daily, sect_rumor_reason: 24,
  auction_voice: 24,
  /* D-323：全服每日 500 次（决策 + 台词合计由调用方控制；每 NPC 24/日、每分钟 6 次在 auction-bid-ai 里另限）。 */
  auction_bid_decision: 500,
  /* D-NPC-LIFE-AI-01 D7: shared background life-arc drafts per real day. */
  npc_life_ai_arc: 30,
  playtest_agent: 300, // T-139: per isolated run owner; game limits remain independent.
  /* 独立项目新增：随机奇遇提案 + 结果演绎（共享每日总限额另由 AI_PERSONAL/SHARED_DAY_LIMIT 控制） */
  free_encounter_proposal: 60,
  free_encounter_result: 60,
  /* 独立项目新增：托管日常自主念头（fast 槽位候选择行）与途中手记（fast 槽位攒步微叙事） */
  host_daily_intent: 64,
  host_travel_note: 48,
  /* 独立项目新增：动态落户 NPC 人设深化（每名新落户活人一生至多深化一次） */
  npc_persona_seed: 24,
  /* 独立项目新增：人物命格与后天历练词条执笔（个人日限额） */
  player_trait_forge: 16,
  /* 独立项目新增：小镇周期风貌与坊间流言执笔（全服共享，每镇每周期至多一次） */
  town_gazette: 24,
  /* 独立项目新增：核心宗门风波 + 江湖随机小宗门 + 隐世家族执笔（全服共享，低频冻结） */
  sect_affair_gen: 16,
  dynamic_sect_forge: 12,
  hidden_clan_forge: 12,
  dynamic_place_forge: 16,
  living_npc_voice: 200
});
/** Preserve the original closed planning table; the separately reviewed quota has its own policy. */
export type AiBudgetKind = keyof typeof AI_CALL_LIMITS | 'npc_chat_adjudication';
function positiveIntEnv(name: string, dflt: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return dflt;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : dflt;
}
export const AI_PERSONAL_DAY_LIMIT = positiveIntEnv('AI_PERSONAL_DAY_LIMIT', 144);
/** 2026-11-07 AnSen: 1536 -> 3336 (= 1536 - 200 + 2000), so the 2000/day chat adjudication quota fits inside the shared total. */
export const AI_SHARED_DAY_LIMIT = positiveIntEnv('AI_SHARED_DAY_LIMIT', 3336);
/** Shared polish has its own larger kind limit (public facts serve every viewer). */
export const AI_SHARED_POLISH_LIMIT = 192;
/** Official peak-price planning cap, not the intermediary provider's invoice.
 * One micro-yuan = 0.000001 CNY; 2/8 CNY per million tokens = 2/8 micro-yuan per token. */
/** 2026-11-07 AnSen: full-server 200 -> 2000 attempts per real day; the 20-attempt cap is now per (player, NPC) pair
 * (`playerDailyAttempts` keeps its name, its counter key is playerId:npcId). dailyTokens/dailyMicroYuan = 2000 x 1064 / 2512. */
export const CHAT_ADJUDICATION_LIMITS = Object.freeze({
  dailyAttempts: 2000, playerDailyAttempts: 20,
  inputTokens: 1000, outputTokens: 64, reservedTokens: 1064,
  inputMicroYuanPerToken: 2, outputMicroYuanPerToken: 8,
  reservedMicroYuan: 2512, dailyTokens: 2128000, dailyMicroYuan: 5024000,
});
export interface ChatAdjudicationBudgetInput {
  /** Server-generated chat-adjudication:<real day>:<UUID>; never player text. */
  id: string;
  playerId: string;
  npcId: string;
  /** One server boot UUID, stable across requests and normal concurrent calls. */
  processId: string;
}

/** Reserved attribution labels only; these do not register or enable any new AI ability.
 * `lifetime`: counted once per owner forever. `perInstance`: counted per rule-owned instance, no day window.
 * `oncePerInstance` (C2-11d / D-310): `limit` is per real day for the whole subtemplate, AND each
 * rule-owned instance may be admitted at most once (both gates apply; the instance mark is never pruned).
 */
export const POLISH_SUBTEMPLATES = Object.freeze({
  /* D-311：个人通用润色闸与 kind 档同步 24 → 96（共享仍走 AI_SHARED_POLISH_LIMIT） */
  generic: { scope: 'either', limit: 96 },
  sect_task_offered: { scope: 'personal', limit: 2 },
  sect_task_active: { scope: 'personal', limit: 2 },
  sect_task_ready: { scope: 'personal', limit: 2 },
  sect_task_completed: { scope: 'personal', limit: 2 },
  sect_proactive_opening: { scope: 'personal', limit: SECT_VOICE_LIMITS.proactive.daily, oncePerInstance: true },
  sect_facility: {scope:'personal',limit:SECT_VOICE_LIMITS.facility.daily,oncePerInstance:true},
  promotion_line: { scope: 'personal', limit: 1, lifetime: true },
  secret_realm_flavor: { scope: 'personal', limit: 3, perInstance: true },
  sect_rumor_reason: { scope: 'shared', limit: 24, oncePerInstance: true },
  /* D-322：坊市场景台词；同一事件只润色一次（实例 = 事件 id）。 */
  auction_voice: { scope: 'shared', limit: 24, oncePerInstance: true },
  sect_bulletin: { scope: 'shared', limit: 1 },
  deed_retell: { scope: 'shared', limit: 24, oncePerInstance: true },
  /* C2-11d / D-310: player's own breakthrough note / completed experience rewrite (display only) */
  realm_note: { scope: 'personal', limit: 4, oncePerInstance: true },
  realm_experience: { scope: 'personal', limit: 2, oncePerInstance: true },
  /*
   * ★ C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描改写。
   * AnSen 2026-10-08 定：**每人每现实日 2 次**（名单=宗门外 22 处，见 `domain/data/encounter-ai.ts`）；
   * 计入既有 event_polish（96）与个人 144 次总预算；失败/超限即保留规则原文。
   */
  enc_brief: { scope: 'personal', limit: 2 },
  /*
   * ★ C2-59b / D-CH2-M5-AI-CONTENT-01：山下旧识专线的开场台词改写
   * （名单 = 玄清子 / 周大眼 / 王掌柜，见 `domain/data/reunion-voice.ts`；每人每现实日 2 次）。
   */
  reunion_voice: { scope: 'personal', limit: 2 }
} as const);
export type PolishSubtemplate = keyof typeof POLISH_SUBTEMPLATES;
export interface AiAccounting {
  playerId?: string;
  scope?: 'personal' | 'shared';
  subtemplate?: PolishSubtemplate;
  /** A rule-owned realm-run/event id; never taken from client request text. */
  instanceId?: string;
  npcId?: string;
}
export interface AiBudgetReservation {
  /** Rule-owned admission, atomically charged in the original shared ledger. */
  livingWorld?: LwBudgetInput;
  /** Closed consultation-only admission; persisted separately from world_meta. */
  chatAdjudication?: ChatAdjudicationBudgetInput;
  /** Real-day number from the server clock (D-265); callers cannot supply it. */
  day: number;
  owner: string;
  scope: 'personal' | 'shared';
  kind: AiBudgetKind;
  subtemplate?: PolishSubtemplate;
  instanceId?: string;
  limit: number;
  totalLimit: number;
  templateLimit?: number;
  lifetime?: boolean;
  perInstance?: boolean;
  /** Day limit keyed by subtemplate + one admission per instance (C2-11d / D-310). */
  oncePerInstance?: boolean;
  npcId?: string;
  npcLimit?: number;
}
export interface AiBudgetDeps {
  now?: () => number;
  settleLivingWorld?: (id: string, input: number | null, output: number | null) => void;
  /** Only trusted provider token counts release reservation; null seals its original day. */
  settleChatAdjudication?: (id: string, input: number | null, output: number | null) => void;
  /** Authoritative real-day clock (runtime: `lifeDayOf(Date.now())`). */
  day: () => number;
  reserve: (r: AiBudgetReservation) => boolean;
}

/** Local CNY planning estimates only, version 2026-10-05; not a vendor quotation. */
export { AI_PLANNING_PRICES } from '../domain/data/ai-planning-prices.ts';
