/**
 * ★ C2-64 外门小比 —— 配置与文案（规则在 `domain/sect-arena.ts`，编排在 `actions/fight.ts`）。
 *
 * 一届 = 7 个世界日（与 C2-46 宗门近况同一把尺）：届内可依次挑战名单上的每位同门，
 * 每人限一次；全部交过手 = 本届收场，下一届再开。名次按本届胜场算（全胜头名）。
 *
 * 名单挂在**宗门配置**上（`SectConfig.arena`，见 data/sects.ts）：换人 / 加人 / 第二宗
 * 只改配置，规则代码一行不动（D-275）。对手显示名从该宗 NPC 定义取，战斗数值由
 * `layerBaseline(level)` 生成（与 C2-25a 敌人同一套基线，不手写）。
 *
 * 边界（COMBAT-COMPARE §7 + C2-64 工单）：
 *   · 不致死（`nonlethal`）—— 输了只影响名次，不死也不掉资源；
 *   · 按**满状态**上台、打完气血 / 灵力恢复到开打前（C2-06 的 `restoreAfter`）；
 *   · 可逃 = 认输 = 败；照面上限 10（候选数，非定稿）；
 *   · 禁丹药与战斗数值改造**不做**（D-273 暂缓）；章末剧情固定场归主线（C2-60 / 65）。
 */

/** 一届几个世界日（与 C2-46 公告同一个数） */
export const ARENA_INTERVAL_DAYS = 7;
/** 一场切磋的照面上限（COMBAT-COMPARE §7「候选 10」；试炼是 6 个照面） */
export const ARENA_MAX_ROUNDS = 10;
/** 一届最多几位对手（同时是存档里胜负条目的上限，防坏档撑爆） */
export const ARENA_MAX_FOES = 8;

/**
 * 一位小比对手：只引用**本宗** NPC（npcId）与一个境界数（level）。
 * 数值与显示名都不在这里写死 —— 名字从该宗 `npcs` 取，气血 / 攻伐由基线生成。
 */
export interface SectArenaFoe { npcId: string; level: number }
/** 一宗的的小比配置；没配 = 本宗不办小比（第二宗只加这一项即生效） */
export interface SectArenaConfig { foes: readonly SectArenaFoe[] }

/**
 * 一届的记法（本宗账里的一格：`flags.chapter2.sect.arena` / `accounts[sectId].sect.arena`）。
 * `round` 是届号（floor(世界日 / 7)）；`wins` / `losses` 是本届已交过手的对手 npcId。
 * 解析失败整份丢弃（`chapter2.parseChapter2` 的纪律：坏档不半信）。
 */
export interface ArenaRecord { round: number; wins: string[]; losses: string[] }

/* ================= 文案（唯一出处） ================= */

/** 开打（combat_start，第二人称） */
export const ARENA_OPEN_TEXT = (name: string): string =>
  '你踏上小比场。围着的同门让开一片空地——' + name + '从对面走上来，抱拳站定。';
/** 开打（同地点第三人称通报） */
export const ARENA_OPEN_SCENE = (player: string, name: string): string =>
  player + '在小比场上与' + name + '动上了手。';
/** 结局（胜） */
export const ARENA_WIN_TEXT = (name: string): string => '你胜了' + name + '。场边有人低低喝了句彩。';
/** 结局（负） */
export const ARENA_LOSE_TEXT = (name: string): string => '你败下阵来。' + name + '收了手，朝你点了点头。';
/** 结局（认输退场） */
export const ARENA_YIELD_TEXT = (name: string): string => '你抱拳认输。' + name + '也不为难，退开了半步。';
/** 结局（照面用尽，未分胜负） */
export const ARENA_DRAW_TEXT = (name: string): string => '照面用尽，这一场没能分出胜负，' + name + '收了手。';
/** 结局（第三人称，给同地点的人） */
export const ARENA_END_SCENE = (player: string, name: string, win: boolean): string =>
  win ? player + '在小比场上胜了' + name + '。' : player + '的小比这一场，没能胜' + name + '。';
/** 每场之后的进度行 */
export const ARENA_PROGRESS_TEXT = (met: number, total: number, wins: number): string =>
  '本届已交手 ' + met + '/' + total + '，胜 ' + wins + ' 场。';
/** 本届收场（含名次与下一届） */
export function ARENA_ROUND_CLOSED_TEXT(rank: number | null, wins: number, total: number, nextDay: number): string {
  const placing = rank === null ? '榜上无名' : rank === 1 ? '头名' : '第 ' + rank + ' 名';
  return '本届小比收场：' + total + ' 位对手胜了 ' + wins + ' 位 —— ' + placing + '。下一届在世界第 ' + nextDay + ' 日。';
}

/** 拒绝上场的理由（闭集）→ 文案 */
export const ARENA_REFUSAL_TEXT = Object.freeze({
  not_member: '小比场只认本门弟子。',
  not_outer: '这是外门弟子的小比，你先把记名弟子的功课做完。',
  not_here: '小比不在这里。',
  no_roster: '本门这一届没有排小比。',
  finished: '本届小比你已经收场了，等下一届吧。',
  unknown_foe: '场上没有这个人。',
  already_met: '你本届已经跟他交过手了。'
} as const);
export type ArenaRefusal = keyof typeof ARENA_REFUSAL_TEXT;

/* ================= 切磋文案池（人形对手；野物池的「它 / 獠牙」用在这里出戏） ================= */

/** 我打中他 */
export const ARENA_MY_HIT: readonly string[] = Object.freeze([
  '你抢进半步，一记挂在他的腕上。',
  '你虚点一下，回头正落在他肩侧。',
  '你侧身让开来势，顺势推了他一个趔趄。',
  '你矮身欺进，掌缘扫过他的肋下。',
  '你看准他换气的空当，欺身一撞。',
  '你回手一带，他立足不稳，连退两步。',
  '你沉肩顶上去，正撞在他胸口。',
  '你抬手一架，借力把他拨得偏了身位。'
]);
/** 我打空 */
export const ARENA_MY_MISS: readonly string[] = Object.freeze([
  '你这一下递得快了，擦着他的衣角落了空。',
  '他侧身让开，你一掌走空。',
  '你变招稍迟，被他看破。',
  '你收势不及，空耗了一分力气。',
  '你假意上步，他没上当，这一下只得收回。'
]);
/** 他打中我（接在对手名字后面） */
export const ARENA_FOE_HIT: readonly string[] = Object.freeze([
  '欺身进招，掌风扫过你的肩头。',
  '一记冲拳递到，你架得手臂发麻。',
  '侧身让过你的来势，反手拍在你背上。',
  '欺进一步，封住了你的手。',
  '使一个巧劲，把你带得横移半步。',
  '抬肘一格，撞得你连退数步。',
  '抢在你前头出手，逼得你回防。',
  '沉步一推，你脚下浮动，险险站住。'
]);
/** 他打空（接在对手名字后面） */
export const ARENA_FOE_MISS: readonly string[] = Object.freeze([
  '这一下抢得太急，被你让开了。',
  '招式用老，收手退开半步。',
  '一拳打空，肩头的空门又很快守住。',
  '脚下一滑，这一下失了准头。',
  '被你一格，手臂荡了开去。'
]);
