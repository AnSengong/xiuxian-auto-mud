/**
 * ★ SITUATION-v2：青岚郡府·坊市告示的文案池（只展示、无数值副作用；规则代码在 `domain/situation.ts`）。
 * 依据 PLAN §4 P1、决策 D-WORLD-ADMIN-01（汶国→泠州→青岚郡；云集坊市是郡城坊市区，只有城有府衙公告）。
 *
 * 一期告示 = 若干条「事实句」，每条 = 开头语（YAMEN_LEADS）+ 状态句（YAMEN_BODIES[事实键]，每键 3 种）。
 * 事实键 = `<事实>:<状态>`，由规则从当前世界状态读出；文案不含任何数字、人名、物品名。
 *
 * 口吻守则（D8：凡俗与仙门互不干涉，妖患时府衙请宗门出手）：
 *   · 府衙只能「请仙门援手」「具文相请」，不能「命令」「征调」宗门，也不向宗门征税；
 *   · 只说凡俗看得见的事（官道、匪患、镇上治安、坊市行情、山林异象），不说宗门内部与金丹后的事；
 *   · 每句 ≤ 40 字，由 `tests/situation.test.ts` 守卫。
 */
export const YAMEN_TITLE = '青岚郡府·坊市告示';
export const YAMEN_INTERVAL_DAYS = 7;
export const YAMEN_KEEP = 2;
export const YAMEN_MAX_LINES = 5;

/** 事实的先后顺序：匪患与官道最要紧，其后山林、镇上、坊市、往来 */
export const YAMEN_FACT_ORDER = ['bandit', 'route', 'beast', 'zhen', 'town', 'market', 'ties_sect', 'ties_market', 'calm'] as const;

export const YAMEN_LEADS: readonly string[] = Object.freeze([
  '青岚郡府布告：', '泠州州府行文，', '府衙文书记着，', '坊市告示栏上写道，', '差房回报说，', '郡府晓谕：',
  '汶国青岚郡府布告：', '汶国泠州青岚郡府晓谕：'
]);

export const YAMEN_BODIES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'bandit:strong': ['黑风寨匪势渐盛，郡府已增派差役巡查官道。', '黑风寨聚众日多，行商过路务必结伴，勿夜行。', '山寨成了气候，郡府正筹粮备兵，不日剿办。'],
  'bandit:weak': ['黑风寨近来人手散去大半，官道清静。', '黑风寨势衰，郡府将择机清剿余党。', '山寨不成气候，行商过往可稍宽心。'],
  'route:unsafe': ['官道不靖，行商运货请结伴同行，并向差房报备。', '官道劫案频发，郡府告诫：夜间切勿赶路。', '驿道不太平，货队过境须雇镖师，郡府不担遗失之责。'],
  'route:safe': ['官道太平，商旅往来顺畅。', '近来驿道无事，坊市货路通畅。', '官道平静，差房报称劫案已少。'],
  'route:mid': ['官道往来照旧，行商仍请留意沿途。', '驿道无大事，差房巡查如常。', '官道不好不坏，过路客商自行小心。'],
  'beast:high': ['山林异兽为祸日久，郡府已具文，请仙门援手。', '青云山一带异象不断，郡府遣人上山，求仙门出手。', '山中妖物未平，郡府无力剿除，已请仙门相助。'],
  'beast:calm': ['山林近来安静，樵猎可以入山。', '山中异象渐息，郡府撤去入山禁令。', '青云山脚下平静，樵夫猎户复得入山。'],
  'zhen:low': ['青石镇夜间不靖，郡府已拨差役协防。', '青石镇出了几桩闹事，郡府着令加紧夜巡。', '镇上治安欠佳，差役轮班加密。'],
  'zhen:high': ['青石镇治安良好，夜不闭户。', '镇上太平，差役巡查减半。', '青石镇近来平安无事。'],
  'town:poor': ['青石镇铺面关了几家，郡府酌减商税以安民生。', '镇上生意萧条，郡府已议缓征商税。', '青石镇市面冷落，郡府酌情减税。'],
  'town:thriving': ['青石镇生意红火，商税入库较往年丰。', '镇上买卖兴旺，郡府着差房加强市面巡查。', '青石镇市面繁荣，往来客商日增。'],
  'market:high': ['坊市灵材价高，郡府提醒：谨防以次充好。', '云集坊市灵材行情看涨，交易务须验货。', '坊市灵材走俏，郡府告诫商贩不得哄抬。'],
  'market:low': ['坊市灵材行情低迷，郡府已议暂免部分摊位费。', '云集坊市灵材价贱，商贩多有难处。', '灵材价跌，坊市买家稀少，郡府体恤商户。'],
  'ties_sect:friendly': ['郡府与青云宗往来渐密，妖患之事已有照应。', '青云宗近来与郡府常有书信往还。', '郡府敬仙门，青云宗亦不吝援手。'],
  'ties_sect:strained': ['郡府与青云宗近来疏远，仙凡互不相扰。', '青云宗久无回信，郡府只得自办。', '仙门与官府素不相涉，近来更少往来。'],
  'ties_market:friendly': ['郡府与坊市商会议定，共保市面平安。', '坊市商会与郡府相处融洽。', '郡府保商，商会纳税，各安其位。'],
  'ties_market:strained': ['坊市商会对郡府颇有微词，近日屡有陈情。', '商会与郡府为税赋争执，尚未议定。', '郡府与坊市商会生了嫌隙。'],
  'calm:all': ['郡城一切如常，无事可告。', '近日郡中无大事，诸事照旧。', '府衙无新告示，诸事如常。']
});

/** 读档白名单：每条正文必须是「开头语 + 状态句」的组合 */
export const YAMEN_LINE_POOL: ReadonlySet<string> = new Set(
  Object.values(YAMEN_BODIES).flatMap(bodies => bodies.flatMap(b => YAMEN_LEADS.map(l => l + b)))
);

/**
 * 势力关系跨档时，城/镇里「听人说」的那一句（带 `world_evolution` 出处的现场事件，区域投递）。
 * 键 = `<规范对键>|<档位>`；没登记的组合不出事件（仍体现在告示里）。只列凡俗看得见的对。
 */
export const TIES_NEWS: Readonly<Record<string, string>> = Object.freeze({
  'blackwind|qinglan_yamen|hostile': '官府的差役又在张贴剿匪榜文，黑风寨的名字被圈了红。',
  'blackwind|qinglan_yamen|wary': '听说郡府对黑风寨松了口风，只要不劫商队便不追究。',
  'blackwind|yunji_market|hostile': '坊市里的货郎都在骂黑风寨，说商路被劫怕了。',
  'blackwind|yunji_market|wary': '近来坊市里骂黑风寨的人少了，不知是路好走了还是怕了。',
  'blackwind|yunji_market|neutral': '坊市商贩提到黑风寨，不再咬牙切齿了。',
  'qinglan_yamen|yunji_market|cordial': '郡府与坊市商会走得近，差房在坊市添了岗哨。',
  'qinglan_yamen|yunji_market|neutral': '郡府与坊市商会的交情淡了，商会有人抱怨税重。',
  'qinglan_yamen|yunji_market|wary': '坊市商会对郡府颇有怨言，说商路出事官府不管。',
  'qinglan_yamen|qingyun|cordial': '山下的官差常上青云山走动，听说是商量山林的事。',
  'qinglan_yamen|qingyun|neutral': '官府与青云宗的往来少了，差役不再上山。',
  'cangling_sword|qinglan_yamen|cordial': '官道上匪患吃紧，听说郡府已请苍灵剑宗相助。',
  'cangling_sword|qinglan_yamen|neutral': '近来少见差役往苍灵剑宗送信了。',
  'danxia|qinglan_yamen|cordial': '镇上缺粮，听说郡府向丹霞谷的济人棚求援。',
  'danxia|qinglan_yamen|neutral': '官府与丹霞谷的往来少了，镇上不常听人提起了。',
  'blackwind|sanxiu|hostile': '山外的散修说，黑风寨的人专盯独行的修士。',
  'blackwind|sanxiu|neutral': '独行的散修说，近来官道上没人盯梢了。',
  'sanxiu|yunji_market|cordial': '散修们在坊市的买卖越做越顺。',
  'sanxiu|yunji_market|neutral': '坊市里对散修的态度冷淡了些。',
  'sanxiu|yunji_market|wary': '坊市掌柜们提防起散修来，说他们压价。'
});
