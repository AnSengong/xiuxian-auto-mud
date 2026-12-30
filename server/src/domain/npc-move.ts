import { isEscorted } from './escort.ts';
import { isNpcAliveAt } from './personality.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { socialActorReserved } from './living-world/social-reservation.ts';
import { townDailyDestination } from './npc-daily-town.ts';
import { dailyReservations } from './npc-daily-rules.ts';
/**
 * NPC 走动（从 `world-tick.ts` 拆出，T-024）。
 *
 * 为什么单独成文件：它是**世界规则**里唯一有"手感"的部分（坐商守铺子 / 行商可遇不可求），
 * 会被 T-027（NPC 行动）共享 —— `TASKS.yaml` 里 T-027 的 `files_shared` 就写着本文件。
 * 拆开之后 T-027 只加"做事"，不动"走动"，两者不会互相覆盖。
 *
 * ⚠️ **单位口径（D-031 的教训，本文所有速率都适用）**：
 * 本模块由 `worldTick` 调用，而 `worldTick` 是**每次世界演化跑一次**，
 * **不是每 tick 一次**（`afterAction` 里只有 `tickClock` 挂在逐 tick 回调上）。
 * 所以下面每个概率的单位都是「每次世界演化」。把「N 个 tick」当次数去算概率会差好几倍
 * —— 这个错我犯过，实测 60% 被算成 93.6%。
 *
 * ⚠️ **无玩家上下文时（独立世界时钟推进）**：NPC 照走，只是不产出「你看见他走过来」那半句
 * 现场描述 —— 世界的**事实**不受影响，缺的只是**叙述**。
 *
 * ⚠️ **T-057 起，本文件的随机数不再来自 `Math.random`**，而是
 * `lod.draw(world, 'move', npcId, evolutionSeq, purpose)` 派生的**子种子**。
 * 旧的"先掷、再判"纪律（下面那段历史说明）因此从"靠顺序绕开"升级成
 * **结构上不可能出错**：掷不掷与"有没有玩家"已经没有任何共享状态。
 * ⚠️ 代价：随机轨迹是**版本化变更**（不承诺与 `6f35136` 逐字节相同），
 * 用户 2026-09-21 裁决 4 已确认；`parity` 因此预期 DIFF 且**不重录**。
 */
import type { ExitDir, GameEvent, NpcTier, TickState } from './types.ts';
import { LOCATIONS, DIRNAME } from './world-data.ts';
import { npcDefOf } from './npc-registry.ts';
/* ★ T-193：NPC 作息（夜里回落脚点、睡下不动） */
import { headingHome, isAsleep } from './npc-schedule.ts';
import { presentationRegionsOf, isPresentationSuppressed } from './npc-lifecycle.ts';
import { pickAt } from './store.ts';
/* ★ T-057：Simulation LOD —— 随机子种子（`draw`）+ 到期判断（`moveDue`）+ 评估后重排。
   本文件对 `lod.ts` 的依赖只有这四项，别的一律不经它。 */
import {
  draw, moveDue, noteMoveEvaluated, evolutionSeqOf,
  type SimulationStats
} from './lod.ts';
/* ★ PERF-P1：走一步 = 这个世界 NPC 的行变了（`loc` / `moved`）⇒ 记账 */
import { markNpcChanged } from './persistence-change.ts';
import { configuredSectPeer } from './data/sects.ts';
import { randomNpcMoveAllowed } from './random-npc-scope.ts';
import { tickSectDuty } from './sect-duty-schedule.ts';
import { staticNpcDef } from './npc-registry.ts';
import { simulationOwnsMovement } from './npc-simulation/ownership.ts';
import { resolveLivingNpcDestination } from './living-npc/index.ts';

/** 各层 NPC **每次世界演化**的移动概率（**闲逛**用的）。
    ⚠️ 单位是「每次世界演化」而非「每 tick」—— 见下面 HOME_RETURN_RATE 的说明。 */
export const MOVE_RATE: Record<NpcTier, number> = { 0: 0.25, 1: 0.14, 2: 0.06, 3: 0 };

/** 有归属的 NPC **离开归属地之后**每次世界演化往回走的概率。
    远高于闲逛速率，这是「绝大部分时间待在自家铺子」的来源：
    在外平均滞留 1 / 0.6 ≈ 1.67 次世界演化。

    ⚠️ 单位是**每次世界演化**，不是每 tick。`tickNpcMove` 由 `worldTick` 调用，
    而 `afterAction` 里 `worldTick` **每次行动只跑一次**（挂在 `advanceTime` 逐 tick
    回调上的只有 `tickClock`）。所以 `rest`（3 耗时）只给他**一次**归位机会：
    「进门人不在 -> 歇一会」能等到的概率是 0.6，**不是**用 0.4^3 反推出来的 93.6%。
    这个数按 tick 算会与玩家体感差 6 倍（实测：84 次「到达时不在」里 39.3% 歇一次仍在外面，
    若真是每 tick 一次则应在 6% 上下）。 */
export const HOME_RETURN_RATE = 0.6;

/** 有归属的 NPC 待在归属地时，**已经被 MOVE_RATE 掷中之后**仍然不动的概率。
    出门概率 = MOVE_RATE × (1 - HOME_STAY)：tier1 即 0.14 × 0.3 ≈ 4.2%（每次世界演化），
    与 1.67 次的在外时长合起来，稳态约 93% 的时间在店里。
    实测（20 种子 × 20000 次世界演化，tools/measure-npc-steady.mts）：
    铁匠 93.35% / 药师 93.48% / 掌柜 93.51% / 老道士 97.12%；茶博士（tier0）88.87%。 */
export const HOME_STAY = 0.7;

/**
 * 这个 NPC **在 `loc` 这个位置上**每次世界演化的移动概率 —— 唯一口径（D-133 收口）。
 *
 * 在外（有归属、不在归属地）⇒ `HOME_RETURN_RATE`；在家 ⇒ `MOVE_RATE[tier]`，
 * **坐镇**（`anchored`）的人在家恒 0。
 *
 * 为什么要唯一口径：LOD 的"下一个成功槽位"按**评估当时的模式**算，
 * 凡是改了 `loc` 的地方（闲逛 / Intent / 谈完动身）都要拿新位置重排计划；
 * 四处各写一份三元式时，坐镇这一条漏掉任何一处，他就会按旧速率被重新排上闲逛。
 */
export function moveRateOf(
  def: { tier: NpcTier; loc: string; home?: string; roam?: boolean; anchored?: boolean },
  loc: string
): number {
  const roam = def.roam === true;
  const home = def.home ?? def.loc;
  if (!roam && loc !== home) return HOME_RETURN_RATE;
  return def.anchored === true ? 0 : MOVE_RATE[def.tier];
}

/**
 * 从 `from` 朝 `to` 走一步：返回**这一跳**的方向与落点（BFS 的第一跳）。
 *
 * ⚠️ `dest` 是**第一跳的落点**，不是终点 —— 调用方拿它移动 NPC，
 * 一步一跳才像在走路；把终点直接写回 `st.loc` 就成了瞬移，
 * 而且播报会说"往南去了"却出现在别处。
 *
 * 为什么不只看一跳出口：NPC 可能因世界演化离归属地很远
 * （例如因果线把李慕白从酒肆挪到破庙），只看一跳的话他就再也回不了家。
 * 图只有 9 个点，BFS 的开销可忽略。
 */
export function stepToward(from: string, to: string): { dir: ExitDir; dest: string } | null {
  if (from === to) return null;

  const firstDir = new Map<string, ExitDir>();     /* 点 -> 从 from 出发的第一步方向 */
  const seen = new Set([from]);
  const q: string[] = [from];

  while (q.length) {
    const cur = q.shift()!;
    const L = LOCATIONS[cur];
    if (!L) continue;
    for (const [d, nxt] of Object.entries(L.exits) as Array<[ExitDir, string]>) {
      if (!nxt || seen.has(nxt)) continue;
      seen.add(nxt);
      const fd = cur === from ? d : firstDir.get(cur)!;
      firstDir.set(nxt, fd);
      if (nxt === to) {
        const stepDest = LOCATIONS[from]?.exits[fd];
        return stepDest ? { dir: fd, dest: stepDest } : null;
      }
      q.push(nxt);
    }
  }
  return null;
}

/**
 * 「人不在」时给玩家的一句提示（T-023）—— 带上他在哪个方向。
 *
 * 方向为什么是**精确的**（不是糊弄）：有归属地的 NPC 只可能在「归属地 + 一跳邻居」
 * 之间活动（见 `tickNpcMove`），所以从玩家脚下朝他走的第一步就是 BFS 的首跳。
 * 行商 / 游民（`roam`）没有归属地，方向退化为"大致方向"—— 有信息仍比没有强。
 *
 * ⚠️ 文案尾部「过会儿再来看看」是 `tools/probe-shopkeep.cjs` 的判定串依赖 ——
 * 改文案必须同步那个探针（它正反两个串都不匹配就当场抛出，不会静默失真）。
 */
export function awayNotice(name: string, fromLoc: string, npcLoc: string | undefined): string {
  const step = npcLoc ? stepToward(fromLoc, npcLoc) : null;
  return step
    ? name + '不在，往' + DIRNAME[step.dir] + '去了。过会儿再来看看。'
    : name + '不在。过会儿再来看看。';
}

/**
 * 走一步。**每次世界演化调用一次**（由 `worldTick` 调用）。
 *
 * ============================================================================
 * T-057 改了三处（每一处都有定向测试，见 `tests/lod.test.ts`）
 * ============================================================================
 *
 * ① **随机数改走子种子**：`draw(w, 'move', npcId, evolutionSeq, purpose)` 取代
 *    `Math.random()`。旧写法里"掷不中"的那一次**消耗了一个全局随机数**，
 *    于是"少跑一个 NPC"会让后面所有人的骰子错位 —— 那正是 T-057 点名的最大风险。
 *    换源之后 gate 只依赖 `(worldSeed, rulesVersion, npcId, 槽位, purpose)`，
 *    "跳过"与"评估后发现掷不中"在数学上等价（`lod.ts` 文件头 §三）。
 *
 * ② **掉期与重排**：`moveDue` / `noteMoveEvaluated` 让"没有事的槽位"根本不进这个循环体。
 *    模式（`away` ↔ `home`）不变时计划一直有效；模式一变就在**评估时**重算。
 *
 * ③ **走动白描改标 `presentation`**：那两句"走了过来 / 往东去了"只在**有读者**时才存在，
 *    它们是**展示**而不是世界事实（世界事实是 `st.loc` 的变更本身，
 *    由 `runtime.logNpcMoves` 的 `NPC_MOVE` 结构化日志留痕）。
 *    不标它，同地点的 NPC 会从这两句里"学到"东西 ⇒ 观察者改写 NPC 知识，
 *    正撞 T-057 的第一条红线（`types.ts` 的 `GameEvent.presentation` 有完整说明）。
 *
 * 仍然成立的老纪律（一条都没放松）：
 * - `state.player` 可以缺省 —— 世界事实照旧发生，只是不产出叙述；
 * - **返回本 tick 真的移动过的 NPC 集合**（T-027）：一个人不能同时在街上和铺子里；
 * - **展示闸门（原 T-073 的"冻结"）只 gate 叙述，不 gate 移动本身**。若冻结的 transient
 *   连步子都不走，它的位置就会随"旁边有没有玩家"变化 —— 那才真撞 D-033 决策二。
 *
 * ⚠️ `stats` 是**只诊断**的出口（缺省 `undefined` = 零开销）。本函数**绝不**读它的值
 * 来决定任何行为。
 *
 * ⚠️⚠️ **调用方契约（T-057）**：本函数**假定自己每次世界演化被调用一次**，
 * 且 `world.evolutionSeq` 已经在**调用前**推进（`worldTick` 的第一行会做）。
 * 直接驱动本函数而不推进游标的调用方（测试 / 探针 / 未来的新编排）会让
 * LOD 把第二次调用正确地判成"同一个槽位已经评估过" —— 于是 NPC 看起来不走了。
 * 那不是 bug，是"一次演化只有一个机会"这条不变量；夹具里请用
 * `lod.advanceEvolution(world)`（见 `tests/npc-lifecycle.test.ts` 的 `evolveOnce`）。
 */
export function tickNpcMove(
  state: TickState,
  events: GameEvent[],
  stats?: SimulationStats,
  owners: ReadonlySet<string> = new Set()
): Set<string> {
  const w = state.world;
  const p = state.player;
  const movedIds = new Set<string>();
  const duties=tickSectDuty(w,events,stepToward);
  for(const id of duties.moved)movedIds.add(id);
  /* 展示区域（T-073 的 `activeRegionsOf`，T-057 语境改名）：**只**用于"写不写叙述" */
  const regions = presentationRegionsOf(state);
  const seq = evolutionSeqOf(w);
  const dailyHeld = dailyReservations(w);

  for (const id of Object.keys(w.npc)) {
    if (!isNpcAliveAt(w, id)) continue;
    if(isEscorted(w,id) || partyNpcReserved(w,id) || duties.pinned.has(id) || socialActorReserved(w,id))continue;
    if (configuredSectPeer(id)) continue; // Deterministic duty routing runs before LOD/random wandering.
    const dailyTarget = townDailyDestination(w,id,owners);
    if(dailyTarget !== undefined){
      const st=w.npc[id]!,def=npcDefOf(w,id),step=stepToward(st.loc,dailyTarget);
      if(step&&def&&LOCATIONS[st.loc]?.exits[step.dir]===step.dest&&['zhenzhong','yaopu'].includes(step.dest)){
        const from=st.loc;st.loc=step.dest;st.moved++;markNpcChanged(w,id);movedIds.add(id);
        if(p&&(p.loc===from||p.loc===st.loc))events.push({t:'sys',text:p.loc===st.loc?def.name+'走了过来。':def.name+'往'+DIRNAME[step.dir]+'去了。',loc:p.loc,audience:'scene',presentation:true});
      }
      if(def)noteMoveEvaluated(w,id,moveRateOf(def,st.loc));
      continue;
    }
    if(dailyHeld.has(id)&&!isAsleep(w,id)&&!headingHome(w,id))continue;
    // Explicit rule clock owns authored pilot wandering; original night return keeps priority.
    if(simulationOwnsMovement(w,id)&&!headingHome(w,id))continue;
    /* ★ 模块化活世界插件移动提案（执念寻访 / 大势避险 / 赴市聚集）：统一走 stepToward 一跳与越界守卫 */
    const pluginDef = w.livingNpcEcosystem === true ? npcDefOf(w, id) : null;
    const pluginSt = pluginDef ? w.npc[id] : undefined;
    if (pluginDef && pluginSt && pluginDef.tier !== 3 && !isAsleep(w, id) && !headingHome(w, id)) {
      const pluginTarget = resolveLivingNpcDestination(w, id, pluginDef, pluginSt.loc, owners);
      if (pluginTarget && pluginTarget !== pluginSt.loc) {
        const step = stepToward(pluginSt.loc, pluginTarget);
        if (step && LOCATIONS[pluginSt.loc]?.exits[step.dir] === step.dest && (staticNpcDef(id) || randomNpcMoveAllowed(w, id, pluginSt.loc, step.dest))) {
          const from = pluginSt.loc;
          pluginSt.loc = step.dest;
          pluginSt.moved++;
          markNpcChanged(w, id);
          movedIds.add(id);
          noteMoveEvaluated(w, id, moveRateOf(pluginDef, pluginSt.loc));
          if (p && pluginDef.tier <= 1 && (p.loc === from || p.loc === pluginSt.loc) && draw(w, 'presentation', id, seq, 'plugin-narrate') < 0.25) {
            events.push({ t: 'sys', text: p.loc === pluginSt.loc ? pluginDef.name + '走了过来。' : pluginDef.name + '往' + DIRNAME[step.dir] + '去了。', loc: p.loc, audience: 'scene', presentation: true });
          }
          continue;
        }
      }
    }
    /* ★ LOD 快路径：**不做 `npcDefOf`** —— 那正是省下来的开销本身（架构 §14.3） */
    if (!moveDue(w, id)) {
      if (stats) stats.skippedNpc++;
      continue;
    }
    /* 到期 ⇒ 这是一次**唤醒**；v1 的口径是"到期即结清"，所以 wake 与 catch-up 同数 */
    if (stats) {
      stats.evaluatedNpc++; stats.moveEvaluated++;
      stats.wakeCount++; stats.catchUpCount++;
    }

    /* 定义一律经注册表解析（T-071）：静态表之外的人（随机路人）也要会走，
       否则他们在世界里就是不会动的木头人。 */
    const def = npcDefOf(w, id);
    const st = w.npc[id];
    if (!def || !st) { noteMoveEvaluated(w, id, 0); continue; }
    if (def.tier === 3) { noteMoveEvaluated(w, id, 0); continue; }   /* 核心 NPC 不动 */

    /* 归属地：坐商 / 常驻者守着自己的铺子，行商游民（roam）不受约束。
       见 world-data 的 NPC 段与 types 的 NpcDef.home。 */
    const roam = def.roam === true;
    const home = def.home ?? def.loc;
    /* ★ T-193：夜里还在外面的（行脚的也算）⇒ 先走回落脚点；开关没开 ⇒ headingHome 恒 false，与改动前逐字节相同 */
    const away = (!roam && st.loc !== home) || headingHome(w, id);

    /* 坐镇的人在家 rate 为 0 ⇒ 直接不走。`!(rate > 0)` 不能省：`draw` 可能恰为 0，而 `0 > 0` 为假会放行。
       其他人 rate 恒 > 0，这一支对他们不存在（`draw` 是纯派生，少掷一次不影响任何人的轨迹）。 */
    const rate = moveRateOf(def, st.loc);
    /* ★ T-193：睡下了 ⇒ 这一轮不动（照常记一次评估，LOD 的下一个槽位照旧排；不掷骰子 ⇒ 别人的轨迹不受影响） */
    if (isAsleep(w, id)) { noteMoveEvaluated(w, id, rate); continue; }
    if (!(rate > 0) || draw(w, 'move', id, seq, 'gate') > rate) {
      /* 这一次不成功 ⇒ 排下一次成功机会，然后**整段逻辑都不跑** */
      noteMoveEvaluated(w, id, rate);
      continue;
    }

    const here = LOCATIONS[st.loc];
    if (!here) { noteMoveEvaluated(w, id, rate); continue; }

    let dir: ExitDir | undefined;
    let dest: string | undefined;

    if (away) {
      /* 在外：朝归属地走一步 —— 所以他**必然**回得去，只是快慢的差别 */
      const step = stepToward(st.loc, home);
      if (step) { dir = step.dir; dest = step.dest; }
    } else {
      /* 在店里：大概率不动（摊主不能老是不见人）；小概率去隔壁露个面。
         行商不适用这条 —— 他本来就没有"店里"。 */
      if (!roam && draw(w, 'move', id, seq, 'home') < HOME_STAY) {
        noteMoveEvaluated(w, id, rate);
        continue;
      }
      const dirs = Object.keys(here.exits) as ExitDir[];
      if (!dirs.length) { noteMoveEvaluated(w, id, rate); continue; }
      dir = pickAt(dirs, draw(w, 'move', id, seq, 'exit'));
      dest = here.exits[dir];
    }

    if (!dir || !dest || (!staticNpcDef(id) && !randomNpcMoveAllowed(w,id,st.loc,dest))) { noteMoveEvaluated(w, id, rate); continue; }
    st.loc = dest;
    st.moved++;
    markNpcChanged(w, id);       /* ★ PERF-P1：位置变了 ⇒ 这一行必须落盘（否则重启后他回原位） */
    movedIds.add(id);            /* T-027：本 tick 走动过 —— 做事那一步会据此跳过它 */

    /* 模式可能已经变了（出门 / 回到家）⇒ 计划必须按**新**模式重排 */
    noteMoveEvaluated(w, id, moveRateOf(def, st.loc));

    /* 只在同处时才播报，且低概率，避免刷屏。
       NPC 走动是**这个地方的人都能看到的**（第三人称），所以是 scene。

       ★ T-057：这半句是**纯展示**（它只在"有读者"时才存在），所以走 `presentation`
       通道 —— 它不再占用权威 eventId，也不再进入任何权威派生。
       掷骰走 `presentation` 域的子种子：**与 `Math.random` 彻底解耦**，
       因此"有没有玩家"不可能改变任何 NPC 的位置轨迹（T-032 那条老病根
       在旧实现里靠"先掷后判"绕开，现在是**结构上**不存在了）。 */
    const willNarrate = def.tier <= 1 && draw(w, 'presentation', id, seq, 'narrate') < 0.25;
    /*
     * 展示闸门（原 T-073 的冻结）：判据排在**掷骰之后**（"先掷、再判"的纪律）。
     *
     * ⚠️ 取**出发地与落点**，而不是移动后的单点：这两句叙述本来就只发生在"玩家眼前"，
     * 若按移动后的位置判，一个站在玩家身边的人一旦迈步离开就立刻"被抑制"——
     * 玩家会看到人凭空消失（反向的"凭空出现"同理）。两头都不在展示区域才不报。
     *
     * ⚠️ 如实说明：这个判据**今天恒为 false**（叙述成立的硬前提是"有一端在玩家所在地"，
     * 而玩家所在地必在 `presentationRegionsOf` 里）。保留它是因为它表达的是**展示侧**
     * 的语义边界，而不是模拟侧的门槛 —— T-057 不再把它当"省计算"的依据。
     */
    const suppressed = isPresentationSuppressed(def, here.key, regions)
      && isPresentationSuppressed(def, st.loc, regions);
    if (p && willNarrate && !suppressed) {
      const atPlayer = st.loc === p.loc;
      const wasAtPlayer = here.key === p.loc;
      if (atPlayer) {
        events.push({ t: 'sys', text: def.name + '走了过来。', loc: st.loc, audience: 'scene', presentation: true });
      } else if (wasAtPlayer) {
        events.push({ t: 'sys', text: def.name + '往' + DIRNAME[dir] + '去了。', loc: p.loc, audience: 'scene', presentation: true });
      }
    }
  }

  return movedIds;
}
