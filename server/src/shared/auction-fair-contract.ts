/** Browser-safe types: no rule implementation, configuration or server dependency. */
export const FAIR_ACTIONS = ['fair_enter','fair_leave','fair_consign','fair_withdraw','fair_proxy','fair_bid'] as const;
export type FairActionType = typeof FAIR_ACTIONS[number];
export type FairPhase = 'scheduled'|'announced'|'opening'|'lot_active'|'lot_settled'|'closing'|'closed';
export interface FairPlan {
  type:FairActionType; owner:string; requestId:string; fairId:string;
  seq?:number; itemKey?:string; count?:number; price?:number; currency?:'low'|'mid'|'high'; revision?:number;
}
