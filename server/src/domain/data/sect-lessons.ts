import type { GongfaDef } from './gongfa.ts';
import type { ItemDef } from '../types.ts';
/** C2-19: shared curriculum; NPCs and departments are resolved from SectConfig. */
export const SECT_LESSONS = {
  sect_breathing: { name: '清源吐纳诀', cost: 40, book: '《清源吐纳诀讲义》', cult: 1.4, unlocks: ['art_breath'],
    desc: '循经收气，先清源头再行周天。设为主修后用于修炼；习成不会自动替换已有主修。' },
  sect_vitality: { name: '培元功', cost: 50, book: '《培元功讲义》', cult: 1, hp: 12, unlocks: ['art_vital'],
    desc: '把散在四肢的气息慢慢收回根本。习成时气血上限增加十二，重复参悟不再增加。' },
  sect_edge: { name: '凝锋诀', cost: 60, book: '《凝锋诀讲义》', cult: 1, atk: 2, unlocks: ['art_edge'],
    desc: '临敌先稳住手腕，再把一线气息送到锋上。习成后攻伐增加二，与是否主修无关。' },
  sect_light_step: { name: '轻身步', cost: 50, book: '《轻身步讲义》', cult: 1, flee: .05, unlocks: ['art_step'],
    desc: '不争一时的先手，先给自己留一条退路。习成后更易从缠斗中抽身，不改闪避。' }
} as const;
export type SectLessonKey = keyof typeof SECT_LESSONS;
export const isSectLessonKey = (v: unknown): v is SectLessonKey => typeof v === 'string' && Object.hasOwn(SECT_LESSONS, v);
/**
 * ★ C2-93 / D-286：两门法术讲义 —— 走同一条「职责讲师收费 → 发讲义 → 静修处参悟」的研习路（铁律 9：按职责查人）。
 * 与基础功法分表：外门**免费选一部**只限基础功法；法术**不能设主修**、不改修炼倍率（spell: true）。
 * 费用为候选（下品灵石），随 C2-96 定稿。
 */
export const SECT_SPELLS = {
  spell_aegis: { name: '护体灵光', cost: 60, book: '《护体灵光诀》', cult: 1, spell: true, unlocks: ['spell_aegis'],
    desc: '把灵力铺在周身一寸，化作一层护盾（土）。强弱随法力。只在交手时用得上；不能设为主修。' },
  spell_firebolt: { name: '火弹术', cost: 60, book: '《火弹术诀》', cult: 1, spell: true, unlocks: ['spell_firebolt'],
    desc: '掐诀聚火，弹指打出（火）。伤害随法力，只被法抗化去，护具挡不住；中者还会灼烧两回合。不能设为主修。' }
} as const;
export type SectSpellKey = keyof typeof SECT_SPELLS;
export const isSectSpellKey = (v: unknown): v is SectSpellKey => typeof v === 'string' && Object.hasOwn(SECT_SPELLS, v);
/** 研习清单（功法 + 法术）的唯一读口 */
export type StudyKey = SectLessonKey | SectSpellKey;
export const isStudyKey = (v: unknown): v is StudyKey => isSectLessonKey(v) || isSectSpellKey(v);
export function studyRowOf(key: StudyKey): { name: string; cost: number; book: string; spell?: boolean } {
  return isSectLessonKey(key) ? SECT_LESSONS[key] : SECT_SPELLS[key];
}
export const SECT_GONGFA: Record<string, GongfaDef> = Object.fromEntries(Object.entries(SECT_LESSONS).map(([key, row]) =>
  [key, { ...row, key, grade: '下品', source: 'manual' as const }]));
export const SECT_SPELL_GONGFA: Record<string, GongfaDef> = Object.fromEntries(Object.entries(SECT_SPELLS).map(([key, row]) =>
  [key, { ...row, key, grade: '下品', source: 'manual' as const }]));
export const SECT_LESSON_ITEMS: Record<string, ItemDef> = Object.fromEntries([...Object.values(SECT_LESSONS), ...Object.values(SECT_SPELLS)].map(row =>
  [row.book, { key: row.book, type: 'mat' as const, price: 0, desc: '由本宗讲师或藏经阁发出的研习讲义；到可静修的地方参悟，不可出售。' }]));
