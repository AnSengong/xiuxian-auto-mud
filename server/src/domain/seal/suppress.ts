/**
 * ★ C2-62「压封印」—— 玩家出力的**唯一写入口**（含危急档的唯一平息点）。
 *
 * 本宗弟子到本宗后山禁地边缘（按职责 backhill 查，铁律 9），按当前档位遇上一只封印里钻出来的东西（C2-25d 敌人表），
 * 打赢了：
 *   · 松动 / 加剧：卸掉一截压力（推档变慢）；危急：计入全宗平息进度，满额当场平息 —— runAction 串行 ⇒ 只结算一次；
 *   · 本宗累计卸压每满一格，本宗灵气回升（design-v1）；两派声势往守成走一点；
 *   · 记个人出力（world 账，只记 id 与数）；发宗门贡献（C2-13 账，来源 event_reward）与修为。
 * 平息之后还能上去「清剿余孽」：只发少量贡献与修为，不再动封印。
 *
 * 战斗复用回合会话（`flags.battle`，kind = seal），非致死（被逼退 = 交手结束，不死人）；打输 / 逃走不计出力，次数照算。
 * 过时的战斗（开打后封印已平息等）只按此刻的档位结算，平息后的胜利不会第二次平息。
 */
import type { GameEvent, GameState, Player } from '../types.ts';
import { afterAction } from '../action-kernel.ts';
import { addItem, gainCult, realmGainText, statSnap } from '../store.ts';
import { startBattle, runAuto, registerBattleKind, type BattleRecord } from '../battle/session.ts';
import { playerUnit, battleModeOf } from '../battle/attributes.ts';
import { enemyUnit, fleeMalusOf } from '../battle/enemy.ts';
import type { BattleEnd, BattleRules } from '../battle/types.ts';
import { FLEE_RATIO, FLEE_SUCCESS_RATE } from '../combat.ts';
import { foundationFleeRateOf } from '../foundation-effects.ts';
import { text } from '../ai.ts';
import { sectConfig, type SectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectRankOf } from '../sect-membership.ts';
import { realDayOf } from '../sect-economy.ts';
import { beginContributionAction, grant } from '../sect-contribution.ts';
import { updateWorldScope, worldScopeValues } from '../scoped-world.ts';
import { markMetaChanged } from '../persistence-change.ts';
import { SEAL_RULES, SEAL_TEXT, SEAL_PHASE_BRIEFS, type SealFightPhase } from '../data/seal.ts';
import { seededRand, pickOne } from '../secret-realm/rng.ts';
import { pickSealEnemy, sealEnemy } from './enemies.ts';
import { sealPhaseOf, sectSeal, peekSectSeal, pressureFloor } from './state.ts';
import { fillSect, nudgeLegacyAnomaly } from './tick.ts';
import type { SectSealState } from './types.ts';
import { recordStoryMaintenance } from '../story-sources.ts';
import { rememberStableSealSource } from '../story-closeout.ts';
import { rememberSealDeedSources } from '../sect-seal-deed-source.ts';

export const SEAL_BATTLE_KIND = 'seal';
const CN = '一二三四五六七八九';

const at = (p: Player) => ({ loc: p.loc, actor: p.id });

/** 这名玩家所属宗门的配置（不是弟子 ⇒ undefined） */
export function sealSectOf(p: Player): SectConfig | undefined {
  return sectRankOf(p) ? sectConfig(selectedSectId(p)) : undefined;
}

/** 今天（现实日）已经压了几次 */
export function suppressedToday(st: SectSealState | undefined, playerId: string, realDay: number): number {
  const d = st?.daily[playerId];
  return d && d[0] === realDay ? d[1] : 0;
}

/** 资格（面板报价与提交校验共用这一份判据）。空串 = 可以上 */
export function suppressRefusal(s: GameState): string {
  const p = s.player, cfg = sealSectOf(p);
  if (!cfg) return '只有本宗弟子才能上后山压封印。';
  if (p.loc !== cfg.departments.backhill) return '压封印要到本宗后山禁地边缘。';
  if (p.flags.battle) return '先把眼前这一架打完。';
  const phase = sealPhaseOf(s.world, cfg.id);
  if (phase === 'dormant') return '封印沉寂，后山没有动静。';
  if (p.realm < SEAL_RULES.minRealm) return '后山凶险，须炼气' + CN[SEAL_RULES.minRealm - 1] + '层以上方可上前。';
  const day = realDayOf(s);
  if (day === undefined) return '服务端时间暂不可用。';
  if (suppressedToday(peekSectSeal(s.world, cfg.id), p.id, day) >= SEAL_RULES.dailyCap) return '今日已在后山压了' + SEAL_RULES.dailyCap + '回，歇一歇，明日再来。';
  if (p.hp < Math.ceil(p.hpMax * 0.3)) return '你伤得不轻，先调息再上。';
  return '';
}

export function beginSuppress(s: GameState, events: GameEvent[]): void {
  const p = s.player;
  const refusal = suppressRefusal(s);
  if (refusal) { events.push({ t: 'sys', text: refusal, ...at(p) }); return; }
  const cfg = sealSectOf(p)!, phase = sealPhaseOf(s.world, cfg.id) as SealFightPhase, day = realDayOf(s)!;
  const st = sectSeal(s.world, cfg.id);
  const n = suppressedToday(st, p.id, day) + 1;
  /* 只留当天的计数条目（别人的旧条目也顺手清掉；账不随玩家数无限长） */
  for (const [k, d] of Object.entries(st.daily)) if (d[0] !== day) delete st.daily[k];
  st.daily[p.id] = [day, n];
  markMetaChanged(s.world, 'seal');

  const parts = [s.world.seed ?? 0, cfg.id, p.id, day, n] as const;
  const rand = seededRand('seal', ...parts);
  const foe = pickSealEnemy(phase, p.realm, rand);
  afterAction(s, events);
  const line = pickOne(rand, SEAL_PHASE_BRIEFS[phase].appear).replaceAll('{foe}', foe.beast.name);
  events.push({ t: foe.beast.tier === 'elite' ? 'epic' : 'sys', text: line, ...at(p), foeKind: 'beast', ...(foe.beast.tier === 'elite' ? { memo: true } : {}) });
  const rules: BattleRules = { lethal: false, allowFlee: true, autoFleeRatio: FLEE_RATIO };
  const flee = Math.max(0.05, (foundationFleeRateOf(p) ?? FLEE_SUCCESS_RATE) - fleeMalusOf(foe.beast.key));
  startBattle(s, {
    kind: SEAL_BATTLE_KIND, rules, player: playerUnit(p, flee), enemy: enemyUnit(foe.beast),
    meta: { sect: cfg.id, phase, key: foe.beast.key, name: foe.beast.name, tier: foe.beast.tier, day, n },
    seed: Math.floor(rand() * 0x7fffffff), rand
  });
  if (battleModeOf(p) === 'auto') { runAuto(s, events, undefined, rand); return; }
  events.push({ t: 'sys', text: '交手开始。每回合选一招；打不过可以「逃跑」——退下后山，不计出力。', ...at(p) });
}

/** 灵气回升 + 声势往守成走（一次写入按宗分账；数值夹在 0~100） */
function nudgeScope(s: GameState, cfg: SectConfig, spirit: number, faction: number): void {
  if (!spirit && !faction) return;
  const key = `sect:${cfg.id}` as const, v = worldScopeValues(s.world, key);
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  updateWorldScope(s.world, key, {
    ...(spirit ? { qingyun_spirit: clamp((v.qingyun_spirit ?? 70) + spirit) } : {}),
    ...(faction ? { sect_faction_balance: clamp((v.sect_faction_balance ?? 50) + faction) } : {})
  });
}

/** 出力前几名（出力多者在前，同分按 id；只给 id） */
export function topContributors(st: SectSealState, n = SEAL_RULES.topN): string[] {
  return Object.entries(st.contrib).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([id]) => id);
}

/** 压封印的战斗结算（会话层在结局时恰好调用一次；记录已从玩家身上摘下） */
function settleSuppress(s: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd): void {
  const p = s.player, m = rec.meta;
  const name = String(m['name'] ?? rec.state.enemy.name);
  const cfg = sectConfig(String(m['sect'] ?? ''));
  if (end !== 'player_won') {
    events.push({ t: 'bad', text: (end === 'player_fled' ? '你抽身退下后山。' : '你被' + name + '逼退了。') + '这一回不计出力。', ...at(p), memo: true });
    return;
  }
  const foe = sealEnemy(String(m['key'] ?? ''));
  events.push({ t: 'good', text: '你击退了' + name + '。', ...at(p) });
  /* 修为与掉落：与狩猎同一口径（修为 × (1 + 境界 × 0.1)；掉落一半几率） */
  const g = Math.round((foe?.beast.cult ?? 0) * (1 + p.realm * 0.1));
  const before = statSnap(p), reached = gainCult(p, g);
  const rand = seededRand('seal_loot', s.world.seed ?? 0, p.id, Number(m['day'] ?? 0), Number(m['n'] ?? 0));
  const drop = foe?.beast.drop;
  const got = drop && rand() < 0.5 ? drop : '';
  if (got) addItem(p, got, 1);
  events.push({ t: 'good', text: (g > 0 ? '修为 +' + g : '') + (got ? (g > 0 ? '，' : '') + '拾得：' + got : '') + '。', ...at(p), memo: true });
  for (const r of reached) events.push({ t: 'epic', text: text('breakthrough', { realm: r, player: p }), ...at(p), memo: true });
  if (reached.length) events.push({ t: 'epic', text: realmGainText(before, p), ...at(p), memo: true });
  if (!cfg || selectedSectId(p) !== cfg.id) return;

  const tier = m['tier'] === 'elite' ? 'elite' : 'normal';
  const phase = sealPhaseOf(s.world, cfg.id);
  const paid = (amount: number, tag: string) =>
    grant(beginContributionAction(p, events), 'event_reward', amount, `seal:${cfg.id}:${tag}:${m['day']}:${m['n']}`).ok;

  if (phase === 'resolved' || phase === 'dormant') {
    const ok = phase === 'resolved' && paid(SEAL_RULES.contribution.cleanup, 'cleanup');
    if(ok)recordStoryMaintenance(p,cfg,`seal:${cfg.id}:cleanup:${m['day']}:${m['n']}`,s.now??0);
    const receipt:GameEvent={ t: 'sys', text: phase === 'resolved' ? '封印已平，你清掉了一缕余孽。' + (ok ? '宗门贡献 +' + SEAL_RULES.contribution.cleanup + '。' : '') : '后山已经静下来了。', audience:'self', ...at(p) };
    if(ok)rememberStableSealSource(s.world,receipt,cfg,'maintenance');events.push(receipt);
    return;
  }

  const st = sectSeal(s.world, cfg.id), relief = SEAL_RULES.relief[tier], pressure0 = st.pressure;
  /* 卸压有下限（已过世界日 × minRise）：弟子再多也只能拖慢推档，剧情一定走得到唯一结局 */
  if (phase === 'critical') st.progress += relief;
  else st.pressure = Math.max(pressureFloor(st, s.world.day, SEAL_RULES.minRise, SEAL_RULES.pressureMax), st.pressure - relief);
  st.relief += relief;
  st.contrib[p.id] = (st.contrib[p.id] ?? 0) + relief;
  const grids = Math.floor(st.relief / SEAL_RULES.grid), newGrids = Math.max(0, grids - st.grids);
  st.grids = grids;
  markMetaChanged(s.world, 'seal');
  nudgeScope(s, cfg, newGrids * SEAL_RULES.gridSpirit, SEAL_RULES.factionNudge);
  const ok = paid(SEAL_RULES.contribution[tier], 'win');
  events.push({ t: 'good', text: '后山的纹路亮了一分。' + (phase === 'critical'
    ? '平息进度 +' + relief + '（' + Math.min(st.progress, SEAL_RULES.criticalGoal) + ' / ' + SEAL_RULES.criticalGoal + '）'
    /* 报实际卸掉的量（有下限时可能少于出力；压到底线就照实说「拖得住、压不回去」） */
    : pressure0 > st.pressure ? '封印压力 −' + (pressure0 - st.pressure) : '封印压力已压到这一档的底线，只拖得住、压不回去') + '；你累计出力 ' + st.contrib[p.id] + (ok ? '，宗门贡献 +' + SEAL_RULES.contribution[tier] : '') + '。', ...at(p), memo: true });
  if (newGrids > 0) events.push({ t: 'sys', text: fillSect(SEAL_TEXT.grid, cfg), audience: 'scene', loc: cfg.departments.backhill });

  /* ★ 唯一平息点：危急档满额 ⇒ 平息（runAction 串行，同一宗只会走进这里一次：之后档位已是 resolved） */
  if (phase === 'critical' && st.progress >= SEAL_RULES.criticalGoal) {
    updateWorldScope(s.world, `sect:${cfg.id}`, {}, 'resolved');
    nudgeLegacyAnomaly(s.world, cfg, SEAL_RULES.anomaly.resolved);
    st.resolvedDay = s.world.day;
    st.top = topContributors(st);
    /* ★ C2-48a：前三每人一条私有回执（各自真实事件 id 记事迹，默认匿名；见 sect-seal-deed-source） */
    rememberSealDeedSources(s.world, cfg, events);
    const receipt:GameEvent={ t: 'epic', text: fillSect(SEAL_TEXT.resolved, cfg), audience: 'world', delivery:{kind:'sect',id:cfg.id}, loc: cfg.departments.backhill };
    rememberStableSealSource(s.world,receipt,cfg,'resolution');events.push(receipt);
    events.push({ t: 'epic', text: '最后一道纹路在你掌下亮起。你是压住封印的人之一。', ...at(p), memo: true });
  }
}

registerBattleKind(SEAL_BATTLE_KIND, settleSuppress);
