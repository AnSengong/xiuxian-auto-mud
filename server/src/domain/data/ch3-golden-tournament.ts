/** G6-GOLDEN-DATA: isolated author package. Importing never registers a person, season or service. */
import type { NpcDef } from '../types.ts';

export type GoldenTournamentDivision = 'golden_early' | 'golden_middle' | 'golden_late';
export const GOLDEN_TOURNAMENT_DIVISIONS = freeze([
  {id:'golden_early' as const,title:'金丹初期',minRank:28,maxRank:30,npcRealm:13,layer:2,cult:4,contributionCap:8},
  {id:'golden_middle' as const,title:'金丹中期',minRank:31,maxRank:33,npcRealm:14,layer:5,cult:4,contributionCap:9},
  {id:'golden_late' as const,title:'金丹后期',minRank:34,maxRank:36,npcRealm:15,layer:9,cult:5,contributionCap:10}
]);
export interface GoldenTournamentEntrant {
  divisionId: GoldenTournamentDivision;
  npc: NpcDef;
  /** Explicit combat loadout, not a grant of player skills or items. */
  abilities: string[];
  past: {former:string;bio:string;oldEvent:string};
  strangerLabel: string;
}
export interface GoldenTournamentAuthor {
  revision: 'golden-tournament-author-v1';
  sponsorId: string;
  venueId: string;
  referee: {npcId:string;homeLocationId:string;divisions:GoldenTournamentDivision[]};
  entrants: GoldenTournamentEntrant[];
}
const CAST = freeze([
  {id:'jizhaowei',name:'纪照微',label:'袖口缝着灯纹的散修',former:'修灯匠',bio:'替商道修灯多年，结丹后仍随商队往来；把试会当作查漏补缺的机会。',oldEvent:'曾替遇雨受潮的一队行商修好灯芯，没收钱，只借了半晚灯油。',line:'比过才知道哪一处虚浮。'},
  {id:'peitinglan',name:'裴听澜',label:'腰间挂着旧铜铃的散修',former:'渡口护行人',bio:'在渡口护行多年，结丹后沿水路访友；报名只代表自己，不替任何宗门作保。',oldEvent:'一次涨水时守着摆渡绳到天亮，铃舌被风折断，后来换成了一截旧铜。',line:'输赢写清，借口就省了。'},
  {id:'shaotingyue',name:'邵停岳',label:'背着磨旧剑匣的散修',former:'山道行脚人',bio:'久行山道的金丹后期散修，路过地区试会便留下交手；没有宗籍和裁判权限。',oldEvent:'年轻时比试折过剑，后来把断剑收进匣里，提醒自己每一场都要收手。',line:'依规收招，胜负各认。'}
]);
function freeze<T>(value:T):T {
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const v of Object.values(value))freeze(v);Object.freeze(value);
  }return value;
}
/** Callers resolve actual role bindings from their own sect config; no hardcoded NPC branch. */
export function makeGoldenTournamentAuthor(input:{sponsorId:string;venueId:string;referee:{npcId:string;homeLocationId:string};
  entrantIds?:readonly string[];entrantNames?:readonly string[];officialIds:readonly string[]}):GoldenTournamentAuthor {
  if(input.entrantIds&&input.entrantIds.length!==3||input.entrantNames&&input.entrantNames.length!==3)throw Error('invalid_golden_tournament_cast');
  const result:GoldenTournamentAuthor={revision:'golden-tournament-author-v1',sponsorId:input.sponsorId,venueId:input.venueId,
    referee:{...input.referee,divisions:GOLDEN_TOURNAMENT_DIVISIONS.map(d=>d.id)},
    entrants:GOLDEN_TOURNAMENT_DIVISIONS.map((d,i)=>{
      const c=CAST[i]!,id=input.entrantIds?.[i]??c.id,name=input.entrantNames?.[i]??c.name;
      return {divisionId:d.id,npc:{key:id,name,tier:1,loc:input.venueId,home:input.venueId,anchored:true,
        realm0:d.npcRealm,realmBaseline:{version:1,previousRealm0:0,growthPolicy:'story_hold'},
        desc:`${c.bio}这次报名${d.title}，只按实际对阵记胜负。`,lines:[c.line,'这届还没交手的事，我不替它编结果。']},
        abilities:['golden_breath','spell_aegis','spell_firebolt'],strangerLabel:c.label,
        past:{former:c.former,bio:c.bio,oldEvent:c.oldEvent}};
    })};
  validateGoldenTournamentAuthor(result,input.officialIds);
  return freeze(result);
}
/** Author-only validation; actual presence/rank/duty and canonical sources remain Runtime checks. */
export function validateGoldenTournamentAuthor(c:GoldenTournamentAuthor,officialIds:readonly string[]):void {
  const id=(s:unknown)=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,95}$/.test(s);
  const bad=():never=>{throw Error('invalid_golden_tournament_author');};
  if(c.revision!=='golden-tournament-author-v1'||!id(c.sponsorId)||!id(c.venueId)||!id(c.referee.npcId)||!id(c.referee.homeLocationId)
    ||c.entrants.length!==3||new Set(c.entrants.map(e=>e.npc.key)).size!==3
    ||c.referee.divisions.length!==3||new Set(c.referee.divisions).size!==3
    ||GOLDEN_TOURNAMENT_DIVISIONS.some(d=>!c.referee.divisions.includes(d.id)))bad();
  for(const d of GOLDEN_TOURNAMENT_DIVISIONS){
    const entries=c.entrants.filter(e=>e.divisionId===d.id);if(entries.length!==1)bad();
    const e=entries[0]!,n=e.npc;
    if(!id(n.key)||officialIds.includes(n.key)||n.key===c.referee.npcId||!n.name.trim()||n.tier!==1||n.realm0!==d.npcRealm
      ||n.realmBaseline?.version!==1||n.realmBaseline.growthPolicy!=='story_hold'||n.realmBaseline.previousRealm0!==0
      ||n.loc!==c.venueId||n.home!==c.venueId||!n.anchored||!n.lines.length
      ||!e.strangerLabel||!e.past.former||!e.past.bio||!e.past.oldEvent
      ||e.abilities.length!==3||new Set(e.abilities).size!==3||!['golden_breath','spell_aegis','spell_firebolt'].every(a=>e.abilities.includes(a)))bad();
  }
}
