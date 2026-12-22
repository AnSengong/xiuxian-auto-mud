/** CH3-G1 corridors. These add routes, not sect membership, secrets or autonomous NPC permissions. */
import type { ExitDir, LocationDef } from '../types.ts';
import type { MapPlacement } from './map-groups.ts';

export const CH3_LOCATIONS: Readonly<Record<string, LocationDef>> = {
  ch3_trade_post: {
    key: 'ch3_trade_post', name: '商道驿站', tag: '界', npcs: [],
    desc: '车辙在驿棚前分开。路牌立在井旁：西面的石路进山，东面的木栈道去泽岸，南路可回坊市。棚下留着空凳，赶路的人可在这里认路再走。',
    exits: { s: 'yj_shangdao', w: 'ch3_peak_pass', e: 'ch3_marsh_ferry' }
  },
  ch3_peak_pass: {
    key: 'ch3_peak_pass', name: '商旅山口', tag: '界', npcs: [],
    desc: '商旅在山口垒起避风石墙，东边回驿站，西边接苍岭旧山路。往西的抓痕越来越深；不愿冒险时，仍能循石路退回。',
    exits: { e: 'ch3_trade_post', w: 'cl_kou' }
  },
  ch3_marsh_ferry: {
    key: 'ch3_marsh_ferry', name: '泽边渡口', tag: '界', npcs: [],
    desc: '渡口旧船系在岸边，沿岸木栈道仍能通行。向西回商道驿站，向东接芦荡和旧官道；水雾更深处没有公开走法，先认清返回的路。',
    exits: { w: 'ch3_trade_post', e: 'hs_ludang' }
  }
};

export const CH3_LINKS: readonly { from: string; dir: ExitDir; to: string }[] = [
  { from: 'yj_shangdao', dir: 'n', to: 'ch3_trade_post' },
  { from: 'cl_kou', dir: 'e', to: 'ch3_peak_pass' },
  { from: 'hs_ludang', dir: 'w', to: 'ch3_marsh_ferry' }
];
export const CH3_PLACEMENTS: readonly MapPlacement[] = [
  { locationId: 'ch3_trade_post', zone: 'yunji' },
  { locationId: 'ch3_peak_pass', zone: 'cangling' },
  { locationId: 'ch3_marsh_ferry', zone: 'heishui' }
];

/** Returns a new map and new touched definitions; never mutates chapter-two source objects. */
export function withChapter3Routes(base: Record<string, LocationDef>): Record<string, LocationDef> {
  const result = { ...base };
  for (const [id, loc] of Object.entries(CH3_LOCATIONS)) {
    if (Object.hasOwn(result, id)) throw new Error('ch3_duplicate_location:' + id);
    result[id] = { ...loc, exits: { ...loc.exits }, npcs: [...loc.npcs] };
  }
  for (const link of CH3_LINKS) {
    const from = result[link.from];
    if (!from || from.exits[link.dir] !== undefined) throw new Error('ch3_occupied_exit:' + link.from + ':' + link.dir);
    result[link.from] = { ...from, exits: { ...from.exits, [link.dir]: link.to } };
  }
  const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
  for (const [id, loc] of Object.entries(CH3_LOCATIONS)) {
    for (const [dir, to] of Object.entries(loc.exits)) {
      if (!to || result[to]?.exits[reverse[dir as ExitDir]] !== id) throw new Error('ch3_nonreciprocal_route:' + id);
    }
  }
  return result;
}
