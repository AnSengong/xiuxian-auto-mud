import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import type { GameEvent, SectPeerNeed, WorldState } from './types.ts';
import { SECTS, configuredSectPeer } from './data/sects.ts';
import { dutyFactId, validSectPeer } from './data/sect-peers.ts';
import { tier2Count, TIER2_CAP } from './npc-tier-promotion.ts';
import { markNpcChanged } from './persistence-change.ts';
import { updateNpcRuntimeIdentity, parseCurrentGoals } from './npc-runtime-identity.ts';
export { parseCurrentGoals } from './npc-runtime-identity.ts';
import { learnKnowledge } from './facts.ts';
import { sectDailyProfile, sectDailyTarget, dailyPeerHeld } from './npc-daily-sect.ts';
import type {ExitDir} from './types.ts';

export const peerDutyFactId = dutyFactId;
const CAPACITY_REPORTED=new WeakMap<WorldState,Set<string>>();
export function peerOf(w:WorldState,id:string) {
  const cfg=configuredSectPeer(id),st=w.npc[id];
  return cfg && st && !st.departed ? cfg : undefined;
}
export function parseSectPeerNeed(value:unknown):SectPeerNeed|undefined {
  if(typeof value==='string') { try { value=JSON.parse(value); } catch { return undefined; } }
  if(!value || typeof value!=='object' || Array.isArray(value)) return undefined;
  const o=value as Record<string,unknown>;
  if(o.version!==1 || typeof o.sectId!=='string' || !/^[a-z][a-z0-9_]*$/.test(o.sectId)
    || typeof o.needId!=='string' || o.needId.length>240 || !o.needId
    || !['duty_inquiry','tidy_shared_tools','sort_public_scrolls'].includes(String(o.goal))
    || !['duty','closing','rest'].includes(String(o.phase)) || !Number.isInteger(o.day) || Number(o.day)<1) return undefined;
  return {version:1,sectId:o.sectId,needId:o.needId,goal:o.goal as SectPeerNeed['goal'],phase:o.phase as SectPeerNeed['phase'],day:Number(o.day)};
}

export function peerActivityOf(w:WorldState,id:string):string|undefined {
  const c=peerOf(w,id),n=parseSectPeerNeed(w.npc[id]?.sectPeerNeed);
  if(!c || !n || n.sectId!==c.sect.id || n.goal!==c.peer.dutyGoal) return undefined;
  const daily=sectDailyProfile(w,id);
  if(daily && w.npc[id]?.loc!==sectDailyTarget(w,daily))return '尚在途中';
  if(daily?.template==='reader' && w.hour>=9)return '回到住处，暂歇片刻';
  return n.phase==='duty'?c.peer.dutyText:n.phase==='closing'?c.peer.closingText:'夜间归家休息';
}

/** Production old-world backfill and phase routing. No rewards, realm growth, or private player state. */
export function syncSectPeerLife(w:WorldState,out:GameEvent[],route?:{step:(from:string,to:string)=>{dir:ExitDir;dest:string}|null;owners:ReadonlySet<string>}):void {
  if(!Number.isInteger(w.hour) || w.hour<0 || w.hour>11 || !Number.isInteger(w.day) || w.day<1) return;
  for(const sect of Object.values(SECTS)) for(const peer of sect.peers??[]) {
    if(!validSectPeer(sect,peer)) continue;
    let st=w.npc[peer.npcId];
    if(!st) {
      if(tier2Count(w)>=TIER2_CAP) {
        const reported=CAPACITY_REPORTED.get(w)??new Set<string>();
        CAPACITY_REPORTED.set(w,reported);
        if(!reported.has(peer.npcId)) {
          reported.add(peer.npcId);
          out.push({t:'sys',text:'同门投放受阻：'+sect.npcs[peer.npcId]!.name+'未补入；全图 tier2 名额上限 '+TIER2_CAP+'，保留已有同门与动态人物。',audience:'world'});
        }
        continue;
      }
      st=w.npc[peer.npcId]={loc:sect.departments[peer.home],mood:50,last:-1,moved:0};
      CAPACITY_REPORTED.get(w)?.delete(peer.npcId);
      markNpcChanged(w,peer.npcId);
    }
    if(st.departed || isEscorted(w,peer.npcId) || partyNpcReserved(w,peer.npcId)) continue;
    const phase=w.hour<3?'rest':w.hour<9?'duty':'closing';
    const loc=sect.departments[phase==='rest'?peer.home:phase==='duty'?peer.day:peer.evening];
    const need:SectPeerNeed={version:1,sectId:sect.id,
      needId:[sect.id,peer.npcId,peer.dutyGoal,sect.roles.gardener,loc,w.day,'v1'].join(':'),goal:peer.dutyGoal,phase,day:w.day};
    const daily=sectDailyProfile(w,peer.npcId);
    if(daily && (daily.template==='helper'||daily.template==='reader')) {
      const target=sectDailyTarget(w,daily);
      // Only worldTick supplies a route. Bootstrap/tickClock must not teleport or move a second time.
      if(st.loc!==target) {
        if(!route || dailyPeerHeld(w,peer.npcId,route.owners))continue;
        const step=route.step(st.loc,target);
        if(!step || !sect.locations[step.dest] || sect.locations[st.loc]?.exits[step.dir]!==step.dest)continue;
        st.loc=step.dest;st.moved++;markNpcChanged(w,peer.npcId);
        out.push({t:'move',text:sect.npcs[peer.npcId]!.name+'走到'+sect.locations[step.dest]!.name+'。',loc:step.dest,audience:'scene',npcId:peer.npcId});
      }
      if(st.loc!==loc)continue;
    } else if(st.loc!==loc) {
      st.loc=loc;st.moved++;markNpcChanged(w,peer.npcId);
      out.push({t:'move',text:sect.npcs[peer.npcId]!.name+'按当值安排来到'+sect.locations[loc]!.name+'。',loc,audience:'scene',npcId:peer.npcId});
    }
    const goals=phase==='duty'?[peer.dutyGoal]:[];
    const changed=JSON.stringify(st.sectPeerNeed)!==JSON.stringify(need);
    if(st.currentOccupation!==peer.occupation || JSON.stringify(st.currentGoals)!==JSON.stringify(goals) || changed) {
      updateNpcRuntimeIdentity(w,peer.npcId,{currentOccupation:peer.occupation,currentGoals:goals});st.sectPeerNeed=need;markNpcChanged(w,peer.npcId);
      if(changed) out.push({t:'sys',text:sect.npcs[peer.npcId]!.name+'正在'+peerActivityOf(w,peer.npcId)+'。',loc,audience:'scene',npcId:peer.npcId,
        sectPeerDuty:{sectId:sect.id,needId:need.needId,phase,goal:peer.dutyGoal},knowledgeSource:'npc_routine'});
    }
  }
}

/** Called only after events acquire Repository IDs; only the actor learns its own canonical premise. */
export function deriveSectPeerDutyKnowledge(w:WorldState,events:readonly GameEvent[],ids:readonly number[]):void {
  for(let i=0;i<events.length;i++) {
    const e=events[i]!,id=ids[i],d=e.sectPeerDuty,c=e.npcId?peerOf(w,e.npcId):undefined;
    if(!d || !id || !Number.isInteger(id) || id<1 || !c || e.presentation || e.knowledgeSource!=='npc_routine'
      || e.audience!=='scene' || !c.peer.canIssueInquiry || d.phase!=='duty' || d.sectId!==c.sect.id
      || d.goal!==c.peer.dutyGoal || d.needId!==w.npc[e.npcId!]!.sectPeerNeed?.needId || e.loc!==w.npc[e.npcId!]!.loc) continue;
    learnKnowledge(w,e.npcId!,{ref:{kind:'canon',id:dutyFactId(c.sect.id,e.npcId!)},perceived:c.peer.dutyText,
      confidence:1,importance:0.5,sourceType:'observed',sourceRef:{kind:'self'},sourceEventId:id,learnedAt:w.tick,
      learnedLoc:e.loc,origin:{source:'npc_routine'}});
  }
}
