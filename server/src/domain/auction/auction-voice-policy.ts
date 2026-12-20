/**
 * D-322：拍卖台词的**事实守卫**。
 *
 * AI 可以把规则台词改得有人味，但不许改事实：
 *  - 物品名、数量、单价必须逐字出现；
 *  - 不得出现模板里没有的新数字（防止它自己编价、编抽成、编时间）；
 *  - 单行短句、最多 160 字；结构化/多行输出一律拒绝。
 *
 * 返回 `null` = 不安全，调用方保留模板原文（绝不中断玩法）。
 */
export interface AuctionVoiceFacts {
  template: string;
  itemKey: string;
  count: number;
  price: number;
}

function digitsOf(text: string): string[] {
  return text.match(/\d+/g) ?? [];
}

export function guardAuctionVoice(facts: AuctionVoiceFacts, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
  if (!text || text.length > 160) return null;
  if (/[\r\n]/.test(text)) return null;
  if (!text.includes(facts.itemKey)) return null;
  if (!text.includes(String(facts.count))) return null;
  if (!text.includes(String(facts.price))) return null;
  const allowed = new Set(digitsOf(facts.template));
  for (const d of digitsOf(text)) if (!allowed.has(d)) return null;
  return text;
}
