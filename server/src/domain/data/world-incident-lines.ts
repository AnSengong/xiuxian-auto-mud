/** WORLD-01-E: optional sect configuration. Roles and rooms resolve through SectConfig. */
import type { SectDepartment, SectRole } from './sects.ts';
import type { ActionPhaseKey } from './world-incidents.ts';
import type { ContributionKind } from '../world-incident/contracts.ts';

export interface IncidentDuty {
  readonly phase: ActionPhaseKey;
  readonly kind: ContributionKind;
  readonly role: SectRole;
  readonly department: SectDepartment;
  readonly label: string;
  readonly instruction: string;
}
export interface IncidentDuties { readonly templateId: string; readonly paths: readonly IncidentDuty[] }
export const QINGYUN_INCIDENT_DUTIES: IncidentDuties = {
  templateId: 'heishui_surge', paths: [
    {phase:'investigation',kind:'confirm',role:'officer',department:'office',label:'核实泽边线索',instruction:'带来本阶段本人在泽边探索所得、尚未记功的回执，由事务执事核对。'},
    {phase:'preparation',kind:'repair',role:'forger',department:'forge',label:'修备防具',instruction:'交炼器材料或灵矿砂，每份一件，用于修备设防。'},
    {phase:'confrontation',kind:'combat',role:'lecturer',department:'teaching',label:'援泽实战',instruction:'完成本阶段入场的药谷团队试炼，实际出手且未弃权，再来登记。'}
  ]
};
export const SWORD_INCIDENT_DUTIES: IncidentDuties = {
  templateId:'heishui_surge', paths:[
    {phase:'investigation',kind:'clear',role:'lecturer',department:'teaching',label:'清障试炼',instruction:'完成本阶段入场的药谷团队清障试炼，实际出手且未弃权；凭真实通关登记。'},
    {phase:'preparation',kind:'repair',role:'forger',department:'forge',label:'修备兵器',instruction:'交炼器材料或灵矿砂，每份一件，用于修备设防。'},
    {phase:'confrontation',kind:'combat',role:'lecturer',department:'teaching',label:'援泽参战',instruction:'完成本阶段入场的药谷团队试炼，实际出手且未弃权，再来登记。'}
  ]
};
export const DANXIA_INCIDENT_DUTIES: IncidentDuties = {
  templateId:'heishui_surge', paths:[
    {phase:'investigation',kind:'confirm',role:'pillVendor',department:'pills',label:'核验泽边药情',instruction:'带来本阶段本人在泽边探索所得、尚未记功的回执，由丹房管事核对。'},
    {phase:'preparation',kind:'quota',role:'gardener',department:'garden',label:'药材配额',instruction:'交基础灵草，每份两棵；只登记本宗弟子的配额。'},
    {phase:'confrontation',kind:'relief',role:'pillVendor',department:'pills',label:'援泽救治',instruction:'交疗伤丹或金疮散，每份一颗，供泽岸救治。'}
  ]
};
export const INCIDENT_PHASE_NAMES = {rumor:'异兆',investigation:'调查',preparation:'筹备',confrontation:'讨伐',settlement:'结算'} as const;
export const INCIDENT_PUBLIC_HELP = '各宗与访客都可在公共援助中提交探索回执、捐物、修备、援泽试炼或救治；按当前阶段登记。宗门配额与职责核验只由本宗成员办理。';
