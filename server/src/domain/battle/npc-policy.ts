/**
 * CH3-SPAR-01 · 切磋对手（同门 / 长老）的出招策略。
 *
 * 野物按 `data/enemy-battle` 的打法模板出招，NPC 对手没有模板：它携带一份「功法 / 法术」清单（`data/ch3-spar-roster`），
 * 由这里按固定优先级挑下一回合的招——与玩家「自动」同样只用已携带、够灵力、不在冷却的招，
 * 引擎在 `decideEnemy` 里仍会再校验一遍（不可用就退普攻），所以这里只管「想用什么」。
 * 纯函数：不读世界、不改状态；随机数由引擎注入（同一场同一回合同一结果）。
 */
import type { AbilityDef, BattleState, Command } from './types.ts';

export const NPC_ID_PREFIX = 'npc:';
/** S-B 镜像对手（玩家存档快照）同样由这里代打 */
export const MIRROR_ID_PREFIX = 'mirror:';

/* 功法一击（凝锋 ×1.6）强于火弹（×1.5 且灵力更贵、还吃对方法抗），所以优先功法，没有功法才用法术（会话推演发现原顺序让带火弹的对手明显变弱） */
const STRIKES = ['art_edge', 'spell_firebolt'] as const;

/** 与会打的玩家同样的打法：险时（三成血以下）回气血保命；开局上一层护体；其余回合用最强的招（灵力不够由引擎退成普攻）；偶尔踏影。 */
/* 战斗内丹药能力的 id 前缀（与 content.ITEM_ABILITY_PREFIX 同值；content 依赖本文件，这里不能反向引用） */
const PILL_PREFIX = 'item:';

export function npcPolicy(s: Readonly<BattleState>, _rand: () => number, abilities?: ReadonlyMap<string, AbilityDef>): Command {
  const e = s.enemy;
  const has = (id: string): boolean => e.abilities.includes(id) && !((e.cooldowns[id] ?? 0) > 0);
  const use = (id: string): Command => ({ t: 'ability', id });
  if (has('art_vital') && e.hp < e.hpMax * 0.3) return use('art_vital');
  /* 镜像对手带着对方存档里的丹药（只在这一场的单位副本里扣，不碰对方真实库存）：险时先服一枚回血的 */
  if (abilities && e.hp < e.hpMax * 0.35) {
    const pill = Object.keys(e.items).find((n) => (e.items[n] ?? 0) > 0 && abilities.get(PILL_PREFIX + n)?.effects.some((x) => x.t === 'heal'));
    if (pill) return use(PILL_PREFIX + pill);
  }
  if (has('spell_aegis') && e.shields.length === 0 && s.round <= 2) return use('spell_aegis');
  const strike = STRIKES.find(has);
  if (strike) return use(strike);
  if (has('art_step') && s.round % 4 === 2) return use('art_step');
  return { t: 'attack' };
}
