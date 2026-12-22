/**
 * CH3-GOLDEN-CORE-01 · GC-NPC（F 设计稿 §2.7–2.8）：宗主、两位金丹长老、借雷坡守灯人，以及「请人护法」的收费配置。
 *
 * 人物按宗门配置挂在本宗职责地点上（渡劫台 = cliff、赛事场 = arena、主殿 = hall），第二宗只加一行 `GOLDEN_SECT_CAST`
 * 并给出自己的人物 key / 名字，规则代码不动；没有登记的宗门，这套服务对它的弟子就是不存在（不虚构人物）。
 * 境界取 NPC 修为档（13/14/15 = 金丹初/中/后 → 强度阶 29/32/36，见 `enemy-catalog.npcRankOf`）。
 */
import type { NpcDef } from '../types.ts';
import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
import { SECTS, type SectDepartment } from './sects.ts';

export type GoldenCastRole = 'master' | 'platformKeeper' | 'referee';
interface CastRow { npcId: string; name: string; dept: SectDepartment; profile: string; desc: string; lines: string[] }
/**
 * 每个宗门一行：宗主 / 渡劫台管事（可护法）/ 告示与赛事裁判。
 * 与 `SECTS` 一样是可登记表（每一行本身冻结）：新宗门只登记一行配置，规则代码不动；
 * 测试配置的第二宗门也走同一入口证明复用（铁律 9）。
 */
export const GOLDEN_SECT_CAST: Record<string, Readonly<Record<GoldenCastRole, CastRow>>> = ({
  qingyun: Object.freeze<Record<GoldenCastRole, CastRow>>({
    master: { npcId: 'qingyun_master', name: '燕破天', dept: 'hall', profile: 'zongzhu',
      desc: '主峰大殿里坐着的人，金丹后期，全宗修为最高。话很少，看人的时候像在看一件早已想好怎么用的东西。',
      lines: ['渡劫台不收你的东西。准备好了，到崖上去，报个名就是。', '封印的事牵着我的手，渡劫我不去护。你自己的路，自己走。', '金丹是起点，不是终点。别急着觉得自己了不起。'] },
    platformKeeper: { npcId: 'chushuye', name: '褚叔夜', dept: 'cliff', profile: 'chushuye',
      desc: '渡劫台的管事，金丹初期。左手发麻，是当年雷劫留下的伤。屋里有本《借灯簿》，记着在他手下渡劫的每个人，没回来的名字旁边画一盏空灯。',
      lines: ['你的灯点了没有？', '备足了丹，带够了符，再来找我。准备不足的，我不收钱，直接劝你回去。', '我第一次渡劫没扛过第三波，养了两年。别学我。'] },
    referee: { npcId: 'qiaoyuntang', name: '乔允棠', dept: 'arena', profile: 'qiaoyuntang',
      desc: '管金丹档告示与赛事的裁判，金丹中期。早年在别宗做过多年比试裁判，规矩极严，账目一笔不差，判罚从不解释第二遍。',
      lines: ['看比试只看规则，不看名气。', '越档报名的人，我会多看一眼。输了，我也记一笔：敢报。', '规矩就这些，条文我不念第二遍。'] }
  })
});
/** 宗外守灯人（金丹初期散修）：守着借雷坡这处宗外渡劫地，收中品灵石替人护法 */
export const OUTSIDE_KEEPER = Object.freeze({
  npcId: 'shoudeng', name: '守灯人', loc: 'gd_thunder_slope', profile: 'shoudeng',
  desc: '借雷坡上守着一盏不灭的灯的散修，金丹初期。没人知道他是哪一宗的，只知道他在这里守了很多年。',
  lines: ['坡上的石头都被雷劈过，别站在高处。', '要护法可以，先放下酬劳。我不赊账。', '灯还亮着，说明这条路还有人在走。']
});

/** 剑阁来客（金丹中期，强度阶 32）：接 G3 访客线，常驻苍岭剑阁外院，只做切磋对手（压境），不授宗籍、不收徒、不护法 */
export const SWORD_GUEST = Object.freeze({
  npcId: 'jiange_guest', name: '屈惊鸿', loc: 'ch3_sword_outer', profile: 'jiange_guest',
  desc: '一位在剑阁外院住了不少年的来客，金丹中期。不属于任何一宗，据说年轻时与人赌剑输了半招，此后每日只做一件事：找人切磋。',
  lines: ['来了就上坪。点到为止，我不伤人。', '境界比我高的，压一压再来；比我低的，我只让你看看这一层的剑。', '赢我不难，难的是知道自己输在哪一招。']
});

/** 护法配置：谁、在哪、什么档、收什么。tier 对应雷劫里的最后一波减伤（见 ch3-golden-tribulation.guardianCut）。 */
export interface GuardianRow { npcId: string; tier: 'master' | 'elder'; fee: { contribution?: number; midStones?: number }; permit: boolean }
export function guardianRows(sectId: string | undefined): GuardianRow[] {
  const cast = sectId ? GOLDEN_SECT_CAST[sectId] : undefined;
  return [
    ...(cast ? [{ npcId: cast.platformKeeper.npcId, tier: 'elder' as const, fee: { contribution: 120, midStones: 12 }, permit: true }] : []),
    { npcId: OUTSIDE_KEEPER.npcId, tier: 'elder' as const, fee: { midStones: 15 }, permit: false }
  ];
}
/** 护法预约的有效世界日数：从预约当日起算，超过就作废（不退酬劳） */
export const GUARDIAN_BOOKING_DAYS = 3;

/** 本批登记的全部人物定义（并入全局 NPCS）。地点从宗门配置取，宗门里没有该职责地点则跳过。 */
export function goldenNpcDefs(): Record<string, NpcDef> {
  const out: Record<string, NpcDef> = {};
  for (const [sectId, cast] of Object.entries(GOLDEN_SECT_CAST)) {
    const sect = SECTS[sectId];
    if (!sect) continue;
    for (const row of Object.values(cast)) {
      const loc = sect.departments[row.dept];
      out[row.npcId] = { key: row.npcId, name: row.name, desc: row.desc, tier: 1, loc, home: loc, anchored: true, lines: [...row.lines], ...npcRealmBaselineFields(row.profile) };
    }
  }
  const k = OUTSIDE_KEEPER;
  out[k.npcId] = { key: k.npcId, name: k.name, desc: k.desc, tier: 1, loc: k.loc, home: k.loc, anchored: true, lines: [...k.lines], ...npcRealmBaselineFields(k.profile) };
  const g = SWORD_GUEST;
  out[g.npcId] = { key: g.npcId, name: g.name, desc: g.desc, tier: 1, loc: g.loc, home: g.loc, anchored: true, lines: [...g.lines], ...npcRealmBaselineFields(g.profile) };
  return out;
}

/**
 * 四位人物的「固定卡司」必备内容（称呼 / 本职档案 / 手写过往）。各登记表把它并进自己的固定卡司表，
 * 于是「每位固定卡司都有手写称呼、本职档案、过往」这几条覆盖性守卫对新人物同样成立。
 * 过往只写人物自己的来路，不偷渡剧情事实；称呼里不带名字。
 */
export const GOLDEN_NPC_DETAILS = Object.freeze({
  qingyun_master: {
    strangerLabel: '主峰大殿里不苟言笑的人',
    social: { role: 'official' as const, duty: '坐镇主峰，掌渡劫台的使用许可', busy: 0 as const, departs: false },
    past: { former: '苦修之人', bio: '一路修到金丹后期，成了全宗修为最高的人，几乎不下主峰。', oldEvent: '有年封印异动，他在大殿里坐了三天三夜，没有说一句话。', tell: '“我年轻时，也以为自己了不起。”', catchphrase: '“慢一些。”', quirk: '说话前先看一眼窗外的天色。' }
  },
  chushuye: {
    strangerLabel: '渡劫台边左手发麻的管事',
    social: { role: 'official' as const, duty: '管渡劫台与护法', busy: 0 as const, departs: false },
    past: { former: '渡劫的过来人', bio: '第一次渡劫没扛过第三波，重伤养了两年，第二次才成。左手至今发麻。', oldEvent: '他在烬灯原点过灯，渡劫后回来取走了，从此屋里多了一本《借灯簿》。', tell: '“没回来的人，名字旁边我画一盏空灯。”', catchphrase: '“你的灯点了没有？”', quirk: '用右手去托左手的杯子。' }
  },
  qiaoyuntang: {
    strangerLabel: '管赛事的铁面裁判',
    social: { role: 'official' as const, duty: '管金丹档告示与赛事裁判', busy: 0 as const, departs: false },
    past: { former: '别宗的比试裁判', bio: '早年在别宗做了许多年比试裁判，规矩极严，看比试只看规则不看名气。', oldEvent: '有回一位名宿的弟子犯规，她当场判负，此后再没人敢在她面前讨价还价。', tell: '“判罚我不解释第二遍。”', catchphrase: '“条文就在那儿。”', quirk: '在告示末尾添一句短评。' }
  },
  shoudeng: {
    strangerLabel: '借雷坡上守灯的散修',
    social: { role: 'recluse' as const, duty: '守借雷坡上那盏灯', busy: 0 as const, departs: false },
    past: { former: '无名散修', bio: '没人知道他出自哪一宗，只知道他在借雷坡守了很多年。', oldEvent: '曾有人在坡上渡劫失败，他守了那人三天，直到对方能自己站起来。', tell: '“灯还亮着，说明这条路还有人在走。”', catchphrase: '“别站在高处。”', quirk: '每天傍晚把灯芯剪短一点。' }
  },
  jiange_guest: {
    strangerLabel: '剑阁外院里整日找人比剑的来客',
    social: { role: 'recluse' as const, duty: '在剑阁外院与人切磋', busy: 0 as const, departs: false },
    past: { former: '赌剑输了半招的人', bio: '不属于任何一宗，在剑阁外院一住多年，每天只做一件事：找人切磋。', oldEvent: '有回一个新人被他逼得认了输，他却把那一招拆开演了三遍，直到对方看懂。', tell: '“输不可惜，可惜的是不知道输在哪一招。”', catchphrase: '“上坪吧。”', quirk: '每次收剑前都要把剑尖在石阶上轻点三下。' }
  }
} satisfies Record<string, { strangerLabel: string; social: { role: 'official' | 'recluse'; duty: string; busy: 0; departs: boolean }; past: Record<string, string> }>);
