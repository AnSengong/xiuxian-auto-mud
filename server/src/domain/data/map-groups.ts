import { DEITY_PLACEMENTS } from './deity-region.ts';
import { NASCENT_PLACEMENTS } from './nascent-region.ts';
import { PUBLIC_CLINICS } from './ch3-danxia-visitor.ts';
import type { SectConfig, SectDepartment } from './sects.ts';
import { CH2_PLACEMENTS } from './ch2-locations.ts';
import { ZONE_NAMES } from './zone-names.ts';
import { VISITOR_ACTIVITY_CONFIGS, visitorPlacements } from './ch3-visitor.ts';
import { CH3_PLACEMENTS } from './ch3-topology.ts';
import { CH3_FOUNDATION_PLACEMENTS } from './ch3-foundation-region.ts';
import { CH3_GOLDEN_PLACEMENTS } from './ch3-golden-region.ts';

export const MAP_ZONES = [
  /* ★ D-295：区域名字统一在 zone-names.ts（改名只改那一处） */
  { key: 'qingshi', title: ZONE_NAMES.qingshi },
  { key: 'qingyun', title: ZONE_NAMES.qingyun },
  { key: 'yunji', title: ZONE_NAMES.yunji },
  { key: 'cangling', title: ZONE_NAMES.cangling },
  { key: 'heishui', title: ZONE_NAMES.heishui },
  { key: 'neighbor', title: ZONE_NAMES.neighbor },
  { key: 'foundation', title: ZONE_NAMES.foundation },
  { key: 'golden', title: ZONE_NAMES.golden },
  { key: 'nascent', title: ZONE_NAMES.nascent },
  { key: 'deity', title: ZONE_NAMES.deity }
] as const;
export type MapZone = typeof MAP_ZONES[number]['key'];
export const SECT_MAP_SECTIONS = [
  { key: 'outer', title: '外门片', emptyText: '暂无地点信息。' },
  { key: 'court', title: '中庭片', emptyText: '暂无地点信息。' },
  { key: 'inner', title: '内门片', emptyText: '暂无地点信息。' },
  { key: 'back', title: '后山', emptyText: '暂无地点信息。' }
] as const;
export type SectMapSection = typeof SECT_MAP_SECTIONS[number]['key'];
export interface MapPlacement {
  locationId: string;
  landmark?: string;
  zone: MapZone;
  sectId?: string;
  subMap?: SectMapSection;
  /** An internal place may also be the external map's sect entrance. */
  entry?: boolean;
}
/** Existing chapter-one locations; river village stays in the existing town outskirts. */
export const BASE_MAP_PLACEMENTS: readonly MapPlacement[] = [
  ...['zhenzhong', 'jiushi', 'yaopu', 'tiepu', 'beimen', 'guandao', 'shanlin', 'pomeao', 'dongyi', 'qinghedu', 'hewan', 'wangyunpo']
    .map(locationId => ({ locationId, zone: 'qingshi' as const })),
  { locationId: 'shanxia', zone: 'qingyun' },
  { locationId: 'qingyun_men', zone: 'qingyun', sectId: 'qingyun', subMap: 'outer', entry: true },
  { locationId: 'qingyun_yantai', zone: 'qingyun', sectId: 'qingyun', subMap: 'outer' },
  { locationId: 'qingyun_shilian', zone: 'qingyun', sectId: 'qingyun', subMap: 'court' },
  { locationId: 'qingyun_dian', zone: 'qingyun', sectId: 'qingyun', subMap: 'court' },
  /* ★ C2-22 / D-292：第二章外部五区的地点（定义与区域归属在 data/ch2-locations.ts） */
  ...CH2_PLACEMENTS,
  ...VISITOR_ACTIVITY_CONFIGS.flatMap(visitorPlacements),
  ...CH3_PLACEMENTS,
  ...PUBLIC_CLINICS.flatMap(c=>[c.outer.id,c.service.id].map(locationId=>({locationId,zone:c.zone}))),
  ...CH3_FOUNDATION_PLACEMENTS,
  ...CH3_GOLDEN_PLACEMENTS,
  ...NASCENT_PLACEMENTS,
  ...DEITY_PLACEMENTS
];
/** Presentation only; no admission, route, movement or facility rules live here. */
export const DEPARTMENT_MAP_SECTIONS: Record<SectDepartment, SectMapSection> = {
  office: 'outer', garden: 'outer', mine: 'court', training: 'court',
  forge: 'court', pills: 'court', teaching: 'court', library: 'court',
  /* ★ C2-28 / D-298 */
  quarters: 'inner', archive: 'inner', discipline: 'inner', hall: 'inner',
  backhill: 'back', cliff: 'back', forbidden: 'back',
  /* ★ C2-21 / D-305 */
  chores: 'outer', canteen: 'outer', arena: 'outer'
};
/** Any new sect reuses this binding with its own department/location configuration. */
export function sectMapPlacements(sect: Pick<SectConfig, 'id' | 'departments'>, zone: MapZone): MapPlacement[] {
  return (Object.keys(DEPARTMENT_MAP_SECTIONS) as SectDepartment[]).map(department => ({
    locationId: sect.departments[department], landmark: department, zone, sectId: sect.id, subMap: DEPARTMENT_MAP_SECTIONS[department]
  }));
}
