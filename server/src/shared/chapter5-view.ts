/** Frontend-safe transport contract; no server module graph is imported into the client. */
export interface Chapter5Control {key:string;label:string;enabled:boolean;reason?:string;confirm?:string;action:{type:'talk'|'fight'|'travel';id?:string;name?:string;text?:string}}
export interface Chapter5View {title:string;status:string;notice:string;result:string;publicNotice:string;next:string;destination?:string;controls:Chapter5Control[];choices:{id:string;label:string;detail:string;cost:string;selected:boolean}[]}
