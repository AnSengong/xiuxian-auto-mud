/** EXP-MAP-03 fixed service cast. Registration grants no AI capability or tier2 slot. */
import type { NpcDef, NpcPast } from '../types.ts';
import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
import type { SocialProfile } from './social.ts';

export const DEITY_DUTIES = {
  intel: { npcId: 'dy_yinzhao', locationId: 'dy_crossing', service: 'commission_board' },
  broker: { npcId: 'dy_fangyan', locationId: 'dy_market', service: 'sell' },
  clinic: { npcId: 'dy_jiheng', locationId: 'dy_clinic', service: 'buy_use_rest' },
  quartermaster: { npcId: 'dy_chengyu', locationId: 'dy_market', service: 'buy' }
} as const;

/** Service staff use existing author profiles; no unsupported NPC realm rank is invented. */
export const DEITY_NPCS: Readonly<Record<string, NpcDef>> = {
  dy_yinzhao: { key: 'dy_yinzhao', name: '尹照', tier: 1, loc: 'dy_crossing', home: 'dy_crossing', anchored: true,
    ...npcRealmBaselineFields('qiaoyuntang'), desc: '云阙关的记事人，案头分放待领告示与已经验过的回执。风大时，他用镇纸把两叠纸分别压住。',
    lines: ['采集与除害的差事都在关口告示上，揭了再去，办完回来交付。', '浅滩能取回光砂，风台能采定风叶；再往深处，先把回程摸清。', '滩心晶甲须在浅滩狩猎时寻踪，发现后再迎战；只报听来的名字可不算办成。'] },
  dy_fangyan: { key: 'dy_fangyan', name: '方砚', tier: 1, loc: 'dy_market', home: 'dy_market', anchored: true,
    ...npcRealmBaselineFields('shoudeng'), desc: '云阙货栈的收货人，柜前摆着筛砂的细网、晾叶的木盘和验晶的黑布。每件货都当面验清。',
    lines: ['回光砂、定风叶、寂雷晶都收，按货价折半付下品灵石。', '告示要交的货先留出来，余下的再卖给我。', '从旧路带来的货也按原价目算，走远了不等于旧货就没用了。'] },
  dy_jiheng: { key: 'dy_jiheng', name: '纪蘅', tier: 1, loc: 'dy_clinic', home: 'dy_clinic', anchored: true,
    ...npcRealmBaselineFields('chushuye'), desc: '关口药庐的药师，先问伤处再递药。屋里留着一排矮榻，让刚下山的旅人歇脚。',
    lines: ['归元露补气血也补法力，买好后在行囊里服用，战斗中也能用。', '伤重就先坐下歇息；回去渡口买旧药也好，别硬撑着上山。', '药能缓解眼前的伤，突破后的虚弱仍要静养。'] },
  dy_chengyu: { key: 'dy_chengyu', name: '程屿', tier: 1, loc: 'dy_market', home: 'dy_market', anchored: true,
    ...npcRealmBaselineFields('pillVendor'), desc: '货栈旁的补给掌柜，把干粮包与聚气散装在防风的小箱里，每开一箱就再数一遍。',
    lines: ['干粮和聚气散都备着，出关前把回程那一份也留下。', '高处的守点妖物要主动迎战，量力再去。', '货交方砚，伤找纪蘅；走旧路回渡口，也能歇脚补给。'] }
};

export const DEITY_NPC_DETAILS = {
  dy_yinzhao: { strangerLabel: '关口分别压着两叠纸的记事人',
    social: { role: 'official' as const, duty: '登记关口告示，核验交付回执', busy: 0 as const, departs: false },
    past: { former: '驿站书手', bio: '曾在山下驿站为旅人写路条，后来随商队来到关口。', oldEvent: '一张未核实的路条使货队绕行三日，此后他只在核过的条目旁画押。', tell: '“空着，总比写错强。”', catchphrase: '“事情办到了再记。”', quirk: '已验和待验的纸永远分开压。' } },
  dy_fangyan: { strangerLabel: '货栈柜前铺着黑布的收货人',
    social: { role: 'shopkeeper' as const, duty: '收购灵材，当面核价结清货款', busy: 0 as const, departs: false },
    past: { former: '山路货商', bio: '背过药箱也押过矿车，最后在云阙关搭起验货的柜台。', oldEvent: '旧日合伙人卷走货款后，他花了两年把欠下的账一笔笔清完。', tell: '“货与钱，都当面看清。”', catchphrase: '“先过一遍秤。”', quirk: '每天收摊都把验晶黑布抖净。' } },
  dy_jiheng: { strangerLabel: '药庐里整理矮榻的药师',
    social: { role: 'shopkeeper' as const, duty: '售恢复药，照料返程伤者歇息', busy: 0 as const, departs: false },
    past: { former: '行脚医者', bio: '沿商路行医多年，在风口外找到能长年避寒的一间屋。', oldEvent: '大风封路时，她把备用药分给滞留者，后来每年都有人送来修屋的木料。', tell: '“先缓过来，别急着赶路。”', catchphrase: '“药和水都在手边。”', quirk: '给药前总把水碗挪近一些。' } },
  dy_chengyu: { strangerLabel: '货栈旁清点小箱的补给掌柜',
    social: { role: 'shopkeeper' as const, duty: '供应干粮与补气药，提醒预留回程补给', busy: 0 as const, departs: false },
    past: { former: '驮队领路人', bio: '常年往返渡口与关口，留下来的小箱都曾跟他走过山路。', oldEvent: '一次货队轻装赶路，回程缺粮，他折返两趟才把人带齐。', tell: '“出去一份，回来一份。”', catchphrase: '“回程也算上。”', quirk: '把干粮分成去程与回程两包。' } }
} satisfies Record<string, { strangerLabel: string; social: SocialProfile; past: Omit<NpcPast, 'suite'> }>;

/** Candidates only: chapter facts and player-owned completion receipts are created by their action owners. */
export const DEITY_CHAPTER5_BINDINGS = {
  duty_intel: DEITY_DUTIES.intel.npcId, duty_broker: DEITY_DUTIES.broker.npcId,
  duty_clinic: DEITY_DUTIES.clinic.npcId, duty_quartermaster: DEITY_DUTIES.quartermaster.npcId
} as const;

export const DEITY_SHOPS = {
  [DEITY_DUTIES.broker.npcId]: { goods: [] },
  [DEITY_DUTIES.clinic.npcId]: { goods: ['归元露', '疗伤丹', '聚气散'] },
  [DEITY_DUTIES.quartermaster.npcId]: { goods: ['干粮', '聚气散'] }
} as const;
