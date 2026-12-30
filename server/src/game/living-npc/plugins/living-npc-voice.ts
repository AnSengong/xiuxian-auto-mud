/**
 * 业务层 AI 润色插件：`living_npc_voice`
 *
 * 严格践行「规则为骨，AI 为笔」：
 * 1. 所有数值、物品、羁绊、传承与状态结算 100% 先由规则层同步落库；
 * 2. 本插件仅在提交成功后、且 `AI_ENABLED=1` 与 `WORLD_MOD_LIVING_NPC_VOICE_AI !== '0'` 时，
 *    通过 `ai-gateway` 的 `fast` 槽位（关思考、短超时、零重试）异步润色以下 4 类文案：
 *    - `letter`：事件驱动动态续信正文（保留原落款）；
 *    - `conflict_open` / `conflict_resolve`：NPC 间纠纷争执与玩家调停/站队文案；
 *    - `succession`：寿终坐化讣告与衣钵托付遗言；
 *    - `ally_visit` / `rival_act`：挚交静修留笺与宿敌野外截阻/当众造谣台词；
 * 3. 双闸门防幻觉校验：`explainFlavorTextViolation`（风格/禁词/数值量词）+ `guardPolishedTextReason`
 *    （防增减数字与跑偏扩写）+ 主角人名保真；任一失败或超时即静默保留规则模板原文。
 */
import { getDb } from '../../../db/driver.ts';
import { explainFlavorTextViolation, stripTextWrappers } from '../../../domain/world-style-guards.ts';
import { LOCATIONS } from '../../../domain/world-data.ts';
import type { GameEvent, WorldState } from '../../../domain/types.ts';
import { AI_TIMEOUT_MS } from '../../../shared/config.ts';
import { isWorldModuleAiEnabled } from '../../../shared/world-modules.ts';
import { aiBudget, isAiEnabled, requestAi } from '../../ai-gateway.ts';
import { domainLog } from '../../domain-log.ts';
import { guardPolishedTextReason } from '../../presenter.ts';
import type { LivingNpcPlayerPlugin } from '../plugin-host.ts';

export type LivingNpcVoiceScene =
  | 'letter'
  | 'conflict_open'
  | 'conflict_resolve'
  | 'succession'
  | 'ally_visit'
  | 'rival_act'
  | 'gathering'
  | 'guidance'
  | 'rumor'
  | 'troupe'
  | 'faction';

export interface LivingNpcVoiceRequest {
  readonly scene: LivingNpcVoiceScene;
  readonly loc: string;
  readonly npcName: string;
  readonly otherName?: string;
  readonly moodLabel?: string;
  readonly honorific?: string;
  readonly ruleFacts: string;
  /** 若提供，润色结果必须保留该主人物名（防止张冠李戴）。 */
  readonly mustMention?: string;
}

export interface LivingNpcVoiceResult {
  readonly ok: boolean;
  readonly upgraded: boolean;
  readonly text: string;
  readonly reason?: string;
}

/** 纯函数校验模型输出：只接受单键 `{"text":"..."}`，过风格闸门、数字保真与人名保真。 */
export function validateLivingNpcVoiceCopy(
  rawJson: unknown,
  rawText: string | undefined,
  req: LivingNpcVoiceRequest
): { ok: true; text: string } | { ok: false; reason: string } {
  let obj: Record<string, unknown> | null = null;
  if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
    obj = rawJson as Record<string, unknown>;
  } else if (typeof rawText === 'string' && rawText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawText.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch { /* ignore */ }
  }
  if (!obj) return { ok: false, reason: 'not_json_object' };
  const keys = Object.keys(obj);
  if (keys.length !== 1 || keys[0] !== 'text' || typeof obj.text !== 'string') {
    return { ok: false, reason: 'bad_schema_keys' };
  }

  const cleaned = stripTextWrappers(obj.text).replace(/\r\n/g, '\n').trim();
  if (cleaned.length < 18) return { ok: false, reason: 'too_short' };
  if (cleaned.length > 180) return { ok: false, reason: 'too_long' };
  if (/```|【系统】|HP|MP|buff|debuff/i.test(cleaned)) return { ok: false, reason: 'meta_token' };

  const guard = guardPolishedTextReason(req.ruleFacts, cleaned);
  if (!guard.ok) return { ok: false, reason: 'guard:' + guard.reason };

  const flavorViolation = explainFlavorTextViolation(cleaned, { claimScope: 'trait' });
  // 当规则原文自身携带合法检定/收益数字且已通过 guardPolishedTextReason 数字保真校验时，放行原样保留的规则数字
  if (flavorViolation && flavorViolation !== 'digit') {
    return { ok: false, reason: 'flavor:' + flavorViolation };
  }
  if (flavorViolation === 'digit' && !/\d/.test(req.ruleFacts)) {
    return { ok: false, reason: 'flavor:digit' };
  }

  if (req.mustMention && req.mustMention.length >= 2 && !cleaned.includes(req.mustMention)) {
    return { ok: false, reason: 'missing_subject_name' };
  }
  return { ok: true, text: guard.text };
}

/** 异步请求快模型润色一段已落库的活世界 NPC 文案；关闭或失败时安全回落规则原文。 */
export async function polishLivingNpcCopy(req: LivingNpcVoiceRequest): Promise<LivingNpcVoiceResult> {
  if (!isAiEnabled() || !isWorldModuleAiEnabled('living_npc_voice')) {
    return { ok: false, upgraded: false, text: req.ruleFacts, reason: 'disabled' };
  }
  const locName = LOCATIONS[req.loc]?.name ?? req.loc;
  const payload = JSON.stringify({
    scene: req.scene,
    loc: locName,
    npc_name: req.npcName,
    ...(req.otherName ? { other_name: req.otherName } : {}),
    ...(req.moodLabel ? { mood: req.moodLabel } : {}),
    ...(req.honorific ? { honorific: req.honorific } : {}),
    rule_facts: req.ruleFacts
  });

  try {
    const r = await requestAi({
      kind: 'living_npc_voice',
      view: { kind: 'living_npc_voice', ruleText: payload, loc: req.loc },
      accounting: { scope: 'shared' },
      budget: {
        ...aiBudget('light', Math.max(3000, Math.min(6000, AI_TIMEOUT_MS)), 'off'),
        maxRetries: 0,
        maxOutputTokens: 200
      }
    });
    if (!r.ok) {
      domainLog('LIVING_NPC_VOICE_REJECTED', { scene: req.scene, reason: r.error ?? 'provider_failed' });
      return { ok: false, upgraded: false, text: req.ruleFacts, reason: r.error ?? 'provider_failed' };
    }
    const v = validateLivingNpcVoiceCopy(r.json, r.text, req);
    if (!v.ok) {
      domainLog('LIVING_NPC_VOICE_REJECTED', {
        scene: req.scene, reason: v.reason,
        sample: typeof r.text === 'string' ? r.text.slice(0, 100) : ''
      });
      return { ok: false, upgraded: false, text: req.ruleFacts, reason: v.reason };
    }
    return { ok: true, upgraded: true, text: v.text };
  } catch (err) {
    domainLog('LIVING_NPC_VOICE_REJECTED', {
      scene: req.scene,
      reason: err instanceof Error ? err.message.slice(0, 60) : 'exception'
    });
    return { ok: false, upgraded: false, text: req.ruleFacts, reason: 'exception' };
  }
}

/** 异步润色已落库的动态续信正文（保留原称呼与落款，仅在开关开启时触发）。 */
export function schedulePolishDynamicLetter(params: {
  playerId: string;
  entryId: string;
  loc: string;
  npcName: string;
  honorific: string;
  day: number;
  coreLine: string;
  moodLabel?: string;
}): Promise<LivingNpcVoiceResult> {
  return polishLivingNpcCopy({
    scene: 'letter',
    loc: params.loc,
    npcName: params.npcName,
    honorific: params.honorific,
    moodLabel: params.moodLabel,
    ruleFacts: params.coreLine
  }).then((res) => {
    if (res.upgraded) {
      const fullBody = `${params.honorific}见字如晤。\n${res.text}\n\n${params.npcName} 书于第${params.day}日`;
      try {
        getDb().prepare("UPDATE player_chronicle SET body=? WHERE player_id=? AND entry_id=? AND kind='letter'")
          .run(fullBody, params.playerId, params.entryId);
      } catch { /* 静默保留原文 */ }
    }
    return res;
  });
}

/** 异步润色已提交的 `world_events` 与 `player_chronicle` 条目（用于挚交来访、宿敌使绊、纠纷调停）。 */
export function schedulePolishChronicleAndEvent(params: {
  playerId: string;
  entryId: string;
  factId: number;
  scene: LivingNpcVoiceScene;
  loc: string;
  npcName: string;
  otherName?: string;
  moodLabel?: string;
  ruleText: string;
  mustMention?: string;
}): Promise<LivingNpcVoiceResult> {
  return polishLivingNpcCopy({
    scene: params.scene,
    loc: params.loc,
    npcName: params.npcName,
    otherName: params.otherName,
    moodLabel: params.moodLabel,
    ruleFacts: params.ruleText,
    mustMention: params.mustMention ?? params.npcName
  }).then((res) => {
    if (res.upgraded) {
      try {
        const db = getDb();
        if (params.factId > 0) {
          db.prepare('UPDATE world_events SET text=? WHERE id=?').run(res.text, params.factId);
        }
        db.prepare('UPDATE player_chronicle SET body=? WHERE player_id=? AND entry_id=?')
          .run(res.text, params.playerId, params.entryId);
      } catch { /* 静默保留原文 */ }
    }
    return res;
  });
}

/** 异步润色世界演化刚提交的寿终讣告 / 衣钵传承 / 纠纷初起事件（不阻塞世界钟）。 */
export function schedulePolishLivingWorldEvents(
  world: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[]
): number {
  if (world.livingNpcEcosystem !== true || !isAiEnabled() || !isWorldModuleAiEnabled('living_npc_voice')) return 0;
  let dispatched = 0;
  for (let i = 0; i < events.length && dispatched < 2; i++) {
    const ev = events[i]!;
    const id = ids[i];
    if (!id || id <= 0 || ev.knowledgeSource !== 'world_daily' || !ev.loc || !ev.npcId) continue;
    const isSuccession = ev.t === 'epic' && /临终前将旧物|远行前将随身旧物|寿终正寝|安然坐化/.test(ev.text);
    const isConflictOpen = ev.t === 'sys' && /争执不下|话赶话顶了起来|起了口角|抢了先手|狭路相逢|反唇相讥/.test(ev.text);
    const isGathering = ev.t === 'epic' && /【.+】/.test(ev.text) && /开集|义诊药会|论道茶话/.test(ev.text);
    const isLineage = ev.t === 'epic' && /收.+为记名弟子/.test(ev.text);
    const isTroupe = /相约结成【.+】|一路平安行至/.test(ev.text);
    const isFaction = ev.t === 'epic' && /护商急令|联防保商|灵材共市|会哨协查/.test(ev.text);
    if (!isSuccession && !isConflictOpen && !isGathering && !isLineage && !isTroupe && !isFaction) continue;
    const scene: LivingNpcVoiceScene = isSuccession
      ? 'succession'
      : isGathering
        ? 'gathering'
        : isLineage
          ? 'guidance'
          : isTroupe
            ? 'troupe'
            : isFaction
              ? 'faction'
              : 'conflict_open';
    const npcName = world.npcDefs?.[ev.npcId]?.identity?.name ?? ev.npcId;
    dispatched++;
    void polishLivingNpcCopy({
      scene,
      loc: ev.loc,
      npcName,
      ruleFacts: ev.text
    }).then((res) => {
      if (res.upgraded) {
        try {
          getDb().prepare('UPDATE world_events SET text=? WHERE id=?').run(res.text, id);
        } catch { /* 静默保留原文 */ }
      }
    });
  }
  return dispatched;
}

export const livingNpcVoicePlugin: LivingNpcPlayerPlugin = {
  id: 'living_npc_voice',
  label: '活世界 NPC 事件 AI 润色层',
  order: 90,
  description: '对动态续信、纠纷调停、寿终衣钵与挚交宿敌台词做异步防幻觉快模型润色'
};
