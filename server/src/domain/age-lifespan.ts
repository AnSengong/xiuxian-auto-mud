/**
 * 骨龄与寿元规则模块（纯函数、零 IO、确定性）。
 *
 * 规则口径：
 * - 混合流逝：世界日按 30 日 = 1 年缓慢推进（世界停走不补造年月），
 *   叠加闭关修炼、破境冲关、奇遇机缘等修仙大事显式流逝的月数。
 * - 境界寿元：凡人 80 岁起，随炼气 / 筑基 / 金丹 / 元婴 / 化神逐境增长，
 *   叠加灵根/体质先天微调、延寿丹药与奇遇增减寿。
 * - 先轻后重：第一阶段提供完整骨龄、寿元、人生阶段、延寿/损寿、托管红线与大限警示，
 *   不强制删档坐化（大限坐化与轮回留待下一阶段）。
 * - NPC 年岁：固定卡司与动态 NPC 均具确定性初始年岁与境界寿元，随世界日同步流逝。
 */
import type { Player, WorldState } from './types.ts';
import type { CultivationStage } from './cultivation/stage.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { parsePlayerDemographics } from './data/player-demographics.ts';
import { hashSeed, worldSeedOf } from './store.ts';

/** 世界钟自然流速：30 个世界日 = 1 年（12 个月）。 */
export const WORLD_DAYS_PER_YEAR = 30;
/** 一生借延寿丹药最多延寿的年数上限（突破境界不受此限）。 */
export const PILL_LIFESPAN_CAP_YEARS = 60;
/** 剩余寿元低于或等于此值视为「大限将至」，触发托管警示暂停。 */
export const LIFESPAN_WARNING_YEARS = 10;

export type LifeStageKey = 'youth' | 'prime' | 'mature' | 'middle' | 'elder' | 'twilight';

export const LIFE_STAGE_LABELS: Readonly<Record<LifeStageKey, string>> = Object.freeze({
  youth: '少年',
  prime: '风华',
  mature: '盛年',
  middle: '中年',
  elder: '暮年',
  twilight: '大限将至'
});

export interface LongevityPillSpec {
  readonly name: string;
  readonly years: number;
}

export const LONGEVITY_PILLS: Readonly<Record<string, LongevityPillSpec>> = Object.freeze({
  '长青灵露': { name: '长青灵露', years: 3 },
  '固元延寿丹': { name: '固元延寿丹', years: 10 }
});

export function longevityPillOf(name: string): LongevityPillSpec | undefined {
  return Object.hasOwn(LONGEVITY_PILLS, name) ? LONGEVITY_PILLS[name] : undefined;
}

export interface PlayerAgeRecord {
  /** 入世建号时的初始年龄（18..35 岁） */
  birthAge: number;
  /** 建号（或旧档首次启用本系统）时的世界日锚点 */
  birthWorldDay: number;
  /** 修炼/闭关/破境/奇遇等修仙大事额外流逝的月数 */
  eventMonths: number;
  /** 延寿丹、破境之外的奇遇/禁术带来的寿元上限修正（年，可正可负） */
  bonusLifespanYears: number;
  /** 累计已借延寿丹药获得的年数（上限 PILL_LIFESPAN_CAP_YEARS） */
  pillExtendedYears: number;
  /** 上次触发「寿元将尽」托管暂停时的剩余寿元（防无限死锁，寿元再降时重新提醒） */
  warnedAtRemaining?: number;
}

export interface PlayerAgeView {
  birthAge: number;
  ageYears: number;
  ageMonthsRemainder: number;
  totalMonths: number;
  ageLabel: string;
  lifespanMax: number;
  remainingYears: number;
  ratio: number;
  lifeStage: LifeStageKey;
  lifeStageLabel: string;
  nearLimit: boolean;
  limitReached: boolean;
  bonusLifespanYears: number;
  pillExtendedYears: number;
  pillCapYears: number;
  eventMonths: number;
  worldMonths: number;
  worldYearsElapsed: number;
}

export interface NpcAgeView {
  ageYears: number;
  lifespanMax: number;
  remainingYears: number;
  isCultivator: boolean;
  lifeStage: LifeStageKey;
  lifeStageLabel: string;
  ageLabel: string;
  agingNote: string;
}

export interface HonorificGuidance {
  npcCallsPlayer: string;
  playerCallsNpc: string;
  toneHint: string;
}

const ROOT_LIFESPAN_MOD: Readonly<Record<string, number>> = {
  wood: 8,
  water_wood: 5,
  crippled: 5,
  earth: 3,
  fire: -3,
  ice: -3
};

const BODY_LIFESPAN_MOD: Readonly<Record<string, number>> = {
  jade_marrow: 6,
  heavy_marrow: 5,
  pill_body: 4,
  calm_vein: 3
};

/** 固定核心卡司的入世初始年龄（世界第 1 日基准，与人设白描一致）。 */
const STATIC_NPC_BASE_AGE: Readonly<Record<string, number>> = {
  qier: 14,
  yinjie_dizi: 22,
  huolang: 32,
  chaposhi: 34,
  limubai: 36,
  qiaofu: 38,
  zhoudatyan: 41,
  zhaotieshan: 44,
  kaohe_zhishi: 46,
  wangzhanggui: 48,
  chenyaoshi: 62,
  xuanqingzi: 68,
  kaohe_zhanglao: 95,
  shenbo: 57,
  menghe: 39,
  luchi: 29
};

/** 部分固定 NPC 即使在凡俗地界也有修为/养身底蕴的寿元加成。 */
const STATIC_NPC_LIFESPAN_BONUS: Readonly<Record<string, number>> = {
  chenyaoshi: 12,
  zhaotieshan: 5,
  xuanqingzi: 45,
  limubai: 90,
  kaohe_zhanglao: 140
};

export function parsePlayerAgeRecord(raw: unknown): PlayerAgeRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const birthAge = r.birthAge;
  const birthWorldDay = r.birthWorldDay;
  const eventMonths = r.eventMonths;
  const bonusLifespanYears = r.bonusLifespanYears;
  const pillExtendedYears = r.pillExtendedYears;
  const warnedAtRemaining = r.warnedAtRemaining;
  if (typeof birthAge !== 'number' || !Number.isInteger(birthAge) || birthAge < 12 || birthAge > 60) return undefined;
  if (typeof birthWorldDay !== 'number' || !Number.isInteger(birthWorldDay) || birthWorldDay < 1) return undefined;
  if (typeof eventMonths !== 'number' || !Number.isInteger(eventMonths) || eventMonths < 0 || eventMonths > 1_000_000) return undefined;
  if (typeof bonusLifespanYears !== 'number' || !Number.isInteger(bonusLifespanYears) || bonusLifespanYears < -500 || bonusLifespanYears > 2000) return undefined;
  if (typeof pillExtendedYears !== 'number' || !Number.isInteger(pillExtendedYears) || pillExtendedYears < 0 || pillExtendedYears > PILL_LIFESPAN_CAP_YEARS) return undefined;
  if (warnedAtRemaining !== undefined && (typeof warnedAtRemaining !== 'number' || !Number.isInteger(warnedAtRemaining) || warnedAtRemaining < 0 || warnedAtRemaining > 2000)) {
    return undefined;
  }
  return {
    birthAge,
    birthWorldDay,
    eventMonths,
    bonusLifespanYears,
    pillExtendedYears,
    ...(warnedAtRemaining !== undefined ? { warnedAtRemaining } : {})
  };
}

/** 惰性补齐玩家年龄档案（兼容旧档，不改随机序列）。 */
export function ensurePlayerAgeRecord(p: Player, worldDay = 1): PlayerAgeRecord {
  const existing = parsePlayerAgeRecord(p.flags.ageRecord);
  if (existing) {
    p.flags.ageRecord = existing;
    return existing;
  }
  const demo = parsePlayerDemographics(p.flags.demographics);
  const rec: PlayerAgeRecord = {
    birthAge: demo?.age ?? 20,
    birthWorldDay: Math.max(1, Math.trunc(Number.isFinite(worldDay) ? worldDay : 1)),
    eventMonths: 0,
    bonusLifespanYears: 0,
    pillExtendedYears: 0
  };
  p.flags.ageRecord = rec;
  return rec;
}

/** 境界对应的基础寿元上限（年）。 */
export function realmBaseLifespanYears(stage: CultivationStage): number {
  switch (stage.realmId) {
    case 'mortal': return 80;
    case 'qi': return 100 + stage.layer * 4;           // 104 .. 136
    case 'foundation': return 200 + stage.layer * 10;  // 210 .. 290
    case 'golden': return 480 + stage.layer * 25;      // 505 .. 705
    case 'nascent': return 950 + stage.layer * 50;     // 1000 .. 1400
    case 'spirit': return 1800 + stage.layer * 100;    // 1900 .. 2700
    default: return 80;
  }
}

export function innateLifespanMod(root: string, body: string): number {
  return (ROOT_LIFESPAN_MOD[root] ?? 0) + (BODY_LIFESPAN_MOD[body] ?? 0);
}

export function classifyLifeStage(ageYears: number, lifespanMax: number): LifeStageKey {
  const remaining = Math.max(0, lifespanMax - ageYears);
  if (remaining <= LIFESPAN_WARNING_YEARS) return 'twilight';
  const ratio = lifespanMax > 0 ? ageYears / lifespanMax : 1;
  if (ratio >= 0.80) return 'elder';
  if (ratio >= 0.55) return 'middle';
  if (ageYears < 25) return 'youth';
  if (ageYears < 45 || ratio < 0.35) return 'prime';
  return 'mature';
}

export function worldElapsedMonths(birthWorldDay: number, worldDay: number): number {
  const diffDays = Math.max(0, Math.trunc(worldDay) - Math.trunc(birthWorldDay));
  return Math.floor((diffDays * 12) / WORLD_DAYS_PER_YEAR);
}

export function formatAgeLabel(ageYears: number, remainderMonths = 0): string {
  return remainderMonths > 0 ? `${ageYears}岁${remainderMonths}月` : `${ageYears}岁`;
}

/** 纯只读计算玩家当前骨龄与寿元视图（不修改 Player）。 */
export function playerAgeViewOf(p: Player, worldDay = 1): PlayerAgeView {
  const safeDay = Math.max(1, Math.trunc(Number.isFinite(worldDay) ? worldDay : 1));
  const rec = parsePlayerAgeRecord(p.flags.ageRecord) ?? {
    birthAge: parsePlayerDemographics(p.flags.demographics)?.age ?? 20,
    birthWorldDay: safeDay,
    eventMonths: 0,
    bonusLifespanYears: 0,
    pillExtendedYears: 0
  };
  const stage = playerStage(p);
  const worldMonths = worldElapsedMonths(rec.birthWorldDay, safeDay);
  const totalMonths = rec.birthAge * 12 + worldMonths + rec.eventMonths;
  const ageYears = Math.floor(totalMonths / 12);
  const ageMonthsRemainder = totalMonths % 12;
  const baseMax = realmBaseLifespanYears(stage);
  const innate = innateLifespanMod(p.root, p.body);
  const lifespanMax = Math.max(1, baseMax + innate + rec.bonusLifespanYears);
  const remainingYears = Math.max(0, lifespanMax - ageYears);
  const ratio = lifespanMax > 0 ? Number((ageYears / lifespanMax).toFixed(3)) : 1;
  const lifeStage = classifyLifeStage(ageYears, lifespanMax);
  return {
    birthAge: rec.birthAge,
    ageYears,
    ageMonthsRemainder,
    totalMonths,
    ageLabel: formatAgeLabel(ageYears, ageMonthsRemainder),
    lifespanMax,
    remainingYears,
    ratio,
    lifeStage,
    lifeStageLabel: LIFE_STAGE_LABELS[lifeStage],
    nearLimit: remainingYears <= LIFESPAN_WARNING_YEARS,
    limitReached: remainingYears <= 0,
    bonusLifespanYears: rec.bonusLifespanYears,
    pillExtendedYears: rec.pillExtendedYears,
    pillCapYears: PILL_LIFESPAN_CAP_YEARS,
    eventMonths: rec.eventMonths,
    worldMonths,
    worldYearsElapsed: Math.floor(worldMonths / 12)
  };
}

/** 修炼 / 闭关 / 破境等显式推进修仙岁月（单位：月）。 */
export function advancePlayerEventMonths(p: Player, worldDay: number, months: number): PlayerAgeView {
  const rec = ensurePlayerAgeRecord(p, worldDay);
  const add = Number.isFinite(months) ? Math.max(0, Math.trunc(months)) : 0;
  if (add > 0) rec.eventMonths = Math.min(1_000_000, rec.eventMonths + add);
  return playerAgeViewOf(p, worldDay);
}

/** 奇遇或秘法直接增减寿元上限（单位：年，正数延寿，负数损寿）。 */
export function adjustPlayerLifespan(
  p: Player,
  worldDay: number,
  deltaYears: number
): { before: PlayerAgeView; after: PlayerAgeView; delta: number } {
  const rec = ensurePlayerAgeRecord(p, worldDay);
  const before = playerAgeViewOf(p, worldDay);
  const delta = Number.isFinite(deltaYears) ? Math.trunc(deltaYears) : 0;
  rec.bonusLifespanYears = Math.max(-500, Math.min(2000, rec.bonusLifespanYears + delta));
  const after = playerAgeViewOf(p, worldDay);
  if (!after.nearLimit && rec.warnedAtRemaining !== undefined) {
    delete rec.warnedAtRemaining;
  }
  return { before, after, delta };
}

/** 服用延寿丹药：先判上限再写入，超限时原样拒收不扣丹。 */
export function applyLongevityPill(
  p: Player,
  worldDay: number,
  itemName: string
): { ok: true; granted: number; before: PlayerAgeView; after: PlayerAgeView } | { ok: false; reason: 'not_pill' | 'pill_cap_reached'; cap: number } {
  const pill = longevityPillOf(itemName);
  if (!pill) return { ok: false, reason: 'not_pill', cap: PILL_LIFESPAN_CAP_YEARS };
  const rec = ensurePlayerAgeRecord(p, worldDay);
  const room = PILL_LIFESPAN_CAP_YEARS - rec.pillExtendedYears;
  if (room <= 0) return { ok: false, reason: 'pill_cap_reached', cap: PILL_LIFESPAN_CAP_YEARS };
  const before = playerAgeViewOf(p, worldDay);
  const granted = Math.min(pill.years, room);
  rec.pillExtendedYears += granted;
  rec.bonusLifespanYears = Math.min(2000, rec.bonusLifespanYears + granted);
  const after = playerAgeViewOf(p, worldDay);
  if (!after.nearLimit && rec.warnedAtRemaining !== undefined) {
    delete rec.warnedAtRemaining;
  }
  return { ok: true, granted, before, after };
}

/** 破境后同步清理不再紧迫的大限提醒，并返回寿元增长提示文案。 */
export function lifespanBreakthroughNote(before: PlayerAgeView, p: Player, worldDay: number): string {
  const after = playerAgeViewOf(p, worldDay);
  const rec = p.flags.ageRecord ? parsePlayerAgeRecord(p.flags.ageRecord) : undefined;
  if (rec && !after.nearLimit && rec.warnedAtRemaining !== undefined) {
    delete rec.warnedAtRemaining;
    p.flags.ageRecord = rec;
  }
  const gain = after.lifespanMax - before.lifespanMax;
  if (gain <= 0) return '';
  return `寿元增至 ${after.lifespanMax} 岁（+${gain} 年），现年 ${after.ageLabel}`;
}

/** 判断托管是否应当因「寿元将尽」暂停提醒（避免重复死锁：同一剩余寿元只拦一次，再降再拦）。 */
export function shouldPauseForLifespan(p: Player, worldDay: number): boolean {
  const view = playerAgeViewOf(p, worldDay);
  if (!view.nearLimit) return false;
  const rec = parsePlayerAgeRecord(p.flags.ageRecord);
  if (!rec) return true;
  return rec.warnedAtRemaining === undefined || view.remainingYears < rec.warnedAtRemaining;
}

export function markLifespanWarned(p: Player, worldDay: number): void {
  const rec = ensurePlayerAgeRecord(p, worldDay);
  const view = playerAgeViewOf(p, worldDay);
  rec.warnedAtRemaining = view.remainingYears;
}

/* ================= NPC 年岁与寿元（纯确定性派生） ================= */

function npcLifespanBaseByRealm(realm: number): number {
  const r = Math.max(0, Math.trunc(realm || 0));
  if (r <= 0) return 80;
  if (r <= 9) return 100 + r * 4;
  if (r <= 18) return 200 + (r - 9) * 10;
  return 480 + Math.min(9, r - 18) * 25;
}

/** 计算 NPC 当前年岁与寿元状态（纯函数，随世界日同步流逝，凡人渐老、修士长寿）。
 *  对于已落户的动态 NPC（`w.npcDefs[npcId].identity`），优先以冻结档案里的 `age0` 与 `birthTick`
 *  作为唯一年岁真相，保证与 `npc_persona_seed` 人设描述、场景卡、羁绊及自由对话完全一致。 */
export function npcAgeProfileOf(
  w: WorldState,
  npcId: string,
  realm = 0
): NpcAgeView {
  const safeRealm = Math.max(0, Math.trunc(realm || 0));
  const seed = hashSeed(worldSeedOf(w), 'npc-age-v1', npcId);
  let baseAge = STATIC_NPC_BASE_AGE[npcId];
  let anchorDay = 1;
  if (baseAge === undefined) {
    const dynIdentity = w.npcDefs?.[npcId]?.identity;
    if (dynIdentity && Number.isInteger(dynIdentity.age0) && dynIdentity.age0 >= 1 && dynIdentity.age0 <= 1000) {
      baseAge = dynIdentity.age0;
      const bt = Number.isFinite(dynIdentity.birthTick) ? Math.max(0, Math.trunc(dynIdentity.birthTick)) : 0;
      anchorDay = Math.floor(bt / 12) + 1;
    } else if (safeRealm <= 0) {
      baseAge = 18 + (seed % 41);          // 凡人 18..58
    } else if (safeRealm <= 9) {
      baseAge = 22 + (seed % 50);          // 炼气 22..71
    } else {
      baseAge = 45 + (seed % 115);         // 筑基及以上 45..159
    }
  }
  const elapsedYears = Math.floor(Math.max(0, Math.trunc(w.day || 1) - anchorDay) / WORLD_DAYS_PER_YEAR);
  const ageYears = baseAge + elapsedYears;
  const isCultivator = safeRealm >= 1 || npcId === 'xuanqingzi' || npcId === 'limubai' || npcId === 'kaohe_zhanglao';
  const lifespanMax = npcLifespanBaseByRealm(safeRealm) + (STATIC_NPC_LIFESPAN_BONUS[npcId] ?? 0);
  const remainingYears = Math.max(0, lifespanMax - ageYears);
  const lifeStage = classifyLifeStage(ageYears, lifespanMax);
  let agingNote = '精力尚健';
  if (isCultivator) {
    if (lifeStage === 'twilight') agingNote = '道寿渐尽，气机微沉';
    else if (lifeStage === 'elder') agingNote = '苦修多年，鬓角微霜';
    else agingNote = '灵气养身，容颜如昔';
  } else {
    if (lifeStage === 'twilight') agingNote = '年迈体衰，步履迟缓';
    else if (lifeStage === 'elder') agingNote = '两鬓渐霜，已显老态';
    else if (lifeStage === 'middle') agingNote = '眉间渐添风霜';
    else if (lifeStage === 'youth') agingNote = '年少气盛';
    else agingNote = '凡尘盛年';
  }
  return {
    ageYears,
    lifespanMax,
    remainingYears,
    isCultivator,
    lifeStage,
    lifeStageLabel: LIFE_STAGE_LABELS[lifeStage],
    ageLabel: `${ageYears}岁`,
    agingNote
  };
}

/** 推算 NPC 对玩家的自然称呼与叙事语气指引（修仙界达者为先，凡俗论齿）。 */
export function honorificGuidanceOf(params: {
  npcAge: number;
  npcRealm: number;
  playerAge: number;
  playerRealm: number;
  playerGender?: '男' | '女';
}): HonorificGuidance {
  const { npcAge, npcRealm, playerAge, playerRealm, playerGender } = params;
  const ageDiff = npcAge - playerAge;
  const realmDiff = playerRealm - npcRealm;

  if (realmDiff >= 4 || (npcRealm === 0 && playerRealm >= 3)) {
    return {
      npcCallsPlayer: playerAge >= 50 || realmDiff >= 6 ? '前辈' : '道长',
      playerCallsNpc: npcAge >= 55 && npcRealm === 0 ? '老丈' : '阁下',
      toneHint: '对方境界明显高于己方，言语宜带敬意'
    };
  }
  if (realmDiff <= -4) {
    return {
      npcCallsPlayer: playerAge < 25 ? (playerGender === '女' ? '小姑娘' : '小友') : '小友',
      playerCallsNpc: '前辈',
      toneHint: '己方修为高出一筹，语气从容提点'
    };
  }
  if (ageDiff >= 18) {
    return {
      npcCallsPlayer: playerAge < 25 ? (playerGender === '女' ? '姑娘' : '后生') : '小友',
      playerCallsNpc: npcRealm >= 1 ? '前辈' : '老丈',
      toneHint: '长者看年轻后生，言语多几分阅历与照拂'
    };
  }
  if (ageDiff <= -18) {
    return {
      npcCallsPlayer: playerRealm >= 1 ? '前辈' : '老丈',
      playerCallsNpc: '小友',
      toneHint: '后生面对年长者，称呼宜客气恭敬'
    };
  }
  return {
    npcCallsPlayer: playerRealm >= 1 && npcRealm >= 1 ? '道友' : (playerGender === '女' ? '姑娘' : '兄台'),
    playerCallsNpc: playerRealm >= 1 && npcRealm >= 1 ? '道友' : '兄台',
    toneHint: '年岁与辈分相近，平辈论交'
  };
}
