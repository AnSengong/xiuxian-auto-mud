/** Internal accounting diagnostics only. No player/model prose or credentials are read. */
import { getDb } from '../driver.ts';

export function chatAdjudicationUsageForPlayer(playerId: string, since: number) {
  if (!/^[a-zA-Z0-9_.:-]{1,160}$/.test(playerId) || !Number.isSafeInteger(since) || since < 0)
    throw Error('invalid_adjudication_audit_filter');
  return getDb().prepare(`SELECT id, at, provider, model, ok, latency, input_tokens, output_tokens, note
    FROM ai_usage WHERE kind = 'npc_chat_adjudication' AND player_id = ? AND at >= ?
    ORDER BY id DESC LIMIT 20`).all(playerId, since);
}
