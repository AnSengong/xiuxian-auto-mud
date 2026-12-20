import type { NpcIntentModel } from '../../shared/npc-intent-model-config.ts';
import type { AuthorVectorSource } from './vector-source.ts';
export const LARGE_ASSETS: Readonly<Record<string, string>>;
export function digest(data: string | Uint8Array): string;
export function fileDigest(filename: string): Promise<string>;
export function modelBinding(model: NpcIntentModel): Omit<NpcIntentModel, 'threads' | 'usageModel'>;
export function verifyLargeModel(cacheDir: string, model: NpcIntentModel): Promise<void>;
export function loadVectorBundle(directory: string, model: NpcIntentModel, source: Pick<AuthorVectorSource, 'sha256' | 'binding'>): Promise<{
  authors: Map<string, Float32Array>; rows: Array<{intent: string; vector: Float32Array}>; count: number; sourceSha256: string;
}>;
