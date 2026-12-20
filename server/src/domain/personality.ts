/**
 * 五维性情权重（独立项目新增）—— 玩家与 NPC 共用，不改原 NpcPersonality 闭集字符串。
 * 用于：主角托管默认倾向、NPC 是否无条件白给资源/饶命的硬底线。
 */
import type { NpcState, PersonalityWeights, Player, WorldState } from './types.ts';
import { PERSONALITY_WEIGHT_KEYS } from './types.ts';
import { relationOf } from './relations.ts';
import { markNpcChanged } from './persistence-change.ts';

export const NEUTRAL_WEIGHTS: Readonly<PersonalityWeights> = Object.freeze({
  caution: 50, greed: 50, aggression: 50, loyalty: 50, orderliness: 50
});

function clampWeight(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 50;
}

export function parseWeights(raw: unknown): PersonalityWeights | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out = {} as PersonalityWeights;
  for (const k of PERSONALITY_WEIGHT_KEYS) {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
    out[k] = clampWeight(v);
  }
  return out;
}

/** 玩家权重：缺省按中性 50，不额外掷随机，不影响老档。 */
export function playerWeights(p: Pick<Player, 'flags'>): PersonalityWeights {
  return parseWeights(p.flags.personalityWeights) ?? { ...NEUTRAL_WEIGHTS };
}

/** 从角色 id 的确定性哈希派生一组温和权重（供没有显式权重的旧 NPC 使用）。 */
export function defaultWeightsFor(id: string): PersonalityWeights {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  const pick = (salt: number) => 35 + ((h >>> salt) % 31);
  return { caution: pick(0), greed: pick(3), aggression: pick(6), loyalty: pick(9), orderliness: pick(12) };
}

export function npcWeights(st: Pick<NpcState, 'weights'> | undefined, npcId: string): PersonalityWeights {
  return parseWeights(st?.weights) ?? defaultWeightsFor(npcId);
}

export type NpcLifeStatus = 'active' | 'departed' | 'dead' | 'missing';

/** 显式生命周期；旧数据只有 departed 布尔时兼容映射为 departed。 */
export function npcLifeStatusOf(world: WorldState, npcId: string): NpcLifeStatus {
  const st = world.npc[npcId];
  if (!st) return 'active';
  if (st.lifeStatus === 'active' || st.lifeStatus === 'departed' || st.lifeStatus === 'dead' || st.lifeStatus === 'missing') return st.lifeStatus;
  return st.departed === true ? 'departed' : 'active';
}

export function isNpcAliveAt(world: WorldState, npcId: string, loc?: string): boolean {
  const st = world.npc[npcId];
  if (!st) return false;
  if (loc !== undefined && st.loc !== loc) return false;
  return npcLifeStatusOf(world, npcId) === 'active';
}

/** 设置 NPC 生命周期并标记待落库；dead/missing/departed 的 NPC 不再进入现场与行动调度。 */
export function setNpcLifeStatus(world: WorldState, npcId: string, status: NpcLifeStatus): boolean {
  const st = world.npc[npcId];
  if (!st) return false;
  st.lifeStatus = status;
  if (status === 'departed') st.departed = true;
  else if (status === 'active') st.departed = false;
  markNpcChanged(world, npcId);
  return true;
}

export interface GiftDecision { allowed: boolean; reason?: string; weights: PersonalityWeights; affinity: number; trust: number }

/**
 * NPC 硬底线：低好感 + 高贪婪/高警惕的 NPC 不可被诱导无条件白给资源/饶命。
 * 规则层先行判定；LLM 只能陈述“被拒”或既有事实，不能改成“慷慨相赠”。
 */
export function canNpcGiveGift(
  world: WorldState, playerId: string, npcId: string,
  opts: { unconditional?: boolean; value?: number } = {}
): GiftDecision {
  const st = world.npc[npcId];
  const weights = npcWeights(st, npcId);
  if (!st || st.lifeStatus === 'dead' || st.lifeStatus === 'missing' || st.departed === true) {
    return { allowed: false, reason: 'npc_absent', weights, affinity: -20, trust: -20 };
  }
  const rel = relationOf(st, playerId);
  const suspicious = weights.caution >= 70 || weights.greed >= 70;
  const demandedAffinity = weights.caution >= 85 || weights.greed >= 85 ? 8 : suspicious ? 4 : 0;
  const demandedTrust = suspicious ? Math.min(8, Math.floor(demandedAffinity / 2) + 2) : -20;
  if (suspicious && rel.affinity < demandedAffinity && rel.trust < demandedTrust) {
    return { allowed: false, reason: 'low_affinity', weights, affinity: rel.affinity, trust: rel.trust };
  }
  if (opts.unconditional && opts.value !== undefined && opts.value >= 50 && rel.score < 8) {
    return { allowed: false, reason: 'valuable_gift_needs_high_relation', weights, affinity: rel.affinity, trust: rel.trust };
  }
  if (weights.greed >= 80 && weights.loyalty < 30 && rel.score <= 0) {
    return { allowed: false, reason: 'selfish_low_loyalty', weights, affinity: rel.affinity, trust: rel.trust };
  }
  return { allowed: true, weights, affinity: rel.affinity, trust: rel.trust };
}
