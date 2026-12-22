/** EXP-02-B: rule-authored investigation, independent from the unfinished combat/negotiation routes. */
import { NASCENT_DUTIES } from './nascent-npcs.ts';

export const CHAPTER4_INVESTIGATION = {
  version: 1, switchName: 'LGE_CHAPTER4', dailyLimit: 2,
  entryLow: 20, ledgerLow: 12, witnessLow: 8, rewardLow: 80,
  sampleLocation: 'ns_reed', sampleName: '封材残样',
  buyerName: '杜行简', buyerRole: '南路封材转运经手人',
  intel: NASCENT_DUTIES.intel, broker: NASCENT_DUTIES.broker, clinic: NASCENT_DUTIES.clinic,
  freeFacts: ['south_hint', 'blue_shoes', 'supply_link']
} as const;
export const CHAPTER4_STEPS = ['start', 'ledger', 'sample', 'witness', 'resolve'] as const;
export type Chapter4Step = (typeof CHAPTER4_STEPS)[number];
/** STORY-THREAD-B2：主线之桥线头也可作免费入口（登记见 data/story-bridges.ts 的 CHAPTER4_BRIDGE_LEADS；无产出方时恒不命中） */
export type Chapter4LeadSource = (typeof CHAPTER4_INVESTIGATION.freeFacts)[number] | 'bridge_south_caravan' | 'bridge_ledger_mismatch' | 'paid';
export type Chapter4Solution = 'investigation' | 'combat' | 'negotiation';
export const CHAPTER4_FACTS = [
  'ch4_trace_lead', 'ch4_ledger_checked', 'ch4_sample_found', 'ch4_witness_checked',
  'ch4_buyer_identified', 'ch4_cache_reported', 'ch4_resolved', 'ch4_buyer_escaped', 'ch4_cache_seized', 'ch4_buyer_vouched', 'ch4_cache_returned'
] as const;
export type Chapter4Fact = (typeof CHAPTER4_FACTS)[number];

export const CHAPTER4_STEP_CONTENT = {
  start: { label: '南去：追查截留封材', detail: '闻桥可以替你追查南路转运的账目。有本人核实的旧线索可免情报费，没有线索也能付费办理。',
    text: '闻桥展开渡口来货簿：“青布鞋与退货信只是一头，另一头要查实。先去东边货棚，请陆衡核对那批封材的转运账。记下你的来由，已经够我们开查。”' },
  ledger: { label: '南去：核对转运账', detail: '支付12下品灵石查阅旧账，核对转运批次。每游戏日最多推进两次调查。',
    text: '陆衡翻出一页旧账：“原交货人到渡口就交了手，下一程另有人经办。这张转运签缺了落款，货箱封口却用了特别的灰绳。去芦滩细搜卸货留下的残样，再找药庐的苏荫核对那天的见闻。”' },
  sample: { label: '南去：细搜封材残样', detail: '到潮纹芦滩使用细搜，寻找与账页批次一致的封口残样。样本只记作本人调查证据，不能买卖。',
    text: '你循着账页上的卸货位置细搜，在芦根下找到一段灰绳与封材碎屑。批次划痕吻合，封材残样已记入你的调查回执；带着它去药庐，请苏荫核实。' },
  witness: { label: '南去：核实卸货见闻', detail: '支付8下品灵石核对药庐诊簿与证人见闻。须已亲自取得封材残样。',
    text: '苏荫将残样和诊簿对照：“灰绳割伤过一名转运人的手，来处、日期与这批货吻合。那人替南路经手人办事，签押和收货凭据留在这一页。拿回去让闻桥把两份记录合在一起。”' },
  resolve: { label: '南去：提交旁证结案', detail: '把账页、残样与证人核实合并结案；封材残样随卷存档，整章奖励每人仅一次。',
    text: '闻桥逐项核对账页、残样与诊簿：“落款是杜行简，做的是南路封材转运。他经手了被截留的这一批货，这就是我们目前查明的身份。后面是谁出价、这些货最终作何用处，证据还不到，不能往下猜。只有一桩我敢说：货单抬头不写店号，只写两个字——东家。南边的人都这么叫它，没人说得出东家姓什么。”封材残样随案卷封存，藏货去向也有了可追溯的记录。' }
} as const;

export const CHAPTER4_REMEDY = {
  start: '到照夜渡口找闻桥；缺少旧线索也能支付20下品灵石开始调查。',
  ledger: '到照夜货棚找陆衡核账，备好12下品灵石；不够可先做告示或出售余材。',
  sample: '沿货棚东边到潮纹芦滩，实际细搜一次，取得封材残样回执。',
  witness: '带着已取得的残样回执，到渡口药庐找苏荫，备好8下品灵石。',
  resolve: '回照夜渡口找闻桥，提交账目、残样和证人核实结案。',
  daily: '今日两次调查额度已用完，下一游戏日可继续；现有回执保留，可先回药庐歇息或办理其他差事。',
  sealed: '这份调查记录无法核实，已封存；不会扣费或重新发放奖励，请保留存档供核查。'
} as const;
