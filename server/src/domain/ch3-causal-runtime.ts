/** Closed original-Gateway input and presentation contract. No database, AI or wall clock. */
export interface CausalRequest {
 requestId:string;clinicId:string;sourceEventId:number;policyVersion:string;
 op:'observe'|'accept_help'|'decline_help'|'withdraw_help'|'investigate_receipt'|'recheck_board';
}
export function parseCausalRequest(raw:unknown):CausalRequest|null {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;const q=raw as CausalRequest;
 if(Object.keys(q).length!==5||Object.keys(q).some(k=>!['requestId','clinicId','sourceEventId','policyVersion','op'].includes(k))
  ||typeof q.requestId!=='string'||!/^[A-Za-z0-9_-]{1,48}$/.test(q.requestId)||typeof q.clinicId!=='string'||!/^\w{1,128}$/.test(q.clinicId)
  ||typeof q.policyVersion!=='string'||!/^[-\w]{1,128}$/.test(q.policyVersion)||!Number.isSafeInteger(q.sourceEventId)||q.sourceEventId<=0
  ||!['observe','accept_help','decline_help','withdraw_help','investigate_receipt','recheck_board'].includes(q.op))return null;
 return structuredClone(q);
}
export interface CausalView {
 enabled:boolean;clinicId:string;sourceEventId:number;policyVersion:string;status:string;
 options:readonly {op:CausalRequest['op'];label:string;enabled:boolean}[];
 receipts:readonly {eventId:number;rootEventId:number;tick:number;status:string}[];
}
export interface CausalActionContext {enabled:boolean;request:CausalRequest|null;}
export function causalRejectionText(error:unknown):string|undefined {
 const message=error instanceof Error?error.message:'';
 if(message==='causal_request_conflict')return '请求编号已用于其他选项，请刷新后重试。';
 if(message==='unknown_causal_source')return '请先当面查看当前公开告示。';
 if(['unknown_causal_clinic','causal_action_unavailable','causal_action_wrong_place','causal_request_capacity','causal_investigation_unavailable','missing_causal_promise','causal_withdraw_unavailable','causal_helper_pending','missing_causal_work',
  'causal_original_work_claimed','causal_original_work_expired','causal_original_work_busy','causal_original_work_one_pending','causal_original_work_invalid_state','causal_original_work_wrong_place'].includes(message))return '当前选项已变化，或相关人员尚未空闲；请刷新后按当前工作单办理。';
 return;
}
