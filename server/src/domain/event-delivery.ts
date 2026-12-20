/** Announcement reach is independent of numeric settlement and NPC contact propagation. */
import type {GameEvent} from './types.ts';
import {LOCATIONS} from './world-data.ts';
import {SECTS,sectPlaceOf} from './data/sects.ts';
import {BASE_MAP_PLACEMENTS} from './data/map-groups.ts';
import {TOWN_DEFAULT_KNOWN} from './data/map-knowledge.ts';
import {PGX_HEAD_PACKETS} from './data/post-golden/index.ts';
import {REGION_WORLD_SCOPES} from './data/sect-world-scopes.ts';

export type EventDelivery =
 | {kind:'world';family:'world_incident'}
 | {kind:'scene'|'internal'}
 | {kind:'region';id:string}
 | {kind:'sect';id:string;membersOnly?:boolean;atPostedLocation?:true}
 | {kind:'nearby';regionId:string;hops:1|2};
export interface DeliveryRecord {kind:EventDelivery['kind'];locations:string[];memberSect:string|null;}

/** Town boundaries reuse the authored town list, not the larger qingshi map zone. */
export function announcementRegionLocations(id:string):string[] {
 if(id==='qingshi_town')return [...TOWN_DEFAULT_KNOWN];
 if(id==='hewan_village')return ['hewan'];
 const account=REGION_WORLD_SCOPES.find(r=>r.id===id);if(account)return [account.loc];
 const zone=id==='qinglan_marsh'?'heishui':id;
 const head=PGX_HEAD_PACKETS.find(p=>p.institution.id===id);
 return [...new Set(head?Object.keys(head.locations):BASE_MAP_PLACEMENTS.filter(p=>p.zone===zone&&!p.sectId).map(p=>p.locationId))];
}
export function deliveryRecord(e:GameEvent):DeliveryRecord|undefined {
 const d=e.delivery;if(!d)return;
 const empty:DeliveryRecord={kind:'internal',locations:[],memberSect:null};
 if(d.kind==='world')return d.family==='world_incident'?{...empty,kind:'world'}:empty;
 if(d.kind==='internal')return empty;
 if(d.kind==='scene')return e.loc?{kind:'scene',locations:[e.loc],memberSect:null}:empty;
 if(d.kind==='sect'){
  const c=SECTS[d.id];if(!c||(e.loc&&!Object.hasOwn(c.locations,e.loc)))return empty;
  if(d.atPostedLocation&&!e.loc)return empty;
  return {kind:'sect',locations:d.atPostedLocation?[e.loc!]:Object.keys(c.locations),memberSect:d.membersOnly?c.id:null};
 }
 if(d.kind==='region'){
  const locations=announcementRegionLocations(d.id);return locations.length&&(!e.loc||locations.includes(e.loc))?{kind:'region',locations,memberSect:null}:empty;
 }
 if(d.kind!=='nearby'||!e.loc||![1,2].includes(d.hops))return empty;
 const allowed=new Set(announcementRegionLocations(d.regionId).filter(loc=>!sectPlaceOf(loc)));
 if(!allowed.has(e.loc))return empty;
 const seen=new Set([e.loc]);let front=[e.loc];
 for(let i=0;i<d.hops;i++){
  const next:string[]=[];for(const loc of front)for(const dest of Object.values(LOCATIONS[loc]?.exits??{}))
   if(dest&&allowed.has(dest)&&!seen.has(dest)){seen.add(dest);next.push(dest);}
  front=next;
 }
 return {kind:'nearby',locations:[...seen],memberSect:null};
}
export function incidentDelivery(scope:{kind:'world'|'region'|'sect';id?:string}):EventDelivery {
 if(scope.kind==='world')return {kind:'world',family:'world_incident'};
 return scope.id?{kind:scope.kind,id:scope.id}:{kind:'internal'};
}
/**
 * EVENT-SCOPE-READERS-01: a fact authored as public (`audience:'world'`) keeps that standing after
 * prepareEventDelivery narrows its announcement to the scene where it happened. Readers that used to
 * require `audience==='world'` to mean "public, not private" use this instead, so they neither lose
 * those facts nor admit events that were authored as scene-only or private. Repository rows use
 * `publicFactRow` (event_delivery side table) for the same rule.
 */
export function authoredPublicFact(e:Pick<GameEvent,'audience'|'delivery'>):boolean {
 return e.audience==='world'||(e.audience==='scene'&&e.delivery?.kind==='scene');
}
export function deliveryNpcEligible(e:GameEvent,id:string):boolean {
 if(e.delivery?.kind==='internal')return e.knowledgeSource==='world_seed';
 if(e.delivery?.kind==='sect'&&e.delivery.membersOnly)return !!SECTS[e.delivery.id]?.npcs[id];
 return true;
}
export const WORLD_VAR_DELIVERY:Readonly<Record<string,EventDelivery>>={
 zhen_safety:{kind:'region',id:'qingshi_town'},zhen_prosperity:{kind:'region',id:'qingshi_town'},
 zhen_food_pressure:{kind:'region',id:'qingshi_town'},bandit_power:{kind:'region',id:'qingshi'},
 route_safety:{kind:'region',id:'qingshi'},qingyun_anomaly:{kind:'region',id:'qingyun'}
};
/** Run after rules settle, before persistence/Observation/rumor derivation. Mutate in place:
 * original event object identity is used by existing committed-source WeakMaps. */
export function prepareEventDelivery(e:GameEvent):void {
 if(e.presentation)return;
 /* SITUATION-v2：世界演化的「跨档」事件（官道不太平了 / 镇上关了几家铺子）原本只有现场可见，导致
  * 同一片地区的玩家和 NPC 都不知道。补上区域投递（与同一变量的「世界变量叙述」同口径）；
  * 仍然 audience:'scene'，不升级成全服。放在这里是因为 world-evolution.ts 有「依赖面恰好三个模块」的结构守卫。 */
 if(!e.delivery&&e.worldEvolution?.ruleId==='world.threshold'&&e.worldEvolution.transition)
  e.delivery=WORLD_VAR_DELIVERY[e.worldEvolution.transition.key]??{kind:'region',id:'qingshi'};
 if(!e.delivery){
  if(e.audience!=='world'&&(e.audience!==undefined||e.loc||e.actor))return;
  e.delivery=e.loc?{kind:'scene'}:{kind:'internal'};
 }
 const r=deliveryRecord(e)!;
 // Seed knowledge is common background, not a player announcement. It remains an
 // internal public knowledge source; all other internal events are unobservable.
 if(r.kind==='internal'){
  if(e.knowledgeSource!=='world_seed')e.audience='self';
  return;
 }
 if(r.kind==='world'){e.audience='world';return;}
 e.audience='scene';e.loc??=r.locations[0];
}
