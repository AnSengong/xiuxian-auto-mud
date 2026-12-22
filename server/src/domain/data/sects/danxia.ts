import { DANXIA_INCIDENT_DUTIES } from '../world-incident-lines.ts';
/**
 * EXP-SECT-03：丹霞谷（`danxia`）——第三个正式宗门，**只增配置与内容，不改任何规则**（铁律 9 / D-275）。
 *
 * 它是什么
 *   · 泽边渡口北侧的公共外坊与济人棚（`ch3_valley_outer` / `ch3_valley_aid`，CH3-G5 的公共诊疗）仍原样开放、不授宗籍；
 *     丹霞谷的正门在渡口**南**侧——所以"来问路 / 协助的访客"和"正式弟子"是两道门、两本账。
 *   · 山门接在渡口而不是外坊：外坊受 `CH3_CLINIC_ENABLED` 管，关着时从别处走进外坊会被拒（`locationRefusal`）。
 *     若正门挂在外坊上，诊疗一关，宗里的人就走不出来；挂在渡口上，诊疗开关怎么变都不会困住任何人（SC-22）。
 *   · 入宗的真实前置 = 先向外坊接待、再向济人棚医务执事了解过当日接待（任务线 `danxia_service`，读玩家自己存档里的"谈过话"）
 *     + 炼气一层。已入青云 / 苍灵的人不能再入本宗（SC-15：无多宗会员、无隐式转宗）。
 *   · 只配必填项：18 处部门地点、7 位 tier1 职责人、真实 admission。可选能力一概不配（SC-02），所以**不占 tier2 名额**
 *     （用户 2026-10-23 确认的余量规则：至少空 6 个、新增宗门可选能力合计 ≤ 12）。
 *   · `expansion: true`：新入宗与新办理受 `LGE_SECT_EXPANSION` 管（默认关）。
 *
 * 布局沿用青云 18 处的邻接（旋转 180°：正门朝北、与渡口相接）。
 */
import type { LocationDef, NpcDef, NpcPast } from '../../types.ts';
import type { SocialProfile } from '../social.ts';
import type { SectConfig, SectDepartment, SectRole } from '../sects.ts';
import { npcRealmBaselineFields } from '../npc-realm-baselines.ts';
import { makeSectMentorRoster } from '../ch3-mentor-roster.ts';

export const DANXIA_SECT_ID = 'danxia';
/** 公共渡口（CH3-G1 走廊）：正门挂在它南侧；诊疗外坊挂在它北侧，两者互不相干 */
const GATE_FROM = 'ch3_marsh_ferry';

const P = DANXIA_SECT_ID + '_';   // 注册表预检要求宗门内 id 以宗 id 打头
const L: Record<SectDepartment, string> = {
  office: P + 'office', garden: P + 'garden', mine: P + 'mine', training: P + 'training', forge: P + 'forge', pills: P + 'pills',
  teaching: P + 'teaching', library: P + 'library', quarters: P + 'quarters', archive: P + 'archive', discipline: P + 'discipline',
  hall: P + 'hall', backhill: P + 'backhill', cliff: P + 'cliff', forbidden: P + 'forbidden', chores: P + 'chores', canteen: P + 'canteen', arena: P + 'arena'
};
const N: Record<SectRole, string> = {
  officer: P + 'leiqinghe', gardener: P + 'lanyi', miner: P + 'yueshi', forger: P + 'dingshengpa',
  pillVendor: P + 'subanxia', lecturer: P + 'hezhiqiu', librarian: P + 'guanlao'
};
const loc = (dept: SectDepartment, name: string, desc: string, exits: LocationDef['exits'], npcs: string[] = []): [string, LocationDef] =>
  [L[dept], { key: L[dept], name, tag: '界', desc, exits, npcs }];

const LOCATIONS: Record<string, LocationDef> = Object.fromEntries([
  loc('office', '谷务堂', '渡口南侧的石径尽头是一座敞堂，案上药签与勤务簿分开摆着，日常差事、贡献账和俸禄各有一本册子。', { n: GATE_FROM, w: L.forge, e: L.garden, s: L.training } as LocationDef['exits'], [N.officer]),
  loc('garden', '百草圃', '畦里种的是入丹的寻常药草，土路窄窄的，苗旁搁着染了草汁的小锄。', { n: L.chores, w: L.office, e: L.arena, s: L.mine }, [N.gardener]),
  loc('mine', '石髓坑', '坑口堆着凿出的石髓，夹着毒砂的另放一边，旁边留着验料的空地。', { n: L.garden, w: L.training, e: L.backhill, s: L.library }, [N.miner]),
  loc('training', '凝神室', '一间收得住风的石室，墙上刻着前人静坐时留下的浅痕，适合闭关运气。', { n: L.office, w: L.pills, e: L.mine, s: L.teaching }),
  loc('forge', '药炉坊', '药炉旁摆着钳锤与备好的材料，炉壁留着经年的火痕。外门弟子可向炉匠请教兵器与护具的逐级强化。', { n: L.canteen, e: L.office, s: L.pills }, [N.forger]),
  loc('pills', '丹霞丹房', '架上的小瓷瓶一格一格排开，柜边的兑换账册逐颗登记着丹药。', { n: L.forge, e: L.training }, [N.pillVendor]),
  loc('teaching', '授药堂', '堂中挂着药性图，图旁的讲义把禁忌写在最前：先记住不能做什么，再谈能做什么。', { n: L.training, e: L.library, s: L.discipline }, [N.lecturer]),
  loc('library', '药经阁外间', '旧经按架摆着，借阅簿旁压着一张纸条：翻经轻些，别折页。', { n: L.mine, w: L.teaching, s: L.archive }, [N.librarian]),
  loc('quarters', '内谷药舍', '一排临溪的小院，院门口各挂着一块药名牌。院里静得很，偶尔有人推门出来看你一眼。', { e: L.discipline }),
  loc('archive', '药经阁里间', '一道木栅隔开外间与里间，栅上挂着铜锁。里间的药经用黄绫包着，借阅簿上全是内谷弟子的名字。', { n: L.library }),
  loc('discipline', '守律堂', '黑漆大门半掩，门楣悬着「守律」二字。门口的石碑上，头一条被人摸得发亮。堂里不许外人进，有事只能在门口说。', { n: L.teaching, w: L.quarters, s: L.hall }),
  loc('hall', '丹霞殿', '谷心高处的大殿，殿门终年只开一扇。殿后一条石阶通往封丹的洞府，台阶上落满了松针。', { n: L.discipline }),
  loc('backhill', '后谷瘴气边缘', '石髓坑往东，山路越走越窄，尽头拦着一道木栏，栏上缠着褪了色的符纸。守谷的弟子说，夜里常有淡淡的药烟从里头飘出来。', { w: L.mine, e: L.forbidden, s: L.cliff }),
  loc('cliff', '省过崖', '光秃秃的崖顶，只有一块蒲团大小的平石。犯了谷规的弟子在这里面壁，山风大得人站不稳。', { n: L.backhill }),
  loc('forbidden', '封丹洞', '石阶上落着封条。再往里，地上刻着一圈套一圈看不懂的纹路，正中压着一只没有开封的药鼎，四下里静得发沉。', { w: L.backhill }),
  loc('chores', '药童院', '几排通铺挨着柴房，檐下晾着洗得发白的短褂和一排排药袋。白天人都出去干活了，夜里这里最热闹。', { s: L.garden }),
  loc('canteen', '药膳房', '长条木桌一排排摆开，灶上的大锅从早冒着药香。谁几时来吃饭、谁好几天没来，掌勺的人心里都有数。', { s: L.forge }),
  loc('arena', '论药场', '一块夯实的方场，四角立着记名的木牌。论药时这里围满了人，平日只有几个弟子在场边对着药秤比划。', { w: L.garden })
]);

const npc = (role: SectRole, name: string, dept: SectDepartment, desc: string, line: string): [string, NpcDef] =>
  [N[role], { key: N[role], name, loc: L[dept], desc, tier: 1, gold: 0, anchored: true, occupation0: '宗门管事', lines: [line], ...npcRealmBaselineFields(role) }];

const NPCS: Record<string, NpcDef> = Object.fromEntries([
  npc('officer', '雷青禾', 'office', '袖口别着药签的谷务堂执事，说话慢，账目细。', '“药签在手，规矩在心。差事做完回来交付；贡献、勤务与俸禄，都在这里算。”'),
  npc('gardener', '兰姨', 'garden', '管百草圃的妇人，指甲缝里总是青汁。', '“苗不嫌慢，人才嫌。照料差事在谷务堂领，别踩了药畦。”'),
  npc('miner', '岳石', 'mine', '石髓坑的监工，话少，眼毒。', '“料拣干净，夹着毒砂的先挑出来。先领灵矿整理的差事，再下坑。”'),
  npc('forger', '丁炉生', 'forge', '守着药炉的炉匠，手背上全是烫痕。', '“炉火不骗人。强化要外门资格，灵石和材料都得带齐。”'),
  npc('pillVendor', '苏半夏', 'pills', '丹房管事，称药极准。', '“一颗也不能多给。下品丹药用贡献换，中品还没开放。”'),
  npc('lecturer', '贺知秋', 'teaching', '授药堂的讲师，讲药先讲禁忌。', '“先问禁忌，再问功效。灵根定快慢，心神定成败；修为没满，别硬冲。”'),
  npc('librarian', '管老', 'library', '守药经阁的老人，眼神好，嘴却紧。', '“翻经轻些，别折页。先攒感悟，心魔未清莫急着冲关。”')
]);

/** 三份手写内容（本职档案 / 路人称呼 / 旧事）——各表按宗并入（见 SectConfig.people），不在全局表里逐宗加行 */
interface Person { profile: SocialProfile; strangerLabel: string; past: Omit<NpcPast, 'suite'> }
const person = (role: SectRole, profile: SocialProfile, strangerLabel: string, past: Omit<NpcPast, 'suite'>): [string, Person] => [N[role], { profile, strangerLabel, past }];
const PEOPLE: Record<string, Person> = Object.fromEntries([
  person('officer', { role: 'official', duty: '核对药签与勤务账', busy: 0, departs: false }, '袖口别着药签的谷务执事',
    { former: '药铺的簿记', bio: '年轻时替药铺记药材出入，后来被请来管谷里的勤务与账目。', oldEvent: '有批药材记串了批次，带人连夜逐包重核，才没让错药出谷。', tell: '“药材记错一笔，吃药的人就多一分险。”', catchphrase: '“先核，再发。”', quirk: '递签子前总先把签头对齐。' }),
  person('gardener', { role: 'laborer', duty: '照料药圃', busy: 0, departs: false }, '提着小药锄的管圃妇人',
    { former: '采药的山民', bio: '从小跟着长辈上山认草，后来把常用的药苗一株株请进圃里。', oldEvent: '一年大旱，半夜背水浇圃，保住了最娇的几畦苗。', tell: '“草认得人，你肯等它，它就肯给你好药。”', catchphrase: '“慢些，别伤根。”', quirk: '说话时手里总捻着一片草叶。' }),
  person('miner', { role: 'laborer', duty: '拣选石髓', busy: 0, departs: false }, '满手石粉的采石监工',
    { former: '采石场的石匠', bio: '早年在采石场凿石，后来熟了石髓的纹路，做起坑里的监工。', oldEvent: '有回凿出的石髓里嵌着毒砂，当场封了坑，让所有人退到风口。', tell: '“石头不会说话，可它的纹路会。看明白了再下手。”', catchphrase: '“退一步。”', quirk: '收工时用袖子把工具逐件擦净。' }),
  person('forger', { role: 'craftsman', duty: '看守药炉', busy: 0, departs: false }, '守着药炉的炉匠',
    { former: '药炉旁添火的小工', bio: '从添火学起，多年后才被允许独自守一座药炉。', oldEvent: '一炉药火大了半分，宁可倒掉重炼，也不肯交出去。', tell: '“火差一分，药差一成，这笔账不能赖给别人。”', catchphrase: '“稳火。”', quirk: '说话时总盯着炉门缝里的光。' }),
  person('pillVendor', { role: 'shopkeeper', duty: '看守丹房', busy: 0, departs: false }, '称药极准的丹房管事',
    { former: '药堂的抓药学徒', bio: '从抓药学起，后来被请进丹房管起兑换与账目。', oldEvent: '有人拿旧方来换丹，没有照单发药，先请医者确认了用法。', tell: '“丹给谁、怎么吃，我都要问清楚。”', catchphrase: '“一颗也不能多给。”', quirk: '称药前先擦一遍秤盘。' }),
  person('lecturer', { role: 'official', duty: '讲授药性禁忌', busy: 0, departs: false }, '捏着药草讲课的讲师',
    { former: '游方的医者', bio: '早年游方行医，后来在谷里讲药性与禁忌。', oldEvent: '曾因一味药性讲得含糊，让学徒配错了剂量，此后总把禁忌讲在最前。', tell: '“先讲不能做什么，再讲能做什么。”', catchphrase: '“先问禁忌。”', quirk: '讲课时习惯拈起一片干药草示范。' }),
  person('librarian', { role: 'recluse', duty: '看守药经', busy: 0, departs: false }, '翻着药经的守阁老人',
    { former: '药方抄录人', bio: '早年替人抄药方，后来被请来看守药经阁。', oldEvent: '有卷药经被虫蛀了一角，用薄纸一页页托补了很久。', tell: '“药经上每一笔都关人命，抄错一笔不得了。”', catchphrase: '“看仔细。”', quirk: '翻页前先吹去纸上的细灰。' })
]);

export const DANXIA_SECT: SectConfig = {
  worldIncident: DANXIA_INCIDENT_DUTIES,
  id: DANXIA_SECT_ID, name: '丹霞谷', mapZone: 'heishui', expansion: true,
  /* 入宗前置 = 先向外坊接待、再向济人棚医务执事了解过当日接待（任务线 danxia_service 第 1 级，见 data/questline-danxia.ts）+ 炼气一层 */
  admission: { questLine: 'danxia_service', minStage: 1, minRealm: 1, text: '须炼气一层，并先后向外坊接待和济人棚的医务执事了解过当日接待。' },
  departments: L, roles: N, locations: LOCATIONS, npcs: NPCS, people: PEOPLE,
  /* ALC-02-C 宗门丹房：丹方与材料来源见 data/alchemy.ts */
  alchemy: { recipes: ['huiyuan'] },
  /* STORY-THREAD-B6：导师名册（3 位，手写）。占 tier2 ×3，仍在 2026-10-23 的余量规则内
     （新增宗门可选能力合计 ≤ 12、动态晋升至少空 6）。路线沿用 v1 模板（凝锋/吐纳御火/培元护体），只写人。 */
  mentors: makeSectMentorRoster(DANXIA_SECT_ID, [
    { slot: 'edge', name: '蒲知远', department: 'training', route: 'edge',
      biography: '以针为锋的医修，针路要准，下针前总先问病人哪里最疼。教人凝锋，教的是手稳：稳得住，才下得去。' },
    { slot: 'flame', name: '舒晚照', department: 'teaching', route: 'flame',
      biography: '掌丹炉的火候三十年。讲吐纳御火时，总让弟子先数炉里的火苗，数清了再谈收放。' },
    { slot: 'ward', name: '章怀安', department: 'library', route: 'ward',
      biography: '整理药案与伤情记录的老医师。教培元护体，重视弟子复盘每一次受伤后的判断：伤是怎么来的，比伤多重更要紧。' }
  ]),
  entry: { from: GATE_FROM, dir: 's' }
};
