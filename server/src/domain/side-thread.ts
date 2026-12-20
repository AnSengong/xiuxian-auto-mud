/**
 * STORY-THREAD-B7：支线的**个人账本**与取句规则（数据见 `data/side-threads.ts`）。
 *
 * 独立私账 `flags.sideThread`（沿 `story-bridge` 的纪律：版本号、畸形即丢、只收登记过的 id、容量有界）。
 * 纯读函数 `threadReplyFor`／`threadGuidanceOf`；唯一写入口 `advanceThread`，由 `talk` 在 NPC 真正开口之后调用。
 */
import type { Player, WorldState } from './types.ts';
import { SIDE_THREADS, sideThreadById, type SideThreadDef, type ThreadBeat, type ThreadCond } from './data/side-threads.ts';
import { bridgeKnown, bridgeLedgerOf } from './story-bridge.ts';
import { relationOf } from './relations.ts';
import { NIGHT_HOURS } from './social.ts';
import { playerStage } from './cultivation/player-stage.ts';
import type { QuestGuidance } from './questline.ts';

export interface ThreadEntry { n: 1 | 2 | 3; day: number; echo?: 1 }
export interface ThreadLedger { v: 1; t: Record<string, ThreadEntry> }

export function parseThreadLedger(raw: unknown): ThreadLedger {
  const out: ThreadLedger = { v: 1, t: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  if (o['v'] !== 1) return out;
  const t = o['t'];
  if (!t || typeof t !== 'object' || Array.isArray(t)) return out;
  for (const id of Object.keys(t as object).sort()) {
    if (!sideThreadById(id)) continue;
    const e = (t as Record<string, unknown>)[id];
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const n = (e as Record<string, unknown>)['n'], day = (e as Record<string, unknown>)['day'], echo = (e as Record<string, unknown>)['echo'];
    if (n !== 1 && n !== 2 && n !== 3) continue;
    if (typeof day !== 'number' || !Number.isSafeInteger(day) || day < 0) continue;
    out.t[id] = echo === 1 && n === 3 ? { n, day, echo: 1 } : { n, day };
  }
  return out;
}

export function threadLedgerOf(p: Player): ThreadLedger {
  return parseThreadLedger((p.flags as { sideThread?: unknown }).sideThread);
}

function condMet(c: ThreadCond, w: WorldState, p: Player): boolean {
  if (c.caseReported && !p.flags.chapter1?.caseReported) return false;
  if (c.caseSettled && !(p.flags.chapter1?.caseDeep === true || (p.quests['qiuxian'] ?? 0) >= 6)) return false;
  if (c.night && !NIGHT_HOURS.includes(w.hour)) return false;
  if (c.chapter2Min !== undefined && (p.quests['ch2'] ?? 0) < c.chapter2Min) return false;
  if (c.bridge && !bridgeKnown(p, c.bridge)) return false;
  if (c.bridgeSaid && bridgeLedgerOf(p).facts[c.bridgeSaid]?.said !== 1) return false;
  if (c.stage) {
    if (!p.cultivation) return false;
    if (playerStage(p).realmId !== c.stage) return false;
  }
  if (c.relationMin) {
    const st = w.npc[c.relationMin.npcId];
    if (!st || relationOf(st, p.id).score < c.relationMin.score) return false;
  }
  return true;
}

export interface ThreadReply { id: string; line: string; kind: 'open' | 'beat' | 'echo' }

/** 这位 NPC 此刻是否该开口讲某条支线的下一拍（纯读；没有 ⇒ null） */
export function threadReplyFor(w: WorldState, p: Player, npcId: string): ThreadReply | null {
  const ledger = threadLedgerOf(p);
  for (const d of SIDE_THREADS) {
    const e = ledger.t[d.id];
    if (!e) {
      if (d.beats[0].npcId === npcId && condMet(d.cond, w, p)) return { id: d.id, line: d.beats[0].line, kind: 'open' };
      continue;
    }
    if (w.day <= e.day) continue;                       /* 隔日再讲：一轮一事 */
    if (e.n < 3) {
      const b = (d.beats as readonly ThreadBeat[])[e.n]!;
      if (b.npcId === npcId) return { id: d.id, line: b.line, kind: 'beat' };
    } else if (!e.echo && d.echo.npcId === npcId) {
      return { id: d.id, line: d.echo.line, kind: 'echo' };
    }
  }
  return null;
}

/** NPC 真的开口之后记账（开启 = 第 1 拍；回响记 echo） */
export function advanceThread(p: Player, w: WorldState, reply: ThreadReply): void {
  const ledger = threadLedgerOf(p);
  const e = ledger.t[reply.id];
  if (reply.kind === 'open') ledger.t[reply.id] = { n: 1, day: w.day };
  else if (reply.kind === 'beat' && e && e.n < 3) ledger.t[reply.id] = { n: (e.n + 1) as 2 | 3, day: w.day };
  else if (reply.kind === 'echo' && e && e.n === 3) ledger.t[reply.id] = { n: 3, day: e.day, echo: 1 };
  else return;
  (p.flags as { sideThread?: unknown }).sideThread = ledger;
}

/** 任务页"下一步"：已开启、未完结的支线 ⇒ 一项（点名下一位 + 前往 + 补救一句） */
export function threadGuidanceOf(w: WorldState, p: Player): QuestGuidance[] {
  const ledger = threadLedgerOf(p);
  const out: QuestGuidance[] = [];
  for (const d of SIDE_THREADS) {
    const e = ledger.t[d.id];
    if (!e || e.n >= 3) continue;
    const beats = d.beats as readonly ThreadBeat[];
    const prev = beats[e.n - 1]!, next = beats[e.n]!;
    const loc = w.npc[next.npcId]?.loc;
    out.push({
      line: 'thread:' + d.id, title: '支线 · ' + d.title, stage: e.n, stageTitle: e.n === 1 ? '第二拍' : '第三拍',
      hint: prev.pointer + (prev.fallback ? '（' + prev.fallback + '）' : ''),
      ...(loc ? { go: loc, target: { go: loc, npcId: next.npcId } } : { target: { npcId: next.npcId } })
    });
  }
  return out;
}

export type { SideThreadDef };
