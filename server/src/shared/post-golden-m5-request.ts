/** 后金 M5（炼丹/组队竞赛）请求体：报名、批次、开停与队伍指令共用版本化操作信封。 */
import type {TeamCommand} from '../domain/battle/types.ts';
export type PgxM5Request={version:1;kind:'craft_competition'|'team_competition';requestId:string;expectedRevision:number;institutionId:string;runId:string|null}&(
  {op:'admit';sourceReceiptId:string}|{op:'register'}|{op:'batch'|'finish'|'claim'|'start'|'stop'}|
  {op:'command';roundRevision:number;round:number;command:TeamCommand});
