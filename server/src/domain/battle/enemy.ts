/**
 * C2-94 敌人：野物 → 参战者、出招策略、意图预告（D-282 / D-286）。
 *
 * 数据在 `data/enemy-battle.ts`（打法 / 防御 / 法抗 / 五行），文案在 `data/enemy-intent-text.ts`；
 * 这里只有**解释打法的规则**（闭集）。本模块不引用 content.ts（content 反过来登记这里的招式 / 状态 / 策略）。
 */
import type { AbilityDef, BattleState, Command, StatusDef, Unit } from './types.ts';
import {
  BRUTE_EVERY, ENEMY_BATTLE, ENEMY_MOVES, FLURRY_POWER, GRIND_CHANCE, REGEN_BELOW, SAPPED_PCT, SWIFT_CHANCE, VENOM_DOT_PCT, WINDED_TAKEN,
  type EnemyTemplate
} from '../data/enemy-battle.ts';
import { INTENT_HINT, INTENT_TEXT } from '../data/enemy-intent-text.ts';
import { pickSeeded } from '../store.ts';

export const ENEMY_ID_PREFIX = 'beast:';

/*
 * ★ D-COMBAT-DEPTH-01：每种「有预告的招」都有一个看得见的应对 ——
 *   重击（莽撞）    → 防御 / 护盾（蓄势那一回合是空档）；
 *   毒噬（缠斗）    → 中毒会持续掉血（不续期）：护盾吃住这一下就沾不上，或事后驱散（推演：防御封毒一回合成本压过毒量，强敌上是亏的，故不用）；
 *   妖雾（缠斗）    → 乏力削攻伐 / 法力：护盾吃住这一击就沾不上，或事后驱散；
 *   连击（迅捷）    → 打完露破绽，下一回合承伤加重：把招式留给这一回合。
 */
export const ENEMY_STATUSES: readonly StatusDef[] = [
  { id: 'charging', name: '蓄势', category: 'buff' },
  { id: 'sapped', name: '乏力', category: 'debuff', mods: { atkPct: -SAPPED_PCT, magicPct: -SAPPED_PCT } },
  { id: 'venom', name: '中毒', category: 'debuff', dot: { pctMax: VENOM_DOT_PCT }, noRefresh: true, immuneAfter: 1 },
  { id: 'winded', name: '破绽', category: 'debuff', mods: { dmgTaken: WINDED_TAKEN } }
];

export const ENEMY_ABILITIES: readonly AbilityDef[] = [
  { id: ENEMY_MOVES.charge, name: '蓄势', source: 'enemy', target: 'self', effects: [{ t: 'status', id: 'charging', rounds: 1 }] },
  { id: ENEMY_MOVES.smash, name: '重击', source: 'enemy', target: 'enemy', brace: true, effects: [{ t: 'damage', kind: 'body', power: 2 }] },
  { id: ENEMY_MOVES.venom, name: '毒噬', source: 'enemy', target: 'enemy', blockedBy: ['shield'],
    effects: [{ t: 'damage', kind: 'body', power: 0.8 }, { t: 'status', id: 'venom', rounds: 3 }] },
  /* 旧口径毒噬（D-COMBAT-DEPTH-01 之前的定义，一字未改）：只给第一章青蛇 */
  { id: ENEMY_MOVES.sting, name: '毒噬', source: 'enemy', target: 'enemy',
    effects: [{ t: 'damage', kind: 'body', power: 0.8 }, { t: 'status', id: 'sapped', rounds: 3 }] },
  { id: ENEMY_MOVES.mist, name: '妖雾', source: 'enemy', target: 'enemy', blockedBy: ['shield'],
    effects: [{ t: 'damage', kind: 'spell', power: 1 }, { t: 'status', id: 'sapped', rounds: 3 }] },
  /* 冷却 99 ⇒ 每场一次 */
  { id: ENEMY_MOVES.lick, name: '舔伤', source: 'enemy', target: 'self', cooldown: 99, effects: [{ t: 'heal', pctMax: 0.25 }] },
  /* 防御住连击 ⇒ 它收势不及、自己露破绽（状态落在自己身上，不看命中；不防御就没有破绽，普攻玩家与旧口径相同） */
  { id: ENEMY_MOVES.flurry, name: '连击', source: 'enemy', target: 'enemy',
    effects: [{ t: 'damage', kind: 'body', power: FLURRY_POWER }, { t: 'damage', kind: 'body', power: FLURRY_POWER }, { t: 'status', id: 'winded', rounds: 1, on: 'self', whenFoeGuarded: true }] }
];

const registeredTemplates=new Map<string,EnemyTemplate>();
export function registerEnemyAliases(aliases:readonly {id:string;policyAlias:string}[]):void {
  for(const a of aliases){const def=ENEMY_BATTLE[a.policyAlias];if(!def)throw new Error('unknown enemy policy: '+a.policyAlias);const old=templateOf(a.id);if(old&&JSON.stringify(old)!==JSON.stringify(def))throw new Error('enemy policy collision: '+a.id);}
  for(const a of aliases)registeredTemplates.set(a.id,ENEMY_BATTLE[a.policyAlias]!);
}
export function templateOf(key: string): EnemyTemplate | undefined {
  return Object.hasOwn(ENEMY_BATTLE, key) ? ENEMY_BATTLE[key] : registeredTemplates.get(key);
}

/** 缠斗用哪一招：妖雾 / 旧口径毒噬（sting，第一章青蛇）/ 新毒噬（其余） */
function grindMoveId(t: EnemyTemplate): string {
  return t.grindMove === 'mist' ? ENEMY_MOVES.mist : t.grindMove === 'sting' ? ENEMY_MOVES.sting : ENEMY_MOVES.venom;
}

function movesOf(t: EnemyTemplate | undefined): string[] {
  if (!t) return [];
  const out: string[] = [];
  if (t.styles.includes('brute')) out.push(ENEMY_MOVES.charge, ENEMY_MOVES.smash);
  if (t.styles.includes('grind')) out.push(grindMoveId(t));
  if (t.styles.includes('regen')) out.push(ENEMY_MOVES.lick);
  if (t.styles.includes('swift')) out.push(ENEMY_MOVES.flurry);
  return out;
}

/** 野物 → 参战者。气血 / 攻伐 / 浮动与 combat.beastCombatant 同口径（legacy：浮动 0~2 再 −2，下限 0；从不失手） */
export function enemyUnit(b: { key: string; name: string; hp: number; atk: number }): Unit {
  const t = templateOf(b.key);
  return {
    id: ENEMY_ID_PREFIX + b.key, side: 'enemy', name: b.name,
    hp: b.hp, hpMax: b.hp, mp: 0, mpMax: 0, atk: b.atk, magic: t?.magic ?? 0,
    def: t?.def ?? 0, res: t?.res ?? 0, acc: 0, eva: 0,
    dmg: { variance: 3, bias: -2, min: 0 }, flee: 0, affinity: {},
    ...(t ? { element: t.element } : {}),
    abilities: movesOf(t), items: {}, cooldowns: {}, statuses: [], shields: [], immuneUntil: {}, auto: false
  };
}

/** 迅捷对手让玩家更难抽身（入口在算玩家抽身率时减掉） */
export function fleeMalusOf(key: string): number {
  return templateOf(key)?.fleeMalus ?? 0;
}

/**
 * 出招策略（回合末定下一回合用）。优先级：蓄完势必重击 > 血低回血 > 逢 3 蓄势 > 缠斗 / 迅捷掷几率 > 普攻。
 * `s.round` 此时已是**下一回合**的回合号。
 */
export function enemyPolicy(s: Readonly<BattleState>, rand: () => number): Command {
  const e = s.enemy;
  const t = templateOf(e.id.startsWith(ENEMY_ID_PREFIX) ? e.id.slice(ENEMY_ID_PREFIX.length) : '');
  if (!t) return { t: 'attack' };
  const has = (id: string) => e.abilities.includes(id) && !(e.cooldowns[id] > 0);
  if (e.statuses.some((x) => x.id === 'charging') && has(ENEMY_MOVES.smash)) return { t: 'ability', id: ENEMY_MOVES.smash };
  if (t.styles.includes('regen') && e.hp < e.hpMax * REGEN_BELOW && has(ENEMY_MOVES.lick)) return { t: 'ability', id: ENEMY_MOVES.lick };
  if (t.styles.includes('brute') && s.round % BRUTE_EVERY === 0 && has(ENEMY_MOVES.charge)) return { t: 'ability', id: ENEMY_MOVES.charge };
  if (t.styles.includes('grind')) {
    const mv = grindMoveId(t);
    if (rand() < GRIND_CHANCE && has(mv)) return { t: 'ability', id: mv };
  }
  if (t.styles.includes('swift') && rand() < SWIFT_CHANCE && has(ENEMY_MOVES.flurry)) return { t: 'ability', id: ENEMY_MOVES.flurry };
  return { t: 'attack' };
}

/** 意图预告：同一场同一回合永远同一句（刷新不变）；文字不参与结算 */
export function intentView(battleId: string, s: Readonly<BattleState>): { text: string; hint?: string } | undefined {
  const cmd = s.enemyIntent;
  if (!cmd) return undefined;
  const key = cmd.t === 'ability' ? cmd.id : 'attack';
  const pool = INTENT_TEXT[key] ?? INTENT_TEXT['attack']!;
  let seed = 0;
  for (const ch of battleId) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const hint = INTENT_HINT[key];
  return { text: s.enemy.name + pickSeeded(pool, seed, s.round), ...(hint ? { hint } : {}) };
}
