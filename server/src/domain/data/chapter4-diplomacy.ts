import {NASCENT_DUTIES} from './nascent-npcs.ts';
/** Rule-owned costs and result. Public aftermath changes supplies, never a model's judgement. */
export const CHAPTER4_DIPLOMACY={
 intel:NASCENT_DUTIES.intel,broker:NASCENT_DUTIES.broker,material:'潮纹砂',sourceLoc:'ns_reed',
 proofContribution:12,normalNeed:3,recoveredNeed:2,
 entry:'闻桥替你记下交涉来由：“不必先查案或动手。回本宗事务堂，以12可用贡献换一封信函，再带潮纹砂去货棚找陆衡赎回封材。泽岸局势平稳时，对方少收一份物资。”',
 returned:'陆衡验过信函与物资，将截留的封材按原单退还：“我只担保这批货退清。南边经手人做的是转运生意，与这批封材签押相连，姓名与背后买主，我没有能交给你的证据。”',
} as const;
export type DiplomacyQuote='ordinary'|'repaired'|'victory';
export interface Chapter4DiplomacyRecord {
 sequence:number;stage:'started'|'certified'|'settled';leadFirst:boolean;startedDay:number;entryLow:number;
 proof:{sectId:string;day:number;contribution:number;reputation?:{policy:'sect_reputation_v1';value:number}}|null;
 payment:{quote:DiplomacyQuote;item:'潮纹砂';count:number;day:number}|null;
}
