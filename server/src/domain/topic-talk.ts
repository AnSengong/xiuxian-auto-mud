import { DEFAULT_TASK_FEEDBACK, NPC_TASK_PROFILES, TASK_INTERACTION_TEMPLATES } from './data/task-interactions.ts';
import { HELP_MINOR_MEMORY_WHAT } from './relations.ts';
import { choiceOf } from './task-interaction.ts';
/**
 * ★ **T-095：话题台词的取句规则** —— "他听说了一件事之后，再见面说法就变了"。
 *
 * 依据：`DECISIONS` **D-115 ⑦**（最短故事线的"回应变化"一环）· `TASKS.yaml` 的 T-095。
 *
 * ```
 * 这名 NPC 对这名玩家可见的知识（唯一读口 knowledgeVisibleTo）
 *   → 只看带话题的那些 → 取最新的一条（learnedAt ↓ → sourceEventId ↓）
 *   → 台词表里有这个 NPC × 这个话题 ？ 没有 ⇒ 不说（**不回退到更旧的话题**）
 *   → 这名玩家已经听他说过这件事（同一个来源事件）？ 是 ⇒ 不再说
 *   → 按他对这名玩家的关系档取"生人 / 熟人"一句
 * ```
 *
 * ⚠️ 纯函数：只读世界与玩家，**不写任何东西**（"已经说过"的账由 `talk.ts` 在采用这句时记）。
 * ⚠️ 不回退：最新的话题若没有台词（例如事情已了结、而他没有了结后的说法），就照常说话 ——
 *    绝不能拿一件已经过去的事当新鲜事讲。
 */
import type { KnowledgeTopic, Player, WorldState } from './types.ts';
import { knowledgeVisibleTo } from './facts.ts';
import { HELP_MEMORY_WHAT, relationOf } from './relations.ts';
import { memoryOf } from './npc-memory.ts';
import { THANKS_LINES, TOPIC_LINES } from './data/topic-lines.ts';
import { admissionAboutListener } from './sect-admission.ts';

/** ★ T-096：道谢的"只说一次"账键（与话题的账分开记：`flags.heardTopic[npcId + THANKS_KEY_SUFFIX]`） */
export const THANKS_KEY_SUFFIX = '#thanks';

/** 关系综合值达到多少算"熟人"（= 关系档「亲近」的下界，与 `relationBand` 同一个数） */
export const TOPIC_FAMILIAR_SCORE = 4;

export interface TopicReply {
  line: string;
  /** ★ T-096：`thanks` = 道谢（不是话题）；否则就是那条知识的话题 */
  topic: KnowledgeTopic | 'thanks';
  /** ★ T-096："已说过"记在 `flags.heardTopic` 的哪个键上（话题 = npcId；道谢 = npcId + '#thanks'） */
  flagKey: string;
  /** 这句话说的是哪一条来源事件（"只说一次"的账按它记） */
  sourceEventId: number;
  /** 按哪一种关系口径取的句 */
  register: 'stranger' | 'familiar';
}

export function topicReplyFor(world: WorldState, npcId: string, player: Player): TopicReply | null {
  const st = world.npc[npcId];
  const table = TOPIC_LINES[npcId];
  if (!st) return null;

  /*
   * ★ T-096：**道谢优先** —— 他记得"你替他办成了托付的事"（关于你的核心记忆），且还没为这件事谢过你。
   * 按记忆指回的事件 id 记账：同一桩事只谢一次；又帮了一次（新事件）会再谢。
   */
  const profile = NPC_TASK_PROFILES[npcId];
  const feedback = memoryOf(world, npcId).filter(m => m.about === player.id && typeof m.eventId === 'number')
    .map(m => ({ m, branch: [...(player.flags.questLog ?? []).filter(q => q.issuerNpcId === npcId).map(choiceOf).filter(c => c !== undefined), ...TASK_INTERACTION_TEMPLATES.flatMap(t => t.choices)].find(c => c.memory !== HELP_MEMORY_WHAT && c.memory === m.what) }))
    .filter(x => x.branch || [HELP_MEMORY_WHAT, HELP_MINOR_MEMORY_WHAT, '他应下的事没办成。'].includes(x.m.what))
    .sort((a,b) => (b.m.eventId ?? 0) - (a.m.eventId ?? 0))[0];
  if (feedback) {
    const { m, branch } = feedback;
    const result = branch ? 'branch' : m.what === HELP_MEMORY_WHAT ? 'thanks' : m.what === HELP_MINOR_MEMORY_WHAT ? 'minor' : 'lapsed';
    const key = npcId + (result === 'thanks' ? THANKS_KEY_SUFFIX : '#task:' + result);
    if (player.flags.heardTopic?.[key] !== m.eventId) {
      const line = branch?.completed ?? (result === 'thanks' ? profile?.thanks ?? THANKS_LINES[npcId] ?? DEFAULT_TASK_FEEDBACK.thanks
        : result === 'minor' ? profile?.minorThanks ?? DEFAULT_TASK_FEEDBACK.minorThanks : profile?.lapsed ?? DEFAULT_TASK_FEEDBACK.lapsed);
      return { line, topic: 'thanks', flagKey: key, sourceEventId: m.eventId!, register: 'familiar' };
    }
  }

  let best: { topic: KnowledgeTopic; learnedAt: number; eventId: number; perceived: string } | null = null;
  for (const k of knowledgeVisibleTo(world, npcId, player.id)) {
    if (k.topic === undefined || typeof k.sourceEventId !== 'number') continue;
    if (!best || k.learnedAt > best.learnedAt || (k.learnedAt === best.learnedAt && k.sourceEventId > best.eventId)) {
      best = { topic: k.topic, learnedAt: k.learnedAt, eventId: k.sourceEventId, perceived: k.perceived };
    }
  }
  if (!best) return null;
  if (best.topic === 'sect_admission') {
    /* ★ T-225：同一条入宗消息，玩家已从**任何人**那里听过 ⇒ 不再当新鲜事讲（T-223 实测：连问四人，四人开口都是「又有人上山了」） */
    if (Object.values(player.flags?.heardTopic ?? {}).includes(best.eventId)) return null;
    /* ★ T-225：说的就是眼前这人 ⇒ 当面道一句，而不是对白无常说「白无常拜入了青云宗」 */
    const line = admissionAboutListener(best.perceived, player)
      ? '“听说你拜进青云宗了。往后再见，怕是得改口了。”'
      : '“又有人上山了。' + best.perceived + '”';
    return { line, topic: best.topic, flagKey: npcId, sourceEventId: best.eventId, register: 'stranger' };
  }
  if (!table) return null;

  const lines = table[best.topic];
  if (!lines) return null;                                 /* 最新的话题没有台词 ⇒ 不回退 */
  if (player.flags?.heardTopic?.[npcId] === best.eventId) return null;

  const familiar = relationOf(st, player.id).score >= TOPIC_FAMILIAR_SCORE;
  return {
    line: familiar ? lines.familiar : lines.stranger,
    topic: best.topic,
    flagKey: npcId,
    sourceEventId: best.eventId,
    register: familiar ? 'familiar' : 'stranger'
  };
}
