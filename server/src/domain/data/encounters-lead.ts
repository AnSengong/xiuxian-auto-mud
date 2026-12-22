/**
 * STORY-THREAD-B2：后半段**带主线线头**的奇遇（07 §4.2a 的"骨架"）。与 `encounters-late.ts`（日常类，禁用母题词）分开：
 * 这里的奇遇才允许带母题（封、灯、东家……），并且每条都产出一条 `data/story-bridges.ts` 里登记的线头。
 *
 * 纪律：
 * · 线头只挂在"凑近去看/去核对"的选项上；"走开/不碰"不产出（与第一章三条同口径）；
 * · 线头不改奖励：奖励仍是本段候选数值带（`LATE_BANDS`），线头只多给一行"下一步"；
 * · 产出与消费成对：每条线头在桥表里都有点名 NPC 的回应（`npc:<id>:recognize`），玩家拿到就有人接；
 * · 文案不揭 canon 底牌（母题词汇表）：只写"看见了什么"，不写"它意味着什么"。
 */
import type { EncounterChoice, EncounterOutcome } from './encounters.ts';
import { def, kit, type LateEncounterDef, type LateRealmId } from './encounters-late.ts';

const withLead = (bridge: string, ...outs: EncounterOutcome[]): EncounterOutcome[] => outs.map((o) => ({ ...o, lead: bridge }));

interface LeadSpec { id: string; title: string; desc: string; loc: string; realm: LateRealmId; weight: number; bridge: string; look: string; dig: string; lookLog: string; digWin: string; digLose: string }

function lead(s: LeadSpec): LateEncounterDef {
  const k = kit(s.realm);
  const choices: EncounterChoice[] = [
    { text: s.dig, hint: '凑近去翻，有得有失',
      outcomes: withLead(s.bridge, k.out(60, s.digWin, k.stones()), k.out(40, s.digLose, k.hurt())) },
    { text: s.look, hint: '不动手，只把看到的记下来',
      outcomes: withLead(s.bridge, k.out(100, s.lookLog, k.small())) },
    k.pick('不去管它', '不碰不知来路的东西', k.out(100, '你看了一眼，没有靠近，转身走了。'))
  ];
  return def({ id: s.id, title: s.title, desc: s.desc, loc: s.loc, trigger: 'explore', weight: s.weight, realm: s.realm, choices });
}

export const LEAD_ENCOUNTERS: readonly LateEncounterDef[] = Object.freeze([
  /* ───────── 筑基 ───────── */
  lead({ id: 'lead_f_taken_eye', title: '灵脉口子边被动过的痕', loc: 'fd_vein', realm: 'foundation', weight: 7, bridge: 'bridge_eye_taken',
    desc: '裂口边上的石头一圈是温的，唯独东侧一小片是凉的——像是有人从那里取走过什么，取得很利落，连碎屑都扫干净了。',
    dig: '蹲下去摸那片凉石', look: '绕着口子走一圈，把凉的地方记下来',
    digWin: '凉石底下压着一小撮细砂，带着没散尽的灵气。你拢进袋里，指节被冻得发麻。',
    digLose: '你的手刚按上去，一股回卷的灵气顺着掌心撞上来，半条胳膊都麻了。',
    lookLog: '一圈走下来，凉的地方不止一处，彼此隔得不远，像是被人一处一处挨着取过。' }),
  lead({ id: 'lead_f_valley_prints', title: '药谷口的陌生脚印', loc: 'qy_yaogu', realm: 'foundation', weight: 7, bridge: 'bridge_eye_valley',
    desc: '谷口的湿泥上留着一串脚印，靴底花纹整齐，不是采药人的草鞋，也不像宗门弟子的鞋样。脚印进了谷，没见出来。',
    dig: '顺着脚印往谷里探几步', look: '蹲在谷口把靴底的花纹描下来',
    digWin: '你顺着脚印走了一段，在雾里拾到一只被踩扁的空药囊，囊底还沾着点灵砂。',
    digLose: '雾里一脚踩空，你滚下一道浅沟，膝盖和手肘都擦破了。',
    lookLog: '花纹是一排细密的菱格，鞋跟磨得很偏——走路的人习惯往左边使劲。你把它一笔一笔记了下来。' }),
  lead({ id: 'lead_f_gate_prints', title: '洞府石门前的新脚印', loc: 'fd_court', realm: 'foundation', weight: 7, bridge: 'bridge_eye_vein',
    desc: '石门前的浮土上有几行很新的脚印，朝着门又退回来，像是有人站在这里犹豫了很久。门缝底下，压着一线刚刚熄灭的灵光。',
    dig: '趁门前没动静，贴近门缝看', look: '站远些，把脚印的方向和数目记下来',
    digWin: '门缝下的灵光灭得很干净，你在石槛边摸到一粒还温的灵石渣。',
    digLose: '门里忽然响了一声，震得你往后退了好几步，撞在石柱上。',
    lookLog: '脚印来的是同一个人，来了三回，每回都在同一个位置停下。看样子，他在等什么，或者在等谁。' }),
  lead({ id: 'lead_f_south_wagon', title: '驿站外停着的货车', loc: 'ch3_trade_post', realm: 'foundation', weight: 7, bridge: 'bridge_south_caravan',
    desc: '驿站外歇着一辆满载的货车，赶车的不在，货箱用细绳捆得很紧。车辕上搭着一张货单，抬头只有两个字。',
    dig: '趁没人，凑过去看货单', look: '站在路边，把货车的样子记下来',
    digWin: '你把货单的字迹记了个大概，顺手捡到车边掉落的一把碎灵砂，卖得出点钱。',
    digLose: '一个赶车人从驿棚后面转出来，把你狠狠推开，你摔了一跤，掌心全是泥。',
    lookLog: '货车的辙很深，货沉；赶车人的鞋是青布的，底上沾着泽边才有的黑泥。你记下了货箱捆绳的结法。' }),

  /* ───────── 金丹 ───────── */
  lead({ id: 'lead_g_stranger_lamp', title: '一盏不是渡劫者点的灯', loc: 'gd_lamp_row', realm: 'golden', weight: 7, bridge: 'bridge_lamp_stranger',
    desc: '灯阵里有一盏还亮着，灯芯朝外，不朝着座上。渡劫的人点灯，灯芯总是朝着自己——这盏不是。',
    dig: '伸手去拨那盏灯', look: '蹲在灯前看它烧了多久',
    digWin: '你把灯座翻过来，座底刻着一行模糊的小字，字下压着一枚没烧尽的灯芯，你收了起来。',
    digLose: '指尖刚碰到灯，一股热气炸开来，掌心被烫出一串水泡。',
    lookLog: '灯油还很满，烧得很匀，已经点了不止一夜。座边的灰上有人跪过的痕迹，只跪了一小会儿。' }),
  lead({ id: 'lead_g_ledger_page', title: '灯灰里翻出的账页', loc: 'gd_ash_vale', realm: 'golden', weight: 7, bridge: 'bridge_ledger_mismatch',
    desc: '风把灯灰吹开了一角，露出半页被烧去一半的纸，纸上是整整齐齐的格子，每格里记着数目和一个小小的印。',
    dig: '把整页从灰里抽出来', look: '蹲下来，把能读的几行抄下来',
    digWin: '你把残页抽出来，抖掉灰，纸边上还夹着一小块完整的印泥，你顺手收了。',
    digLose: '灰下是一道暗坑，你一脚陷进去，膝盖以下全是滚烫的细灰。',
    lookLog: '能读的几行都是封材的出入，数目一行比一行整，整得不像是一年一年真数出来的。' }),

  /* ───────── 元婴 ───────── */
  lead({ id: 'lead_n_patron_header', title: '芦滩上泡软的货单', loc: 'ns_reed', realm: 'nascent', weight: 7, bridge: 'bridge_patron_header',
    desc: '潮水退去，芦根边露出一叠泡得发软的货单。别处的字都化开了，只有抬头那两个字还清楚。',
    dig: '把货单捞起来', look: '趴下去，把抬头的字摹下来',
    digWin: '货单捞起来大半已烂，但夹层里压着一小袋晶砂，没进水。',
    digLose: '你刚弯腰，脚下的软泥一沉，半身都栽进了潮水里，呛了好几口。',
    lookLog: '抬头只有两个字，没有店号、没有名姓；落款的位置被什么人刻意刮掉了。' }),
  lead({ id: 'lead_n_old_post', title: '守望坡上的旧哨位', loc: 'ns_watch', realm: 'nascent', weight: 7, bridge: 'bridge_seal_post',
    desc: '坡顶有一处很旧的哨位，灯座上的苔被人新刮过一圈。座旁有几个排得很整齐的小石堆，像是什么记号。',
    dig: '拨开石堆看底下', look: '站在哨位上，向远处看一遍',
    digWin: '石堆底下压着一块刻了纹的碎片，纹路很直，像是封的一角，你揣在怀里。',
    digLose: '石堆一塌，碎石滚下来砸在小腿上，疼了好一阵。',
    lookLog: '站在哨位上，南面崖壁的缝隙一览无余。你数了数，这样的哨位在坡上不止一处，彼此遥遥相对。' }),

  /* ───────── 化神 ───────── */
  lead({ id: 'lead_d_split_goods', title: '浅滩上被拆散的货', loc: 'dy_marsh', realm: 'spirit', weight: 7, bridge: 'bridge_split_goods',
    desc: '退潮的石槽里散着几只箱子，箱盖都开着，里头的东西被分成了整整齐齐的几份——像是同一批货，被人一份一份挑开，分给了不同的买家。',
    dig: '蹲下去翻看每一份', look: '站在槽边，数一数分了几份',
    digWin: '你把几份里的东西各抓了一点，竟都是同一种细砂，成色一致。',
    digLose: '槽里残留的灵压忽然翻起，你被掀得退了几步，胸口发闷。',
    lookLog: '一共分了三份，每份的箱子封法不同，里头的东西却一模一样。三份的方向，一份向关里，两份向关外。' })
]);

export function leadEncounterById(id: string): LateEncounterDef | undefined {
  return LEAD_ENCOUNTERS.find((e) => e.id === id);
}
