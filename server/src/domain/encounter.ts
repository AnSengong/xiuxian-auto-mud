import { LLM_WORLD_ENGINE_ENABLED, LEGACY_STORY_TEXT_ENABLED } from '../shared/config.ts';
import { noteEncounterStory } from './chapter-story.ts';
import { chapterCouplingEnabled } from './chapter3-personal-facts.ts';
import { rememberCaravanAid } from './chapter-coupling-record.ts';
/**
 * ★ **T-121：奇遇 —— 规则**（内容在 `data/encounters.ts`；来源与换算见 `docs/reference/XIANTU-MAPPING.md`）。
 *
 * ```
 * explore / search（野外可探索地点）
 *   └─ maybeTriggerEncounter：地点 / 境界 / 时辰 / 冷却 / 每人每世界日至多一次 → 抽签（20%）
 *        └─ 待选：p.flags.encounter = { id, loc, tick }  ＋ 一条只给本人看的奇遇白描
 * encounter（选项序号）── chooseEncounter ── 按选项结算（不打仗：按权重抽结果；打仗：runEncounter 真打一场）
 * 其余耗时动作 ── settlePendingEncounter ── 没拿主意 ⇒ 按该奇遇的 `ignore` 了结（永不自动打仗）
 * ```
 *
 * ## 五条纪律（都有定向断言）
 *
 * 1. **不碰 `Math.random`**：触发与结果都用世界种子的哈希抽签（盐 = 玩家 × 遇上那一刻 × 奇遇 × 选项）——
 *    `explore` 原有的随机流一次都不多消耗；同一次奇遇怎么选都不能"重抽"。战斗本身沿用 `runEncounter`。
 * 2. **只给本人看**：奇遇白描与结果一律 `audience: 'self'` ⇒ 不进传闻、不被 NPC 感知（与既有隐私口径一致）。
 * 3. **不致死**：奇遇里的扣血最低留 1 点；死亡只可能来自真打的那一仗（T-110 / T-114 的规则照常）。
 * 4. **不卡人**：待选时去做别的耗时动作 ⇒ 按 `ignore` 了结；看一眼 / 说话 / 服药 / 换装备不算（可以先疗伤再决定要不要打）。
 * 5. **效果闭集**：只有灵石 / 物品 / 气血 / 修为四种，外加真打一场；扣灵石、扣修为都不低于 0。
 */
import type { Action, ActionType, GameEvent, GameState, PendingEncounter, Player, WorldState } from './types.ts';
import { cultivationAccessRefusal, legacyContentRealmOf } from './cultivation/stage-access.ts';
import {
  ENCOUNTERS, ENCOUNTER_CHANCE, ENCOUNTER_REPEAT_DAYS, ENCOUNTER_GAP_MS, encounterById,
  type EncounterDef, type EncounterOutcome
} from './data/encounters.ts';
import { addItem, gainCult, hashSeed, loseCult, realmGainText, statSnap, worldSeedOf } from './store.ts';
import { beastByKey, runEncounter } from './actions/fight.ts';
import { text } from './ai.ts';
/* ★ T-123：`teach` 效果要判"这门功法是不是口授的"（判据只有一处：`data/gongfa.ts`） */
import { gongfaDef } from './data/gongfa.ts';
import { noteOralSource } from './chapter1.ts';
/* ★ 2026-10-15：按怪物与玩家强度阶现拟的动态奇遇（筑基及以上） */
import { generatedEncounterById, generatedEncounterCandidates } from './encounter-generated.ts';
/* ★ STORY-THREAD-B2：筑基以后的手写日常奇遇，按境界段（realmId+层）限定 */
import { LATE_ENCOUNTERS, lateEncounterById } from './data/encounters-late.ts';
import { LEAD_ENCOUNTERS, leadEncounterById } from './data/encounters-lead.ts';
import { playerStage } from './cultivation/player-stage.ts';
import { grantBridge } from './story-bridge.ts';

/** 夜里（亥 / 子 / 丑 / 寅）—— 与 `social.NIGHT_HOURS` 同一口径（有定向断言对齐两者；不直接引以免牵出社交层的依赖） */
export const ENCOUNTER_NIGHT_HOURS: readonly number[] = [11, 0, 1, 2];

/**
 * 待选时做这些**不算"转身去做别的事"**（不推进时间、也不离开此地）：
 * 看一眼、说话、服药、换装备，以及拿主意本身。其余一律按 `ignore` 了结 ——
 * 新增的动作类型不在表里 ⇒ 默认了结（安全的那一侧）。
 */
export const ENCOUNTER_STAY_ACTIONS: ReadonlySet<ActionType> = new Set<ActionType>([
  'look', 'say', 'use', 'equip', 'unequip', 'encounter'
]);

/* ---------------- 测试口：触发概率 ---------------- */

let chanceOverride: number | null = null;
/** 测试专用：把触发概率钉成 0 / 1（`null` 恢复默认） */
export function setEncounterChanceForTest(v: number | null): void { chanceOverride = v; }
function chance(): number { return chanceOverride ?? ENCOUNTER_CHANCE; }

/* ---------------- 抽签（纯哈希，不碰 Math.random） ---------------- */

function draw(w: WorldState, ...salt: Array<string | number>): number {
  return (hashSeed(worldSeedOf(w), 'encounter', ...salt) >>> 0) / 0x100000000;
}

function intIn(min: number, max: number, r: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return lo + Math.min(hi - lo, Math.floor(r * (hi - lo + 1)));
}

function weighted<T extends { weight: number }>(list: readonly T[], r: number): T {
  let total = 0;
  for (const x of list) total += Math.max(0, x.weight);
  let acc = r * total;
  for (const x of list) {
    acc -= Math.max(0, x.weight);
    if (acc < 0) return x;
  }
  return list[list.length - 1]!;
}

/* ---------------- 读 ---------------- */

/** 此刻（此地、此时辰、此境界、不在冷却）可能遇上的奇遇 */
export function encounterCandidates(world: WorldState, p: Player, trigger: 'explore' | 'search'): EncounterDef[] {
  if (cultivationAccessRefusal(p)) return [];
  const realm = legacyContentRealmOf(p);
  const night = ENCOUNTER_NIGHT_HOURS.includes(world.hour);
  const seen = p.flags.encounterSeen ?? {};
  const authored = ENCOUNTERS.filter((e) =>
    e.loc === p.loc
    && (e.trigger === 'explore' || trigger === 'search')
    && (!e.night || night)
    && realm >= e.minRealm && realm <= e.maxRealm
    /*
     * ★ **T-123**：`requireNotTaught` —— 只有"还没得授"的人才可能遇上授业的那条奇遇。
     * 判据读的是**服务端事实**（`flags.taught`，"已得授"），不是客户端传参：
     * 得授之后这条就不再进池子，于是「同一条路给你两次」在结构上写不出来。
     */
    && (!e.requireNotTaught || p.flags.taught !== true)
    && !(typeof seen[e.id] === 'number' && world.day - seen[e.id]! < ENCOUNTER_REPEAT_DAYS)
  );
  /* 旧档没有 cultivation 记录 = 凡人/炼气，不可能有后半段奇遇；也避免对不一致的旧值抛异常 */
  const stage = p.cultivation ? playerStage(p) : null;
  const late = !stage ? [] : [...LATE_ENCOUNTERS, ...LEAD_ENCOUNTERS].filter((e) =>
    e.loc === p.loc
    && (e.trigger === 'explore' || trigger === 'search')
    && (!e.night || night)
    && e.stage.realmId === stage.realmId && stage.layer >= e.stage.minLayer && stage.layer <= e.stage.maxLayer
    && !(typeof seen[e.id] === 'number' && world.day - seen[e.id]! < ENCOUNTER_REPEAT_DAYS)
  );
  return [...authored, ...late, ...generatedEncounterCandidates(world, p, trigger)];
}

/** 有效的待选奇遇（内容还在、人还在那里）；否则 `null` */
export function pendingEncounterOf(p: Player): { pending: PendingEncounter; def: EncounterDef } | null {
  if (cultivationAccessRefusal(p)) return null;
  const pending = p.flags.encounter;
  if (!pending) return null;
  const def = encounterById(pending.id) ?? lateEncounterById(pending.id) ?? leadEncounterById(pending.id) ?? generatedEncounterById(pending.id);
  if (!def || pending.loc !== p.loc) return null;
  return { pending, def };
}

/** 给前端的视图（快照 `encounter`）：只有文字与选项，不含任何数值 */
export interface EncounterView {
  id: string;
  title: string;
  desc: string;
  choices: Array<{ index: number; text: string; hint: string; fight: boolean }>;
}

export function encounterViewOf(p: Player): EncounterView | null {
  const cur = pendingEncounterOf(p);
  if (!cur) return null;
  const { def } = cur;
  return {
    id: def.id,
    title: def.title,
    desc: def.desc,
    choices: def.choices.map((c, index) => ({ index, text: c.text, hint: c.hint, fight: c.fight !== undefined }))
  };
}

/* ---------------- 写：遇上 ---------------- */

/**
 * 探索 / 细搜之后调用（`explore.ts`，在推进时间之前）。遇上了 ⇒ 写待选状态并发一条白描，返回那个奇遇。
 */
export function maybeTriggerEncounter(
  state: GameState,
  events: GameEvent[],
  trigger: 'explore' | 'search'
): EncounterDef | null {
  if (LLM_WORLD_ENGINE_ENABLED) return null;
  return triggerEncounter(state, events, trigger, false);
}

export function tryLegacyFallback(state: GameState, events: GameEvent[]): EncounterDef | null {
  return triggerEncounter(state, events, 'explore', true);
}

/** 只读探测当前地点此刻是否有可用的旧固定池兜底候选（不修改玩家状态）。 */
export function hasLegacyFallback(world: WorldState, p: Player, now: number = Date.now()): boolean {
  if (p.flags.encounter) return false;
  if (typeof p.flags.encounterAt === 'number' && now - p.flags.encounterAt < ENCOUNTER_GAP_MS) return false;
  return encounterCandidates(world, p, 'explore').some(e => ENCOUNTERS.includes(e));
}

function triggerEncounter(state: GameState, events: GameEvent[], trigger: 'explore' | 'search', fallback: boolean): EncounterDef | null {
  const p = state.player;
  const w = state.world;
  if (p.flags.encounter) return null;
  /*
   * ★ T-175：生产路径（`state.now` 注入）—— 间隔按**真实时间**（`ENCOUNTER_GAP_MS`），不再按世界日。
   * 抽签种子也带上这次动作的时刻：世界钟 2.5 分钟才走一刻，只拿 `w.tick` 作种子的话，
   * 同一刻里连着打量会掷出**同一个结果**（第一次没碰上，这 2.5 分钟里怎么打量都碰不上）。
   * 确定性驱动（不注入）逐字节照旧：按世界日、按刻取签。
   */
  const now = state.now;
  if (now !== undefined) {
    if (typeof p.flags.encounterAt === 'number' && now - p.flags.encounterAt < ENCOUNTER_GAP_MS) return null;
  } else if (p.flags.encounterDay === w.day) return null;
  const slot = now ?? w.tick;
  const cands = encounterCandidates(w, p, trigger).filter(e => !fallback || ENCOUNTERS.includes(e));
  if (!cands.length) return null;
  if (!fallback && !(draw(w, p.id, slot, 'trigger') < chance())) return null;

  const def = weighted(cands, draw(w, p.id, slot, 'pick'));
  p.flags.encounter = { id: def.id, loc: p.loc, tick: w.tick };
  p.flags.encounterDay = w.day;
  if (now !== undefined) p.flags.encounterAt = now;
  p.flags.encounterSeen = { ...(p.flags.encounterSeen ?? {}), [def.id]: w.day };

  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  /* ★ C2-58b：白描挂派发标记（入选名单的地点才可能被改写；选项提示那条**不挂**，按钮文字永远是规则原文） */
  events.push({ t: 'sys', text: '【奇遇 · ' + def.title + '】' + def.desc + (LEGACY_STORY_TEXT_ENABLED && def.id === 'enc_night_wolf' && p.flags.chapter1?.mainBeasts ? '\n你想起林子里那些干瘪的兽尸。这些狼还活着，却像也在躲什么。' : ''), ...at, memo: true, ...(!fallback && LEGACY_STORY_TEXT_ENABLED ? { encounterBrief: { id: def.id, loc: p.loc } } : {}) });
  events.push({ t: 'sys', text: '（你得拿个主意：' + def.choices.map((c) => c.text).join(' / ') + '）', ...at });
  return def;
}

/* ---------------- 写：结算 ---------------- */

function applyOutcome(
  state: GameState,
  events: GameEvent[],
  o: EncounterOutcome,
  salt: Array<string | number>,
  sourceId: string
): void {
  const p = state.player;
  const w = state.world;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  events.push({ t: 'sys', text: o.log, ...at, memo: true });

  /* ★ STORY-THREAD-B2：结果自带线头 ⇒ 写进个人私账并给"下一步"一行（只收 live 桥；重复/被拒静默，不影响奖励） */
  if (o.lead) {
    const g = grantBridge(p, o.lead, 'encounter:' + sourceId, w.day);
    if (g.applied) events.push({ t: 'sys', text: g.line, ...at, memo: true });
  }

  o.effects.forEach((eff, k) => {
    /*
     * ★ **T-123：`teach` —— 授予"已得授"资格**。
     *
     * 它**没有数值、也不掷骰**，所以必须先判它（下面那行 `eff.min` 对它既不存在也不合法）。
     * 三条边界：
     *   · 只认 `source: 'oral'` 的功法 —— 载本功法读的是背包里的书（`granted()`），
     *     用"口授"去开那道门会绕过 M7-04 的资格判据；
     *   · 指到非口授 / 表外功法时**不静默**：给一句话，绝不给数值（数据自洽另有断言）；
     *   · 已经得授过 ⇒ 给一句"你早就会了"，**不重复写**（幂等）。
     *
     * ⚠️ 它写的是 `p.flags.taught` —— 与李慕白第 4 次交谈**同一个 flag、同一件事**
     * （"他已获口授"）。语义从"李慕白教过你"扩成"已获口授"，登记见 D-151。
     */
    if (eff.kind === 'teach') {
      const gd = gongfaDef(eff.gongfa);
      if (!gd || gd.source !== 'oral') {
        events.push({ t: 'sys', text: '那几句听着像是别的门路，你记不住。', ...at });
        return;
      }
      if (p.flags.taught === true) {
        events.push({ t: 'sys', text: '那些口诀他翻来覆去地念，你却一个字也听不进去了 —— 你早就会了。', ...at });
        return;
      }
      p.flags.taught = true;
      noteOralSource(p, 'elder');
      events.push({
        t: 'epic',
        text: '口诀你听懂了，可丹田里那口气还沉不下去 —— 先把它学会，再自己练起来。',
        ...at, memo: true
      });
      return;
    }
    const n = intIn(eff.min, eff.max, draw(w, ...salt, 'eff', k));
    if (eff.kind === 'stones') {
      if (n >= 0) {
        if (n > 0) { p.stones += n; events.push({ t: 'good', text: '灵石 +' + n, ...at, memo: true }); }
      } else {
        const lose = Math.min(p.stones, -n);            /* 扣灵石不低于 0 */
        if (lose > 0) { p.stones -= lose; events.push({ t: 'bad', text: '灵石 −' + lose, ...at, memo: true }); }
      }
    } else if (eff.kind === 'item') {
      if (n > 0) { addItem(p, eff.name, n); events.push({ t: 'good', text: '得：' + eff.name + (n > 1 ? ' ×' + n : ''), ...at, memo: true }); }
    } else if (eff.kind === 'hp') {
      if (n < 0) {
        const lose = Math.max(0, Math.min(p.hp - 1, -n)); /* ★ 不致死：最低留 1 点 */
        if (lose > 0) { p.hp -= lose; events.push({ t: 'bad', text: '气血 −' + lose, ...at, memo: true }); }
      } else if (n > 0) {
        const gain = Math.min(p.hpMax - p.hp, n);
        if (gain > 0) { p.hp += gain; events.push({ t: 'good', text: '气血 +' + gain, ...at, memo: true }); }
      }
    } else {
      if (n > 0) {
        const before = statSnap(p);
        const reached = gainCult(p, n);
        events.push({ t: 'good', text: '修为 +' + n, ...at, memo: true });
        for (const r of reached) {
          events.push({ t: 'epic', text: text('breakthrough', { realm: r, player: p }), loc: p.loc, actor: p.id, memo: true });
        }
        if (reached.length) events.push({ t: 'epic', text: realmGainText(before, p), loc: p.loc, actor: p.id, memo: true });   /* ★ T-176 */
      } else if (n < 0) {
        const lost = loseCult(p, -n);                     /* 扣修为不低于 0、不掉级 */
        if (lost > 0) events.push({ t: 'bad', text: '修为 −' + lost, ...at, memo: true });
      }
    }
  });
}

/** 按第 `i` 个选项结算（待选状态由调用方先清掉） */
function resolveChoice(state: GameState, events: GameEvent[], def: EncounterDef, pending: PendingEncounter, i: number): void {
  const p = state.player;
  const choice = def.choices[i]!;
  const salt = [p.id, pending.tick, def.id, i];

  if (choice.fight) {
    const base = beastByKey(choice.fight.foe);
    if (!base) {
      /* 静态表缺条目：不能静默（玩家点了"迎战"却什么都没发生） */
      events.push({ t: 'bad', text: '对手不见了 —— 这一仗没打起来。', loc: p.loc, actor: p.id, audience: 'self' });
      return;
    }
    const log = runEncounter(state, events, { ...base, name: choice.fight.name ?? base.name }, 'encounter');
    applyOutcome(state, events, log.winner === 'a' ? choice.fight.win : choice.fight.lose, [...salt, 'fight'], def.id);
    return;
  }
  const outcomes = choice.outcomes ?? [];
  if (!outcomes.length) return;
  applyOutcome(state, events, weighted(outcomes, draw(state.world, ...salt, 'outcome')), salt, def.id);
}

/**
 * `encounter` 动作：对待选的奇遇拿主意。返回 `true` ⇒ 真的结算了（调用方推进时间）；
 * 没有待选 / 选项不存在 ⇒ 说一句、不推进时间。
 */
export function chooseEncounter(state: GameState, events: GameEvent[], raw: string | undefined): boolean {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) { events.push({ t: 'sys', text: stageReason, ...at }); return false; }
  const cur = pendingEncounterOf(p);
  if (!cur) {
    delete p.flags.encounter;                           /* 过期的一并清掉 */
    events.push({ t: 'sys', text: '眼下没有要拿主意的事。', ...at });
    return false;
  }
  const i = Number(raw);
  if (!Number.isInteger(i) || i < 0 || i >= cur.def.choices.length) {
    events.push({ t: 'sys', text: '没有这个选项。', ...at });
    return false;
  }
  delete p.flags.encounter;                             /* 先清再结算：结算里可能真打一仗、甚至倒下 */
  const choiceEvent:GameEvent={ t: 'sys', text: '你选择：' + cur.def.choices[i]!.text + '。', ...at };
  events.push(choiceEvent);
  resolveChoice(state, events, cur.def, cur.pending, i);
  if(chapterCouplingEnabled())rememberCaravanAid(state.world,p,cur.pending,i,choiceEvent);
  noteEncounterStory(p, cur.def.id, i, events);
  return true;
}

/**
 * ★ **不卡人**：`performAction` 在执行动作**之前**调用。
 * 有待选奇遇、而这次动作不在 `ENCOUNTER_STAY_ACTIONS` 里 ⇒ 按 `ignore` 了结（不另耗时间 —— 时间由这次动作自己推进）。
 * 待选已失效（内容没了 / 人不在那里了）⇒ 静默清掉。
 */
export function settlePendingEncounter(state: GameState, events: GameEvent[], action: Action): void {
  const p = state.player;
  if (cultivationAccessRefusal(p)) return;
  if (!p.flags.encounter) return;
  const cur = pendingEncounterOf(p);
  if (!cur) { delete p.flags.encounter; return; }
  if (ENCOUNTER_STAY_ACTIONS.has(action.type)) return;

  delete p.flags.encounter;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };
  events.push({ t: 'sys', text: '（「' + cur.def.title + '」那件事，你没拿主意，转身去做别的了。）', ...at });
  const ig = cur.def.ignore;
  if ('choice' in ig && cur.def.choices[ig.choice] && !cur.def.choices[ig.choice]!.fight) {
    resolveChoice(state, events, cur.def, cur.pending, ig.choice);
    noteEncounterStory(p, cur.def.id, ig.choice, events);
  } else if ('log' in ig) {
    events.push({ t: 'sys', text: ig.log, ...at, memo: true });
  }
}
