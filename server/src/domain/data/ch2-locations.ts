/**
 * C2-22 第二章外部五区地点（D-292）—— 地点设定由起草稿录入（设计稿「地点与秘境设定」未写；AnSen 2026-10-06：按起草来）。
 *
 * 与旧世界只有 4 个接口（各给一个旧地点加**一个**出口，名字 / 描述 / NPC 一字不动）：
 *   青云山脚 → 西 → 青云山野外（竹林小径）       南去官道 → 西 → 黑水泽（泽边芦荡）
 *   东岔驿道 → 南 → 云集坊市（坊市路口）         青蒲渡   → 东 → 柳溪镇（镇口；区域名见 zone-names.ts）
 * 苍岭接在青云山野外的断崖松林以北。地图直径 ≤ 赶路上限 16（t163 A⑦ 守卫）。
 *
 * tag：野 / 山 = 可狩猎；镇 / 界 = 人文地景。NPC 归 C2-40 录入，这里一律空。
 * danger（1~5）给 C2-23 用（危险度提示 / 门禁）；realmEntry 给 C2-80 秘境挂入口用。
 */
import type { LocationDef } from '../types.ts';
import type { MapZone } from './map-groups.ts';
import { ZONE_NAMES } from './zone-names.ts';

interface Ch2Place extends LocationDef {
  zone: MapZone;
  danger: number;
  /** C2-83 秘境入口（药谷幻境 / 旧矿坑 / 苍岭兽穴） */
  realmEntry?: string;
}

const P = (key: string, name: string, tag: string, zone: MapZone, danger: number, desc: string, exits: LocationDef['exits'], realmEntry?: string): Ch2Place =>
  ({ key, name, tag, zone, danger, desc, exits, npcs: [], ...(realmEntry ? { realmEntry } : {}) });

const PLACES: Ch2Place[] = [
  /* ---------- 青云山野外（1~3 层 · 危险度 1） ---------- */
  P('qy_zhulin', '竹林小径', '野', 'qingyun', 1, '石阶西侧分出一条小径，钻进一片老竹林。竹叶厚得踩不出声，偶尔有什么东西从叶底滑过去。',
    { e: 'shanxia', n: 'qy_qiaojing', w: 'qy_yaogu' }),
  P('qy_yaogu', '药谷入口', '界', 'qingyun', 1, '两道山壁夹出一线谷口，谷里终年起雾，雾里有药香。宗门在谷口立了块木牌：入谷须持秘境令。',
    { e: 'qy_zhulin' }, 'yaogu'),
  P('qy_qiaojing', '樵夫径', '山', 'qingyun', 1, '樵夫踩出来的窄路，路边堆着没运走的柴。柴堆上的斧痕还新，人却不见了。',
    { s: 'qy_zhulin', n: 'qy_songlin' }),
  P('qy_songlin', '断崖松林', '山', 'qingyun', 1, '松树长在崖边，根抓着石缝。往北望去，苍岭一层压一层；山风从那边吹来，带着一股野物的腥气。',
    { s: 'qy_qiaojing', n: 'cl_kou' }),

  /* ---------- 苍岭（6~9 层 · 危险度 4） ---------- */
  P('cl_kou', '苍岭山口', '山', 'cangling', 4, '两座山之间的豁口，过了这里就是苍岭。山口的石头上有新抓痕，比人还高。',
    { s: 'qy_songlin', n: 'cl_gudao' }),
  P('cl_gudao', '苍岭古道', '山', 'cangling', 4, '不知哪个年代铺的石板路，被树根拱得七零八落。路往北伸进更深的林子，东边传来水声。',
    { s: 'cl_kou', n: 'cl_shouxue', e: 'cl_yingchou' }),
  P('cl_shouxue', '兽穴口', '山', 'cangling', 4, '岭腹裂开一个黑洞洞的穴口，洞里吹出来的风是热的。洞口一圈骨头，有新有旧。',
    { s: 'cl_gudao' }, 'shouxue'),
  P('cl_yingchou', '鹰愁涧', '山', 'cangling', 4, '一道深涧，对岸的崖壁上全是鹰巢。连鹰都要发愁怎么过去，涧名由此而来。',
    { w: 'cl_gudao' }),

  /* ---------- 云集坊市（2~4 层 · 危险度 2） ---------- */
  P('yj_kou', '坊市路口', '界', 'yunji', 2, '驿道往南拐出一条宽路，路口立着「云集」两个大字的牌坊。车马、挑夫、背着剑的人，都往一个方向去。',
    { n: 'dongyi', s: 'yj_jie', w: 'yj_shangdao' }),
  P('yj_jie', '云集大街', '镇', 'yunji', 2, '一条街摆满了摊子，卖符纸的挨着卖灵谷的。有个摊子只收不卖，招牌上写着：灵性材料，价高者得。',
    { n: 'yj_kou', e: 'yj_shouhuo' }),
  P('yj_shouhuo', '收购行', '镇', 'yunji', 2, '门面不大，后院却很深。柜上的伙计一眼就能估出你背的东西值几个钱 —— 估得总比你想的低。',
    { w: 'yj_jie' }),
  P('yj_shangdao', '坊市郊商道', '野', 'yunji', 2, '出了坊市的商道，两边是荒草。来往的车队都雇了护卫；没雇的，常常走不到下一个驿站。',
    { e: 'yj_kou', s: 'yj_huozhan' }),
  P('yj_huozhan', '废货栈', '野', 'yunji', 2, '一座锁死的货栈，门上的封条是新贴的。院里堆着木箱，有一箱裂了口，漏出来的砂子泛着微光。',
    { n: 'yj_shangdao' }),

  /* ---------- 柳溪镇（key neighbor · 3~5 层 · 危险度 2） ---------- */
  P('lz_zhen', ZONE_NAMES.neighbor + '口', '镇', 'neighbor', 2, '过了河就是' + ZONE_NAMES.neighbor + '。镇子比' + ZONE_NAMES.qingshi + '大些，却冷清得多，一半的铺子关着门。',
    { w: 'qinghedu', n: 'lz_huangcun', e: 'lz_tiangeng', s: 'lz_jiudu' }),
  P('lz_huangcun', '荒村', '野', 'neighbor', 2, '镇北的村子空了大半，井台上落满了叶子。几条狗还守着没人的院子，见生人就龇牙。',
    { s: 'lz_zhen' }),
  P('lz_tiangeng', '田埂', '野', 'neighbor', 2, '田里的稻子长得稀稀拉拉，老农说今年地气不对。田埂尽头有座塌了一半的矿棚。',
    { w: 'lz_zhen', e: 'lz_kuangkeng' }),
  P('lz_kuangkeng', '旧矿坑口', '界', 'neighbor', 2, '早年挖灵石的矿坑，废了好些年。坑口用木栅拦着，栅上挂着宗门的秘境令牌样式 —— 有人在管这里。',
    { w: 'lz_tiangeng' }, 'kuangkeng'),
  P('lz_jiudu', '旧渡口', '野', 'neighbor', 2, '下游的老渡口，渡船早就沉了，只剩几根木桩戳在水里。桩子上盘着什么，看不真切。',
    { n: 'lz_zhen' }),

  /* ---------- 黑水泽（4~7 层 · 危险度 3） ---------- */
  P('hs_ludang', '泽边芦荡', '野', 'heishui', 3, '官道西边地势一低，就是望不到头的芦苇。风一过，芦苇里沙沙地响，像有人在说话。',
    { e: 'guandao', s: 'hs_waiyan' }),
  P('hs_waiyan', '黑水泽外沿', '野', 'heishui', 3, '水是黑的，不是脏，是深。雾贴着水面走，走到哪里，哪里的草就软塌塌的，像被抽走了什么。',
    { n: 'hs_ludang', e: 'hs_wulin', s: 'hs_chenchuan' }),
  P('hs_wulin', '雾林', '野', 'heishui', 3, '泽边的林子泡在雾里，树皮上长着一层滑腻的青苔。林子深处有磷火，一盏一盏，引人往里走。',
    { w: 'hs_waiyan' }),
  P('hs_chenchuan', '泽心沉船', '野', 'heishui', 3, '一艘大船斜插在泽心，船身烂了一半。灵气像漏斗一样往船底漏，船上的雾比别处都浓。',
    { n: 'hs_waiyan' })
];

/** 地点定义（world-data 合入 LOCATIONS） */
export const CH2_LOCATIONS: Record<string, LocationDef> = Object.fromEntries(PLACES.map(({ zone: _z, danger: _d, realmEntry: _r, ...loc }) => [loc.key, loc]));
/** 区域归属（map-groups 合入地图投影） */
export const CH2_PLACEMENTS = PLACES.map((p) => ({ locationId: p.key, zone: p.zone }));
/** 危险度（C2-23 用） */
export const CH2_DANGER: Readonly<Record<string, number>> = Object.fromEntries(PLACES.map((p) => [p.key, p.danger]));
/** 秘境入口（C2-80 用） */
export const CH2_REALM_ENTRIES: Readonly<Record<string, string>> = Object.fromEntries(PLACES.filter((p) => p.realmEntry).map((p) => [p.key, p.realmEntry!]));
/** 旧世界的 4 个接口（各一个出口） */
export const CH2_LINKS: ReadonlyArray<{ from: string; dir: 'n' | 's' | 'e' | 'w'; to: string }> = [
  { from: 'shanxia', dir: 'w', to: 'qy_zhulin' },
  { from: 'guandao', dir: 'w', to: 'hs_ludang' },
  { from: 'dongyi', dir: 's', to: 'yj_kou' },
  { from: 'qinghedu', dir: 'e', to: 'lz_zhen' }
];
