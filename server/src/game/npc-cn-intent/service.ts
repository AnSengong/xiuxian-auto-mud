import { Worker, type WorkerOptions } from 'node:worker_threads';
import { ALL_INTENTS, INTENT_POLICY, intentsFor, type Profile } from '../../domain/npc-cn-intent/catalog.ts';
import type { SemanticScore } from '../../domain/npc-cn-intent/recognize.ts';
import { LIFE_SEMANTIC_LIMITS, validSemanticQuery, validatedSemanticCandidates, validatedSemanticRanking,
  type SemanticCandidate, type SemanticRank, type SemanticRankProvider } from '../npc-life-semantic.ts';

export type { SemanticCandidate, SemanticRank, SemanticRankProvider } from '../npc-life-semantic.ts';
export interface ScoreProvider { score(text: string, profile: Profile): Promise<readonly SemanticScore[]> }
export interface SemanticOptions {
  cacheDir: string; timeoutMs: number; allowRemote?: boolean; loadTimeoutMs?: number;
  /** Shutdown wait only; never extends a gameplay inference deadline. */
  closeTimeoutMs?: number;
}
/** Production uses a real Worker; fixtures inject only this transport boundary. */
export interface SemanticWorker {
  on(event: 'message' | 'error' | 'exit', listener: (...args: any[]) => void): unknown;
  postMessage(value: unknown): void;
  ref(): unknown;
  unref(): unknown;
  terminate(): Promise<number>;
}
export type SemanticWorkerFactory = (url: URL, options: WorkerOptions) => SemanticWorker;
interface WorkerMessage { type?: string; id?: number; scores?: SemanticScore[]; ranks?: SemanticRank[]; error?: string; cacheSize?: number }
interface Pending {
  id: number; kind: 'intent' | 'rank'; expired: boolean;
  finish: (message?: WorkerMessage) => void; timer: ReturnType<typeof setTimeout>; started: number;
}

/** One model and one active native call. Expired native calls drain before reuse or shutdown. */
export class IntentSemanticService implements ScoreProvider, SemanticRankProvider {
  private worker?: SemanticWorker;
  private loading?: Promise<boolean>;
  private finishWarm?: (ok: boolean) => void;
  private pending?: Pending;
  private nativeBusy = false;
  private warmingActive = false;
  private closing?: Promise<void>;
  private finishClose?: () => void;
  private seq = 0;
  private state: 'cold' | 'loading' | 'ready' | 'failed' | 'closed' = 'cold';
  readonly metrics = { calls: 0, completed: 0, busy: 0, unavailable: 0, timeouts: 0, errors: 0, lastMs: 0,
    rankCalls: 0, rankCompleted: 0, rankBusy: 0, rankUnavailable: 0, candidateCacheSize: 0,
    drained: 0, cleanupDeferred: 0 };
  private options: SemanticOptions;
  private createWorker: SemanticWorkerFactory;
  constructor(options: SemanticOptions, createWorker: SemanticWorkerFactory = (url, workerOptions) => new Worker(url, workerOptions)) {
    this.options = options; this.createWorker = createWorker;
  }
  status() { return { state: this.state, ...this.metrics,
    draining: this.nativeBusy && (this.pending?.expired === true || this.state === 'failed' || this.state === 'closed') }; }
  warm(): Promise<boolean> {
    if (this.state === 'closed' || this.state === 'failed') return Promise.resolve(false);
    if (this.loading) return this.loading;
    this.state = 'loading';
    this.loading = new Promise<boolean>(resolve => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true; clearTimeout(timer); this.finishWarm = undefined; resolve(ok);
      };
      const timer = setTimeout(() => { finish(false); this.fail(); }, this.options.loadTimeoutMs ?? 60_000);
      this.finishWarm = finish;
      try {
        this.nativeBusy = true; this.warmingActive = true;
        const worker = this.createWorker(new URL('./worker.mjs', import.meta.url), { workerData: {
          cacheDir: this.options.cacheDir, allowRemote: this.options.allowRemote === true,
          examples: ALL_INTENTS.flatMap(d => d.examples.map(text => ({ text, intent: d.id }))),
          rankLimits: LIFE_SEMANTIC_LIMITS,
        }});
        this.worker = worker;
        worker.on('message', (message: WorkerMessage) => {
          if (this.worker !== worker || !message || typeof message !== 'object') return;
          if (message.type === 'ready') {
            if (!this.warmingActive) return;
            this.warmingActive = false;
            this.nativeBusy = false;
            if (this.state === 'loading') { this.state = 'ready'; worker.unref(); finish(true); }
            else { finish(false); void this.stopIdleWorker(); }
            return;
          }
          const p = this.pending;
          if (!p || message.id !== p.id) return;
          clearTimeout(p.timer); this.pending = undefined; this.nativeBusy = false;
          this.metrics.lastMs = performance.now() - p.started;
          if (p.expired) this.metrics.drained++;
          else if (message.error) this.metrics.errors++;
          else if (p.kind === 'rank') this.metrics.rankCompleted++;
          else this.metrics.completed++;
          if (p.kind === 'rank' && Number.isInteger(message.cacheSize) && message.cacheSize! >= 0 &&
            message.cacheSize! <= LIFE_SEMANTIC_LIMITS.cacheEntries) this.metrics.candidateCacheSize = message.cacheSize!;
          p.finish(message);
          if (this.state === 'closed' || this.state === 'failed') void this.stopIdleWorker();
          else worker.unref();
        });
        worker.on('error', () => { if (this.worker === worker) { finish(false); this.fail(); } });
        worker.on('exit', () => {
          if (this.worker !== worker) return;
          this.worker = undefined; this.nativeBusy = false; this.warmingActive = false;
          this.settlePending(); this.pending = undefined; finish(false);
          if (this.state !== 'closed' && this.state !== 'failed') { this.state = 'failed'; this.metrics.errors++; }
          this.finishClose?.();
        });
      } catch { this.nativeBusy = false; this.warmingActive = false; finish(false); this.fail(); }
    });
    return this.loading;
  }
  async score(text: string, profile: Profile): Promise<readonly SemanticScore[]> {
    this.metrics.calls++;
    if (this.state !== 'ready' || Array.from(text).length > INTENT_POLICY.maxChars) { this.metrics.unavailable++; return []; }
    if (this.pending) { this.metrics.busy++; return []; }
    return this.dispatch('intent', { text, allowed: intentsFor(profile).map(d => d.id) },
      message => message?.error ? [] : message?.scores ?? []);
  }
  async rank(text: string, candidates: readonly SemanticCandidate[]): Promise<readonly SemanticRank[]> {
    this.metrics.rankCalls++;
    if (this.state !== 'ready' || !validSemanticQuery(text)) { this.metrics.rankUnavailable++; return []; }
    const permitted = validatedSemanticCandidates(candidates);
    if (!permitted.length) { this.metrics.rankUnavailable++; return []; }
    if (this.pending) { this.metrics.rankBusy++; return []; }
    return this.dispatch('rank', { type: 'rank', text, candidates: permitted },
      message => message?.error ? [] : validatedSemanticRanking(message?.ranks, permitted));
  }
  private dispatch<T>(kind: Pending['kind'], payload: Record<string, unknown>, select: (message?: WorkerMessage) => readonly T[]): Promise<readonly T[]> {
    return new Promise(resolve => {
      const id = ++this.seq;
      let delivered = false;
      const timer = setTimeout(() => {
        const p = this.pending;
        if (!p || p.id !== id) return;
        this.metrics.timeouts++; p.expired = true; p.finish();
        // Hard termination while ONNX is active can abort the whole Node process (real exit 139).
        // Rank only waits for native drain; the original intent fail-closed policy remains.
        if (kind === 'intent') this.fail();
      }, this.options.timeoutMs);
      this.pending = { id, kind, timer, expired: false, started: performance.now(), finish: message => {
        if (delivered) return;
        delivered = true; resolve(select(message));
      }};
      this.nativeBusy = true; this.worker?.ref();
      try { this.worker?.postMessage({ id, ...payload }); }
      catch {
        this.nativeBusy = false; this.settlePending(); this.pending = undefined; this.fail();
      }
    });
  }
  private settlePending(): void {
    if (!this.pending) return;
    clearTimeout(this.pending.timer); this.pending.expired = true; this.pending.finish();
  }
  private fail(): void {
    if (this.state === 'closed') return;
    if (this.state !== 'failed') this.metrics.errors++;
    this.state = 'failed'; this.finishWarm?.(false); this.settlePending();
    if (!this.nativeBusy) void this.stopIdleWorker();
  }
  private async stopIdleWorker(): Promise<void> {
    if (this.nativeBusy) return;
    const worker = this.worker; this.worker = undefined;
    try { await worker?.terminate(); }
    catch { this.metrics.errors++; }
    finally { this.finishClose?.(); }
  }
  async close(): Promise<void> {
    if (this.closing) return this.closing;
    this.state = 'closed'; this.finishWarm?.(false); this.settlePending();
    this.closing = new Promise(resolve => {
      const timer = setTimeout(() => {
        // A stuck native call is left to the enclosing process lifecycle, never forcibly killed here.
        this.metrics.cleanupDeferred++; this.worker?.unref(); this.finishClose?.();
      }, this.options.closeTimeoutMs ?? 2000);
      this.finishClose = () => { clearTimeout(timer); this.finishClose = undefined; resolve(); };
      if (!this.worker) this.finishClose();
      else if (this.nativeBusy) this.worker.ref();
      else void this.stopIdleWorker();
    });
    return this.closing;
  }
}
