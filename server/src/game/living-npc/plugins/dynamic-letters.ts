/**
 * 业务层插件 2：事件驱动动态续信（dynamic_letters）
 *
 * 打破原 `personal-letter.ts` 每名故人一生仅寄一封首信的限制，同时 100% 保留首信契约不破坏旧测试：
 * - 仅在满足「无未拆信」「今日尚未收信」「该寄件人距上次来信已隔 >= 3 世界日」时触发；
 * - 必须基于真实世界状态触发，绝不编造虚构经历：
 *   1. `npc_departed`：熟识故人近期远游离境（`lifeStatus === 'departed'`），寄来临别辞行信；
 *   2. `npc_breakthrough`：熟识故人修为突破（`realm > realm0`），寄来报喜切磋信；
 *   3. `npc_injured`：故人实体账本带伤（`injury >= 1`），寄信报平安或求问良药；
 *   4. `town_crisis`：故人所在城镇/周边动荡（匪患 >= 70 或商路安全 < 35），寄信叮嘱小心。
 */
import { randomUUID } from 'node:crypto';
import { getDb } from '../../../db/driver.ts';
import { appendEventsWithIds } from '../../../db/repositories/event-repo.ts';
import { rememberEntry } from '../../../db/repositories/llm-world-state-repo.ts';
import { knowsNpc } from '../../../domain/acquaintance.ts';
import { honorificGuidanceOf, npcAgeProfileOf, playerAgeViewOf } from '../../../domain/age-lifespan.ts';
import { npcDefOf } from '../../../domain/npc-registry.ts';
import { npcLifeStatusOf } from '../../../domain/personality.ts';
import { relationOf } from '../../../domain/relations.ts';
import { LOCATIONS } from '../../../domain/world-data.ts';
import { npcRealmName } from '../../../domain/data/npc-realm-baselines.ts';
import { npcEntityOf } from '../../../domain/living-npc/plugins/entity-ledger.ts';
import { moodLabelOf } from '../../../domain/living-npc/plugins/mood-and-goals.ts';
import { schedulePolishDynamicLetter } from './living-npc-voice.ts';
import type { LivingNpcPlayerPlugin, PlayerActionAfterContext } from '../plugin-host.ts';

export const DYNAMIC_LETTER_COOLDOWN_DAYS = 3;

function canReceiveDynamicLetterToday(playerId: string, day: number): boolean {
  const db = getDb();
  const unread = db.prepare("SELECT 1 FROM player_chronicle WHERE player_id=? AND kind='letter' AND opened=0 LIMIT 1").get(playerId);
  if (unread) return false;
  const today = db.prepare("SELECT 1 FROM player_chronicle WHERE player_id=? AND kind='letter' AND day=? LIMIT 1").get(playerId, day);
  return !today;
}

function lastLetterFromSender(playerId: string, senderId: string): { day: number; count: number } {
  const row = getDb().prepare(
    "SELECT MAX(day) AS lastDay, COUNT(*) AS cnt FROM player_chronicle WHERE player_id=? AND kind='letter' AND sender_id=?"
  ).get(playerId, senderId) as { lastDay?: number | null; cnt?: number } | undefined;
  return { day: Number(row?.lastDay ?? 0), count: Number(row?.cnt ?? 0) };
}

function hasSentReason(playerId: string, senderId: string, reasonKey: string): boolean {
  const row = getDb().prepare(
    "SELECT 1 FROM player_chronicle WHERE player_id=? AND kind='letter' AND sender_id=? AND event_type=? LIMIT 1"
  ).get(playerId, senderId, reasonKey);
  return !!row;
}

export function deliverDynamicFollowupLetter(ctx: PlayerActionAfterContext): boolean {
  const { world, player } = ctx;
  if (!canReceiveDynamicLetterToday(player.id, world.day)) return false;

  const known = Object.keys(player.flags.talked)
    .filter(id => (player.flags.talked[id] ?? 0) > 0 && knowsNpc(player, id) && !!world.npc[id])
    .filter(id => {
      const st = world.npc[id]!;
      const life = npcLifeStatusOf(world, id);
      if (life === 'dead' || life === 'missing') return false;
      if (st.loc === player.loc && life === 'active') return false;
      return relationOf(st, player.id).score >= 3;
    })
    .sort((a, b) => relationOf(world.npc[b]!, player.id).score - relationOf(world.npc[a]!, player.id).score || a.localeCompare(b));

  for (const senderId of known) {
    const prev = lastLetterFromSender(player.id, senderId);
    // 严格把首信留给 personal-letter.ts，只对已有首信或远游辞行的熟人寄出动态续信
    const life = npcLifeStatusOf(world, senderId);
    if (prev.count === 0 && life !== 'departed') continue;
    if (prev.day > 0 && world.day - prev.day < DYNAMIC_LETTER_COOLDOWN_DAYS) continue;

    const def = npcDefOf(world, senderId);
    const st = world.npc[senderId];
    if (!def || !st) continue;

    const entity = npcEntityOf(world, senderId);
    const locName = LOCATIONS[st.loc]?.name ?? '旧地';
    let reasonKey = '';
    let title = '';
    let coreLine = '';

    if (life === 'departed' && !hasSentReason(player.id, senderId, 'letter_departed')) {
      reasonKey = 'letter_departed';
      title = `${def.name}的辞行信`;
      coreLine = `我近日已收拾行囊离开${locName}，往更远的山海游历去了。此去不知归期，特托人捎信一封，山高水长，望珍重。`;
    } else if (def.realm > def.realm0 && !hasSentReason(player.id, senderId, `letter_realm_${def.realm}`)) {
      reasonKey = `letter_realm_${def.realm}`;
      title = `${def.name}的报喜信`;
      coreLine = `近日在${locName}偶得机缘，侥幸破开一重关隘，如今已是${npcRealmName(def.realm)}。想起往日交情，特意写信报一声喜。`;
    } else if (entity.injury >= 1 && !hasSentReason(player.id, senderId, `letter_injury_d${Math.floor(world.day / 5)}`)) {
      reasonKey = `letter_injury_d${Math.floor(world.day / 5)}`;
      title = `${def.name}的近况书`;
      coreLine = `近来在${locName}出了点小岔子，身子略带些伤势，正慢慢调养。若你顺路经过，不妨来坐坐，顺带帮我留意些疗伤药草。`;
    } else if (((world.vars.bandit_power ?? 30) >= 70 || (world.vars.route_safety ?? 50) < 35)
      && !hasSentReason(player.id, senderId, `letter_crisis_d${Math.floor(world.day / 6)}`)) {
      reasonKey = `letter_crisis_d${Math.floor(world.day / 6)}`;
      title = `${def.name}的警讯`;
      coreLine = `这几日${locName}一带风声颇紧，官道上不太平，黑风寨那边动静不小。你若在外行脚，务必多加留神，切莫夜走荒径。`;
    }

    if (!reasonKey) continue;

    const pAge = playerAgeViewOf(player, world.day);
    const nAge = npcAgeProfileOf(world, senderId, def.realm);
    const honor = honorificGuidanceOf({
      npcAge: nAge.ageYears,
      npcRealm: def.realm,
      playerAge: pAge.ageYears,
      playerRealm: player.realm,
      playerGender: player.flags.demographics?.gender
    });
    const body = `${honor.npcCallsPlayer}见字如晤。\n${coreLine}\n\n${def.name} 书于第${world.day}日`;
    const factId = appendEventsWithIds(world, [{
      t: 'sys',
      actor: player.id,
      loc: player.loc,
      audience: 'self',
      memo: true,
      npcId: senderId,
      text: `你收到一封${def.name}寄来的近况书信（${title}）。`
    }]).ids[0]!;
    const entryId = 'dmail_' + randomUUID();
    rememberEntry(player.id, {
      id: entryId,
      day: world.day,
      tick: world.tick,
      title,
      body,
      sender: senderId,
      factId,
      eventType: reasonKey,
      playerAge: pAge.ageYears
    });
    void schedulePolishDynamicLetter({
      playerId: player.id,
      entryId,
      loc: st.loc,
      npcName: def.name,
      honorific: honor.npcCallsPlayer,
      day: world.day,
      coreLine,
      moodLabel: moodLabelOf(st.mood)
    });
    return true;
  }
  return false;
}

export const dynamicLettersPlugin: LivingNpcPlayerPlugin = {
  id: 'dynamic_letters',
  label: '事件驱动动态续信',
  order: 30,
  description: '在故人突破、远游、受伤或城镇动荡时按冷却寄出真实事件驱动续信',

  onPlayerActionAfter(ctx) {
    if (['rest', 'meditate', 'cultivate'].includes(ctx.action.type)) {
      deliverDynamicFollowupLetter(ctx);
    }
  }
};
