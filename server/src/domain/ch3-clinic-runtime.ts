/** Read-only host context and pure Action plans; no IO or preparation side effects. */
import type { ActorContext, Bundle, WorkRequest } from './ch3-clinic.ts';
import type { PublicClinicConfig } from './data/ch3-danxia-visitor.ts';
import type { ClinicHostContext } from './ch3-clinic-sources.ts';
export interface ClinicContext {
  config: PublicClinicConfig; enabled: boolean; opening: ClinicHostContext;
  bundle?: Bundle; actor: ActorContext;
}
export type ClinicMutation = { kind: 'open' } | { kind: 'work'; request: WorkRequest };
export const CLINIC_REASONS: Record<string,string> = {
 disabled:'公共接待暂未开放；可沿原路返回，历史回执保留。', invalid_request:'请使用当前协助选项。',
 wrong_context:'工作单来源已变化，请刷新。', expired:'当日准备单已关闭，未完成协助已到期。', busy:'请等双方空闲后再当面办理。',
 wrong_place:'请到工作要求的地点当面办理。', wrong_provider:'对应职事当前不在场。', request_conflict:'请求编号已用于其他操作，请刷新。',
 stale_revision:'工作单已更新，请刷新后操作。', claimed:'这份协助已被领取。', one_pending:'先完成或撤回已有协助。',
 not_owner:'这份协助不属于你。', invalid_state:'请按领取、现场核对、交回结果的顺序办理。'
};
