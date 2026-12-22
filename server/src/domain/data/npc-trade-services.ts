/** Explicit player-facing services, independent of profession, intelligence and AI grants.
 * Each keyed row is a separate review. No NPC wallet, autonomous purchase or stock simulation. */
export interface NpcTradeService {
  readonly authorName:string;
  readonly locations:readonly string[];
  readonly goods:readonly string[];
  readonly buyback:boolean;
}
export const NPC_TRADE_SERVICES:Readonly<Record<string,NpcTradeService>>=Object.freeze({
  custom_npc_qingshi_villager:Object.freeze({authorName:'林苗',locations:Object.freeze(['zhenzhong','jiushi']),goods:Object.freeze([]),buyback:false}),
  custom_npc_qingshi_grocer:Object.freeze({authorName:'周穗',locations:Object.freeze(['zhenzhong']),goods:Object.freeze(['干粮']),buyback:true}),
  qingyun_qingshi_patrol:Object.freeze({authorName:'石行舟',locations:Object.freeze(['beimen','guandao']),goods:Object.freeze([]),buyback:false}),
});
export function configuredTradeService(id:string):NpcTradeService|undefined {
  return Object.hasOwn(NPC_TRADE_SERVICES,id)?NPC_TRADE_SERVICES[id]:undefined;
}
export function isConfiguredMerchant(id:string):boolean {
  const service=configuredTradeService(id);return !!service&&(service.goods.length>0||service.buyback);
}
