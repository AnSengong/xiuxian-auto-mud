import type { Player, GameEvent } from './types.ts';
/** Called by the single Gateway only after the talk rule counter actually grows.
 * The proposal validator stays free of event production; NPC prose is never evidence.
 */
export function recordCommissionTalk(player: Player, npcId: string, events: GameEvent[]): void {
  for (const q of player.flags.questLog ?? []) {
    const c = q.combination;
    if (!c || c.stage === 2 || q.acceptedTick === undefined || q.settledTick !== undefined || q.closedTick !== undefined || q.expiredTick !== undefined ||
        /* ★ C2-52c：除害（击杀）/ 护送（到达会合）的 stage0 都不是"跟谁说句话" —— 与调查一样，这一步不该记交谈 */
        ((c.family === 'field_inquiry' || c.family === 'field_hunt' || c.family === 'escort_meet') && c.stage === 0)) continue;
    const expected = c.stage === 0 ? c.targetId : q.issuerNpcId;
    if (npcId === expected) events.push({ t: 'sys', text: '（已记录这次当面交谈，任务进度按规则核对。）', actor: player.id,
      loc: player.loc, npcId, audience: 'self', questTalk: { questId: q.id, npcId } });
  }
}
