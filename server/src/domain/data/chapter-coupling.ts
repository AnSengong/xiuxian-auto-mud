import type { StoryChoice } from '../story-pack.ts';

export const COUPLING_WORLD_ID = 'shared';
export const MATERIAL_RECEIPT = '灵性材料收据';
/** Approved first version: finite lifetime milestones only, no repeatable sources or daily counters. */
export const REPUTATION_RULES = {
  maximum:100, letterThreshold:10, letterCost:8, exchangeThreshold:20, exchangeCost:30,
  sources:{
    'sweep:qi_early':6,'sweep:qi_middle':6,'sweep:qi_late':6,
    'sweep:foundation_early':6,'sweep:foundation_middle':6,'sweep:foundation_late':6,
    'sweep:golden_early':6,'sweep:golden_middle':6,'sweep:golden_late':6,
    first_course:3,first_clinic:2,caravan:1,chapter4:4,
    chapter5_route:3,chapter5_supply:3,chapter5_pact:5
  }
} as const;
export type ReputationMilestone=keyof typeof REPUTATION_RULES.sources;
export const GUIYUAN_POLICY={id:'coupling_guiyuan',revision:'v1',realDays:3 as const,maximumBySku:{guiyuan_lu:1}};
/** D1/D2 approved 2026-10-31. Frozen v1 promises; not repeatable sources. */
export const CHAPTER_RETURN_REWARDS={
 chapter4:{kind:'contribution',amount:15},
 route:{kind:'contribution',amount:15},
 supply:{kind:'construction',facility:'field',amount:10},
 pact:{kind:'construction',facility:'training',amount:10}
} as const;
export const RECEIPT_CHOICE: StoryChoice = {
  id: 'submit_receipt', label: '交出灵性材料收据，核对货目（消耗1张）',
  outcome: {
    before: '{actor:market}压住收据：“货目对得上。这张留在账里；收货人的来路，我仍不能替你下断语。”',
    inquiry: '{actor:market}压住收据：“货目对得上。这张留在账里；收货人的来路，我仍不能替你下断语。”',
    resolved: '{actor:market}压住收据：“货目对得上。这张留在账里；收货人的来路，我仍不能替你下断语。”'
  },
  grants: ['market_link']
};
