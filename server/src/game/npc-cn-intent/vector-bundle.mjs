import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const LARGE_ASSETS = Object.freeze({
  'config.json': 'b8a4dce1dfa153b714eb25c75b18238ef2b12e4755f998457f60cd872483be66',
  'tokenizer.json': '7dfbf1966ebf99d471c3796e9b457329d2b2182b817e144f1e904b957745c839',
  'tokenizer_config.json': 'e1790949631401af1bfb6c9c7aeec7fcf612e274d73579d99f704faea40c8ba7',
  'special_tokens_map.json': 'b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3',
  'onnx/model_quantized.onnx': '49277b15e898b5cd50f87f13f677609a9cdde71d24fa8817477ca50076bf13ef',
});
export const digest = data => createHash('sha256').update(data).digest('hex');
export async function fileDigest(filename) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
export const modelBinding = model => ({ repository: model.repository, revision: model.revision,
  dtype: model.dtype, dimensions: model.dimensions, pooling: model.pooling, queryPrefix: model.queryPrefix });
export async function verifyLargeModel(cacheDir, model) {
  if (model.repository !== 'Xenova/bge-large-zh-v1.5' || model.revision !== 'a48549b3259a6165364f226599cd91f39923d5d5' ||
    model.dtype !== 'q8' || model.dimensions !== 1024 || model.pooling !== 'cls' || model.queryPrefix !== '') throw Error('unreviewed_model');
  for (const [name, sha] of Object.entries(LARGE_ASSETS))
    if (await fileDigest(path.join(cacheDir, model.repository, model.revision, name)) !== sha) throw Error('model_asset_mismatch');
}
/** Validate all bindings before exposing any vector; fixed vectors cannot be evicted by the dynamic LRU. */
export async function loadVectorBundle(directory, model, source) {
  if (!directory || !source || source.sha256 !== digest(JSON.stringify(source.binding))) throw Error('vector_source_missing');
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
  if (manifest.version !== 1 || manifest.sourceSha256 !== source.sha256 ||
    JSON.stringify(manifest.model) !== JSON.stringify(modelBinding(model)) ||
    JSON.stringify(manifest.assets) !== JSON.stringify(LARGE_ASSETS)) throw Error('vector_binding_mismatch');
  const expectedKeys = [...new Set([...source.binding.authors, ...source.binding.examples.map(x => x.key)])].sort();
  if (!expectedKeys.length || expectedKeys.length > 10000 || JSON.stringify(expectedKeys) !== JSON.stringify(manifest.keys)) throw Error('vector_keys_mismatch');
  const bytes = await readFile(path.join(directory, 'vectors.f32'));
  if (bytes.length !== expectedKeys.length * model.dimensions * 4 || digest(bytes) !== manifest.vectorsSha256) throw Error('vector_checksum_mismatch');
  const all = new Map();
  for (let row = 0; row < expectedKeys.length; row++) {
    const v = new Float32Array(model.dimensions); let norm = 0;
    for (let i = 0; i < v.length; i++) { v[i] = bytes.readFloatLE((row * v.length + i) * 4); norm += v[i] * v[i]; }
    if (!Number.isFinite(norm) || Math.abs(norm - 1) > 0.001) throw Error('vector_not_normalized');
    all.set(expectedKeys[row], v);
  }
  return { authors: new Map(source.binding.authors.map(key => [key, all.get(key)])),
    rows: source.binding.examples.map(({ intent, key }) => ({ intent, vector: all.get(key) })),
    count: all.size, sourceSha256: source.sha256 };
}
