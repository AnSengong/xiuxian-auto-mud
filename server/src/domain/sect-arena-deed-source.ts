/**
 * ★ C2-64 外门小比夺魁的事迹来源（同 sect-seal-deed-source / secret-realm/deed-source 的口径）。
 *
 * 唯一判定点：本届名单全胜（夺魁）的那一场结算里（`actions/fight.ts` 的 settleArena）。
 * 给本人一条私有回执，证据挂在**这条事件对象**上（WeakMap；不序列化、不进事件 JSON / AI prompt / 润色）。
 * 运行时在同一事务里、落库拿到真实 id 后经 `materializeSectDeeds` 调 `materializeArenaDeeds` 记账：
 * 默认匿名、七世界日淡出、本人可留名。每宗每人每届只记一条（过期记录留作去重）。
 */
import type { GameEvent, Player, WorldState } from './types.ts';
import { arenaChampionTaken, recordArenaDeed } from './deeds.ts';
import { sectConfig } from './data/sects.ts';
import { selectedSectId } from './sect-account.ts';
import { sectRankOf } from './sect-membership.ts';
import { markMetaChanged } from './persistence-change.ts';

interface ArenaDeedEvidence { world: WorldState; sectId: string; round: number; day: number; actorId: string }
const SOURCES = new WeakMap<GameEvent, ArenaDeedEvidence>();
export const ARENA_CHAMPION_RECEIPT = '你是本届外门小比的头名。同门事迹默认匿名，可自行选择留名。';

/** 只在夺魁结算点调用；不是外门弟子 / 本届已记过 ⇒ 什么都不做 */
export function rememberArenaDeedSource(world: WorldState, p: Player, round: number, events: GameEvent[]): void {
  if (sectRankOf(p) !== 'outer') return;
  const sectId = selectedSectId(p);
  if (!sectConfig(sectId) || arenaChampionTaken(world.sectDeeds ?? [], sectId, p.id, round)) return;
  const event: GameEvent = { t: 'good', text: ARENA_CHAMPION_RECEIPT, actor: p.id, audience: 'self', loc: p.loc, memo: true };
  SOURCES.set(event, Object.freeze({ world, sectId, round, day: world.day, actorId: p.id }));
  events.push(event);
}

/** 提交事务里、落库拿到 id 之后调用；只认本批被标记过的原事件（复制 / 展示 / 错世界一律不认） */
export function materializeArenaDeeds(world: WorldState, events: readonly GameEvent[], ids: readonly number[]): number {
  if (events.length !== ids.length) throw Error('arena deed batch length mismatch');
  let added = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!, source = SOURCES.get(event);
    if (!source) continue;
    if (source.world !== world || event.presentation === true || event.t !== 'good' || event.actor !== source.actorId
      || event.audience !== 'self' || event.memo !== true) throw Error('invalid committed arena deed source');
    const result = recordArenaDeed(world.sectDeeds ?? [], { eventId: ids[i]!, worldDay: source.day, sectId: source.sectId,
      actorId: source.actorId, arenaRound: source.round }, world.day);
    if (!result.ok) throw Error('arena deed transaction rejected: ' + result.reason);
    if (result.added) { world.sectDeeds = result.ledger; markMetaChanged(world, 'sectDeeds'); added++; }
  }
  return added;
}
