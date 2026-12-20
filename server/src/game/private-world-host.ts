import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrivateWorldInstanceRepository, type PrivateWorldManifest } from '../db/repositories/private-world-instance-repo.ts';
type Host = { child: ChildProcess; nonce: string; lock: string; capability: string; port: number; manifest: PrivateWorldManifest; exited: Promise<{pid:number;code:number|null;signal:string|null}>; stopping: boolean; finalStats?:{outboundAttempts:number;usage:number} };
export interface PrivateWorldHostOptions { root: string; enabled: () => boolean; timeoutMs?: number; logDirectory?: string }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
/** This object belongs to the trusted server assembly, never to a browser. */
export class PrivateWorldHost {
  private hosts = new Map<string, Host>();
  private repository: PrivateWorldInstanceRepository;
  private root: string; private timeout: number;
  readonly exits: Array<{ pid: number; code: number | null; signal: string | null; port:number;instanceId:string;generation:number;finalStats?:{outboundAttempts:number;usage:number} }> = [];
  constructor(options: PrivateWorldHostOptions, repository = new PrivateWorldInstanceRepository()) {
    this.options = options; this.repository = repository; this.root = path.resolve(options.root);
    this.timeout = Math.max(1000, Math.min(options.timeoutMs ?? 15000, 60000));
    fs.mkdirSync(this.root, { recursive: true }); if (fs.realpathSync(this.root) !== this.root) throw Error('path_invalid');
  }
  private options: PrivateWorldHostOptions;
  private directory(id: string): string {
    if (!uuid.test(id) || fs.realpathSync(this.root) !== this.root) throw Error('path_invalid');
    const dir = path.join(this.root, id); fs.mkdirSync(dir, { recursive: true });
    if (fs.realpathSync(dir) !== dir) throw Error('path_invalid');
    for (const name of ['world.db', 'manifest.json', 'host.lock', 'identity.json']) {
      const file = path.join(dir, name); if (fs.existsSync(file) && fs.realpathSync(file) !== file) throw Error('path_invalid');
    }
    return dir;
  }
  private owned(ownerId: string, instanceId: string, generation: number): PrivateWorldManifest {
    const row = this.repository.requireOwned(ownerId, instanceId);
    if (row.generation !== generation) throw Error('stale_generation'); return row;
  }
  status(ownerId: string, instanceId: string): PrivateWorldManifest { return this.repository.requireOwned(ownerId, instanceId); }
  hasHost(instanceId:string):boolean { return this.hosts.has(instanceId); }
  private saveManifest(row: PrivateWorldManifest, directory: string): void {
    if (this.directory(row.instanceId) !== directory) throw Error('path_invalid');
    const temp = path.join(directory, 'manifest-' + randomUUID() + '.pending');
    fs.writeFileSync(temp, JSON.stringify(row), { flag: 'wx' }); fs.renameSync(temp, path.join(directory, 'manifest.json'));
  }
  async start(ownerId: string, input: { instanceId: string; expectedGeneration: number }, internal?: { fault?: 'after_migrate' | 'after_bootstrap' | 'after_listen' | 'after_guest' }): Promise<PrivateWorldManifest> {
    if (!this.options.enabled()) throw Error('disabled');
    let row = this.owned(ownerId, input.instanceId, input.expectedGeneration);
    if (row.state === 'ready' || this.hosts.has(row.instanceId)) throw Error('instance_not_ready');
    const directory = this.directory(row.instanceId), lock = path.join(directory, 'host.lock'), nonce = randomUUID();
    let fd: number; try { fd = fs.openSync(lock, 'wx', 0o600); } catch { throw Error('host_failed'); }
    fs.writeSync(fd, JSON.stringify({ nonce, controllerPid: process.pid, workerPid: null, instanceId: row.instanceId, ownerId, generation: row.generation })); fs.closeSync(fd);
    const removeOwnLock = () => { try { if (fs.realpathSync(directory) === directory && fs.realpathSync(lock) === lock && JSON.parse(fs.readFileSync(lock, 'utf8')).nonce === nonce) fs.unlinkSync(lock); } catch {} };
    let h: Host | undefined, orphan: ChildProcess | undefined;
    try {
      if (row.state === 'stopped' || row.state === 'failed') row = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'provisioning', true);
      this.saveManifest(row, directory);
      const env: NodeJS.ProcessEnv = {};
      for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) if (process.env[key]) env[key] = process.env[key];
      Object.assign(env, { DB_PATH: path.join(directory, 'world.db'), AI_ENABLED: '0', AI_API_KEY: '', AI_ENDPOINT: '', LIVING_WORLD_ENABLED: '0', LIVING_WORLD_PUBLIC_CREATIONS_ENABLED: '0', LIVING_WORLD_CREATIONS_ENABLED: '0', NPC_INTENT_SEMANTIC: '0', AI_SIDEQUEST: '0', AMBIENT_CHAT: '0', LOG_LEVEL: 'silent' });
      const child = fork(fileURLToPath(new URL('./private-world-worker.ts', import.meta.url)), [], { execArgv: ['--experimental-sqlite', '--experimental-strip-types'], env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      orphan=child;
      if(this.directory(row.instanceId)!==directory||fs.realpathSync(lock)!==lock)throw Error('path_invalid');
      fs.writeFileSync(lock, JSON.stringify({ nonce, controllerPid: process.pid, workerPid: child.pid, instanceId: row.instanceId, ownerId, generation: row.generation }));
      const logDir = this.options.logDirectory ?? directory; fs.mkdirSync(logDir, { recursive: true });
      const log = fs.createWriteStream(path.join(logDir, 'host-' + row.instanceId + '-' + row.generation + '-' + child.pid + '.log'), { flags: 'wx' }); child.stdout?.pipe(log); child.stderr?.pipe(log);
      h = { child, nonce, lock, capability: randomBytes(32).toString('hex'), port: 0, manifest: row, stopping: false, exited: null as any };
      const host = h; this.hosts.set(row.instanceId, host);
      child.on('message',(m:any)=>{if(m?.failed||m?.stopped){if(Number.isInteger(m.port)&&m.port>0)host.port=m.port;if(Number.isInteger(m.outboundAttempts)&&Number.isInteger(m.usage))host.finalStats={outboundAttempts:m.outboundAttempts,usage:m.usage}}});
      host.exited = new Promise(resolve => child.once('exit', (code, signal) => {
        const value = { pid: child.pid!, code, signal,port:host.port,instanceId:row.instanceId,generation:row.generation,finalStats:host.finalStats }; this.exits.push(value); removeOwnLock(); log.end(); this.hosts.delete(row.instanceId);
        if (!host.stopping) { try { const failed = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'failed'); this.saveManifest(failed, directory); } catch {} }
        resolve(value);
      }));
      const ready = await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('host_failed')), this.timeout);
        const finish = (err: Error | null, value?: any) => { clearTimeout(timer); child.off('message', message); child.off('exit', exit); child.off('error', error); err ? reject(err) : resolve(value); };
        const message = (m: any) => { if (m?.ready) finish(null, m); else if (m?.failed) finish(Error('host_failed')); };
        const exit = () => finish(Error('host_failed')), error = () => finish(Error('host_failed'));
        child.on('message', message); child.once('exit', exit); child.once('error', error);
        child.send({ manifest: row, directory, capability: host.capability, fault: internal?.fault }, err => { if (err) finish(Error('host_failed')); });
      });
      if (ready.instanceId !== row.instanceId || ready.generation !== row.generation) throw Error('host_failed');
      this.directory(row.instanceId);
      host.port = ready.port; const actual = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'ready'); host.manifest = actual; this.saveManifest(actual, directory); return actual;
    } catch (error) {
      if(!h&&orphan&&orphan.exitCode===null&&orphan.signalCode===null){const child=orphan;await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('host_failed')),2000);child.once('exit',()=>{clearTimeout(timer);resolve()});child.kill('SIGKILL')});}
      if (h && h.child.exitCode === null && h.child.signalCode === null) { h.stopping = true; h.child.kill(); await this.awaitExit(h); }
      removeOwnLock();
      try { const current = this.repository.requireOwned(ownerId, row.instanceId); if (current.state === 'provisioning' || current.state === 'ready') this.saveManifest(this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'failed'), directory); } catch {}
      throw error;
    }
  }
  private async awaitExit(h: Host): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), this.timeout); });
    const exited = await Promise.race([h.exited, timeout]); if (timer) clearTimeout(timer);
    if (!exited) { h.child.kill('SIGKILL'); await Promise.race([h.exited, new Promise((_, reject) => setTimeout(() => reject(Error('host_failed')), 2000))]); }
  }
  async stop(ownerId: string, input: { instanceId: string; expectedGeneration: number }): Promise<PrivateWorldManifest> {
    const row = this.owned(ownerId, input.instanceId, input.expectedGeneration), h = this.hosts.get(row.instanceId);
    if (!h) {
      const directory = this.directory(row.instanceId);
      // An unowned/live or stale lock requires explicit recovery; absence is the only safe no-process proof here.
      if (fs.existsSync(path.join(directory, 'host.lock'))) throw Error('host_failed');
      if (row.state === 'ready') throw Error('host_failed');
      if (row.state === 'stopped') return row;
      const actual = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'stopped', true); this.saveManifest(actual, directory); return actual;
    }
    if (h.stopping || h.manifest.generation !== row.generation) throw Error('instance_not_ready');
    h.stopping = true;
    try {
      h.child.send({ cmd: 'stop' }); await this.awaitExit(h);
      const exit = this.exits.find(value => value.pid === h.child.pid);
      if (!exit || exit.code !== 0) throw Error('host_failed');
      const actual = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'stopped', true); this.saveManifest(actual, this.directory(row.instanceId)); return actual;
    } catch (error) { try { this.saveManifest(this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'failed'), this.directory(row.instanceId)); } catch {} throw error; }
  }
  async restart(ownerId: string, input: { instanceId: string; expectedGeneration: number }): Promise<PrivateWorldManifest> { return this.start(ownerId, input); }
  /** Explicit trusted recovery, only after BOTH recorded processes are provably absent. No automatic lock stealing. */
  recoverDeadHost(ownerId: string, input: { instanceId: string; expectedGeneration: number }): PrivateWorldManifest {
    const row = this.owned(ownerId, input.instanceId, input.expectedGeneration), directory = this.directory(row.instanceId), lock = path.join(directory, 'host.lock');
    const data = JSON.parse(fs.readFileSync(lock, 'utf8'));
    if (data.ownerId !== ownerId || data.instanceId !== row.instanceId || data.generation !== row.generation || typeof data.nonce !== 'string') throw Error('host_failed');
    for (const pid of [data.controllerPid, data.workerPid]) {
      if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('host_failed');
      try { process.kill(pid, 0); throw Error('host_failed'); } catch (error: any) { if (error.code !== 'ESRCH') throw Error('host_failed'); }
    }
    if (JSON.parse(fs.readFileSync(lock, 'utf8')).nonce !== data.nonce) throw Error('host_failed');
    const actual = this.repository.transitionOwned(ownerId, row.instanceId, row.generation, 'failed'); this.saveManifest(actual, directory); fs.unlinkSync(lock); return actual;
  }
  async request(ownerId: string, instanceId: string, generation: number, request: { method: 'GET' | 'POST'; path: string; body?: unknown }): Promise<{ statusCode: number; body: unknown; instanceId: string; generation: number }> {
    if (!this.options.enabled()) throw Error('disabled');
    const row = this.owned(ownerId, instanceId, generation), h = this.hosts.get(instanceId);
    if (row.state !== 'ready' || !h || h.stopping || h.manifest.generation !== generation) throw Error('instance_not_ready');
    if (Object.keys(request).some(k => !['method', 'path', 'body'].includes(k)) || typeof request.path !== 'string' || request.path.includes('#') || request.path.includes('\\') || request.path.includes('%')) throw Error('bad_request');
    const pathname = request.path.split('?')[0], reads = ['/world', '/me', '/events', '/chat', '/chat/recent', '/map', '/rumors'], writes = ['/action', '/character/roll', '/character/enter', '/chat'];
    if (!(request.method === 'GET' && reads.includes(pathname)) && !(request.method === 'POST' && writes.includes(pathname))) throw Error('bad_request');
    const response = await fetch('http://127.0.0.1:' + h.port + request.path, { method: request.method, headers: { 'content-type': 'application/json', 'x-private-world-capability': h.capability, 'x-private-world-generation': String(generation) }, body: request.method === 'POST' ? JSON.stringify(request.body ?? {}) : undefined, signal: AbortSignal.timeout(this.timeout) });
    const body: any = await response.json();
    // No local player token or host capability may cross the trusted proxy contract.
    if (body && typeof body === 'object') { delete body.token; if (body.snapshot?.player) delete body.snapshot.player.token; if (body.player) delete body.player.token; }
    const current = this.owned(ownerId, instanceId, generation);
    if (current.state !== 'ready' || h.stopping || this.hosts.get(instanceId) !== h) throw Error('instance_not_ready');
    return { statusCode: response.status, body, instanceId, generation };
  }
  /** Internal instrumentation only; root must not return this process metadata to the player. */
  async stats(ownerId: string, instanceId: string, generation: number): Promise<any> {
    this.owned(ownerId, instanceId, generation); const h = this.hosts.get(instanceId); if (!h || h.stopping) throw Error('instance_not_ready');
    return new Promise((resolve, reject) => {
      const correlationId = randomUUID(), timer = setTimeout(() => { h.child.off('message', message); reject(Error('host_failed')); }, this.timeout);
      const message = (m: any) => { if (m?.stats && m.correlationId === correlationId) { clearTimeout(timer); h.child.off('message', message); resolve(m); } };
      h.child.on('message', message); h.child.send({ cmd: 'stats', correlationId });
    });
  }
  async close(): Promise<void> {
    for (const h of [...this.hosts.values()]) await this.stop(h.manifest.ownerId, { instanceId: h.manifest.instanceId, expectedGeneration: h.manifest.generation });
  }
}
