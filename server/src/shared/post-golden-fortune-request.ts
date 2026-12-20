/** Browser-safe wire types; no rules, storage or runtime imports. */
import type {PgxRequestBase} from '../domain/sect-affiliation.ts';
export type FortuneChainId='pgx_guicang_casket'|'pgx_wuxiang_lamp';
export interface FortuneRequest extends PgxRequestBase {
  kind:'fortune';operation:'source'|'accept'|'pause'|'resume'|'prepare'|'enter'|'leave'|'claim'|'revisit'|'step';
  chainId:FortuneChainId|null;trialId:string|null;nodeId:string|null;choiceId:string|null;
}
export type FortuneAction =
  | {type:'explore'|'search'|'pgx';pgx:FortuneRequest}
  | {type:'use';name:string;pgx:FortuneRequest}
  | {type:'secret_step';id:string;name:string;text?:string;pgx:FortuneRequest}
  | {type:'battle_cmd';battleId:string;turn:number;name:'attack'|'defend'|'flee'|'auto'|'ability';id?:string;pgx:FortuneRequest};
