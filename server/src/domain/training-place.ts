/** T-221：现有地图内的修习场所，视图与动作共用，纯规则无IO。 */
import type { Player } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { SECTS, sectAtLocation } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
export type TrainingKind = 'quiet' | 'martial';
const PLACES = {
  quiet: [
    { loc: 'jiushi', name: '酒肆客舍', desc: '客舍里有一处安静角落，可静坐参悟。' },
    { loc: 'pomeao', name: '破庙偏殿', desc: '偏殿避风，远离林中兽径，可安坐运气。' },
    { loc: 'qingyun_men', name: '山门静处', desc: '山气清凉，牌坊内侧少有人经过，可在此收束心神。' },
    { loc: 'qingyun_dian', name: '问心殿静处', desc: '殿侧静处可收束心神，参悟功法。' }
  ],
  martial: [
    { loc: 'tiepu', name: '铁铺后院', desc: '后院留有平整空地，可练步法和拳脚，不妨碍炉前打铁。' },
    { loc: 'qingyun_yantai', name: '演武台', desc: '台面宽阔，适合演练拳脚和招式。' },
    { loc: 'qingyun_shilian', name: '试炼台空地', desc: '台边空地可演练招式，练武本身不会自动触发试炼。' }
  ]
} satisfies Record<TrainingKind, Array<{ loc: string; name: string; desc: string }>>;
function placesOf(kind: TrainingKind) { return kind === 'quiet' ? [...PLACES.quiet, ...Object.values(SECTS).map(c => ({ loc: c.departments.training, name: c.name + '修炼室', desc: '本宗修炼室可闭关，按设施等级取得加成。' }))] : PLACES.martial; }
/** ★ C2-11d：破境面板的「去静处」入口要知道有哪些静处（与判据同一份清单） */
export function trainingPlacesOf(kind: TrainingKind) { return placesOf(kind); }
/**
 * ★ EXP-SECT-CROSS-01 / SC-13：**这名玩家**看得到的静处清单。
 * 固定几处与青云（人人都知道）照旧；新增宗门（`expansion`）的修炼室只给本宗弟子——地图总览只下发「他认得名字」的地点，
 * 这里不许绕过它，否则没去过的宗门的宗名、地点 id、地点名会通过静处清单发给每一个人（实测：开关 OFF 时也发）。
 */
export function trainingPlacesFor(p: Player, kind: TrainingKind) {
  const own = sectRankOf(p) ? selectedSectId(p) : undefined;
  return placesOf(kind).filter((place) => { const sect = sectAtLocation(place.loc); return !sect || !sect.expansion || sect.id === own; });
}
export function trainingPlaceOf(loc: string, kind: TrainingKind) { return placesOf(kind).find(place => place.loc === loc); }
export function trainingRefusal(p: Player, kind: TrainingKind): string {
  const sect = sectAtLocation(p.loc);
  if (sect && (selectedSectId(p) !== sect.id || !sectRankOf(p))) return '须本宗弟子才能使用此处修习设施。';
  if (trainingPlaceOf(p.loc, kind)) return '';
  /* ★ C2-11d：本宗弟子先指本宗修炼室（名字从宗门配置取），与破境面板的去处入口一致 */
  const own = kind === 'quiet' && sectRankOf(p) ? SECTS[selectedSectId(p)]?.departments.training : undefined;
  if (own && LOCATIONS[own]) return '此处不宜静坐参悟或修炼。本宗' + LOCATIONS[own]!.name + '最清静，问心殿、山门也有静处。';
  return kind === 'quiet'
    ? '此处不宜静坐参悟或修炼。请去悦来酒肆的客舍、山间破庙的偏殿，或青云山门、问心殿的静处。'
    : '练武需要平整空地，不宜站在路上练。请去赵记铁匠铺后院，或青云宗的演武台、试炼台空地。';
}
export function trainingViewOf(p: Player) {
  const view = (kind: TrainingKind) => ({ allowed: !trainingRefusal(p, kind), current: trainingPlaceOf(p.loc, kind) ?? null,
    reason: trainingRefusal(p, kind), places: trainingPlacesFor(p, kind).map(place => ({ ...place, locationName: LOCATIONS[place.loc]!.name })) });
  return { quiet: view('quiet'), martial: view('martial') };
}
