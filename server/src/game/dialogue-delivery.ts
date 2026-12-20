import type { GameEvent } from '../domain/types.ts';
import { dialogueHistoryKey, recordTrackedTurn, truncateText, DIALOGUE_TURN_MAX_CHARS } from './dialogue-context.ts';

export interface DialogueDeliveryContext { playerId: string; loc: string; talkNpcId?: string }

/** Called only after commit; short-lived presentation context, never a fact or memory write. */
export function rememberCommittedDialogue(events: readonly GameEvent[], context: DialogueDeliveryContext, ids: readonly number[] = []): Map<number, (text: string) => void> {
  const updates = new Map<number, (text: string) => void>();
  const eligible = events.filter(event => event.npcId === context.talkNpcId
    && (event.actor === context.playerId || event.actor == null && event.audience === 'scene'
      && event.talkActorId === context.playerId && !!event.talkTurnId)
    && event.loc === context.loc && !event.presentation
    && !event.freeDialogue && !event.ambientChat
    && (event.audience === 'self' || (event.audience === 'scene' && event.npcId === context.talkNpcId)
      || (event.audience === undefined && event.memo === true && event.npcId === context.talkNpcId)));
  const speakers = new Set(eligible.filter(event => event.t === 'say' && event.speaker).map(event => event.npcId!));
  for (const npcId of speakers) {
    const parts = eligible.filter(event => event.npcId === npcId).flatMap(event => {
      if (event.t === 'say' && event.speaker) return [{ event, text: event.text, prefix: '' }];
      if (event.memo && (event.t === 'epic' || event.t === 'sys')) return [{ event, text: event.text, prefix: '【当面场景】' }];
      return [];
    }).filter((part, index, all) => all.findIndex(other => other.text === part.text && other.prefix === part.prefix) === index);
    if (!parts.length) continue;
    // Keep a share of the window for every part, including the final name/introduction.
    const perPart = Math.max(1, Math.floor((DIALOGUE_TURN_MAX_CHARS - parts.length + 1) / parts.length));
    const render = () => parts.map(part => truncateText(part.prefix + part.text, perPart)).join('\n');
    const updateTurn = recordTrackedTurn(dialogueHistoryKey(context.playerId, npcId), 'npc', render(), parts.filter(part => !part.prefix).map(part => part.text));
    for (const part of parts) {
      const index = events.indexOf(part.event);
      const id = ids[index];
      if (id !== undefined && id > 0) updates.set(id, text => { part.text = text; updateTurn(render()); });
    }
  }
  return updates;
}
