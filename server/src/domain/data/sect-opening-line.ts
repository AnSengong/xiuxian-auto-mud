import type { QuestLineDef } from '../questline.ts';
import { economyOf } from '../sect-economy.ts';
import { SETTLEMENT_NODES } from './sect-settlement.ts';
import { openingVisibleTo, openingHintOf } from '../sect-opening.ts';
export const SECT_OPENING_LINE: QuestLineDef = {
  line: 'ch2', title: '入门第一天', showFromStart: true, visibleTo: openingVisibleTo,
  stages: SETTLEMENT_NODES.map((row, i) => ({ stage: i + 1, title: row.title, hint: row.instruction,
    hintOf: (_world, player) => player ? openingHintOf(player) : row.instruction,
    reached: ({ player }) => (economyOf(player).settlement?.stage ?? 0) >= i + 1,
    enter: () => [{ t: 'epic', text: `《入门第一天》：${row.title}已办妥。` }], quiet: true }))
};
