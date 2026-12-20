/**
 * ★ T-179 / D-198：**NPC 也有机缘** —— 极少数人，因为一次机缘，修为往上走一层。
 *
 * AnSen 2026-10-01：「NPC 的修炼，变强。也不是全部的，需要有很低概率的，也得有机缘。」
 *
 * ```
 * 每个世界日一次（子时那一拍）→ 今天轮到缘期、名额没满的人掷一次（野外略高）→ 中了 ⇒ 一种机缘（闭集）
 *   → 修为 +1（落 `NpcState.realm`，既有列）→ 一条 world 级事实（会被提纯成传闻、进 NPC 知识）
 * ```
 *
 * 四条边界（每条都有定向断言）：
 *   ① **不掷 `Math.random`**：随机取 `lod.draw(世界种子, 'world-event', npcId, 世界日, 用途)` ——
 *      纯哈希，与别处的随机流彻底解耦，同一个世界同一天的结果永远一样（重启也一样）；
 *   ② **有因可查**（D-070「不做无因漂移」）：每一次变强都对应一条 world 事件（谁、哪种机缘、到了哪一层）；
 *   ③ **有顶**：凭机缘最多比出身高 `FORTUNE_MAX_GAIN` 层；全世界至多 `FORTUNE_MAX_HOLDERS` 人走上这条路；
 *      全世界一天至多一人；同一个人两次机缘至少隔 `FORTUNE_PERIOD` 个世界日（缘期，无新状态）；
 *   ④ **只是规则**：不调 LLM（铁律 8），不写关系 / 记忆 / 意图；李慕白与宗门里的人不在此列
 *      （前者有自己的因果线，后者的修为是职分的一部分）。
 *
 * 开关：`WorldState.npcFortune`（部署决定、不落库；`newWorld()` 不预置 ⇒ parity 探针路径是纯 no-op），
 * 装配层默认开（`NPC_FORTUNE=0` 关）。
 */
import type { GameEvent, TickState } from './types.ts';
import { NPCS, LOCATIONS } from './world-data.ts';
import { draw } from './lod.ts';
/* 名字 / 出身修为 / 当前修为一律经注册表解析（静态表的下标直读只许留在注册表里 —— 既有架构守卫） */
import { npcDefOf } from './npc-registry.ts';
import { markNpcChanged } from './persistence-change.ts';
/* ★ T-191：机缘自述账 */
import { recordFortuneTale } from './fortune-tale.ts';
import { configuredSectPeer, SECTS } from './data/sects.ts';
import { hasUniqueRealmOwner } from './npc-realm-baseline.ts';
import { npcRealmName } from './data/npc-realm-baselines.ts';

/** 在哪个时辰判（每个世界日恰好一拍） */
export const FORTUNE_HOUR = 0;
/**
 * **缘期**：每个人每 `FORTUNE_PERIOD` 个世界日才有一天「轮得到」（错开的天数由世界种子哈希定，因人而异）。
 * 于是同一个人两次机缘至少隔这么多天，且**无需任何新状态**（不加列、不记「上次是哪天」）。
 */
export const FORTUNE_PERIOD = 10;
/** 轮到的那一天，撞上机缘的概率：野外 / 山里，与镇上（折成每天约 0.6% / 0.2%） */
export const FORTUNE_CHANCE_WILD = 0.06;
export const FORTUNE_CHANCE_TOWN = 0.02;
/** 凭机缘最多比出身高几层 */
export const FORTUNE_MAX_GAIN = 2;
/**
 * 全世界至多几个人走得上这条路（AnSen：「不是全部的」）。已经走上的人还能再进一层（到顶为止），
 * 没走上的人在名额满了之后不再有机缘。
 */
export const FORTUNE_MAX_HOLDERS = 3;
/** 不在此列的人（自有因果线 / 修为是职分） */
export const FORTUNE_EXCLUDED: ReadonlySet<string> = new Set(['limubai', 'yinjie_dizi', 'kaohe_zhishi', 'kaohe_zhanglao']);

/** 机缘的种类（闭集）。`wildOnly` = 只在野外 / 山里撞得上 */
export const FORTUNE_KINDS = [
  { key: 'herb', wildOnly: true, text: '{name}在{loc}的草丛里撞见一株生着淡光的草，嚼了下去' },
  { key: 'stranger', wildOnly: false, text: '{name}前几日遇上一位过路的异人，得了几句指点' },
  { key: 'insight', wildOnly: false, text: '{name}夜里忽然坐起身，到天亮都没再躺下，像是想通了什么' }
] as const;
export type FortuneKind = (typeof FORTUNE_KINDS)[number]['key'];

function isWild(loc: string): boolean {
  const tag = LOCATIONS[loc]?.tag;
  return tag === '野' || tag === '山';
}


/**
 * 世界钟上每一拍调一次（`world-tick.worldTick` 的扩展位）。只有子时那一拍真的判。
 * 返回这一拍有没有人撞上机缘（给测试 / 统计用）。
 */
export function tickNpcFortune(state: TickState, events: GameEvent[]): string | null {
  const w = state.world;
  if (w.npcFortune !== true) return null;
  if (w.hour !== FORTUNE_HOUR) return null;

  /* 已经走上这条路的人（当前修为高过出身）—— 名额按它数 */
  const candidates = Object.keys(NPCS).filter(id => !FORTUNE_EXCLUDED.has(id));
  const eligible = candidates.filter(id => {
    const def = npcDefOf(w, id), policy = def?.realmBaseline?.growthPolicy;
    return hasUniqueRealmOwner(id, SECTS) && !configuredSectPeer(id) && (!policy || policy === 'fortune');
  });
  const grown = (id: string): boolean => { const d = npcDefOf(w, id); return !!d && d.realm > d.realm0; };
  const holders = new Set(candidates.filter(grown));
  // Removing future eligibility never refunds an already used world-wide slot.
  for (const tale of Object.values(w.fortuneTales ?? {})) holders.add(tale.npcId);
  for (const [id, adoption] of Object.entries(w.npcRealmBaselines ?? {})) if (adoption.fortuneHolder) holders.add(id);

  /* 固定顺序（静态表的键序）—— 「全世界一天至多一人」因此是确定的 */
  for (const id of eligible) {
    const st = w.npc[id];
    if (!st || st.departed) continue;
    const def = npcDefOf(w, id);
    if (!def) continue;
    const now = def.realm;                                  /* 运行时 `NpcState.realm` → 出身 `realm0`（注册表的取值链） */
    if (now - def.realm0 >= FORTUNE_MAX_GAIN) continue;
    if (!holders.has(id) && holders.size >= FORTUNE_MAX_HOLDERS) continue;
    /* 缘期：今天轮不轮得到他（不掷随机数的「随机」：错开天数是他自己的哈希） */
    const offset = Math.floor(draw(w, 'world-event', id, 0, 'fortune-offset') * FORTUNE_PERIOD);
    if ((w.day + offset) % FORTUNE_PERIOD !== 0) continue;

    const wild = isWild(st.loc);
    const gate = draw(w, 'world-event', id, w.day, 'fortune-gate');
    if (gate >= (wild ? FORTUNE_CHANCE_WILD : FORTUNE_CHANCE_TOWN)) continue;

    const pool = FORTUNE_KINDS.filter((k) => wild || !k.wildOnly);
    const kind = pool[Math.min(pool.length - 1, Math.floor(draw(w, 'world-event', id, w.day, 'fortune-kind') * pool.length))]!;

    st.realm = now + 1;
    markNpcChanged(w, id);                                 /* ★ PERF-P1：既有 realm 列随脏集落盘 */
    /* ★ T-191 / D-210：记一笔机缘自述账（规则事实：哪种 / 在哪 / 到第几层）—— 他以后会把这件事讲给来搭话的人 */
    recordFortuneTale(w, { npcId: id, realm: st.realm, kind: kind.key, loc: st.loc, day: w.day, tick: w.tick });
    const outcome = now === 0 ? '如今已踏进了炼气的门槛' : '如今修为又进了一层，已是' + npcRealmName(st.realm);
    events.push({
      t: 'epic',
      text: kind.text.replace('{name}', def.name).replace('{loc}', LOCATIONS[st.loc]?.name ?? '野地') + ' —— ' + outcome + '。',
      loc: st.loc,
      audience: 'world',
      npcId: id,
      knowledgeSource: 'world_daily'                       /* 世界日常事实：可成传闻、可进 NPC 知识 */
    });
    return id;
  }
  return null;
}
