/**
 * ★ **T-188：告示栏**（玩家张贴告示 ⇒ NPC 读到 ⇒ 传开 ⇒ 可能被当场识破）。
 *
 * ## 它回答的那个产品问题
 *
 * 「玩家能主动放一条消息出去，过一阵回来看它传成了什么样、经过了谁。」
 *
 * ## 四条纪律（每条都有定向断言）
 *
 * 1. **零玩家原话。** 动作层不读 `text`，正文一律由 `data/notices.ts` 的模板 +
 *    闭集槽位拼出来 —— 于是告示不可能是 T-092 那条泄漏链（玩家原话 → NPC 知识 → 另一名玩家）
 *    的载体。**能进知识**是因为它和 `world_daily` 一样是"规则写的句子"，
 *    所以它的 `origin` 是新开的 `'notice'` 档（显式登记，见 types.ts）。
 * 2. **只有「示警」能是假的。** 寻物 / 悬赏 / 招人是在**提请求**，请求没有真假；
 *    只有 `warn` 在**断言事实**（"某处有某物"）。⇒ "告示能写假话" = **槽位与世界不符**，
 *    不是文字造假（AnSen 2026-10-02 定的那条）。
 * 3. **惰性 + 不预置。** `world.notices` 可选、`newWorld()` 不预置、栏上没告示就**删掉字段**
 *    ⇒ 贴第一张之前，世界快照与 T-188 之前**逐字节相同**（parity 不漂）。
 * 4. **知识的读写都走既有唯一入口。** 读告示 ⇒ `learnKnowledge`（与 Observation /
 *    Propagation / Talk 共用）；`sourceType: 'rumor'`、`sourceRef = { kind:'event', id }`
 *    （TASK 定：同一张告示是同一个来源 ⇒ 十个人读同一张**不构成印证**，D-209）。
 *
 * ## 读告示为什么挂在 tick 而不是"贴的那一刻"
 *
 * 挂 tick：告示贴在栏上**三天内一直有效**，走过来看的人都能读到 —— 这才谈得上"传开"。
 * 若只在贴的那一刻让在场者 observe 到，深夜贴的一张就永远没人知道。
 */
import type { GameEvent, Notice, NoticeFamily, NoticeSlot, NpcKnowledge, Player, WorldState } from './types.ts';
import { BEASTS, ITEMS, LOCATIONS } from './world-data.ts';
import { knowledgeOf, learnKnowledge } from './facts.ts';
import { npcDefOf } from './npc-registry.ts';
import { markMetaChanged } from './persistence-change.ts';
import { NOTICE_LINES, NOTICE_FAMILIES, NOTICE_TTL_TICKS, NOTICE_FAMILY_LABEL } from './data/notices.ts';

/* ============================================================================
 * 零、常量
 * ========================================================================== */

/**
 * 告示栏所在地。玩家**必须在此**才能张贴；NPC **在此**才可能读到。
 *
 * 用既有的「镇中心」而不是新造一个地点：告示栏是镇中心那个场景的一部分，
 * 新造地点会让地图、认知、门禁都跟着动（那些不在本 TASK 范围内）。
 */
export const NOTICE_BOARD_LOC = 'zhenzhong';

/** 同一时间告示栏上最多几张（满了 ⇒ 拒绝新张贴，不是挤掉旧的） */
export const NOTICE_MAX = 8;

/**
 * 读告示得到的知识的**可信度**。
 *
 * 为什么是 0.5：告示是"纸上写的、谁都能贴"，比亲历（0.9）低、和道听途说（0.54）相仿。
 * 它**不参与**印证规则的封顶，只作为"他第一次读到时有多信"。
 */
export const NOTICE_CONFIDENCE = 0.5;

/**
 * 读告示得到的知识的**重要度**（按族分档 —— TASK alignment 里"待定"的那一项，这里定死）。
 *
 * 定档理由：示警关乎安危（最不容易被挤掉），寻物 / 招人是私事（最容易淡），悬赏居中。
 */
export const NOTICE_IMPORTANCE: Readonly<Record<NoticeFamily, number>> = {
  recruit: 0.35,
  find: 0.4,
  bounty: 0.5,
  warn: 0.7
};

/** 一天（世界日）能贴几张 */
export const NOTICE_PER_DAY = 1;

/* ============================================================================
 * 一、槽位（闭集校验的唯一口径）
 * ========================================================================== */

/** 这一族需要哪些槽位（顺序即校验顺序） */
function requiredSlotKeys(family: NoticeFamily): Array<keyof NoticeSlot> {
  if (family === 'find') return ['item'];
  if (family === 'bounty') return ['foe'];
  if (family === 'warn') return ['place', 'foe'];
  return [];                                  /* recruit：无槽位 */
}

/**
 * ★ **槽位校验与归一**（唯一实现）。
 *
 * 判据一律**查世界闭集**（`ITEMS` / `BEASTS` / `LOCATIONS`），不接受任何自由输入
 * —— 这是"告示正文里没有一个字是玩家写的"在数据层的落点。
 *
 * @returns 归一化后的槽位；不合法 ⇒ `null`（调用方据此拒绝整次张贴）
 */
export function slotOf(family: NoticeFamily, raw: Partial<NoticeSlot> | undefined | null): NoticeSlot | null {
  const out: NoticeSlot = {};
  for (const key of requiredSlotKeys(family)) {
    const v = raw?.[key];
    if (typeof v !== 'string' || v === '') return null;
    if (key === 'item') {
      /* `ITEMS` 的键就是物品名（`ItemDef.key` 与它同源）—— 校验"表里有"即可 */
      const hit = ITEMS[v];
      if (!hit) return null;
      out.item = hit.key;
    } else if (key === 'foe') {
      const hit = BEASTS.find((b) => b.name === v);
      if (!hit) return null;
      out.foe = hit.name;
    } else {
      const loc = LOCATIONS[v];
      if (!loc) return null;
      out.place = v;
    }
  }
  return out;
}

/* ============================================================================
 * 二、模板渲染
 * ========================================================================== */

/** 与 `social.pickLine` 同源的确定性取句（同一组 salt ⇒ 同一条，刷新不变） */
function pickLine(list: readonly string[], ...salt: Array<string | number>): string {
  if (!list.length) return '';
  const s = salt.join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return list[Math.abs(h) % list.length]!;
}

/** 渲染告示正文（模板 + 槽位）。**纯函数**，同一组入参永远同一句 */
export function renderNoticeText(
  family: NoticeFamily,
  slot: NoticeSlot,
  ...salt: Array<string | number>
): string {
  const tpl = pickLine(NOTICE_LINES[family], family, slot.item ?? '', slot.foe ?? '', slot.place ?? '', ...salt);
  return tpl
    .replace(/\{item\}/g, slot.item ?? '')
    .replace(/\{foe\}/g, slot.foe ?? '')
    .replace(/\{place\}/g, slot.place ?? '');
}

/* ============================================================================
 * 三、读（只读视图）
 * ========================================================================== */

/** 当前栏上**未过期**的告示（`postedAt↑ → id↑` 稳定排序，与写入顺序无关） */
export function noticesOf(world: WorldState, nowTick = tickOf(world)): readonly Notice[] {
  const list = world.notices;
  if (!Array.isArray(list) || !list.length) return [];
  return [...list]
    .filter((n) => n.expiresAt > nowTick)
    .sort((a, b) => (a.postedAt - b.postedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function tickOf(world: WorldState): number {
  return Number.isFinite(world.tick) ? Math.trunc(world.tick) : 0;
}

/** 到期清理（顺带把空列表的字段删掉 —— 惰性纪律） */
export function pruneNotices(world: WorldState, nowTick: number): number {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const list = world.notices;
  if (!Array.isArray(list)) return 0;
  const kept = list.filter((n) => n.expiresAt > now);
  const pruned = list.length - kept.length;
  if (kept.length) world.notices = kept;
  else delete world.notices;
  return pruned;
}

/* ============================================================================
 * 四、张贴（唯一写入口）
 * ========================================================================== */

export interface PostNoticeInput {
  family: NoticeFamily;
  slot: NoticeSlot;
  playerId: string;
  nowTick: number;
  /** 贴出那一刻那条 `world_events` 的主键 —— 传播链的源头（**必须是真 id**） */
  sourceEventId: number;
  /** 今天（世界日）—— 日限判据 */
  day: number;
}

export type PostNoticeResult =
  | { ok: true; notice: Notice }
  | { ok: false; error: string };

/**
 * ★★ **张贴的唯一实现** —— 日限 / 上界 / 到期清理 / 渲染，全在这一处。
 *
 * 它只写**一样东西**：`world.notices`（+ 持久化标记）。不碰关系、不碰知识、
 * 不产出事件（"贴"这个动作的事件由动作层产出 —— 它需要 `eventId`，而那要等落库）。
 */
export function postNotice(world: WorldState, input: PostNoticeInput): PostNoticeResult {
  const now = Number.isFinite(input.nowTick) ? Math.trunc(input.nowTick) : 0;
  if (!NOTICE_FAMILIES.includes(input.family)) return { ok: false, error: '不认得这种告示。' };
  if (!slotOf(input.family, input.slot)) return { ok: false, error: '这张告示填的东西不对。' };
  if (!Number.isInteger(input.sourceEventId) || input.sourceEventId <= 0) {
    return { ok: false, error: '告示还没落定，贴不成。' };
  }

  pruneNotices(world, now);
  const list: Notice[] = Array.isArray(world.notices) ? world.notices : [];

  /* ① 日限：同一名玩家同一个世界日只贴一张 */
  const sameDaySamePlayer = list.find((n) => n.playerId === input.playerId && Math.floor(n.postedAt / 24) === input.day);
  if (sameDaySamePlayer) return { ok: false, error: '同一日只贴得一张，明日再来。' };

  /* ② 上界：满了就拒绝（**不挤掉别人的** —— 挤掉会让"谁贴的"凭空消失） */
  if (list.length >= NOTICE_MAX) return { ok: false, error: '告示栏贴满了，揭一张下来再贴。' };

  const notice: Notice = {
    id: now + ':' + input.playerId,
    playerId: input.playerId,
    family: input.family,
    /* ★ 正文由模板渲染 —— 动作层不读 `text`，所以这里不可能出现玩家原话 */
    text: renderNoticeText(input.family, input.slot, input.playerId, now),
    slot: input.slot,
    sourceEventId: input.sourceEventId,
    postedAt: now,
    expiresAt: now + NOTICE_TTL_TICKS
  };
  list.push(notice);
  world.notices = list;
  markMetaChanged(world, 'notices');
  return { ok: true, notice };
}

/**
 * 这名玩家**今天**已经贴过一张了吗（日限的查询口径 —— 动作层与落地层共用这一处，
 * 免得两处各写一遍 `Math.floor(tick / 24)`）。
 */
export function noticePostedOnDay(world: WorldState, playerId: string, day: number): boolean {
  const list = world.notices;
  if (!Array.isArray(list)) return false;
  return list.some((n) => n.playerId === playerId && Math.floor(n.postedAt / 24) === day);
}

/* ============================================================================
 * 五、真假（只有「示警」能是假的）
 * ========================================================================== */

/**
 * ★ **这张告示是不是假的**（世界真值判定，不是 NPC 的看法）。
 *
 * 判据只有一条：**示警**说"某处有某物"，而那个地方此刻**没有**这个野物。
 * 其余三族是请求，一律返回 `false`（请求没有真假）。
 *
 * ⚠️ 这是"玩家能写假话"的**唯一**来源：他选的槽位与世界不符。
 */
export function noticeIsFalse(world: WorldState, n: Notice): boolean {
  if (n.family !== 'warn') return false;
  const place = n.slot.place;
  const foe = n.slot.foe;
  if (!place || !foe) return false;
  return !BEASTS.some((b) => b.name === foe && Array.isArray(b.locs) && b.locs.includes(place));
}

/**
 * 这名 NPC **亲眼看过**那个地方吗（判据：他有一条该地亲历的知识 —— `observed` + `learnedLoc`）。
 *
 * 这是"识破"的前提：他从没去过的地方，他无从判断告示真假，
 * 只能照样信着、照样往外传（这正合乎"假话照常传播"那条决定）。
 */
export function hasSeenPlace(world: WorldState, npcId: string, place: string): boolean {
  return knowledgeOf(world, npcId).some((k) => k.sourceType === 'observed' && k.learnedLoc === place);
}

/**
 * 这名 NPC 已经读过**这一张**告示了吗。
 *
 * ★ 为什么必须判这一下：若不判，他每刻都会"再读一遍"`learnedAt` 被刷成当下，
 * 于是这张告示在他心里永远新鲜、永远淡不掉（淡忘看的就是 `learnedAt`）。
 * 语义上也对：**一张告示同一个人只读一次**。
 */
function hasReadNotice(world: WorldState, npcId: string, sourceEventId: number): boolean {
  const list = world.npc[npcId]?.knowledge;
  if (!Array.isArray(list)) return false;
  return list.some((k) => k.sourceEventId === sourceEventId && k.sourceRef?.kind === 'event');
}

/* ============================================================================
 * 六、读告示 ⇒ 知识（唯一写入口仍是 `learnKnowledge`）
 * ========================================================================== */

export interface ReadNoticesResult {
  /** 本次真正新学到的条数（同源同说法不更弱 ⇒ 不算） */
  learned: number;
  /** 被**当场识破**的假告示（结构化事件原料，交给上层产出真实事件） */
  debunked: Array<{ noticeId: string; npcId: string; playerId: string }>;
}

/**
 * ★ **每刻：在告示栏的人读到栏上的告示**（挂在 `tickClock`，与 `propagateKnowledge` 并列）。
 *
 * 三条边界：
 *  · **只有人在告示栏才读得到**（跨地点不传 —— 与传播同一条纪律）；
 *  · 重复调用**无害**：`learnKnowledge` 的"同源同说法且不更弱 ⇒ 跳过"判据会挡掉第二次；
 *  · **假告示照常传播**（AnSen 定），但亲眼看过那地方的人会**当场识破**：
 *    这条知识标 `state:'doubted'`，并记一笔交给上层（⇒ 走 relations 掉信任）。
 */
export function readNotices(world: WorldState, nowTick: number): ReadNoticesResult {
  const now = Number.isFinite(nowTick) ? Math.trunc(nowTick) : 0;
  const res: ReadNoticesResult = { learned: 0, debunked: [] };
  const list = noticesOf(world, now);
  if (!list.length) return res;

  for (const npcId of Object.keys(world.npc)) {
    const st = world.npc[npcId];
    if (!st || st.loc !== NOTICE_BOARD_LOC) continue;      /* ① 不在告示栏 ⇒ 读不到 */

    for (const n of list) {
      /* ★ 同一张告示同一个人只读一次（见 `hasReadNotice`）—— 否则每刻刷新、永不淡忘 */
      if (hasReadNotice(world, npcId, n.sourceEventId)) continue;
      const item: NpcKnowledge = {
        ref: { kind: 'event', id: n.sourceEventId },
        /* ★ perceived = 服务端渲染好的告示正文（零玩家原话） */
        perceived: n.text,
        confidence: NOTICE_CONFIDENCE,
        importance: NOTICE_IMPORTANCE[n.family],
        sourceType: 'rumor',                                /* TASK 定：读告示 = 二手 */
        sourceRef: { kind: 'event', id: String(n.sourceEventId) },
        sourceEventId: n.sourceEventId,
        learnedAt: now,
        learnedLoc: NOTICE_BOARD_LOC,
        origin: { source: 'notice' }
      };
      if (learnKnowledge(world, npcId, item)) {
        res.learned += 1;
        /* ② 亲眼看过那地方 + 告示是假的 ⇒ 当场识破 */
        if (noticeIsFalse(world, n) && n.slot.place && hasSeenPlace(world, npcId, n.slot.place)) {
          markDoubted(world, npcId, n.sourceEventId);
          res.debunked.push({ noticeId: n.id, npcId, playerId: n.playerId });
        }
      }
    }
  }
  return res;
}

/**
 * 把这条知识标成**存疑**（`state: 'doubted'`）。
 *
 * ⚠️ 落在 D-209 的**同一个 `state` 字段**（与 `past` / `corrected` 并列），不另开字段
 * —— TASK alignment 明确要求，于是 `asKnowledge` 的校验一处都不用改。
 */
function markDoubted(world: WorldState, npcId: string, sourceEventId: number): void {
  const st = world.npc[npcId];
  if (!st?.knowledge) return;
  // LW-KNOWLEDGE-IMMUTABLE-01：发布后的知识版本不再原地修改。
  // 脏记账仍由紧邻的 learnKnowledge 完成；不改变识破/事件/关系结算。
  st.knowledge = st.knowledge.map(k =>
    k.sourceEventId === sourceEventId && k.sourceRef.kind === 'event'
      ? { ...k, state: 'doubted' as const }
      : k);
}

/* ============================================================================
 * 六·补、传播链：这话怎么传到我这儿（只读视图）
 * ========================================================================== */

/** 最多回溯几跳（TASK 定：**3**） */
export const NOTICE_TRACE_MAX_HOPS = 3;

/** 传播链上的一环 */
export interface NoticeTraceHop {
  /** 第几跳（0 = 直接读了告示的人） */
  hop: number;
  npcId: string;
  /** 显示名（服务端拼 —— 铁律 6） */
  name: string;
  /** 他从谁那儿听来的（第 0 跳没有 —— 他是从**栏上**读到的） */
  fromId?: string;
  fromName?: string;
}

/**
 * ★ **一张告示的传播链**（纯读，不写世界）。
 *
 * 源头是那张告示，链上是"谁读了它 → 谁又从谁那儿听去了"，**最多 `NOTICE_TRACE_MAX_HOPS` 跳**。
 *
 * 两条边界：
 *  · **只读**：不写知识、不记交情、不产出事件 —— 玩家想看几次就看几次；
 *  · **如实**：假告示照常显示源头是**你**（AnSen 定：传播链视图如实显示源头）。
 *
 * ⚠️ 链上只给**人名与"从谁那儿"**，不给知识内容 —— 那是"这话经过了谁"，不是"他们说了什么"。
 */
export function noticeTraceOf(
  world: WorldState,
  sourceEventId: number,
  maxHops: number = NOTICE_TRACE_MAX_HOPS
): NoticeTraceHop[] {
  const out: NoticeTraceHop[] = [];
  const seen = new Set<string>();
  /* 第 0 跳：直接读了这张告示的人 */
  let frontier: Array<{ id: string; fromId?: string }> =
    Object.keys(world.npc).filter((id) => hasReadNotice(world, id, sourceEventId)).map((id) => ({ id }));

  for (let hop = 0; hop < maxHops && frontier.length; hop++) {
    const next: Array<{ id: string; fromId: string }> = [];
    for (const node of frontier) {
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      out.push({
        hop,
        npcId: node.id,
        name: npcDefOf(world, node.id)?.name ?? node.id,
        ...(node.fromId
          ? { fromId: node.fromId, fromName: npcDefOf(world, node.fromId)?.name ?? node.fromId }
          : {})
      });
      /* 谁从他这儿听去了 —— 判据：同一件事 + 来源就是他 */
      for (const id of Object.keys(world.npc)) {
        if (seen.has(id)) continue;
        if (heardFromNpc(world, id, node.id, sourceEventId)) next.push({ id, fromId: node.id });
      }
    }
    frontier = next;
  }
  return out;
}

/** `listener` 手里这一条，是从 `speaker` 那儿听来的吗 */
function heardFromNpc(world: WorldState, listener: string, speaker: string, sourceEventId: number): boolean {
  const list = world.npc[listener]?.knowledge;
  if (!Array.isArray(list)) return false;
  return list.some((k) =>
    k.sourceEventId === sourceEventId && k.sourceRef?.kind === 'npc' && k.sourceRef.id === speaker);
}

/* ============================================================================
 * 六·补、落地：事件拿到真实 id 之后，才把告示写进世界
 * ========================================================================== */

/**
 * ★ **告示落地**（挂在 `persistBatch`，与 `deriveRumors` 同位置）。
 *
 * 为什么不能在动作层直接写：告示要指回一条**真实** `world_events.id`，
 * 而自增 id 要等落库才存在（D-034 —— `rumor.ts` 文件头把这条讲透了）。
 * 于是动作层只在事件上挂"要贴什么"（`GameEvent.notice`），这里拿到 id 再落成真告示。
 *
 * @param events 本批**权威**事件
 * @param ids    与 `events` 一一对应的真实主键（`undefined` ⇒ 该条没落库，跳过）
 */
export function materializeNotices(
  world: WorldState,
  events: readonly GameEvent[],
  ids: ReadonlyArray<number | undefined>,
  nowTick = tickOf(world)
): Notice[] {
  const out: Notice[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const id = ids[i];
    const payload = e?.notice;
    if (!payload || typeof id !== 'number' || !(id > 0)) continue;
    const day = Math.floor(nowTick / 24);
    const res = postNotice(world, {
      family: payload.family,
      slot: payload.slot,
      playerId: e.actor ?? '',
      nowTick,
      sourceEventId: id,
      day
    });
    if (res.ok) out.push(res.notice);
  }
  return out;
}

/* ============================================================================
 * 六·补二、告示栏视图（**只读投影**，给前端摆）
 * ========================================================================== */

/**
 * 告示栏上的一张（服务端拼好，前端**一个字都不拼** —— 铁律 6）。
 *
 * ⚠️ 只有"能不能看"的东西：族 / 正文 / 是不是你贴的 / 还能贴多久 / 经过了谁。
 * **不**下发槽位、张贴者 id、事件 id —— 那些是判据，不是给玩家看的。
 */
export interface NoticeBoardView {
  id: string;
  /** 四族的显示名（服务端查表，前端零字面量） */
  familyLabel: string;
  text: string;
  /** 是不是**你**贴的（假告示也照样显示源头是你 —— AnSen 定） */
  mine: boolean;
  /** "还能贴多久"（服务端算好） */
  expiresLabel: string;
  /** ★ 传播链：这话经过了谁（≤3 跳；只有名字，没有内容） */
  trace: NoticeTraceHop[];
}

/** 告示栏视图。栏上没告示 ⇒ 空数组（前端据此显示"栏上还空着"） */
export function noticeBoardViewOf(
  world: WorldState,
  viewerId: string,
  nowTick = tickOf(world)
): NoticeBoardView[] {
  return noticesOf(world, nowTick).map((n) => {
    const days = Math.max(0, Math.ceil((n.expiresAt - nowTick) / 24));
    return {
      id: n.id,
      familyLabel: NOTICE_FAMILY_LABEL[n.family],
      text: n.text,
      mine: n.playerId === viewerId,
      expiresLabel: days <= 0 ? '今日揭下' : '再过 ' + days + ' 日揭下',
      trace: noticeTraceOf(world, n.sourceEventId)
    };
  });
}

/* ============================================================================
 * 六·乙、张贴入口的只读投影（T-188 补：玩家界面入口）
 * ========================================================================== */

/**
 * 张贴面板的选项（服务端拼好，前端只摆；**不下发任何自由输入口**）。
 *
 * 选项只来自玩家**自己知道**的东西，不把世界闭集整表倒给界面（防剧透）：
 *   · 寻物的物品 = 此刻背包里有的；
 *   · 悬赏 / 示警的野物 = 栖息地落在玩家**到过**的地点的野物（不含试炼石傀等无栖息地者）；
 *   · 示警的地点 = 玩家到过的地点。
 * 服务端校验口仍是 `slotOf`（世界闭集）—— 这里只是"界面上摆哪些"。
 */
export interface NoticeComposerSlotView {
  key: 'item' | 'foe' | 'place';
  label: string;
  options: Array<{ value: string; label: string }>;
}
export interface NoticeComposerFamilyView {
  key: NoticeFamily;
  label: string;
  /** 这一族要填的空；招人无槽位 */
  slots: NoticeComposerSlotView[];
  /** 每个必填空都有可选项（否则这一族暂时贴不了，界面禁用并说明） */
  ready: boolean;
}
export interface NoticeComposerView {
  /** 人在告示栏所在地（镇中心） */
  atBoard: boolean;
  /** 此刻能不能贴（在场 + 今日没贴过 + 栏上没满）；不能时 `hint` 说明原因 */
  canPost: boolean;
  hint: string;
  families: NoticeComposerFamilyView[];
}

const SLOT_LABEL: Readonly<Record<'item' | 'foe' | 'place', string>> = { item: '寻什么', foe: '哪种野物', place: '在何处' };

export function noticeComposerOf(world: WorldState, p: Player, nowTick = tickOf(world)): NoticeComposerView {
  if (p.loc !== NOTICE_BOARD_LOC) {
    return { atBoard: false, canPost: false, hint: '要贴告示，得去镇中心的告示栏。', families: [] };
  }
  const day = Math.floor(nowTick / 24);
  let canPost = true, hint = '';
  if (noticePostedOnDay(world, p.id, day)) { canPost = false; hint = '同一日只贴得一张，明日再来。'; }
  else if (noticesOf(world, nowTick).length >= NOTICE_MAX) { canPost = false; hint = '告示栏贴满了，等揭下一张再说。'; }

  const items = [...new Set(p.items.filter((it) => it.n > 0 && ITEMS[it.name]).map((it) => it.name))]
    .map((name) => ({ value: name, label: name }));
  const visited = Object.keys(p.visited ?? {}).filter((id) => LOCATIONS[id]);
  const places = visited.map((id) => ({ value: id, label: LOCATIONS[id]!.name }));
  const seen = new Set(visited);
  const foes = BEASTS.filter((b) => (b.locs ?? []).some((l) => seen.has(l))).map((b) => ({ value: b.name, label: b.name }));

  const slotsOf = (family: NoticeFamily): NoticeComposerSlotView[] => requiredSlotKeys(family).map((key) => ({
    key: key as 'item' | 'foe' | 'place',
    label: SLOT_LABEL[key as 'item' | 'foe' | 'place'],
    options: key === 'item' ? items : key === 'foe' ? foes : places
  }));
  const families = NOTICE_FAMILIES.map((family): NoticeComposerFamilyView => {
    const slots = slotsOf(family);
    return { key: family, label: NOTICE_FAMILY_LABEL[family], slots, ready: slots.every((s) => s.options.length > 0) };
  });
  return { atBoard: true, canPost, hint, families };
}

/* ============================================================================
 * 七、序列化（唯一口径）
 * ========================================================================== */

function isFamily(v: unknown): v is NoticeFamily {
  return typeof v === 'string' && (NOTICE_FAMILIES as readonly string[]).includes(v);
}

/** 库里的值 ⇒ 告示列表（**逐项校验，坏项丢弃**；读不出东西 ⇒ 空数组） */
export function parseNoticeColumn(raw: unknown, nowTick: number): Notice[] {
  if (typeof raw !== 'string' || raw === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: Notice[] = [];
  for (const v of parsed) {
    const n = asNotice(v, nowTick);
    if (n) out.push(n);
  }
  return out;
}

/** 单条告示的校验（纯函数，可单测） */
function asNotice(v: unknown, nowTick: number): Notice | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const id = o['id'];
  const playerId = o['playerId'];
  const text = o['text'];
  const src = o['sourceEventId'];
  if (typeof id !== 'string' || id === '') return null;
  if (typeof playerId !== 'string' || playerId === '') return null;
  if (typeof text !== 'string' || text === '') return null;
  if (!Number.isInteger(src) || (src as number) <= 0) return null;
  if (!isFamily(o['family'])) return null;
  const postedAt = Number.isFinite(o['postedAt']) ? Math.trunc(o['postedAt'] as number) : 0;
  const expiresAt = Number.isFinite(o['expiresAt']) ? Math.trunc(o['expiresAt'] as number) : 0;
  if (expiresAt <= nowTick) return null;                  /* 已到期 ⇒ 不复活 */
  const slot = o['slot'];
  const parsedSlot = (slot && typeof slot === 'object' && !Array.isArray(slot))
    ? (slot as NoticeSlot)
    : {};
  return {
    id,
    playerId,
    family: o['family'] as NoticeFamily,
    text,
    slot: parsedSlot,
    sourceEventId: src as number,
    postedAt,
    expiresAt
  };
}

/** 告示列表 ⇒ 库里的值（空 ⇒ 空串，读回来就是"没有"） */
export function serializeNotices(list: readonly Notice[]): string {
  if (!Array.isArray(list) || !list.length) return '';
  const clean = list.map((n) => asNotice(n, n.expiresAt - 1)).filter((n): n is Notice => n !== null);
  return clean.length ? JSON.stringify(clean) : '';
}
