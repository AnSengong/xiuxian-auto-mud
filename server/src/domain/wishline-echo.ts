/**
 * ★ C2-63 愿望线的**回响读取**（轻量、只读）——「同门下次见面会提到你上次的选择」。
 *
 * 为什么要单独一个文件：`sect-peer-display.peerResultLine` 要读它，而它只需
 * 「玩家存档 + 本宗配置 + 内容表」三样 —— 与 `domain/wishline.ts`（引 mainline / chapter1 等）
 * 分开，`sect-peer-display` 才不会因为这一句回响拖进一整串重依赖。
 *
 * 口径与委托回响（`peer_result:` 键）完全一致：**同一个世界日只说一次**，账在
 * `flags.peerResultSaid`（同一个容器、同一套游标），说出口才由 `markPeerResultSaid` 记账。
 */
import type { Player, WorldState } from './types.ts';
import { WISHLINE_NODES } from './data/wishline.ts';
import { playerSectConfig } from './sect-economy.ts';

export interface WishlineEcho {
  /** 他下次见面要说的那句（模板句；AI 措辞另批） */
  line: string;
  /** 展示账的键（`wishline_result:<line>:<node>:<choice>`） */
  key: string;
}

/** 这名同门（某线绑定人）最近一次「还没说出口」的愿望线选择；没有 ⇒ null */
export function wishlineEchoFor(w: WorldState, p: Player, npcId: string): WishlineEcho | null {
  const link = playerSectConfig(p)?.wishline;
  if (!link) return null;
  const line = (['guard', 'see', 'path'] as const).find((k) => link[k] === npcId);
  if (!line) return null;
  const arr = p.flags.chapter2?.wishline?.[line];
  if (!arr?.length) return null;
  const value = arr[arr.length - 1]!;
  const nodes = WISHLINE_NODES.filter((n) => n.line === line).slice().sort((a, b) => a.node - b.node);
  const node = nodes[arr.length - 1];
  const choice = node?.choices[value - 1];
  if (!node || !choice) return null;
  const key = `wishline_result:${line}:${node.node}:${value}`;
  if ((p.flags.peerResultSaid?.[key] ?? 0) >= w.day) return null;
  return { line: choice.echo, key };
}
