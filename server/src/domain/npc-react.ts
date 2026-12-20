/**
 * ★ **T-125：NPC 见你进门时的反应 —— 规则**（台词在 `data/npc-react.ts`）。
 *
 * 用户 2026-09-27："NPC 基本没有活人味" —— 他们只在被搭话时才开口，你进门、带着伤回来、深夜敲门都没有反应。
 *
 * ```
 * move 进了一个地点 ⇒ 在场、认得你的 NPC 里挑一位（熟人 > 面熟 > 提防你）
 *   · 你伤得重（气血 < 四成）        ⇒ 他问一句伤（提防你的人除外）
 *   · 夜里（亥子丑寅）               ⇒ 他说一句夜深
 *   · 否则熟人 ⇒ 热络的招呼；面熟 ⇒ 平常的招呼；提防你 ⇒ 一个冷脸（白描，不开口）
 * ```
 *
 * ## 五条边界（都有定向断言）
 *
 * 1. **只对认得你的人**：生人不会冲你打招呼（`familiarityOf` 为 stranger 的一律不反应）。
 * 2. **不刷屏**：一次进门至多一位；同一位对同一名玩家**一个世界日（12 刻）至多一次**。
 *    冷却账住内存、按世界隔离（与 M8 社交会话同一手法）⇒ 零 schema、零存档字节；重启后清零（如实登记）。
 * 3. **不碰 `Math.random`**：挑人、挑句都用世界种子哈希 ⇒ 既有随机流不变。
 * 4. **不写世界事实**：只说招呼与眼前看得见的事，走**展示通道**（不占事件号、不进传闻 / 知识 / 关系）。
 * 5. **脚本人物不插嘴**：李慕白（核心因果线）与考核长老（问心 / 入宗脚本）不做这种反应。
 */
import type { GameEvent, Player, WorldState } from './types.ts';
import { npcDefsAt } from './npc-registry.ts';
import { configuredSectPeer } from './data/sects.ts';
import { ownsSectProactive } from './sect-proactive.ts';
import { relationOf } from './relations.ts';
import { dutyOf, familiarityOf } from './social.ts';
import { hashSeed, pickAt, worldSeedOf } from './store.ts';
import { REACTION_AWAY, REACTION_LINES, REACTION_WARY, type ReactionKind } from './data/npc-react.ts';

/** 同一位对同一名玩家，隔多少刻才会再反应一次（12 刻 = 一个世界日） */
export const REACTION_COOLDOWN_TICKS = 12;
/** 气血低于上限的这个比例 ⇒ "看得出你伤得不轻" */
export const REACTION_HURT_RATIO = 0.4;
/** 不做这种反应的脚本人物 */
export const REACTION_EXCLUDED: ReadonlySet<string> = new Set(['limubai', 'kaohe_zhanglao']);
/** 冷却账上界（超出按"最久未动"淘汰） */
const MAX_LEDGER = 2048;

const LEDGER = new WeakMap<WorldState, Map<string, number>>();
function ledgerOf(w: WorldState): Map<string, number> {
  let m = LEDGER.get(w);
  if (!m) { m = new Map(); LEDGER.set(w, m); }
  return m;
}

function draw(w: WorldState, ...salt: Array<string | number>): number {
  return (hashSeed(worldSeedOf(w), 'npc-react', ...salt) >>> 0) / 0x100000000;
}

const RANK: Record<string, number> = { friend: 0, acquaintance: 1, wary: 2 };

/**
 * 进门时的反应（没有 ⇒ `null`）。**只读世界**；唯一的写是内存冷却账。
 * 调用方（`move.ts`）把返回的事件推进本批 —— 它是展示事件。
 */
export function arrivalReactionOf(world: WorldState, p: Player, loc: string): GameEvent | null {
  const tick = typeof world.tick === 'number' ? world.tick : 0;
  const ledger = ledgerOf(world);
  /* ★ T-128：`workplace` = 他本职所在（`home ?? loc`）；流动的人（`roam`）没有固定本职地点 ⇒ `null` */
  const cands: Array<{ id: string; name: string; fam: 'friend' | 'acquaintance' | 'wary'; tie: number; workplace: string | null }> = [];
  for (const def of npcDefsAt(world, loc)) {
    if (REACTION_EXCLUDED.has(def.id) || configuredSectPeer(def.id) || ownsSectProactive(world,p,def.id)) continue;
    const st = world.npc[def.id];
    if (!st) continue;
    const fam = familiarityOf(relationOf(st, p.id));
    if (fam === 'stranger') continue;
    const last = ledger.get(p.id + '|' + def.id);
    if (typeof last === 'number' && tick >= last && tick - last < REACTION_COOLDOWN_TICKS) continue;
    cands.push({ id: def.id, name: def.name, fam, tie: draw(world, p.id, def.id, tick, 'pick'), workplace: def.roam === true ? null : (def.home ?? def.loc) });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => (RANK[a.fam]! - RANK[b.fam]!) || (a.tie - b.tie) || (a.id < b.id ? -1 : 1));
  const who = cands[0]!;

  const key = p.id + '|' + who.id;
  ledger.delete(key);
  ledger.set(key, tick);
  while (ledger.size > MAX_LEDGER) {
    const oldest = ledger.keys().next();
    if (oldest.done) break;
    ledger.delete(oldest.value);
  }

  const r = draw(world, p.id, who.id, tick, 'line');
  if (who.fam === 'wary') {
    return {
      t: 'sys', text: pickAt(REACTION_WARY, r).replace(/\{name\}/g, who.name),
      loc, actor: p.id, audience: 'self', npcId: who.id, presentation: true
    };
  }
  const duty = dutyOf(world, who.id);
  const kind: ReactionKind = p.hp < p.hpMax * REACTION_HURT_RATIO ? 'hurt'
    : duty.night ? 'night'
      : who.fam === 'friend' ? 'warm' : 'greet';
  /* ★ T-128：人不在本职的地方 ⇒ 招呼 / 热络换成不带地点的那一组 */
  const away = who.workplace !== null && who.workplace !== loc && (kind === 'greet' || kind === 'warm');
  const lines = away ? REACTION_AWAY[kind as 'greet' | 'warm'] : REACTION_LINES[duty.role][kind];
  return {
    t: 'say', text: '⟨' + who.name + '⟩ ' + pickAt(lines, r),
    loc, speaker: who.name, npcId: who.id, audience: 'scene', presentation: true,
    arrivalGreetingFor: p.id
  };
}

/** 测试口：清掉某个世界的冷却账 */
export function clearArrivalReactionsForTest(world: WorldState): void {
  LEDGER.delete(world);
}
