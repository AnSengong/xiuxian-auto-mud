import type {TeamCommand} from '../domain/battle/types.ts';
export type PgxM5Request={version:1;kind:'craft_competition'|'team_competition';requestId:string;expectedRevision:number;institutionId:string;runId:string|null}&(
  {op:'admit';sourceReceiptId:string}|{op:'register'}|{op:'batch'|'finish'|'claim'|'start'|'stop'}|
  {op:'command';roundRevision:number;round:number;command:TeamCommand});
