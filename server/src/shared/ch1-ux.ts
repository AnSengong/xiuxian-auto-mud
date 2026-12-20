/** 第一章只读展示契约；不包含奖励结算、自动寻路或任务状态写口。 */
export interface Ch1Affair {
  key: string;
  category: '主线' | '入门线索' | '固定支线' | '动态委托';
  title: string;
  detail: string;
  line?: string;
  questId?: string;
}
export interface Ch1Navigation {
  targetId: string;
  targetName: string;
  reason: string;
  firstStep?: { label: string; nextId: string; segments?: number; action: { type: 'move'; dir: 'n' | 'e' | 's' | 'w' } };
}
export interface Ch1RewardReceipt {
  key: string;
  playerId: string;
  title: string;
  locName: string;
  tick: number;
  summary: string[];
  details: string[];
  next?: { line: string; title: string; hint: string };
}
