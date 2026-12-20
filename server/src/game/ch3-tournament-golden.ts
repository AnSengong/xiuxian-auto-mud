/** Gold author registration through original world transaction. No clock or independent action gateway. */
import {CH3_GOLDEN_ENABLED} from '../shared/config.ts';
import {makeGoldenTournamentAuthor,validateGoldenTournamentAuthor,type GoldenTournamentAuthor} from '../domain/data/ch3-golden-tournament.ts';
import {GOLDEN_SECT_CAST} from '../domain/data/ch3-golden-npcs.ts';
import {SECTS} from '../domain/data/sects.ts';
import {validateTournamentConfig,type TournamentConfig} from '../domain/data/ch3-tournament.ts';
import {TournamentRepository} from '../db/repositories/ch3-tournament-repo.ts';
import {registerAuthoredNpc,staticNpcDef} from '../domain/npc-registry.ts';
import {isWorldNpcFacade} from '../domain/npc-world-facades.ts';
import {worldSeedOf} from '../domain/store.ts';
import {snapshotPersistentDef} from '../domain/npc-identity.ts';
import {adoptNpcRealmBaselines} from '../domain/npc-realm-baseline.ts';
import {markNpcChanged,markNpcDefChanged} from '../domain/persistence-change.ts';
import {STRANGER_LABELS} from '../domain/data/acquaintance.ts';
import {SOCIAL_PROFILES} from '../domain/data/social.ts';
import {FIXED_CAST_PASTS} from '../domain/data/npc-past.ts';
import type {WorldState} from '../domain/types.ts';

/** One explicit author row per tournament. Copies provide distinct cast IDs, never a rule branch. */
export const GOLDEN_TOURNAMENT_AUTHORS=new Map<string,GoldenTournamentAuthor>();
export function defaultGoldenAuthor(c:TournamentConfig):GoldenTournamentAuthor|undefined {
 const sponsor=c.sponsors.find(s=>s.authority==='sect'),sect=sponsor&&SECTS[sponsor.id],cast=sponsor&&GOLDEN_SECT_CAST[sponsor.id];
 if(!sect||!cast)return;
 return makeGoldenTournamentAuthor({sponsorId:sect.id,venueId:c.venue.id,referee:{npcId:cast.referee.npcId,homeLocationId:sect.departments[cast.referee.dept]},officialIds:c.officials.map(o=>o.npcId)});
}
export function goldenTournamentConfig(c:TournamentConfig,a:GoldenTournamentAuthor):TournamentConfig {
 validateGoldenTournamentAuthor(a,c.officials.map(o=>o.npcId));
 if(a.venueId!==c.venue.id||!c.sponsors.some(s=>s.authority==='sect'&&s.id===a.sponsorId))throw Error('golden_tournament_author_scope');
 const config:TournamentConfig={...structuredClone(c),rules:'golden_v2',goldenReferee:{duty:'referee',sponsorId:a.sponsorId,npcId:a.referee.npcId,homeLocationId:a.referee.homeLocationId,description:'在原岗位核对金丹档赛程与真实赛果。'},
  opponents:[...c.opponents,...a.entrants.map((e,i)=>({slot:'golden_'+i,sponsorId:a.sponsorId,npcId:e.npc.key,divisionId:e.divisionId,entryKind:'entrant' as const,voice:'plain' as const}))]};
 validateTournamentConfig(config);return config;
}
export function savedGoldenAuthor(c:TournamentConfig,w:WorldState){return new TournamentRepository().goldenAuthor('shared',worldSeedOf(w),c.id);}
export function registerGoldenTournament(c:TournamentConfig,w:WorldState):void {
 const repo=new TournamentRepository(),existing=savedGoldenAuthor(c,w),configured=GOLDEN_TOURNAMENT_AUTHORS.get(c.id);
 if(!existing&&(!CH3_GOLDEN_ENABLED||!configured))return;
 const author=existing?.author??configured!;
 goldenTournamentConfig(c,author); // Validate before any birth or meta write.
 for(const e of author.entrants)if(!existing&&(w.npc[e.npc.key]||staticNpcDef(e.npc.key)&&!isWorldNpcFacade(e.npc.key)))throw Error('golden_tournament_npc_collision');
 if(!existing)repo.saveGoldenAuthor('shared',worldSeedOf(w),c.id,{version:1,author,activationSeasonNo:Math.floor(w.day/7)+1});
 for(const e of author.entrants){const def=e.npc;registerAuthoredNpc(def,{worldScoped:true});
  Object.assign(STRANGER_LABELS,{[def.key]:e.strangerLabel});
  Object.assign(SOCIAL_PROFILES,{[def.key]:{role:'recluse',duty:'留在试会场候赛与复盘',busy:0,departs:false}});
  Object.assign(FIXED_CAST_PASTS,{[def.key]:{...e.past,tell:`“${e.past.oldEvent}”`,catchphrase:def.lines[0]!,quirk:'说话时看一眼场边的比试界线。'}});
  if(!w.npc[def.key]){w.npc[def.key]={loc:def.loc,realm:def.realm0,tier:1,mood:50,last:-1,moved:0,persistence:'persistent'};markNpcChanged(w,def.key);}
  w.npcDefs??={};if(!w.npcDefs[def.key]){const frozen=snapshotPersistentDef(w,def.key,w.tick);if(!frozen)throw Error('golden_tournament_identity_failed');w.npcDefs[def.key]=frozen;markNpcDefChanged(w,def.key);}
 }
 adoptNpcRealmBaselines(w,Object.fromEntries(author.entrants.map(e=>[e.npc.key,e.npc])));
}
export function newTournamentConfig(c:TournamentConfig,w:WorldState):{config:TournamentConfig;activation?:{tournamentEnabled:boolean;goldenEnabled:boolean;activationSeasonNo:number}} {
 const record=CH3_GOLDEN_ENABLED?savedGoldenAuthor(c,w):undefined,n=Math.floor(w.day/7);
 if(record&&n>=record.activationSeasonNo&&w.day%7===0&&w.hour===0){
  // Birth identities stay frozen. A future season resolves the current configured duty binding.
  const configured=GOLDEN_TOURNAMENT_AUTHORS.get(c.id),author={...record.author,referee:configured?.referee??record.author.referee};
  return {config:goldenTournamentConfig(c,author),activation:{tournamentEnabled:true,goldenEnabled:true,activationSeasonNo:record.activationSeasonNo}};
 }
 return {config:c};
}
