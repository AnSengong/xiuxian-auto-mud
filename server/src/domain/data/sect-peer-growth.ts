/** C2-44 approved 2026-10-09: ordinary shared-world training; no private quest gates. */
export const SECT_PEER_GROWTH = {
  tidy_shared_tools: { version: 1, daysPerLayer: 24, capRealm: 3 },
  sort_public_scrolls: { version: 1, daysPerLayer: 36, capRealm: 3 },
  duty_inquiry: { version: 1, daysPerLayer: 48, capRealm: 2 },
  bottleneck_review: { version: 1, daysPerLayer: 48, capRealm: 4, review: '公开合练复盘中理顺了原先卡住的关口' },
  sparring_review: { version: 1, daysPerLayer: 36, capRealm: 4, review: '公开切磋复盘中修正了招式与运气方式' }
} as const;
export type PeerGrowthProfile = keyof typeof SECT_PEER_GROWTH;
export const PEER_GROWTH_CATCHUP_DAYS = 3;
