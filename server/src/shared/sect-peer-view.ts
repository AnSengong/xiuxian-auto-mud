/** Closed data-only contract: backend owns all eligibility, frontend renders it. */
export type PeerOpeningKind='result'|'commission'|'greeting';
export interface SectPeerOpening {
 playerId:string;sectId:string;npcId:string;instanceId:string;version:number;kind:PeerOpeningKind;
 needId:string;needVersion:1;needDay:number;phase:'duty'|'closing';loc:string;tick:number;
 ruleText:string;protectedFacts:string[];questId?:string;resultKey?:string;
 /** Actual committed row identity; both absent in legacy/private rule-only fixtures. */
 eventId?:number;eventTick?:number;
}
export interface PeerOpeningUpdate {eventId:number;text:string}
export interface PeerEvaluation {tick:number;worldDay:number;realDay:number;passed:boolean}
export interface PeerInteraction {
 version:1;ownerId:string;sectId:string;quota:{worldDay:number;worldCount:number;realDay:number;realCount:number};lastTick:number;seq:number;
 evaluated:Record<string,PeerEvaluation>;declined:Record<string,number>;active?:SectPeerOpening;blocked?:true;
}
export interface PeerQuestControls {canAccept:boolean;canDecline:boolean;canAbandon:boolean;acceptReason?:string;declineReason?:string;abandonReason?:string;abandonText:string}
