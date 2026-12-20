/**
 * ★ **T-174a 精力 · T-174d 赶路有路程** —— 玩家自己的时间（设计稿 `docs/TIME-MODEL-SPEC.md` §2.2 / §3.2）。
 *
 * AnSen 2026-10-01：「世界时间只按真实时间走，玩家的动作只消耗自己的精力，说话不耗时。引入精力吧。」
 * 「赶路每格 5 秒吧。」「后期有了交通工具就可以更短一些。」
 *
 * 本模块是**唯一出处**：数值、消耗表、结算、视图都在这里；纯函数，`now`（墙钟毫秒）一律由调用方注入
 * （领域层不读时钟 —— 与 `freeDialogue` 等由装配层注入的布尔同一条纪律）。
 *
 * ⚠️ **开关语义**：`GameState.now` 有值 ⇒ 精力与路程生效（生产由 runtime 注入）；没有 ⇒ 整套**惰性**
 * （不扣、不回、赶路照旧一口气走完）。parity 探针与历史用例不注入 ⇒ 行为逐字节不变。
 *
 * 存储：玩家私有的 `flags.stamina` / `flags.journey`（JSON，读取白名单在 player-repo；**不改表结构**）。
 */
import type { Action, ExitDir, Player } from './types.ts';
import { advancedEffectsOf } from './cultivation/stage-effects.ts';
import { LOCATIONS } from './world-data.ts';
/* ★ T-183：测试环境的玩家侧时间加速（缺省 1 ⇒ 下面几个数与改动前逐字节相同） */
import { PLAYER_TIME_SCALE } from '../shared/config.ts';

/** ★ T-183：按测试加速倍数缩短一段真实时间（倍数 1 ⇒ 原值） */
export function playerTimeScaled(ms: number): number {
  return PLAYER_TIME_SCALE === 1 ? ms : Math.max(1, Math.round(ms / PLAYER_TIME_SCALE));
}

/* ================= 数值（设计稿 §2.2，AnSen 2026-10-01「都按推荐」） ================= */

/** 精力上限（新角色满格开局；存量角色没有记录 ⇒ 视为满格）。
    ★ T-195 / D-213（AnSen 2026-10-02：「减少到 60，修炼消耗的精力提高」）：100 → 60 —— 修为涨得太快，用精力把修炼的节奏压下来。 */
export const STAMINA_MAX = 60;
/** C2-12: base cap for mortals/entry; later layers grow by five, through the chapter-two cap. */
export function staminaMaxOf(p: Pick<Player, 'realm' | 'cultivation'>): number {
  const realm = Number.isSafeInteger(p.realm) ? Math.max(0, Math.min(9, p.realm)) : 0;
  return STAMINA_MAX + Math.max(0, realm - 1) * 5 + (advancedEffectsOf(p)?.staminaBonus ?? 0);
}
/** T-195 之前的上限 —— 只用来认旧档（61~100 夹到 60，超过它才算坏值） */
export const LEGACY_STAMINA_MAX = 100;
/** 自然回复：每分钟 2 点 ⇒ 每 30 秒 1 点（★ T-195：空槽约 30 分钟回满；离线照回，按墙钟结算） */
export const STAMINA_MS_PER_POINT = playerTimeScaled(30_000);
/** 歇息额外回的精力 */
export const REST_STAMINA_BONUS = 10;
/** 歇息回精力的冷却（墙钟）—— 不设冷却的话「连点歇息」就是无限精力 */
export const REST_STAMINA_COOLDOWN_MS = playerTimeScaled(60_000);

/**
 * 各动作耗多少精力（**唯一出处**；表里没有的 = 0：说话 · 观察 · 买卖 · 佩戴 · 服药 · 奇遇选择 · 章内对话）。
 * 赶路不在表里：它按**实际走过的格数**逐格扣（`settleJourney`）。
 */
export const STAMINA_COST: Readonly<Partial<Record<Action['type'], number>>> = {
  move: 1,
  explore: 4,
  search: 6,
  cultivate: 10,     /* ★ T-195：5 → 10（满格打坐 6 次） */
  learn: 5,
  hunt: 10,
  fight: 10,
  meditate: 30,      /* ★ T-195：15 → 30（仍是打坐的 3 倍；满格闭关 2 次） */
  practice: 5,
  sect_work: 5,
  sect_settle_lesson: 5,
  /* ★ C2-80 / D-M3P-01：秘境入境与每深入一处（离开、出招不耗） */
  secret_enter: 10,
  secret_step: 4,
  /* ★ C2-62：后山压封印每回（出招 / 逃跑不另耗） */
  seal_suppress: 6
};

/** 赶路每格的路程（墙钟毫秒）—— AnSen 2026-10-01：「赶路每格 5 秒吧」 */
export const JOURNEY_STEP_MS = playerTimeScaled(5_000);

/**
 * 这名玩家赶路每格要多久。**交通工具的落点**（AnSen：「后期有了交通工具就可以更短一些」）——
 * 将来坐骑 / 船只在这里按玩家状态缩短，调用方一律经它取，不各自写 5 秒。
 */
export function journeyStepMsOf(_p: Player): number {
  return JOURNEY_STEP_MS;
}

/* ================= 存储形状与解析（库里的值不可信） ================= */

export interface StaminaRecord {
  /** 记账时的精力值（0..MAX 的整数） */
  v: number;
  /** 记账时刻（墙钟毫秒）。自然回复从这里起算 */
  at: number;
  /** 上次歇息回精力的时刻（冷却用） */
  restAt?: number;
}

export interface JourneyRecord {
  /** 目的地 */
  to: string;
  /** 逐格方向（`visitedRoute` 的结果，出发时冻结） */
  route: ExitDir[];
  /** 已经走完几格 */
  done: number;
  /** 出发时刻（墙钟毫秒） */
  startAt: number;
  /** 每格多久（出发时冻结：路上换了坐骑也不改这一趟） */
  stepMs: number;
  /** ★ C2-24：坐车马；★ FLYING-SWORD-01：御剑。两者的精力（御剑还有灵力、耐久）都在出发时一次付清，路上逐格不再扣 */
  mode?: 'carriage' | 'sword';
  /**
   * ★ **C2-52d：这一趟还带着一个人**（护送"真跟随"，AnSen 2026-10-09 批的方案②＝行程绑定）。
   *
   * 语义：每走完一格，`settleJourney` 把这位 NPC 的 `loc` 也挪到玩家所在（`actions/travel.ts`）。
   * **只在这次行程里改他**，不动世界钟语义 —— 行程结束后他照旧按 `npc-schedule` 的排班走回本职（天然"归位"）。
   * 旧档没有这个键 ⇒ 普通行程（`undefined`），行为逐字节不变。
   */
  escort?: { npcId: string; questId?: string };
}

const DIRS: ReadonlySet<string> = new Set(['n', 's', 'e', 'w']);
const isMs = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function parseStamina(raw: unknown, realm = 0, cultivation?: Player['cultivation']): StaminaRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  /* T-195/C2-12: values up to the old cap remain valid; clamp to this character's cap,
     retaining timestamps and rest cooldown. Without realm context, keep the old mortal behavior. */
  if (typeof r['v'] !== 'number' || !Number.isInteger(r['v']) || r['v'] < 0 || r['v'] > Math.max(LEGACY_STAMINA_MAX, staminaMaxOf({ realm, cultivation }))) return null;
  if (!isMs(r['at'])) return null;
  return { v: Math.min(staminaMaxOf({ realm, cultivation }), r['v']), at: r['at'], ...(isMs(r['restAt']) ? { restAt: r['restAt'] } : {}) };
}

export function parseJourney(raw: unknown): JourneyRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['to'] !== 'string' || !r['to']) return null;
  if (!Array.isArray(r['route']) || !r['route'].length || !r['route'].every((d) => typeof d === 'string' && DIRS.has(d))) return null;
  const route = r['route'] as ExitDir[];
  if (typeof r['done'] !== 'number' || !Number.isInteger(r['done']) || r['done'] < 0 || r['done'] >= route.length) return null;
  if (!isMs(r['startAt']) || typeof r['stepMs'] !== 'number' || !(r['stepMs'] > 0)) return null;
  /* ★ C2-52d：随行的人（坏值只丢这一个字段 —— 与 `mode` 同一条宽容口径，绝不因为它废掉整段行程） */
  const escortRaw = r['escort'];
  const escortId = escortRaw && typeof escortRaw === 'object'
    ? (escortRaw as { npcId?: unknown }).npcId : undefined;
  const questId = escortRaw && typeof escortRaw === 'object' ? (escortRaw as { questId?: unknown }).questId : undefined;
  const escort = !Array.isArray(escortRaw) && typeof escortId === 'string' && escortId.trim() !== ''
    ? { npcId: escortId, ...(typeof questId === 'string' && questId.trim() ? { questId } : {}) } : undefined;
  return { to: r['to'], route, done: r['done'], startAt: r['startAt'], stepMs: r['stepMs'], ...(r['mode'] === 'carriage' || r['mode'] === 'sword' ? { mode: r['mode'] as 'carriage' | 'sword' } : {}), ...(escort ? { escort } : {}) };
}

/* ================= 结算（纯函数，`now` 注入） ================= */

/** 此刻的精力（只读：记账值 + 自然回复，封顶）。没有记录 ⇒ 满格 */
export function staminaOf(p: Player, now: number): number {
  const rec = p.flags.stamina;
  const max = staminaMaxOf(p);
  if (!rec) return max;
  const gained = now > rec.at ? Math.floor((now - rec.at) / STAMINA_MS_PER_POINT) : 0;
  return Math.min(max, rec.v + gained);
}

/**
 * 把自然回复记进账（写 `flags.stamina`）。**零头保留**：记账时刻只前进"已经兑现的整点"那么多，
 * 否则每次结算都会把不到 30 秒的那一截吃掉（频繁轮询的人反而回得慢）。满格时记账时刻贴到 `now`。
 */
export function settleStamina(p: Player, now: number): number {
  const rec = p.flags.stamina;
  const max = staminaMaxOf(p);
  if (!rec) {
    p.flags.stamina = { v: max, at: now };
    return max;
  }
  const gained = now > rec.at ? Math.floor((now - rec.at) / STAMINA_MS_PER_POINT) : 0;
  const v = Math.min(max, rec.v + gained);
  const at = v >= max ? now : rec.at + gained * STAMINA_MS_PER_POINT;
  p.flags.stamina = { v, at, ...(rec.restAt !== undefined ? { restAt: rec.restAt } : {}) };
  return v;
}

/** 扣精力（先结算；不足时扣到 0 —— 调用方应先用 `staminaOf` 判过） */
export function spendStamina(p: Player, n: number, now: number): void {
  if (!(n > 0)) return;
  const v = settleStamina(p, now);
  const rec = p.flags.stamina!;
  const next = Math.max(0, v - n);
  /* 从满格扣下来：回复计时从这一刻起算 */
  p.flags.stamina = { ...rec, v: next, at: v >= staminaMaxOf(p) ? now : rec.at };
}

/** 歇息回精力（带冷却）。返回实际回了多少（冷却中 / 已满 ⇒ 0） */
export function restStamina(p: Player, now: number): number {
  const v = settleStamina(p, now);
  const rec = p.flags.stamina!;
  if (rec.restAt !== undefined && now - rec.restAt < REST_STAMINA_COOLDOWN_MS) return 0;
  const max = staminaMaxOf(p);
  const gain = Math.min(REST_STAMINA_BONUS, max - v);
  const next = v + gain;
  p.flags.stamina = { v: next, at: next >= max ? now : rec.at, restAt: now };
  return gain;
}

/** ★ T-174b：歇息还要冷却多久（毫秒；0 = 可以歇） */
export function restCooldownLeftMs(p: Player, now: number): number {
  const at = p.flags.stamina?.restAt;
  if (at === undefined) return 0;
  return Math.max(0, REST_STAMINA_COOLDOWN_MS - (now - at));
}

/** 这个动作要多少精力（赶路另算；表外 = 0） */
export function staminaCostOf(action: Action): number {
  return STAMINA_COST[action.type] ?? 0;
}

/** 回到 `need` 点还要多少秒（已够 ⇒ 0） */
export function secondsUntil(p: Player, need: number, now: number): number {
  const cur = staminaOf(p, now);
  if (cur >= need) return 0;
  const rec = p.flags.stamina;
  const into = rec && now > rec.at ? (now - rec.at) % STAMINA_MS_PER_POINT : 0;
  return Math.ceil(((need - cur) * STAMINA_MS_PER_POINT - into) / 1000);
}

/** 「还差 N 点」的提示句（规则文本；前端零加工） */
export function tiredText(p: Player, need: number, now: number): string {
  const cur = staminaOf(p, now);
  const sec = secondsUntil(p, need, now);
  const wait = sec >= 60 ? '约 ' + Math.ceil(sec / 60) + ' 分钟' : '约 ' + sec + ' 秒';
const cue = !p.flags.chapter1?.caseReported ? '力气不够了。不如回镇上转转，听听大家怎么说那趟商队。'
    : p.realm < 1 ? '歇一歇。掌柜那里，也许还有没说完的话。'
    : (p.quests.qiuxian ?? 0) < 7 ? '要走了。走之前，去和熟人说说话。' : '';
  return cue + '你乏了 —— 心神困顿，气力不继：此举需精力 ' + need + ' 点，眼下只剩 ' + cur + ' 点。静待' + wait + '自会缓过来；「歇息」亦可调匀一口气。';
}

/* ================= 路程 ================= */

/** 到这一刻为止，这趟路**应当**走完了几格（封顶为全程） */
export function journeyDueSteps(j: JourneyRecord, now: number): number {
  const n = now > j.startAt ? Math.floor((now - j.startAt) / j.stepMs) : 0;
  return Math.min(j.route.length, n);
}

/** 快照里的视图（服务端算好，前端只摆） */
export interface StaminaView {
  cur: number;
  max: number;
  /** 回满还要几秒（满格 ⇒ 0） */
  fullInSec: number;
  /** T-224：仅资源/冷却门槛；真实动作仍重验全部规则。 */
  actions?: Record<string, { allowed: boolean; reason: string; remainingSec?: number }>;
}

export interface JourneyView {
  /** 实际剩余路线（当前位置起），供地图展示，不由客户端规划。 */
  path: string[];
  to: string;
  /** 目的地的名字（服务端查好，前端不查表） */
  toName: string;
  /**
   * 下一格还要多少毫秒（**相对值**）。前端按它定时发 `travel/step` —— 不用绝对时刻，
   * 否则客户端时钟偏快时会在到点前反复空发请求。
   */
  nextInMs: number;
  total: number;
  done: number;
  /** 下一格到点的墙钟毫秒 */
  nextStepAt: number;
  /** 全程到达的墙钟毫秒 */
  arriveAt: number;
  /** 还剩几秒到达 */
  leftSec: number;
  /** ★ FLYING-SWORD-01：车马 / 御剑（没有 ⇒ 步行）。前端只用它换一句「行程」的标题，不据此算任何东西 */
  mode?: 'carriage' | 'sword';
}

export function staminaViewOf(p: Player, now: number): StaminaView {
  const cur = staminaOf(p, now);
  const actions: NonNullable<StaminaView['actions']> = {};
  for (const [type, need] of Object.entries(STAMINA_COST)) {
    actions[type] = { allowed: cur >= need, reason: cur < need ? '需要精力 ' + need + '，当前 ' + cur + '。' : '' };
  }
  const remainingSec = Math.ceil(restCooldownLeftMs(p, now) / 1000);
  actions.rest = { allowed: remainingSec === 0, remainingSec,
    reason: remainingSec ? '刚歇过，请稍候再歇。' : '' };
  const max = staminaMaxOf(p);
  return { cur, max, fullInSec: secondsUntil(p, max, now), actions };
}

export function journeyViewOf(p: Player, now: number): JourneyView | null {
  const j = p.flags.journey;
  if (!j) return null;
  const arriveAt = j.startAt + j.route.length * j.stepMs;
  const nextStepAt = j.startAt + (j.done + 1) * j.stepMs;
  const path = [p.loc];
  for (const dir of j.route.slice(j.done)) {
    const next = LOCATIONS[path[path.length - 1]!] ?.exits[dir];
    if (!next) break;
    path.push(next);
  }
  return {
    path,
    to: j.to,
    toName: LOCATIONS[j.to]?.name ?? j.to,
    nextInMs: Math.max(0, nextStepAt - now),
    total: j.route.length,
    done: j.done,
    nextStepAt,
    arriveAt,
    leftSec: Math.max(0, Math.ceil((arriveAt - now) / 1000)),
    ...(j.mode ? { mode: j.mode } : {})
  };
}
