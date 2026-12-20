/**
 * C2-63 愿望线的负面机械后果（AnSen 2026-10-09 批准启用）。
 * 不新增状态：只从已保存的选择序列（flags.chapter2.wishline）按数据表推出，纯读。
 *   · arena_barred   — 路线③「随他自己拿主意」⇒ 那位同门这届起不在你的小比名单里（通报已撤其资格）
 *   · finale_absent  — 做主③「随他去把七天熬完」⇒ 章末公开维护告示时，他不会来帮你
 */
import type { Player } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { WISHLINE_CONSEQUENCES, wishlineNodeDef, type WishlineConsequenceKind } from './data/wishline.ts';

/** 本人因愿望线选择而受此后果的同门 npcId（按本宗配置解析；解析不到 = 无） */
export function wishlineConsequenceNpcs(p: Player, cfg: SectConfig | undefined, kind: WishlineConsequenceKind): string[] {
  const link = cfg?.wishline, wl = p.flags.chapter2?.wishline;
  if (!link || !wl) return [];
  const out: string[] = [];
  for (const row of WISHLINE_CONSEQUENCES) {
    if (row.kind !== kind) continue;
    const node = wishlineNodeDef(row.key);
    const npcId = node && link[node.line];
    if (node && npcId && wl[node.line]?.[node.node - 1] === row.choice && !out.includes(npcId)) out.push(npcId);
  }
  return out;
}
