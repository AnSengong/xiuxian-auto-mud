/**
 * CH3-SPAR-01 · S-A：玩家与同门 / 长老的切磋（设计稿 §1.3），默认关闭（spar-gate）。
 *
 * 玩家只发意图 `spar`（`id` = 对手 NPC，`name` = 'plain' | 'press'）；资格、压境、先手、收益、每日次数全部在这里由服务端判定。
 * 复用原战斗会话：非致死、可认输、打完气血灵力恢复；对手按其修为取基准战力并带名册里的功法 / 法术，由 `battle/npc-policy` 出招。
 * 规则本体（分档 / 压境 / 收益 / 先手）在纯规则层 `ch3-spar.ts`，这里只做装配与结算。
 */
import { afterAction, registerAction } from './action-kernel.ts';
import type { GameEvent, GameState, Player, WorldState } from './types.ts';
import { startBattle, registerBattleKind, runAuto, type BattleRecord } from './battle/session.ts';
import { battleModeOf, playerUnit } from './battle/attributes.ts';
import { NPC_ID_PREFIX } from './battle/npc-policy.ts';
import { battleContent } from './battle/content.ts';
import type { BattleEnd, BattleRules, Unit } from './battle/types.ts';
import { npcDefOf } from './npc-registry.ts';
import { npcRankOf } from './enemy-catalog.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { rankOf } from './cultivation/stage.ts';
import { canSpar, pressUnit, rankBaseline, sparModeOf, sparRewardOf, SPAR_REWARD, type SparLoadout, type SparMode } from './ch3-spar.ts';
import { SPAR_MAX_ROUNDS, SPAR_PUBLIC_ROSTER, SPAR_ROSTER } from './data/ch3-spar-roster.ts';
import { parseSparRecord } from './spar-record.ts';
import { sparEnabled } from './spar-gate.ts';
import { MIRROR_TARGET_PREFIX, mirrorOpponentUnit, mirrorRefusal, mirrorTarget, mirrorViewOf } from './spar-mirror.ts';
import { isAsleep } from './npc-schedule.ts';
import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { dutyOf } from './social.ts';
import { sectRankOf } from './sect-membership.ts';
import { selectedSectId } from './sect-account.ts';
import { beginContributionAction, grant } from './sect-contribution.ts';
import { gainCult, hashSeed, pick, worldSeedOf } from './store.ts';
import { worldDayOf } from './cognition.ts';
import { FLEE_SUCCESS_RATE } from './combat.ts';
import type { SparPartnerView, SparView } from '../shared/spar-view.ts';

export const SPAR_BATTLE_KIND = 'ch3_spar';

const rosterOf = (p: Player): readonly SparLoadout[] => [...(SPAR_ROSTER[selectedSectId(p)] ?? []), ...SPAR_PUBLIC_ROSTER];
const dayOf = (w: Pick<WorldState, 'tick'>): number => worldDayOf(w.tick);
function playerRank(p: Player): number | undefined {
  try { const r = rankOf(playerStage(p)); return r >= 1 ? r : undefined; } catch { return undefined; }
}

interface Partner { id: string; name: string; rank: number; loadout: SparLoadout }
/** 此刻在这里、醒着、没被占着的名册人物 */
function partnerOf(state: Pick<GameState, 'player' | 'world'>, npcId: string): Partner | undefined {
  const p = state.player, loadout = rosterOf(p).find((l) => l.npcId === npcId);
  if (!loadout) return undefined;
  const npc = npcDefOf(state.world, npcId), st = state.world.npc[npcId];
  if (!npc || !st || st.departed || st.loc !== p.loc) return undefined;
  if (isAsleep(state.world, npcId) || isEscorted(state.world, npcId) || partyNpcReserved(state.world, npcId) || dutyOf(state.world, npcId).busy >= 2) return undefined;
  return { id: npcId, name: npc.name, rank: npcRankOf(npc.realm), loadout };
}

export type SparRefusalText = string;
/** 拒绝原因（空串 = 可以）。`press` = 玩家要不要压境（高打低时必须）。 */
export function sparRefusal(state: Pick<GameState, 'player' | 'world'>, npcId: string, press: boolean): SparRefusalText {
  const p = state.player;
  if (!sparEnabled()) return '此事尚未开放。';
  if (!sectRankOf(p)) return '切磋只在本宗同门之间；先完成入宗手续。';
  if (p.flags.battle || p.flags.journey || p.flags.secretRealm?.run) return '眼下正忙，先结束手头的事。';
  const own = playerRank(p);
  if (own === undefined) return '你还没有可比的修为。';
  const partner = partnerOf(state, npcId);
  if (!partner) return '这个人此刻不在这里，或不便切磋。';
  if (partner.rank < 1) return '对方的修为太浅，没法认真比。';
  const verdict = canSpar({ challengerId: p.id, targetId: 'npc:' + partner.id, challenger: playerStage(p), target: stageOfRank(partner.rank),
    sameSectOrVisitor: true, allowCross: false, targetOptedOut: false, pressure: press });
  if (!verdict.ok) return verdict.reason === 'down_without_pressure' ? partner.name + '修为低过你，要切磋须压住自己的境界（选「压境」）。' : '这一场比不了。';
  if (p.hp < p.hpMax * 0.5) return '气血不足一半，先歇一歇。';
  if (verdict.pressed && (rankBaseline(own) === undefined || rankBaseline(partner.rank) === undefined)) return '这一档的境界还不能压境。';
  return '';
}
/** 把 NPC 强度阶还原成可比的境界记录（canSpar 只比阶，不认人） */
function stageOfRank(rank: number) {
  if (rank <= 9) return { version: 1, realmId: 'qi', layer: rank };
  if (rank <= 18) return { version: 1, realmId: 'foundation', layer: rank - 9 };
  return { version: 1, realmId: 'golden', layer: Math.max(1, rank - 27) };
}

/** 对手的参战者：该阶基准战力 + 名册功法；只带战斗内容表里真有的招式 */
export function sparOpponentUnit(p: Pick<Player, 'id'>, partner: Pick<Partner, 'id' | 'name' | 'rank' | 'loadout'>): Unit {
  const base = rankBaseline(partner.rank);
  if (!base) throw new Error('spar_no_baseline');
  const known = battleContent().abilities;
  const abilities = [...partner.loadout.arts, ...partner.loadout.spells, ...partner.loadout.treasures].filter((id) => known.has(id));
  /* 灵力：炼气 / 筑基档没有基准，按阶给（60+10×阶），保证带三四门招的人也撑得过二十回合；金丹档取自己的基准 */
  const magic = Math.round(base.atk * 0.8), mp = Math.max(base.mp, 60 + 10 * partner.rank);
  void p;
  return {
    id: NPC_ID_PREFIX + partner.id, side: 'enemy', name: partner.name,
    hp: base.hp, hpMax: base.hp, mp, mpMax: mp, atk: base.atk, magic, def: 0, res: Math.floor(magic * 0.25), acc: 0, eva: 0,
    dmg: { variance: 4, bias: -1, min: 1 }, flee: 0, affinity: {}, abilities, items: {}, cooldowns: {}, statuses: [], shields: [], immuneUntil: {}, auto: false
  };
}

const rulesOf = (): BattleRules => ({ lethal: false, allowFlee: true, maxRounds: SPAR_MAX_ROUNDS });

/** 开打：玩家按满状态上场（压境则重算），自动模式预置最强一击，其余沿用会话引擎。NPC 切磋与镜像切磋共用。 */
function launchSpar(state: GameState, events: GameEvent[], o: { id: string; name: string; rank: number; enemy: Unit; press: boolean; mirror: boolean }): void {
  const p = state.player, own = playerRank(p)!;
  const mode: SparMode = sparModeOf(own, o.rank), pressed = mode === 'down' && o.press;
  let player = playerUnit(p, Math.max(0.05, FLEE_SUCCESS_RATE));
  player.hp = player.hpMax; player.mp = player.mpMax;                 /* 切磋按满状态上场，打完恢复到开打前 */
  if (pressed) player = pressUnit(player, own, o.rank);
  /* 自动 = 沿用上一条出手指令；新开的一场没有「上一条」，自动玩家就只会普攻、而对手会用功法，这一场就不公平了。
     切磋里把玩家携带的最强一击预置为上一条指令：自动模式 ≈ 一直用最强一招（手动玩家照常自己选） */
  const opener = ['art_edge', 'spell_firebolt'].find((id) => player.abilities.includes(id) && battleContent().abilities.has(id));
  if (opener) player.lastCommand = { t: 'ability', id: opener };
  const seed = hashSeed(worldSeedOf(state.world), 'spar', p.id, o.id, state.world.tick, p.flags.spar?.rewarded ?? 0);
  events.push({ t: 'combat_start', text: '你与' + o.name + '各退三步，抱拳为礼' + (pressed ? '。你压住自己的境界，只凭压到对方这一层的本事出手。' : '。') + '点到为止。',
    actor: p.id, loc: p.loc, audience: 'self', foeKind: 'beast' });
  if (!o.mirror) events.push({ t: 'combat_start', text: p.name + '与' + o.name + '在这里切磋起来。', loc: p.loc, actor: p.id, audience: 'scene', othersOnly: true, foeKind: 'beast' });
  startBattle(state, {
    kind: SPAR_BATTLE_KIND, player, enemy: o.enemy, rules: rulesOf(), seed, restoreAfter: true,
    meta: { npcId: o.id, name: o.name, mode, pressed, mirror: o.mirror, day: dayOf(state.world) },
    ...(battleModeOf(p) === 'auto' ? { rand: Math.random } : {})
  });
  if (battleModeOf(p) === 'auto') runAuto(state, events, undefined, Math.random);
  else events.push({ t: 'sys', text: '交手开始。每回合选一招；打不过可以认输，也可以交给「自动」。', actor: p.id, loc: p.loc });
  afterAction(state, events, 1);
}

registerAction('spar', (state, events, action) => {
  const p = state.player, id = action.id ?? '', press = action.name === 'press';
  const say = (t: GameEvent['t'], text: string): void => { events.push({ t, text, actor: p.id, loc: p.loc, audience: 'self', memo: t !== 'sys' }); };
  /* S-B：被挑战开关（默认接受） */
  if (action.name === 'mirror_off' || action.name === 'mirror_on') {
    if (!sparEnabled()) { say('sys', '此事尚未开放。'); return; }
    if (action.name === 'mirror_off') { p.flags.sparMirrorOff = true; say('sys', '已设为暂不接受挑战：别的玩家不会再在切磋名单里看到你。'); }
    else { delete p.flags.sparMirrorOff; say('sys', '已重新接受挑战。别人切磋你时只取你存档的快照，你不会被打扰，也不会有任何损失。'); }
    return;
  }
  if (id.startsWith(MIRROR_TARGET_PREFIX)) {                       /* S-B：与另一位玩家的存档快照对阵 */
    const target = mirrorTarget(id);
    let refusal = mirrorRefusal(p, target, press);
    if (!refusal && (p.flags.battle || p.flags.journey || p.flags.secretRealm?.run)) refusal = '眼下正忙，先结束手头的事。';
    if (!refusal && p.hp < p.hpMax * 0.5) refusal = '气血不足一半，先歇一歇。';
    if (refusal) { say('sys', refusal); return; }
    const t = target!, rank = rankOf(playerStage(t));
    launchSpar(state, events, { id: t.id, name: t.name, rank, enemy: mirrorOpponentUnit(t), press, mirror: true });
    return;
  }
  const npcId = id;
  const refusal = sparRefusal(state, npcId, press);
  if (refusal) { say('sys', refusal); return; }
  const partner = partnerOf(state, npcId)!;
  launchSpar(state, events, { id: partner.id, name: partner.name, rank: partner.rank, enemy: sparOpponentUnit(p, partner), press, mirror: false });
});

const MY_HIT = ['你一招递出，正中对方肩侧。', '你错步抢上，这一下落得很实。'], MY_MISS = ['你这一招被轻轻让过。', '你出手落了空。'];
const ITS_HIT = ['的一招落在你身上，不重，却很准。', '抢进一步，点中了你。'], ITS_MISS = ['这一手被你避开了。', '出招慢了半分，没碰到你。'];
registerBattleKind(SPAR_BATTLE_KIND, (state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd) => {
  const p = state.player, name = String(rec.meta.name ?? '对手'), at = { loc: p.loc, actor: p.id };
  const win = end === 'player_won', mode = (rec.meta.mode === 'up' || rec.meta.mode === 'down' ? rec.meta.mode : 'same') as SparMode;
  const pressed = rec.meta.pressed === true, day = Number(rec.meta.day ?? 0);
  events.push({ t: win ? 'good' : 'bad', ...at, memo: true, text: win ? '你胜了这一场，' + name + '抱拳道：「承让。」'
    : end === 'player_fled' ? '你认了输，' + name + '收手：「好。下回再来。」' : end === 'round_limit' ? '二十个回合过去，谁也没占到便宜，两人各自收手。'
      : name + '的招停在你身前三寸：「这一场是我胜了。」' });
  if (rec.restore) events.push({ t: 'sys', text: '切磋结束，气血与灵力恢复到开打前。', ...at });
  const prior = parseSparRecord(p.flags.spar), today = prior && prior.day === day ? prior.rewarded : 0;
  const reward = sparRewardOf({ mode, pressed, won: win, rewardedToday: today });
  if (reward.rewarded) {
    gainCult(p, reward.cultivation);
    const paid = sectRankOf(p) ? grant(beginContributionAction(p, events), 'event_reward', reward.contribution, 'spar:' + rec.id.replace(/[^a-zA-Z0-9_-]/g, '')) : undefined;
    p.flags.spar = { day, rewarded: today + 1 };
    events.push({ t: 'good', ...at, memo: true, text: '这一场没有白打：修为 +' + reward.cultivation + (paid?.ok ? '，宗门贡献 +' + reward.contribution : '') + '。（今日第 ' + (today + 1) + '/' + SPAR_REWARD.dailyRewardedLimit + ' 次有收益）' });
  } else if (win && reward.reason === 'daily_limit') events.push({ t: 'sys', ...at, text: '今日有收益的切磋已满，再打只算练手。' });
  else if (win && reward.reason === 'no_reward_mode') events.push({ t: 'sys', ...at, text: '同阶或高打低不压境的切磋只算练手，不计收益。' });
}, (_rec: BattleRecord, side: 'player' | 'enemy', hit: boolean) => (side === 'player' ? pick(hit ? MY_HIT : MY_MISS) : _rec.state.enemy.name + pick(hit ? ITS_HIT : ITS_MISS)));

/** 快照里的切磋视图：只列此处可切磋的人；关闭 / 非弟子 ⇒ null */
export function sparViewOf(state: Pick<GameState, 'player' | 'world'>): SparView | null {
  const p = state.player;
  if (!sparEnabled() || !sectRankOf(p)) return null;
  const own = playerRank(p);
  const rec = parseSparRecord(p.flags.spar), today = rec && rec.day === dayOf(state.world) ? rec.rewarded : 0;
  const partners: SparPartnerView[] = [];
  for (const l of rosterOf(p)) {
    const partner = partnerOf(state, l.npcId);
    if (!partner || own === undefined) continue;
    const mode = sparModeOf(own, partner.rank);
    const reason = sparRefusal(state, partner.id, mode === 'down');
    const entry: SparPartnerView = { npcId: partner.id, name: partner.name, mode, status: reason && mode !== 'down' ? 'blocked' : 'available',
      ...(reason && mode !== 'down' ? { reason } : {}),
      rewarded: mode === 'up' ? 'up' : mode === 'down' ? 'pressed' : 'none',
      actions: mode === 'down' ? [{ label: '压境切磋', press: true }] : [{ label: mode === 'up' ? '向上挑战' : '切磋', press: false }] };
    if (mode === 'down' && reason) { entry.status = 'blocked'; entry.reason = reason; }
    partners.push(entry);
  }
  const mirror = mirrorViewOf(state);
  return { rewardedToday: today, dailyLimit: SPAR_REWARD.dailyRewardedLimit, partners, ...(mirror ? { mirror } : {}) };
}
