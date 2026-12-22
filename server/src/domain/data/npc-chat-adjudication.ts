/** D-NPC-LIFE-09: AnSen's explicit 2026-11-02 authorization. No Ambient/autonomy inheritance. */
export const CHAT_ADJUDICATION_NPCS = Object.freeze([
  { id: 'wangzhanggui', scopes: ['life'] },
  { id: 'chenyaoshi', scopes: ['life'] },
  { id: 'zhaotieshan', scopes: ['life'] },
  { id: 'zhoudatyan', scopes: ['life'] },
  { id: 'xuanqingzi', scopes: ['life'] },
  { id: 'huolang', scopes: ['life'] },
  { id: 'shenbo', scopes: ['life'] },
  { id: 'chaposhi', scopes: ['life'] },
  { id: 'qier', scopes: ['life'] },
  { id: 'qiaofu', scopes: ['life'] },
  { id: 'menghe', scopes: ['life'] },
  { id: 'luchi', scopes: ['life'] },
  { id: 'liushen', sectId: 'qingyun', castKey: 'liushen', scopes: ['life', 'garden_harvest', 'garden_work'] },
  { id: 'guisao', sectId: 'qingyun', castKey: 'guisao', scopes: ['life', 'canteen_duty'] },
  { id: 'shida', sectId: 'qingyun', castKey: 'shida', scopes: ['life', 'mine_work', 'mine_stipend'] },
  { id: 'fangshouyi', sectId: 'qingyun', castKey: 'fangshouyi', scopes: ['life', 'lecture_intro', 'lecture_study'] },
  { id: 'hesi', sectId: 'qingyun', castKey: 'hesi', scopes: ['life'] },
  { id: 'guxiaoman', sectId: 'qingyun', castKey: 'guxiaoman', scopes: ['life'] },
  { id: 'shenqinghe', sectId: 'qingyun', castKey: 'shenqinghe', scopes: ['life'] }
].map(row => Object.freeze({ ...row, scopes: Object.freeze([...row.scopes]), approval: 'D-NPC-LIFE-09' })));

export function reviewedChatAdjudicationNpc(id: string, sectId?: string) {
  return CHAT_ADJUDICATION_NPCS.find(row => row.id === id && ('sectId' in row ? row.sectId === sectId : sectId === undefined));
}
