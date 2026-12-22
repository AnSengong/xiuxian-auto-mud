/**
 * CH3-SPAR-01 · 切磋名册（配置驱动，S-A：只限本宗同门与长老）。
 *
 * 一行 = 一位可被切磋的人：他的功法 / 法术清单（只用战斗内容表里已登记的招式 id，由测试对着 `battleContent()` 核对）。
 * 境界取自世界里这位 NPC 的实际修为（含机缘成长），不在这里写；第二宗只需加一个 sectId 键。
 * 没有登记的宗门，其弟子没有切磋对象（不虚构）。宗主不在名册里：他不下场。
 */
import type { SparLoadout } from '../ch3-spar.ts';

const L = (npcId: string, arts: string[], spells: string[]): SparLoadout => ({ npcId, arts, spells, treasures: [] });

/* 与 `SECTS` 一样是可登记表（每宗一行，行本身冻结）：第二宗只登记一行配置，测试配置的第二宗门也走同一入口（铁律 9） */
export const SPAR_ROSTER: Record<string, readonly SparLoadout[]> = ({
  qingyun: Object.freeze([
    L('hanzhao', ['art_edge', 'art_step'], []),
    L('duheng', ['art_edge'], ['spell_aegis']),
    L('wenshuyao', ['art_edge'], ['spell_firebolt']),
    L('fangshouyi', ['art_edge', 'art_vital'], []),
    L('yanlao', ['art_edge'], ['spell_firebolt']),
    L('kaohe_zhanglao', ['art_edge', 'art_vital'], ['spell_aegis']),
    L('chushuye', ['art_edge', 'art_vital'], ['spell_firebolt']),
    L('qiaoyuntang', ['art_edge', 'art_step'], ['spell_aegis'])
  ])
});
/** 面向任何入宗弟子的公共切磋对手（来访客人）：不属于任何一宗，所以不按宗门分账 */
export const SPAR_PUBLIC_ROSTER: readonly SparLoadout[] = Object.freeze([
  L('jiange_guest', ['art_edge', 'art_vital', 'art_step'], ['spell_aegis', 'spell_firebolt'])
]);
export const SPAR_MAX_ROUNDS = 20;
