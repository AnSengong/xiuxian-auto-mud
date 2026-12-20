/**
 * 五行灵根亲和表（D-282 第 6 条 · AnSen 2026-10-05）。
 *
 * 与自己灵根同属的法术 / 法宝 / 符箓，效果强度 × (1 + 亲和)。
 * 新灵根、新元素只改这张表。键 = `world-data.ts` ROOTS 的 key。
 *
 * ★ D-COMBAT-DEPTH-01（AnSen 2026-10-30）：敌人的五行标签**轻量生效**——带五行的招式打中「被它克制」的对手，
 * 伤害 × (1 + `ELEMENT_EDGE`)；**只加不减**（被克制的一方不吃减益，对手没有五行标签 / 招式没有五行 = 与旧口径逐字相同）。
 */
import type { Element } from './types.ts';
import { ELEMENTS } from './types.ts';

/** 五行相克：键克值（金克木、木克土、土克水、水克火、火克金） */
export const OVERCOMES: Readonly<Record<Element, Element>> = {
  metal: 'wood', wood: 'earth', earth: 'water', water: 'fire', fire: 'metal'
};
/**
 * 克制加成。推演 S4：0.15 时凝锋一击（无五行）始终强于克制后的火弹术、几乎不翻转选择；0.25 时高层（炼气 7～9）
 * 克制后的火弹术与凝锋持平，才真正成为「看对手选招」。AnSen 2026-10-30 同意提到 0.25。
 */
export const ELEMENT_EDGE = 0.25;
export const ELEMENT_NAME: Readonly<Record<Element, string>> = { metal: '金', wood: '木', water: '水', fire: '火', earth: '土' };

/** 攻方招式五行 vs 守方五行：克制 ⇒ ELEMENT_EDGE，否则 0（任一方没有标签也是 0） */
export function elementEdge(attack: Element | undefined, target: Element | undefined): number {
  return attack && target && OVERCOMES[attack] === target ? ELEMENT_EDGE : 0;
}

/** 克制某五行的那一行（「畏火」的火）：给界面提示用 */
export function weakAgainst(target: Element): Element {
  return ELEMENTS.find((e) => OVERCOMES[e] === target)!;
}

const all = (v: number): Record<Element, number> =>
  Object.fromEntries(ELEMENTS.map((e) => [e, v])) as Record<Element, number>;

export const ROOT_AFFINITY: Readonly<Record<string, Readonly<Partial<Record<Element, number>>>>> = {
  fire: { fire: 0.10 },
  wood: { wood: 0.10 },
  water_metal: { water: 0.10, metal: 0.10 },
  mixed: all(0.05),
  crippled: all(0.03),
  /* ROLL-EXPANSION-01：新灵根只用现有五行，不新增元素 */
  metal: { metal: 0.10 },
  water: { water: 0.10 },
  earth: { earth: 0.10 },
  ice: { water: 0.15 },
  wood_fire: { wood: 0.10, fire: 0.10 },
  earth_metal: { earth: 0.10, metal: 0.10 },
  water_wood: { water: 0.10, wood: 0.10 },
  trio_mwe: { metal: 0.06, water: 0.06, earth: 0.06 },
  trio_wfe: { wood: 0.06, fire: 0.06, earth: 0.06 }
};

/** 未登记的灵根 ⇒ 无亲和（不猜） */
export function affinityOfRoot(root: string): Partial<Record<Element, number>> {
  return { ...(ROOT_AFFINITY[root] ?? {}) };
}
