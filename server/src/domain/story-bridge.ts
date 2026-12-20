/**
 * STORY-THREAD-B2：主线之桥的**个人账本**（规则层）。数据见 `data/story-bridges.ts`。
 *
 * 为什么不写进玩家知识（`mainline.grantPlayerKnowledge`）：玩家知识簿上限 24 条且"绝不驱逐旧知识"，
 * 每段主线都铺桥会把它挤满；桥线头是**独立私账**（沿第四章账本纪律：版本号、畸形即丢、白名单 id、容量上限）。
 *
 * 纪律：只记个人线头；不广播；不改任何数值/奖励；唯一写入口 `grantBridge`；读取口 `bridgeKnown`。
 * 产出方（奇遇结果、告示、世界事件……）自己决定何时调用，本模块不接任何入口。
 */
import type { Player } from './types.ts';
import { STORY_BRIDGES, type BridgeDef } from './data/story-bridges.ts';
import { revealPlace } from './map-cognition.ts';
import type { QuestGuidance } from './questline.ts';

export const BRIDGE_LEDGER_VERSION = 1;
export const MAX_BRIDGE_FACTS = 64;

export interface BridgeLedger { v: 1; facts: Record<string, { day: number; src: string; said?: 1 }> }

export const BRIDGE_REJECTIONS = ['unknown_bridge', 'not_live', 'source_not_allowed', 'bad_day', 'ledger_full'] as const;
export type BridgeRejection = (typeof BRIDGE_REJECTIONS)[number];

export interface BridgeGrant {
  ok: boolean;
  /** 本次是否新写入（重复 = ok 且 applied=false） */
  applied: boolean;
  rejected: BridgeRejection | null;
  /** 新写入时给玩家看的一行"下一步"（含补救指引）；其余为空串 */
  line: string;
}

let table: readonly BridgeDef[] = STORY_BRIDGES;
/** 测试注入点（沿 `configureChapter4` 做法）；不传 = 还原登记表。生产代码不调用。 */
export function configureBridgeTable(defs?: readonly BridgeDef[]): void { table = defs ?? STORY_BRIDGES; }
const defOf = (id: string): BridgeDef | undefined => table.find((b) => b.id === id);
const idOk = (k: string): boolean => /^bridge_[a-z0-9_]{1,48}$/.test(k) && defOf(k) !== undefined;

/** 库里的值不可信：只收登记过的 id、正整数日、≤60 字来源；超出容量丢弃（不驱逐已收的）。 */
export function parseBridgeLedger(raw: unknown): BridgeLedger {
  const out: BridgeLedger = { v: 1, facts: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  if (o['v'] !== BRIDGE_LEDGER_VERSION) return out;
  const f = o['facts'];
  if (!f || typeof f !== 'object' || Array.isArray(f)) return out;
  for (const k of Object.keys(f as object).sort()) {
    if (Object.keys(out.facts).length >= MAX_BRIDGE_FACTS) break;
    if (!idOk(k)) continue;
    const e = (f as Record<string, unknown>)[k];
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const day = (e as Record<string, unknown>)['day'], src = (e as Record<string, unknown>)['src'];
    if (typeof day !== 'number' || !Number.isSafeInteger(day) || day < 0) continue;
    if (typeof src !== 'string' || src.length === 0 || src.length > 60) continue;
    out.facts[k] = (e as Record<string, unknown>)['said'] === 1 ? { day, src, said: 1 } : { day, src };
  }
  return out;
}

export function bridgeLedgerOf(p: Player): BridgeLedger {
  return parseBridgeLedger((p.flags as { storyBridge?: unknown }).storyBridge);
}

export function bridgeKnown(p: Player, id: string): boolean {
  return Object.hasOwn(bridgeLedgerOf(p).facts, id);
}

/**
 * 唯一写入口。来源必须在该桥登记的 `sources` 里；只收 `live` 的桥；幂等（重复不覆盖第一次）。
 * 新写入时点亮提示地点（沿用 `quest` 成因，仍受境界/门禁约束，不是通行许可），并返回"下一步"一行。
 */
export function grantBridge(p: Player, id: string, source: string, day: number): BridgeGrant {
  const def = defOf(id);
  if (!def) return { ok: false, applied: false, rejected: 'unknown_bridge', line: '' };
  if (def.status !== 'live') return { ok: false, applied: false, rejected: 'not_live', line: '' };
  if (!def.sources.includes(source)) return { ok: false, applied: false, rejected: 'source_not_allowed', line: '' };
  if (!Number.isSafeInteger(day) || day < 0) return { ok: false, applied: false, rejected: 'bad_day', line: '' };
  const ledger = bridgeLedgerOf(p);
  if (Object.hasOwn(ledger.facts, id)) return { ok: true, applied: false, rejected: null, line: '' };
  if (Object.keys(ledger.facts).length >= MAX_BRIDGE_FACTS) return { ok: false, applied: false, rejected: 'ledger_full', line: '' };
  ledger.facts[id] = { day, src: source };
  (p.flags as { storyBridge?: unknown }).storyBridge = ledger;
  revealPlace(p, def.hint.go, 'quest');
  return { ok: true, applied: true, rejected: null, line: '【线头】' + def.hint.text + '（' + def.hint.fallback + '）' };
}

/**
 * NPC 认得线头：玩家持有一条 live 桥、提示点名的就是这位 NPC、且他还没对这名玩家说过 ⇒ 返回他那一句。
 * 纯读；"说过了"由调用方在真正出口后用 `markBridgeSaid` 记（被拒绝/岔开的那一轮不记，下次再说）。
 */
export function bridgeReplyFor(p: Player, npcId: string): { id: string; line: string } | null {
  const ledger = bridgeLedgerOf(p);
  for (const d of table) {
    if (d.status !== 'live' || !d.reply || d.hint.npcId !== npcId) continue;
    if (!d.consumers.includes('npc:' + npcId + ':recognize')) continue;
    const e = ledger.facts[d.id];
    if (e && e.said !== 1) return { id: d.id, line: d.reply };
  }
  return null;
}

export function markBridgeSaid(p: Player, id: string): void {
  const ledger = bridgeLedgerOf(p);
  const e = ledger.facts[id];
  if (!e || e.said === 1) return;
  ledger.facts[id] = { ...e, said: 1 };
  (p.flags as { storyBridge?: unknown }).storyBridge = ledger;
}

/**
 * 任务页/手记的"下一步"：玩家持有 live 线头、而点名的人还没对他说过 ⇒ 每条一项引导（点名人物 + 前往 + 补救一句）。
 * 点名的人说完（`said`）即消失；纯读，按登记表顺序，不改玩家状态。
 */
export function bridgeGuidanceOf(p: Player): QuestGuidance[] {
  const ledger = bridgeLedgerOf(p);
  const out: QuestGuidance[] = [];
  for (const d of table) {
    if (d.status !== 'live') continue;
    const e = ledger.facts[d.id];
    if (!e || e.said === 1) continue;
    out.push({
      line: 'bridge:' + d.id, title: '线头', stage: 0, stageTitle: '待查证',
      hint: d.hint.text + '（' + d.hint.fallback + '）',
      go: d.hint.go, target: { go: d.hint.go, npcId: d.hint.npcId }
    });
  }
  return out;
}

/**
 * 委托前言的一句"顺路"提示：委托的目标地点恰好就是某条已持有、点名人还没说过的线头要去的地方 ⇒ 提醒一句。
 * 只在本人持有线头时才有；纯读，不改任何委托条件与奖励，没有命中返回空串。
 */
export function bridgeCommissionNote(p: Player, location: string): string {
  const ledger = bridgeLedgerOf(p);
  for (const d of table) {
    if (d.status !== 'live' || d.hint.go !== location) continue;
    const e = ledger.facts[d.id];
    if (!e || e.said === 1) continue;
    const first = d.hint.text.split('。')[0] ?? d.hint.text;
    return '你手里还压着一条线头（' + first + '），办完这趟顺便问一句。';
  }
  return '';
}
