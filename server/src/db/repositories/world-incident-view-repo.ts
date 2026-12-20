/** Bounded private source lookup for controls; original submission repository rechecks every receipt. */
import {getDb} from '../driver.ts';
import type {IncidentLedger} from './world-incident-repo.ts';
import {latestPartySession} from './party-session-repo.ts';
import {INCIDENT_CHALLENGES,INCIDENT_REGION_LOCATIONS} from '../../domain/actions/world-incident.ts';
import {finalDungeonStage} from '../../domain/party/instance.ts';
export function incidentSourcesFor(owner:string,l:IncidentLedger,now:number):{event?:number;party?:string}{
 const i=l.record.incident,window=l.record.windows[i.phase],out:{event?:number;party?:string}={};
 if(!window||i.phaseDeadlineUtc===undefined||i.status!=='active')return out;
 const used=new Set(l.contributions.filter(c=>c.actorKind==='player'&&c.actorId===owner&&c.phase===i.phase).map(c=>c.sourceReceiptId));
 if(i.phase==='investigation'){
  const rows=getDb().prepare("SELECT id,loc FROM world_events WHERE actor=? AND audience='self' AND kind='good' AND memo IN (1,2) AND at>=? AND at<? AND at<=? ORDER BY id DESC LIMIT 128").all(owner,window.openedAt,i.phaseDeadlineUtc,now) as unknown as Array<{id:number;loc:string}>;
  out.event=rows.find(r=>(INCIDENT_REGION_LOCATIONS[i.scope.id??'']??[]).includes(r.loc)&&!used.has('event:'+r.id))?.id;
 }
 if(i.phase==='investigation'||i.phase==='confrontation'){
  const s=latestPartySession(owner),member=s?.participation['player:'+owner];
  if(s&&(INCIDENT_CHALLENGES[i.templateId]??[]).includes(s.templateId)&&s.phase==='settled'&&finalDungeonStage(s)&&s.battle.ended==='player_won'
   &&s.roster.some(m=>m.kind==='player'&&m.id===owner)&&member&&member.actions>=1&&member.rewardEligibility==='eligible'
   &&s.createdAt>=window.openedAt&&s.updatedAt>=s.createdAt&&s.updatedAt<i.phaseDeadlineUtc&&s.updatedAt<=now&&!used.has('party:'+s.id))out.party=s.id;
 }
 return out;
}
