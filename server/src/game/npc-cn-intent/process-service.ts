import { fork, type ChildProcess, type ForkOptions } from 'node:child_process';
import { authorVectorSource } from './vector-source.ts';
import { ALL_INTENTS, INTENT_POLICY, intentsFor, type Profile } from '../../domain/npc-cn-intent/catalog.ts';
import type { SemanticScore } from '../../domain/npc-cn-intent/recognize.ts';
import type { NpcIntentProcessConfig } from '../../shared/npc-intent-model-config.ts';
import { LIFE_SEMANTIC_LIMITS, validSemanticQuery, validatedSemanticCandidates, validatedSemanticRanking,
  type SemanticCandidate, type SemanticRank } from '../npc-life-semantic.ts';

type Phase = 'cold' | 'loading' | 'ready' | 'busy' | 'stopping' | 'backoff' | 'failed' | 'closed';
type Message = Record<string, unknown>;
interface Pending {
  id: number; deadline: number; timer: ReturnType<typeof setTimeout>;
  finish: (message?: Message) => boolean;
}
interface Slot {
  index: number; generation: number; phase: Phase; child?: ChildProcess; pending?: Pending;
  loadTimer?: ReturnType<typeof setTimeout>; killTimer?: ReturnType<typeof setTimeout>;
  restartTimer?: ReturnType<typeof setTimeout>; finishLoad?: (ready: boolean) => void;
  failures: number; restarts: number; readySince: number; lastHeartbeat: number; rssBytes: number;
  calls: number; timeouts: number; errors: number;
}
export interface ProcessSemanticOptions {
  cacheDir: string; timeoutMs: number; config?: NpcIntentProcessConfig;
  loadTimeoutMs?: number; closeTimeoutMs?: number; heartbeatMs?: number; stableMs?: number;
  /** Called once per physical preparation, including supervised restarts. */
  prepare?: (start: () => Promise<boolean>) => Promise<boolean>;
  /** Only constructor injection, never a configurable gameplay executable. */
  childUrl?: URL;
}
export class ProcessSemanticService {
  private options: ProcessSemanticOptions;
  private slots: Slot[];
  private warming?: Promise<boolean>;
  private closing?: Promise<void>;
  private closed = false;
  private nextId = 0;
  private heartbeat?: ReturnType<typeof setInterval>;
  readonly metrics = { calls: 0, completed: 0, busy: 0, unavailable: 0, timeouts: 0, errors: 0,
    rankCalls: 0, rankCompleted: 0, rankBusy: 0, rankUnavailable: 0, restarts: 0, lastMs: 0,
    lateMessages: 0, preparationFailures: 0, cleanupFailures: 0, candidateCacheMisses: 0 };
  constructor(options: ProcessSemanticOptions) {
    this.options = options;
    this.slots = Array.from({ length: options.config?.workers ?? 0 }, (_, index) => ({ index, generation: 0,
      phase: 'cold', failures: 0, restarts: 0, readySince: 0, lastHeartbeat: 0, rssBytes: 0,
      calls: 0, timeouts: 0, errors: 0 }));
  }
  status() {
    const live = this.slots.filter(s => s.phase === 'ready' || s.phase === 'busy');
    const state = this.closed ? 'closed' : live.length ? 'ready' : !this.slots.length || this.slots.every(s => s.phase === 'failed')
      ? 'failed' : this.warming ? 'loading' : 'cold';
    return { state, ...this.metrics, model: this.options.config?.model.usageModel,
      readyWorkers: live.length, workerDown: this.slots.length - live.length, degraded: live.length < this.slots.length,
      rssBytes: this.slots.reduce((n, s) => n + s.rssBytes, 0),
      workers: this.slots.map(s => ({ index: s.index, pid: s.child?.pid, generation: s.generation, phase: s.phase,
        restarts: s.restarts, failures: s.failures, calls: s.calls, timeouts: s.timeouts, errors: s.errors, rssBytes: s.rssBytes })) };
  }
  warm(): Promise<boolean> {
    if (this.closed || !this.slots.length) return Promise.resolve(false);
    if (this.warming) return this.warming;
    this.heartbeat = setInterval(() => {
      for (const s of this.slots) if ((s.phase === 'ready' || s.phase === 'busy') &&
        performance.now() - s.lastHeartbeat > (this.options.heartbeatMs ?? 5000)) this.fault(s);
    }, Math.min(1000, this.options.heartbeatMs ?? 5000));
    this.heartbeat.unref();
    this.warming = Promise.all(this.slots.map(s => this.launch(s))).then(() => this.status().state === 'ready');
    return this.warming;
  }
  private launch(s: Slot): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    const start = () => new Promise<boolean>(resolve => {
      if (this.closed || s.child) { resolve(false); return; }
      const config = this.options.config!;
      s.phase = 'loading'; s.generation++; const generation = s.generation;
      s.finishLoad = ok => { s.finishLoad = undefined; clearTimeout(s.loadTimer); resolve(ok); };
      s.loadTimer = setTimeout(() => { this.metrics.preparationFailures++; this.fault(s); }, this.options.loadTimeoutMs ?? 30_000);
      try {
        const environment: NodeJS.ProcessEnv = {};
        for (const name of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'LANG', 'LD_LIBRARY_PATH'])
          if (process.env[name] !== undefined) environment[name] = process.env[name];
        // fork forwards spawn options; the installed Node types omit windowsHide from ForkOptions.
        const launchOptions: ForkOptions & { windowsHide: boolean } = {
          execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: environment, windowsHide: true };
        const child = fork(this.options.childUrl ?? new URL('./process-worker.mjs', import.meta.url), [], launchOptions);
        s.child = child;
        const current = () => s.child === child && s.generation === generation;
        child.on('message', raw => {
          if (!current() || !raw || typeof raw !== 'object' || Array.isArray(raw)) return;
          const m = raw as Message;
          if (m.generation !== generation || this.closed || s.phase === 'stopping') { this.metrics.lateMessages++; return; }
          if (m.type === 'ready') {
            if (s.phase !== 'loading') { this.metrics.lateMessages++; return; }
            if (m.model !== config.model.usageModel || m.dimensions !== config.model.dimensions || m.pid !== child.pid) { this.fault(s); return; }
            s.phase = 'ready'; s.readySince = performance.now(); s.lastHeartbeat = performance.now();
            s.finishLoad?.(true); this.unref(child); return;
          }
          if (m.type === 'heartbeat') {
            s.lastHeartbeat = performance.now();
            if (typeof m.rssBytes === 'number' && Number.isSafeInteger(m.rssBytes) && m.rssBytes >= 0) s.rssBytes = m.rssBytes;
            return;
          }
          if (m.type === 'fatal') { this.fault(s); return; }
          if (!s.pending || s.phase !== 'busy' || m.id !== s.pending.id) { this.metrics.lateMessages++; return; }
          // Timers may be delayed by the main event loop; a delayed IPC callback must not extend the deadline.
          if (performance.now() >= s.pending.deadline) { this.metrics.lateMessages++; this.expire(s); return; }
          const pending = s.pending; clearTimeout(pending.timer); s.pending = undefined;
          if (m.error === 'candidate_cache_miss') this.metrics.candidateCacheMisses++;
          if (m.error && m.error !== 'candidate_cache_miss') { pending.finish(); this.fault(s); return; }
          const accepted = pending.finish(m);
          if (!accepted && !m.error) { this.fault(s); return; }
          s.phase = 'ready'; s.lastHeartbeat = performance.now();
          if (accepted && performance.now() - s.readySince >= (this.options.stableMs ?? 60_000)) s.failures = 0;
          this.unref(child);
        });
        child.on('error', () => { if (current()) this.fault(s); });
        child.on('exit', () => {
          if (!current()) return;
          clearTimeout(s.killTimer); s.child = undefined; s.rssBytes = 0;
          if (this.closed) { s.phase = 'closed'; s.finishLoad?.(false); this.finishPending(s); return; }
          if (s.phase !== 'stopping') { s.failures++; s.errors++; this.metrics.errors++; }
          s.finishLoad?.(false); this.finishPending(s); this.schedule(s);
        });
        child.send({ type: 'init', generation, model: config.model, cacheDir: this.options.cacheDir,
          vectorSource: config.model.dimensions === 1024 ? (() => { const source = authorVectorSource(); return { sha256: source.sha256, binding: source.binding }; })() : undefined,
          vectorsPath: config.vectorsPath, examples: ALL_INTENTS.flatMap(d => d.examples.map(text => ({ text, intent: d.id }))),
          rankLimits: LIFE_SEMANTIC_LIMITS }, error => { if (error && current()) this.fault(s); });
      } catch { s.child = undefined; this.fault(s); }
    });
    return (this.options.prepare ? this.options.prepare(start) : start()).catch(() => { this.fault(s); return false; });
  }
  private unref(child: ChildProcess) { child.unref(); child.channel?.unref(); }
  private ref(child: ChildProcess) { child.ref(); child.channel?.ref(); }
  private finishPending(s: Slot) {
    const p = s.pending; s.pending = undefined;
    if (p) { clearTimeout(p.timer); p.finish(); }
  }
  private expire(s: Slot) { s.timeouts++; this.metrics.timeouts++; this.fault(s); }
  private fault(s: Slot) {
    if (this.closed || ['stopping', 'backoff', 'failed', 'closed'].includes(s.phase)) return;
    s.failures++; s.errors++; this.metrics.errors++; s.phase = 'stopping';
    s.finishLoad?.(false); this.finishPending(s);
    if (!s.child) { this.schedule(s); return; }
    this.stop(s);
  }
  private stop(s: Slot) {
    const child = s.child; if (!child) return;
    this.ref(child); child.kill('SIGTERM');
    s.killTimer = setTimeout(() => { if (s.child === child) child.kill('SIGKILL'); }, 100);
    s.killTimer.unref();
  }
  private schedule(s: Slot) {
    if (this.closed) { s.phase = 'closed'; return; }
    if (s.failures > this.options.config!.maxRestarts) { s.phase = 'failed'; return; }
    s.phase = 'backoff';
    const delay = Math.min(10_000, this.options.config!.restartBackoffMs * 2 ** Math.max(0, s.failures - 1));
    s.restartTimer = setTimeout(() => {
      s.restartTimer = undefined;
      if (this.closed) return;
      s.restarts++; this.metrics.restarts++; void this.launch(s);
    }, delay);
    s.restartTimer.unref();
  }
  async score(text: string, profile: Profile): Promise<readonly SemanticScore[]> {
    this.metrics.calls++;
    if (this.closed || !text.trim() || Array.from(text).length > INTENT_POLICY.maxChars) { this.metrics.unavailable++; return []; }
    const allowed = intentsFor(profile).map(d => d.id);
    return this.dispatch<SemanticScore>('intent', { text, allowed }, message => {
      const rows = message.scores;
      if (!Array.isArray(rows) || rows.length !== allowed.length || new Set(rows.map(r => r?.intent)).size !== allowed.length ||
        rows.some(r => !r || Object.keys(r).sort().join(',') !== 'intent,score' || !allowed.includes(r.intent) ||
          !Number.isFinite(r.score) || r.score < -1 || r.score > 1)) return [];
      return rows;
    });
  }
  async rank(text: string, candidates: readonly SemanticCandidate[]): Promise<readonly SemanticRank[]> {
    this.metrics.rankCalls++;
    const permitted = validatedSemanticCandidates(candidates);
    if (this.closed || !validSemanticQuery(text) || !permitted.length) { this.metrics.rankUnavailable++; return []; }
    return this.dispatch<SemanticRank>('rank', { text, candidates: permitted }, message => {
      const rows = validatedSemanticRanking(message.ranks, permitted);
      return rows.length === permitted.length ? rows : [];
    });
  }
  private dispatch<T>(type: 'intent' | 'rank', payload: Record<string, unknown>, select: (m: Message) => readonly T[]): Promise<readonly T[]> {
    const s = this.slots.find(slot => slot.phase === 'ready');
    if (!s || !s.child) {
      const busy = this.slots.some(slot => slot.phase === 'busy');
      this.metrics[type === 'rank' ? busy ? 'rankBusy' : 'rankUnavailable' : busy ? 'busy' : 'unavailable']++;
      return Promise.resolve([]);
    }
    const id = ++this.nextId, started = performance.now(); s.phase = 'busy'; s.calls++; this.ref(s.child);
    return new Promise(resolve => {
      const timer = setTimeout(() => { if (s.pending?.id === id) this.expire(s); }, this.options.timeoutMs);
      s.pending = { id, timer, deadline: started + this.options.timeoutMs, finish: message => {
        this.metrics.lastMs = performance.now() - started;
        let rows: readonly T[] = [];
        try { if (message && !message.error) rows = select(message); } catch { /* Malformed IPC is a slot fault. */ }
        if (rows.length) this.metrics[type === 'rank' ? 'rankCompleted' : 'completed']++;
        resolve(rows);
        return rows.length > 0;
      }};
      try { s.child!.send({ type, id, generation: s.generation, ...payload }, error => { if (error && s.pending?.id === id) this.fault(s); }); }
      catch { this.fault(s); }
    });
  }
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true; clearInterval(this.heartbeat);
    this.closing = new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        const alive = this.slots.filter(s => s.child);
        for (const s of alive) s.child!.kill('SIGKILL');
        if (alive.length) { this.metrics.cleanupFailures += alive.length; reject(Error('semantic_child_cleanup_timeout')); }
        else resolve();
      }, this.options.closeTimeoutMs ?? 2000);
      const finish = () => { if (this.slots.every(s => !s.child)) { clearTimeout(deadline); resolve(); } };
      for (const s of this.slots) {
        clearTimeout(s.restartTimer); clearTimeout(s.loadTimer); s.finishLoad?.(false); this.finishPending(s);
        if (s.child) { s.child.once('exit', finish); s.phase = 'stopping'; this.stop(s); }
        else s.phase = 'closed';
      }
      finish();
    });
    return this.closing;
  }
}
