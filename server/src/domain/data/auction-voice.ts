/**
 * D-322：坊市拍卖台词的**显式能力名单**（铁律 8 的第五个例外）。
 *
 * 与 `AMBIENT_CHAT_NPCS` / `SECT_VOICE` 同一条纪律：
 *  - **名单一行 = 一次评审**，不是 tier 级放行；
 *  - 只允许把**规则已经决定**的拍卖事件（谁买、买什么、多少钱）说得像个人；
 *  - 不接 cognition / intent / 长期记忆 / 自主行动；AI 文本不进 Knowledge。
 *
 * tier2 走既有的「重要 NPC 可润色」分层，不占本名单；tier0 / tier1 必须在这里具名。
 */
export const AUCTION_VOICE_SCENES = ['grab', 'pass', 'bid_raise', 'bid_outbid', 'bid_lose', 'bid_win'] as const;
export type AuctionVoiceScene = typeof AUCTION_VOICE_SCENES[number];

/**
 * 具名名单（当前只评审了坊市收购行的岑九；他是 tier1，且坊市台词是他本职会说的话）。
 * 要加人：在这里加一行 + 在 DECISIONS 里留一次评审记录，别改成 tier 级开关。
 */
export const AUCTION_VOICE: Readonly<Record<string, readonly AuctionVoiceScene[]>> = Object.freeze({
  cenjiu: Object.freeze(['grab', 'pass', 'bid_raise', 'bid_outbid', 'bid_lose', 'bid_win'] as const),
});

/** tier2 及以上按既有分层可润色；tier0 / tier1 只认名单里的具名条目。 */
export function auctionVoiceAllowed(npcId: string, tier: number, scene: AuctionVoiceScene): boolean {
  if (tier >= 2) return true;
  return (AUCTION_VOICE[npcId] ?? []).includes(scene);
}
