/**
 * 坊市拍卖行的到场规则。
 *
 * 拍卖是**坊市现场**功能：远程可以看快照，但寄售/购买/开拍/出价必须在坊市片区。
 * 这样既保留“看见行情”的信息，又不让任何人隔着地图远程扫货。
 */
export const AUCTION_HALL_LOCATIONS = ['yj_jie', 'yj_shouhuo'] as const;

export const AUCTION_HALL_BLOCKED = '需到云集大街或收购行才能寄售、购买或出价。';

export interface AuctionAccess {
  canTrade: boolean;
  blockedReason: string | null;
}

export function auctionAccessOf(loc: string | undefined): AuctionAccess {
  const canTrade = typeof loc === 'string' && (AUCTION_HALL_LOCATIONS as readonly string[]).includes(loc);
  return { canTrade, blockedReason: canTrade ? null : AUCTION_HALL_BLOCKED };
}
