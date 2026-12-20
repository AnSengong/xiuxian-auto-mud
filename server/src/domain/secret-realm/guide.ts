/** 已有认知的入口指引；不揭示地点、不授入境资格。 */
import type { Player } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { placeVisibleTo } from '../map-cognition.ts';
import { mapAccessOf } from '../world-atlas.ts';
import { allRealms } from './registry.ts';
import { entryLocOf } from './entry.ts';

export function realmEntryGuideOf(p: Player): string {
  // 剧情入口仍由原剧情线索告知，知道地名不等于知道那里有剧情秘境。
  const entries = [...new Set(allRealms().filter(d => d.open.kind !== 'event').map(d => entryLocOf(d, p)).filter((loc): loc is string => !!loc && placeVisibleTo(p, loc)))];
  if (!entries.length) return '尚未获知秘境入口。请从眼前出口逐段探索；查看地图不会获得认知或入境资格。';
  const places = entries.map(loc => {
    const access = mapAccessOf(p, loc);
    return LOCATIONS[loc]!.name + '（' + access.label + ('reason' in access ? '：' + access.reason : '') + '）';
  });
  return '已获知的秘境入口：' + places.join('、') + '。可在地图选看已知地点并沿原走法前往；入境仍须在入口核对令牌、开放时辰与次数。';
}
