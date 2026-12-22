import { SWORD_INCIDENT_DUTIES } from '../world-incident-lines.ts';
/**
 * EXP-SECT-02：苍灵剑宗（`cangling_sword`）——第二个正式宗门，**只增配置与内容，不改任何规则**（铁律 9 / D-275）。
 *
 * 它是什么
 *   · 苍岭古道西侧的剑阁外院（`ch3_sword_outer`，CH3-G3 的公开访客试剑）仍原样开放、不授宗籍；
 *     外院再往西是苍灵剑宗的山门（本文件登记的事务堂），所以"访客"和"正式弟子"是两道门、两本账。
 *   · 入宗的真实前置 = 在剑阁外院完成一场试剑（任务线 `cangling_trial`，由访客试剑回执推进）+ 炼气一层。
 *     已入青云的人不能再入本宗（SC-15：无多宗会员、无隐式转宗）。
 *   · 只配必填项：18 处部门地点、7 位 tier1 职责人、真实 admission。公共卡司 / 同门 / 导师 / 小比 / 愿望线 / 差事 /
 *     风声 / 值勤班表等可选能力一概不配（SC-02：缺省保持不可用，不错配填空）——所以本宗**不占 tier2 名额**。
 *   · `expansion: true`：新入宗与新办理受 `LGE_SECT_EXPANSION` 管（默认关）；关着时山门前直说"暂未开放"，已入宗的人照常走动。
 *
 * 布局沿用青云 18 处的邻接（旋转 90°：山门在东、与外院相接），回程路径因此与青云一样齐；改布局请连带 exp-sect-topo-01 的旋转摆放守卫一起过。
 */
import type { LocationDef, NpcDef, NpcPast } from '../../types.ts';
import type { SocialProfile } from '../social.ts';
import type { SectConfig, SectDepartment, SectRole } from '../sects.ts';
import { npcRealmBaselineFields } from '../npc-realm-baselines.ts';
import { makeSectMentorRoster } from '../ch3-mentor-roster.ts';

export const CANGLING_SECT_ID = 'cangling_sword';
/** 访客外院（CH3-G3）在这里只当"山门前的路"用；它自己的定义、规则与访客服务一字不动 */
const GATE_FROM = 'ch3_sword_outer';

const P = CANGLING_SECT_ID + '_';   // 注册表预检要求宗门内 id 以宗 id 打头
const L: Record<SectDepartment, string> = {
  office: P + 'office', garden: P + 'garden', mine: P + 'mine', training: P + 'training', forge: P + 'forge', pills: P + 'pills',
  teaching: P + 'teaching', library: P + 'library', quarters: P + 'quarters', archive: P + 'archive', discipline: P + 'discipline',
  hall: P + 'hall', backhill: P + 'backhill', cliff: P + 'cliff', forbidden: P + 'forbidden', chores: P + 'chores', canteen: P + 'canteen', arena: P + 'arena'
};
const N: Record<SectRole, string> = {
  officer: P + 'qichanggeng', gardener: P + 'ruanshen', miner: P + 'qida', forger: P + 'gezhu',
  pillVendor: P + 'xiaohuichun', lecturer: P + 'baitingsong', librarian: P + 'weilao'
};
const loc = (dept: SectDepartment, name: string, desc: string, exits: LocationDef['exits'], npcs: string[] = []): [string, LocationDef] =>
  [L[dept], { key: L[dept], name, tag: '界', desc, exits, npcs }];

const LOCATIONS: Record<string, LocationDef> = Object.fromEntries([
  loc('office', '山门事务堂', '石阶尽头一座敞堂，案上摆着剑牌与勤务簿，日常差事、贡献账和俸禄各有一本册子。', { e: GATE_FROM, n: L.forge, s: L.garden, w: L.training } as LocationDef['exits'], [N.officer]),
  loc('garden', '剑兰园', '畦里种的是剑兰与几样入丹的草，土路窄窄的，苗旁搁着沾泥的小锄。', { e: L.chores, n: L.office, s: L.arena, w: L.mine }, [N.gardener]),
  loc('mine', '剑矿坑', '坑口堆着拣选后的矿料，碎渣另放一边，旁边留着验料的空地。', { e: L.garden, n: L.training, s: L.backhill, w: L.library }, [N.miner]),
  loc('training', '悟剑室', '一间收得住风的石室，墙上刻着前人悟剑时留下的浅痕，适合闭关运气。', { e: L.office, n: L.pills, s: L.mine, w: L.teaching }),
  loc('forge', '铸剑坊', '剑炉旁摆着钳锤与备好的材料，炉壁留着经年的火痕。外门弟子可向铸剑师傅请教兵器与护具的逐级强化。', { e: L.canteen, s: L.office, w: L.pills }, [N.forger]),
  loc('pills', '回春丹房', '架上的小瓷瓶一格一格排开，柜边的兑换账册逐颗登记着丹药。', { e: L.forge, s: L.training }, [N.pillVendor]),
  loc('teaching', '授剑堂', '堂中立着一排木剑，墙上的剑图从收势画起，旁边题着：收不住的剑，比没有剑更危险。', { e: L.training, s: L.library, w: L.discipline }, [N.lecturer]),
  loc('library', '剑谱阁外间', '旧谱按架摆着，借阅簿旁压着一张纸条：翻谱轻些，别折页。', { e: L.mine, n: L.teaching, w: L.archive }, [N.librarian]),
  loc('quarters', '内门剑舍', '一排临崖的小院，院门口各挂着一柄木剑牌。院里静得很，偶尔有人推门出来看你一眼。', { s: L.discipline }),
  loc('archive', '剑谱阁里间', '一道木栅隔开外间与里间，栅上挂着铜锁。里间的剑谱用黄绫包着，借阅簿上全是内门弟子的名字。', { e: L.library }),
  loc('discipline', '戒律堂', '黑漆大门半掩，门楣悬着「戒律」二字。门口的石碑上，第一条被人摸得发亮。堂里不许外人进，有事只能在门口说。', { e: L.teaching, n: L.quarters, w: L.hall }),
  loc('hall', '苍灵殿', '主峰顶上的大殿，殿门终年只开一扇。殿后一条石阶通往封剑的洞府，台阶上落满了松针。', { e: L.discipline }),
  loc('backhill', '后山剑冢边缘', '剑矿往南，山路越走越窄，尽头拦着一道木栏，栏里插着无数断剑。守山的弟子说，夜里剑冢里偶尔会有鸣声。', { n: L.mine, s: L.forbidden, w: L.cliff }),
  loc('cliff', '悔剑崖', '光秃秃的崖顶，只有一块蒲团大小的平石。犯了门规的弟子在这里面壁，山风大得人站不稳。', { e: L.backhill }),
  loc('forbidden', '封剑谷', '石阶上落着封条。再往里，地上刻着一圈套一圈看不懂的纹路，正中压着一柄没有出鞘的剑，四下里静得发沉。', { n: L.backhill }),
  loc('chores', '剑童院', '几排通铺挨着柴房，檐下晾着洗得发白的短褂。白天人都出去干活了，夜里这里最热闹。', { w: L.garden }),
  loc('canteen', '剑堂膳房', '长条木桌一排排摆开，灶上的大锅从早冒气到晚。谁几时来吃饭、谁好几天没来，掌勺的人心里都有数。', { w: L.forge }),
  loc('arena', '比剑场', '一块夯实的方场，四角立着记名的木牌。比剑时这里围满了人，平日只有几个弟子在场边对着木桩比划。', { n: L.garden })
]);

const npc = (role: SectRole, name: string, dept: SectDepartment, desc: string, line: string): [string, NpcDef] =>
  [N[role], { key: N[role], name, loc: L[dept], desc, tier: 1, gold: 0, anchored: true, occupation0: '宗门管事', lines: [line], ...npcRealmBaselineFields(role) }];

const NPCS: Record<string, NpcDef> = Object.fromEntries([
  npc('officer', '祁长庚', 'office', '腰悬剑牌的事务堂执事，话少，账目清。', '“剑牌在身，规矩在心。差事做完回来交付；贡献、勤务与俸禄，都在这里算。”'),
  npc('gardener', '阮婶', 'garden', '管剑兰园的妇人，手上总沾着泥。', '“兰苗认水不认人。照料差事在事务堂领，别踩了畦。”'),
  npc('miner', '戚大', 'mine', '剑矿坑的监工，嗓门大，手却稳。', '“矿要拣干净，渣里常夹着好料。先领灵矿整理的差事，再下坑。”'),
  npc('forger', '葛铸', 'forge', '守着剑炉的铸剑师傅，眼里只有火色。', '“铁不骗人。强化要外门资格，灵石和材料都得带齐。”'),
  npc('pillVendor', '萧回春', 'pills', '丹房管事，下笔如下药，一分不差。', '“一颗也不能少。下品丹药用贡献换，中品还没开放。”'),
  npc('lecturer', '白听松', 'teaching', '授剑堂的讲师，讲剑先讲收势。', '“出剑易，收剑难。灵根定快慢，心神定成败；修为没满，别硬冲。”'),
  npc('librarian', '卫老', 'library', '守剑谱阁的老人，不爱说话，爱擦剑匣。', '“翻谱轻些，别折页。先攒感悟，心魔未清莫急着冲关。”')
]);

/** 三份手写内容（本职档案 / 路人称呼 / 旧事）——各表按宗并入（见 SectConfig.people），不在全局表里逐宗加行 */
interface Person { profile: SocialProfile; strangerLabel: string; past: Omit<NpcPast, 'suite'> }
const person = (role: SectRole, profile: SocialProfile, strangerLabel: string, past: Omit<NpcPast, 'suite'>): [string, Person] => [N[role], { profile, strangerLabel, past }];
const PEOPLE: Record<string, Person> = Object.fromEntries([
  person('officer', { role: 'official', duty: '核验剑牌与勤务账', busy: 0, departs: false }, '腰悬剑牌的事务堂执事',
    { former: '剑牌库的记账人', bio: '年轻时替剑阁登记来往的剑牌，后来被调去管宗里的勤务簿。', oldEvent: '曾有一块剑牌记错了主人，连夜翻遍旧册才改正。', tell: '“记账先记人，再记事。人对了，账才对。”', catchphrase: '“剑牌在身，规矩在心。”', quirk: '说话前先用指节叩一下案角。' }),
  person('gardener', { role: 'laborer', duty: '照料剑兰', busy: 0, departs: false }, '袖口沾泥的管园妇人',
    { former: '后山采兰人', bio: '从山坡上采野兰起手，后来把兰苗一株株移进了园里。', oldEvent: '一场夜雨里，抱着兰盆在檐下守了一夜。', tell: '“兰苗认水不认人，你对它上心，它就肯长。”', catchphrase: '“别踩畦。”', quirk: '蹲下时总先拍掉膝上的土。' }),
  person('miner', { role: 'laborer', duty: '拣选剑矿', busy: 0, departs: false }, '嗓门大的矿坑监工',
    { former: '矿坑背料的苦力', bio: '早年在坑里背料，后来熟了矿脉，做起监工。', oldEvent: '一次塌方前听见顶上的响动，抢先把人喊出了坑。', tell: '“料可以再采，人只有一个。”', catchphrase: '“稳着点，别抢。”', quirk: '下坑前总要先摸一摸坑口的石头。' }),
  person('forger', { role: 'craftsman', duty: '看守剑炉', busy: 0, departs: false }, '守着剑炉的师傅',
    { former: '炉前拉风箱的学徒', bio: '从拉风箱学起，多年后才被允许独自守一座剑炉。', oldEvent: '头回开炉火候过了头，一炉料全废，此后每炉都先看火色再动手。', tell: '“火色不会撒谎，人才会。”', catchphrase: '“看火。”', quirk: '说话时眼睛盯着炉口。' }),
  person('pillVendor', { role: 'shopkeeper', duty: '看守丹房', busy: 0, departs: false }, '手稳的丹房管事',
    { former: '药铺的称药伙计', bio: '以前替人称药，后来被请进丹房管账。', oldEvent: '有位客人多给了药钱，追了半条街才还回去。', tell: '“药和账都一样，差一分都不行。”', catchphrase: '“一颗也不能少。”', quirk: '递药前总再点一遍。' }),
  person('lecturer', { role: 'official', duty: '讲授收剑之道', busy: 0, departs: false }, '握着木剑讲课的讲师',
    { former: '剑童的启蒙师', bio: '教过许多初学的剑童，讲剑总从收势讲起。', oldEvent: '有个弟子出剑太猛伤了同伴，此后头一课总是怎么收手。', tell: '“出剑谁都会，收得住才算会。”', catchphrase: '“先收，再出。”', quirk: '讲到要紧处，会用木剑轻敲地面。' }),
  person('librarian', { role: 'recluse', duty: '看守剑谱', busy: 0, departs: false }, '擦着剑匣的守阁老人',
    { former: '剑匣匠人', bio: '早年给人做剑匣，后来被请来看守剑谱阁。', oldEvent: '有卷剑谱被雨淋湿，用炭火烘了几天才救回来。', tell: '“谱是死的，剑是活的，翻谱的人得知道自己要什么。”', catchphrase: '“轻些。”', quirk: '擦剑匣时从不抬头看来人。' })
]);

export const CANGLING_SWORD: SectConfig = {
  worldIncident: SWORD_INCIDENT_DUTIES,
  id: CANGLING_SECT_ID, name: '苍灵剑宗', mapZone: 'cangling', expansion: true,
  /* 入宗前置 = 在剑阁外院完成一场试剑（任务线 cangling_trial 第 1 级，见 data/questline-cangling.ts）+ 炼气一层 */
  admission: { questLine: 'cangling_trial', minStage: 1, minRealm: 1, text: '须炼气一层，并在苍岭剑阁的试剑坪完成一场试剑。' },
  departments: L, roles: N, locations: LOCATIONS, npcs: NPCS, people: PEOPLE,
  /* ALC-02-C 宗门丹房：丹方与材料来源见 data/alchemy.ts */
  alchemy: { recipes: ['cuifeng'] },
  /* STORY-THREAD-B6：导师名册（3 位，手写）。占 tier2 ×3，仍在 2026-10-23 的余量规则内
     （新增宗门可选能力合计 ≤ 12、动态晋升至少空 6）。路线沿用 v1 模板（凝锋/吐纳御火/培元护体），只写人。 */
  mentors: makeSectMentorRoster(CANGLING_SECT_ID, [
    { slot: 'edge', name: '祁松寒', department: 'training', route: 'edge',
      biography: '在试剑坪陪人拆招二十年，出手前总先让对方站稳。教人凝锋，先教收剑：能收得住的剑，才算真的练到了。' },
    { slot: 'flame', name: '许鹤鸣', department: 'teaching', route: 'flame',
      biography: '年轻时守过剑炉，后来转去传功堂讲吐纳。常说剑意如火，收放要先学会熄；讲御火时总先问对方呼吸是否接得上。' },
    { slot: 'ward', name: '梅映雪', department: 'library', route: 'ward',
      biography: '看守剑谱阁多年，习惯把前人受击后的判断抄在页边。教培元护体，重复一句话：先护住自己，才谈得上出剑。' }
  ]),
  entry: { from: GATE_FROM, dir: 'w' }
};
