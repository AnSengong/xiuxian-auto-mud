/** EXP-MAP-01 content only. MAP-02 owns live registration; no AI capability is granted. */
import type { NpcDef, NpcPast } from '../types.ts';
import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
import type { SocialProfile } from './social.ts';

export const NASCENT_DUTIES = {
  intel: { npcId: 'ns_wenqiao', locationId: 'ns_crossing', service: 'commission_board' },
  broker: { npcId: 'ns_luheng', locationId: 'ns_market', service: 'sell' },
  clinic: { npcId: 'ns_suyin', locationId: 'ns_clinic', service: 'buy_use_rest' },
  quartermaster: { npcId: 'ns_jiangli', locationId: 'ns_market', service: 'buy' }
} as const;

export const NASCENT_NPCS: Readonly<Record<string, NpcDef>> = {
  ns_wenqiao: { key: 'ns_wenqiao', name: '闻桥', tier: 1, loc: 'ns_crossing', home: 'ns_crossing', anchored: true,
    ...npcRealmBaselineFields('qiaoyuntang'), desc: '照夜渡的记事人，替来往商旅誊写告示，只记亲眼核过的地名与货物。',
    lines: ['渡口告示上写着采集与除害的差事，揭榜后再办，办完回来交付。', '芦滩出潮纹砂，守望坡有照夜苔，深崖的晶砂最难取。', '消息有来处才算消息；传闻我只在纸角记个问号。'] },
  ns_luheng: { key: 'ns_luheng', name: '陆衡', tier: 1, loc: 'ns_market', home: 'ns_market', anchored: true,
    ...npcRealmBaselineFields('shoudeng'), desc: '地方货栈的对口人，柜上放着三只验货盘，收货前总先掂一掂分量。',
    lines: ['潮纹砂、照夜苔、空鸣晶都收，按货价折半付下品灵石。', '揭了告示的货先交告示，别急着卖掉。', '远行先算好回程的盘缠，手里留一点，比一口气花光稳当。'] },
  ns_suyin: { key: 'ns_suyin', name: '苏荫', tier: 1, loc: 'ns_clinic', home: 'ns_clinic', anchored: true,
    ...npcRealmBaselineFields('chushuye'), desc: '渡口药庐的药师，案边铺着供伤者歇脚的草席。药瓶按用途排得整整齐齐。',
    lines: ['潮息散补气血也补法力，买下后到行囊服用。', '伤重先在药庐歇息，缓过一口气再去山里。', '药只管眼前的伤，突破后的虚弱还得按时静养。'] },
  ns_jiangli: { key: 'ns_jiangli', name: '江砾', tier: 1, loc: 'ns_market', home: 'ns_market', anchored: true,
    ...npcRealmBaselineFields('pillVendor'), desc: '补给棚的掌柜，把干粮、补气药与绳索分开装箱，不让潮气串进药瓶。',
    lines: ['这里有干粮和聚气散，出发前先看看行囊。', '芦滩、守望坡、深崖，越往里越难走。', '回来收货找陆衡，疗伤去南边药庐。'] }
};

/** Explicit author content, ready for the existing fixed-cast registries in MAP-02. */
export const NASCENT_NPC_DETAILS = {
  ns_wenqiao: { strangerLabel: '渡口替人誊写告示的记事人',
    social: { role: 'official' as const, duty: '誊写渡口告示，说明资源来源', busy: 0 as const, departs: false },
    past: { former: '商队抄书人', bio: '曾替过路商队记货，后来留在渡口整理告示。', oldEvent: '有次错写一个地名，他走了两天山路亲自订正。', tell: '“没核过的，我会留个问号。”', catchphrase: '“先看清再揭。”', quirk: '写字前先将纸角压平。' } },
  ns_luheng: { strangerLabel: '货栈里掂着验货盘的人',
    social: { role: 'shopkeeper' as const, duty: '收购当地灵材，结清货款', busy: 0 as const, departs: false },
    past: { former: '水路押货人', bio: '多年沿水路押货，熟悉潮湿灵材的成色。', oldEvent: '洪水冲坏过一批货，他把仅剩的好货按原账分给货主。', tell: '“账不清，路就走不长。”', catchphrase: '“先验货。”', quirk: '收好灵石才合上账簿。' } },
  ns_suyin: { strangerLabel: '药庐里整理药瓶的药师',
    social: { role: 'shopkeeper' as const, duty: '售恢复药并指引伤者歇息', busy: 0 as const, departs: false },
    past: { former: '随队药师', bio: '走过许多山路，在渡口搭起了一间小药庐。', oldEvent: '一支伤队曾在她的草席上住了七日，临走替她修好了屋顶。', tell: '“先坐稳，再说话。”', catchphrase: '“药在这里。”', quirk: '每天检查瓶塞有没有返潮。' } },
  ns_jiangli: { strangerLabel: '补给棚下分装干粮的掌柜',
    social: { role: 'shopkeeper' as const, duty: '供应远行干粮与补气药', busy: 0 as const, departs: false },
    past: { former: '行脚货郎', bio: '曾挑担穿过芦滩，如今把担子改成渡口的小棚。', oldEvent: '一回大雨封路，他将备货分给了滞留的旅人。', tell: '“路远，别饿着走。”', catchphrase: '“点清再拿。”', quirk: '把干粮包扎成一样大小。' } }
} satisfies Record<string, { strangerLabel: string; social: SocialProfile; past: Omit<NpcPast, 'suite'> }>;

/** Binding candidates only; chapter actions/facts remain owned by EXP-02, not fabricated here. */
export const NASCENT_CHAPTER4_BINDINGS = {
  duty_intel: NASCENT_DUTIES.intel.npcId, duty_broker: NASCENT_DUTIES.broker.npcId,
  duty_clinic: NASCENT_DUTIES.clinic.npcId, duty_quartermaster: NASCENT_DUTIES.quartermaster.npcId
} as const;

export const NASCENT_SHOPS = {
  [NASCENT_DUTIES.broker.npcId]: { goods: [] },
  [NASCENT_DUTIES.clinic.npcId]: { goods: ['潮息散', '疗伤丹', '聚气散'] },
  [NASCENT_DUTIES.quartermaster.npcId]: { goods: ['干粮', '聚气散'] }
} as const;
