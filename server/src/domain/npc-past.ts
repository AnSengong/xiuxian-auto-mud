/**
 * ★ **T-192 / D-208：过往的唯一读口** —— `pastOf(world, npcId)`。
 *
 * 优先级（与 `npc-identity.personalityOf` 同一套口径，调用方一律不要自己判）：
 *
 * | # | 来源 | 何时 |
 * |---|---|---|
 * | ① | `world.npcDefs[id].past`（升格快照） | 已被世界记住的路人 —— 此后改套件表也不换过往 |
 * | ② | `FIXED_CAST_PASTS[id]`（手写） | 固定卡司 |
 * | ③ | `PAST_SUITES[pickSeeded(identity.seed)]` | 其余全部（路人） |
 * | ④ | `null` | 世界与静态表都不认识这个 id |
 *
 * 纯读：不写世界、不掷 `Math.random`、不调 AI。返回的一律是**拷贝**。
 */
import type { NpcPast, WorldState } from './types.ts';
import { pickSeeded } from './store.ts';
import { identityOf, storedPersistentDefOf } from './npc-identity.ts';
import { staticNpcDef } from './npc-registry.ts';
import {
  asPast, FIXED_CAST_PASTS, PAST_NAMESPACE, PAST_SUITES, PAST_WORDS, pastFromSuite
} from './data/npc-past.ts';
import { KEYWORD_SILENT } from './data/keyword-topics.ts';
import { configuredSectPeer } from './data/sects.ts';

export function pastOf(world: WorldState, npcId: string): NpcPast | null {
  if (!npcId) return null;
  const stored = asPast(storedPersistentDefOf(world, npcId)?.past);
  if (stored) return stored;

  const identity = identityOf(world, npcId);
  if (!identity) return null;

  const fixed = configuredSectPeer(npcId)?.peer.past ?? (staticNpcDef(npcId) ? FIXED_CAST_PASTS[npcId] : undefined);
  if (fixed) return { suite: 'fixed:' + npcId, ...fixed };

  return pastFromSuite(pickSeeded(PAST_SUITES, identity.seed, PAST_NAMESPACE));
}

/** 升格时定稿用（`npc-promotion.promoteNpcPersistence`）—— 与 `snapshotPersonality` 同位 */
export function snapshotPast(world: WorldState, npcId: string): NpcPast | null {
  return pastOf(world, npcId);
}

/**
 * 他不肯谈从前的人：照话题关键词表的「不接话」名单（脚本角色）+ 李慕白（悬念不在闲聊里交代）。
 * 他们的过往仍然存在（人物卡 / 将来的 AI 视图可读），只是不在答话里说。
 */
export const PAST_SILENT: ReadonlySet<string> = new Set([...KEYWORD_SILENT, 'limubai']);

/**
 * ★ T-225：自由对话载荷能带的过往 —— 与 `pastReplyFor` 同一份名单（不肯谈从前的人 ⇒ `null`）。
 * 由调用方决定**什么时候**带（问起从前 / 追问），这里只管**能不能**带。
 */
export function speakablePastOf(world: WorldState, npcId: string): NpcPast | null {
  return PAST_SILENT.has(npcId) ? null : pastOf(world, npcId);
}

/** 玩家这句话是不是在问他从前（命中 `PAST_WORDS` 任一） */
export function asksAboutPast(text: string): boolean {
  const t = text.trim();
  return t !== '' && PAST_WORDS.some((w) => t.includes(w));
}

/**
 * 玩家问起从前 ⇒ 他说自己的那段（`tell`）。形状与 `keywordReplyFor` 一致，在 `talk` 里排在它之后。
 * 纯读，不掷随机数（同一句话问同一个人，永远是同一个回答）。
 */
export function pastReplyFor(world: WorldState, npcId: string, text: string): { line: string; topic: string } | null {
  if (PAST_SILENT.has(npcId) || !asksAboutPast(text)) return null;
  const past = pastOf(world, npcId);
  return past ? { line: past.tell, topic: 'past' } : null;
}
