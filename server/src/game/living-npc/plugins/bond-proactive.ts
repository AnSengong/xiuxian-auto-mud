/**
 * 业务层插件 1：挚交与宿敌主动因果（bond_proactive）
 *
 * 将「生死之交 / 故人知己 / 结怨对手 / 宿敌死对头」从静态账本变成真实会主动发生的世界因果：
 * 1. **挚交静修来访**：玩家打坐/修炼/歇息后，若有活跃清醒的故人知己/生死之交（score >= 10），
 *    在冷却满足（同故人每 3 世界日 1 次、同玩家每日至多 1 次）时真实登门留讯，写入 `world_events`、
 *    `player_chronicle('ally_visit')` 与 `world_npcs.memory`（日后重逢对话可真实召回）；
 * 2. **生死之交急难援手**：玩家血量告急（<= 35% maxHp）时，生死之交（score >= 18）在冷却满足
 *    （每 5 世界日 1 次）下通过 `grantInTransaction` 幂等托人捎来一颗「疗伤丹」并留传记；
 * 3. **宿敌主动使绊**：玩家步入野外/官道撞见结怨对手/宿敌（score <= -8，宿敌放宽至一跳近邻赶来）时，
 *    每日每宿敌至多触发 1 次确定性摩擦——在场有旁人则当面散播恶语影响见证者印象，独处野外则截阻试探造成轻伤
 *    （绝不秒杀，血量保底 >= 1），完整写入 `world_events` 与 `player_chronicle('rival_act')`。
 */
import { getDb, transaction } from '../../../db/driver.ts';
import { appendEventsWithIds } from '../../../db/repositories/event-repo.ts';
import { rememberEntryOnce } from '../../../db/repositories/llm-world-state-repo.ts';
import { savePlayer } from '../../../db/repositories/player-repo.ts';
import { knowsNpc } from '../../../domain/acquaintance.ts';
import { playerAgeViewOf } from '../../../domain/age-lifespan.ts';
import { LOCATIONS } from '../../../domain/world-data.ts';
import { npcDefOf } from '../../../domain/npc-registry.ts';
import { parseMemoryColumn, recordMemory, serializeMemory } from '../../../domain/npc-memory.ts';
import { isAsleep } from '../../../domain/npc-schedule.ts';
import { isNpcAliveAt } from '../../../domain/personality.ts';
import { relationOf } from '../../../domain/relations.ts';
import { draw } from '../../../domain/lod.ts';
import { moodLabelOf, shiftNpcMood } from '../../../domain/living-npc/plugins/mood-and-goals.ts';
import { markNpcChanged } from '../../../domain/persistence-change.ts';
import { grantInTransaction } from '../../reward-service.ts';
import { schedulePolishChronicleAndEvent } from './living-npc-voice.ts';
import type { LivingNpcPlayerPlugin, PlayerActionAfterContext } from '../plugin-host.ts';

function hasRecentChronicle(playerId: string, eventType: string, minDay: number, subjectId?: string): boolean {
  const db = getDb();
  if (subjectId) {
    const row = db.prepare(
      'SELECT 1 FROM player_chronicle WHERE player_id=? AND event_type=? AND subject_id=? AND day>=? LIMIT 1'
    ).get(playerId, eventType, subjectId, minDay);
    return !!row;
  }
  const row = db.prepare(
    'SELECT 1 FROM player_chronicle WHERE player_id=? AND event_type=? AND day>=? LIMIT 1'
  ).get(playerId, eventType, minDay);
  return !!row;
}

function appendNpcMemoryInTx(
  world: PlayerActionAfterContext['world'],
  npcId: string,
  playerId: string,
  what: string,
  factId: number,
  afterCommit: Array<() => void>
): void {
  const db = getDb();
  const row = db.prepare('SELECT memory FROM world_npcs WHERE id=?').get(npcId) as { memory?: string | null } | undefined;
  if (row === undefined) return;
  const mem = parseMemoryColumn(row.memory);
  const scratch = { memory: mem };
  const scratchWorld = { tick: world.tick, npc: { [npcId]: scratch } } as unknown as PlayerActionAfterContext['world'];
  if (recordMemory(scratchWorld, npcId, { about: playerId, what, tick: world.tick, eventId: factId, layer: 'episodic' })) {
    const nextMem = scratch.memory;
    db.prepare('UPDATE world_npcs SET memory=? WHERE id=?').run(serializeMemory(nextMem), npcId);
    afterCommit.push(() => {
      if (world.npc[npcId]) world.npc[npcId]!.memory = nextMem;
    });
  }
}

function tryAllyQuietVisit(ctx: PlayerActionAfterContext): void {
  const { world, player, events } = ctx;
  if (hasRecentChronicle(player.id, 'ally_visit', world.day)) return;

  const candidates = Object.keys(world.npc)
    .sort()
    .filter(id => {
      if (!knowsNpc(player, id) || !isNpcAliveAt(world, id) || isAsleep(world, id)) return false;
      const st = world.npc[id]!;
      if (st.loc === player.loc) return false;
      if (relationOf(st, player.id).score < 10) return false;
      return !hasRecentChronicle(player.id, 'ally_visit', Math.max(1, world.day - 2), id);
    })
    .sort((a, b) => relationOf(world.npc[b]!, player.id).score - relationOf(world.npc[a]!, player.id).score || a.localeCompare(b));

  const visitorId = candidates[0];
  if (!visitorId) return;
  // 确定性触发门槛（45%），既自然又可在多步静修内稳定感知
  if (draw(world, 'world-event', `${player.id}|${visitorId}`, world.day, 'ally-visit-gate') > 0.45) return;

  const def = npcDefOf(world, visitorId);
  if (!def) return;
  const locName = LOCATIONS[player.loc]?.name ?? '静处';
  const text = `你静修之际，故人${def.name}曾专程寻至${locName}外探望，见你正凝神调息便未打扰，只托人留下一句问安后悄然离去。`;
  const afterCommit: Array<() => void> = [];
  let factId = 0;

  transaction(() => {
    factId = appendEventsWithIds(world, [{
      t: 'good', text, loc: player.loc, actor: player.id, audience: 'self', npcId: visitorId, memo: true
    }]).ids[0]!;
    rememberEntryOnce(player.id, {
      id: `ally_visit_${visitorId}_d${world.day}`,
      tick: world.tick,
      day: world.day,
      title: `故人来访 · ${def.name}`,
      body: text,
      factId,
      subjectId: visitorId,
      eventType: 'ally_visit',
      playerAge: playerAgeViewOf(player, world.day).ageYears
    });
    appendNpcMemoryInTx(world, visitorId, player.id, '我趁他静修时去探望过一回，留了句问安。', factId, afterCommit);
  });
  for (const fn of afterCommit) fn();
  events.push({ t: 'good', text, loc: player.loc, actor: player.id, audience: 'self', npcId: visitorId });
  if (factId > 0) {
    void schedulePolishChronicleAndEvent({
      playerId: player.id,
      entryId: `ally_visit_${visitorId}_d${world.day}`,
      factId,
      scene: 'ally_visit',
      loc: player.loc,
      npcName: def.name,
      moodLabel: moodLabelOf(world.npc[visitorId]?.mood ?? 0),
      ruleText: text
    });
  }
}

function trySwornAllyEmergencyAid(ctx: PlayerActionAfterContext): void {
  const { world, player, events } = ctx;
  const maxHp = Math.max(1, player.hpMax || 100);
  if (player.hp <= 0 || player.hp / maxHp > 0.35) return;
  if (hasRecentChronicle(player.id, 'ally_aid', Math.max(1, world.day - 4))) return;

  const swornId = Object.keys(world.npc)
    .sort()
    .find(id => knowsNpc(player, id) && isNpcAliveAt(world, id) && !isAsleep(world, id) && relationOf(world.npc[id]!, player.id).score >= 18);
  if (!swornId) return;
  const def = npcDefOf(world, swornId);
  if (!def) return;

  const text = `生死之交${def.name}闻听你气血受损，托熟识脚夫急急捎来一颗疗伤丹，附言嘱你先保重身子。`;
  const afterCommit: Array<() => void> = [];
  transaction(() => {
    const factId = appendEventsWithIds(world, [{
      t: 'good', text, loc: player.loc, actor: player.id, audience: 'self', npcId: swornId, memo: true
    }]).ids[0]!;
    grantInTransaction(
      player,
      `ally_aid:${player.id}:${swornId}:d${world.day}`,
      { reason: `${def.name}急难捎药`, items: [{ name: '疗伤丹', n: 1 }] },
      world.tick
    );
    savePlayer(player);
    rememberEntryOnce(player.id, {
      id: `ally_aid_${swornId}_d${world.day}`,
      tick: world.tick,
      day: world.day,
      title: `故人解围 · ${def.name}`,
      body: text,
      factId,
      subjectId: swornId,
      eventType: 'ally_aid',
      playerAge: playerAgeViewOf(player, world.day).ageYears
    });
    appendNpcMemoryInTx(world, swornId, player.id, '闻听他重伤，我托人捎去了一颗疗伤丹。', factId, afterCommit);
  });
  for (const fn of afterCommit) fn();
  events.push({ t: 'good', text, loc: player.loc, actor: player.id, audience: 'self', npcId: swornId });
}

function tryRivalProactiveAct(ctx: PlayerActionAfterContext): void {
  const { world, player, events } = ctx;
  const here = LOCATIONS[player.loc];
  if (!here) return;
  const isWildOrRoad = here.tag === '野' || here.tag === '山' || here.key === 'guandao';
  const neighbors = new Set(Object.values(here.exits).filter((x): x is string => !!x));

  const rivals = Object.keys(world.npc)
    .sort()
    .filter(id => {
      if (!isNpcAliveAt(world, id) || isAsleep(world, id)) return false;
      const st = world.npc[id]!;
      const score = relationOf(st, player.id).score;
      if (score > -8) return false;
      const sameLoc = st.loc === player.loc;
      const nemesisNearby = score <= -15 && neighbors.has(st.loc);
      if (!sameLoc && !nemesisNearby) return false;
      return !hasRecentChronicle(player.id, 'rival_act', world.day, id);
    })
    .sort((a, b) => relationOf(world.npc[a]!, player.id).score - relationOf(world.npc[b]!, player.id).score || a.localeCompare(b));

  const rivalId = rivals[0];
  if (!rivalId) return;
  const def = npcDefOf(world, rivalId);
  if (!def) return;

  const witnesses = Object.keys(world.npc)
    .sort()
    .filter(id => id !== rivalId && isNpcAliveAt(world, id, player.loc) && !isAsleep(world, id));

  const afterCommit: Array<() => void> = [];
  let text = '';
  let title = '';
  let rivalFactId = 0;

  transaction(() => {
    if (witnesses.length > 0 && !isWildOrRoad) {
      const witnessDef = npcDefOf(world, witnesses[0]!);
      title = `宿敌造谣 · ${def.name}`;
      text = `${def.name}在${here.name}撞见你，冷笑几声，当着${witnessDef?.name ?? '旁人'}的面说了几句极不中听的闲话，气氛顿时冷了几分。`;
      const factId = appendEventsWithIds(world, [{
        t: 'bad', text, loc: player.loc, actor: player.id, audience: 'scene', npcId: rivalId, memo: true
      }]).ids[0]!;
      rivalFactId = factId;
      rememberEntryOnce(player.id, {
        id: `rival_act_${rivalId}_d${world.day}`,
        tick: world.tick,
        day: world.day,
        title,
        body: text,
        factId,
        subjectId: rivalId,
        eventType: 'rival_act',
        playerAge: playerAgeViewOf(player, world.day).ageYears
      });
      appendNpcMemoryInTx(world, rivalId, player.id, '我在众人面前揭了他的短，没给他留半分颜面。', factId, afterCommit);
    } else if (isWildOrRoad) {
      const scrape = Math.min(5, Math.max(1, Math.floor((player.hp || 10) * 0.08)));
      const beforeHp = player.hp;
      player.hp = Math.max(1, player.hp - scrape);
      const actualLoss = Math.max(0, beforeHp - player.hp);
      title = `宿敌截阻 · ${def.name}`;
      text = actualLoss > 0
        ? `行至${here.name}僻静处，宿敌${def.name}冷不防横身拦路试探了两手，你仓促格挡脱身，气血微震（-${actualLoss}）。`
        : `行至${here.name}僻静处，宿敌${def.name}横身拦路冷嘲几句，你早有戒备，稳住气息绕行脱身。`;
      const factId = appendEventsWithIds(world, [{
        t: 'bad', text, loc: player.loc, actor: player.id, audience: 'self', npcId: rivalId, memo: true
      }]).ids[0]!;
      rivalFactId = factId;
      if (actualLoss > 0) savePlayer(player);
      rememberEntryOnce(player.id, {
        id: `rival_act_${rivalId}_d${world.day}`,
        tick: world.tick,
        day: world.day,
        title,
        body: text,
        factId,
        subjectId: rivalId,
        eventType: 'rival_act',
        playerAge: playerAgeViewOf(player, world.day).ageYears
      });
      appendNpcMemoryInTx(world, rivalId, player.id, '我在荒路上拦了他一回，让他吃了点暗亏。', factId, afterCommit);
    }
  });

  if (text) {
    for (const fn of afterCommit) fn();
    shiftNpcMood(world, rivalId, -1);
    markNpcChanged(world, rivalId);
    events.push({ t: 'bad', text, loc: player.loc, actor: player.id, audience: 'self', npcId: rivalId });
    if (rivalFactId > 0) {
      void schedulePolishChronicleAndEvent({
        playerId: player.id,
        entryId: `rival_act_${rivalId}_d${world.day}`,
        factId: rivalFactId,
        scene: 'rival_act',
        loc: player.loc,
        npcName: def.name,
        moodLabel: moodLabelOf(world.npc[rivalId]?.mood ?? 0),
        ruleText: text
      });
    }
  }
}

export const bondProactivePlugin: LivingNpcPlayerPlugin = {
  id: 'bond_proactive',
  label: '挚交与宿敌主动因果',
  order: 20,
  description: '挚交静修来访与急难捎药，宿敌野外截阻与当众散播恶语',

  onPlayerActionAfter(ctx) {
    const t = ctx.action.type;
    if (t === 'meditate' || t === 'cultivate' || t === 'rest') {
      tryAllyQuietVisit(ctx);
      trySwornAllyEmergencyAid(ctx);
    } else if (t === 'move' || t === 'explore' || t === 'search') {
      tryRivalProactiveAct(ctx);
      trySwornAllyEmergencyAid(ctx);
    }
  }
};
