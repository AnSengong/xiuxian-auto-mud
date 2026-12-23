/** 后金阶段前端视图类型（动作按钮、分区、总览），由服务端投影生成，前端只读。 */
import type {PgxIdentityRequest} from '../domain/sect-affiliation.ts';
export interface PgxActionView {
  key:string;label:string;enabled:boolean;reason:string|null;
  bodyTemplate:{type:'pgx';pgx:Omit<PgxIdentityRequest,'requestId'>|import('./post-golden-extension-view.ts').ExtensionTemplate}
    |import('./post-golden-extension-view.ts').FortuneActionTemplate
    |{type:'move';dir:'n'|'s'|'e'|'w'}|{type:'search'}|{type:'learn'|'equip'|'fight';name:string};
  confirmation:'none'|'cost'|'leave';costLines:readonly string[];consequenceLines:readonly string[];
}
export interface PgxSectionView {
  key:string;kind:'referral'|'institution'|'study'|'travel'|'fortune'|'dungeon'|'competition'|'catalogue'|'receipt'|'incident';
  title:string;summary:string;state:'ready'|'known'|'in_progress'|'paused'|'failed'|'completed'|'recovery_only';
  stateText:string;detailLines:readonly string[];actions:readonly PgxActionView[];
  clock:null|{basis:'world'|'utc';label:string;remainingText:string;frozen:boolean};sourceReceiptId:string|null;
}
export interface PgxView {version:1;viewRevision:string;sections:readonly PgxSectionView[]}
