/** 切磋视图（服务端判好，前端只展示并原样回传 `spar` 意图；前端不算资格 / 收益 / 胜负）。 */
export interface SparPartnerView {
  npcId: string;
  name: string;
  /** same = 同阶（只练手）；up = 低打高（向上挑战，胜了有收益）；down = 高打低（必须压境，压境胜有收益） */
  mode: 'same' | 'up' | 'down';
  status: 'available' | 'blocked';
  reason?: string;
  /** 这一场若获胜有没有收益：up / pressed / none */
  rewarded: 'up' | 'pressed' | 'none';
  actions: Array<{ label: string; press: boolean }>;
}
/** S-B 镜像对手：只给名字与境界名（不泄露属性 / 装备）；id 以 'p:' 开头，原样回传 spar 意图 */
export interface SparMirrorTargetView { id: string; name: string; stage: string; mode: 'same' | 'up' | 'down'; status: 'available' | 'blocked'; reason?: string; rewarded: 'up' | 'pressed' | 'none'; actions: Array<{ label: string; press: boolean }> }
export interface SparMirrorView { optedOut: boolean; targets: SparMirrorTargetView[] }
export interface SparView { rewardedToday: number; dailyLimit: number; partners: SparPartnerView[]; mirror?: SparMirrorView }
