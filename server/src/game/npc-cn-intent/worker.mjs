import { parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { pipeline, env } from '@huggingface/transformers';

// Explicit preparation may download. Gameplay only reads a previously prepared cache.
env.cacheDir = workerData.cacheDir;
env.allowRemoteModels = workerData.allowRemote === true;
const extractor = await pipeline('feature-extraction', 'Xenova/bge-small-zh-v1.5', {
  revision: '75c43b0', dtype: 'q8', device: 'cpu',
  local_files_only: workerData.allowRemote !== true,
  session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 }
});
const rows = [];
for (const item of workerData.examples) {
  const output = await extractor(item.text, { pooling: 'cls', normalize: true });
  rows.push({ intent: item.intent, vector: Array.from(output.data) });
}
parentPort.postMessage({ type: 'ready', examples: rows.length });
// Only authored candidate vectors are retained. Queries and query results are never cached.
const candidateVectors = new Map();
const rankLimits = workerData.rankLimits;
let busy = false;
const cosine = (a, b) => Math.max(-1, Math.min(1, a.reduce((sum, value, index) => sum + value * b[index], 0)));
async function candidateVector(text) {
  const fingerprint = createHash('sha256').update(text).digest('hex');
  let vector = candidateVectors.get(fingerprint);
  if (vector) {
    candidateVectors.delete(fingerprint); candidateVectors.set(fingerprint, vector);
    return vector;
  }
  const output = await extractor(text, { pooling: 'cls', normalize: true });
  vector = Array.from(output.data);
  while (candidateVectors.size >= rankLimits.cacheEntries) candidateVectors.delete(candidateVectors.keys().next().value);
  candidateVectors.set(fingerprint, vector);
  return vector;
}
parentPort.on('message', async ({ type, id, text, allowed, candidates }) => {
  if (busy) { parentPort.postMessage({ id, error: 'worker_busy' }); return; }
  busy = true;
  try {
    if (type === 'rank') {
      const seen = new Set();
      if (!rankLimits || typeof text !== 'string' || !text.trim() || Array.from(text).length > rankLimits.queryChars ||
        !Array.isArray(candidates) || !candidates.length || candidates.length > rankLimits.candidates || candidates.some(row => {
          if (!row || typeof row.id !== 'string' || !row.id || row.id !== row.id.trim() ||
            Array.from(row.id).length > rankLimits.idChars || /[\u0000-\u001f\u007f]/u.test(row.id) || seen.has(row.id) ||
            typeof row.text !== 'string' || !row.text.trim() || Array.from(row.text).length > rankLimits.candidateChars ||
            /[\u0000\u007f]/u.test(row.text)) return true;
          seen.add(row.id); return false;
        })) throw Error('invalid_rank_input');
      const output = await extractor(text, { pooling: 'cls', normalize: true });
      const ranks = [];
      for (const candidate of candidates) ranks.push({ id: candidate.id, score: cosine(await candidateVector(candidate.text), output.data) });
      parentPort.postMessage({ id, ranks, cacheSize: candidateVectors.size });
      return;
    }
    const output = await extractor(text, { pooling: 'cls', normalize: true });
    const vector = output.data;
    const scores = new Map();
    for (const row of rows) {
      if (!allowed.includes(row.intent)) continue;
      // Float32-normalized vectors can have a dot product slightly outside [-1, 1].
      // Bound the trusted cosine here; the selector still rejects invalid provider scores.
      const score = cosine(row.vector, vector);
      scores.set(row.intent, Math.max(scores.get(row.intent) ?? -1, score));
    }
    parentPort.postMessage({ id, scores: [...scores].map(([intent, score]) => ({ intent, score })) });
  } catch { parentPort.postMessage({ id, error: 'inference_failed' }); }
  finally { busy = false; }
});
