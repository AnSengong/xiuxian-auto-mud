/** Server-authored progress and original Gateway commands; the client never settles chapter rules. */
export interface Chapter4Control {
  key: string; label: string; enabled: boolean; reason?: string; confirm?: string;
  action: {type:string; id?:string; name?:string; text?:string};
}
export interface Chapter4RouteView {
  id: 'investigation'|'combat'|'negotiation'; title:string; status:string;
  cost:string; result:string; next:string; destination?:string; controls:Chapter4Control[];
}
export interface Chapter4View {
  title:string; notice:string; reward:string; unavailable:boolean; routes:Chapter4RouteView[];
}
