/**
 * CH3-GOLDEN-CORE-01 · 请人护法与宗主报备（用户 2026-10-15：可以用积分叫他们来协助）。
 *  · `golden_guardian`：在护法人当面付酬劳（宗门贡献或中品灵石，按配置）预约；预约只在原地点、三个世界日内有效，护法人须仍在场；
 *  · `golden_permit`：向宗主报备（不收费），渡劫台上的阵盘与渡劫台管事的护法都以此为前提；
 *  · 护法人不替玩家挡雷，只在最后一波每道减伤（见 ch3-golden-tribulation.guardianCut），请人不等于必过。
 * 客户端不自报护法：雷劫结算只读这里的 `goldenGuardianOf`。
 */
import { registerAction } from '../action-kernel.ts';
import type { GameEvent, GameState, Player } from '../types.ts';
import { CH3_GOLDEN } from '../data/ch3-golden.ts';
import { GOLDEN_SECT_CAST, GUARDIAN_BOOKING_DAYS, guardianRows, type GuardianRow } from '../data/ch3-golden-npcs.ts';
import type { GuardianTier } from '../ch3-golden-tribulation.ts';
import { canChangeStones, changeStones } from '../stone-wallet.ts';
import { npcPresent } from '../sect-economy.ts';
import { sectRankOf } from '../sect-membership.ts';
import { selectedSectId } from '../sect-account.ts';
import { sectPlaceOf } from '../data/sects.ts';
import { beginContributionAction, contributionBalances, spend } from '../sect-contribution.ts';
import { worldDayOf } from '../cognition.ts';
import { staticNpcDef } from '../npc-registry.ts';
import { npcRankOf } from '../enemy-catalog.ts';
import { hasAdvancedStage, playerStage } from './player-stage.ts';
import { CH3_SCHOOL_ENABLED } from '../../shared/config.ts';
import { goldenCoreEnabled } from './golden-gate.ts';
import { parseGoldenRecord, type GoldenCoreRecord } from './golden-record.ts';
import type { GuardianEntryView } from '../../shared/foundation-view.ts';

const recordOf = (p: Player): GoldenCoreRecord => parseGoldenRecord(p.flags.goldenCore) ?? { v: 1, at: 0 };
const dayOf = (s: Pick<GameState, 'world'>): number => worldDayOf(s.world?.tick ?? 0);
export const SLOPE_LOC = 'gd_thunder_slope';

/** 渡劫台：宗门配置里的 cliff 职责地点（阵盘只在这里生效） */
export const onTribulationPlatform = (p: Pick<Player, 'loc'>): boolean => sectPlaceOf(p.loc)?.department === CH3_GOLDEN.platformDepartment;
/** 可以渡劫的专门地点：宗内渡劫台，或宗外借雷坡（这两处不要求是静修处） */
export const isTribulationSite = (p: Pick<Player, 'loc'>): boolean => onTribulationPlatform(p) || p.loc === SLOPE_LOC;

function ready(p: Player): string {
  if (!goldenCoreEnabled()) return '此事尚未开放。';
  try {
    if (!hasAdvancedStage(p)) return '修为尚浅。';
    const st = playerStage(p);
    return st.realmId === 'foundation' && st.layer === 9 ? '' : '护法只为筑基九层、将要结丹的人安排。';
  } catch { return '当前境界记录尚不支持此操作。'; }
}
/* 内门制度开启时，报备与渡劫台以晋内门为前提；默认随 CH3_SCHOOL_ENABLED，测试可显式开关 */
let innerRequired = CH3_SCHOOL_ENABLED;
export function setInnerRequirement(on: boolean): void { innerRequired = on === true; }
const sectIdOf = (p: Player): string | undefined => selectedSectId(p);

/* ---------- 师傅护法：师傅是谁、什么境界，由 game 层从师承账里读出（domain 不碰学堂 Repository），没有有效师承 ⇒ 没有这一档 ---------- */
export interface MentorGuardianSource { npcId: string; realm: number }
let mentorSource: ((p: Player, world: GameState['world']) => MentorGuardianSource | undefined) | undefined;
export function registerMentorGuardianSource(fn: typeof mentorSource): void { mentorSource = fn; }
/** 师傅按登记境界分档：到金丹按长辈算（减 12%），低于金丹是「心意大于实力」（减 4%）。师傅不收酬劳，也不要求报备。 */
const GOLDEN_RANK_MIN = 28;
function mentorRowOf(state: Pick<GameState, 'player' | 'world'>): GuardianRow | undefined {
  const m = state.world ? mentorSource?.(state.player, state.world) : undefined;
  return m ? { npcId: m.npcId, tier: npcRankOf(m.realm) >= GOLDEN_RANK_MIN ? 'elder' : 'master', fee: {}, permit: false } : undefined;
}
/** 师傅预约不绑地点：在师傅身边订下，渡劫时师傅自会赶到渡劫处；仍须师承有效、师傅未离世 */
export const MENTOR_FOLLOW_LOC = '*mentor';
const rowsOf = (state: Pick<GameState, 'player' | 'world'>): GuardianRow[] => { const m = mentorRowOf(state); return [...guardianRows(sectIdOf(state.player)), ...(m ? [m] : [])]; };
const isMentorRow = (state: Pick<GameState, 'player' | 'world'>, id: string): boolean => mentorRowOf(state)?.npcId === id;
const rowOf = (state: Pick<GameState, 'player' | 'world'>, id: string): GuardianRow | undefined => rowsOf(state).find(r => r.npcId === id);
const nameOf = (id: string): string => staticNpcDef(id)?.name ?? id;
const masterIdOf = (p: Player): string | undefined => GOLDEN_SECT_CAST[sectIdOf(p) ?? '']?.master.npcId;
const memberOk = (p: Player): boolean => !!sectRankOf(p);

/** 当前有效的护法档位：预约存在、仍在预约地点、护法人仍在场、未超期；否则 'none'。 */
export function goldenGuardianOf(state: Pick<GameState, 'player' | 'world'>): GuardianTier {
  const p = state.player, g = recordOf(p).guardian;
  if (!g || dayOf(state) - g.day > GUARDIAN_BOOKING_DAYS) return 'none';
  if (g.loc === MENTOR_FOLLOW_LOC) {
    const m = mentorRowOf(state), st = state.world?.npc[g.npcId];
    return isTribulationSite(p) && m?.npcId === g.npcId && st && !st.departed ? g.tier : 'none';
  }
  if (p.loc !== g.loc) return 'none';
  if (!npcPresent(state as GameState, g.npcId)) return 'none';
  return g.tier;
}
/** 是否已向宗主报备 */
export const hasPermit = (p: Player): boolean => recordOf(p).permit !== undefined;

/** 预约拒绝原因（空串 = 可以）。mode: contribution | stones */
export function goldenGuardianRefusal(state: Pick<GameState, 'player' | 'world'>, id: string, mode: string): string {
  const p = state.player, r = ready(p);
  if (r) return r;
  const row = rowOf(state, id);
  if (!row) return '此人不替人护法。';
  const here = isMentorRow(state, id) ? (() => { const st = state.world?.npc[id]; return !!st && !st.departed && st.loc === p.loc; })() : npcPresent(state as GameState, id);   /* 师傅是二阶人物，不在一阶职守名册里 */
  if (!here) return nameOf(id) + '此刻不在这里。';
  if (row.permit && !hasPermit(p)) return '须先向宗主报备，才能请渡劫台的人护法。';
  if (goldenGuardianOf(state) !== 'none') return '已有人为你护法，不必再请。';
  if (isMentorRow(state, id)) return mode === 'mentor' ? '' : '师傅不收酬劳。';
  if (mode === 'contribution') {
    if (row.fee.contribution === undefined) return nameOf(id) + '不收贡献。';
    if (!memberOk(p)) return '用贡献须是本宗弟子。';
    const avail = contributionBalances(p)?.available ?? 0;
    return avail >= row.fee.contribution ? '' : '可用贡献不足（需 ' + row.fee.contribution + '，现有 ' + avail + '）。';
  }
  if (mode === 'stones') {
    if (row.fee.midStones === undefined) return nameOf(id) + '不收灵石。';
    return canChangeStones(p, { mid: -row.fee.midStones }) ? '' : '中品灵石不足（需 ' + row.fee.midStones + '）。';
  }
  return '请选择付贡献或付中品灵石。';
}
export function goldenPermitRefusal(state: Pick<GameState, 'player' | 'world'>, id: string): string {
  const p = state.player, r = ready(p);
  if (r) return r;
  if (id !== masterIdOf(p)) return '报备须当面向本宗宗主。';
  if (!memberOk(p)) return '须是本宗弟子。';
  /* 外门弟子够不到宗主：开了内门制度的宗门，报备与渡劫台都以晋内门为前提；外门弟子可先去借雷坡，或先晋内门 */
  if (innerRequired && sectRankOf(p) !== 'inner') return '渡劫台只对内门弟子开放，须先晋为内门；外门弟子可先去宗外的借雷坡。';
  if (!npcPresent(state as GameState, id)) return '宗主此刻不在这里。';
  return '';
}

const say = (events: GameEvent[], p: Player, t: GameEvent['t'], text: string): void => { events.push({ t, text, actor: p.id, loc: p.loc, audience: 'self', memo: t !== 'sys' }); };

registerAction('golden_guardian', (state, events, action) => {
  const p = state.player, id = action.id ?? '', mode = action.text ?? '';
  const refusal = goldenGuardianRefusal(state, id, mode);
  if (refusal) { say(events, p, 'sys', refusal); return; }
  const row = rowOf(state, id)!;
  if (isMentorRow(state, id)) {
    const rec0 = recordOf(p);
    p.flags.goldenCore = { ...rec0, at: rec0.at || dayOf(state), guardian: { npcId: id, tier: row.tier, loc: MENTOR_FOLLOW_LOC, day: dayOf(state) } };
    say(events, p, 'good', nameOf(id) + '听完，没有多说：「到那天我自会赶到。' + GUARDIAN_BOOKING_DAYS + '日内你去渡劫台或借雷坡就是。」师傅护法不收酬劳，也只在最后一波替你分担，不替你挡雷。');
    state.acted = true;
    return;
  }
  if (mode === 'contribution') {
    const paid = spend(beginContributionAction(p, events), 'sect_exchange', row.fee.contribution!, 'guardian:' + id.replace(/[^a-zA-Z0-9_-]/g, ''));
    if (!paid.ok) { say(events, p, 'sys', '贡献账目无法结算，未请护法。'); return; }
  } else if (!changeStones(p, { mid: -row.fee.midStones! })) throw new Error('golden_guardian_stones_changed');
  const rec = recordOf(p);
  p.flags.goldenCore = { ...rec, at: rec.at || dayOf(state), guardian: { npcId: id, tier: row.tier, loc: p.loc, day: dayOf(state) } };
  say(events, p, 'good', nameOf(id) + '收下酬劳（' + (mode === 'contribution' ? row.fee.contribution + '点贡献' : row.fee.midStones + '中品灵石') + '），点了点头：「我在这里守着。' + GUARDIAN_BOOKING_DAYS + '日内，你就在此处渡劫。」护法只在最后一波替你分担，不替你挡雷。');
  state.acted = true;
});

registerAction('golden_permit', (state, events, action) => {
  const p = state.player, id = action.id ?? '';
  const refusal = goldenPermitRefusal(state, id);
  if (refusal) { say(events, p, 'sys', refusal); return; }
  const rec = recordOf(p);
  if (rec.permit !== undefined) { say(events, p, 'sys', '你已经报过备了，渡劫台随时可用。'); return; }
  p.flags.goldenCore = { ...rec, at: rec.at || dayOf(state), permit: dayOf(state) };
  say(events, p, 'good', nameOf(id) + '抬眼看了你一会儿：「渡劫台你可以用了，不收费。护法另算，自己去谈。」');
  state.acted = true;
});

/** 准备面板里的护法 / 报备条目（服务端算好，前端只显示并原样回传 action） */
export function guardianEntriesOf(state: Pick<GameState, 'player' | 'world'>): { permit: GuardianEntryView | null; guardians: GuardianEntryView[] } {
  const p = state.player, masterId = masterIdOf(p);
  const permit: GuardianEntryView | null = masterId ? (() => {
    const done = hasPermit(p), reason = done ? '' : goldenPermitRefusal(state, masterId);
    return { key: 'permit', npcId: masterId, name: nameOf(masterId), place: '主峰大殿', fee: '不收费', done, status: done ? 'done' : reason ? 'blocked' : 'available',
      ...(reason ? { reason } : {}), action: { type: 'golden_permit', id: masterId, text: '' } } as GuardianEntryView;
  })() : null;
  const booked = goldenGuardianOf(state);
  const guardians: GuardianEntryView[] = [];
  for (const row of rowsOf(state)) {
    if (isMentorRow(state, row.npcId)) {
      const reason = goldenGuardianRefusal(state, row.npcId, 'mentor');
      guardians.push({ key: 'guardian:' + row.npcId + ':mentor', npcId: row.npcId, name: nameOf(row.npcId), place: '师傅所在处（当面请）', fee: '师恩，不收酬劳',
        done: booked !== 'none' && recordOf(p).guardian?.npcId === row.npcId, status: reason ? 'blocked' : 'available', ...(reason ? { reason } : {}),
        action: { type: 'golden_guardian', id: row.npcId, text: 'mentor' } });
      continue;
    }
    const place = row.npcId === 'shoudeng' ? '借雷坡' : '渡劫台';
    for (const mode of ['contribution', 'stones'] as const) {
      const price = mode === 'contribution' ? row.fee.contribution : row.fee.midStones;
      if (price === undefined) continue;
      const reason = goldenGuardianRefusal(state, row.npcId, mode);
      guardians.push({ key: 'guardian:' + row.npcId + ':' + mode, npcId: row.npcId, name: nameOf(row.npcId), place, fee: price + (mode === 'contribution' ? ' 点贡献' : ' 中品灵石'),
        done: booked !== 'none' && recordOf(p).guardian?.npcId === row.npcId, status: reason ? 'blocked' : 'available', ...(reason ? { reason } : {}),
        action: { type: 'golden_guardian', id: row.npcId, text: mode } });
    }
  }
  return { permit, guardians };
}
