/**
 * ★ C2-48a 秘境首通的事迹来源（同 sect-seal-deed-source 的口径）。
 *
 * 通关那一刻（rules.settleGuardian 的唯一通关点）：通关者是本宗弟子、且本宗还没人首通这处秘境 ⇒
 * 给本人一条私有回执，证据挂在**这条事件对象**上（WeakMap；不序列化、不进事件 JSON / AI prompt / 润色）。
 * 运行时在同一事务里、落库拿到真实 id 后经 `materializeSectDeeds` 调 `materializeRealmDeeds` 记账：默认匿名、七世界日淡出、本人可留名。
 * 每宗每处秘境只记第一个人（过期记录留作去重，之后再通关不再记）。
 */
import type { GameEvent, Player, WorldState } from '../types.ts';
import { recordRealmDeed, realmFirstClearTaken } from '../deeds.ts';
import { sectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectRankOf } from '../sect-membership.ts';
import { markMetaChanged } from '../persistence-change.ts';
import type { RealmDef } from './types.ts';

interface RealmDeedEvidence { world: WorldState; sectId: string; realmKey: string; day: number; actorId: string }
const SOURCES = new WeakMap<GameEvent, RealmDeedEvidence>();
export const REALM_FIRST_CLEAR_RECEIPT = '你是本宗第一个走通{realm}的人。同门事迹默认匿名，可自行选择留名。';

/** 只在唯一通关点调用；不是弟子 / 本宗已有人首通 ⇒ 什么都不做 */
export function rememberRealmDeedSource(world: WorldState, p: Player, def: RealmDef, events: GameEvent[]): void {
  if (!sectRankOf(p)) return;
  const sectId = selectedSectId(p);
  if (!sectConfig(sectId) || realmFirstClearTaken(world.sectDeeds ?? [], sectId, def.key)) return;
  const event: GameEvent = { t: 'good', text: REALM_FIRST_CLEAR_RECEIPT.replace('{realm}', def.name), actor: p.id, audience: 'self', loc: p.loc, memo: true };
  SOURCES.set(event, Object.freeze({ world, sectId, realmKey: def.key, day: world.day, actorId: p.id }));
  events.push(event);
}

/** 提交事务里、落库拿到 id 之后调用；只认本批被标记过的原事件（复制 / 展示 / 错世界一律不认） */
export function materializeRealmDeeds(world: WorldState, events: readonly GameEvent[], ids: readonly number[]): number {
  if (events.length !== ids.length) throw Error('realm deed batch length mismatch');
  let added = 0;
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!, source = SOURCES.get(event);
    if (!source) continue;
    if (source.world !== world || event.presentation === true || event.t !== 'good' || event.actor !== source.actorId
      || event.audience !== 'self' || event.memo !== true) throw Error('invalid committed realm deed source');
    const result = recordRealmDeed(world.sectDeeds ?? [], { eventId: ids[i]!, worldDay: source.day, sectId: source.sectId,
      actorId: source.actorId, realmKey: source.realmKey }, world.day);
    if (!result.ok) throw Error('realm deed transaction rejected: ' + result.reason);
    if (result.added) { world.sectDeeds = result.ledger; markMetaChanged(world, 'sectDeeds'); added++; }
  }
  return added;
}
