/** Non-generative ranking only. The caller must supply already permitted rule facts. */
export interface SemanticCandidate { id: string; text: string }
export interface SemanticRank { id: string; score: number }
export interface SemanticRankProvider {
  rank(text: string, candidates: readonly SemanticCandidate[]): Promise<readonly SemanticRank[]>;
}

/** Bounds apply before inference, including to providers supplied by an adapter. */
export const LIFE_SEMANTIC_LIMITS = Object.freeze({
  queryChars: 240, candidates: 48, candidateChars: 512, idChars: 160, cacheEntries: 256,
});

export function validSemanticQuery(text: unknown): text is string {
  return typeof text === 'string' && text.trim().length > 0 &&
    Array.from(text).length <= LIFE_SEMANTIC_LIMITS.queryChars;
}

/** A malformed or oversized set is rejected as a whole, never silently truncated. */
export function validatedSemanticCandidates(input: unknown): readonly SemanticCandidate[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > LIFE_SEMANTIC_LIMITS.candidates) return [];
  const seen = new Set<string>();
  const result: SemanticCandidate[] = [];
  for (const row of input) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || typeof row.text !== 'string' ||
      !row.id.length || row.id !== row.id.trim() || Array.from(row.id).length > LIFE_SEMANTIC_LIMITS.idChars ||
      /[\u0000-\u001f\u007f]/u.test(row.id) || seen.has(row.id) || !row.text.trim() ||
      Array.from(row.text).length > LIFE_SEMANTIC_LIMITS.candidateChars || /[\u0000\u007f]/u.test(row.text)) return [];
    seen.add(row.id);
    result.push({ id: row.id, text: row.text });
  }
  return result;
}

/** Encoder output cannot introduce IDs or text. Any malformed row closes this result. */
export function validatedSemanticRanking(input: unknown, candidates: readonly SemanticCandidate[]): readonly SemanticRank[] {
  if (!Array.isArray(input) || input.length > LIFE_SEMANTIC_LIMITS.candidates) return [];
  const allowed = new Set(candidates.map(row => row.id));
  const best = new Map<string, number>();
  for (const row of input) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !allowed.has(row.id) ||
      typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < -1 || row.score > 1 ||
      Object.keys(row).some(key => key !== 'id' && key !== 'score')) return [];
    best.set(row.id, Math.max(best.get(row.id) ?? -1, row.score));
  }
  return [...best].map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

/** No World, DB, query cache, generated reply, action selection, or acceptance threshold here. */
export async function rankAllowedLifeFacts(provider: SemanticRankProvider | undefined, query: string,
  candidates: readonly SemanticCandidate[]): Promise<readonly SemanticRank[]> {
  if (!provider || !validSemanticQuery(query)) return [];
  const permitted = validatedSemanticCandidates(candidates);
  if (!permitted.length) return [];
  try { return validatedSemanticRanking(await provider.rank(query, permitted), permitted); }
  catch { return []; }
}
