/** Reviewed local encoders. bge-small was retired on 2026-11-09 (AnSen): naming it is now an invalid configuration. */
const MODELS = Object.freeze({
  'bge-large-zh-v1.5': Object.freeze({ repository: 'Xenova/bge-large-zh-v1.5', revision: 'a48549b3259a6165364f226599cd91f39923d5d5', dimensions: 1024 }),
});
function integer(raw: string | undefined, fallback: number, min: number, max: number): number | undefined {
  if (raw === undefined) return fallback;
  if (!/^(0|[1-9]\d*)$/.test(raw)) return;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined;
}
export function resolveNpcIntentModel(name = 'bge-large-zh-v1.5', threads?: string) {
  const key = name === 'bge-large' ? 'bge-large-zh-v1.5' : name;
  if (!Object.hasOwn(MODELS, key)) return;
  const model = MODELS[key as keyof typeof MODELS], count = integer(threads, 1, 1, 8);
  if (count === undefined) return;
  return Object.freeze({ ...model, threads: count, dtype: 'q8' as const, pooling: 'cls' as const,
    queryPrefix: '', usageModel: `${model.repository}@${model.revision}:q8` as string });
}
export type NpcIntentModel = NonNullable<ReturnType<typeof resolveNpcIntentModel>>;
export interface NpcIntentProcessConfig {
  mode: 'process'; model: NpcIntentModel; workers: number; maxRestarts: number;
  restartBackoffMs: number; vectorsPath: string;
}
/** 'legacy' (small-model calibration) is only for injected test providers; the resolver below never returns it. */
export type NpcIntentConfig = { mode: 'legacy' } | { mode: 'invalid' } | NpcIntentProcessConfig;
const KEYS = ['NPC_INTENT_MODEL', 'NPC_INTENT_WORKERS', 'NPC_INTENT_THREADS', 'NPC_INTENT_RESTART_LIMIT',
  'NPC_INTENT_RESTART_BACKOFF_MS', 'NPC_INTENT_VECTORS_PATH'] as const;
export function resolveNpcIntentConfig(values: Readonly<Record<string, string | undefined>>): NpcIntentConfig {
  // No NPC_INTENT_* at all now means the default large model (1 worker x 1 thread, no fixed vectors => cold pool never authorizes replies).
  const model = resolveNpcIntentModel(values.NPC_INTENT_MODEL, values.NPC_INTENT_THREADS);
  const workers = integer(values.NPC_INTENT_WORKERS, 1, 1, 4);
  const maxRestarts = integer(values.NPC_INTENT_RESTART_LIMIT, 3, 0, 5);
  const restartBackoffMs = integer(values.NPC_INTENT_RESTART_BACKOFF_MS, 500, 100, 10_000);
  if (!model || workers === undefined || maxRestarts === undefined || restartBackoffMs === undefined) return { mode: 'invalid' };
  return Object.freeze({ mode: 'process', model, workers, maxRestarts, restartBackoffMs,
    vectorsPath: values.NPC_INTENT_VECTORS_PATH ?? '' });
}
export const NPC_INTENT_CONFIG = resolveNpcIntentConfig(process.env);
