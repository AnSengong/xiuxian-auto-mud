/** D-268: additive cultivation foundations. No IO, hidden birth attributes or first-chapter changes. */
import type { Player } from '../types.ts';
import { MARTIAL_FORMS, MORTAL_ART } from './chapter1.ts';

export interface FoundationMod {
  hpGrow: number; mpGrow: number; hpFlat: number; atkAtLv: readonly number[];
  cultMul: number; insightMul: number; lossMul: number; demonPct: number; pillHeal: number; flee: number;
}
export interface FoundationRecord { v: 1; at: number; arts: Record<string, number>; marks: string[] }
const empty = (): FoundationMod => ({ hpGrow: 0, mpGrow: 0, hpFlat: 0, atkAtLv: [], cultMul: 0,
  insightMul: 0, lossMul: 0, demonPct: 0, pillHeal: 0, flee: 0 });
export const FOUNDATION_CAPS = Object.freeze({ hpGrow: .5, mpGrow: .5, hpFlat: 12, cultMul: .15,
  insightMul: .3, lossMul: -.5, demonPct: -15, pillHeal: .5, flee: .85 });
export const BODY_FOUNDATION: Readonly<Record<string, Partial<FoundationMod>>> = {
  mortal_bone: { lossMul: -.2 }, sword_bone: { atkAtLv: [3, 6, 9] },
  heavy_marrow: { hpGrow: .25 }, jade_marrow: { mpGrow: .25, cultMul: .08 },
  /* ROLL-EXPANSION-01 */
  stone_skin: { hpFlat: 6 }, light_bone: { flee: .15 }, spirit_eye: { insightMul: .2 },
  calm_vein: { demonPct: -10 }, pill_body: { pillHeal: .3 }
};
export const ORIGIN_FOUNDATION: Readonly<Record<string, Partial<FoundationMod>>> = {
  orphan: { demonPct: -5 }, apprentice: { pillHeal: .2 }, escort: { flee: .10 }, castout: { insightMul: .15 },
  /* ROLL-EXPANSION-01（货郎之子的好处是多出来的灵石，这里不加） */
  hunter: { hpFlat: 4 }, scholar: { insightMul: .10 }, fisher: { demonPct: -3, flee: .05 }
};
export const MORTAL_ART_FOUNDATION: Readonly<Record<string, readonly Partial<FoundationMod>[]>> = {
  shoushen_sanshi: [{}, { hpFlat: 1 }, { hpFlat: 2 }, { hpFlat: 3 }]
};
/** Closed extension point; adding a mortal experience requires an independently reviewed row. */
export const MORTAL_MARK_FOUNDATION: Readonly<Record<string, Partial<FoundationMod>>> = {};
export function parseFoundation(raw: unknown): FoundationRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  if (Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null) return;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.at !== 'number' || !Number.isSafeInteger(r.at) || r.at < 0 ||
      !r.arts || typeof r.arts !== 'object' || Array.isArray(r.arts) || !Array.isArray(r.marks)) return;
  const arts: Record<string, number> = {};
  for (const [key, lv] of Object.entries(r.arts)) {
    const rows = Object.hasOwn(MORTAL_ART_FOUNDATION, key) ? MORTAL_ART_FOUNDATION[key] : undefined;
    if (rows && typeof lv === 'number' && Number.isInteger(lv) && lv >= 0 && lv < rows.length) arts[key] = lv;
  }
  return { v: 1, at: r.at, arts, marks: [...new Set(r.marks.filter((key): key is string =>
    typeof key === 'string' && Object.hasOwn(MORTAL_MARK_FOUNDATION, key)))] };
}
/** Called on entry to cultivation, or once for legacy cultivators on repository load. */
export function captureFoundation(p: Player, at: number): void {
  if (p.flags.foundation || p.realm < 1) return;
  const arts: Record<string, number> = {};
  if (p.flags.chapter1?.martial === MORTAL_ART.key) {
    const xp = p.flags.chapter1.martialXp ?? 0;
    arts[MORTAL_ART.key] = MARTIAL_FORMS.filter(f => xp >= f.need).length;
  }
  p.flags.foundation = { v: 1, at, arts, marks: [] };
}
export function foundationOf(p: Player): FoundationMod {
  const out = empty();
  if (p.realm < 1) return out;
  const apply = (m: Partial<FoundationMod> | undefined) => {
    if (!m) return;
    for (const key of Object.keys(out) as (keyof FoundationMod)[]) {
      if (key === 'atkAtLv') out.atkAtLv = [...new Set([...out.atkAtLv, ...(m.atkAtLv ?? [])])];
      else out[key] += m[key] ?? 0;
    }
  };
  apply(BODY_FOUNDATION[p.body]); apply(ORIGIN_FOUNDATION[p.origin]);
  for (const [key, lv] of Object.entries(p.flags.foundation?.arts ?? {}))
    if (Object.hasOwn(MORTAL_ART_FOUNDATION, key)) apply(MORTAL_ART_FOUNDATION[key]?.[lv]);
  for (const key of p.flags.foundation?.marks ?? [])
    if (Object.hasOwn(MORTAL_MARK_FOUNDATION, key)) apply(MORTAL_MARK_FOUNDATION[key]);
  for (const key of ['hpGrow', 'mpGrow', 'hpFlat', 'cultMul', 'insightMul', 'pillHeal', 'flee'] as const)
    out[key] = Math.min(FOUNDATION_CAPS[key], Math.max(0, out[key]));
  out.lossMul = Math.max(FOUNDATION_CAPS.lossMul, Math.min(0, out.lossMul));
  out.demonPct = Math.max(FOUNDATION_CAPS.demonPct, Math.min(0, out.demonPct));
  return out;
}
export const mpNameOf = (p: Pick<Player, 'realm'>): '内力' | '灵力' => p.realm >= 1 ? '灵力' : '内力';
