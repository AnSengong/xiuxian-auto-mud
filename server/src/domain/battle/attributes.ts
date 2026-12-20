/**
 * C2-93 玩家战斗属性的**唯一读口**（D-282 第 5 ~ 8 条 / D-286）。
 *
 * 法力 / 法抗都是**派生值**（不存档、无 Schema 变更、旧档自动按境界算出，不补任何奖励）：
 *   法力 = MAGIC_BY_REALM[境界] × 灵根灵力系数 + 根骨偏向（凡人 0）
 *   法抗 = floor(法力 × 0.25) + 已佩法衣 / 饰品的 res
 * 法宝：佩在法宝槽 ⇒ 攻伐（走 store.atkOf，按槽累加）、交手时多出 mpBonus 点灵力、可催动它登记的能力。
 */
import type { Player } from '../types.ts';
import { EQUIP_SLOTS } from '../types.ts';
import { ITEMS, MAGIC_BY_REALM, ROOTS, BODIES } from '../world-data.ts';
import { atkOf } from '../store.ts';
import { defenseOf, isWounded, WOUNDED_ACC } from '../combat.ts';
import { gongfaDef } from '../data/gongfa.ts';
import { foundationOf } from '../data/foundation.ts';
import { affinityOfRoot } from './elements.ts';
import { battleContent } from './content.ts';
import { advancedEffectsOf } from '../cultivation/stage-effects.ts';
import { goldenWeakMulOf } from '../cultivation/golden-weak.ts';
import { statusModsOf } from '../status.ts';
import type { Unit } from './types.ts';

/** 法抗 = 法力 × 这个系数（候选，C2-96 定稿） */
export const RES_FROM_MAGIC = 0.25;
/** 携带上限：交手时最多带几个主动能力（招式 + 法术；法宝催动另算） */
export const CARRY_LIMIT = 4;

export function magicOf(p: Player): number {
  const effects = advancedEffectsOf(p);
  if (p.realm < 1) return 0;
  const base = effects?.magicBase ?? MAGIC_BY_REALM[Math.min(p.realm, MAGIC_BY_REALM.length - 1)] ?? 0;
  const rootMp = ROOTS.find((r) => r.key === p.root)?.mp ?? 1;
  const bodyMp = BODIES.find((b) => b.key === p.body)?.mp ?? 0;
  const magicPct = statusModsOf(p).magicPct ?? 0;
  return Math.max(0, Math.round((Math.round(base * rootMp) + Math.sign(bodyMp)) * (1 + magicPct)));
}

export function resOf(p: Player): number {
  let r = Math.floor(magicOf(p) * RES_FROM_MAGIC);
  for (const slot of EQUIP_SLOTS) {
    const nm = p.equip?.[slot];
    if (nm) r += ITEMS[nm]?.res ?? 0;
  }
  return Math.max(0, r + (statusModsOf(p).resFlat ?? 0));
}

/** 已佩法宝（没有 / 不是法宝 ⇒ undefined） */
export function treasureOf(p: Player): { name: string; mpBonus: number; ability?: string } | undefined {
  const nm = p.equip?.treasure;
  const d = nm ? ITEMS[nm] : undefined;
  if (!nm || !d || d.slot !== 'treasure') return undefined;
  return { name: nm, mpBonus: d.mpBonus ?? 0, ...(d.battle ? { ability: d.battle } : {}) };
}

/** Battle-only reserves, once per correctly equipped item. Never write this into Player.mpMax. */
export function equipmentMpBonusOf(p: Player): number {
  const seen = new Set<string>();
  let bonus = 0;
  for (const slot of EQUIP_SLOTS) {
    const name = p.equip?.[slot], item = name ? ITEMS[name] : undefined;
    if (!name || !item || item.slot !== slot || seen.has(name)) continue;
    seen.add(name);
    if (typeof item.mpBonus === 'number' && Number.isFinite(item.mpBonus) && item.mpBonus > 0) bonus += item.mpBonus;
  }
  return bonus;
}

/** 习成的功法 / 法术解锁的能力（按习得顺序；内容表里没有的不算） */
export function unlockedAbilities(p: Player): string[] {
  const content = battleContent();
  const effects = advancedEffectsOf(p);
  const out: string[] = effects ? [effects.abilityId] : [];
  for (const key of p.arts ?? []) {
    for (const id of gongfaDef(key)?.unlocks ?? []) if (content.abilities.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/** 带进战斗的能力：玩家选过的（仍解锁的）；没选过 ⇒ 前 CARRY_LIMIT 个 */
export function carriedAbilities(p: Player): string[] {
  const unlocked = unlockedAbilities(p);
  const chosen = p.flags.battleCarry;
  const list = chosen ? chosen.filter((id) => unlocked.includes(id)) : unlocked;
  return list.slice(0, CARRY_LIMIT);
}

/** D-BATTLE-DEFAULT-MANUAL-01：自己选过就按选的；未选模式的新旧角色均默认逐回合。 */
export function battleModeOf(p: Player): 'auto' | 'manual' {
  const m = p.flags.battleMode;
  if (m === 'auto' || m === 'manual') return m;
  return 'manual';
}

/** ★ C2-95：战前准备视图（修行页渲染；数值、名称、能不能点都由这里给 —— 铁律 6） */
export interface BattlePrepView {
  mode: 'auto' | 'manual';
  modeLabel: string;
  modeAction: { type: 'battle_mode'; name: 'auto' | 'manual'; label: string };
  magic: number;
  res: number;
  treasure: string | null;
  limit: number;
  carried: number;
  abilities: Array<{ id: string; name: string; source: string; carried: boolean; mp?: number; cooldown?: number; desc: string; action: { type: 'battle_carry'; name: string }; canToggle: boolean }>;
}

const SOURCE_NAME: Record<string, string> = { art: '招式', spell: '法术', treasure: '法宝', talisman: '符箓', pill: '丹药', enemy: '' };

export function battlePrepViewOf(p: Player): BattlePrepView {
  const content = battleContent();
  const mode = battleModeOf(p);
  const carried = carriedAbilities(p);
  return {
    mode, modeLabel: mode === 'auto' ? '一键打完' : p.flags.battleTeach === true && !p.flags.battleMode ? '逐回合出招（首战练手）' : '逐回合出招',
    modeAction: mode === 'auto' ? { type: 'battle_mode', name: 'manual', label: '改为逐回合出招' } : { type: 'battle_mode', name: 'auto', label: '改为一键打完' },
    magic: magicOf(p), res: resOf(p), treasure: treasureOf(p)?.name ?? null,
    limit: CARRY_LIMIT, carried: carried.length,
    abilities: unlockedAbilities(p).map((id) => {
      const a = content.abilities.get(id)!;
      const on = carried.includes(id);
      return {
        id, name: a.name, source: SOURCE_NAME[a.source] ?? '', carried: on,
        ...(a.cost?.mp ? { mp: a.cost.mp } : {}), ...(a.cooldown ? { cooldown: a.cooldown } : {}),
        desc: (a.cost?.mp ? '耗灵力 ' + a.cost.mp : '不耗灵力') + (a.cooldown ? ' · 用后 ' + a.cooldown + ' 回合回气' : ''),
        action: { type: 'battle_carry', name: id }, canToggle: on || carried.length < CARRY_LIMIT
      };
    })
  };
}

export function parseBattleCarry(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length > CARRY_LIMIT || !raw.every((x) => typeof x === 'string')) return undefined;
  return [...new Set(raw as string[])];
}

/** 背包里能在交手时用的物品计数（丹药 / 符箓 —— 内容表里登记了 cost.item 的） */
export function battleItemCounts(p: Player): Record<string, number> {
  const usable = new Set<string>();
  for (const a of battleContent().abilities.values()) if (a.cost?.item) usable.add(a.cost.item);
  const out: Record<string, number> = {};
  for (const it of p.items) if (it.quest === undefined && it.n > 0 && usable.has(it.name)) out[it.name] = (out[it.name] ?? 0) + it.n;
  return out;
}

/**
 * 玩家 → 参战者。`flee` 由入口按玩家状态算好传进来（守身三式 / 轻身步 / 出身，与旧战斗同一条链）。
 * 命中修正、伤害浮动与 `combat.playerCombatant` 同口径（legacy：浮动 0~3 再 −1，下限 1）。
 */
export function playerUnit(p: Player, flee: number): Unit {
  const tr = treasureOf(p);
  const bonus = equipmentMpBonusOf(p);
  const abilities = carriedAbilities(p);
  /* ★ CH3-GOLDEN-CORE-01：虚弱（渡劫失败后七个世界日）战斗属性 ×0.8；不虚弱时 weak===1，下面全部逐字节不变 */
  const weak = goldenWeakMulOf(p);
  const w = (n: number): number => (weak === 1 ? n : Math.max(1, Math.round(n * weak)));
  if (tr?.ability && battleContent().abilities.has(tr.ability)) abilities.push(tr.ability);
  return {
    id: p.id, side: 'player', name: p.name,
    hp: weak === 1 ? p.hp : Math.min(p.hp, w(p.hpMax)), hpMax: w(p.hpMax), mp: weak === 1 ? p.mp + bonus : Math.min(p.mp + bonus, w(p.mpMax + bonus)), mpMax: w(p.mpMax + bonus),
    atk: w(atkOf(p)), magic: weak === 1 ? magicOf(p) : Math.round(magicOf(p) * weak), def: defenseOf(p), res: resOf(p),
    acc: isWounded(p) ? WOUNDED_ACC : 0, eva: 0,
    dmg: { variance: 4, bias: -1, min: 1 },
    flee, affinity: affinityOfRoot(p.root), abilities,
    items: battleItemCounts(p), cooldowns: {}, statuses: [], shields: [], immuneUntil: {},
    pillBonus: foundationOf(p).pillHeal, auto: false
  };
}
