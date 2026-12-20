/**
 * 服务启动入口。
 * 顺序严格：先建库（迁移幂等）→ 再起 HTTP，避免出现"服务在跑但库没准备好"的窗口。
 */
import { buildApp } from './app.ts';
import {
  bootstrap, world, markOfflineAll, startWorldClock, stopWorldClock, drainWorldClock, startWorldIdleWatch, worldIdleStatus
} from './game/runtime.ts';
import { closeDb, DB_FILE } from './db/driver.ts';
import { PORT, HOST, VERSION, PLAYER_TIME_SCALE } from './shared/config.ts';
import { installLivingWorldMeter } from './game/living-world-meter-service.ts';
import { itemContentService } from './game/item-content-service.ts';
import { spellContentService } from './game/spell-content-service.ts';
import { monsterContentService } from './game/monster-content-service.ts';
import { readNpcSimulationPilotEnabled,readNpcSimulationAiPlansEnabled } from './shared/npc-simulation-config.ts';
import { installNpcSimulationPilot } from './game/npc-simulation/startup.ts';

async function main(): Promise<void> {
  // Reject invalid opt-in before bootstrap can migrate or write the world.
  const simulationEnabled = readNpcSimulationPilotEnabled();
  const simulationPlansEnabled=readNpcSimulationAiPlansEnabled();
  console.log('[boot] 《天道无常 H5 Alpha》server v' + VERSION);
  console.log('[boot] node ' + process.version);

  /* 顺序严格：先建库 + 初始化世界，再起 HTTP，
     避免出现「服务在跑但世界还没准备好」的窗口 */
  const boot = bootstrap();
  const simulation = installNpcSimulationPilot(simulationEnabled);
  console.log('[boot] NPC simulation ' + (simulation.enabled
    ? 'sliced rules=5 added=' + simulation.added.length + ' lifePlans='+(simulationPlansEnabled?'named-five':'off')
    : 'disabled'));
  itemContentService.initialize();
  spellContentService.initialize();
  monsterContentService.initialize();
  const meter = await installLivingWorldMeter();
  console.log('[boot] LW meter ' + meter.state().status + ' · calibrated Usage · serving revision UNVERIFIED');
  console.log('[boot] db   ' + DB_FILE);
  console.log('[boot] 残留会话置离线 ' + boot.offlineReset + ' 个');
  const w = world();
  console.log('[boot] world ' + (boot.worldResumed ? '已从存档恢复' : '新建') +
    ' · 第 ' + w.day + ' 日 ' + w.hour + ' 时 · NPC ' + Object.keys(w.npc).length + ' 位 · 传闻 ' + w.rumors.length + ' 条');
  console.log('[boot] AI  ' + boot.ai);
  /* ★ T-183：测试加速开关只许出现在隔离测试环境 —— 设了就大声说（部署的 .env 不许有它） */
  if (PLAYER_TIME_SCALE !== 1) {
    console.log('[boot] ⚠️⚠️ PLAYER_TIME_SCALE=' + PLAYER_TIME_SCALE + '：精力 / 歇息 / 赶路 / 奇遇间隔全部加速 —— 只该出现在测试环境，正式部署请删掉这个环境变量');
  }
  console.log('[boot] 知识 ' + boot.knowledge);

  const app = buildApp();
  await app.listen({ port: PORT, host: HOST });
  console.log('[boot] listening on http://' + HOST + ':' + PORT);
  console.log('[boot] health  -> GET http://' + HOST + ':' + PORT + '/health');

  /*
   * 世界时钟（M4 / T-024）：**在 HTTP 就绪之后**起钟。
   *
   * 放在这里而不是 bootstrap() 里有两条理由：
   *  ① bootstrap() 会被测试直接调用，自动起钟会让每一次 bootstrap() 都拉起一个定时器；
   *  ② 起钟放在 listen 之后，日志顺序就是"服务可用了 -> 世界开始自己走"，
   *     出问题时一眼能看出卡在哪一步。
   * 每个 tick 的演化与落库在 runtime.evolveWorldOnce（含它自己那条落库路径）。
   */
  const clock = startWorldClock();
  /* 与时钟组件自己那行日志**刻意不重复**：组件说的是"间隔多少"，
     这里说的是"接线接上了、无人在线时世界也会走"。
     真正出问题时，一行能定位是"钟没起"还是"钟起了但演化抛异常"（后者由组件记 log）。 */
  console.log('[boot] 世界时钟已接入（无人在线时世界仍按 ' + clock.intervalMs() +
    ' ms 自行演化；停钟在 SIGINT/SIGTERM）');

  /*
   * ★ World Idle Freeze（Friends Alpha 运营规则）：**世界闲置冻结**的判决节拍。
   *
   * 与起钟分开、显式起（`bootstrap()` 会被测试反复调用，定时器不许在那种地方被偷偷拉起）。
   * 它只读在线人数并维护三态：无人在线超过 grace ⇒ `evolveWorldOnce` 那一轮什么都不做
   * （tick / 演化 / NPC 行动 / 后台 AI 全停），**HTTP / 登录 / session / 心跳 / DB / admin
   * 一律照常** —— 不用停 Docker、也不用停 server。
   *
   * ⚠️ 起手那一刻会立刻判一次：刚启动时 `bootstrap()` 已把全员置离线 ⇒ 若此刻确实
   * 没有在线玩家，会看到 `[world-idle] grace started players=0`。这是**预期的一行**，
   * 不是错误；grace（默认 3 分钟）短于 `WORLD_TICK_MS`（默认 10 分钟）
   * ⇒ 冻结先于第一次 tick 到来，**不会补算任何离线时间**。
   */
  startWorldIdleWatch();
  console.log('[boot] 世界闲置冻结已接入（无人在线超过 ' + (worldIdleStatus().graceMs / 1000) +
    ' 秒 ⇒ 世界暂停；玩家回来即刻恢复；收尾在 SIGINT/SIGTERM）');

  /* 优雅退出：先停钟再关库 —— 顺序不能反，否则定时器会在库关闭后再落一次世界（报错且丢数据）。
     同时把自己标成离线 —— 否则进程没了、库里还写着我"在线"。
     ★ `stopWorldClock()` 同时是闲置判决节拍的收尾点（它已经是既有的唯一收尾钩子）。 */
  let shutdownPromise:Promise<void>|null=null;
  const shutdown = (sig: string): Promise<void> => {
    if(shutdownPromise)return shutdownPromise;
    shutdownPromise=(async()=>{
    console.log('[shutdown] ' + sig);
    stopWorldClock();
    meter.close();
    await app.close();
    await drainWorldClock();
    const n = markOfflineAll();
    console.log('[shutdown] 已置离线 ' + n + ' 个会话');
    closeDb();
    process.exit(0);
    })();return shutdownPromise;
  };
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
}

main().catch((e: unknown) => {
  console.error('[fatal]', e);
  process.exit(1);
});
