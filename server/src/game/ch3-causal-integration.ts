/** G7-I original Runtime bridge. All writes run inside the caller's original transaction. */
import {getDb} from '../db/driver.ts';
import {CausalRepository,type CausalAtomicHost,type LedgerKind} from '../db/repositories/ch3-causal-repo.ts';
import {ClinicDraftRepository} from '../db/repositories/ch3-clinic-draft-repo.ts';
import {PUBLIC_CLINICS,type PublicClinicConfig} from '../domain/data/ch3-danxia-visitor.ts';
import {PUBLIC_CLINIC_CAUSAL_SEED,CAUSAL_SOURCE_VERSION,type CausalSeedConfig} from '../domain/data/ch3-causal.ts';
import {validateCausalChoice,CAUSAL_CONTRACT_VERSION,type ValidatedCausalChoice,type CausalCandidate} from '../domain/ch3-causal-contract.ts';
import {clinicOpeningCausalSource,type CausalFactRecord,type CausalSourceGrant} from '../domain/ch3-causal-sources.ts';
import {emptyRelayLedger,planRelayAcceptance,planRelayAdvance,commitRelayPlan,type RelayPlan,type RelayContext} from '../domain/ch3-causal-relay.ts';
import {emptyHelpLedger,planHelpAcceptance,planHelpResolution,planHelpWithdrawal,commitHelpPlan,type HelpPlan,type HelpContext} from '../domain/ch3-causal-help.ts';
import {emptyInvestigationLedger,planInvestigation,commitInvestigationPlan,clinicCompletionCausalSource,causalHash,causalCanonical,type InvestigationPlan,type InvestigationContext} from '../domain/ch3-causal-investigate.ts';
import {parseCausalRequest,type CausalView,type CausalRequest} from '../domain/ch3-causal-runtime.ts';
import {permitCausalIntent,causalActorAvailable,type CausalIntentPermit} from '../domain/ch3-causal-intent.ts';
import type {NpcIntent} from '../domain/npc-intent.ts';
import {livingWorldActorAvailable} from '../domain/living-world/intent-capability.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {CH3_CAUSAL_ENABLED,CH3_CLINIC_ENABLED} from '../shared/config.ts';
import type {Action,GameState,GameEvent,WorldState,Player} from '../domain/types.ts';
type Plan=RelayPlan|HelpPlan|InvestigationPlan;
const repo=()=>new CausalRepository(getDb());
const enabled=()=>CH3_CAUSAL_ENABLED&&CH3_CLINIC_ENABLED;
const worldId='shared';

/** Runtime starts at the actual issuer. No receptionist is granted fabricated remote Knowledge. */
export function causalSeedFor(c:PublicClinicConfig):CausalSeedConfig {
 const s=structuredClone(PUBLIC_CLINIC_CAUSAL_SEED) as CausalSeedConfig;
 s.id=c.id+'_public_notice';s.clinicId=c.id;s.hostSectId=c.hostSectId;s.root={...s.root,ownerId:c.staff.medical.id,locationId:c.service.id};
 s.help={...s.help,providerId:c.staff.medical.id,locationId:c.outer.id};
 s.leads=s.leads.map(l=>({...l,locationId:l.condition==='original_completed_receipt'?c.outer.id:c.service.id}));
 s.stations=s.stations.map((station,i)=>i===0?{...station,actorId:c.staff.medical.id,locationId:c.service.id}:station);
 s.legs=s.legs.map((leg,i)=>i===0?{...leg,locationIds:[c.service.id,c.outer.id,...leg.locationIds.slice(Math.max(1,leg.locationIds.indexOf(c.anchor.locationId)))]}:leg);
 return s;
}
const grantId=(source:number,actor:string)=>'g7_'+causalHash([source,actor]).slice(0,48);
function grant(r:CausalRepository,c:PublicClinicConfig,s:CausalSeedConfig,f:CausalFactRecord,actor:string):void {
 const g:CausalSourceGrant={id:grantId(f.eventId,actor),worldInstanceId:worldId,sourceEventId:f.eventId,ownerId:f.ownerId,actorId:actor,generation:r.reader().generation(worldId,f.eventId)??0,
  policyVersion:s.policyVersion,sourceVersion:f.sourceVersion,validFromTick:f.tick,expiresAtTick:f.expiresAtTick,revoked:false,purposes:['public_notice','public_help','investigate'],
  locationIds:[...new Set([c.outer.id,c.service.id,...s.stations.map(x=>x.locationId)])],sectIds:'any',read:true,relay:f.audience.kind==='public',relayAgain:f.audience.kind==='public',audience:f.audience};r.putGrant(g);
}
function fact(r:CausalRepository,id:number):CausalFactRecord|undefined {
 const s=r.source(worldId,id);return s?.state==='live'?s.record:s?.state==='pruned'?r.reader().retained(worldId,id)?.record:undefined;
}
/** Materialize only actual original G5 sources/receipts, not new tasks or implicit player consent. */
export function syncCausalSources(w:WorldState):void {
 if(!enabled())return;const r=repo();
 for(const c of PUBLIC_CLINICS){const s=causalSeedFor(c);
  for(const root of r.clinicRoots(worldId,c.id)){
   const original=r.clinicOpening(c,worldId,root);if(!original)continue;
   const f=clinicOpeningCausalSource(c,original,s.policyVersion);if(!f||w.tick>=f.expiresAtTick)continue;
   const existing=r.source(worldId,root);if(existing?.state==='deleted')continue;
   const isNew=!existing;r.retainNative(worldId,root,'g5_source',original);r.putSource(c.id,f);
   if(!fact(r,root))continue;
   for(const actor of new Set([s.root.ownerId,...s.stations.map(x=>x.actorId)]))grant(r,c,s,f,actor);
   if(isNew)r.learn(worldId,s.root.ownerId,root,root,w.tick,f.expiresAtTick,f.sourceVersion);
   const t=r.clinicTask(c,worldId,root);if(!t)continue;
   t.bundle.receipts.forEach((receipt,i)=>{const id=t.receiptEventIds[i]!;r.retainNative(worldId,id,'g5_work',receipt);});
   const completion=clinicCompletionCausalSource(t,worldId,s.policyVersion,w.tick,id=>r.nativeOrRetained(worldId,id));
   if(completion){const fresh=!r.source(worldId,completion.eventId);r.putSource(c.id,completion);grant(r,c,s,completion,completion.ownerId);
    if(fresh)r.learn(worldId,completion.ownerId,completion.eventId,completion.eventId,w.tick,completion.expiresAtTick,completion.sourceVersion);}
  }
 }
}
function ledgers(r:CausalRepository){return {relay:r.ledger(worldId,'relay',()=>emptyRelayLedger(worldId)),help:r.ledger(worldId,'help',()=>emptyHelpLedger(worldId)),investigation:r.ledger(worldId,'investigation',()=>emptyInvestigationLedger(worldId))};}
function contexts(w:WorldState,c:PublicClinicConfig,s:CausalSeedConfig,r:CausalRepository,actorId:string,playerOf:(id:string)=>Player|null){
 const player=(id:string)=>playerOf(id);
 const actor=(id:string)=>{const p=player(id),n=w.npc[id];if(!p&&!n)return;
  const locationId=p?.loc??n!.loc,status=p?(p.hp<=0?'dead':p.flags.battle||p.flags.journey?'busy':'available'):n!.departed?'departed':causalActorAvailable(w,id,s)?'available':'busy';
  return {id,worldInstanceId:worldId,locationId,status:status as 'available'|'dead'|'departed'|'busy',duty:p?null:id===s.help.providerId?'public_clinic' as const:s.stations.some(x=>x.actorId===id)?'public_notice' as const:'other' as const,canInvestigate:!!p||id===s.help.providerId};};
 const stateHash=causalHash([worldId,w.tick,actorId,actor(actorId)]);
 const inv:InvestigationContext={enabled:enabled(),worldInstanceId:worldId,actorId,nowTick:w.tick,policyVersion:s.policyVersion,relevantStateHash:stateHash,sources:r.reader(),actor,
  accessible:(id,loc)=>actor(id)?.locationId===loc&&!!LOCATIONS[loc],configAvailable:hash=>hash===causalHash(causalSeedFor(c)),
  opening:id=>r.clinicOpening(c,worldId,id),task:id=>r.clinicTask(c,worldId,id),clinicEvent:id=>r.nativeOrRetained(worldId,id),event:id=>r.receipt(worldId,id),
  evidenceRefs:(id,root)=>r.evidenceRefs(worldId,id,root)};
 const relay:RelayContext={...inv,event:id=>r.receipt(worldId,id),actor:id=>{const a=actor(id);return a?{...a,duty:a.duty==='public_clinic'?'public_notice':a.duty}:undefined;},
  corridorOpen:(from,to)=>!!LOCATIONS[from]&&!!LOCATIONS[to]&&Object.values(LOCATIONS[from]!.exits).includes(to),
  refsFor:(id,refs)=>refs.map(ref=>({...ref,grantId:grantId(ref.eventId,id)}))};
 const help:HelpContext={...inv,event:id=>r.receipt(worldId,id),helperDecision:'accept',actor:id=>{const a=actor(id);return a?{...a,kind:player(id)?'player':'npc',duty:a.duty==='public_notice'?'other':a.duty,capabilities:['check_sign'],relationship:'allowed'}:undefined;},
  pool:()=>r.pool(worldId),reservation:id=>r.reservation(worldId,id)};
 return {inv,relay,help};
}
export {contexts as causalContexts,choice as causalChoice};
function choice(ctx:InvestigationContext|RelayContext|HelpContext,root:number,request:string,kind:'relay'|'help'|'receipt'|'board',s:CausalSeedConfig,helper?:string,createdAt=ctx.nowTick):ValidatedCausalChoice {
 const last=s.stations.at(-1)!,lead=s.leads[kind==='receipt'?0:1]!,template=kind==='relay'?'relay_public_notice':kind==='help'?'help_original_sign_work':kind==='receipt'?'inspect_original_receipt':'recheck_public_board';
 const action:CausalCandidate['action']=kind==='relay'?{type:'relay_message',recipientId:last.actorId,destinationId:last.locationId,purposeId:'public_notice'}
  :kind==='help'?{type:'ask_help',helperId:helper!,taskEventId:root,obligationTemplateId:s.help.id}:{type:'investigate_lead',leadId:lead.id,locationId:lead.locationId,evidenceTemplateId:template};
 const candidate:CausalCandidate={candidateId:kind,action,parentEventId:root,sourceRefs:[{worldInstanceId:worldId,eventId:root,projectionVersion:CAUSAL_SOURCE_VERSION,grantId:grantId(root,ctx.actorId)}],
  audience:kind==='relay'?{kind:'public'}:{kind:'private',subjectIds:kind==='help'?[ctx.actorId,helper!]:[ctx.actorId]},effectTemplateId:template};
 const f=fact(repo(),root);if(!f)throw Error('unknown_causal_root');
 const result=validateCausalChoice({candidateId:kind},{...ctx,version:CAUSAL_CONTRACT_VERSION,requestId:request,rootEventId:root,createdAtTick:createdAt,expiresAtTick:f.expiresAtTick,candidates:[candidate]},ctx,ctx.nowTick);
 if(!result.ok)throw Error('invalid_causal_choice');return result.value;
}
function native(p:Plan):GameEvent {
 const e=p.event,actor='helperId' in e?e.helperId:e.actorId,publicEvent=e.audience.kind==='public';
 const text='outcome' in e?(e.outcome==='found'?(e.fact==='clinic_sign_completed'?'原协助完成回执已核对。':'当前公开告示已核对。'):'本次调查没有发现可核对的证据。')
  :e.kind==='relay_handoff'?'接待准备告示已传至本站。':e.kind==='relay_accepted'?'接待准备告示已接收待传。':e.kind==='help_accepted'?'协助承诺已受理，请按原工作单现场核对并交回。'
  :e.kind==='help_fulfilled'?'原工作回执已齐，协助承诺已履行。':e.kind.includes('expired')?'本次往来已到期。':'本次往来已结束。';
 return {t:'sys',text,audience:publicEvent?'scene':'self',actor:publicEvent?undefined:actor,loc:'locationId' in e?e.locationId:undefined,causeEventId:e.parentEventId};
}
function bind(r:CausalRepository,w:WorldState,c:PublicClinicConfig,s:CausalSeedConfig,kind:LedgerKind,p:Plan,id:number,playerOf:(id:string)=>Player|null){
 const all=ledgers(r),ctx=contexts(w,c,s,r,p.event.actorId,playerOf);
 if(kind==='relay'){
  const result=commitRelayPlan(all.relay,p as RelayPlan,id,ctx.relay,s);if(!result.ok)throw Error('causal_relay_'+result.reason);if(result.replay)return;
  r.saveLedger(worldId,kind,result.ledger,all.relay.revision);
  for(const k of result.knowledgeProjections)for(const f of k.facts){const source=fact(r,k.originalEventIds.find(event=>fact(r,event)?.fact.key===f.key)!);if(!source)throw Error('missing_causal_fact');
   grant(r,c,s,source,k.recipientId);r.learn(worldId,k.recipientId,source.eventId,id,w.tick,k.expiresAtTick,source.sourceVersion);}
 }else if(kind==='help'){
  const result=commitHelpPlan(all.help,p as HelpPlan,id,ctx.help,s,c);if(!result.ok)throw Error('causal_help_'+result.reason);if(result.replay)return;
  r.saveLedger(worldId,kind,result.ledger,all.help.revision);for(const plan of result.resources)r.applyResource(worldId,plan);
  r.putResult(worldId,result.record.payload.helperId,id,p.event);
  if(result.record.status!=='accepted')for(const request of r.requestsForActor(worldId,result.record.payload.helperId,p.event.rootEventId).filter(q=>q.op==='accept_help'&&['pending','accepted'].includes(q.status)))
   r.setRequestStatus(worldId,String(request.actor_id),String(request.request_id),result.record.status);
 }else{
  const result=commitInvestigationPlan(all.investigation,p as InvestigationPlan,id,ctx.inv);if(!result.ok)throw Error('causal_investigation_'+result.reason);if(result.replay)return;
  r.saveLedger(worldId,kind,result.ledger,all.investigation.revision);for(const k of result.knowledgeProjections)r.putResult(worldId,k.actorId,id,k);
 }
}
export interface PreparedCausal {intent:NpcIntent;permit:CausalIntentPermit;kind:LedgerKind;plan:Plan;clinic:PublicClinicConfig;seed:CausalSeedConfig;executionWorld?:WorldState;event?:GameEvent;}
/** One candidate joins the ORIGINAL drained Intent snapshot, with no model or second timer. */
export function prepareCausalIntents(w:WorldState,pending:readonly NpcIntent[],playerOf:(id:string)=>Player|null):PreparedCausal[] {
 if(!enabled())return [];const r=repo(),all=ledgers(r),seq=Math.max(0,...pending.map(i=>i.seq))+1;
 function prepare(c:PublicClinicConfig,s:CausalSeedConfig,kind:LedgerKind,p:Plan,fresh:()=>unknown):PreparedCausal[] {
  const actorId=p.event.actorId,intent:NpcIntent={seq,actorId,intentType:kind==='relay'?'report':kind==='help'?'seek_help':'inquire',targetLocation:w.npc[actorId]?.loc,
   reason:'ch3_causal_rule',basedOnFacts:['event:'+p.event.rootEventId],basedOnWorldTick:w.tick,validUntilTick:w.tick,confidence:1,prerequisite:{actorAt:w.npc[actorId]?.loc}};
  let prepared:PreparedCausal;
  const permit=permitCausalIntent(w,intent,s,()=>{const q=fresh() as {kind?:string;plan?:Plan};return q.kind==='plan'&&causalCanonical(q.plan)===causalCanonical(p);},()=>{
   prepared.executionWorld=structuredClone(w);prepared.event=native(p);return [prepared.event];});
  if(!permit)return [];prepared={intent,permit,kind,plan:p,clinic:c,seed:s};return [prepared];
 }
 for(const item of r.roots(worldId).reverse()){
  const c=PUBLIC_CLINICS.find(c=>c.id===item.clinicId);if(!c)continue;const s=causalSeedFor(c),root=item.eventId,source=fact(r,root);if(!source)continue;
  const active=all.relay.records.find(q=>q.payload.choice.rootEventId===root&&q.payload.seedId===s.id);
  if(active&&['accepted','running'].includes(active.status)){
   const ctx=contexts(w,c,s,r,active.payload.stations[active.legIndex]!.actorId,playerOf).relay;
   const get=()=>planRelayAdvance(ledgers(r).relay,active.id,ctx),q=get();if(q.kind==='plan'&&q.plan.event.kind==='relay_handoff'){const made=prepare(c,s,'relay',q.plan,get);if(made.length)return made;}continue;
  }
  if(!active&&w.tick+3<source.expiresAtTick&&!all.help.records.some(q=>q.status==='accepted'&&q.payload.choice.actorId===s.stations[0]!.actorId)){
   const ctx=contexts(w,c,s,r,s.stations[0]!.actorId,playerOf).relay,selected=choice(ctx,root,'relay_'+root,'relay',s),get=()=>planRelayAcceptance(ledgers(r).relay,selected,s,ctx),q=get();
   if(q.kind==='plan'){const made=prepare(c,s,'relay',q.plan,get);if(made.length)return made;}
  }
  const pendingHelp=r.requests(worldId,root).find(q=>q.op==='accept_help'&&q.status==='pending');
  if(pendingHelp&&w.tick<source.expiresAtTick){const helper=String(pendingHelp.actor_id),consent=r.receipt(worldId,Number(pendingHelp.event_id))?.body,
   original=r.clinicTask(c,worldId,root)?.bundle.receipts.find(x=>x.actorId===helper&&x.op==='accept'&&x.work==='check_sign');
   if(!consent||consent.worldInstanceId!==worldId||consent.rootEventId!==root||consent.actorId!==helper||consent.op!=='accept_help'||original?.requestId!=='g7_'+pendingHelp.request_id)throw Error('unjoined_causal_consent');
   const ctx=contexts(w,c,s,r,s.help.providerId,playerOf).help,
   selected=choice(ctx,root,'help_'+String(pendingHelp.event_id),'help',s,helper,Number(consent.tick)),get=()=>planHelpAcceptance(ledgers(r).help,selected,s,c,ctx),q=get();
   if(q.kind==='plan'){const made=prepare(c,s,'help',q.plan,get);if(made.length)return made;}
  }
  if(active?.status==='delivered'&&!all.investigation.records.some(q=>q.event.rootEventId===root&&q.event.actorId===s.help.providerId)&&w.tick<source.expiresAtTick){
   const ctx=contexts(w,c,s,r,s.help.providerId,playerOf).inv,selected=choice(ctx,root,'duty_'+root,'board',s),get=()=>planInvestigation(ledgers(r).investigation,selected,s,c,ctx),q=get();
   if(q.kind==='plan'){const made=prepare(c,s,'investigation',q.plan,get);if(made.length)return made;}
  }
 }return [];
}
export function commitCausalIntents(w:WorldState,prepared:readonly PreparedCausal[],events:readonly GameEvent[],ids:readonly number[],playerOf:(id:string)=>Player|null):void {
 if(!enabled())return;const r=repo();
 for(const q of prepared){if(!q.event||!q.executionWorld)continue;const index=events.findIndex(e=>e.t===q.event!.t&&e.text===q.event!.text&&e.actor===q.event!.actor&&e.loc===q.event!.loc&&e.causeEventId===q.event!.causeEventId);
  if(index<0||!ids[index])throw Error('missing_causal_intent_event');const id=ids[index]!;
  r.retainNative(worldId,id,'g7',q.plan.event);bind(r,q.executionWorld,q.clinic,q.seed,q.kind,q.plan,id,playerOf);
  if(q.kind==='help')for(const request of r.requests(worldId,q.plan.event.rootEventId).filter(x=>x.op==='accept_help'&&x.status==='pending'&&'helperId' in q.plan.event&&x.actor_id===q.plan.event.helperId))r.setRequestStatus(worldId,String(request.actor_id),String(request.request_id),'accepted');
 }
}
/** Contract resolution is a consequence of original G5 work/deadlines, not a new NPC action. */
export function maintainCausal(w:WorldState,host:CausalAtomicHost,playerOf:(id:string)=>Player|null):void {
 if(!enabled())return;const r=repo();
 for(const record of ledgers(r).help.records.filter(q=>q.status==='accepted')){
  const c=PUBLIC_CLINICS.find(c=>c.id===record.payload.clinic.id);if(!c)continue;const s=causalSeedFor(c),ctx=contexts(w,c,s,r,record.payload.choice.actorId,playerOf).help,
   q=planHelpResolution(ledgers(r).help,record.id,ctx);
  if(q.kind==='plan'){const id=r.append(worldId,q.plan.event,native(q.plan),w.tick,host);bind(r,w,c,s,'help',q.plan,id,playerOf);}
 }
 for(const record of ledgers(r).relay.records.filter(q=>['accepted','running'].includes(q.status))){
  const c=PUBLIC_CLINICS.find(c=>causalSeedFor(c).id===record.payload.seedId);if(!c)continue;const s=causalSeedFor(c),ctx=contexts(w,c,s,r,record.payload.stations[record.legIndex]!.actorId,playerOf).relay,
   q=planRelayAdvance(ledgers(r).relay,record.id,ctx);
  if(q.kind==='plan'&&q.plan.event.kind!=='relay_handoff'){const id=r.append(worldId,q.plan.event,native(q.plan),w.tick,host);bind(r,w,c,s,'relay',q.plan,id,playerOf);}
 }
 for(const request of r.pendingRequests(worldId)){const source=fact(r,Number(request.source_event_id));if(!source||w.tick>=source.expiresAtTick)r.setRequestStatus(worldId,String(request.actor_id),String(request.request_id),'expired');}
}
export function attachCausal(s:GameState,a:Action):void {if(a.type==='causal')s.causalContext={enabled:enabled(),request:parseCausalRequest(a.causal)};}
export function commitCausalAction(s:GameState,host:CausalAtomicHost,playerOf:(id:string)=>Player|null):void {
 const q=s.causalMutation;if(!q||!enabled())return;const r=repo();
 r.atomic(worldId,host,()=>{
  const previous=r.request(worldId,s.player.id,q.requestId);
  if(previous){if(previous.payload!==causalCanonical(q))throw Error('causal_request_conflict');return;}
  const c=PUBLIC_CLINICS.find(c=>c.id===q.clinicId);if(!c)throw Error('unknown_causal_clinic');const seed=causalSeedFor(c),f=fact(r,q.sourceEventId);
  if(q.policyVersion!==seed.policyVersion||!f||f.policyVersion!==seed.policyVersion||f.fact.subjectId!==c.id||s.world.tick>=f.expiresAtTick||s.player.flags.battle||s.player.flags.journey||s.player.hp<=0)throw Error('causal_action_unavailable');
  const atService=s.player.loc===c.service.id&&s.world.npc[c.staff.medical.id]?.loc===c.service.id&&livingWorldActorAvailable(s.world,c.staff.medical.id);
  if(['observe','accept_help','decline_help','withdraw_help'].includes(q.op)&&!atService)throw Error('causal_action_wrong_place');
  if(q.op!=='observe'&&!r.reader().known(worldId,s.player.id,q.sourceEventId))throw Error('unknown_causal_source');
  const ownRequests=r.requestsForActor(worldId,s.player.id,q.sourceEventId);
  if(ownRequests.length>=32)throw Error('causal_request_capacity');
  const duplicate=['observe','decline_help'].includes(q.op)?ownRequests.find(old=>old.op===q.op):undefined;
  if(duplicate){r.putRequest(worldId,s.player.id,q,Number(duplicate.event_id),String(duplicate.status));return;}
  let eventId:number,status='recorded';
  if(q.op==='investigate_receipt'||q.op==='recheck_board'){
   const ctx=contexts(s.world,c,seed,r,s.player.id,id=>id===s.player.id?s.player:playerOf(id)).inv,selected=choice(ctx,q.sourceEventId,q.requestId,q.op==='investigate_receipt'?'receipt':'board',seed),p=planInvestigation(ledgers(r).investigation,selected,seed,c,ctx);
   if(p.kind==='replay'){eventId=p.record.eventId;}else{if(p.kind!=='plan')throw Error('causal_investigation_unavailable');eventId=r.append(worldId,p.plan.event,native(p.plan),s.world.tick,host);bind(r,s.world,c,seed,'investigation',p.plan,eventId,id=>id===s.player.id?s.player:playerOf(id));}
  }else if(q.op==='withdraw_help'){
   const record=ledgers(r).help.records.find(h=>h.payload.helperId===s.player.id&&h.payload.choice.rootEventId===q.sourceEventId&&h.status==='accepted');
   if(!record){const pending=r.requestsForActor(worldId,s.player.id,q.sourceEventId).filter(old=>old.op==='accept_help'&&old.status==='pending');if(!pending.length)throw Error('missing_causal_promise');
    for(const old of pending)r.setRequestStatus(worldId,s.player.id,String(old.request_id),'cancelled');
    eventId=r.append(worldId,{worldInstanceId:worldId,actorId:s.player.id,rootEventId:q.sourceEventId,tick:s.world.tick,op:q.op},{t:'sys',text:'已撤回本人尚未受理的协助承诺请求；原工作单保留。',audience:'self',actor:s.player.id,loc:s.player.loc,causeEventId:q.sourceEventId},s.world.tick,host);
   }else{const ctx=contexts(s.world,c,seed,r,s.player.id,playerOf).help,p=planHelpWithdrawal(ledgers(r).help,record.id,ctx);
    if(p.kind!=='plan')throw Error('causal_withdraw_unavailable');eventId=r.append(worldId,p.plan.event,native(p.plan),s.world.tick,host);bind(r,s.world,c,seed,'help',p.plan,eventId,playerOf);}
  }else{
   if(q.op==='accept_help'){
    if(r.requestsForActor(worldId,s.player.id).some(old=>old.op==='accept_help'&&['pending','accepted'].includes(old.status))||r.pool(worldId).freeSlots<1)throw Error('causal_helper_pending');
    const task=r.clinicTask(c,worldId,q.sourceEventId);if(!task)throw Error('missing_causal_work');
    const original=new ClinicDraftRepository(getDb()).perform(c,worldId,task.bundle.worldDay,{requestId:'g7_'+q.requestId,clinicId:c.id,sourceEventId:q.sourceEventId,work:'check_sign',op:'accept',expectedRevision:task.bundle.orders.check_sign.revision},
     {actorId:s.player.id,worldId,locationId:s.player.loc,providerId:c.staff.medical.id,now:s.world.tick,busy:false},{...host,enabled:true});
    if(original.rejected)throw Error('causal_original_work_'+original.rejected);status='pending';
   }
   const body={worldInstanceId:worldId,actorId:s.player.id,rootEventId:q.sourceEventId,tick:s.world.tick,op:q.op};
   eventId=r.append(worldId,body,{t:'sys',text:q.op==='observe'?'已当面看到当日公开接待告示。':q.op==='accept_help'?'已同意协助，等待职事当面受理承诺。':'本次未提供私人协助；公开职责照常继续。',audience:'self',actor:s.player.id,loc:s.player.loc,causeEventId:q.sourceEventId},s.world.tick,host);
   if(q.op==='observe'){grant(r,c,seed,f,s.player.id);r.learn(worldId,s.player.id,f.eventId,eventId,s.world.tick,f.expiresAtTick,f.sourceVersion);}
  }
  r.putRequest(worldId,s.player.id,q,eventId!,status);syncCausalSources(s.world);
 });
}
export function causalView(p:Player,w:WorldState):CausalView|undefined {
 if(!enabled())return;const r=repo(),root=r.roots(worldId).find(x=>{const c=PUBLIC_CLINICS.find(c=>c.id===x.clinicId);return c&&(p.loc===c.service.id||p.loc===c.outer.id);});
 if(!root)return;const c=PUBLIC_CLINICS.find(c=>c.id===root.clinicId)!,s=causalSeedFor(c),known=!!r.reader().known(worldId,p.id,root.eventId),source=fact(r,root.eventId),fresh=!!source&&w.tick<source.expiresAtTick;
 const requests=r.requestsForActor(worldId,p.id,root.eventId),pending=requests.some(x=>x.op==='accept_help'&&x.status==='pending'),promise=ledgers(r).help.records.find(x=>x.payload.helperId===p.id&&x.payload.choice.rootEventId===root.eventId&&x.status==='accepted');
 const can=fresh&&!p.flags.battle&&!p.flags.journey&&p.hp>0,service=p.loc===c.service.id&&w.npc[c.staff.medical.id]?.loc===c.service.id&&livingWorldActorAvailable(w,c.staff.medical.id),
  available=r.clinicTask(c,worldId,root.eventId)?.bundle.orders.check_sign.state==='available',investigations=ledgers(r).investigation.records.filter(x=>x.event.actorId===p.id&&x.event.rootEventId===root.eventId);
 return {enabled:true,clinicId:c.id,sourceEventId:root.eventId,policyVersion:s.policyVersion,status:pending?'等待职事受理协助承诺。':promise?'承诺已受理，请按公共协助工作单核对并交回。':fresh?'可核对公开告示及本人获准查看的线索。':'当日告示已到期，历史回执保留。',
  options:[{op:'observe',label:'当面查看告示',enabled:can&&service&&!known},{op:'accept_help',label:'同意协助并领取引导牌核对',enabled:can&&service&&known&&available&&!pending&&!promise},
   {op:'decline_help',label:'暂不提供协助',enabled:can&&service&&known},{op:'withdraw_help',label:'撤回本人承诺',enabled:can&&service&&(!!promise||pending)},
   {op:'investigate_receipt',label:'核对本人引导牌线索',enabled:can&&known&&p.loc===c.outer.id&&!investigations.some(x=>x.event.leadId===s.leads[0]!.id)},
   {op:'recheck_board',label:'核对公开告示线索',enabled:can&&known&&service&&!investigations.some(x=>x.event.leadId===s.leads[1]!.id)}],
  receipts:r.results(worldId,p.id).map(x=>({eventId:x.eventId,rootEventId:Number(x.body.rootEventId),tick:Number(x.body.tick??r.nativeOrRetained(worldId,x.eventId)?.tick),status:x.body.fact==='clinic_sign_completed'?'已核对原协助完成回执':x.body.fact==='public_notice_checked'?'已核对公开告示':x.body.fact==='public_notice_unconfirmed'?'本次无发现':x.body.kind==='help_accepted'?'协助承诺已受理':x.body.kind==='help_fulfilled'?'协助承诺已履行':'协助承诺已结束'}))};
}
