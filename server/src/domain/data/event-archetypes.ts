/** 临时人物只在提案和本人线索内存活。禁止注册到世界 NPC 表。 */
export const EVENT_ARCHETYPES = [
  {id:'wandering_cultivator',label:'游方散修',realmBand:[0,3],areas:'any',names:['松岫','许行舟']},
  {id:'traveling_merchant',label:'行脚游商',realmBand:[0,2],areas:'road',names:['卢远','许三娘']},
  {id:'herb_gatherer',label:'采药客',realmBand:[0,1],areas:'road',names:['阿芩','桑禾']},
  {id:'wounded_cultivator',label:'受伤修士',realmBand:[1,5],areas:'wild',names:['段衡','程砚']},
  {id:'rogue_cultivator',label:'邪修',realmBand:[1,6],areas:'wild',names:['乌衡','秦寂']},
  {id:'mountain_bandit',label:'山贼',realmBand:[0,2],areas:'wild',names:['石奎','胡彪']},
  {id:'sect_envoy',label:'宗门使者',realmBand:[2,6],areas:'road',names:['凌净','林晚']},
  {id:'beast_cub',label:'幼兽',realmBand:[0,3],areas:'wild',names:['灰耳','阿团']}
] as const;

export function eventCast(loc:string, tag:string, realm:number) {
  const road=['guandao','shanlin','shanxia','pomeao'].includes(loc) || tag==='镇';
  return EVENT_ARCHETYPES.filter(a=>realm>=a.realmBand[0] && realm<=a.realmBand[1] &&
    (a.areas==='any'||(a.areas==='road'?road:tag==='野')));
}
export const EVENT_STATUS_MODS = {
  暗伤:{defFlat:-1}, 虚弱:{atkPct:-0.05}, 调息:{resFlat:1}, 禁制:{magicPct:-0.05}, 灵气追踪:{flee:-2}
} as const;
export const ALLOWED_EVENT_STATUS_IDS=Object.keys(EVENT_STATUS_MODS);
