import type { SectLifeConfig } from '../npc-life-schema.ts';
/** Author-to-world bindings only. Rules never contain a particular sect/NPC/location ID. */
export const TOWN_LIFE_CAST: Record<string, string> = Object.fromEntries([
  'wangzhanggui','chenyaoshi','zhaotieshan','zhoudatyan','xuanqingzi','huolang',
  'shenbo','chaposhi','qier','qiaofu','menghe','luchi'
].map(id => [id,id]));
export const TOWN_LIFE_LOCATIONS: Record<string,string> = {
  '酒肆':'jiushi','药铺':'yaopu','铁匠铺':'tiepu','镇后山林':'shanlin','官道':'guandao',
  '渡口':'qinghedu','茶摊':'zhenzhong','镇中心':'zhenzhong','镇北门':'beimen','河湾村':'hewan',
  '村口':'hewan','驿亭':'guandao','北门':'beimen','渡口边':'qinghedu','青蒲渡':'qinghedu'
};
export const SECT_LIFE_DEPARTMENTS: Record<string,string> = {
  '药园':'garden','膳堂':'canteen','灵矿':'mine','传功堂':'teaching','杂役院':'chores',
  '藏经阁':'library','藏经阁外间':'library'
};
export const QINGYUN_LIFE: SectLifeConfig = { cast: {
  liushen:'liushen',guisao:'guisao',shida:'shida',fangshouyi:'fangshouyi',
  hesi:'hesi',guxiaoman:'guxiaoman',shenqinghe:'shenqinghe'
}, reviewedArcs: ['guisao/3','shida/3','fangshouyi/3','hesi/3','guxiaoman/2'] };
/** AnSen explicitly approved these held author arcs on 2026-11-02; later arcs retain their own prerequisites. */
export const TOWN_LIFE_REVIEWED_ARCS: readonly string[] = ['wangzhanggui/2','chenyaoshi/2','huolang/2'];
/** Original facts reviewed individually; participating in an arc never grants its later beats. */
export const LEGACY_LIFE_PARTICIPANTS: Record<string, Record<number,string[]>> = {
  wangzhanggui: {2:['luchi']}, xuanqingzi: {4:['qier']}
};
