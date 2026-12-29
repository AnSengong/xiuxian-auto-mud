/**
 * 信息迷雾（独立项目闸门 A）：敌方真实境界 / HP / 底牌按主角神识与境界差裁剪后才能进 LLM 上下文。
 * 神识来自 Fate.sense（T-166 影子转正）；低神识看高阶目标只能得到模糊描述。
 */
import type { Player } from '../domain/types.ts';
import type { BattleRecord } from '../domain/battle/session.ts';
import { attrValueOf } from '../domain/check.ts';
import { npcRealmName } from '../domain/data/npc-realm-baselines.ts';
import { enemyRankOf } from '../domain/data/enemy-ranks.ts';

export interface EnemyIntel {
  id: string;
  name?: string;
  realm: number;
  realmName?: string;
  hp?: number;
  hpMax?: number;
  secret?: string;
  traits?: string[];
}
export interface PerceivedEnemyIntel {
  id: string;
  name: string;
  realmKnown: boolean;
  realmText: string;
  hpKnown: boolean;
  hp?: number;
  hpMax?: number;
  secretKnown: boolean;
  secret?: string;
  /** 明确告知调用方：这是裁剪结果，不能反向补齐 */
  fogged: boolean;
}

export function perceivedEnemyIntel(p: Pick<Player, 'realm' | 'flags'> & { realm: number }, target: EnemyIntel): PerceivedEnemyIntel {
  const sense = attrValueOf(p as Player, 'sense');
  const diff = Math.max(0, target.realm - (Number.isFinite(p.realm) ? p.realm : 0));
  /* 神识 1~100：境界差越大、神识门槛越高。低神识面对高阶目标完全看不清。 */
  const threshold = 20 + diff * 6;
  const canSeeHp = sense >= threshold;
  const name = canSeeHp ? (target.name ?? target.id) : `气息晦暗的来者(${target.id})`;
  if (!canSeeHp) {
    return {
      id: target.id, name: '气息晦暗难明', realmKnown: false, realmText: diff >= 3 ? '气息深不可测' : '看不透修为',
      hpKnown: false, secretKnown: false, fogged: true
    };
  }
  const canSeeSecret = sense >= threshold + 15;
  return {
    id: target.id, name,
    realmKnown: true, realmText: target.realmName ?? `境界${target.realm}`,
    hpKnown: true,
    ...(target.hp !== undefined ? { hp: target.hp } : {}),
    ...(target.hpMax !== undefined ? { hpMax: target.hpMax } : {}),
    secretKnown: canSeeSecret,
    ...(canSeeSecret && target.secret ? { secret: target.secret } : {}),
    fogged: !canSeeSecret
  };
}

/** 供 Prompt 序列化：只输出裁剪后的字段（绝不含未授权原值）。 */
export function foggedEnemyForPrompt(p: Pick<Player, 'realm' | 'flags'>, target: EnemyIntel): string {
  return JSON.stringify(perceivedEnemyIntel(p as Player, target));
}

/** 供奇遇提案 Prompt 使用：按神识裁剪在场 NPC 的修为气息，绝不透传原始境界数值。 */
export function perceivedNpcAuraForPrompt(
  p: Pick<Player, 'realm' | 'flags'>,
  npc: { id: string; name?: string; realm: number }
): { perceived_realm: string; aura_fogged: boolean } {
  const intel = perceivedEnemyIntel(p as Player, {
    id: npc.id,
    ...(npc.name !== undefined ? { name: npc.name } : {}),
    realm: npc.realm,
    realmName: npcRealmName(npc.realm)
  });
  return { perceived_realm: intel.realmText, aura_fogged: intel.fogged };
}

/** 供奇遇提案 Prompt 使用：按神识裁剪当前地区野物池的境界与气血信息。 */
export function perceivedBeastForPrompt(
  p: Pick<Player, 'realm' | 'flags'>,
  beast: { key: string; name: string; hp: number; atk: number; rank?: number }
): PerceivedEnemyIntel {
  const realm = beast.rank ?? enemyRankOf(beast.key) ?? Math.max(0, Math.round((beast.atk - 4) / 3));
  return perceivedEnemyIntel(p as Player, {
    id: beast.key,
    name: beast.name,
    realm,
    realmName: npcRealmName(realm),
    hp: beast.hp,
    hpMax: beast.hp
  });
}

/** 供结果演绎 Prompt 使用：将进行中战斗的敌方经信息迷雾序列化后提取安全感知摘要（不含未授权数值）。 */
export function perceivedBattleEnemySummaryForPrompt(
  p: Pick<Player, 'realm' | 'flags'>,
  battle: BattleRecord
): { name: string; perceived_realm: string; fogged: boolean } {
  const enemy = battle.state.enemy;
  const realm = enemyRankOf(enemy.id) ?? Math.max(0, Math.round((enemy.atk - 4) / 3));
  const parsed = JSON.parse(foggedEnemyForPrompt(p, {
    id: enemy.id,
    name: enemy.name,
    realm,
    realmName: npcRealmName(realm),
    hp: enemy.hp,
    hpMax: enemy.hpMax
  })) as PerceivedEnemyIntel;
  return {
    name: parsed.name,
    perceived_realm: parsed.realmText,
    fogged: parsed.fogged
  };
}
