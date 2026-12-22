/** G5-DATA: isolated author configuration. Importing this file registers nothing. */
import type { ExitDir, LocationDef, NpcDef, NpcPast } from '../types.ts';
import type { SocialProfile } from './social.ts';
import type { MapPlacement, MapZone } from './map-groups.ts';

export type ClinicDuty = 'reception' | 'medical' | 'herbs';
export type ClinicWork = 'check_register' | 'check_sign';
export interface PublicClinicConfig {
  version: 1;
  id: string;
  hostSectId: string;
  title: string;
  zone: MapZone;
  anchor: { locationId: string; dir: ExitDir };
  serviceDir: ExitDir;
  outer: { id: string; name: string; desc: string };
  service: { id: string; name: string; desc: string };
  staff: Record<ClinicDuty, { id: string; name: string; desc: string; lines: string[] }>;
  materials: readonly string[];
  work: Record<ClinicWork, { title: string; inspectAt: 'outer' | 'service'; instruction: string }>;
}
const REVERSE: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
const ID = /^[a-z][a-z0-9_]{0,63}$/;
const DUTIES: readonly ClinicDuty[] = ['reception', 'medical', 'herbs'];
const WORK: readonly ClinicWork[] = ['check_register', 'check_sign'];

/** Names and biographies are the v1 author proposal for isolated verification, not live history. */
export const DANXIA_VISITOR: PublicClinicConfig = {
  version: 1, id: 'danxia_visitor', hostSectId: 'danxia', title: '丹霞谷公共访客服务', zone: 'heishui',
  anchor: { locationId: 'ch3_marsh_ferry', dir: 'n' }, serviceDir: 'e',
  outer: { id: 'ch3_valley_outer', name: '丹霞谷外坊',
    desc: '泽岸支路通到外坊。南路回泽边渡口，东边是济人棚；公共协助不授宗籍、内门或师承。' },
  service: { id: 'ch3_valley_aid', name: '济人棚',
    desc: '登记案与引导牌放在棚下，西路回外坊。先查看有来源的工作单，再决定是否协助；暂无工作时可直接返回。' },
  staff: {
    reception: { id: 'danxia_reception', name: '陈芷',
      desc: '接待与问路。曾整理渡口求助登记，习惯先说明要去哪里办理。',
      lines: ['先说你要问路、核对药材，还是协助接待。', '这里是公共外坊；内门与拜师仍须本宗合法资格。'] },
    medical: { id: 'danxia_medical_steward', name: '温照',
      desc: '医务物资执事。见过用途不明的药包，从此先核对登记再接收。',
      lines: ['查看工作单后再决定顺序，暂不承诺也可以。', '协助核对登记不收药材，也不当作已救治一人。'] },
    herbs: { id: 'danxia_herb_clerk', name: '秦素',
      desc: '药材记录员。习惯分清可靠出处与猜测，不知道的事不作保证。',
      lines: ['药材确实存在，不等于我知道你在哪里得来。', '消息有来处才可核对；过时与不知都要说明。'] }
  },
  materials: ['基础灵草', '雾隐草'],
  work: {
    check_register: { title: '先核对药材登记', inspectAt: 'service', instruction: '到济人棚查看工作单对应登记，再向医务执事交回核对结果。' },
    check_sign: { title: '先检查求助引导牌', inspectAt: 'outer', instruction: '到外坊检查返回与办理方向，再向济人棚医务执事交回检查结果。' }
  }
};

/** Reject bad author configuration before creating any projection or touching host maps. */
export function validatePublicClinic(c: PublicClinicConfig): void {
  const ids = [c.id, c.hostSectId, c.anchor.locationId, c.outer.id, c.service.id, ...DUTIES.map(d => c.staff[d]?.id)];
  if (c.version !== 1 || ids.some(id => typeof id !== 'string' || !ID.test(id))
    || new Set(ids).size !== ids.length || !Object.hasOwn(REVERSE, c.anchor.dir)
    || !Object.hasOwn(REVERSE, c.serviceDir) || c.serviceDir === REVERSE[c.anchor.dir]
    || !['qingshi', 'qingyun', 'yunji', 'neighbor', 'cangling', 'heishui'].includes(c.zone)
    || ![c.title, c.outer.name, c.outer.desc, c.service.name, c.service.desc,
      ...DUTIES.flatMap(d => [c.staff[d]?.name, c.staff[d]?.desc, ...(c.staff[d]?.lines ?? [])]),
      ...WORK.flatMap(w => [c.work[w]?.title, c.work[w]?.instruction])].every(x => typeof x === 'string' && x.trim().length > 0 && x.length <= 240)
    || DUTIES.some(d => !Array.isArray(c.staff[d]?.lines) || c.staff[d].lines.length < 2)
    || !Array.isArray(c.materials) || c.materials.length !== 2 || new Set(c.materials).size !== 2
    || !c.materials.every(x => typeof x === 'string' && x.length > 0 && x.length <= 32)
    || c.work.check_register.inspectAt !== 'service' || c.work.check_sign.inspectAt !== 'outer') {
    throw Error('invalid_public_clinic_config');
  }
}

export function publicClinicLocations(c: PublicClinicConfig): Record<string, LocationDef> {
  validatePublicClinic(c);
  return {
    [c.outer.id]: { key: c.outer.id, name: c.outer.name, desc: c.outer.desc, tag: '界',
      npcs: [c.staff.reception.id], exits: { [REVERSE[c.anchor.dir]]: c.anchor.locationId, [c.serviceDir]: c.service.id } },
    [c.service.id]: { key: c.service.id, name: c.service.name, desc: c.service.desc, tag: '界',
      npcs: [c.staff.medical.id, c.staff.herbs.id], exits: { [REVERSE[c.serviceDir]]: c.outer.id } }
  };
}
export function publicClinicNpcs(c: PublicClinicConfig): Record<string, NpcDef> {
  validatePublicClinic(c);
  return Object.fromEntries(DUTIES.map(d => {
    const s = c.staff[d], loc = d === 'reception' ? c.outer.id : c.service.id;
    return [s.id, { key: s.id, name: s.name, desc: s.desc, lines: [...s.lines], tier: 1, loc, home: loc, anchored: true }];
  }));
}
/** One atomic pure overlay; no writes to the global world/sect/NPC registry. */
export function withPublicClinic(
  base: { locations: Record<string, LocationDef>; npcs: Record<string, NpcDef>; placements: readonly MapPlacement[] },
  c: PublicClinicConfig
): { locations: Record<string, LocationDef>; npcs: Record<string, NpcDef>; placements: MapPlacement[] } {
  const locations = publicClinicLocations(c), npcs = publicClinicNpcs(c), anchor = base.locations[c.anchor.locationId];
  if (!anchor || anchor.exits[c.anchor.dir] !== undefined) throw Error('clinic_occupied_exit');
  if (Object.keys(locations).some(id => Object.hasOwn(base.locations, id))) throw Error('clinic_duplicate_location');
  if (Object.keys(npcs).some(id => Object.hasOwn(base.npcs, id))) throw Error('clinic_duplicate_npc');
  if (base.placements.some(p => Object.hasOwn(locations, p.locationId))) throw Error('clinic_duplicate_placement');
  const result = {
    locations: { ...base.locations, ...locations, [c.anchor.locationId]: {
      ...anchor, npcs: [...anchor.npcs], exits: { ...anchor.exits, [c.anchor.dir]: c.outer.id }
    } },
    npcs: { ...base.npcs, ...npcs },
    placements: [...base.placements, ...Object.keys(locations).map(locationId => ({ locationId, zone: c.zone }))]
  };
  for (const [id, loc] of Object.entries(locations)) for (const [dir, to] of Object.entries(loc.exits)) {
    if (!to || result.locations[to]?.exits[REVERSE[dir as ExitDir]] !== id) throw Error('clinic_nonreciprocal_route');
  }
  return result;
}

/** Public services are independent of formal sect membership configuration. */
export const PUBLIC_CLINICS: readonly PublicClinicConfig[] = [DANXIA_VISITOR];

/** Character-only author data stays outside the persisted work recipe/configRef. */
export const PUBLIC_CLINIC_CHARACTERS: Readonly<Record<string, {
  strangerLabel: string; profile: SocialProfile; past: Omit<NpcPast, 'suite'>;
}>> = {
  [DANXIA_VISITOR.staff.reception.id]: {
    strangerLabel: '守着登记案的接待人',
    profile: { role: 'official', duty: '接待访客与指路', busy: 0, departs: false },
    past: { former: '渡口登记帮手', bio: '曾帮渡口整理求助登记，习惯先问清来意再指路。', oldEvent: '见过求助者因指路含糊而来回奔走，此后总把办理地点说明白。', tell: '“从前在渡口帮着登记，最怕让人白跑。”', catchphrase: '“先说清要去哪里。”', quirk: '说完方向后，用指尖沿引导牌再比一遍。' }
  },
  [DANXIA_VISITOR.staff.medical.id]: {
    strangerLabel: '核对药包的物资执事',
    profile: { role: 'official', duty: '核对医务物资登记', busy: 0, departs: false },
    past: { former: '药包整理人', bio: '做过医务物资的整理，接收前总先核对登记。', oldEvent: '曾碰到用途不明的药包，追查清楚前一直单独存放。', tell: '“药包上写得含糊，我便先搁下核对。”', catchphrase: '“来处和用途，先对清楚。”', quirk: '把待核的签条与已核的分开放好。' }
  },
  [DANXIA_VISITOR.staff.herbs.id]: {
    strangerLabel: '翻看药材簿的记录员',
    profile: { role: 'official', duty: '记录药材出处', busy: 0, departs: false },
    past: { former: '药材抄录人', bio: '从抄录药材簿做起，习惯把出处与猜测分开记。', oldEvent: '核对旧簿时见过传言被当成出处，自此遇到不明之处便留白。', tell: '“抄簿时吃过含糊的亏，不知道的便写不知道。”', catchphrase: '“有来处，才好核对。”', quirk: '落笔前先在簿页边上点一下。' }
  }
};
