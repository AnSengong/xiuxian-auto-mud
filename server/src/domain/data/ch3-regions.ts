/** CH3-G1: parent geography only. Public outlines never reveal child places or grant entry. */
import type { MapZone } from './map-groups.ts';

export const CH3_REGIONS = [
  { id: 'qinglan_foothills', title: '青云山麓', zones: ['qingshi', 'qingyun'], description: '旧镇与山门，向外接通商道。' },
  { id: 'qinglan_trade', title: '云集商道', zones: ['yunji', 'neighbor'], description: '坊市与河镇，往来群峰和泽边。' },
  { id: 'qinglan_peaks', title: '苍岭群峰', zones: ['cangling', 'foundation', 'golden', 'nascent', 'deity'], description: '山路深入群峰，北面残墟灵压沉重，更北的高原上灯火尽灭；险处仍须逐段探明。' },
  { id: 'qinglan_marsh', title: '黑水泽外缘', zones: ['heishui'], description: '泽岸水路，与官道和商道相连。' }
] as const satisfies readonly { id: string; title: string; zones: readonly MapZone[]; description: string }[];

export type RegionId = typeof CH3_REGIONS[number]['id'];
export function parentRegionOf(zone: string): RegionId | undefined {
  return CH3_REGIONS.find(r => (r.zones as readonly string[]).includes(zone))?.id;
}
