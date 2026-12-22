/** Approved total 30 lower stones / 40 contribution, paid only at actual nodes. */
export const SETTLEMENT_NODES: readonly { title: string; stones: number; contribution: number; instruction: string }[] = [
  { title: '核验腰牌与登记住处', stones: 10, contribution: 10, instruction: '请执事核验已有腰牌、登记住处；没有腰牌可当面补领，已有的不会再发。' },
  { title: '传功堂入门课', stones: 10, contribution: 15, instruction: '随讲师熟悉经络与运气次序，消耗5精力。这堂入门课不增加修为或感悟；研习功法另领讲义，再到静修处参悟。' },
  { title: '药园交接', stones: 10, contribution: 15, instruction: '带基础灵草1份到药园交给管事。灵草可从药园日常或本周期药田收成取得。' }
];
