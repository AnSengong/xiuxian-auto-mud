/**
 * **Presentation 通道** —— 展示事件的独立 transport（M5-D / T-057）。
 *
 * 依据：`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` **§14.6** ·
 * `DECISIONS.md` **D-069** · 用户 2026-09-21 **裁决 2**（"选 B，不接受 A"）。
 *
 * ============================================================================
 * 一、为什么必须有它（而不是"给展示事件一个标记就够了"）
 * ============================================================================
 *
 * 裁决原文：
 *
 * > 即使 presentation event 不参与 Knowledge/Memory/Relation/Promotion，
 * > 只要仍占用 `world_events` 自增 id，玩家是否在场就会改变**后续真实事件**的 numeric `eventId`。
 * > 而 `eventId` / `sourceEventId` 已进入 Knowledge / Memory / Promotion snapshot / deterministic
 * > tie-break ⇒ 仍然违反 `Player observation does not determine world truth.`
 *
 * 所以分流必须在**事件落库之前**发生：
 *
 * ```
 * Domain Event      → appendEventsWithIds → world_events → 权威 eventId 序列
 * Presentation Event→ 本模块（pid 自增，**与 world_events 无关**）→ 玩家屏幕
 * ```
 *
 * `world_events` 的自增序列因此**只**由权威事件推进 —— "玩家在不在场"不可能再改变它。
 *
 * ============================================================================
 * 二、它在内存里，且**刻意**不落库
 * ============================================================================
 *
 * - 架构 §14.6 的口径是「不承诺其刷新历史回放」—— 展示是**响应表达**，不是世界事实；
 * - 裁决要求"最小实现，不引入消息队列 / 复杂基础设施" ⇒ 不上表、不改 schema、无 DDL；
 * - 单进程共享世界（M2 的核心）⇒ 同地点的其他玩家照样能通过轮询看到别人的现场白描。
 *
 * 代价如实登记：进程重启后 pid 从 1 重来、历史展示消失。
 * 前端因此**必须**用服务端回的 `cursor` 对齐（见 `routes/game.ts` 的 `/events`）——
 * 客户端游标大于服务端当前 pid 时会被夹回 0，绝不会"永久卡住收不到展示"。
 *
 * ============================================================================
 * 二之二、★ **可见范围与 `world_events` 同一套语义**（2026-09-24 补）
 * ============================================================================
 *
 * 展示事件**也必须**按 `audience` 投递 —— 与权威流的三分类逐条对齐
 * （`domain/types.ts` 的 `self`/`scene`/`world`，读侧口径见 `event-repo.eventsPageSince`）：
 *
 * | audience | 谁能读到 |
 * |---|---|
 * | `self`  | **只有 `actor` 本人**（私密台词 / 我的动作白描 / 我对 NPC 说的那句与他的回答） |
 * | `scene` | 同地点的人（现场白描、NPC 走动、因果线现场一幕） |
 * | `world` | 所有人（档位与权威流一致；本通道按地点分桶 ⇒ 实际仍需读者在该地点） |
 *
 * ⚠️ 修复前这里**只按 `loc` 投递**：`talk` 的自由对话回答虽已显式声明 `audience:'self'`
 * （`dialogue-runner.emit`），却因为本模块不看 `audience` 而被**同地点的另一位玩家读到**
 * ——"私下交谈被旁人看见"（`artifacts/friends-alpha-gate/REPORT.md` §9 登记的现象）。
 * 修法**不是**改回答的归属，而是让读侧真的尊重它（一处判据，见 `visibleTo()`）。
 *
 * ============================================================================
 * 三、pid 是**全局单调**的（不是 per-loc）
 * ============================================================================
 *
 * 一个全局自增计数器 + 按地点分桶的环形缓冲：
 *   · 全局单调 ⇒ 前端一个数字就能表达"我收到哪了"，不需要 (loc, pid) 复合游标；
 *   · 按地点分桶 ⇒ 读者只拿到**自己所在地点**的展示（"别处的白描与我无关"），
 *     这正是展示**允许**依赖观察者的那一面（`npc-lifecycle.presentationRegionsOf`）。
 *
 * ⚠️ 本模块**不读世界状态、不掷随机数、不改任何 NPC**。它只做搬运 ——
 * 与 `propagation.ts` 不读玩家是同一条纪律的镜像：**该分家的地方彻底分家**。
 */
import type { EventAudience, EventKind, GameEvent } from '../domain/types.ts';
import { resolveAudience } from '../domain/types.ts';

/** 每个地点保留多少条展示事件（环形缓冲上界）。9 个地点 × 60 ≈ 540 条，内存可忽略 */
export const PRESENTATION_CAP = 60;

/** 一次轮询最多回多少条（与 `eventPageLimit` 同量级；展示不该比事件流更大） */
export const PRESENTATION_PAGE_LIMIT = 60;

/** 一条展示事件（前端契约；`web/src/api/types.ts` 有对应定义） */
export interface PresentationItem {
  talkReply?: true;
  talkTurnId?: string;
  replySource?: 'rule'|'model'|'fallback';
  /** Only the named player gets the personal greeting affordance; audience remains unchanged. */
  arrivalGreetingFor?: string;
  /** 全局单调的展示序号。**不是** `world_events.id`，两者不可互换 */
  pid: number;
  t: EventKind;
  text: string;
  loc?: string;
  speaker?: string;
  /** T-205：保留事件已有的对象标识，迟到回复不靠显示名归属。 */
  npcId?: string;
  /** 落库侧写入时的墙钟（毫秒） */
  at: number;
  /** 当时的**世界刻**（展示用；它不是权威时间语义） */
  tick: number;
  /** 展示文本是否被 AI 润色过（T-040 的同一形状；只用于样式） */
  polished?: boolean;
  /**
   * ★ 可见范围 —— 与 `world_events.audience` **同一套语义**（`domain/types.ts`）。
   * 由 `resolveAudience(e)` 在**放入通道那一刻**定好并冻结，读侧只按它过滤。
   */
  audience: EventAudience;
  /** `self` 项的归属玩家（`audience === 'self'` 时由 `resolveAudience` 的不变量保证存在） */
  actor?: string;
}

/** 一次「把展示事件放进通道」的结果：每条的 pid 与地点（供 polish 回写用） */
export interface PresentationRef {
  loc: string;
  pid: number;
}

/** 按地点分桶的环形缓冲 */
const buckets = new Map<string, PresentationItem[]>();
/** pid → item 的反查表（polish 回写只需要 pid；地点由桶维护） */
const byPid = new Map<number, PresentationItem>();
let seq = 0;

/** 清空通道（新建 / 重置世界时调 —— 否则 pid 会跨世界连续，前端游标对不上） */
export function clearPresentation(): void {
  buckets.clear();
  byPid.clear();
  seq = 0;
}

/** 诊断 / 测试用：已发放的最大 pid */
export function lastPresentationPid(): number {
  return seq;
}

/** 诊断 / 测试用：某个地点当前缓冲了多少条 */
export function presentationCountOf(loc: string): number {
  return buckets.get(loc)?.length ?? 0;
}

/** 按 pid 取回那一条（`persistBatch` 把刚放进去的项交给调用方 / polish 用） */
export function presentationItemOf(pid: number): PresentationItem | undefined {
  return byPid.get(pid);
}

/**
 * 某地点当前的最新 pid（空桶 = 0）。
 *
 * 用途：`buildSnapshot` 把它随快照下发，前端**换地点时**用它对齐展示游标 ——
 * 语义与事件游标完全一致（"新地点从现在开始收展示，不追旧账"）。
 * 没有它的话，前端进新场景会把该地点缓冲里最多 60 条旧白描一次性刷出来。
 */
export function presentationCursorOf(loc: string): number {
  const bucket = buckets.get(loc);
  return bucket && bucket.length ? bucket[bucket.length - 1]!.pid : 0;
}

/**
 * 把一批事件里的**展示**事件放进通道。**权威事件请直接走 `appendEventsWithIds`，不要喂进来。**
 *
 * 判据只有一个：`e.presentation === true`（`types.ts` 的契约）。
 * 没有 `loc` 的展示事件**会被丢弃** —— 通道是按地点投递的，没有地点的展示无处可送；
 * 与其塞进某个桶里让别处的人读到"这儿"的白描，不如丢掉（宁缺毋滥）。
 *
 * ★ 可见范围在这里**就冻结进条目**（`resolveAudience(e)`）：显式声明优先，
 * 没声明的按语义推断（有 loc ⇒ scene，否则有 actor ⇒ self）。读侧只照它过滤。
 *
 * @returns 每条**真正放入**的展示事件的 `{loc, pid}`（顺序与传入的展示子集一致）
 */
export function pushPresentationEvents(
  events: readonly GameEvent[],
  tick: number,
  at: number = Date.now()
): PresentationRef[] {
  const refs: PresentationRef[] = [];
  for (const e of events) {
    if (e.presentation !== true) continue;
    const loc = e.loc;
    if (typeof loc !== 'string' || loc === '') continue;

    const item: PresentationItem = {
      pid: ++seq,
      t: e.t,
      text: e.text,
      loc,
      ...(e.speaker !== undefined ? { speaker: e.speaker } : {}),
      ...(e.npcId !== undefined ? { npcId: e.npcId } : {}),
      ...(e.talkTurnId?{talkTurnId:e.talkTurnId,replySource:e.replySource,talkReply:e.talkReply}:{}),
      ...(e.arrivalGreetingFor !== undefined ? { arrivalGreetingFor: e.arrivalGreetingFor } : {}),
      at,
      tick,
      audience: resolveAudience(e),
      ...(typeof e.actor === 'string' && e.actor !== '' ? { actor: e.actor } : {})
    };
    let bucket = buckets.get(loc);
    if (!bucket) { bucket = []; buckets.set(loc, bucket); }
    bucket.push(item);
    byPid.set(item.pid, item);
    refs.push({ loc, pid: item.pid });

    while (bucket.length > PRESENTATION_CAP) {
      const evicted = bucket.shift();
      if (evicted) byPid.delete(evicted.pid);
    }
  }
  return refs;
}

/**
 * 一条展示项对某位读者**是否可见** —— 与 `world_events` 读侧的 audience 三分支**同一口径**
 * （`event-repo.eventsPageSince`：`world` 全体 / `scene` 同 loc / `self` 仅 actor）。
 *
 * 唯一实现，读路径只许调它；`scene` 那一支刻意返回 `true` —— 因为**调用方已按 `loc` 取桶**，
 * "同地点"这个条件在取桶时就已经成立（再判一次会变成两套可见性规则）。
 */
export function visibleTo(item: PresentationItem, viewerId: string): boolean {
  if (item.audience === 'world') return true;
  if (item.audience === 'scene') return true;
  /* self：只有本人。`viewerId` 缺失（空串 / 未登录）⇒ 一律不给（宁可少给，不要错给） */
  return item.actor !== undefined && item.actor !== '' && item.actor === viewerId;
}

/**
 * 读一个地点的展示增量。**纯读**，不改任何东西。
 *
 * `since` 的语义与事件流一致（`pid > since`）。`cursor` 是**该地点当前的最大 pid**
 * （不是"这一页最后一条"）—— 与 `/chat/recent` 的 `cursor` 同一条理由：
 * 缓冲为空时也要能把游标推到位，否则 `since=0` 会变成每次都全量扫缓冲。
 *
 * ★ `viewerId` 是**必填**的：可见范围过滤（`visibleTo`）就靠它。
 * 被过滤掉的条目**照样推进 `cursor`** —— 否则同地点另一位玩家会反复拿到同一页
 * 里那条不属于他的回答（"看不见但每次都要重算"）。
 *
 * ⚠️ `since` 小于 0 / 非数 ⇒ 当 0；`since` 大于当前最大 pid（进程重启过）⇒
 * **回落到 0**，让客户端重新对齐，避免"永久收不到展示"。
 */
export function presentationPage(
  loc: string,
  since: number,
  viewerId: string,
  limit: number = PRESENTATION_PAGE_LIMIT
): { items: PresentationItem[]; cursor: number } {
  const bucket = buckets.get(loc) ?? [];
  const cursor = bucket.length ? bucket[bucket.length - 1]!.pid : 0;
  const lim = Math.max(1, Math.min(PRESENTATION_PAGE_LIMIT, Number.isFinite(limit) ? Math.trunc(limit) : PRESENTATION_PAGE_LIMIT));
  const from = Number.isFinite(since) && since > 0 && since <= cursor ? Math.trunc(since) : 0;
  const items = bucket
    .filter((x) => x.pid > from && visibleTo(x, viewerId))
    .slice(0, lim);
  return { items, cursor };
}

/**
 * 润色回写（T-040 的展示线）：把同一 `pid` 的文本换成润色版。
 *
 * 与 `event-repo.applyPresentation` 的三条口径**逐条对齐**（那里写 `world_events.polish_text`，
 * 这里写内存项）：不存在 ⇒ no-op；空文本 ⇒ no-op；重复润色 ⇒ 以最后一次为准。
 * **绝不新增第二条展示**（D-044 决策三）。
 */
export function applyPresentationText(pid: number, text: string): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const body = (text ?? '').trim();
  if (!body) return false;
  const item = byPid.get(pid);
  if (!item) return false;
  item.text = body;
  item.polished = true;
  return true;
}
