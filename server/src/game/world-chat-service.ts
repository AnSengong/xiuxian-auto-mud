/**
 * 跨地点传音聊天服务（全服 / 同宗 / 世家频道，独立于同地 chat_messages）。
 *
 * 纪律：
 * 1. 服务端严格鉴权：`world` 全服开放；`sect:<sectId>` 仅当前在册本宗弟子可读写；
 *    `clan:<clanId>` 仅已识破且达到客卿及以上档位（standing >= 8）的玩家可读写；
 * 2. 文本清洗（scrubInvisible）+ 字数上限 120 字 + 单玩家 2 秒节流防刷屏；
 * 3. 纯规则 SQLite 存储，零 LLM 调用。
 */
import { getDb } from '../db/driver.ts';
import { loadPlayerById } from '../db/repositories/player-repo.ts';
import { playerStageName } from '../domain/cultivation/player-stage.ts';
import { SECTS } from '../domain/data/sects.ts';
import { selectedSectId } from '../domain/sect-account.ts';
import { isSectMember } from '../domain/sect-membership.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { scrubInvisible } from '../shared/text-scrub.ts';
import type { Player } from '../domain/types.ts';

export const WORLD_CHAT_MAX_LEN = 120;
export const WORLD_CHAT_COOLDOWN_MS = 2000;
export const WORLD_CHAT_PAGE_LIMIT = 40;
export const CLAN_CHAT_MIN_STANDING = 8;

const lastSendAt = new Map<string, number>();

export interface WorldChatMessage {
  id: number;
  at: number;
  channel: string;
  actorId: string;
  speaker: string;
  realmName: string;
  locName: string;
  text: string;
}

export interface AvailableChatChannel {
  id: string;
  label: string;
  kind: 'world' | 'sect' | 'clan';
}

function canAccessClanChannel(playerId: string, clanId: string): boolean {
  try {
    const row = getDb().prepare(
      'SELECT discovered, standing FROM hidden_clan_relations WHERE player_id=? AND clan_id=?'
    ).get(playerId, clanId) as { discovered?: number; standing?: number } | undefined;
    return Number(row?.discovered ?? 0) === 1 && Number(row?.standing ?? 0) >= CLAN_CHAT_MIN_STANDING;
  } catch {
    return false;
  }
}

export function canAccessWorldChatChannel(p: Player, channel: string): { ok: true } | { ok: false; error: string } {
  if (channel === 'world') return { ok: true };
  if (channel.startsWith('sect:')) {
    const sectId = channel.slice(5);
    if (!sectId || !Object.hasOwn(SECTS, sectId)) return { ok: false, error: 'unknown_channel' };
    if (!isSectMember(p) || selectedSectId(p) !== sectId) return { ok: false, error: 'channel_forbidden' };
    return { ok: true };
  }
  if (channel.startsWith('clan:')) {
    const clanId = channel.slice(5);
    if (!clanId || !/^[a-z0-9_:-]{2,64}$/i.test(clanId)) return { ok: false, error: 'unknown_channel' };
    if (!canAccessClanChannel(p.id, clanId)) return { ok: false, error: 'channel_forbidden' };
    return { ok: true };
  }
  return { ok: false, error: 'unknown_channel' };
}

/** 列出当前玩家有权进入的全部跨地传音频道。 */
export function listAvailableChatChannels(p: Player): AvailableChatChannel[] {
  const out: AvailableChatChannel[] = [{ id: 'world', label: '全服传音', kind: 'world' }];
  if (isSectMember(p)) {
    const sectId = selectedSectId(p);
    const sectName = SECTS[sectId]?.name ?? '本宗';
    out.push({ id: 'sect:' + sectId, label: `${sectName}同门`, kind: 'sect' });
  }
  try {
    const rows = getDb().prepare(
      `SELECT r.clan_id, c.name
       FROM hidden_clan_relations r
       JOIN hidden_clans c ON c.clan_id = r.clan_id
       WHERE r.player_id = ? AND r.discovered = 1 AND r.standing >= ?
       ORDER BY c.slot_index ASC`
    ).all(p.id, CLAN_CHAT_MIN_STANDING) as Array<{ clan_id: string; name: string }>;
    for (const r of rows) {
      out.push({ id: 'clan:' + r.clan_id, label: `${r.name}客卿`, kind: 'clan' });
    }
  } catch { /* 表未就绪或无记录时忽略 */ }
  return out;
}

export function listWorldChatMessages(
  playerId: string,
  channel = 'world',
  since = 0,
  limit = WORLD_CHAT_PAGE_LIMIT
): { ok: true; channel: string; messages: WorldChatMessage[]; cursor: number; channels: AvailableChatChannel[] } | { ok: false; error: string } {
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found' };
  const access = canAccessWorldChatChannel(p, channel);
  if (!access.ok) return access;

  const db = getDb();
  const safeLimit = Math.max(1, Math.min(80, Math.trunc(limit)));
  const safeSince = Number.isFinite(since) && since > 0 ? Math.trunc(since) : 0;

  const rows = safeSince > 0
    ? db.prepare(
        `SELECT id, at, channel, actor_id, speaker, realm_name, loc_name, text
         FROM world_chat_messages
         WHERE channel = ? AND id > ?
         ORDER BY id ASC LIMIT ?`
      ).all(channel, safeSince, safeLimit)
    : db.prepare(
        `SELECT id, at, channel, actor_id, speaker, realm_name, loc_name, text
         FROM world_chat_messages
         WHERE channel = ?
         ORDER BY id DESC LIMIT ?`
      ).all(channel, safeLimit).reverse();

  const messages: WorldChatMessage[] = (rows as Array<Record<string, unknown>>).map(r => ({
    id: Number(r.id),
    at: Number(r.at),
    channel: String(r.channel),
    actorId: String(r.actor_id),
    speaker: String(r.speaker),
    realmName: String(r.realm_name),
    locName: String(r.loc_name),
    text: String(r.text)
  }));
  const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) AS cur FROM world_chat_messages WHERE channel = ?')
    .get(channel) as { cur?: number } | undefined;
  return {
    ok: true,
    channel,
    messages,
    cursor: Number(maxRow?.cur ?? 0),
    channels: listAvailableChatChannels(p)
  };
}

export function postWorldChatMessage(
  playerId: string,
  channel: string,
  rawText: string,
  now = Date.now()
): { ok: true; message: WorldChatMessage } | { ok: false; error: string; hint?: string } {
  const p = loadPlayerById(playerId);
  if (!p) return { ok: false, error: 'player_not_found' };
  const access = canAccessWorldChatChannel(p, channel);
  if (!access.ok) return { ok: false, error: access.error, hint: '你暂无权限在该频道传音' };

  const cleaned = scrubInvisible(String(rawText ?? '')).replace(/\s+/g, ' ').trim();
  if (!cleaned) return { ok: false, error: 'empty_text', hint: '传音内容不能为空' };
  if (Array.from(cleaned).length > WORLD_CHAT_MAX_LEN) {
    return { ok: false, error: 'too_long', hint: `单条传音不得超过 ${WORLD_CHAT_MAX_LEN} 字` };
  }

  const prevAt = lastSendAt.get(playerId) ?? 0;
  if (now - prevAt < WORLD_CHAT_COOLDOWN_MS) {
    return { ok: false, error: 'rate_limited', hint: '传音过快，请稍候片刻' };
  }
  lastSendAt.set(playerId, now);

  const realmName = playerStageName(p);
  const locName = LOCATIONS[p.loc]?.name ?? p.loc;
  const info = getDb().prepare(
    `INSERT INTO world_chat_messages (at, channel, actor_id, speaker, realm_name, loc_name, text)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(now, channel, p.id, p.name, realmName, locName, cleaned);

  return {
    ok: true,
    message: {
      id: Number(info.lastInsertRowid),
      at: now,
      channel,
      actorId: p.id,
      speaker: p.name,
      realmName,
      locName,
      text: cleaned
    }
  };
}

/** 仅测试清理节流缓存用。 */
export function resetWorldChatCooldownForTests(): void {
  lastSendAt.clear();
}
