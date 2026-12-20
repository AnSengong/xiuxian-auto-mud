/** Original Runtime bridge. Read contexts never execute player intents. */
import { getDb } from '../db/driver.ts';
import { ClinicDraftRepository, type ClinicAtomicHost } from '../db/repositories/ch3-clinic-draft-repo.ts';
import { PUBLIC_CLINICS, type PublicClinicConfig } from '../domain/data/ch3-danxia-visitor.ts';
import { clinicBoard, parseWorkRequest } from '../domain/ch3-clinic.ts';
import { clinicHerbAnswer } from '../domain/ch3-clinic-sources.ts';
import { CLINIC_REASONS } from '../domain/ch3-clinic-runtime.ts';
import { livingWorldActorAvailable } from '../domain/living-world/intent-capability.ts';
import { markNpcChanged } from '../domain/persistence-change.ts';
import { CH3_CLINIC_ENABLED } from '../shared/config.ts';
import type { Action, GameState, GameEvent, Player, WorldState } from '../domain/types.ts';
const WORLD_ID='shared';
const repository=()=>new ClinicDraftRepository(getDb());
function available(w:WorldState,id:string,loc:string){return w.npc[id]?.loc===loc&&!w.npc[id]?.departed&&livingWorldActorAvailable(w,id);}
function context(p:Player,w:WorldState,c:PublicClinicConfig,providerId:string){
 const repo=repository(),opening={enabled:CH3_CLINIC_ENABLED,worldId:WORLD_ID,tick:w.tick,day:w.day,hour:w.hour,
  providerId:c.staff.medical.id,providerAt:w.npc[c.staff.medical.id]?.loc??'',available:available(w,c.staff.medical.id,c.service.id)};
 const loc=providerId===c.staff.reception.id?c.outer.id:c.service.id;
 return {config:c,enabled:CH3_CLINIC_ENABLED,opening,bundle:repo.load(c,WORLD_ID,w.day),
  actor:{actorId:p.id,worldId:WORLD_ID,locationId:p.loc,providerId,now:w.tick,
   busy:!!p.flags.battle||!!p.flags.journey||p.hp<=0||!available(w,providerId,loc)}};
}
export function registerClinicWorld(w:WorldState):void {
 if(!CH3_CLINIC_ENABLED)return;
 for(const c of PUBLIC_CLINICS)for(const [d,n]of Object.entries(c.staff)){
  if(!w.npc[n.id]){w.npc[n.id]={loc:d==='reception'?c.outer.id:c.service.id,mood:50,last:-1,moved:0,tier:1,realm:0};markNpcChanged(w,n.id);}
 }
}
export function attachClinic(s:GameState,a:Action):void {
 const r=a.type==='clinic_service'?parseWorkRequest(a.clinic):null;
 const c=PUBLIC_CLINICS.find(c=>c.id===r?.clinicId||Object.values(c.staff).some(n=>n.id===a.id));
 if(!c)return;
 const providerId=a.type==='talk'?a.id!:r?.op==='inspect'&&r.work==='check_sign'?c.staff.reception.id:c.staff.medical.id;
 const x=context(s.player,s.world,c,providerId);
 if(r){const day=repository().dayForSource(c,WORLD_ID,r.sourceEventId);x.bundle=day===undefined?undefined:repository().load(c,WORLD_ID,day);}
 s.clinicContext=x;
}
/** Host append is original persistBatch: exactly one event append and Observation pass. */
export function commitClinic(s:GameState,host:ClinicAtomicHost,events:GameEvent[]):void {
 const x=s.clinicContext,m=s.clinicMutation;if(!x||!m)return;
 const repo=repository();
 if(m.kind==='open'){repo.open(x.config,x.opening,host);return;}
 const day=repo.dayForSource(x.config,WORLD_ID,m.request.sourceEventId);
 if(day===undefined)throw Error('missing_clinic_source');
 const result=repo.perform(x.config,WORLD_ID,day,m.request,x.actor,host);
 if(result.rejected)events.push({t:'sys',actor:s.player.id,loc:s.player.loc,audience:'self',text:CLINIC_REASONS[result.rejected]!});
}
export function expireClinics(w:WorldState,host:ClinicAtomicHost):void {
 for(const c of PUBLIC_CLINICS)repository().expire(c,WORLD_ID,w.tick,host);
}
export function clinicView(p:Player,w:WorldState){
 const repo=repository();
 const c=PUBLIC_CLINICS.find(c=>p.loc===c.outer.id||p.loc===c.service.id)||PUBLIC_CLINICS.find(c=>repo.history(c,WORLD_ID,p.id).length>0);if(!c)return;
 const x=context(p,w,c,c.staff.medical.id),b=x.bundle;
 const board=b?clinicBoard(b,p.id,w.tick):undefined;
 return {id:c.id,title:c.title,enabled:CH3_CLINIC_ENABLED,
  notice:'公共接待准备，不是治疗患者或宗门任务；不消耗或发放修为、丹药、法宝、贡献，也不改变宗籍。',
  openingNpcId:c.staff.medical.id,canOpen:CH3_CLINIC_ENABLED&&p.loc===c.service.id&&!x.actor.busy&&w.hour>=3&&w.hour<=11,
  status:!CH3_CLINIC_ENABLED?CLINIC_REASONS.disabled:!b?'请到'+c.service.name+'向职事了解当日准备。':w.tick>=b.expiresAt?'当日准备单已关闭。':'当日准备单已开放。',
  sourceEventId:board?.sourceEventId,
  orders:board?.orders.map(o=>{const requiredLocation=o.state==='accepted'?c[c.work[o.kind].inspectAt].id:c.service.id;
   const provider=o.state==='accepted'&&o.kind==='check_sign'?c.staff.reception.id:c.staff.medical.id;
   return {...o,title:c.work[o.kind].title,instruction:c.work[o.kind].instruction,place:requiredLocation,
    canAct:CH3_CLINIC_ENABLED&&p.loc===requiredLocation&&!p.flags.battle&&!p.flags.journey&&available(w,provider,requiredLocation),
    op:o.canAccept?'accept':o.mine&&o.state==='accepted'?'inspect':o.mine&&o.state==='inspected'?'report':undefined,
    canWithdraw:CH3_CLINIC_ENABLED&&o.mine&&['accepted','inspected'].includes(o.state)&&p.loc===c.service.id&&!x.actor.busy};})??[],
  receipts:repo.history(c,WORLD_ID,p.id).map(({receipt:r,eventId})=>({work:c.work[r.work].title,state:r.state,tick:r.tick,eventId,sourceEventId:r.sourceEventId})),
  herbs:p.loc===c.service.id?c.materials.map(material=>({material,...clinicHerbAnswer(c,w,WORLD_ID,c.staff.herbs.id,p.id,material,id=>repo.source(c,WORLD_ID,id))})):[]};
}
