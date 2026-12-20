import type { GameEvent, WorldState } from './types.ts';
import { SECTS, type SectConfig } from './data/sects.ts';
import { isEscorted } from './escort.ts';
import { isAsleep } from './npc-schedule.ts';
import { validSectPeer } from './data/sect-peers.ts';
import { SECT_PEER_GROWTH, PEER_GROWTH_CATCHUP_DAYS, type PeerGrowthProfile } from './data/sect-peer-growth.ts';
import { npcRealmName } from './data/npc-realm-baselines.ts';
import { hasUniqueRealmOwner } from './npc-realm-baseline.ts';
import { markMetaChanged, markNpcChanged } from './persistence-change.ts';

export const PEER_GROWTH_META_KEY = 'sect_peer_growth';
export interface PeerReviewReceipt { sourceEventId:number; npcId:string; witnessId:string; loc:string; worldDay:number; version:1 }
export interface PeerGrowthRow {
  review?: PeerReviewReceipt;
  version: 1; npcId: string; throughDay: number; eligibleDays: number;
  daysPerLayer: number; capRealm: number; lastGrowthDay: number | null; lastRealm: number;
}
export interface PeerGrowthLedger { version: 1; sects: Record<string, Partial<Record<PeerGrowthProfile, PeerGrowthRow>>> }
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x) && [Object.prototype,null].includes(Object.getPrototypeOf(x));
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_]{0,119}$/.test(x) && !['constructor','prototype'].includes(x);
const integer = (x: unknown, min = 0): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= min;
const profileOf = (key: string) => Object.hasOwn(SECT_PEER_GROWTH,key) ? SECT_PEER_GROWTH[key as PeerGrowthProfile] : undefined;
/** Existing invalid journals never become absent old saves. Refuse loading instead of re-anchoring. */
export function parsePeerGrowth(raw: string | undefined): PeerGrowthLedger | undefined {
  if (raw === undefined) return;
  const bad = (): never => { throw Error('sect_peer_growth_storage_invalid'); };
  let value: unknown; try { value = JSON.parse(raw); } catch { return bad(); }
  if (!object(value) || value.version !== 1 || !object(value.sects) || Object.keys(value).some(k=>!['version','sects'].includes(k))) return bad();
  const out: PeerGrowthLedger = {version:1,sects:{}};
  for (const [sid,rows] of Object.entries(value.sects)) {
    if (!id(sid) || !object(rows) || Object.keys(rows).length>Object.keys(SECT_PEER_GROWTH).length) return bad();
    const account: Partial<Record<PeerGrowthProfile,PeerGrowthRow>> = {};
    for (const [key,row] of Object.entries(rows)) {
      const profile=profileOf(key);
      if (!profile || !object(row) || row.version!==profile.version || !id(row.npcId) || !integer(row.throughDay,1)
        || !integer(row.eligibleDays) || row.eligibleDays>profile.daysPerLayer || row.eligibleDays===profile.daysPerLayer && !('review' in profile) || row.daysPerLayer!==profile.daysPerLayer || row.capRealm!==profile.capRealm
        || !integer(row.lastRealm) || !(row.lastGrowthDay===null || integer(row.lastGrowthDay,1) && row.lastGrowthDay<=row.throughDay)
        || Object.keys(row).some(k=>!['version','npcId','throughDay','eligibleDays','daysPerLayer','capRealm','lastGrowthDay','lastRealm','review'].includes(k))) return bad();
      if(row.review!==undefined){const r=row.review;if(!('review' in profile)||!object(r)||r.version!==1||!integer(r.sourceEventId,1)||r.npcId!==row.npcId||!id(r.witnessId)||r.witnessId===r.npcId||!id(r.loc)||!integer(r.worldDay,1)||r.worldDay!==row.lastGrowthDay||row.lastRealm!==profile.capRealm||row.eligibleDays!==0||Object.keys(r).some(k=>!['sourceEventId','npcId','witnessId','loc','worldDay','version'].includes(k)))return bad();}
      if('review' in profile && row.lastGrowthDay!==null && row.review===undefined)return bad();
      account[key as PeerGrowthProfile]={version:1,npcId:row.npcId,throughDay:row.throughDay,eligibleDays:row.eligibleDays,
        daysPerLayer:profile.daysPerLayer,capRealm:profile.capRealm,lastGrowthDay:row.lastGrowthDay as number|null,lastRealm:row.lastRealm,...(row.review?{review:row.review as unknown as PeerReviewReceipt}:{})};
    }
    out.sects[sid]=account;
  }
  return out;
}


/** Runtime bindings are configuration references; casts are not copied into peer schedules. */
function bindings(c: SectConfig): {npcId:string;key:PeerGrowthProfile;valid:boolean}[] {
 return [...(c.peers??[]).filter(p=>p.growthProfile).map(p=>({npcId:p.npcId,key:p.growthProfile!,valid:validSectPeer(c,p)})),
  ...(c.publicCast??[]).filter(b=>b.growthProfile).map(b=>({npcId:b.npcId,key:b.growthProfile!,valid:!!c.npcs[b.npcId]&&c.npcs[b.npcId]!.key===b.npcId&&c.npcs[b.npcId]!.loc===c.departments[b.department]&&!!c.locations[c.departments[b.department]]}))];
}
type ReviewPending={world:WorldState;sid:string;key:PeerGrowthProfile;npcId:string;witnessId:string;loc:string;day:number;from:number;text:string};
const pendingReviews=new WeakMap<GameEvent,ReviewPending>();
function reviewReady(w:WorldState,c:SectConfig,npcId:string):string|undefined {
 const st=w.npc[npcId],loc=c.departments.arena;
 if(!st||st.departed||st.loc!==loc||!c.locations[loc]||w.hour<3||w.hour>=9||isAsleep(w,npcId)||isEscorted(w,npcId))return;
 return (c.arena?.foes??[]).map(f=>f.npcId).find(id=>id!==npcId&&!!c.npcs[id]&&w.npc[id]?.loc===loc&&!w.npc[id]?.departed&&!isAsleep(w,id)&&!isEscorted(w,id)&&hasUniqueRealmOwner(id,SECTS));
}
/** Receipts bind to IDs assigned by appendEvents, in the same transaction as the realm update. */
export function materializePeerGrowthReviews(w:WorldState,events:readonly GameEvent[],ids:readonly number[]):void {
 for(const [i,e]of events.entries()){
  const p=pendingReviews.get(e);if(!p)continue;
  const c=SECTS[p.sid],row=w.sectPeerGrowth?.sects[p.sid]?.[p.key],profile=profileOf(p.key),st=w.npc[p.npcId];
  if(p.world!==w||!c||!row||!profile||!('review' in profile)||!st||row.npcId!==p.npcId||row.eligibleDays!==profile.daysPerLayer||row.review||(st.realm??c.npcs[p.npcId]?.realm0)!==p.from||p.from+1!==profile.capRealm||w.day!==p.day||reviewReady(w,c,p.npcId)!==p.witnessId||e.text!==p.text||e.npcId!==p.npcId||e.loc!==p.loc||e.audience!=='scene'||e.actor!==undefined||!integer(ids[i],1))throw Error('sect_peer_review_provenance_invalid');
  row.review={sourceEventId:ids[i]!,npcId:p.npcId,witnessId:p.witnessId,loc:p.loc,worldDay:p.day,version:1};
  st.realm=p.from+1;row.lastRealm=st.realm;row.lastGrowthDay=w.day;row.eligibleDays=0;
  markNpcChanged(w,p.npcId);markMetaChanged(w,'sectPeerGrowth');pendingReviews.delete(e);
 }
}

function reconcile(w: WorldState, events: GameEvent[], advance: boolean): void {
  if (!integer(w.day,1)) return;
  if (w.sectPeerGrowth) parsePeerGrowth(JSON.stringify(w.sectPeerGrowth));
  const active = new Set<string>();
  for (const cfg of Object.values(SECTS)) for (const peer of bindings(cfg)) {
    const key=peer.key,profile=profileOf(key); if (!profile) continue;
    const tag=cfg.id+':'+key;
    // Two people claiming one profile in the same sect is not an authorization to grow either.
    const unique=bindings(cfg).filter(p=>p.key===key).length===1 && bindings(cfg).filter(p=>p.npcId===peer.npcId).length===1;
    const st=w.npc[peer.npcId],def=cfg.npcs[peer.npcId];
    const allowed=unique && peer.valid && !!st && !st.departed && def?.realmBaseline?.growthPolicy==='fixed_peer'
      && hasUniqueRealmOwner(peer.npcId,SECTS) && w.npcRealmBaselines?.[peer.npcId]?.base===def.realm0;
    let row=w.sectPeerGrowth?.sects[cfg.id]?.[key];
    if (!allowed) continue;
    const realm=st.realm??def.realm0; if (!integer(realm)) continue;
    active.add(tag);
    if (!row || row.npcId!==peer.npcId) {
      w.sectPeerGrowth??={version:1,sects:{}};
      const account=w.sectPeerGrowth.sects[cfg.id]??={};
      account[key]={version:1,npcId:peer.npcId,throughDay:Math.max(w.day,row?.throughDay??w.day),eligibleDays:0,
        daysPerLayer:profile.daysPerLayer,capRealm:profile.capRealm,lastGrowthDay:null,lastRealm:realm};
      markMetaChanged(w,'sectPeerGrowth');continue;
    }
    if (!advance) continue;
    if (w.day<=row.throughDay && !('review' in profile && w.day===row.throughDay && row.eligibleDays===profile.daysPerLayer))continue;
    const elapsed=Math.min(PEER_GROWTH_CATCHUP_DAYS,Math.max(0,w.day-row.throughDay));
    row.throughDay=w.day;
    if (realm>=profile.capRealm) row.eligibleDays=0;
    else {
      row.eligibleDays+=elapsed;
      if('review' in profile){
        row.eligibleDays=Math.min(row.eligibleDays,profile.daysPerLayer);
        const witness=reviewReady(w,cfg,peer.npcId);
        if(row.eligibleDays===profile.daysPerLayer && witness && realm+1===profile.capRealm){
          const text=def.name+'与'+cfg.npcs[witness]!.name+'完成了同门公开复盘，在'+profile.review+'，如今是'+npcRealmName(realm+1)+'。';
          const e:GameEvent={t:'sys',text,npcId:peer.npcId,loc:st.loc,audience:'scene'};
          pendingReviews.set(e,{world:w,sid:cfg.id,key,npcId:peer.npcId,witnessId:witness,loc:st.loc,day:w.day,from:realm,text});events.push(e);
        }
      } else if (row.eligibleDays>=profile.daysPerLayer) {
        row.eligibleDays-=profile.daysPerLayer;
        st.realm=realm+1;row.lastRealm=st.realm;row.lastGrowthDay=w.day;
        if (st.realm>=profile.capRealm) row.eligibleDays=0;
        markNpcChanged(w,peer.npcId);
        events.push({t:'sys',text:def.name+'日常修习有所进境，如今是'+npcRealmName(st.realm)+'。',npcId:peer.npcId,loc:st.loc,audience:'scene'});
      }
    }
    markMetaChanged(w,'sectPeerGrowth');
  }
  // Missing/retired/conflicting bindings do not bank unobserved days for a later replacement.
  if (advance) for (const [sid,rows] of Object.entries(w.sectPeerGrowth?.sects??{})) for (const [key,row] of Object.entries(rows)) {
    if (row && !active.has(sid+':'+key) && w.day>row.throughDay) {row.throughDay=w.day;markMetaChanged(w,'sectPeerGrowth');}
  }
}
/** Bootstrap only binds missing records to today's day. No catch-up or growth on reads/restart. */
export function anchorSectPeerGrowth(w: WorldState): void { reconcile(w,[],false); }
/** Only the authoritative world clock calls this; player actions never advance training. */
export function tickSectPeerGrowth(w: WorldState, events: GameEvent[]): void { reconcile(w,events,true); }
/** Public same-place NPC card prose; no journal or private choices in the snapshot. */
export function peerGrowthLine(w: WorldState,npcId:string):string|undefined {
  for (const cfg of Object.values(SECTS)) {
    const peer=bindings(cfg).find(p=>p.npcId===npcId),key=peer?.key;
    if (!peer || !key || !peer.valid || !hasUniqueRealmOwner(npcId,SECTS)) continue;
    const row=w.sectPeerGrowth?.sects[cfg.id]?.[key],st=w.npc[npcId];
    if (row?.npcId===npcId && row.lastGrowthDay!==null && row.lastGrowthDay<=w.day && st && !st.departed && st.realm===row.lastRealm)
      return (row.review?'公开复盘后有所进境，如今是':'日常修习有所进境，如今是')+npcRealmName(row.lastRealm)+'。';
  }
}
