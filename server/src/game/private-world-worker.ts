/** Dedicated private-world process. Never import this module in the shared server. */
import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
let app: any, runtime: any, driver: any, usage: any, initialized = false, outboundAttempts = 0;
let cleanupPromise:Promise<void>|null=null;
const cleanup = ():Promise<void> => {
  if(cleanupPromise)return cleanupPromise;
  cleanupPromise=(async()=>{
    runtime?.stopWorldClock(); runtime?.stopWorldIdleWatch();
    if(app)await app.close();await runtime?.drainWorldClock();driver?.closeDb();
  })();return cleanupPromise;
};
process.once('disconnect', () => { void cleanup().finally(() => process.exit(0)); });
process.once('SIGTERM', () => { void cleanup().finally(() => process.exit(0)); });
process.on('message', async (message: any) => {
  if (initialized) {
    if (message?.cmd === 'stats') { process.send?.({ stats: true, correlationId: message.correlationId, pid: process.pid, outboundAttempts, usage: usage?.aiUsageCount() ?? 0, clockRunning: runtime?.worldClockStatus?.() ?? null, idleRunning: runtime?.worldIdleWatchStatus?.().active ?? false }); return; }
    if (message?.cmd !== 'stop') return;
    try { const stats={outboundAttempts,usage:usage?.aiUsageCount()??0};await cleanup(); process.send?.({ stopped: true, ...stats }, () => process.disconnect()); }
    catch { process.exitCode = 1; process.disconnect(); }
    return;
  }
  initialized = true;
  try {
    const { manifest, directory, capability } = message;
    if (!manifest || !/^[0-9a-f-]{36}$/.test(manifest.instanceId) || typeof capability !== 'string' || !/^[a-f0-9]{64}$/.test(capability)) throw Error('bad_request');
    if (fs.realpathSync(directory) !== path.resolve(directory) || process.env.DB_PATH !== path.join(directory, 'world.db')) throw Error('path_invalid');
    if (process.env.AI_ENABLED !== '0' || process.env.AI_API_KEY || process.env.AI_ENDPOINT) throw Error('disabled');
    globalThis.fetch = async () => { outboundAttempts++; throw Error('private_world_model_disabled'); };
    runtime = await import('./runtime.ts'); driver = await import('../db/driver.ts');
    const { buildApp } = await import('../app.ts'), players = await import('../db/repositories/player-repo.ts'); usage = await import('../db/repositories/ai-usage-repo.ts');
    driver.migrate(); if (message.fault === 'after_migrate') throw Error('injected_after_migrate');
    runtime.bootstrap(); if (message.fault === 'after_bootstrap') throw Error('injected_after_bootstrap');
    app = buildApp();
    // Bootstrap-only guest is invoked in process before the admission gate exists; never exposed over HTTP.
    const identityFile = path.join(directory, 'identity.json'); let identity: any;
    if (fs.existsSync(identityFile)) {
      if (fs.realpathSync(identityFile) !== identityFile) throw Error('path_invalid');
      identity = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
      if (identity.ownerId !== manifest.ownerId || identity.instanceId !== manifest.instanceId || !players.loadPlayerByToken(identity.token)) throw Error('unauthorized');
    } else {
      let token: string;
      if (players.countPlayers() === 1) {
        // Recover only the unique local role in this validated registered private database after an identity-write crash.
        const local = players.loadPlayerById(players.listAccounts()[0].id); if (!local) throw Error('host_failed'); token = local.token;
      } else {
        if (players.countPlayers() !== 0) throw Error('host_failed');
        const response = await app.inject({ method: 'POST', url: '/auth/guest' });
        if (response.statusCode !== 200) throw Error('host_failed'); token = response.json().token;
      }
      if (message.fault === 'after_guest') throw Error('injected_after_guest');
      identity = { ownerId: manifest.ownerId, instanceId: manifest.instanceId, token };
      fs.writeFileSync(identityFile, JSON.stringify(identity), { flag: 'wx', mode: 0o600 });
    }
    // Fastify freezes hooks on inject/ready: rebuild the original app with root admission before readiness.
    await app.close(); app = buildApp();
    const secret = Buffer.from(capability, 'hex');
    app.addHook('onRequest', async (req: any, reply: any) => {
      const candidate = typeof req.headers['x-private-world-capability'] === 'string' && /^[a-f0-9]{64}$/.test(req.headers['x-private-world-capability']) ? Buffer.from(req.headers['x-private-world-capability'], 'hex') : Buffer.alloc(0);
      if (cleanupPromise || candidate.length !== secret.length || !timingSafeEqual(candidate, secret)) return reply.code(401).send({ ok: false, error: 'unauthorized' });
      if (req.headers['x-private-world-generation'] !== String(manifest.generation)) return reply.code(409).send({ ok: false, error: 'stale_generation' });
      const pathname = req.url.split('?')[0];
      const reads = ['/world', '/me', '/events', '/chat', '/chat/recent', '/map', '/rumors'];
      const writes = ['/action', '/character/roll', '/character/enter', '/chat'];
      if (!(req.method === 'GET' && reads.includes(pathname)) && !(req.method === 'POST' && writes.includes(pathname))) return reply.code(403).send({ ok: false, error: 'disabled' });
      req.headers['x-token'] = identity.token;
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    runtime.startWorldClock(); runtime.startWorldIdleWatch();
    if (message.fault === 'after_listen') throw Error('injected_after_listen');
    process.send?.({ ready: true, pid: process.pid, port: app.server.address().port, instanceId: manifest.instanceId, generation: manifest.generation });
  } catch (error) {
    const port=app?.server?.address()?.port??0,stats={outboundAttempts,usage:usage?.aiUsageCount()??0};
    await cleanup().catch(() => {}); process.send?.({ failed: true, pid:process.pid,port,...stats,error: error instanceof Error ? error.message : 'host_failed' }, () => { process.exitCode = 1; process.disconnect(); });
  }
});
