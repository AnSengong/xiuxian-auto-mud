/** Public display contract. The client renders controls and submits their opaque payload. */
export interface PartyControl {key:string;label:string;enabled:boolean;reason?:string;type:string;payload:Record<string,unknown>;confirm?:string}
/** UX-B7: the game's existing band words (面熟/亲近/…, never the numeric relation) + the friend-band party perk sentence. */
export type PartyBond = {band:string;perk?:string};
export interface PartyTrialCard {id:string;name:string;entry:string;here:boolean;realm:string;realmOk:boolean;open:boolean;daily:string;stages:Array<{label:string;foe?:string;key?:string}>;reward:string;selected:boolean}
export interface PartyUiView {
  title:string;notice:string;active:boolean;
  /** UX-B7b: 1 选试炼 / 2 组队 / 3 准备出发 / 4 通关领奖 */
  step?:1|2|3|4;
  trials?:PartyTrialCard[];
  /** UX-B7b: pre-departure checks in display order; the client shows the first unmet item as the single blocking reason. */
  checks?:Array<{key:string;label:string;detail:string;ok:boolean}>;
  /** UX-B7b: party-size difficulty band of the current roster (2 标准 / 3 更耐打 / 4 最耐打). */
  size?:Array<{count:number;label:string;current:boolean}>;
  members:Array<{id:string;name:string;role:string;status:string;hp?:number;hpMax?:number;bond?:PartyBond}>;
  invitations:Array<{id:string;text:string;controls:PartyControl[]}>;
  candidates:Array<{id:string;name:string;control:PartyControl;role?:string;bond?:PartyBond}>;
  controls:PartyControl[];
  preparation?:{title:string;notice:string;controls:PartyControl[]};
  battle?:{id:string;stage:string;round:number;status:string;phase?:string;summary?:string;deadline?:number;enemy:{name:string;hp:number;hpMax:number};own:{mp:number;mpMax:number};controls:PartyControl[];history:Array<{title:string;lines:string[]}>};
  /** UX-B7c: `bond` lists each NPC companion's bond after this claim (one line each; `up` = crossed a band in this claim). */
  rewards:Array<{id:string;text:string;control?:PartyControl;bond?:Array<{name:string;text:string;up:boolean;perk?:string}>}>;
}
