/** No official probability, duration or yield multiplier is supplied without approval. */
export type SectRumorKind = 'garden_yield' | 'mine_yield';
export interface SectRumorProfile {
  chance:number;
  entries:readonly {kind:SectRumorKind;days:number;factor:number}[];
}
const garden=['雨水失调','寒气侵田','虫害初起','土气失衡','山雾不散','药苗受寒','水渠淤塞','草木病弱','霜露过重','灵土疲乏'];
const mine=['矿脉新露','岩层松动','旧道疏通','矿砂积聚','石隙见矿','洞壁露晶','矿工探脉','泉水冲岩','碎石见晶','岩缝透光'];
/**
 * ★ 预设数表（AnSen 2026-10-08「先给一个预设值，按目前的属性信息」；候选，可整表替换）：
 *   · 几率 0.02 / 世界日：30 分钟一个世界日 ⇒ 每现实日约 1 条；同类不叠加、不续期。
 *   · 期限 48 世界日 ≈ 1 现实日：药田三现实日领一次 ⇒ 约三分之一的收成会赶上风声。
 *   · 药园 ×0.8（事由全是坏消息：虫害 / 寒气 / 雨水失调）：五级药田 5 → 4 株；日常 ×1 的照旧至少 1。
 *   · 灵矿 ×1.5（事由全是好消息：矿脉新露 / 石隙见矿）：「灵矿整理」的炼器材料 1 → 2（×1.2 会四舍五入回 1，感觉不到）。
 *   消费者在 sect-world-effects（C2-47b）：与灵气效果相乘，最少留 1。
 */
export const DEFAULT_SECT_RUMORS: SectRumorProfile = Object.freeze({
  chance: 0.02,
  entries: Object.freeze([
    Object.freeze({ kind: 'garden_yield' as const, days: 48, factor: 0.8 }),
    Object.freeze({ kind: 'mine_yield' as const, days: 48, factor: 1.5 })
  ])
});
export const SECT_RUMOR_TEMPLATES:Readonly<Record<SectRumorKind,readonly string[]>>={
 garden_yield:garden.flatMap(c=>[`${c}，药园收成有变。`,`${c}，管事正在照看药园。`,`${c}，药园近日须多留心。`]),
 mine_yield:mine.flatMap(c=>[`${c}，灵矿收成有变。`,`${c}，管事正在查看矿脉。`,`${c}，矿场近日有些动静。`]),
};
