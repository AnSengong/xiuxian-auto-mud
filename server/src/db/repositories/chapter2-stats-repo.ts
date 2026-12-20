/** C2-74 read-only aggregate. Never returns names, tokens, speech or story choices. */
import { getDb } from '../driver.ts';
import { loadPlayerById } from './player-repo.ts';
import { c2ProgressSnapshot, parseC2Observation, C2_MILESTONES } from '../../domain/chapter2-observation.ts';
import type { Player,WorldState } from '../../domain/types.ts';
function distribution(values:number[]) {
 const v=values.sort((a,b)=>a-b);
 return {samples:v.length,p50Ms:v.length?v[Math.ceil(v.length*.5)-1]!:null,p90Ms:v.length?v[Math.ceil(v.length*.9)-1]!:null,maxMs:v.at(-1)??null};
}
export function chapter2ProgressStats(w:WorldState,now:number,sectId?:string) {
 const ids=getDb().prepare('SELECT id FROM players ORDER BY id').all() as {id:string}[];
 const cohorts=new Map<string,Array<{p:Player;progress:ReturnType<typeof c2ProgressSnapshot>}>>();
 for(const {id}of ids) {
  const p=loadPlayerById(id);if(!p)continue;
  const progress=c2ProgressSnapshot(w,p);if(!progress.member||sectId&&progress.sid!==sectId)continue;
  const rows=cohorts.get(progress.sid)??[];rows.push({p,progress});cohorts.set(progress.sid,rows);
 }
 return {asOf:now,cohort:'currently admitted players, grouped by current selected sect; deleted players and former memberships excluded',
  timing:'wall-clock elapsed time, includes offline and waiting; not active playtime',activeMinutes:null,
  sects:[...cohorts.entries()].map(([sid,rows])=>{
   const observed=rows.map(({p,progress})=>{
    const r=parseC2Observation(p.flags.chapter2?.observation);
    return r?.ownerId===p.id?r.sects[progress.sid]:undefined;
   });
   return {sectId:sid,players:rows.length,observedPlayers:observed.filter(Boolean).length,
    milestones:C2_MILESTONES.map(key=>{
     const completed=rows.filter(({progress})=>progress.keys.includes(key)).length;
     const knownTimePlayers=observed.filter(s=>s?.marks[key]?.reachedAt!=null).length;
     return {key,completed,denominator:rows.length,completionRate:completed/rows.length,knownTimePlayers};
    }),layers:Array.from({length:9},(_,i)=>{
     const layer=i+1,completed:number[]=[],ongoing:number[]=[];let unknown=0,notReached=0;
     rows.forEach(({p},index)=>{
      if(p.realm<layer){notReached++;return;}
      const s=observed[index],start=s?.marks[`realm_${layer}`]?.reachedAt;
      if(start==null){unknown++;return;}
      if(p.realm>layer){
       const end=s?.marks[`realm_${layer+1}`]?.reachedAt;
       if(end==null||end<start)unknown++;else completed.push(end-start);
      }else if(now<start)unknown++;else ongoing.push(now-start);
     });
     return {layer,completed:distribution(completed),ongoing:distribution(ongoing),unknown,notReached};
    })};
  })};
}
