/** D-273: non-combat initial values. All valuations are lower-grade integers. */
export const SECT_RANK_NAMES = { registered: '记名弟子', outer: '外门弟子', inner: '内门弟子', true: '真传弟子' } as const;
export const SECT_RANK_HALF_MULTIPLIER = { registered: 1, outer: 4, inner: 8, true: 12 } as const;
export const FACILITIES = {
  training: { name: '修炼室', department: 'training' },
  vein: { name: '灵脉', department: 'mine' },
  field: { name: '药田', department: 'garden' }
} as const;
export type FacilityKey = keyof typeof FACILITIES;
export const FACILITY_THRESHOLDS = [25, 50, 90, 150] as const;
export const DONATION_TIERS = [1, 2, 4] as const;
export const SECT_DUTY = { days: 3, count: 5, stones: 20, contribution: 30 } as const;
export const SECT_DAILIES = {
  garden: { name: '药园照料', department: 'garden', steps: 1, stones: 8, contribution: 4, outer: false, material: '基础灵草' },
  mine: { name: '灵矿整理', department: 'mine', steps: 2, stones: 10, contribution: 5, outer: false, material: '炼器材料' },
  forge: { name: '器房备料', department: 'forge', steps: 3, stones: 15, contribution: 6, outer: true, material: '炼器材料' },
  garden_forge: { name: '药园器房联合差事', department: 'garden', steps: 4, stones: 23, contribution: 10, outer: true,
    material: '基础灵草', extraMaterial: '炼器材料', quotaCost: 2, completionCredit: 2 }
} as const;
export type SectDailyKey = keyof typeof SECT_DAILIES;
/** Q06 explicit policy: no automatic reward/composition of arbitrary recipes. */
export const SECT_WORK_DEPARTMENTS = {
  garden: ['garden'], mine: ['mine', 'mine'], forge: ['forge', 'forge', 'forge'],
  garden_forge: ['garden', 'forge', 'forge', 'forge']
} as const;
export const TOWN_FORGER = 'zhaotieshan';
export const TOWN_FORGE_LOCATION = 'tiepu';
export const ENHANCE_COSTS = {
  zhaotieshan: [{ grade: 'low', count: 20 }, { grade: 'low', count: 40 }, { grade: 'low', count: 150 }],
  sect: [{ grade: 'low', count: 15 }, { grade: 'low', count: 30 }, { grade: 'mid', count: 1 }]
} as const;
