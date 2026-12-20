import type {AbilityDef,BattleState,Command,StatusDef,Unit} from '../battle/types.ts';
import type {EnemyStyle} from '../data/enemy-battle.ts';
import type {PgxStageReq} from '../sect-affiliation.ts';
export interface AdvancedCost {stones:number;stamina:number;items:readonly {itemKey:string;n:number}[]}
export interface AdvancedReward {stones:number;items:readonly {itemKey:string;n:number}[]}
export interface AdvancedEnemyProfile {templateId:string;profileSource:string;stage:PgxStageReq;unit:Unit;styles:readonly EnemyStyle[];grindMove?:'venom'|'mist'}
export type AdvancedNode =
  | {id:string;kind:'battle';enemy:AdvancedEnemyProfile;reward:AdvancedReward}
  | {id:string;kind:'spring';ratio:number;reward:AdvancedReward}
  | {id:string;kind:'evidence';factId:string;reward:AdvancedReward}
  | {id:string;kind:'choice';choices:readonly {id:string;cost:AdvancedCost;outcome:'advance'|'fail';factId:string|null}[];reward:AdvancedReward};
export interface AdvancedRealmDefinition {
  version:2;contentVersion:string;id:string;institutionId:string;entryLoc:string;minStage:PgxStageReq;
  kind:'daily'|'story'|'hidden';dailyLimit:number;entryCost:AdvancedCost;stepStamina:number;maxRounds:number;
  nodes:readonly AdvancedNode[];abilities:readonly AbilityDef[];statuses:readonly StatusDef[];
  consumables:Readonly<Record<string,{heal:number;mp:number}>>;
}
export interface AdvancedEntrySnapshot {
  worldId:string;ownerId:string;entryReceiptId:string;id:string;seed:number;entryAnchor:string;day:number;
  grantId:string;grantRevision:number;definition:AdvancedRealmDefinition;player:Unit;
}
/** Trusted receipt metadata must come from Repository, never from the client/run being parsed. */
export interface AdvancedEntrySeal {worldId:string;ownerId:string;entryReceiptId:string;snapshotHash:string}
export type AdvancedOperation =
  | {kind:'step';revision:number;nodeId:string;choiceId?:string}
  | {kind:'battle';revision:number;nodeId:string;battleId:string;round:number;command:Command}
  | {kind:'use';revision:number;itemKey:string}
  | {kind:'leave';revision:number;reason:'player'|'feature_off'};
export interface AdvancedNodeReceipt {nodeId:string;revision:number;result:'passed'|'failed';reward:AdvancedReward;factId:string|null}
export interface AdvancedRealmRun {
  v:2;snapshot:AdvancedEntrySnapshot;revision:number;at:number;status:'active'|'cleared'|'failed'|'left';
  player:Unit;battle:BattleState|null;battleId:string|null;operations:readonly AdvancedOperation[];
  receipts:readonly AdvancedNodeReceipt[];spent:AdvancedCost;earned:AdvancedReward;
}
export interface AdvancedDelta {cost:AdvancedCost;reward:AdvancedReward;factId:string|null;terminal:AdvancedRealmRun['status']|null}
export type AdvancedResult={ok:true;run:AdvancedRealmRun;delta:AdvancedDelta}|{ok:false;code:string};
