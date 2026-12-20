/**
 * ★ **AI-VOICE-VARIETY-01（2026-11-04，AnSen 批准"1+2"）**：
 * 「他近来对别人说过的几句话」—— 跨玩家共享、只收**规则台词**的短清单，
 * 喂给 AI 当**禁复述清单**（载荷里的 `avoid`）。
 *
 * ============================================================================
 * 一、它要解决的问题（用户的现场观察）
 * ============================================================================
 *
 * "接入大模型的 NPC 和接入闲聊的 NPC 都一直在回复固定话语。"
 *
 * 规则层的台词池本来就小（多数 NPC 的 `lines` 只有 2~3 句，社交层再套一层岔开 / 婉拒 / 收尾池）。
 * 而闲聊载荷里只有**这一个玩家**最近 2 轮的历史 ⇒ 同一个 NPC 换个玩家、或换个会话，
 * 模型看到的底稿几乎一样，于是每次都给出同义句。本模块补的正是"跨玩家那一半"。
 *
 * ============================================================================
 * 二、三条边界（每一条都对应既有铁律，改之前先读）
 * ============================================================================
 *
 * ① **只收规则层已经提交的台词**（`AmbientRequest.ruleReply`）。
 *    AI 产出的文本一律不进 —— D-252 的口径是"不存玩家原话、不存 AI 文本"，
 *    而**跨玩家**的桶一旦收 AI 文本，A 的私事就可能顺着 prompt 漏到 B 身上
 *    （铁律 8 / T-092 隐私读口）。规则台词本来对任何来人都说，所以它是安全的。
 *
 * ② **无主**：键只有 `npcId`。不记是谁、不记玩家原话、不记地点、不记时间。
 *    它回答的是"这个人最近嘴上挂着哪几句"，不是"他对谁说了什么"。
 *
 * ③ **有界**：每 NPC `NPC_RULE_LINES_MAX` 句、每句 `NPC_RULE_LINE_MAX_CHARS` 字、
 *    桶数上限 `NPC_RULE_LINE_BUCKETS_MAX`（按插入序淘汰最旧）。
 *    **内存态、不落库、重启即清** —— 与 `dialogue-context` 的历史桶同一条取舍。
 *
 * ============================================================================
 * 三、它**不**做什么
 * ============================================================================
 *
 * - ❌ 不参与任何判定：不进 `social`、不进知识、不进 Knowledge / 传闻、不写玩家状态。
 * - ❌ 不取代 `history`：`history` 是"这位玩家与他的最近两句"，本模块是"他对所有人说过的"，
 *   两者回答不同的问题，合并会让某一方失真。
 * - ❌ 不是长期记忆：它只影响"这句别再说一遍"，不是"他记得什么"。
 */
import { truncateText } from './dialogue-context.ts';

/** 每个 NPC 最多记几句（够覆盖一个小台词池，又不至于把 prompt 撑满） */
export const NPC_RULE_LINES_MAX = 8;
/** 每句记多长（只用来判"像不像同一句"，不是展示文本） */
export const NPC_RULE_LINE_MAX_CHARS = 40;
/** 桶数上限（含随机路人；按插入序淘汰最久没被写过的） */
export const NPC_RULE_LINE_BUCKETS_MAX = 256;

const LINES = new Map<string, string[]>();

/**
 * 记一句**规则台词**（同一个 NPC 的桶，跨玩家共享）。
 *
 * 去重按**截断后的字面**：同一句再说一次不会占掉第二个格子 ——
 * 否则一个只有 2 句台词的 NPC 会让清单里全是同一句的两个副本，禁复述等于没禁。
 */
export function rememberNpcRuleLine(npcId: string, line: string): void {
  if (!npcId) return;
  const body = truncateText((line ?? '').trim(), NPC_RULE_LINE_MAX_CHARS);
  if (!body) return;
  let bucket = LINES.get(npcId);
  if (!bucket) {
    bucket = [];
    LINES.set(npcId, bucket);
    /* Map 保序 ⇒ 最早的键在最前；淘汰不碰"刚写过的"那个键（它已在最后） */
    while (LINES.size > NPC_RULE_LINE_BUCKETS_MAX) {
      const oldest = LINES.keys().next();
      if (oldest.done || oldest.value === npcId) break;
      LINES.delete(oldest.value);
    }
  }
  if (!bucket.includes(body)) bucket.push(body);
  while (bucket.length > NPC_RULE_LINES_MAX) bucket.shift();
  /* 触碰即挪到最后（淘汰按"最久未写"） */
  LINES.delete(npcId);
  LINES.set(npcId, bucket);
}

/**
 * 读出该 NPC 的禁复述清单（**只读副本**，从旧到新，最多 `NPC_RULE_LINES_MAX` 句）。
 *
 * 调用方（`ambient-runner.dispatch`）在**本轮规则台词入桶之前**读它 ——
 * 于是清单是"他先前说过的"，而不是"他这一轮正要用的兜底句"。
 */
export function recentNpcRuleLines(npcId: string, limit: number = NPC_RULE_LINES_MAX): string[] {
  const bucket = LINES.get(npcId);
  if (!Array.isArray(bucket) || bucket.length === 0) return [];
  const n = Math.max(0, Math.min(NPC_RULE_LINES_MAX, Math.trunc(limit)));
  if (!n) return [];
  return bucket.slice(-n);
}

/** 清空（重置世界 / 测试夹具用） */
export function clearNpcRuleLines(): void {
  LINES.clear();
}

/** 诊断用：当前有多少个桶（探针看"有没有泄漏式增长"） */
export function npcRuleLineBucketCount(): number {
  return LINES.size;
}
