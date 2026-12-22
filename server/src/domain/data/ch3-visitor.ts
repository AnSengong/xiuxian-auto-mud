/** CH3-G3-V-DATA: public activities only. This is not a sect admission registry. */
import type { ExitDir, LocationDef, NpcDef, NpcPast } from '../types.ts';
import type { SocialProfile } from './social.ts';
import type { MapPlacement, MapZone } from './map-groups.ts';
import type { BattleRules } from '../battle/types.ts';
import type { EnemyTemplate } from './enemy-battle.ts';

export interface VisitorActivityConfig {
  readonly version: 1;
  readonly id: string;
  readonly hostSectId: string;
  readonly title: string;
  readonly anchor: Readonly<{ locationId: string; dir: ExitDir }>;
  readonly zone: MapZone;
  readonly outer: Readonly<{ id: string; name: string; desc: string }>;
  readonly ring: Readonly<{ id: string; name: string; desc: string }>;
  readonly attendant: Readonly<{ id: string; name: string; desc: string; strangerLabel: string; profile: SocialProfile; past: Omit<NpcPast,'suite'> }>;
  readonly opponent: Readonly<{ key: string; hp: number; atk: number; def: number; res: number }>;
}
export const VISITOR_BATTLE_KIND = 'ch3_visitor_spar';
export const VISITOR_HISTORY_LIMIT = 20;
export const VISITOR_MAX_ROUNDS = 10;
const REVERSE: Readonly<Record<ExitDir, ExitDir>> = { n:'s', s:'n', e:'w', w:'e' };
const ID = /^[a-z][a-z0-9_]{0,63}$/;

export const SWORD_VISITOR: VisitorActivityConfig = Object.freeze({
  version:1, id:'sword_visitor', hostSectId:'cangling_sword', title:'苍岭剑阁访客试剑',
  anchor:Object.freeze({locationId:'cl_gudao',dir:'w'}), zone:'cangling',
  outer:Object.freeze({id:'ch3_sword_outer',name:'剑阁外院',desc:'古道西侧的石阶通到一座开敞外院。东路仍回苍岭古道，北面是试剑坪。执事在此接待访客，只论试剑；宗籍、内门和师承另有规矩。'}),
  ring:Object.freeze({id:'ch3_sword_ring',name:'试剑坪',desc:'坪上收着锋刃，以十个照面见招。先在外院确认规则再上坪；胜负或认输之后都回外院。'}),
  attendant:Object.freeze({id:'ch3_sword_steward',name:'剑阁试剑执事',desc:'负责接待与陪练的剑阁执事。按约收手，不授宗籍或师徒名分。',strangerLabel:'拿木剑的陪练执事',
    profile:{role:'official' as const,duty:'接待访客与陪练',busy:0 as const,departs:false},
    past:{former:'外院陪练',bio:'起初负责收拾试剑器具，熟悉收手的规矩后，才接待来访的修士。',oldEvent:'见过来客因好胜忘了收手，从那以后总先说明认输的约定。',tell:'“试招是为了看清自己，不是为了伤人。”',catchphrase:'“先说规矩，再看招式。”',quirk:'把木剑横放在案上，检查边缘有没有毛刺。'}}),
  opponent:Object.freeze({key:'ch3_sword_spar',hp:180,atk:18,def:4,res:5})
});
export const VISITOR_ACTIVITY_CONFIGS:readonly VisitorActivityConfig[]=[SWORD_VISITOR];

/** Reject malformed author/test configurations before allocating any world objects. */
export function validateVisitorConfig(c: VisitorActivityConfig): void {
  if(c.version!==1 || ![c.id,c.hostSectId,c.anchor.locationId,c.outer.id,c.ring.id,c.attendant.id,c.opponent.key].every(x=>ID.test(x))
    || !Object.hasOwn(REVERSE,c.anchor.dir) || !['qingshi','qingyun','yunji','cangling','heishui','neighbor'].includes(c.zone)
    || new Set([c.anchor.locationId,c.outer.id,c.ring.id]).size!==3
    || ![c.title,c.outer.name,c.outer.desc,c.ring.name,c.ring.desc,c.attendant.name,c.attendant.desc].every(x=>typeof x==='string' && x.length>0 && x.length<=1000)
    || ![c.opponent.hp,c.opponent.atk,c.opponent.def,c.opponent.res].every(x=>Number.isSafeInteger(x) && x>=0) || c.opponent.hp<=0)
    throw Error('invalid_visitor_config');
}
export function visitorBattleRules(): BattleRules {
  return {lethal:false,allowFlee:true,maxRounds:VISITOR_MAX_ROUNDS,bannedSources:['pill','talisman']};
}
/** Dedicated enemy style registration for I; never add this opponent to BEASTS. */
export function visitorEnemyTemplates(c: VisitorActivityConfig): Record<string, EnemyTemplate> {
  validateVisitorConfig(c);
  return {[c.opponent.key]:{def:c.opponent.def,res:c.opponent.res,element:'metal',styles:['brute']}};
}
export function visitorLocations(c: VisitorActivityConfig): Record<string,LocationDef> {
  validateVisitorConfig(c);
  const ringDir=REVERSE[c.anchor.dir]==='n'?'w':'n';
  return {
    [c.outer.id]:{key:c.outer.id,name:c.outer.name,desc:c.outer.desc,tag:'界',npcs:[c.attendant.id],exits:{[REVERSE[c.anchor.dir]]:c.anchor.locationId,[ringDir]:c.ring.id}},
    [c.ring.id]:{key:c.ring.id,name:c.ring.name,desc:c.ring.desc,tag:'界',npcs:[],exits:{[REVERSE[ringDir]]:c.outer.id}}
  };
}
export function visitorNpcs(c: VisitorActivityConfig): Record<string,NpcDef> {
  validateVisitorConfig(c);
  return {[c.attendant.id]:{key:c.attendant.id,name:c.attendant.name,desc:c.attendant.desc,tier:1,loc:c.outer.id,home:c.outer.id,anchored:true,
    lines:['试剑不问宗籍。先看清规则，再上坪。','十个照面，分出胜负便收手；你若认输，也马上停。','这里不收徒，也不替任何宗门授内门身份。']}};
}
export function visitorPlacements(c: VisitorActivityConfig): MapPlacement[] {
  validateVisitorConfig(c);
  // Public placements have no sectId/subMap: an outline does not grant private entry.
  return [{locationId:c.outer.id,zone:c.zone},{locationId:c.ring.id,zone:c.zone}];
}
export function withVisitorNpcs(base:Record<string,NpcDef>,c:VisitorActivityConfig):Record<string,NpcDef> {
  const added=visitorNpcs(c);
  if(Object.keys(added).some(id=>Object.hasOwn(base,id)))throw Error('visitor_duplicate_npc');
  return {...base,...added};
}
export function withVisitorPlacements(base:readonly MapPlacement[],c:VisitorActivityConfig):MapPlacement[] {
  const added=visitorPlacements(c);
  if(added.some(x=>base.some(b=>b.locationId===x.locationId)))throw Error('visitor_duplicate_placement');
  return [...base,...added];
}
/** Pure overlay: occupied exits/IDs refuse; neither success nor failure mutates the input. */
export function withVisitorRoutes(base: Record<string,LocationDef>, c: VisitorActivityConfig): Record<string,LocationDef> {
  const added=visitorLocations(c),anchor=base[c.anchor.locationId];
  if(!anchor || anchor.exits[c.anchor.dir]!==undefined)throw Error('visitor_occupied_exit:'+c.anchor.locationId+':'+c.anchor.dir);
  if(Object.keys(added).some(id=>Object.hasOwn(base,id)))throw Error('visitor_duplicate_location');
  const result={...base,...added,[c.anchor.locationId]:{...anchor,exits:{...anchor.exits,[c.anchor.dir]:c.outer.id},npcs:[...anchor.npcs]}};
  for(const [id,loc]of Object.entries(added))for(const [dir,to]of Object.entries(loc.exits)) {
    if(!to || result[to]?.exits[REVERSE[dir as ExitDir]]!==id)throw Error('visitor_nonreciprocal_route:'+id);
  }
  return result;
}
