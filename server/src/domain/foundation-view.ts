/** Public rule descriptions. Numeric calculations stay on the server. */
import type { Player } from './types.ts';
import { MORTAL_ART_FOUNDATION, MORTAL_MARK_FOUNDATION } from './data/foundation.ts';

const bodies: Record<string, string> = {
  mortal_bone: '凡骨不争奇巧，冲关失手时更能守住积累。',
  sword_bone: '剑骨渐成锋芒，修行到深处，攻伐会多一分长进。',
  heavy_marrow: '重髓沉稳，修仙之后气血长得更厚实。',
  jade_marrow: '玉髓经脉宽阔，灵力长得更足，打坐也更顺畅。',
  stone_skin: '石肤挨得住打，每次破境气血都多长一截。',
  light_bone: '轻身骨脚下灵便，遇敌抽身更有把握。',
  spirit_eye: '灵眼看得透，往后的感悟更容易积起来。',
  calm_vein: '静脉心气平稳，心魔更难乘虚而入。',
  pill_body: '药体化得开药力，服丹疗伤更见效。'
};
const origins: Record<string, string> = {
  orphan: '山下孤子的日子磨过心性，心魔更难乘虚而入。',
  apprentice: '药铺学徒识药知脉，服丹时更能化开药力。',
  escort: '镖局杂役走过险路，遇敌抽身更有把握。',
  castout: '破观弃徒记着旧日教诲，往后的感悟更容易积起来。',
  hunter: '猎户之子在山里摔打惯了，每次破境气血都多长一点。',
  scholar: '没落书香读过的书没白读，往后的感悟更容易积起来。',
  fisher: '渔家子见惯了风浪，心气稳，遇敌抽身也快一步。',
  peddler: '货郎之子会算账，入世时多带了些灵石。'
};
/** Each registered extension supplies its own public description. */
export const MORTAL_ART_TEXT: Record<string, readonly string[]> = {
  shoushen_sanshi: ['', '守身三式初成的护身底子，往后仍能养厚气血。',
    '守身三式练熟的护身底子，往后仍能养厚气血。', '守身三式练透的护身底子，往后仍能养厚气血。']
};
export const MORTAL_MARK_TEXT: Record<string, string> = {};
export function foundationViewOf(p: Player): { label: string; lines: string[] } | null {
  if (p.realm < 1) return null;
  const lines = [bodies[p.body], origins[p.origin]].filter((s): s is string => !!s);
  for (const [key, lv] of Object.entries(p.flags.foundation?.arts ?? {})) {
    if (Object.hasOwn(MORTAL_ART_FOUNDATION, key) && MORTAL_ART_TEXT[key]?.[lv]) lines.push(MORTAL_ART_TEXT[key]![lv]!);
  }
  for (const key of p.flags.foundation?.marks ?? []) {
    if (Object.hasOwn(MORTAL_MARK_FOUNDATION, key) && MORTAL_MARK_TEXT[key]) lines.push(MORTAL_MARK_TEXT[key]!);
  }
  lines.push('内力化作灵力，凡人时留下的底子随你继续修行。');
  return { label: '凡人底子', lines };
}
export function foundationEntryText(p: Player): string {
  const view = foundationViewOf(p);
  return view ? '凡人那几年留给你的东西\n' + view.lines.join('\n') : '';
}
