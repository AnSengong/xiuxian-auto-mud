/** Server-owned labels, eligibility and opaque requests. The H5 only renders and submits. */
export interface WorldIncidentControl {
  key:string;label:string;enabled:boolean;reason?:string;hint?:string;confirm?:string;
  action:{type:string;id?:string;name?:string;text?:string;dir?:string};
  request?:Record<string,unknown>;
}
export interface WorldIncidentCard {
  id:string;title:string;phase:string;status:'active'|'settled';revision:number;
  deadlineUtc?:number;progress?:{points:number;target:number};notice:string;
  own:string[];controls:WorldIncidentControl[];duties:Array<{sect:string;mine:boolean;lines:string[]}>;
  trial?:string;aftermath?:string;reward?:{text:string;pending:boolean;control?:WorldIncidentControl};
}
export interface WorldIncidentUiView {title:string;notice:string;unavailable:boolean;cards:WorldIncidentCard[]}
