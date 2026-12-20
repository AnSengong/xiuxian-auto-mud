import { isPeerQuest } from './sect-peer-lock.ts';
/**
 * ★ **T-189 / D-302：未了之事** —— 「他托过你、你还没办完」见面会提；办完了也会提一句。
 *
 * ## 真相源（审计结论，详见 D-302）
 *
 * | 来源 | 算不算「托付」 | 发布者 | 没办完 | 办完了 |
 * |---|---|---|---|---|
 * | 动态委托 `p.flags.questLog`（`quest-proposal`） | ✅ 玩家**应下**之后才算（`acceptedTick`） | `issuerNpcId` | `questStateOf === 'active'` | `settledTick`（结算扫描唯一落账） |
 * | 固定支线 `p.quests[line]`（`questline` 注册表 · `data/sidequests`） | ✅ 只认 `ENTRUSTED_LINE_SUBJECTS` 登记的线 | 第 1 级 `mention.npcId` | `1 ≤ 已达阶段 < 末级` | 末级在他跟前交付（交付那一幕就是他的话）⇒ 不另提 |
 * | 世界机会 `world.questOpportunities`（`quest-opportunity`） | ❌ 世界级信号，不属于任何玩家、没人托过谁 | — | — | — |
 * | 主线 / 新手线 / 宗门开篇线 | ❌ 是你自己的路，不是某个人托的事 | — | — | — |
 *
 * 三条纪律：
 *   ① **只读投影**：本模块不写 `p.quests` / `p.flags.questLog` / 任何世界状态（定向断言 + 源码守卫）；
 *      不新建承诺账 —— 唯一的账是下面「这件事今天提过了」的**展示账**（内存，与 T-130 提及账同一纪律）；
 *   ② **每 NPC ≤2 条**（`UNFINISHED_MAX_PER_NPC`；T-190 的 AI 视图上限同口径）；
 *   ③ **零 AI**：台词来自 `data/unfinished-matters.ts` 的模板池，按哈希选句、不掷随机数。
 */
import type { Player, PlayerQuest, QuestObjective, WorldState } from './types.ts';
import { guidanceOf, lineOf } from './questline.ts';
import { isObjectiveSatisfied, questStateOf } from './quest-proposal.ts';
import { displayNameOf } from './acquaintance.ts';
import { hashSeed, pickAt, worldSeedOf } from './store.ts';
import { TICKS_PER_DAY } from './npc-memory.ts';
import { BEASTS, LOCATIONS } from './world-data.ts';
import { incidentKindOf } from './incident.ts';
import { INCIDENTS } from './data/incidents.ts';
import {
  ENTRUSTED_LINE_SUBJECTS, SUBJECT_JOINER, UNFINISHED_DONE_LINES, UNFINISHED_OPEN_LINES
} from './data/unfinished-matters.ts';

/** 每位 NPC 至多投影几件（设计稿 §④ / §⑤-3） */
export const UNFINISHED_MAX_PER_NPC = 2;
/** 办完之后多久内他还会念一句好（3 个世界日；过了就淡了，不再提） */
export const DONE_WINDOW_TICKS = 3 * TICKS_PER_DAY;

export type UnfinishedStatus = 'open' | 'done' | 'declined' | 'abandoned' | 'lapsed';

export interface UnfinishedMatter {
  /** 这件事的稳定键（`line:<线>` / `quest:<委托 id>`） */
  key: string;
  source: 'line' | 'quest';
  status: UnfinishedStatus;
  /** 他口中的名目（以「的事」收尾） */
  subject: string;
}

/* ================= 名目（全部来自静态表 / 结构化字段，不读任何自由文本） ================= */

function locName(id: string | undefined): string | null {
  return id && LOCATIONS[id] ? LOCATIONS[id]!.name : null;
}

function beastName(o: QuestObjective): string | null {
  const kind = o.incidentId ? incidentKindOf(o.incidentId) : null;
  if (kind) return INCIDENTS[kind].beast.name;
  return BEASTS.find((b) => b.key === o.targetId)?.name ?? null;
}

/** 一条目标的名目。⚠️ 不用委托的 `premise` / `motivation`（可能是 AI 写的文本） */
function objectiveSubjectOf(w: WorldState, p: Player, o: QuestObjective | undefined): string {
  if (!o) return '那件事';
  switch (o.kind) {
    case 'talk': return o.targetId ? '给' + displayNameOf(w, p, o.targetId) + '捎话的事' : '捎话的事';
    case 'go': { const n = locName(o.locId); return n ? '去' + n + '走一趟的事' : '跑那一趟的事'; }
    case 'observe': { const n = locName(o.locId); return n ? '去' + n + '留意动静的事' : '留意动静的事'; }
    case 'get': return o.targetId ? '寻' + o.targetId + '的事' : '寻东西的事';
    case 'discover': return '打听那桩旧事的事';
    case 'defeat': { const n = beastName(o); return n ? '除掉' + n + '的事' : '除害的事'; }
    default: return '那件事';
  }
}

function questSubjectOf(w: WorldState, p: Player, q: PlayerQuest, open: boolean): string {
  const objs = Array.isArray(q.objectives) ? q.objectives : [];
  const pending = open ? objs.find((o) => !isObjectiveSatisfied(p, o)) : undefined;
  return objectiveSubjectOf(w, p, pending ?? objs[0]);
}

/* ================= 投影（纯读） ================= */

/** 一条登记过的固定支线的发布者（第 1 级 `mention.npcId`；与选择卡同一口径） */
export function lineIssuerOf(line: string): string | null {
  return lineOf(line)?.stages.find((s) => s.stage === 1)?.mention?.npcId ?? null;
}

/**
 * ★ **这位 NPC 托过这名玩家、此刻值得提的事**（纯读；至多 `UNFINISHED_MAX_PER_NPC` 件）。
 *
 * 顺序：没办完的在前（固定支线按线表顺序 → 动态委托按应下先后），办完的在后（最近办完的先）。
 * 不读、不写任何「提过没有」的账 —— 那是 `unfinishedLineFor` 的事。
 */
export function unfinishedMattersOf(w: WorldState, p: Player, npcId: string): UnfinishedMatter[] {
  const open: UnfinishedMatter[] = [];
  const done: Array<UnfinishedMatter & { at: number }> = [];

  /* 固定支线「应下了、还没走完」= `guidanceOf` 里还挂着它（支线 0 级不出、走完不出）——
     与手记顶部「未完事项」（UX-CH1-B2 `ch1AffairsOf`）读的是同一份 guidance，键也同形（`line:<线>`），不另判一遍。 */
  for (const g of guidanceOf(p)) {
    const subject = ENTRUSTED_LINE_SUBJECTS[g.line];
    if (!subject || lineIssuerOf(g.line) !== npcId) continue;
    open.push({ key: 'line:' + g.line, source: 'line', status: 'open', subject });
  }

  const log = p.flags?.questLog;
  if (Array.isArray(log)) {
    const tick = typeof w.tick === 'number' && Number.isFinite(w.tick) ? w.tick : 0;
    const mine = log.filter((q) => q && q.issuerNpcId === npcId && (q.acceptedTick !== undefined || isPeerQuest(q)))
      .slice().sort((a, b) => (a.acceptedTick! - b.acceptedTick!) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const q of mine) {
      if(isPeerQuest(q) && q.settledTick===undefined){
        const byDeadline=q.acceptedTick!==undefined && q.closedTick===undefined && q.expiresAt!==undefined && q.expiresAt<=tick
          && (q.expiredTick===undefined || q.expiresAt<=q.expiredTick);
        const terminal=q.terminalReason ?? (byDeadline?'lapsed':undefined);
        const at=q.closedTick ?? q.expiredTick ?? q.expiresAt;
        if(terminal && at!==undefined && tick>=at && tick-at<DONE_WINDOW_TICKS){
          done.push({key:'quest:'+q.id,source:'quest',status:terminal,subject:questSubjectOf(w,p,q,false),at});continue;
        }
      }
      if (q.settledTick !== undefined) {
        if (tick >= q.settledTick && tick - q.settledTick < DONE_WINDOW_TICKS) {
          done.push({ key: 'quest:' + q.id, source: 'quest', status: 'done', subject: questSubjectOf(w, p, q, false), at: q.settledTick });
        }
        continue;
      }
      if (questStateOf(w, p, q) === 'active') {
        open.push({ key: 'quest:' + q.id, source: 'quest', status: 'open', subject: questSubjectOf(w, p, q, true) });
      }
    }
  }
  done.sort((a, b) => (b.at - a.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return [...open, ...done.map(({ at: _at, ...m }) => m)].slice(0, UNFINISHED_MAX_PER_NPC);
}

/* ================= 展示账（内存，零 schema；与 T-130 提及账同一纪律） ================= */

/**
 * 「这件事对这名玩家提过了」的展示账：没办完的 ⇒ 记世界日（同一世界日只提一次）；
 * 办完的 ⇒ 记一次就不再提。`WeakMap` 按世界对象隔离 ⇒ 换世界 / 重置自然清零，零存档字节。
 * 代价如实登记（D-302）：重启后当天的那一次 / 窗口内的那一声谢可能再说一遍（与 D-153 §3 同一取舍）。
 */
const SAID = new WeakMap<WorldState, Map<string, number>>();

function ledgerKey(p: Player, npcId: string, m: UnfinishedMatter): string {
  return p.id + '|' + npcId + '|' + m.status + '|' + m.key;
}

function dayOf(w: WorldState): number {
  return typeof w.day === 'number' && Number.isFinite(w.day) ? w.day : 0;
}

function alreadySaid(w: WorldState, p: Player, npcId: string, m: UnfinishedMatter): boolean {
  const v = SAID.get(w)?.get(ledgerKey(p, npcId, m));
  if (v === undefined) return false;
  return m.status === 'done' ? true : v === dayOf(w);
}

export interface UnfinishedLine {
  /** 他说的那一句（带引号，与日常台词同形） */
  line: string;
  /** 这一句覆盖了哪几件（说出口之后交给 `markUnfinishedSaid` 记账） */
  matters: UnfinishedMatter[];
}

/**
 * ★ **这一轮他该说的那句未了之事**（读展示账，不写；没有 ⇒ `null`）。
 * 没办完的优先（至多两件合一句）；都提过了才轮到办完的那一声谢。
 */
export function unfinishedLineFor(w: WorldState, p: Player, npcId: string): UnfinishedLine | null {
  const fresh = unfinishedMattersOf(w, p, npcId).filter((m) => !alreadySaid(w, p, npcId, m) &&
    !p.flags.questLog?.some(q=>m.key==='quest:'+q.id && isPeerQuest(q)));
  const open = fresh.filter((m) => m.status === 'open');
  const pick = open.length ? open : fresh.filter((m) => m.status === 'done');
  if (!pick.length) return null;
  const pool = pick[0]!.status === 'open' ? UNFINISHED_OPEN_LINES : UNFINISHED_DONE_LINES;
  const r = (hashSeed(worldSeedOf(w), 'unfinished', p.id, npcId, pick.map((m) => m.key).join(','), dayOf(w)) >>> 0) / 0x100000000;
  const subject = pick.map((m) => m.subject).join(SUBJECT_JOINER);
  return { line: pickAt(pool, r).replace('{事}', subject), matters: pick };
}

/** 真说出口了才记（被更具体的话顶替 / 他岔开 / 婉拒 ⇒ 不记，改天再提） */
export function markUnfinishedSaid(w: WorldState, p: Player, npcId: string, said: UnfinishedLine): void {
  let m = SAID.get(w);
  if (!m) { m = new Map(); SAID.set(w, m); }
  for (const x of said.matters) m.set(ledgerKey(p, npcId, x), dayOf(w));
}
