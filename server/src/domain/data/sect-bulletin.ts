/**
 * ★ C2-46 宗门近况公告的数表与文案池（只展示、无数值副作用；规则代码在 domain/sect-bulletin.ts）。
 *
 * 一期近况 = 若干条「事实句」，每条 = 开头语（BULLETIN_LEADS，10 种）+ 状态句（BULLETIN_BODIES[事实键]，每键 3 种）⇒ 每个事实 30 种说法。
 * 事实键 = `<事实>:<状态>`；状态由规则从本宗权威状态里读出（封印档位 / 灵气高低 / 灵材价高低 / 有效风声 / 有无公示事迹），
 * 文案里不出现任何具体数字、人名、物品名（避免「公告替玩家定数」），玩家想看数在宗门面板别的分组里看。
 *
 * 调参 / 扩展：
 *   · 周期 `BULLETIN_INTERVAL_DAYS`、保留期数 `BULLETIN_KEEP` 改这里；
 *   · 加一类事实：在 `BULLETIN_BODIES` 加键（每键 3 句）、在 domain/sect-bulletin.ts 的 `factKeys` 加一条读出规则；
 *   · 文案换说法只改这里（每句 ≤ 40 字，由测试守卫）。
 */
export const BULLETIN_INTERVAL_DAYS = 7;
/** 每宗保留最近几期（更早的只留游标，不留正文） */
export const BULLETIN_KEEP = 2;
/** 每期最多几条事实句（事实多时按 FACT_ORDER 取前几条） */
export const BULLETIN_MAX_LINES = 5;
/** 事实的先后顺序（封印最要紧，其次灵气、风声、坊市、事迹） */
export const FACT_ORDER = ['seal', 'spirit', 'rumor', 'market', 'deed'] as const;

export const BULLETIN_LEADS: readonly string[] = Object.freeze([
  '这七日里，', '事务堂台账记着，', '执事们议论说，', '公告栏上写道，', '山门里都在传，',
  '这一周，', '据管事所报，', '近来山中，', '值日弟子回话说，', '本期所见，'
]);

const BASE_BULLETIN_BODIES: Record<string, readonly string[]> = {
  'seal:dormant': ['后山禁地一切如常，黑石静静压着。', '后山的符纸还新，没有人报过异动。', '守山弟子说，禁地这几日安安静静。'],
  'seal:loosening': ['后山禁地的纹路暗了几道，夜里常有东西从石缝里钻出来。', '守山弟子报，封印松了，夜里石缝有动静。', '后山木栏上的符纸黑了一片，封印像是松动了。'],
  'seal:worsening': ['后山的封条又裂了两张，禁地的灯整夜不灭。', '封印越发不稳，后山夜里时有异响。', '守山弟子说，禁地里的东西越闹越凶。'],
  'seal:critical': ['后山黑石底下的东西在翻身，封印眼看撑不住了。', '封印危急，后山的纹路熄了大半，亟需同门合力。', '山上人心惶惶，都说后山的封印怕是要破。'],
  'seal:resolved': ['后山的纹路重新亮起，封印已稳。', '封印平息，山上的灵气正一点点回来。', '后山安静了，守山弟子说这回是全宗合力压住的。'],
  'spirit:low': ['山里灵气稀薄，修炼比往日慢，药田也歉收。', '灵脉不旺，修炼室里坐着都觉得气不够用。', '灵气薄了，药园的收成大不如前。'],
  'spirit:mid': ['山里灵气平稳，修炼药田都照旧。', '灵脉无大碍，同门修炼如常。', '灵气不盛不衰，管事们说日子照旧过。'],
  'spirit:high': ['山里灵气充盈，修炼比往日顺些。', '灵脉旺，同门们打坐都觉得轻快。', '灵气足得很，药田的苗也长得精神。'],
  'market:high': ['坊市里有大主顾在收灵材，价钱走高。', '坊市灵材行情看涨，收货的出手阔绰。', '听说坊市有人高价收灵性材料。'],
  'market:mid': ['坊市灵材行情平稳。', '坊市里灵材的价钱不涨不跌。', '坊市收货照常，没什么新鲜事。'],
  'market:low': ['坊市灵材行情低迷，买家少了。', '灵性材料在坊市只能贱卖，收货的不见踪影。', '听说坊市的大主顾收手了，灵材卖不上价。'],
  'rumor:garden_yield': ['药园那边有风声，这阵子收成要看天。', '管事说药园近日要多留心。', '药园的风声传开了，同门都在议论收成。'],
  'rumor:mine_yield': ['灵矿那边有风声，矿脉似乎有新动静。', '管事说矿场近日有些动静，收成有变。', '灵矿的风声传开了，都盼着多出点矿。'],
  'deed:some': ['同门里最近有人做出了值得一提的事，事务堂已记下。', '公告栏上多了几条同门的事迹。', '有同门立了功，事务堂记了一笔，名字请本人自行定夺。']
};

/**
 * SITUATION-v2：宗门之间的往来（友好 / 疏远）。事实键 `ties:<对方宗门 id>:friendly|strained`，由 `situation.ts` 的关系档位读出；
 * 正文由宗门名生成，模块加载时一次性展开，保证读档白名单（LINE_OK）与出刊用同一份。关系状态未建（开关关着）⇒ 不出任何一句，
 * 公告与加入本功能之前逐字节一致。只写本宗弟子看得见的往来，不写金丹后总宗与隐世（那些消息不进近况公告）。
 */
const SECT_NAMES: Readonly<Record<string, string>> = { qingyun: '青云宗', cangling_sword: '苍灵剑宗', danxia: '丹霞谷' };
const TIES_BODIES: Record<string, readonly string[]> = {};
for (const [id, name] of Object.entries(SECT_NAMES)) {
  TIES_BODIES['ties:' + id + ':friendly'] = [
    name + '的人近来常来往，同门都说两家交情不浅。',
    '听说本宗与' + name + '走得近，事务堂常有书信往还。',
    name + '那边来了人，执事们以礼相待，相谈甚欢。'
  ];
  TIES_BODIES['ties:' + id + ':strained'] = [
    '本宗与' + name + '近来有些疏远，执事们都不多提。',
    '听说' + name + '那边对本宗颇有微词，同门私下议论。',
    name + '的人在山下遇见本宗弟子，只点头不多话。'
  ];
}
export const BULLETIN_BODIES: Readonly<Record<string, readonly string[]>> = Object.freeze({ ...BASE_BULLETIN_BODIES, ...TIES_BODIES });
