import { DEITY_NPC_DETAILS } from './deity-npcs.ts';
import { NASCENT_NPC_DETAILS } from './nascent-npcs.ts';
import { VISITOR_ACTIVITY_CONFIGS } from './ch3-visitor.ts';
import { PUBLIC_CLINIC_CHARACTERS } from './ch3-danxia-visitor.ts';
/**
 * ★ T-198 / D-215：**没打过交道的人，你不知道他叫什么**（AnSen 2026-10-02：「很多人我没见过就能直接知道名字……
 * 镇上熟悉的角色显示名字正常，不熟悉的角色不应直接知道名字」）。规则在 `domain/acquaintance.ts`。
 *
 * 称呼 = 你一眼看得出的样子（取自他的外貌白描），不剧透身份之外的东西。
 * 名字本身就是身份的人（茶博士 / 乞儿 / 樵夫 / 货郎）不在表里 —— 他们的「名字」就是你看见的样子。
 */
import { SECTS } from './sects.ts';
import { CHAPTER2_REGION_CAST } from './ch2-cast-bindings.ts';
import { chapter2ConfiguredDetails } from './ch2-cast-details.ts';
import { QINGYUN_PEERS } from './sect-peers.ts';
import { GOLDEN_NPC_DETAILS } from './ch3-golden-npcs.ts';
export const STRANGER_LABELS: Readonly<Record<string, string>> = {
  custom_npc_qingshi_grocer: '守着货摊的商贩',
  ...Object.fromEntries(Object.entries(PUBLIC_CLINIC_CHARACTERS).map(([id, d]) => [id, d.strangerLabel])),
  ...Object.fromEntries(VISITOR_ACTIVITY_CONFIGS.map(c => [c.attendant.id, c.attendant.strangerLabel])),
  ...Object.fromEntries(chapter2ConfiguredDetails(SECTS, CHAPTER2_REGION_CAST).map(([id, d]) => [id, d.strangerLabel])),
  ...Object.fromEntries(QINGYUN_PEERS.map(peer => [peer.npcId, peer.strangerLabel])),
  ...Object.fromEntries(Object.values(SECTS).flatMap(sect => Object.entries(sect.people ?? {}).map(([id, p]) => [id, p.strangerLabel]))),
  ...Object.fromEntries(Object.entries(GOLDEN_NPC_DETAILS).map(([id, d]) => [id, d.strangerLabel])),
  ...Object.fromEntries(Object.entries(DEITY_NPC_DETAILS).map(([id, d]) => [id, d.strangerLabel])),
  ...Object.fromEntries(Object.entries(NASCENT_NPC_DETAILS).map(([id, d]) => [id, d.strangerLabel])),
  fangshouyi: '拿竹签的传功堂讲师',
  yanlao: '守着借阅簿的老人',
  sunboyong: '拨算盘的事务堂执事',
  liushen: '药畦旁的管事妇人',
  shida: '嗓门粗的矿上监工',
  lutie: '守着炉子的器房师傅',
  qianbanliang: '仔细数丹药的管事',
  wangzhanggui: '酒肆掌柜',
  chenyaoshi: '药铺的白须老者',
  zhaotieshan: '赤膊的铁匠',
  zhoudatyan: '腰挂野兔的猎户',
  xuanqingzi: '抱着酒壶的老道士',
  limubai: '青衣客',
  luchi: '捏着木牌的驿卒',
  shenbo: '拉缆绳的渡夫',
  menghe: '背竹篓的村人',
  yinjie_dizi: '抱名册的接引弟子',
  kaohe_zhishi: '腰挂木牌的执事',
  kaohe_zhanglao: '问心殿的长老',
  /* ★ 2026-10-06 合流补登记：称呼只写看得出的样子，不带名字（守卫：称呼里不许出现'岑九'） */
  cenjiu: '坊市收货的掌柜'
};

/**
 * 随机路人（生面孔）的称呼池 —— AnSen：随机池至少 30 个变体（D-208）。按人的 id 哈希挑，同一个人永远同一个称呼。
 * 只追加、不改顺序（改顺序会让已经出现过的人换了称呼）。
 */
export const STRANGER_POOL: readonly string[] = [
  '背着包袱的过客', '戴斗笠的汉子', '挑着担子的人', '腰挂酒葫芦的人', '拄着竹杖的老者',
  '穿短打的后生', '披着蓑衣的人', '牵着瘦驴的人', '满脸风尘的行客', '提着灯笼的人',
  '背着药篓的人', '扛着锄头的庄稼汉', '抱着琴囊的人', '佩着短刀的人', '赤着脚的少年',
  '裹着头巾的妇人', '拎着鸟笼的闲人', '背着长弓的人', '揣着手的瘦子', '一身绸衫的人',
  '手缠布条的汉子', '背着书箱的书生', '提着食盒的人', '脸上带疤的人', '戴着毡帽的人',
  '挎着竹篮的人', '穿着旧僧衣的人', '牵着孩子的妇人', '背着柴刀的人', '腰缠麻绳的脚夫',
  '撑着油纸伞的人', '抱着一坛酒的人'
];

/**
 * 第一次搭话时他怎么让你知道他叫什么（缺省：`对方拱了拱手，报上名号：{short}。`）。
 * 长老不自报家门 —— 名字是从旁人口中听来的。李慕白另有一句（在传功那一刻，见 `actions/talk.ts`）。
 */
export const INTRO_LINES: Readonly<Record<string, string>> = {
  kaohe_zhanglao: '执事先前提过——坐镇此殿的，正是考核长老宁守拙。'
};
export const INTRO_DEFAULT = '对方拱了拱手，报上名号：{short}。';
/** Public role prefixes only; underlying authored names and trade authorization stay unchanged. */
export const KNOWN_ROLE_PREFIXES: Readonly<Record<string, string>> = {
  custom_npc_qingshi_grocer: '杂货商',
};
/** 李慕白传功那一刻才报名姓 */
export const LIMUBAI_INTRO = '直到此刻，他才第一次报出名姓：李慕白。';
