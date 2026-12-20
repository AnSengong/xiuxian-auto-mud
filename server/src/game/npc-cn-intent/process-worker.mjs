// Exactly one native ONNX session in a dedicated OS process. No worker_threads here.
import { createHash } from 'node:crypto';
import { verifyLargeModel, loadVectorBundle } from './vector-bundle.mjs';
let initialized = false, busy = false, generation = 0, encode, model, limits, rows = [], heartbeat;
const vectors = new Map();
let fixed;
const send = value => { if (process.connected) process.send({ generation, ...value }, error => {
  if (error) process.exit(1);
}); };
const fingerprint = text => createHash('sha256').update(text).digest('hex');
const cosine = (a, b) => Math.max(-1, Math.min(1, a.reduce((sum, x, i) => sum + x * b[i], 0)));
process.on('disconnect', () => { clearInterval(heartbeat); process.exit(process.exitCode || 0); });
process.on('message', async message => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'init') {
    if (initialized) { send({ type: 'fatal' }); return; }
    initialized = true; generation = message.generation; model = message.model; limits = message.rankLimits;
    try {
      if (model.dimensions === 1024) {
        await verifyLargeModel(message.cacheDir, model);
        fixed = await loadVectorBundle(message.vectorsPath, model, message.vectorSource);
      }
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = message.cacheDir; env.allowRemoteModels = false;
      const extractor = await pipeline('feature-extraction', model.repository, { revision: model.revision,
        dtype: model.dtype, device: 'cpu', local_files_only: true,
        session_options: { intraOpNumThreads: model.threads, interOpNumThreads: 1 } });
      encode = async text => {
        const output = await extractor(text, { pooling: model.pooling, normalize: true });
        if (output.data.length !== model.dimensions || !output.data.every(Number.isFinite)) throw Error('invalid_vector');
        return Array.from(output.data);
      };
      if (fixed) rows = fixed.rows;
      else for (const item of message.examples) rows.push({ intent: item.intent, vector: await encode(item.text) });
      // Exercise the real session once during startup; the first player's request is not model warm-up.
      if (fixed) await encode(message.examples[0].text);
      send({ type: 'ready', model: model.usageModel, dimensions: model.dimensions, pid: process.pid });
      heartbeat = setInterval(() => send({ type: 'heartbeat', rssBytes: process.memoryUsage().rss }), 1000);
    } catch { send({ type: 'fatal' }); process.exitCode = 1; process.disconnect(); }
    return;
  }
  if (message.generation !== generation || !encode || busy) return;
  busy = true;
  try {
    const { text, type } = message;
    if (typeof text !== 'string' || !text.trim() || Array.from(text).length > limits.queryChars) throw Error('invalid_query');
    if (type === 'rank') {
      if (!Array.isArray(message.candidates) || !message.candidates.length || message.candidates.length > limits.candidates) throw Error('invalid_candidates');
      const ranks = [], seen = new Set(), prepared = [];
      for (const c of message.candidates) {
        if (!c || typeof c.id !== 'string' || !c.id || c.id !== c.id.trim() || seen.has(c.id) ||
          Array.from(c.id).length > limits.idChars || /[\u0000-\u001f\u007f]/u.test(c.id) ||
          typeof c.text !== 'string' || !c.text.trim() || Array.from(c.text).length > limits.candidateChars || /[\u0000\u007f]/u.test(c.text)) throw Error('invalid_candidates');
        seen.add(c.id);
        const key = fingerprint(c.text);
        if (fixed && !fixed.authors.has(key)) { send({ id: message.id, error: 'candidate_cache_miss' }); return; }
        prepared.push({ c, key });
      }
      const query = await encode(model.queryPrefix + text);
      for (const { c, key } of prepared) {
        let vector = fixed?.authors.get(key) ?? vectors.get(key);
        if (!vector) {
          vector = await encode(c.text);
          while (vectors.size >= limits.cacheEntries) vectors.delete(vectors.keys().next().value);
        } else if (!fixed) vectors.delete(key);
        if (!fixed) vectors.set(key, vector);
        ranks.push({ id: c.id, score: cosine(vector, query) });
      }
      send({ id: message.id, ranks, cacheSize: vectors.size });
    } else if (type === 'intent') {
      if (!Array.isArray(message.allowed) || !message.allowed.length || message.allowed.some(id => !rows.some(r => r.intent === id))) throw Error('invalid_intents');
      const query = await encode(model.queryPrefix + text);
      const scores = new Map();
      for (const row of rows) if (message.allowed.includes(row.intent)) scores.set(row.intent, Math.max(scores.get(row.intent) ?? -1, cosine(row.vector, query)));
      send({ id: message.id, scores: [...scores].map(([intent, score]) => ({ intent, score })) });
    } else throw Error('invalid_type');
  } catch { send({ id: message.id, error: 'inference_failed' }); }
  finally { busy = false; }
});
