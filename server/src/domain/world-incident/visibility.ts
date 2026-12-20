/** Read-only sect duty policy. No IO, AI, autonomous NPC actions or knowledge writes. */
import type { Player, WorldState } from '../types.ts';
import { SECTS, sectConfig, type SectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectRankOf, sectClosedRefusal } from '../sect-membership.ts';
import { SUBMISSION_RULES, type ContributionPlan } from '../actions/world-incident.ts';
import { INCIDENT_PHASE_NAMES, INCIDENT_PUBLIC_HELP, type IncidentDuty } from '../data/world-incident-lines.ts';
import type { IncidentPhase } from './contracts.ts';

export interface IncidentPublicContext {
  readonly enabled: boolean;
  readonly unavailable?: boolean;
  readonly aftermath?: string;
  readonly incident?: {readonly templateId:string;readonly title:string;readonly phase:IncidentPhase;readonly status:string;readonly progress?:{readonly points:number;readonly target:number}};
}
export const asksIncident = (text: string | undefined): boolean => /妖潮|援泽|世界事件/.test(text ?? '');
export function dutyFor(c: SectConfig | undefined, templateId: string, phase: IncidentPhase, kind: string): IncidentDuty | undefined {
  return c?.worldIncident?.templateId === templateId ? c.worldIncident.paths.find(d => d.phase === phase && d.kind === kind) : undefined;
}
/** Membership and role locations are resolved again from authoritative player/world at commit. */
export function incidentDutyRefusal(p:Player,w:WorldState,templateId:string,phase:IncidentPhase,plan:Pick<ContributionPlan,'kind'|'duty'>): string {
  if (!plan.duty) return plan.kind === 'confirm' || plan.kind === 'clear' ? 'duty_required' : '';
  if (!sectRankOf(p)) return 'sect_required';
  const c = sectConfig(selectedSectId(p));
  if (!c || sectClosedRefusal(c)) return 'sect_closed';
  const d = dutyFor(c,templateId,phase,plan.kind);
  if (!d) return 'duty_not_offered';
  const st = w.npc[c.roles[d.role]], loc = c.departments[d.department];
  if (p.loc !== loc) return 'duty_wrong_place';
  if (!st || st.departed || st.loc !== loc) return 'duty_absent';
  return '';
}
export function incidentDutyView(p:Player,w:WorldState,templateId:string,phase:IncidentPhase,enabled:boolean) {
  const member = sectRankOf(p) ? sectConfig(selectedSectId(p)) : undefined;
  return {
    publicHelp:INCIDENT_PUBLIC_HELP,
    sects:Object.values(SECTS).filter(c => !sectClosedRefusal(c) && c.worldIncident?.templateId === templateId).map(c => ({
      id:c.id,name:c.name,member:c.id === member?.id,
      duties:c.worldIncident!.paths.filter(d => d.phase === phase).map(d => ({
        kind:d.kind,label:d.label,instruction:d.instruction,npcId:c.roles[d.role],loc:c.departments[d.department]
      }))
    })),
    own:member?.worldIncident?.templateId === templateId ? member.worldIncident.paths.filter(d => d.phase === phase).map(d => ({
      kind:d.kind,label:d.label,npcId:member.roles[d.role],loc:member.departments[d.department],
      reason:!enabled ? 'feature_off' : incidentDutyRefusal(p,w,templateId,phase,{kind:d.kind,duty:true}),
      sources:(SUBMISSION_RULES[d.kind] ?? []).map(r => ({via:r.via,item:r.item,per:r.per}))
    })) : []
  };
}
/** Host supplies only committed public incident state. The talk action still owns presence checks. */
export function incidentDutyReply(p:Player,npcId:string,ctx:IncidentPublicContext): string | undefined {
  const c = Object.values(SECTS).find(c => c.roles.officer === npcId || c.worldIncident?.paths.some(d => c.roles[d.role] === npcId));
  if (!c?.worldIncident) return;
  if (ctx.unavailable) return '妖潮告示暂时无法核对，稍后再来看看。';
  const i = ctx.incident;
  if (!i) return ctx.enabled ? '眼下没有新的妖潮告示。' : '援泽登记暂未开放。';
  if (c.worldIncident.templateId !== i.templateId) return;
  const head = `${c.name}告示：${i.title}，现为${INCIDENT_PHASE_NAMES[i.phase]}。`;
  if (i.status === 'settled') return head + (ctx.aftermath ?? '此役已收场，原功劳仍可查阅，现不收新的贡献。');
  if (!ctx.enabled || sectClosedRefusal(c)) return head + '新的办理暂未开放，已有记录保留，期限仍照常流逝。';
  const duties = c.worldIncident.paths.filter(d => d.phase === i.phase && (c.roles[d.role] === npcId || c.roles.officer === npcId));
  const progress = i.progress ? `公开进度${i.progress.points}/${i.progress.target}。` : '';
  if (sectRankOf(p) && selectedSectId(p) === c.id) return head + progress + (duties.map(d => d.label + '：' + d.instruction).join(' ') || '尚待下一阶段告示。') + '个人功劳与宗门归属分别记账。';
  return head + progress + '你以访客身份参与，不能代领本宗配额或核验。' + INCIDENT_PUBLIC_HELP;
}
