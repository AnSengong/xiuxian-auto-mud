/**
 * D-322 · 坊市拍卖台词的 AI 润色（COMMIT-after 表达层）。
 *
 * 规则已经把"谁买、买什么、多少钱、结果"定死并落库；本文件**只替换展示文本**：
 *  - 输入是已提交的 `say` 场景事件（模板原文），改写后仍要逐项核对事实；
 *  - AI 关闭 / 失败 / 超时 / 守卫不过 ⇒ 保留模板，不写回、不重试；
 *  - 共享预算 + 每个事件只润色一次（instance = 事件 id）；
 *  - 不读玩家背包/钱包/任务，不写任何数值、事实或 Knowledge。
 */
import type { WorldState } from '../domain/types.ts';
import type { AuctionVoiceScene } from '../domain/data/auction-voice.ts';
import { auctionVoiceAllowed } from '../domain/data/auction-voice.ts';
import { guardAuctionVoice } from '../domain/auction/auction-voice-policy.ts';
import { applyRuleEventPresentation, ruleEventRow } from '../db/repositories/event-repo.ts';
import { aiBudget, isAiEnabled, requestAi, type AiRequest } from './ai-gateway.ts';

export interface AuctionVoiceInput {
  eventId: number;
  npcId: string;
  npcName: string;
  tier: number;
  scene: AuctionVoiceScene;
  /** 规则模板（已落库的那一句）。 */
  template: string;
  itemKey: string;
  count: number;
  price: number;
  loc: string;
}

/**
 * 尝试润色一条已提交的坊市台词。**永不抛给调用方**：
 * 关闭、越权、来源过期、守卫失败都只是"不写回"，模板继续可读。
 */
export async function polishAuctionVoice(w: WorldState, input: AuctionVoiceInput): Promise<void> {
  try {
    if (!isAiEnabled()) return;
    if (!auctionVoiceAllowed(input.npcId, input.tier, input.scene)) return;
    const row = ruleEventRow(input.eventId);
    if (!row || row.kind !== 'say' || row.audience !== 'scene'
      || row.speaker !== input.npcName || row.text !== input.template) return;

    const view = Object.freeze({
      kind: 'auction_voice' as const,
      ruleText: JSON.stringify({
        template: input.template,
        protected: [input.itemKey, String(input.count), String(input.price)],
        scene: input.scene,
      }),
      npc: Object.freeze({ id: input.npcId, name: input.npcName, tier: input.tier }),
      loc: input.loc,
      instanceId: 'auction:event:' + input.eventId,
    });
    const req: AiRequest = {
      kind: 'auction_voice',
      view: view as AiRequest['view'],
      accounting: {
        scope: 'shared', npcId: input.npcId, subtemplate: 'auction_voice',
        instanceId: view.instanceId,
      },
      budget: { ...aiBudget('light', 4000, 'off'), maxRetries: 0 },
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      requestAi(req),
      new Promise<Awaited<ReturnType<typeof requestAi>>>(resolve => {
        timer = setTimeout(() => resolve({
          ok: false, provider: 'none', model: '', latencyMs: req.budget.timeoutMs, error: 'timeout',
        }), req.budget.timeoutMs + 100);
      }),
    ]).finally(() => { if (timer) clearTimeout(timer); });

    if (!result.ok) return;
    const safe = guardAuctionVoice({
      template: input.template, itemKey: input.itemKey, count: input.count, price: input.price,
    }, result.text);
    if (!safe) return;

    /* 落库前后都要复核：事件可能被后续流程改写/移除。 */
    const latest = ruleEventRow(input.eventId);
    if (!latest || latest.text !== input.template || latest.speaker !== input.npcName
      || latest.audience !== 'scene' || latest.kind !== 'say') return;
    applyRuleEventPresentation(latest, safe);
  } catch {
    /* 规则台词已经提交；润色失败绝不外溢。 */
  }
}
