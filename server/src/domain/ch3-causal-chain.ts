/** G7 finite seed orchestration. Delegates original executors; no clock, queue, writes or capability. */
import type {CausalSeedConfig} from './data/ch3-causal.ts';
import type {PublicClinicConfig} from './data/ch3-danxia-visitor.ts';
import type {ValidatedCausalChoice} from './ch3-causal-contract.ts';
import {readRelayLedger,planRelayAcceptance,planRelayAdvance,type RelayContext,type RelayLedger,type RelayResult} from './ch3-causal-relay.ts';
import {readHelpLedger,planHelpAcceptance,planHelpResolution,type HelpContext,type HelpLedger,type HelpResult} from './ch3-causal-help.ts';
import {readInvestigationLedger,planInvestigation,causalHash,type InvestigationContext,type InvestigationLedger,type InvestigationResult} from './ch3-causal-investigate.ts';

/** Initial deterministic bounds, NOT production load measurements. */
export const CAUSAL_CHAIN_BOUNDS=Object.freeze({candidatesPerCall:1,pendingPerActor:1,receiptStepsPerChain:7,chainsPerWorld:32});
export interface CausalChain {
  worldInstanceId:string;rootEventId:number;branch:'participate'|'withhold'|'absent';
  /** Rule-owned choices, selected from original player decisions or registered public duties. */
  relay:ValidatedCausalChoice;help?:ValidatedCausalChoice;investigation:ValidatedCausalChoice;
}
export interface CausalChainContext {
  relay:{ledger:RelayLedger;ctx:RelayContext};help:{ledger:HelpLedger;ctx:HelpContext};investigation:{ledger:InvestigationLedger;ctx:InvestigationContext};
}
export type CausalChainResult={kind:'relay';result:RelayResult}|{kind:'help';result:HelpResult}|{kind:'investigation';result:InvestigationResult}
  |{kind:'complete';executionAuthority:false;rootEventId:number;receiptEventIds:readonly number[];result:'receipt_verified'|'public_only_unconfirmed'|'public_duty_recheck'}
  |{kind:'stopped';reason:'invalid_chain'|'invalid_ledger'|'capacity'|'upstream_failed'|'evidence_not_verified'};
export function planCausalChain(chain:CausalChain,seed:CausalSeedConfig,clinic:PublicClinicConfig,x:CausalChainContext):CausalChainResult {
  const stop=(reason:Extract<CausalChainResult,{kind:'stopped'}>['reason']):CausalChainResult=>({kind:'stopped',reason});
  try {
    const branch=seed.branches.find(b=>b.id===chain.branch),choices=[chain.relay,chain.investigation,...(chain.help?[chain.help]:[])];
    if(!branch||!Number.isSafeInteger(chain.rootEventId)||chain.rootEventId<=0||seed.clinicId!==clinic.id||seed.hostSectId!==clinic.hostSectId
      ||choices.some(c=>c.worldInstanceId!==chain.worldInstanceId||c.rootEventId!==chain.rootEventId||c.policyVersion!==seed.policyVersion||!branch.templateIds.includes(c.selected.effectTemplateId))
      ||chain.relay.selected.action.type!=='relay_message'||chain.investigation.selected.action.type!=='investigate_lead'
      ||(chain.branch==='absent'&&chain.investigation.actorId!==seed.help.providerId&&!seed.stations.some(s=>s.actorId===chain.investigation.actorId))
      ||(chain.branch==='participate'?chain.help?.selected.action.type!=='ask_help':!!chain.help)
      ||[x.relay.ctx,x.help.ctx,x.investigation.ctx].some(c=>c.worldInstanceId!==chain.worldInstanceId||c.nowTick!==x.relay.ctx.nowTick))return stop('invalid_chain');
    const relay=readRelayLedger(x.relay.ledger,x.relay.ctx),help=readHelpLedger(x.help.ledger,x.help.ctx),investigation=readInvestigationLedger(x.investigation.ledger,x.investigation.ctx);
    if(!relay||!help||!investigation)return stop('invalid_ledger');
    const match=(c:ValidatedCausalChoice,d:ValidatedCausalChoice)=>c.worldInstanceId===d.worldInstanceId&&c.actorId===d.actorId&&c.requestId===d.requestId;
    const r=relay.records.find(r=>match(r.payload.choice,chain.relay)),h=chain.help?help.records.find(h=>match(h.payload.choice,chain.help!)):undefined,
      i=investigation.records.find(i=>match(i.payload.choice,chain.investigation));
    if((r&&(causalHash(r.payload.choice)!==causalHash(chain.relay)||r.payload.configHash!==causalHash(seed)))
      ||(h&&(causalHash(h.payload.choice)!==causalHash(chain.help)||h.payload.seedHash!==causalHash(seed)))
      ||(i&&(causalHash(i.payload.choice)!==causalHash(chain.investigation)||causalHash(i.payload.seed)!==causalHash(seed))))return stop('invalid_chain');
    const steps=(r?1+r.stepEventIds.length:0)+(h?1+(h.resultEventId===null?0:1):0)+(i?1:0);
    if(steps>CAUSAL_CHAIN_BOUNDS.receiptStepsPerChain)return stop('capacity');
    const pending=(actor:string)=>relay.records.some(q=>['accepted','running'].includes(q.status)&&q.payload.stations[q.legIndex]?.actorId===actor)
      ||help.records.some(q=>q.status==='accepted'&&(q.payload.helperId===actor||q.payload.choice.actorId===actor));
    // Existing accepted work always resolves before new-work capacity checks.
    if(r&&['accepted','running'].includes(r.status))return {kind:'relay',result:planRelayAdvance(relay,r.id,x.relay.ctx)};
    if(r&&r.status!=='delivered')return stop('upstream_failed');
    if(!r){if(pending(chain.relay.actorId))return stop('capacity');return {kind:'relay',result:planRelayAcceptance(relay,chain.relay,seed,x.relay.ctx)};}
    if(chain.branch==='participate'){
      if(h?.status==='accepted')return {kind:'help',result:planHelpResolution(help,h.id,x.help.ctx)};
      if(h&&h.status!=='fulfilled')return stop('upstream_failed');
      if(!h){const a=chain.help!.selected.action;if(a.type!=='ask_help'||pending(a.helperId)||pending(chain.help!.actorId))return stop('capacity');
        return {kind:'help',result:planHelpAcceptance(help,chain.help!,seed,clinic,x.help.ctx)};}
    }
    if(!i){if(pending(chain.investigation.actorId))return stop('capacity');
      if(chain.branch==='absent'&&!['public_notice','public_clinic'].includes(x.investigation.ctx.actor(chain.investigation.actorId)?.duty??''))return stop('evidence_not_verified');
      return {kind:'investigation',result:planInvestigation(investigation,chain.investigation,seed,clinic,x.investigation.ctx)};}
    if(chain.branch==='participate'&&(i.event.outcome!=='found'||i.event.fact!=='clinic_sign_completed'||!h||i.event.evidenceEventIds[0]!==h.fulfillmentEventIds[2]
      ||i.event.actorId!==h.payload.helperId))return stop('evidence_not_verified');
    if(chain.branch!=='participate'&&(i.event.fact==='clinic_sign_completed'||(chain.branch==='absent'&&(i.event.outcome!=='found'||i.event.fact!=='public_notice_checked'))))return stop('evidence_not_verified');
    const receipts=[r.acceptanceEventId,...r.stepEventIds,...(h?[h.acceptanceEventId,h.resultEventId!]:[]),i.eventId];
    if(new Set(receipts).size!==receipts.length||receipts.some((id,j)=>j>0&&id<=receipts[j-1]!))return stop('invalid_chain');
    return {kind:'complete',executionAuthority:false,rootEventId:chain.rootEventId,receiptEventIds:Object.freeze(receipts),result:branch.result};
  }catch{return stop('invalid_chain');}
}
