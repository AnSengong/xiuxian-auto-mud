/**
 * 战斗内容注册表的**唯一出口**（D-282）。
 *
 * 引擎只认 `BattleContent`；招式 / 法术 / 法宝 / 符箓 / 丹药由 C2-93 填进 `ABILITY_DEFS`，
 * 状态由 C2-93 / C2-94 填进 `STATUS_DEFS`，敌人出招策略由 C2-94 接 `enemyPolicy`。
 * 模块加载时跑一次 `validateContent`：坏配置直接抛错（不等开打才发现）。
 */
import type { AbilityDef, BattleContent, StatusDef } from './types.ts';
import { validateContent } from './engine.ts';
import { ITEMS } from '../world-data.ts';
import { CH3_FOUNDATION } from '../data/ch3-foundation.ts';
import { CH3_GOLDEN } from '../data/ch3-golden.ts';
import { ENEMY_ABILITIES, ENEMY_STATUSES, enemyPolicy } from './enemy.ts';
import { NPC_ID_PREFIX, MIRROR_ID_PREFIX, npcPolicy } from './npc-policy.ts';

/** 能力 id 前缀：由物品派生的能力（丹药）—— id = 'item:' + 物品名 */
export const ITEM_ABILITY_PREFIX = 'item:';

/**
 * 既有丹药 → 战斗能力（C2-93「既有丹药映射」提前到 C2-91：会话的实扣测试要用真物品）。
 * 口径与战斗外服药一致：回血 / 回灵数值取 ItemDef，丹药效力加成由单位的 pillBonus 乘上。
 */
function pillAbilities(): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const [name, d] of Object.entries(ITEMS)) {
    if (d.type !== 'use' || !(d.heal || d.mp)) continue;
    out.push({
      id: ITEM_ABILITY_PREFIX + name, name, source: 'pill', target: 'self', cost: { item: name },
      effects: [...(d.heal ? [{ t: 'heal' as const, flat: d.heal }] : []), ...(d.mp ? [{ t: 'restore_mp' as const, flat: d.mp }] : [])]
    });
  }
  return out;
}

/**
 * ★ C2-93 / D-286 第二章首批能力（数值全为候选，随 C2-96 定稿）。
 *   · 功法招式（art_*）：由 C2-19 四部功法 unlocks 解锁；
 *   · 法术（spell_*）：传功堂缴费研习的两门法术 unlocks 解锁；
 *   · 符箓（charm_*）：cost.item 登记物品，用一张扣一张；
 *   · 法宝催动（treasure_*）：佩在法宝槽才带进战斗。
 * 五行标签只给法术 / 符箓 / 法宝（D-282 第 6 条）；功法招式、普攻、丹药不带。
 */
const FIRST_BATCH: AbilityDef[] = [
  { id: CH3_FOUNDATION.abilityId, name: '筑基吐纳', source: 'art', target: 'self', cooldown: CH3_FOUNDATION.breathCooldown,
    effects: [{ t: 'restore_mp', flat: CH3_FOUNDATION.breathRestore }] },
  { id: CH3_GOLDEN.effects.abilityId, name: '金丹吐纳', source: 'art', target: 'self', cooldown: CH3_GOLDEN.effects.breathCooldown,
    effects: [{ t: 'restore_mp', flat: CH3_GOLDEN.effects.breathRestore }] },
  { id: 'art_edge', name: '凝锋一击', source: 'art', target: 'enemy', cost: { mp: 8 },
    effects: [{ t: 'damage', kind: 'body', power: 1.6 }] },
  { id: 'art_step', name: '踏影', source: 'art', target: 'self', cost: { mp: 6 }, cooldown: 3,
    effects: [{ t: 'status', id: 'step', rounds: 1 }] },
  { id: 'art_vital', name: '培元回气', source: 'art', target: 'self', cost: { mp: 10 }, cooldown: 4,
    effects: [{ t: 'heal', pctMax: 0.2 }] },
  { id: 'art_breath', name: '吐纳', source: 'art', target: 'self',
    effects: [{ t: 'restore_mp', pctMax: 0.25 }] },
  { id: 'spell_aegis', name: '护体灵光', source: 'spell', target: 'self', element: 'earth', cost: { mp: 12 }, cooldown: 3,
    effects: [{ t: 'shield', kind: 'aegis', pctMax: 0.1, magicScale: 1, rounds: 3 }] },
  { id: 'spell_firebolt', name: '火弹术', source: 'spell', target: 'enemy', element: 'fire', cost: { mp: 10 },
    effects: [{ t: 'damage', kind: 'spell', power: 1.5 }, { t: 'status', id: 'burn', rounds: 2 }] },
  { id: 'charm_guard', name: '护身符', source: 'talisman', target: 'self', element: 'earth', cost: { item: '护身符' },
    effects: [{ t: 'shield', kind: 'charm', flat: 15, rounds: 3 }] },
  { id: 'charm_fire', name: '火符', source: 'talisman', target: 'enemy', element: 'fire', sure: true, cost: { item: '火符' },
    effects: [{ t: 'damage', kind: 'fixed', value: 18 }] },
  { id: 'charm_bind', name: '定身符', source: 'talisman', target: 'enemy', element: 'wood', sure: true, cost: { item: '定身符' },
    effects: [{ t: 'status', id: 'bind', rounds: 2, chance: 0.6 }] },
  { id: 'treasure_jade_bead', name: '催动青玉珠', source: 'treasure', target: 'self', element: 'water', cost: { mp: 8 }, cooldown: 4,
    effects: [{ t: 'shield', kind: 'bead', pctMax: 0.12, rounds: 3 }] },
  { id: 'treasure_bronze_bell', name: '摇响铜铃', source: 'treasure', target: 'self', element: 'metal', cost: { mp: 6 }, cooldown: 3,
    effects: [{ t: 'dispel', category: 'debuff' }, { t: 'status', id: 'rally', rounds: 2 }] },
  /* ---------------- ★ C2-98：灵根向功法技 ---------------- */
  { id: 'art_flame_burst', name: '焚脉', source: 'art', target: 'enemy', cost: { mp: 12 }, cooldown: 3,
    effects: [{ t: 'damage', kind: 'body', power: 1.8 }, { t: 'status', id: 'burn', rounds: 2 }] },
  { id: 'art_wood_mend', name: '回春', source: 'art', target: 'self', cost: { mp: 10 }, cooldown: 4,
    effects: [{ t: 'heal', pctMax: 0.25 }] },
  { id: 'art_water_flow', name: '引流', source: 'art', target: 'self', cost: { mp: 6 }, cooldown: 3,
    effects: [{ t: 'restore_mp', pctMax: 0.30 }] },
  { id: 'art_metal_break', name: '破锋', source: 'art', target: 'enemy', cost: { mp: 10 }, cooldown: 2,
    effects: [{ t: 'damage', kind: 'body', power: 1.7 }] },
  { id: 'art_earth_guard', name: '土障', source: 'art', target: 'self', cost: { mp: 8 }, cooldown: 3,
    effects: [{ t: 'shield', kind: 'earth_guard', pctMax: 0.12, rounds: 2 }] },
  { id: 'art_ice_lock', name: '凝霜', source: 'art', target: 'enemy', cost: { mp: 12 }, cooldown: 4,
    effects: [{ t: 'damage', kind: 'spell', power: 1.4 }, { t: 'status', id: 'bind', rounds: 1, chance: 0.35 }] },
  { id: 'art_mixed_balance', name: '调和', source: 'art', target: 'self', cost: { mp: 8 }, cooldown: 4,
    effects: [{ t: 'heal', pctMax: 0.10 }, { t: 'restore_mp', pctMax: 0.15 }] },
  /* ---------------- ★ C2-98：灵根向法术（只被法抗化去） ---------------- */
  { id: 'spell_flame_lance', name: '烈焰枪', source: 'spell', target: 'enemy', element: 'fire', cost: { mp: 14 }, cooldown: 2,
    effects: [{ t: 'damage', kind: 'spell', power: 1.9 }, { t: 'status', id: 'burn', rounds: 2 }] },
  { id: 'spell_vine_bind', name: '缠藤术', source: 'spell', target: 'enemy', element: 'wood', cost: { mp: 12 }, cooldown: 3,
    effects: [{ t: 'damage', kind: 'spell', power: 1.1 }, { t: 'status', id: 'bind', rounds: 1, chance: 0.5 }] },
  { id: 'spell_water_shield', name: '水幕术', source: 'spell', target: 'self', element: 'water', cost: { mp: 12 }, cooldown: 3,
    effects: [{ t: 'shield', kind: 'water_veil', pctMax: 0.14, magicScale: 1, rounds: 3 }, { t: 'dispel', category: 'debuff' }] },
  { id: 'spell_metal_pierce', name: '金锋术', source: 'spell', target: 'enemy', element: 'metal', cost: { mp: 13 }, cooldown: 2,
    effects: [{ t: 'damage', kind: 'spell', power: 1.7 }] },
  { id: 'spell_earth_wall', name: '土墙术', source: 'spell', target: 'self', element: 'earth', cost: { mp: 12 }, cooldown: 4,
    effects: [{ t: 'shield', kind: 'earth_wall', pctMax: 0.18, magicScale: 1, rounds: 3 }] },
  { id: 'spell_ice_needle', name: '冰针术', source: 'spell', target: 'enemy', element: 'water', cost: { mp: 15 }, cooldown: 3,
    effects: [{ t: 'damage', kind: 'spell', power: 1.5 }, { t: 'status', id: 'bind', rounds: 1, chance: 0.4 }] },
  { id: 'spell_chaos_bolt', name: '混元弹', source: 'spell', target: 'enemy', element: 'earth', cost: { mp: 10 }, cooldown: 1,
    effects: [{ t: 'damage', kind: 'spell', power: 1.3 }] },
  /* ---------------- ★ C2-98：法宝催动 ---------------- */
  { id: 'treasure_spirit_orb', name: '催动聚灵珠', source: 'treasure', target: 'self', element: 'wood', cost: { mp: 8 }, cooldown: 4,
    effects: [{ t: 'shield', kind: 'spirit_orb', pctMax: 0.10, rounds: 3 }, { t: 'restore_mp', pctMax: 0.15 }] },
  { id: 'treasure_water_orb', name: '催动玄水珠', source: 'treasure', target: 'self', element: 'water', cost: { mp: 10 }, cooldown: 4,
    effects: [{ t: 'shield', kind: 'water_orb', pctMax: 0.18, rounds: 3 }, { t: 'dispel', category: 'debuff' }] },
  { id: 'treasure_primordial', name: '催动乾元珠', source: 'treasure', target: 'self', element: 'earth', cost: { mp: 12 }, cooldown: 5,
    effects: [{ t: 'shield', kind: 'primordial', pctMax: 0.25, rounds: 3 }, { t: 'status', id: 'rally', rounds: 2 }] }
];

export const ABILITY_DEFS: readonly AbilityDef[] = [...pillAbilities(), ...FIRST_BATCH, ...ENEMY_ABILITIES];
export const STATUS_DEFS: readonly StatusDef[] = [
  { id: 'step', name: '踏影', category: 'buff', mods: { eva: 0.4, flee: 0.2 } },
  { id: 'burn', name: '灼烧', category: 'dot', dot: { flat: 3 } },
  { id: 'bind', name: '定身', category: 'control', skipAction: true, immuneAfter: 1 },
  { id: 'rally', name: '振奋', category: 'buff', mods: { atkPct: 0.2 } },
  ...ENEMY_STATUSES
];

const CONTENT: BattleContent = {
  abilities: new Map(ABILITY_DEFS.map((a) => [a.id, a])),
  statuses: new Map(STATUS_DEFS.map((s) => [s.id, s])),
  /* ★ CH3-SPAR-01：NPC 切磋对手（id 以 npc: 开头）按名册功法出招，其余仍是野物打法模板 */
  enemyPolicy: (s, rand) => (s.enemy.id.startsWith(NPC_ID_PREFIX) || s.enemy.id.startsWith(MIRROR_ID_PREFIX) ? npcPolicy(s, rand, CONTENT.abilities) : enemyPolicy(s, rand))
};

const errs = validateContent(CONTENT);
if (errs.length) throw new Error('battle content invalid: ' + errs.join('; '));

export function battleContent(): BattleContent {
  return CONTENT;
}

/** Host preparation validates the combined table before publishing any ability. */
export function registerBattleAbilities(defs:readonly AbilityDef[]):void {
  const combined=new Map(CONTENT.abilities);
  for(const def of defs){const old=combined.get(def.id);if(old&&JSON.stringify(old)!==JSON.stringify(def))throw new Error('ability collision: '+def.id);combined.set(def.id,def);}
  const errors=validateContent({...CONTENT,abilities:combined});
  if(errors.length)throw new Error('battle content invalid: '+errors.join('; '));
  for(const def of defs){if(!CONTENT.abilities.has(def.id))(ABILITY_DEFS as AbilityDef[]).push(def);(CONTENT.abilities as Map<string,AbilityDef>).set(def.id,def);}
}
