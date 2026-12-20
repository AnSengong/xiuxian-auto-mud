/** Wire types only: browser consumers must not import server execution or IO. */
import type {Command} from '../domain/battle/types.ts';
import type {PgxCompetitionRequest} from '../domain/sect-competition/types.ts';
export type DungeonRequest={version:1;kind:'dungeon';requestId:string;expectedRevision:number;definitionId:string;runId:string|null} & (
  {op:'enter'}|{op:'step';nodeId:string;choiceId?:string}|{op:'battle_cmd';nodeId:string;battleId:string;round:number;command:Command}|
  {op:'use';itemKey:string}|{op:'leave'});
export interface CompetitionAccessRequest {version:1;kind:'competition_access';op:'admit';requestId:string;expectedRevision:number;institutionId:string;competitionId:string;sourceReceiptId:string}
export interface PgxIncidentRequest {version:1;kind:'incident';op:'report'|'authorize'|'contribute'|'aftermath'|'claim';requestId:string;expectedRevision:number;templateId:string;incidentId:string|null;sourceReceiptId:string|null;contributionKind:import('../domain/world-incident/contracts.ts').ContributionKind|null;institutionId:string|null}
export interface HiddenServiceRequest {version:1;kind:'hidden_service';op:'investigate'|'visit'|'result_visit'|'followup'|'study'|'craft';requestId:string;expectedRevision:number;institutionId:string;resourceId:string}
export type PgxExtensionRequest=import('./post-golden-forge-request.ts').ForgeRequest|import('./post-golden-chapter-request.ts').ChapterRequest|import('./post-golden-m5-request.ts').PgxM5Request|import('./post-golden-fortune-request.ts').FortuneRequest|HiddenServiceRequest|PgxIncidentRequest|DungeonRequest|PgxCompetitionRequest|CompetitionAccessRequest;
