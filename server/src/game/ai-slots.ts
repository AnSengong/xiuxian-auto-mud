/**
 * 三槽位模型路由（独立项目新增）：
 *   fast      高速日志/摘要/低成本批量
 *   narrative 关键奇遇/斗法/核心 NPC 交涉/叙事演绎
 *   judge     结构化提案/选项分类（应配低温度模型；由调用方 reasoning=off 控制）
 *
 * 未单独配置槽位时回落到既有 AI_MODEL / Router 逻辑，不破坏原调用。
 */
import {
  AI_SLOT_FAST_MODEL,
  AI_SLOT_NARRATIVE_MODEL,
  AI_SLOT_JUDGE_MODEL
} from '../shared/config.ts';

export type AiSlot = 'fast' | 'narrative' | 'judge';

const JUDGE_KINDS: ReadonlySet<string> = new Set([
  'cognition',
  'quest_proposal',
  'auction_bid_decision',
  'npc_chat_adjudication',
  'free_encounter_proposal',
  'playtest_agent',
  'npc_mentor_guidance'
]);

const NARRATIVE_KINDS: ReadonlySet<string> = new Set([
  'npc_dialogue',
  'event_polish',
  'npc_reply',
  'npc_ambient_chat',
  'social_scene',
  'npc_fortune_tale',
  'memory_summary',
  'sect_facility_voice',
  'sect_deed_retell_voice',
  'sect_task_voice',
  'sect_proactive_voice',
  'sect_rumor_reason',
  'auction_voice',
  'npc_life_ai_arc',
  'free_encounter_result'
]);

/** 结构化输出 kind：失败/非 JSON 触发 fallback 与校验器拒收。 */
export const STRUCTURED_RESULT_KINDS: ReadonlySet<string> = new Set([
  'cognition',
  'quest_proposal',
  'social_scene',
  'playtest_agent',
  'npc_life_ai_arc',
  'free_encounter_proposal',
  'host_daily_intent',
  'npc_persona_seed',
  'player_trait_forge',
  'town_gazette',
  'sect_affair_gen',
  'dynamic_sect_forge',
  'hidden_clan_forge',
  'dynamic_place_forge',
  'living_npc_voice'
]);

export function isStructuredKind(kind: string): boolean {
  return STRUCTURED_RESULT_KINDS.has(kind);
}

/** 未列在 JUDGE_KINDS / NARRATIVE_KINDS 的轻量用途（如 host_daily_intent / host_travel_note）走 fast 槽位。 */
export function slotOfKind(kind: string): AiSlot {
  if (JUDGE_KINDS.has(kind)) return 'judge';
  if (NARRATIVE_KINDS.has(kind)) return 'narrative';
  return 'fast';
}

export function slotModelOf(slot: AiSlot): string {
  if (slot === 'judge') return AI_SLOT_JUDGE_MODEL;
  if (slot === 'narrative') return AI_SLOT_NARRATIVE_MODEL;
  return AI_SLOT_FAST_MODEL;
}
