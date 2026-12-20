/**
 * ★ T-181 / D-200：**NPC 近况线 + 当面感知**（规则层，零 LLM —— 铁律 8）。
 *
 * AnSen 2026-10-01：「玩家连续两天不上线，NPC 在没有玩家陪同的情况下，有没有自己的事情继续发生？
 * 玩家回来之后，能不能感受到他们这两天不是静止的？」
 *
 * ```
 * 现实日（北京时间零点换日）→ 每天挑 LIFE_PER_DAY 个人，各往下走一拍（四拍一段，data/npc-life.ts）
 *   → 一条 world 级事实（会成传闻、进 NPC 知识、进「你不在时」）
 *   → 他见到熟人时，把最新那一拍当面说一句（同一拍只说一次）
 * 当面感知：隔了够久再见 ⇒ 他先认出你（「这两天没见你」）；入宗后头一回见熟人 ⇒「这身道袍……」
 * ```
 *
 * 与 World Idle Freeze（D-100）的关系 —— **D-200 改了它的口径**：
 *   空服时**世界钟照旧停**（NPC 不走动、不调 AI、不演化），但近况按现实日记账；
 *   有人回来时一次补结，**最多补 LIFE_CATCHUP_DAYS 天**（再久的空白不补成一长串）。
 *
 * 四条边界：
 *   ① **不读真实时间**：调用方注入 `nowMs`（domain 层不碰墙钟）；不注入 ⇒ 什么都不发生（parity / 单测路径零影响）；
 *   ② **不掷 Math.random**：挑谁、挑哪句都取 `lod.draw` 哈希，同一世界同一天结果恒定；
 *   ③ **不制造会被当场推翻的事实**：文案只写已经发生、人还在原处也成立的事（data 文件头）；
 *   ④ **只记账、不碰数值**：不改关系 / 记忆 / 物品 / 位置。
 */
import type { GameEvent, Player, WorldState } from './types.ts';
import { pledgeReunionLine } from './pledge-reunion.ts';
import { NPC_LIFE_ARCS, REUNION_LINES, DISCIPLE_SEEN_LINES } from './data/npc-life.ts';
/* ★ C2-59a：山下旧识专线（三位 × 三场景，每池 ≥30 条；名单一行 = 一次评审） */
import { lifeScenePoolOf, REUNION_LINE_NPCS, type LifeScene } from './data/npc-life-lines.ts';
/* ★ C2-59a：认出道袍按**当前职阶**分档 —— 职阶只有一个真相（宗门侧那个函数） */
import { sectRankOf } from './sect-membership.ts';
/* 静态 NPC 的判定经注册表（静态表的下标直读只许留在注册表里 —— 既有架构守卫） */
import { staticNpcDef } from './npc-registry.ts';
import { draw } from './lod.ts';
import { markMetaChanged } from './persistence-change.ts';
import { lifeLayerLineFor, markLifeViewHeard, parseLifeLayer, settleLifeLayer, type LifeView } from './npc-life-layer.ts';
import { parseLifeAiLedger } from './npc-life-ai-store.ts';
export { activateLifeLayer, settleLifeLayer, linkLifeEvents, lifeViewFor, lifeFactsFor, lifeRelationsFor,
  lifeTracesFor, lifeRumorsFor, lifeAwayNews, mergeLifeAwayNews, markLifeViewHeard, LIFE_TRACE_PERMANENT_LIMIT,
  lifeAuthorBusy, lifeAiOpenArc, lifeAiLastFinishedDay, lifeAiContextFor, ensureLifeAi, updateLifeAiSettings, withdrawLifeAiArc, lifeAiProgressOf } from './npc-life-layer.ts';
export type { LifeView, LifeFactView } from './npc-life-layer.ts';

const DAY_MS = 24 * 3600 * 1000;
/** 按北京时间零点换日（Friends Alpha 的玩家都在 UTC+8） */
export const LIFE_DAY_OFFSET_MS = 8 * 3600 * 1000;
/** 每个现实日推进几个人（8 段 × 4 拍 ⇒ 约两周写满；写满后不再推进，等新内容） */
export const LIFE_PER_DAY = 2;
/** 空了很多天才回来：最多补这么多天（再早的日子跳过，不补成一长串） */
export const LIFE_CATCHUP_DAYS = 3;
/** 隔多久再见，他会先认出你（真实时间） */
export const REUNION_MIN_MS = 20 * 3600 * 1000;
export const REUNION_WEEK_MS = 3 * DAY_MS;
export const REUNION_LONG_MS = 7 * DAY_MS;
/** 宗门里的人：入宗之后天天见，不说「这身道袍」 */
export const LIFE_SECT_NPCS: ReadonlySet<string> = new Set(['yinjie_dizi', 'kaohe_zhishi', 'kaohe_zhanglao']);

export function lifeDayOf(nowMs: number): number {
  return Math.floor((nowMs + LIFE_DAY_OFFSET_MS) / DAY_MS);
}

/* ================= 一、世界侧：按现实日推进 ================= */

/**
 * 结算到 `nowMs` 所在的现实日。返回这次新发生的近况（world 级事实，调用方照常落库）。
 *
 * · 第一次调用（世界还没有账）：只建账、记今天，**不补过去**（新世界的第一拍在明天）；
 * · 同一天再调：零事件；
 * · 隔了 N 天：只补最近 `LIFE_CATCHUP_DAYS` 天，每天至多 `LIFE_PER_DAY` 人各一拍；
 * · 已离去的人、写满的人不再推进。
 */
export function settleNpcLife(w: WorldState, nowMs: number): GameEvent[] {
  if(w.npcLife?.layer)return settleLifeLayer(w,nowMs);
  if (!Number.isFinite(nowMs)) return [];
  const today = lifeDayOf(nowMs);
  const st = w.npcLife;
  if (!st) {
    w.npcLife = { day: today, beat: {} };
    markMetaChanged(w, 'npcLife');
    return [];
  }
  if (today <= st.day) return [];

  const events: GameEvent[] = [];
  const from = Math.max(st.day + 1, today - LIFE_CATCHUP_DAYS + 1);
  for (let d = from; d <= today; d++) {
    const open = Object.keys(NPC_LIFE_ARCS).filter((id) => {
      const npc = w.npc[id];
      return !!npc && !npc.departed && (st.beat[id] ?? 0) < NPC_LIFE_ARCS[id]!.length;
    });
    /* 固定顺序 + 哈希排序：同一世界同一天挑中的人永远一样 */
    const picked = open
      .map((id) => ({ id, r: draw(w, 'world-event', id, d, 'life-pick') }))
      .sort((a, b) => a.r - b.r || (a.id < b.id ? -1 : 1))
      .slice(0, LIFE_PER_DAY);
    for (const { id } of picked) {
      const k = st.beat[id] ?? 0;
      st.beat[id] = k + 1;
      events.push({
        t: 'sys',
        text: NPC_LIFE_ARCS[id]![k]!.rumor,
        loc: w.npc[id]!.loc,
        audience: 'world',
        npcId: id,
        knowledgeSource: 'world_daily'                  /* 世界日常事实：可成传闻、可进 NPC 知识 */
      });
    }
  }
  st.day = today;
  markMetaChanged(w, 'npcLife');
  return events;
}

/** 他的故事走到第几拍（0 = 还没开始） */
export function lifeBeatOf(w: WorldState, id: string): number {
  return w.npcLife?.beat[id] ?? 0;
}

/* ================= 二、玩家侧：当面听到 ================= */

/**
 * 他此刻有没有一件近况要对你说（纯读）。只对**熟人**说（不是第一次见面），只说最新那一拍、只说一次。
 * 调用方真的把它说出口了，再调 `markLifeHeard`。
 */
export function lifeLineFor(w: WorldState, id: string, p: Player): { line: string; beat: number; view?:LifeView } | null {
  if(w.npcLife?.layer){const view=lifeLayerLineFor(w,id,p);return view?{line:view.line,beat:view.beat,view}:null;}
  const k = lifeBeatOf(w, id);
  if (k <= 0) return null;
  if ((p.flags.talked[id] ?? 0) <= 1) return null;       /* 初次见面不拿旧闻招呼生人（见 noteMet） */
  if ((p.flags.life?.heard?.[id] ?? 0) >= k) return null;
  const beat = NPC_LIFE_ARCS[id]?.[k - 1];
  return beat ? { line: beat.line, beat: k } : null;
}

export function markLifeHeard(p: Player, id: string, beat: number, view?:LifeView): void {
  if(view){markLifeViewHeard(p,view);return;}
  const life = p.flags.life ?? {};
  p.flags.life = { ...life, heard: { ...(life.heard ?? {}), [id]: beat } };
}

/**
 * 他见到你了（每次走到他跟前说话之后调）：记下真实时刻；初次见面把近况记到当前拍；
 * 入宗之后见过 ⇒ 记下（「这身道袍」不再说）。只记静态 NPC（路人会被回收，账不该无限长）。
 */
export function noteMet(w: WorldState, p: Player, id: string, nowMs: number): void {
  if (!staticNpcDef(id) || !Number.isFinite(nowMs)) return;
  const life = p.flags.life ?? {};
  const next: NonNullable<Player['flags']['life']> = { ...life, metAt: { ...(life.metAt ?? {}), [id]: nowMs } };
  if (!w.npcLife?.layer && (p.flags.talked[id] ?? 0) <= 1 && (life.heard?.[id] ?? 0) < lifeBeatOf(w, id)) {
    next.heard = { ...(life.heard ?? {}), [id]: lifeBeatOf(w, id) };
  }
  if ((p.quests.qiuxian ?? 0) >= 11 && !life.disciple?.[id]) next.disciple = { ...(life.disciple ?? {}), [id]: true };
  p.flags.life = next;
}

/**
 * 当面感知：这一次他该不该先认出你（纯读，返回他开口的那一句；`null` = 照常）。
 *
 * 判序：入宗后头一回见**熟人** ⇒「这身道袍……」；否则隔了 `REUNION_MIN_MS` 以上 ⇒ 按隔了多久挑一档。
 * 「熟人」= 这次之前就说过话（`talked > 1`，本次交谈已计数）。
 */
export function reunionLineFor(w: WorldState, id: string, p: Player, nowMs: number): string | null {
  const pledge=pledgeReunionLine(w,id,p);
  if(pledge)return pledge;
  if (!staticNpcDef(id) || !Number.isFinite(nowMs)) return null;
  if ((p.flags.talked[id] ?? 0) <= 1) return null;
  const life = p.flags.life ?? {};
  const pick = (pool: readonly string[], purpose: string): string => {
    const r = draw(w, 'world-event', id + '|' + p.id, lifeDayOf(nowMs), purpose);
    return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))]!.replace('{name}', p.name);
  };
  /*
   * ★ **C2-59a：山下旧识专线**。名单内的三位（玄清子 / 周大眼 / 王掌柜）走自己的三场景池
   * （每池 6 × 5 = 30 条；认出道袍那一场按**当前职阶**分档）。
   * ⚠️ 名单外的熟人**一个都不变**：`reunionSceneFor` 返回 null ⇒ 落到下面既有的通用三档句。
   */
  const scene = reunionSceneFor(w, id, p, nowMs);
  if (scene) {
    const pool = lifeScenePoolOf(id, scene, sectRankOf(p) ?? 'registered');
    if (pool.length) return pick(pool, 'reunion-' + scene);
  }
  if ((p.quests.qiuxian ?? 0) >= 11 && !LIFE_SECT_NPCS.has(id) && !life.disciple?.[id]) {
    return pick(DISCIPLE_SEEN_LINES, 'reunion-disciple');
  }
  const met = life.metAt?.[id];
  if (met === undefined) return null;
  const gap = nowMs - met;
  if (gap < REUNION_MIN_MS) return null;
  const pool = gap >= REUNION_LONG_MS ? REUNION_LINES.long : gap >= REUNION_WEEK_MS ? REUNION_LINES.week : REUNION_LINES.days;
  return pick(pool, 'reunion');
}

/**
 * ★ **C2-59a：他这一次该走哪一场**（纯读；`null` = 没有专线，走通用三档句）。
 *
 * 判序（**顺序即优先级**，三条互斥；全部零新状态）：
 *   ① `disciple_seen`：入宗之后头一回见熟人（`life.disciple` 一生一次）——**对所有熟人生效**，名单只决定用哪个池；
 *   ② `old_times`：名单内的旧识 + 隔了 `REUNION_LONG_MS`（≥7 天）以上 —— 久别重逢，他提一件旧事；
 *   ③ `sect_ask`：名单内的旧识 + 已入宗 + 隔了 `REUNION_MIN_MS`（≥20 小时）以上 —— 问山上的近况 / 托你捎句话。
 *
 * ⚠️ 为什么不需要新账：②③ 都挂在**既有的 `metAt` 间隔**上 —— 这一次说完，`noteMet` 就把
 * `metAt` 推到当下，于是同一段间隔里不可能说两遍；`disciple` 本来就是一生一次的闭集账。
 */
/**
 * ★ **C2-59b：这一轮他说出口的那句，是不是「山下旧识专线」的台词**（纯读）。
 *
 * 有它才挂 `reunionVoice` 标记 ⇒ `presenter.polishKindOf` 放行到 `event_polish` 的
 * 个人子模板 `reunion_voice`（名单见 `data/reunion-voice.ts`，每人每现实日 2 次）。
 * 名单外的旧识**返回 `null`** —— 他们照旧走既有线（tier ≥ 2 的 `npc_dialogue`，tier ≤ 1 不润色）。
 */
export function reunionVoiceOf(w: WorldState, id: string, p: Player, nowMs: number): { scene: LifeScene } | null {
  const scene = reunionSceneFor(w, id, p, nowMs);
  if (!scene || !REUNION_LINE_NPCS.includes(id)) return null;
  return lifeScenePoolOf(id, scene).length ? { scene } : null;
}

export function reunionSceneFor(w: WorldState, id: string, p: Player, nowMs: number): LifeScene | null {
  if (!staticNpcDef(id) || !Number.isFinite(nowMs)) return null;
  if ((p.flags.talked[id] ?? 0) <= 1) return null;
  const life = p.flags.life ?? {};
  const inSect = (p.quests.qiuxian ?? 0) >= 11;
  if (inSect && !LIFE_SECT_NPCS.has(id) && !life.disciple?.[id]) return 'disciple_seen';
  if (!REUNION_LINE_NPCS.includes(id)) return null;
  const met = life.metAt?.[id];
  if (met === undefined) return null;
  const gap = nowMs - met;
  if (gap < REUNION_MIN_MS) return null;
  if (gap >= REUNION_LONG_MS) return 'old_times';
  return inSect ? 'sect_ask' : null;
}

/* ================= 三、持久化（闭集解析：库里的值不可信） ================= */

function intMap(raw: unknown, ok: (id: string, v: number) => boolean): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && ok(id, v)) out[id] = Math.floor(v);
  }
  return Object.keys(out).length ? out : undefined;
}

/** 世界侧 `npc_life` 键：只收认识的人、拍数夹在 [0, 段长] */
export function parseNpcLife(raw: unknown): WorldState['npcLife'] {
  let v: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw) return undefined;
    try { v = JSON.parse(raw); } catch { return undefined; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as { day?: unknown; beat?: unknown; layer?:unknown; ai?:unknown };
  if (typeof o.day !== 'number' || !Number.isInteger(o.day) || o.day < 0) return undefined;
  const beat = intMap(o.beat, (id, n) => Object.hasOwn(NPC_LIFE_ARCS,id) && n >= 0 && n <= NPC_LIFE_ARCS[id]!.length) ?? {};
  const ai=parseLifeAiLedger(o.ai,o.day);
  const layer=parseLifeLayer(o.layer,o.day,ai);
  return { day: o.day, beat, ...(layer?{layer}:{}), ...(layer&&ai?{ai}:{}) };
}

export function serializeNpcLife(st: WorldState['npcLife']): string {
  return st ? JSON.stringify({ day: st.day, beat: st.beat, ...(st.layer?{layer:st.layer}:{}), ...(st.ai?{ai:st.ai}:{}) }) : '';
}

/** 玩家侧 `flags.life`：只收静态 NPC 的 id；heard 夹在段长内、metAt 非负、disciple 只认 true */
export function parseLifeFlags(raw: unknown): Player['flags']['life'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as { heard?: unknown; metAt?: unknown; disciple?: unknown; woke?: unknown; disclosed?:unknown };
  const heard = intMap(o.heard, (id, n) => Object.hasOwn(NPC_LIFE_ARCS,id) && n >= 0 && n <= NPC_LIFE_ARCS[id]!.length);
  const metAt = intMap(o.metAt, (id, n) => !!staticNpcDef(id) && n >= 0);
  let disciple: Record<string, true> | undefined;
  if (o.disciple && typeof o.disciple === 'object' && !Array.isArray(o.disciple)) {
    for (const [id, v] of Object.entries(o.disciple as Record<string, unknown>)) {
      if (v === true && staticNpcDef(id)) (disciple ??= {})[id] = true;
    }
  }
  /* ★ T-193：今晚叫醒过谁（npcId → 世界日） */
  const woke = intMap(o.woke, (id, n) => !!staticNpcDef(id) && n >= 0);
  const out: NonNullable<Player['flags']['life']> = {};
  if(Array.isArray(o.disclosed)){
    const disclosed=[...new Set(o.disclosed.filter((x):x is string=>typeof x==='string'&&/^[a-z][a-z0-9_]*\/(?:[1-3]|[1-9]\d{3,6})\/(?:[1-4](?:\/close)?|history)$/.test(x)&&!!staticNpcDef(x.split('/')[0]!)))].slice(-1024);
    if(disclosed.length)out.disclosed=disclosed;
  }
  if (woke) out.woke = woke;
  if (heard) out.heard = heard;
  if (metAt) out.metAt = metAt;
  if (disciple) out.disciple = disciple;
  return Object.keys(out).length ? out : undefined;
}
