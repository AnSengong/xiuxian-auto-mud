/** C2-40b: remaining cast blueprints from docs/chapter2/design-v1.md.
 * These records are not registered NPCs. M4-B1 owns hesi/guxiaoman/shenqinghe.
 * Resolve placement against sect/region configuration and check live tier capacity
 * before integration. Knowledge, secrets, AI capabilities and numeric attributes
 * belong to their own contracts; none are granted by this catalogue.
 */
export interface Chapter2CastBlueprint {
  readonly key: string;
  readonly name: string;
  readonly sourceTier: 1 | 2;
  readonly scope: 'sect' | 'region';
  readonly role: string;
  readonly placementHint: string;
  readonly catchphrase: string;
}
import { ZONE_NAMES } from './zone-names.ts';

export const CHAPTER2_REMAINING_CAST: readonly Chapter2CastBlueprint[] = Object.freeze([
  { key: 'luyuanzhou', name: '陆远舟', sourceTier: 2, scope: 'sect', role: '外门同门', placementHint: '外门', catchphrase: '别耽误我修炼。' },
  { key: 'yezhiqiu', name: '叶知秋', sourceTier: 2, scope: 'sect', role: '外门同门', placementHint: '外门', catchphrase: '你也配？' },
  { key: 'hanzhao', name: '韩照', sourceTier: 2, scope: 'sect', role: '内门师兄', placementHint: '内门', catchphrase: '师弟有心了。' },
  { key: 'duheng', name: '杜衡', sourceTier: 1, scope: 'sect', role: '内门师兄', placementHint: '内门', catchphrase: '少打听。' },
  { key: 'wenshuyao', name: '温书遥', sourceTier: 1, scope: 'sect', role: '核心弟子', placementHint: '主峰', catchphrase: '不必多礼。' },
  { key: 'guisao', name: '桂嫂', sourceTier: 1, scope: 'sect', role: '膳堂厨娘', placementHint: '外门膳堂', catchphrase: '吃饭最要紧。' },
  { key: 'qinsu', name: '秦肃', sourceTier: 1, scope: 'sect', role: '执法堂弟子', placementHint: '执法堂门口', catchphrase: '门规第三条……' },
  { key: 'linmu', name: '林木', sourceTier: 1, scope: 'sect', role: '守山弟子', placementHint: '后山禁地边缘', catchphrase: '别往里走了。' },
  { key: 'huzhanggui', name: '胡掌柜', sourceTier: 1, scope: 'region', role: '坊市掌柜', placementHint: '坊市', catchphrase: '好货不等人。' },
  { key: 'laoge', name: '老葛', sourceTier: 1, scope: 'region', role: '采药人', placementHint: ZONE_NAMES.cangling + '山脚', catchphrase: '山里的东西，拿够就行。' },
].map(record => Object.freeze(record as Chapter2CastBlueprint)));
