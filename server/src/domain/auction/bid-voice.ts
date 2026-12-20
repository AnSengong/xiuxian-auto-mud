/**
 * D-323 · 竞价四场景台词模板（每场景 90 条 = 10 前缀 × 9 后缀）。
 *
 * 规则先定「谁、多少、什么物品」；模板只把这些事实拼成一句话。
 * AI 只能改写这一句，物品名/数量/金额必须原样（守卫见 auction-voice-policy）。
 */
export const AUCTION_BID_VOICE_SCENES = ['bid_raise', 'bid_outbid', 'bid_lose', 'bid_win'] as const;
export type AuctionBidVoiceScene = typeof AUCTION_BID_VOICE_SCENES[number];

const RAISE_PREFIXES = ['这价，', '啧，', '有意思，', '行啊，', '那我加一口，', '别急，', '我也来，', '掌柜的，', '巧了，', '再抬一抬，'] as const;
const RAISE_SUFFIXES = ['我跟。', '归我了。', '承让。', '这价公道。', '别跟我抢。', '先到先得。', '我要了。', '再加一手。', '看谁先眨眼。'] as const;

const OUTBID_PREFIXES = ['好家伙，', '谁啊，', '这就不地道了，', '行，', '有点意思，', '我还没走呢，', '掌柜的，', '别慌，', '啧，', '来。'] as const;
const OUTBID_SUFFIXES = ['我还出得起。', '再跟一手。', '你确定？', '那就别怪我。', '咱们慢慢来。', '这价我也接。', '谁怕谁。', '再加。', '接着来。'] as const;

const LOSE_PREFIXES = ['罢了，', '唉，', '算你狠，', '这价，', '行吧，', '我认，', '不跟了，', '掌柜的，', '啧，', '有意思。'] as const;
const LOSE_SUFFIXES = ['让给你。', '我退出。', '这价不值。', '你拿去吧。', '下次再说。', '我记下了。', '算你赢。', '不争了。', '到此为止。'] as const;

const WIN_PREFIXES = ['承让，', '哈，', '看来，', '这单，', '行，', '多谢，', '不客气了，', '掌柜的，', '巧了，', '那就。'] as const;
const WIN_SUFFIXES = ['归我了。', '我收下了。', '成交。', '是我的了。', '这价值。', '多谢割爱。', '落槌吧。', '我拿走。', '一言为定。'] as const;

const POOLS: Readonly<Record<AuctionBidVoiceScene, readonly string[]>> = Object.freeze({
  bid_raise: Object.freeze(RAISE_PREFIXES.flatMap(p => RAISE_SUFFIXES.map(s => p + s))),
  bid_outbid: Object.freeze(OUTBID_PREFIXES.flatMap(p => OUTBID_SUFFIXES.map(s => p + s))),
  bid_lose: Object.freeze(LOSE_PREFIXES.flatMap(p => LOSE_SUFFIXES.map(s => p + s))),
  bid_win: Object.freeze(WIN_PREFIXES.flatMap(p => WIN_SUFFIXES.map(s => p + s))),
});

export interface NpcBidLineContext {
  itemKey: string;
  count: number;
  price: number;
  gradeName: string;
}

/** 确定性拼装：同下标同上下文永远同一句；事实原样出现。 */
export function renderNpcBidLine(
  scene: AuctionBidVoiceScene, index: number, ctx: NpcBidLineContext,
): string {
  const pool = POOLS[scene];
  const head = pool[((index % pool.length) + pool.length) % pool.length]!;
  return head + '「' + ctx.itemKey + '」×' + ctx.count + '，' + ctx.price + ctx.gradeName + '。';
}

export function npcBidTemplatePool(scene: AuctionBidVoiceScene): readonly string[] {
  return POOLS[scene];
}
