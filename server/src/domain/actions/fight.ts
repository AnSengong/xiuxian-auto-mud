import {pgxPublicVisitAllowed} from '../post-golden-disclosure.ts';
import {handleChapter5Fight} from '../chapter5.ts';
import {handleChapter4Challenge} from '../chapter4-challenge.ts';
/**
 * FIGHT / 遭遇结算 —— 战斗的**唯一入口与唯一叙述层**。
 *
 * 本文件承担两件事：
 *   1. `fight` 动作：认准一头野物打（需带 `name`，且必须是这个世界里真实存在的野物）。
 *   2. `runEncounter()`：把 `combat.ts` 的结算结果**渲染成事件流**，
 *      并结算掉落 / 修为 / 灵石。`hunt` 复用同一份 —— 所以
 *      "撞上就打"与"认准了打"走的是一套数值，不会出现两个手感。
 *
 * 为什么渲染层放在这个文件而不是 combat.ts：
 *   combat.ts 要能脱开世界数据单测（纯函数），而这里要 addItem / gainCult /
 *   挑文案，是要碰状态与文案池的。两者混在一个文件里，"纯"就只是句口号了。
 *
 * 语义事件（PRD §16）与本文档的对应关系：
 *   COMBAT_STARTED -> `combat_start`   开打
 *   COMBAT_ATTACK  -> `combat_hit`     某一方出了一手（中了 / 落空）
 *   DAMAGE         -> `damage`         实际掉血（带数值）
 *   UNIT_DIED      -> `unit_died`      谁倒下了
 *
 * audience 口径：
 *   `combat_hit` / `damage` 一律 **self** —— 它们句句是第二人称，
 *   别人不该看到"你受到 6 点伤"。搏斗本身是否被看见，由一条显式的
 *   **scene** 事件（第三人称）表达。
 */
import type { GameEvent, GameState, Player, WorldState } from '../types.ts';
/* ★ T-095：因事件而出没的异兽（与静态池合并成"此地可打之物"） */
import { incidentBeastsAt, resolveIncident } from '../incident.ts';
import { LOCATIONS, BEASTS } from '../world-data.ts';
import { dynamicEcologyAnchorOf } from '../dynamic-map-registry.ts';
import { DISABLED_CONTENT_MONSTERS } from '../data/content-monster-access.ts';
import { enemyRankOf } from '../data/enemy-ranks.ts';
import { goldenKillLootOf } from '../ch3-golden-core.ts';
import { changeStones } from '../stone-wallet.ts';
import { addItem, gainCult, loseCult, pick, realmGainText, removeItem, statSnap } from '../store.ts';
import { startBattle, runAuto, registerBattleKind, BATTLE_TEACH_TIP, type BattleMeta, type BattleRecord } from '../battle/session.ts';
import { playerUnit, battleModeOf } from '../battle/attributes.ts';
import { enemyUnit, fleeMalusOf } from '../battle/enemy.ts';
import type { BattleEnd, BattleEvent, BattleRules, Unit } from '../battle/types.ts';
import type { EnemyTier } from '../data/enemy-tiers.ts';
import { FLEE_RATIO, FLEE_SUCCESS_RATE, TRIAL_ROUNDS } from '../combat.ts';
import type { FightLog, Swing } from '../combat.ts';
import { text } from '../ai.ts';
import { shapedSwingText } from '../combat-text.ts';
import { foundationFleeRateOf } from '../foundation-effects.ts';
import { mpNameOf } from '../data/foundation.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
/* ★ M7-08：试炼的准入与对手都在 `sect-trial.ts`（规则层）。
   依赖方向：`actions/fight → sect-trial → questline`，单向无环。 */
import {
  TRIAL_LOC, TRIAL_FOE_KEY, TRIAL_FOE_NAME, TRIAL_REFUSAL_TEXT, trialOpen, trialRefusal
} from '../sect-trial.ts';
/* ★ C2-64：外门小比的名单 / 准入 / 名次都在 `sect-arena.ts`（规则层），
   文案在 `data/sect-arena.ts`，夺魁事迹来源在 `sect-arena-deed-source.ts`。 */
import {
  arenaBeastOf, arenaDuelHere, arenaFoeByName, arenaNextDayOf, arenaNpcIdOf,
  arenaRefusal, arenaRosterOf, arenaRoundOf, recordArenaDuel, arenaRecordOf, arenaStateOf, rewardArenaRound
} from '../sect-arena.ts';
import {
  ARENA_DRAW_TEXT, ARENA_END_SCENE, ARENA_FOE_HIT, ARENA_FOE_MISS, ARENA_LOSE_TEXT, ARENA_MAX_ROUNDS,
  ARENA_MY_HIT, ARENA_MY_MISS, ARENA_OPEN_SCENE, ARENA_OPEN_TEXT, ARENA_PROGRESS_TEXT,
  ARENA_REFUSAL_TEXT, ARENA_ROUND_CLOSED_TEXT, ARENA_WIN_TEXT, ARENA_YIELD_TEXT
} from '../data/sect-arena.ts';
import { rememberArenaDeedSource } from '../sect-arena-deed-source.ts';
import { playerSectConfig } from '../sect-economy.ts';
import { pgxRegisteredEnemy,pgxRegisteredProfile,pgxRegisteredItem,pgxOutdoorEnabled } from '../post-golden-content.ts';
import { meetsStageRequirement } from '../cultivation/stage-access.ts';
import { resolvePgxAccess } from '../sect-permissions.ts';

/**
 * 可猎之物的完整形状。`BEASTS` 的元素结构上就满足它 —— 不必改 world-data。
 *
 * ★ M7-03 加了 `key`：判据（"我击杀的是**哪一种**敌人"）必须用**结构化 key**，
 * 不能用 `name`（显示名）—— 那是文案匹配，改个名字就静默失效。
 */
export interface Huntable {
  key: string;
  name: string;
  hp: number;
  atk: number;
  drop: string | null;
  cult: number;
  /** ★ M7-04：会出现在哪些地点（`beastsAt` 的过滤依据；`[]` = 不进路遇池） */
  locs: string[];
  /** ★ T-095：这头是因哪一个事件实例而出没的（静态野物没有）—— T-096 按它了结事件 */
  incidentId?: string;
  /** ★ C2-25a：档位（缺省普通）/ 守点精英 */
  tier?: EnemyTier;
  guard?: boolean;
}

/** 某地是否有可猎之物（镇 / 界是人文地景，没有野物） */
export function huntableHere(state: GameState): boolean {
  const tag = LOCATIONS[state.player.loc]?.tag;
  return tag === '野' || tag === '山';
}

/**
 * ★ **M7-04：某地点能遇到哪些野物** —— 敌人池按地点过滤的**唯一实现**。
 *
 * 顺序 = `BEASTS` 的数组顺序 ⇒ 旧地点的池子与 M7-04 之前**逐字节一致**
 * （同内容、同顺序、同长度），于是 `hunt` 抽到的野物不会因为"新增内容"而变。
 *
 * `locs: []` 的条目（试炼石傀）**永远不在池子里** —— 它只能由显式入口指定。
 */
export function beastsAt(loc: string, world: WorldState): Huntable[] {
  const ecoLoc = dynamicEcologyAnchorOf(loc) ?? loc;
  /* ★ T-095：静态池（顺序同 `BEASTS`，旧地点逐字节不变）＋ 因事件而出没的异兽（追加在末尾）。
     `world` 必填：漏传会编译失败，而不是让异兽"悄悄不出现"。 */
  /* ★ C2-25a / D-290：游荡的精英**不在**这里（只能狩猎时小概率撞见，见 huntElitesAt / sightedEliteOf）；守点精英常驻 */
  return [...BEASTS.filter((b) => b.locs.includes(ecoLoc) && (b.tier !== 'elite' || b.guard) && (!pgxRegisteredEnemy(b.key)||pgxOutdoorEnabled(b.key,ecoLoc))), ...incidentBeastsAt(world, loc)];
}

/** ★ C2-25a：狩猎随机池 = 此地野物去掉守点精英（守点的只能认准了打） */
export function huntPoolAt(loc: string, world: WorldState): Huntable[] {
  return beastsAt(loc, world).filter((b) => !b.guard);
}

/** ★ C2-25a：此地游荡的精英（狩猎小概率撞见） */
export function huntElitesAt(loc: string): Huntable[] {
  const ecoLoc = dynamicEcologyAnchorOf(loc) ?? loc;
  return BEASTS.filter((b) => b.locs.includes(ecoLoc) && b.tier === 'elite' && !b.guard && (!pgxRegisteredEnemy(b.key)||pgxOutdoorEnabled(b.key,ecoLoc)));
}

/** ★ C2-25a：玩家撞见、还在此地的那只精英（离开此地即散） */
export function sightedEliteOf(p: Player): Huntable | undefined {
  const s = p.flags.eliteSight;
  if (!s || s.loc !== p.loc) return undefined;
  if (DISABLED_CONTENT_MONSTERS.has(s.key)) return undefined;
  return BEASTS.find((b) => b.key === s.key && b.tier === 'elite' &&
    (!b.key.startsWith('custom_monster_') || b.locs.includes(p.loc) && !b.guard) &&
    (!pgxRegisteredEnemy(b.key)||pgxOutdoorEnabled(b.key,p.loc)));
}

/** 此地这名玩家能出手的对象（快照「此地可战」与 fight 列表共用） */
export function foesFor(p: Player, world: WorldState): Huntable[] {
  const e = sightedEliteOf(p);
  return [...beastsAt(p.loc, world), ...(e ? [e] : [])];
}

/** 按 key 取一种野物（跨地点的显式入口用，例如试炼 —— M7-08） */
export function beastByKey(key: string): Huntable | undefined {
  return BEASTS.find((b) => b.key === key);
}

/**
 * 此地有没有这种野物（`name` 是**显示名**，只用于入参解析；判据一律用 `key`）。
 *
 * ⚠️ 与旧版的差别：以前是"全世界找得到就算数"，现在是"**此地有**才算数" ——
 * 否则人在青云山门也能打山里的野猪（跨地图打怪）。
 */
export function findBeast(loc: string, name: string, world: WorldState, p?: Player): Huntable | undefined {
  return (p && p.loc === loc ? foesFor(p, world) : beastsAt(loc, world)).find((b) => b.name === name);
}

/* ================= 文案池 ================= */

/*
 * ★ 2026-10-03 润色（AnSen：仙侠叙事风格）：四组各 15 句、**不点名兵器**（凡人空手时也走这几组，
 * 旧句写「剑锋 / 一剑」，赤手空拳时对不上）。数值与掷骰次数不变：每一手仍只 `pick` 一次。
 */
const MY_HIT = [
  '你抢上半步，一击擦过它的前腿。',
  '你一记递出，正中它的肩胛。',
  '你矮身欺进，挑开它腹侧的一撮皮毛。',
  '你顺着它的冲势让开半步，回手击在它脊背上。',
  '你踏步斜进，力从足底起，结结实实落在它肋下。',
  '你虚晃一招，趁它扭头的空当，正中颈侧。',
  '你沉肩一撞，它闷哼一声，踉跄退开两步。',
  '你看准它扑起的那一瞬，迎面一击，打得它翻滚在地。',
  '你贴着它的身侧滑过，顺势在它后腿上留下一道口子。',
  '你蓄力已久，这一击又快又沉，它的嘶吼都变了调。',
  '你拧身回转，一击扫在它前爪上，血珠溅上了草叶。',
  '你脚下一错，绕到它身后，重重一下落在它腰背。',
  '你迎着它的利爪不退反进，一击正中胸口。',
  '你气沉丹田，一击既出，竟打得它半边身子一软。',
  '你接连两下，第二下才是真的，正落在它眉心。'
];

const MY_MISS = [
  '你这一击落了空 —— 它比看上去快。',
  '它仰身一避，你只削下一撮毛。',
  '你出手急了，从它耳侧擦了过去。',
  '你一击扑空，脚下一滑，险些失了重心。',
  '它就地一滚，你这一下只砸起一蓬尘土。',
  '你看错了它的去势，这一击打在了空处。',
  '它竟不躲不闪，只一偏头，你便走了空。',
  '你招式用老，被它轻轻巧巧让了过去。',
  '你心浮气躁，这一下全无章法，连它的皮毛都没碰着。',
  '它后跃一步，你的攻势便断在了半途。',
  '你刚要出手，它已换了方位，这一下只得收住。',
  '你一击扫去，它伏低身子，自你身下钻了过去。',
  '你被它的低吼惊了一瞬，出手便慢了半分。',
  '你力道用过了头，收势不住，平白空耗一口气。',
  '它的身形一晃，你这一下扑了个空。'
];

/** 接在野物名字后面（「独眼山狼」+ 下面一句） */
const ITS_HIT = [
  '反扑上来，咬住了你的臂膀。',
  '猛地一窜，前爪已经到了你胸前。',
  '绕到你侧后，一口咬了下来。',
  '低吼一声，一头撞在你腰间。',
  '人立而起，利爪自上而下撕开你的衣襟。',
  '甩尾一扫，正抽在你小腿上。',
  '贴地蹿来，獠牙在你腿上划开一道血口。',
  '趁你换气的空当扑上，撞得你连退数步。',
  '一爪拍在你肩头，火辣辣地疼。',
  '咬住你的衣角狠狠一甩，你被带得一个趔趄。',
  '从侧面撞来，你只觉肋下一阵闷痛。',
  '扑上来就是一口，牙印深深嵌进皮肉。',
  '凶性大发，接连两爪，总有一爪落在你身上。',
  '腾身而起，后爪蹬在你胸口，蹬得你气息一窒。',
  '佯退一步，随即反身一咬，正中你的手腕。'
];

const ITS_MISS = [
  '扑了个空，前爪在地上刨出一道沟。',
  '擦着你的衣角过去了。',
  '张口咬来，你侧身让开，它的牙在你耳边合上，声音很脆。',
  '一头撞来，你早有防备，它只撞上了一团空气。',
  '扑到半途被你一喝，竟迟疑着停了下来。',
  '利爪扫过，只撕下你袖口的一缕布条。',
  '绕着你打转，几次作势欲扑，终究没敢上前。',
  '猛冲过来，却被你一个错步让过，收势不住撞在树上。',
  '一口咬空，獠牙磕在一起，咯的一声。',
  '扑来时被你抬手一格，悻悻退开。',
  '后腿发力扑起，却扑在了你方才站过的地方。',
  '甩尾横扫，你纵身一跃，从尾上越了过去。',
  '低伏着蓄势半晌，猛然一扑，却只扑起一阵尘土。',
  '与你对峙片刻，喉中呜呜作响，一时不敢近身。',
  '扑来的势子太猛，被你闪过之后，在地上滚了两滚。'
];

/* ================= 伤重抽身的代价（2026-09-26） ================= */

/** 掉东西的概率：**两项都掉得起**时在"修为 / 物品"之间二选一（见 `applyFleeCost`） */
export const FLEE_ITEM_LOSS_CHANCE = 0.5;
/** 散掉的修为比例：按**当前**修为算，下限 1 点（见 `applyFleeCost`） */
export const FLEE_CULT_LOSS_RATIO = 0.2;

/**
 * ★ T-176 / D-195：**慌乱中只会掉随身杂物**（审查 P0-3：败逃丢的可能是引气丹、功法书、支线要交的蛇胆 ——
 * 一次抽身就让主线 / 支线倒退，惩罚远重于一场败仗）。闭集，新物品默认**不掉**。
 */
export const FLEE_DROPPABLE: ReadonlySet<string> = new Set(['干粮', '疗伤丹', '聚气散', '兽皮', '铜钱串']);

/** 背包里**可以掉**的东西：随身杂物、堆里有货、且没有被任何装备槽指着（见 `applyFleeCost` ②） */
function droppableItemsOf(p: Player): string[] {
  const equipped = new Set(Object.values(p.equip ?? {}).filter((x): x is string => !!x));
  return p.items.filter((it) => it.quest === undefined && it.n > 0 && FLEE_DROPPABLE.has(it.name) && !equipped.has(it.name)).map((it) => it.name);
}

/**
 * ★ **伤重抽身的代价**（用户 2026-09-26 口径：「随机损失修为或者物品」）。
 *
 * 三条纪律（每条都有定向断言）：
 *  ① **只扣得起的**：两样都掉得起 ⇒ 真随机二选一；只有一样 ⇒ 扣那一样；
 *     两样都没有（背包空 + 修为 0）⇒ **返回 `null`、一个字都不说** ——
 *     产出"你丢掉了一件××"却什么都没丢，就是**文案与世界状态互相矛盾**（本仓铁律）；
 *  ② **不动装备**：只从"没有被任何装备槽指着"的堆里挑 —— `equip` 指着的物品一旦从背包消失，
 *     就会留下**悬空引用**（T-016 那类 P0 的形状）；
 *  ③ **修为不掉级**：扣多少走 `store.loseCult`（夹在 `[0, 当前值]`，`realm` / 属性一概不动）。
 *
 * ⚠️ 随机走调用方给的**同一个 `rng`** ⇒ 整场战斗（含代价）在固定种子下完全可复现。
 * 消耗顺序是契约（定向测试按它构造）：**先掷"哪一种"，物品那一支再掷"哪一件"**。
 */
export function applyFleeCost(p: Player, rng: () => number): string | null {
  const droppable = droppableItemsOf(p);
  const canCult = p.cult > 0;
  if (!droppable.length && !canCult) return null;

  const takeItem = droppable.length > 0 && (!canCult || rng() < FLEE_ITEM_LOSS_CHANCE);
  if (takeItem) {
    const idx = Math.min(droppable.length - 1, Math.floor(rng() * droppable.length));
    const name = droppable[idx]!;
    removeItem(p, name, 1);
    return '慌乱中你丢掉了一件「' + name + '」。';
  }
  const lost = loseCult(p, Math.max(1, Math.ceil(p.cult * FLEE_CULT_LOSS_RATIO)));
  return '强提的那口气散了，修为 −' + lost + '。';
}

/**
 * 打完一场并结算后果。**三个入口共用**（hunt 撞上就打 / fight 认准了打 / trial 上台）。
 *
 * 入参 `beast` 由调用方选定，本函数只负责：渲染 -> 把结果落回玩家 -> 发奖励。
 * 一切随机走同一个 `rng`，因此整场战斗（含掉落）都可复现。
 *
 * ★ **M7-08 加了 `'trial'` 入口**（试炼）。为什么不是给石傀另写一套循环：
 * 规格 §6.1 要的就是"与狩猎**同一套数值**"。这里只换**开口与称名**（兽径 / 灌木 /
 * 台上），数值、掉落与修为的结算**一个字节没分叉** ——
 * 唯一的差别是**回合数**（野物不设上限 / 试炼数六个照面），见下面逐回合那一段。
 *
 * ⚠️ 搏斗中的招式文案（`MY_HIT` / `ITS_HIT` 那两组）**共用**：
 * 石傀偶尔会"猛地一窜"，读起来略跳，但为它单开一套战斗文案＝在 M7 里新造一个叙事系统。
 * 取舍登记在 D-114 的边界一节。
 */
/** C2-06：只供服务端规则选择，Action 入参没有此开关。恢复仅用于非致死切磋。 */
export type EncounterOptions =
  | { nonlethal?: false; restoreAfter?: false }
  | { nonlethal: true; restoreAfter?: boolean };

/** 同一套引擎的战斗入口（COMBAT-COMPARE §7 按配置区分）；★ C2-64 加了 `'arena'`（外门小比） */
export type EncounterEntry = 'hunt' | 'fight' | 'trial' | 'encounter' | 'arena';

/** ★ C2-92 / D-287：一键打完 / 逐回合 */
export type BattleMode = 'auto' | 'manual';

/** 开打方式的唯一实现在 battle/attributes（战前准备视图与入口共用） */
export { battleModeOf };

/** 野物类战斗在会话层的登记键（hunt / fight / trial / encounter 共用一份结算） */
export const BEAST_BATTLE_KIND = 'beast';
/** ★ C2-64：外门小比的登记键（自己的结算：记名次 + 夺魁事迹；不动修为 / 掉落） */
export const ARENA_BATTLE_KIND = 'arena';

/**
 * ★ C2-92 / D-287：遭遇的**唯一入口**——开打改走回合引擎（battle/）的会话。
 *
 *   · 一键打完（玩家选自动 / 奇遇里的搏斗）：同一个动作里按「自动」打完并结算，
 *     返回与旧接口同形的 `FightLog` 摘要（奇遇按 winner 接后续剧情；旧的定向测试照常读它）；
 *   · 逐回合（未选模式的默认 / 玩家选手动）：只开打、返回 `null`，之后每回合一次 `battle_cmd`。
 *
 * 入口规则（COMBAT-COMPARE §7，只在这一处按 `entry` 决定）：
 * | 入口 | 致死 | 可逃 | 回合上限 | 伤重自动抽身（自动模式） |
 * |---|---|---|---|---|
 * | 野物遭遇 / 奇遇（hunt / fight / encounter） | 是 | 是 | 无 | `FLEE_RATIO` |
 * | 试炼（trial） | 是 | 否 | `TRIAL_ROUNDS` 六个照面 | — |
 * 非致死（`nonlethal`）由调用方显式给（小比 / 秘境）。抽身成功率 = 守身三式 / 轻身步 / 出身那一条链，迅捷的对手再减。
 *
 * `rng`：取本场种子；一键打完时还贯通到引擎与结算（先手 / 命中 / 浮动 / 抽身 / 掉落 / 败逃代价都走它 ——
 * 与旧 simulateFight 同一条「随机源可注入」纪律）。逐回合的续战走存档里的随机源。
 */
export function beginEncounter(
  state: GameState,
  events: GameEvent[],
  beast: Huntable,
  entry: EncounterEntry,
  rng: () => number = Math.random,
  options: EncounterOptions = {},
  mode?: BattleMode
): FightLog | null {
  const p = state.player;
  const pgxEnemy=pgxRegisteredEnemy(beast.key),pgxProfile=pgxEnemy?pgxRegisteredProfile(beast.key,p.loc):undefined;
  if(pgxEnemy){
    const ctx=state.pgxContent;
    /* ★ PGX OFF 只放行「本人已付费、尚未结清」的确切恢复目标 —— 清单由规则层给出，这里不另行放宽。 */
    const recovering=!!ctx?.recoveryBattles?.some(r=>r.templateId===beast.key&&r.profileSource===p.loc);
    if(!pgxProfile||(!recovering&&(!pgxOutdoorEnabled(beast.key,p.loc)||!ctx?.enabled||!ctx.access||ctx.access.ownerId!==p.id||
      !meetsStageRequirement(p,pgxProfile.stage)||(!resolvePgxAccess(ctx.access,pgxEnemy.institutionId,'enter',p.loc).allowed&&!pgxPublicVisitAllowed(p,p.loc))))||
      options.nonlethal||entry==='trial'||entry==='arena'){
      events.push({t:'sys',text:'此处尚不具备交手条件。',loc:p.loc,actor:p.id});return null;
    }
  }
  if (options.restoreAfter && !options.nonlethal) throw new Error('restoreAfter requires nonlethal');
  if (options.nonlethal && p.hp <= 0) throw new Error('nonlethal cannot revive a defeated player');
  const at = { loc: p.loc, actor: p.id };
  /* ★ T-098：野物 / 石傀 / ★ T-121 奇遇里的匪首都不是登记 NPC；★ C2-64 的小比对手**是**登记同门，
     但小比是公开切磋、不是冲突 —— 同样按非人对手的口径发，旁观的 NPC 不会把它记成「他当着我的面动了手」
     （见 types.GameEvent.foeKind；关系规则 personFoeOnly 因此不命中）。 */
  const foe = { foeKind: 'beast' as const };
  /** 兽物要加量词"一头"，石傀 / 同门 / 奇遇里的对手（"头狼""黑风寨匪首"）不加 —— 场景句与死亡句只差这一处 */
  const foeNoun = entry === 'trial' || entry === 'encounter' || entry === 'arena' ? beast.name : '一头' + beast.name;

  /* ---- 开打 ---- */
  events.push({
    t: 'combat_start',
    text: entry === 'hunt'
      ? '灌木分开，一头' + beast.name + '在十步外站住了，喉咙里滚着低响。'
      : entry === 'trial'
        ? '石傀立在台中央，身上刻满了旧痕——每一道都是有人在这里倒下过。台边有几个外门弟子抱臂看着，没有人说话。石傀站起来，石屑从关节缝里簌簌地落。'
        /* ★ C2-64：小比的开场（人形切磋，见 data/sect-arena.ts） */
        : entry === 'arena'
          ? ARENA_OPEN_TEXT(beast.name)
          /* ★ T-121：奇遇的来由已经在奇遇文字里交代过，这里只说"动上了手" */
          : entry === 'encounter'
            ? '你与' + beast.name + '动上了手。'
            : '你循着兽径找过去。' + beast.name + '正抬起头来看你。',
    ...at,
    ...foe
  });
  /* 第三人称的现场通报：同地点的人该知道有人在搏斗，但不该看到"你…"的句子 */
  events.push({
    t: 'combat_start',
    text: entry === 'trial'
      ? p.name + '在试炼台上与石傀动上了手。'
      : entry === 'arena'
        ? ARENA_OPEN_SCENE(p.name, beast.name)
        : entry === 'encounter'
          ? p.name + '与' + beast.name + '动上了手。'
          : p.name + '与一头' + beast.name + '撞上了。',
    loc: p.loc,
    actor: p.id,
    audience: 'scene',
    othersOnly: true,            /* ★ T-173：本人看的是上面那句「你…」，这句只给旁人 */
    ...foe
  });

  const { rules, player, enemy } = encounterSetup(p, beast, entry, options);
  /* ★ C2-64：小比按**满状态**上台 —— 擂台上只凭本事，不算旧伤；打完由 restoreAfter（C2-06）
     恢复到开打前。restore 记的是 p.hp / p.mp 的真实原值（startBattle 里读的是玩家本身），
     这里只改参战者副本，不碰玩家存档。 */
  if (entry === 'arena') { player.hp = player.hpMax; player.mp = player.mpMax; }
  /* ★ D-COMBAT-DEPTH-01：新号第一场（奇遇除外 —— 它永远一键）。开打方式在消耗教学标记**之前**定下，
     后面的分支都读 modeNow；教学标记消耗后仍按已选模式或逐回合默认继续。 */
  const modeNow = battleModeOf(p);
  const teach = p.flags.battleTeach === true && entry !== 'encounter';
  const teachManual = teach && (mode ?? modeNow) === 'manual';
  /* 首战教学那一场带「本能抽身」保护（BattleRules.instinct；没有 autoFleeRatio 的入口，如试炼，本来就不会抽身） */
  if (teachManual) rules.instinct = true;
  const meta: BattleMeta = {
    entry, key: beast.key, name: beast.name, cult: beast.cult, drop: beast.drop ?? '', foeNoun,
    nonlethal: !!options.nonlethal,
    ...(teachManual ? { teach: true } : {}),
    ...(pgxProfile?{pgxProfileSource:pgxProfile.profileSource,pgxStageRealm:pgxProfile.stage.realm,pgxStageLayer:pgxProfile.stage.layer,pgxContentVersion:1}:{}),
    /* ★ C2-64：小比把届号带进会话 —— 跨天打完也记在对的那一届（结算只认 meta，不重算世界日） */
    ...(entry === 'arena' ? { arenaRound: arenaRoundOf(state.world.day), npcId: arenaNpcIdOf(beast.key) } : {}),
    ...(beast.incidentId !== undefined ? { incidentId: beast.incidentId } : {})
  };
  const hp0 = p.hp;
  /* ★ C2-25a：撞见的精英一旦动手就散（不论胜负） */
  if (p.flags.eliteSight?.key === beast.key) delete p.flags.eliteSight;
  startBattle(state, {
    kind: entry === 'arena' ? ARENA_BATTLE_KIND : BEAST_BATTLE_KIND, meta, player, enemy, rules,
    seed: Math.floor(rng() * 0x7fffffff), ...(options.restoreAfter ? { restoreAfter: true } : {}),
    /* 一键打完：调用方的 rng 贯通到引擎与结算（「随机源可注入」）；手动续战走存档里的随机源 */
    ...(mode === 'auto' || entry === 'encounter' || modeNow === 'auto' ? { rand: rng } : {})
  });
  if (teach) delete p.flags.battleTeach;

  const m: BattleMode = entry === 'encounter' ? 'auto' : (mode ?? modeNow);
  if (m === 'manual') {
    /* ★ D-COMBAT-DEPTH-01：开战提示按本入口的真实规则说（试炼不能逃 / 有回合上限），不再一律写「可以逃跑」 */
    events.push({ t: 'sys', text: rules.allowFlee
      ? '交手开始。每回合选一招；打不过可以「逃跑」，也可以交给「自动」。'
      : '交手开始。每回合选一招；这一场不能退' + (rules.maxRounds ? '，' + rules.maxRounds + ' 个回合为限' : '') + '，也可以交给「自动」。', ...at });
    if (teachManual) events.push({ t: 'sys', text: BATTLE_TEACH_TIP, ...at });
    return null;
  }
  const raw: BattleEvent[] = [];
  const end = runAuto(state, events, raw, rng);
  return summarize(raw, end, hp0, beast.hp);
}

/**
 * 入口规则 + 双方参战者的**唯一口径**（真实入口与 C2-96 / m7 推演共用，不许第二份）。
 *
 * | 入口 | 致死 | 可逃 | 回合上限 | 伤重自动抽身（自动模式） |
 * |---|---|---|---|---|
 * | hunt / fight / encounter | 是（nonlethal 除外） | 是 | 无 | `FLEE_RATIO` |
 * | trial | 是 | 否 | `TRIAL_ROUNDS` | — |
 * 抽身率 = 守身三式 / 轻身步 / 出身那一条链（旧战斗同口径），迅捷的对手再减（C2-94）。
 */
export function encounterSetup(p: Player, beast: Huntable, entry: EncounterEntry, options: EncounterOptions = {}): { rules: BattleRules; player: Unit; enemy: Unit } {
  const rules: BattleRules = entry === 'trial'
    ? { lethal: !options.nonlethal, allowFlee: false, maxRounds: TRIAL_ROUNDS }
    /* ★ C2-64：小比可逃 = 认输（结算记未胜）、照面 `ARENA_MAX_ROUNDS`、自动模式不抽身 */
    : entry === 'arena'
      ? { lethal: !options.nonlethal, allowFlee: true, maxRounds: ARENA_MAX_ROUNDS }
      : { lethal: !options.nonlethal, allowFlee: true, autoFleeRatio: FLEE_RATIO };
  const flee = Math.max(0.05, (foundationFleeRateOf(p) ?? FLEE_SUCCESS_RATE) - fleeMalusOf(beast.key));
  const pgx=pgxRegisteredEnemy(beast.key),profile=pgx?pgxRegisteredProfile(beast.key,p.loc):undefined;
  if(pgx&&!profile)throw new Error('PGX encounter profile missing');
  const enemy=profile?{...structuredClone(profile.unit),id:'beast:'+beast.key}:enemyUnit(beast);
  return { rules, player: playerUnit(p, flee), enemy };
}

/**
 * 一键打完的遭遇（奇遇、旧调用方与定向测试用）：永远在这一次调用里分出结果并结算，返回 `FightLog` 摘要。
 */
export function runEncounter(
  state: GameState,
  events: GameEvent[],
  beast: Huntable,
  entry: EncounterEntry,
  rng: () => number = Math.random,
  options: EncounterOptions = {}
): FightLog {
  return beginEncounter(state, events, beast, entry, rng, options, 'auto')!;
}

/** 新引擎的原始事件 → 旧 `FightLog` 同形摘要（只给一键打完的调用方与旧定向测试读，不参与结算） */
function summarize(raw: readonly BattleEvent[], end: BattleEnd | undefined, hpA: number, hpB: number): FightLog {
  const swings: Swing[] = [];
  const hp = { player: hpA, enemy: hpB };
  let round = 0, fleeMisses = 0;
  for (const e of raw) {
    if (e.t === 'round_start') round = e.round;
    else if (e.t === 'damage') { hp[e.target] = e.hpLeft; swings.push({ round, side: e.unit === 'player' ? 'a' : 'b', hit: true, dmg: e.dmg, hpLeft: e.hpLeft }); }
    else if (e.t === 'miss') swings.push({ round, side: e.unit === 'player' ? 'a' : 'b', hit: false, dmg: 0, hpLeft: hp[e.target] });
    else if (e.t === 'dot' || e.t === 'heal') hp[e.t === 'dot' ? e.unit : e.target] = e.hpLeft;
    else if (e.t === 'flee_failed' && e.unit === 'player') fleeMisses++;
  }
  return {
    swings, aHp: hp.player, bHp: hp.enemy, rounds: round,
    winner: end === 'player_won' ? 'a' : end === 'player_lost' ? 'b' : 'none',
    capped: end === 'round_limit', fled: end === 'player_fled', fleeMisses
  };
}

/** 普攻那一下的文风：按野物定制的句子优先（combat-text），没有就走上面四组通用池 */
function swingFlavor(foeKey: string, foeName: string, side: 'player' | 'enemy', hit: boolean): string {
  if (side === 'player') return shapedSwingText(foeKey, 'a', hit) ?? pick(hit ? MY_HIT : MY_MISS);
  return foeName + (shapedSwingText(foeKey, 'b', hit) ?? pick(hit ? ITS_HIT : ITS_MISS));
}

/**
 * 野物类战斗的结算（会话层在结局时**恰好调用一次**，C2-91）。口径逐条沿用旧 runEncounter：
 * 击杀事实（beastKey / incidentId）→ 了结事件 → 修为 / 掉落 / 灵石 → 冲关；败逃代价；试炼六照面；非致死只报胜负。
 */
function settleBeast(state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd, rand: () => number): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const foe = { foeKind: 'beast' as const };
  const m = rec.meta;
  const name = String(m['name'] ?? rec.state.enemy.name), key = String(m['key'] ?? '');
  const trial = m['entry'] === 'trial';
  const win = end === 'player_won';

  /* 非致死战斗不发击杀事实、旧野怪奖励或败逃惩罚（C2-06）。小比 / 秘境按各自规则结算。 */
  if (m['nonlethal'] === true) {
    events.push({ t: win ? 'good' : 'bad', text: win
      ? '你击退了' + name + '。'
      : end === 'round_limit' ? '这一场未分胜负，交手结束。' : '你被' + name + '击退，交手结束。', ...at, memo: true });
    if (rec.restore) events.push({ t: 'sys', text: '切磋结束，气血与' + mpNameOf(p) + '恢复到开打前。', ...at });
    return;
  }

  events.push({ t: win ? 'good' : 'bad', text: text('fight', { win, foeKey: key, foeName: name }), ...at });
  if (end === 'round_limit') events.push({ t: 'sys', text: '缠了半晌，谁也没能撂倒谁。你退出来了。', ...at });

  if (win) {
    const pgx=pgxRegisteredEnemy(key);
    if(pgx){
      /* ★ 结算可能晚于玩家离开战斗地（移动退出 / 超时自动）：战斗地只认会话凭据，不读当前位置 p.loc。 */
      const pgxLoc=String(m['pgxProfileSource']??p.loc),pgxAt={loc:pgxLoc,actor:p.id};
      const profile=pgxRegisteredProfile(key,pgxLoc);
      // Only the real persisted instance can produce a victory stamp; a shared boss template alone is insufficient.
      if(!profile||m['pgxContentVersion']!==1||m['pgxStageRealm']!==profile.stage.realm||m['pgxStageLayer']!==profile.stage.layer||
        rec.state.ended!=='player_won'||rec.state.enemy.hp>0||rec.state.enemy.id!=='beast:'+key||rec.state.player.id!==p.id||
        ['hpMax','mpMax','atk','magic','def','res'].some(k=>rec.state.enemy[k as 'hpMax']!==profile.unit[k as 'hpMax'])){
        events.push({t:'sys',text:'交手凭据不完整，此次不结算奖励。',...pgxAt});return;
      }
      events.push({t:'unit_died',text:name+'倒在地上。',...pgxAt,audience:'scene',...foe,beastKey:key,
        pgxBattle:{templateId:key,profileSource:profile.profileSource,stage:{version:1,realmId:profile.stage.realm,layer:profile.stage.layer},outcome:'won'},
        pgxDisclosure:{version:1,contentIds:[pgx.institutionId,profile.profileSource],ownerId:null,scope:'scene'}});
      if(rand()<pgx.dropChance)for(const id of pgx.materialIds){const material=pgxRegisteredItem(id);if(!material)throw new Error('PGX drop mapping missing');addItem(p,material.itemKey,pgx.dropQuantity);
        events.push({t:'good',text:'拾得：'+material.itemKey,...pgxAt,memo:true,audience:'self',pgxDisclosure:{version:1,contentIds:[material.id],ownerId:p.id,scope:'self'}});}
      return;
    }
    events.push({
      t: 'unit_died',
      text: trial ? '石傀的关节一松，慢慢跪在了台上。' : String(m['foeNoun'] ?? name) + '倒在血泊里。',
      loc: p.loc,
      actor: p.id,
      audience: 'scene',
      ...foe,
      /* ★ M7-03：**击败的是哪一种敌人** —— 结构化 key，只在批内有效（quest-judges.killEnemyKey 的唯一判据） */
      beastKey: key,
      /* ★ T-096：击败的是**哪一次**事件里的那一头 */
      ...(typeof m['incidentId'] === 'string' ? { incidentId: m['incidentId'] } : {})
    });
    /* ★★ T-096：事件的唯一了结点（hunt / fight / trial 共用这一处胜利分支） */
    if (typeof m['incidentId'] === 'string') resolveIncident(state.world, m['incidentId'], p.id, events, events.length - 1);

    const g = Math.round(Number(m['cult'] ?? 0) * (1 + p.realm * 0.1));
    const before = statSnap(p);
    const reached = gainCult(p, g);
    events.push({ t: 'good', text: (trial ? '你击败了' : '你击杀了') + name + (g > 0 ? '，修为 +' + g : ''), ...at, memo: true });
    const drop = String(m['drop'] ?? '');
    if (drop && rand() < 0.7) {
      addItem(p, drop, 1);
      events.push({ t: 'good', text: '拾得：' + drop, ...at, memo: true });
    }
    /* ★ CH3-GOLDEN-CORE-01：金丹档敌人（强度阶 > 27）直接掉中品灵石，上品只在后期守点少量掉；其余仍是原来的下品规则 */
    const foeDef = BEASTS.find((b) => b.key === key);
    const rank = enemyRankOf(key);
    const goldenLoot = rank === undefined ? null : goldenKillLootOf({ rank, tier: foeDef?.tier ?? 'normal', guard: foeDef?.guard === true, key }, rand);
    if (goldenLoot) {
      if (goldenLoot.mid && changeStones(p, { mid: goldenLoot.mid })) events.push({ t: 'good', text: '搜到 ' + goldenLoot.mid + ' 块中品灵石。', ...at, memo: true });
      if (goldenLoot.high && changeStones(p, { high: goldenLoot.high })) events.push({ t: 'good', text: '在' + name + '身下摸到 1 块上品灵石，温润得不像凡物。', ...at, memo: true });
    } else if (rand() < 0.4) {
      const s = 2 + Math.floor(rand() * 8);
      p.stones += s;
      events.push({ t: 'good', text: '搜到 ' + s + ' 块灵石。', ...at, memo: true });
    }
    for (const r of reached) events.push({ t: 'epic', text: text('breakthrough', { realm: r, player: p }), ...at, memo: true });
    if (reached.length) events.push({ t: 'epic', text: realmGainText(before, p), ...at, memo: true });   /* ★ T-176 */
    return;
  }

  if (end === 'player_fled') {
    events.push({ t: 'bad', text: '气血翻涌，眼前一阵发黑 —— 你趁它退开的空当，抽身就走。', ...at, memo: true });
    const cost = applyFleeCost(p, rand);
    if (cost) events.push({ t: 'bad', text: cost, ...at, memo: true });
  } else {
    events.push({ t: 'bad', text: trial && end === 'round_limit' ? '六个照面已过，石傀停住。你记起江砚在山脚说过的话：“歇口气再来。山不会跑。”' : '你退了。' + name + '没有追。', ...at });
  }
  /* 玩家自己倒下：别人看得见（自述由 Gateway 的 onDeath 补） */
  if (end === 'player_lost') {
    events.push({ t: 'unit_died', text: p.name + '倒了下去。', loc: p.loc, actor: p.id, audience: 'scene', othersOnly: true, ...foe });
  }
}

registerBattleKind(BEAST_BATTLE_KIND, settleBeast,
  (rec, side, hit) => swingFlavor(String(rec.meta['key'] ?? ''), rec.state.enemy.name, side, hit));

/**
 * ★ **C2-64：外门小比的结算**（会话层在结局时**恰好调用一次**）。
 *
 * 与 settleBeast 的差别只有三处：文案是人形切磋（野物池的「它 / 獠牙」用在同门身上出戏）、
 * **记名次**（写玩家本宗账，胜 / 未胜各自入栏），以及全胜时挂一条夺魁事迹的来源证据
 * （C2-48a 的第四个来源，提交事务里由 `materializeSectDeeds` 记账）。
 *
 * 「输了只影响名次」是**本函数的一整条纪律**：不发死亡、不给修为 / 掉落 / 灵石、
 * 不扣败逃代价 —— 气血与灵力由 `restoreAfter`（C2-06）恢复到开打前，这里一概不碰。
 * 回合用尽（`round_limit`）算未胜、认输（`player_fled`）算未胜：小比要见胜负。
 */
function settleArena(state: GameState, events: GameEvent[], rec: BattleRecord, end: BattleEnd): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const name = String(rec.meta['name'] ?? rec.state.enemy.name);
  const win = end === 'player_won';

  events.push({
    t: win ? 'good' : 'bad',
    text: win ? ARENA_WIN_TEXT(name)
      : end === 'player_fled' ? ARENA_YIELD_TEXT(name)
        : end === 'round_limit' ? ARENA_DRAW_TEXT(name)
          : ARENA_LOSE_TEXT(name),
    ...at, memo: true
  });
  /* 小比场是公开的：这一场的胜负给同地点的人看见（旁观视角，不带"你…"） */
  events.push({ t: win ? 'good' : 'bad', text: ARENA_END_SCENE(p.name, name, win), loc: p.loc, actor: p.id, audience: 'scene', othersOnly: true });
  if (rec.restore) events.push({ t: 'sys', text: '切磋结束，气血与' + mpNameOf(p) + '恢复到开打前。', ...at });

  /* ---- 记名次（唯一的写；世界状态一律不碰） ---- */
  const cfg = playerSectConfig(p);                 /* 入口保证了是外门弟子，这里只防御配置漂移 */
  const roster = arenaRosterOf(cfg, p);
  const round = typeof rec.meta['arenaRound'] === 'number' ? rec.meta['arenaRound'] : arenaRoundOf(state.world.day);
  const npcId = arenaNpcIdOf(String(rec.meta['key'] ?? ''));
  if (!npcId || !roster.some((f) => f.npcId === npcId)) return;
  const before = arenaStateOf(arenaRecordOf(p), round, roster);
  const after = recordArenaDuel(p, npcId, win, round, roster);
  const met = after.wins.length + after.losses.length;
  /* ★ UX-B7a：有进行中的“小比夺魁”内门考核且本届算数时，进度句后补半句（不新增条目） */
  const asm = state.schoolContext?.inner.assessment;
  const counts = asm?.path === 'arena' && asm.status === 'pending' && state.schoolContext!.c.id === cfg?.id && round >= (asm.arenaRound ?? Number.POSITIVE_INFINITY);
  const progress = ARENA_PROGRESS_TEXT(met, roster.length, after.wins.length);
  events.push({ t: 'sys', text: counts ? progress.replace(/。$/, '') + '（内门考核：已胜 ' + after.wins.length + '/' + roster.length + '）。' : progress, ...at });
  if (!after.done) return;
  if (!before.done) rewardArenaRound(p, events, after);
  events.push({ t: 'good', text: ARENA_ROUND_CLOSED_TEXT(after.rank, after.wins.length, roster.length, arenaNextDayOf(round)), ...at, memo: true });
  /* 全胜 = 夺魁 ⇒ 挂证据（私有回执 + WeakMap）；落库拿到真实 id 后的记账在提交事务里 */
  if (after.wins.length === roster.length) rememberArenaDeedSource(state.world, p, round, events);
}

/* 小比的人形文风（野物池不能用：那里的「它 / 前爪 / 獠牙」对同门出戏） */
registerBattleKind(ARENA_BATTLE_KIND, settleArena,
  (_rec, side, hit) => side === 'player'
    ? pick(hit ? ARENA_MY_HIT : ARENA_MY_MISS)
    : _rec.state.enemy.name + pick(hit ? ARENA_FOE_HIT : ARENA_FOE_MISS));

/* ================= fight 动作 ================= */

/**
 * ★ **M7-08：试炼** —— 认准"试炼石傀"且人就在试炼台时走这一支。
 *
 * 四条边界（都有定向断言）：
 *   · **准入**由 `trialRefusal()` 给（规则在 `sect-trial.ts`，文案在那边）——
 *     拒绝时**不调 `afterAction`**（规格 §6.1：不推进世界时间）；
 *   · **零世界写入**：不生成 NPC、不写 `w.npc`、不写任何世界唯一事实；
 *   · **按玩家各自生成**：对手取自静态表 `BEASTS`（`locs: []` ⇒ 只可能从这里来）；
 *   · 输了**可以重来**：第 9 级的判据是"**打赢**"，不是"上台过"。
 */
function doTrial(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  const refused = trialRefusal(p);
  if (refused) {
    events.push({ t: 'sys', text: TRIAL_REFUSAL_TEXT[refused], ...at });
    return;
  }

  const foe = beastByKey(TRIAL_FOE_KEY);
  if (!foe) {
    /*
     * 静态表缺条目是本项目最不该发生的一类事故（`questLineSelfCheck` 那一族）。
     * 这里**不能静默**：静默 = 玩家点了"打"却什么都没发生，而日志里连一句都没有。
     */
    events.push({ t: 'bad', text: '台上空了 —— 石傀不在这里。', ...at });
    return;
  }

  beginEncounter(state, events, foe, 'trial');
  afterAction(state, events, 1);
}

/**
 * ★ **C2-64：外门小比** —— 认准名单上的同门、且人就在本宗小比场时走这一支。
 *
 * 与试炼（`doTrial`）同一形状：
 *   · 准入由规则层给（`arenaRefusal`，文案在 `data/sect-arena.ts`）—— 拒绝时**不调 `afterAction`**；
 *   · 开打走同一套 `beginEncounter`（`'arena'` 入口）：不致死、满状态上台、打完恢复（C2-06 既有机制）；
 *   · **零世界写入**：不动 `w.npc`、不写世界唯一事实；对手数值由 `layerBaseline` 按配置生成。
 */
function doArena(state: GameState, events: GameEvent[], name: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  const refused = arenaRefusal(p, state.world, name);
  if (refused) {
    events.push({ t: 'sys', text: ARENA_REFUSAL_TEXT[refused], ...at });
    return;
  }

  const cfg = playerSectConfig(p)!;                /* refusal 已担保本宗配置与名单都在 */
  const foeDef = arenaFoeByName(cfg, name, state.world, p)!;
  const beast = arenaBeastOf(cfg, foeDef, state.world);
  if (!beast) {
    /* 名单指向的本宗 NPC 在定义表里缺条 —— 与 doTrial 同一口径：绝不静默 */
    events.push({ t: 'bad', text: '台上不见人影 —— 名单上的人没有来。', ...at });
    return;
  }

  beginEncounter(state, events, beast, 'arena', Math.random, { nonlethal: true, restoreAfter: true });
  afterAction(state, events, 1);
}

function doFight(state: GameState, events: GameEvent[], name?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };

  /*
   * ★ 试炼分支**放在最前**，且只用"名字 + 地点"两个条件：
   *   石傀不在任何路遇池里（`locs: []`），所以它**只能**由这条路进来；
   *   而血量、地点 tag（`山`/`野`）这些既有门槛**不适用于**试炼
   *   （规格 §6.1 的准入只有两条：境界 ≥1、第 8 级；"带伤"那条是保守加严）。
   */
  if (name === TRIAL_FOE_NAME && p.loc === TRIAL_LOC) {
    doTrial(state, events);
    return;
  }

  /*
   * ★ C2-64：小比分支 —— 人在**本宗**小比场、报的名字是名单上的同门才走小比；
   *   「能不能打」（身份 / 届 / 交过手）由 `doArena` 里的规则层给，这里只分发。
   *   名字不在名单上 ⇒ 落回常规路径（小比场是「界」，会得到「此处见不到」）。
   */
  if (arenaDuelHere(p, state.world, name)) {
    doArena(state, events, name!);
    return;
  }

  if (!huntableHere(state)) {
    events.push({ t: 'sys', text: '这地方没什么可打的。', ...at });
    return;
  }
  if (p.hp < 12) {
    events.push({ t: 'bad', text: '你伤成这样，出去就是送死。先歇一歇再走。', ...at });
    return;
  }

  /* 不带目标名：把**此地**可打的东西列出来，让玩家自己挑。
     **不猜**他指谁 —— 猜错就是替玩家做决定，而且会掩盖前端的参数错误。
     ★ M7-04：列的是 `beastsAt(此地)`，不是全世界 —— 列出一个打不了的名字是误导。 */
  if (!name) {
    /*
     * ★ M7-08：**够格**的玩家站在试炼台上时，石傀也出现在这份清单里。
     *
     * 为什么按"够格"过滤而不是一律列出：这是"此地可打之物"，不是"此地之物"。
     * 把还打不了的东西列进去，等于让玩家按提示点了却被打回 —— 而且它顺手保住了
     * parity（探针玩家 `stage = 0`，清单一个字节不变）。
     */
    const here = foesFor(p, state.world).map((b) => b.name);
    if (p.loc === TRIAL_LOC && trialOpen(p)) here.push(TRIAL_FOE_NAME);
    events.push({
      t: 'sys',
      text: here.length
        ? '要打什么？此地的野物：' + here.join('、') + '。'
        : '这地方没什么可打的。',
      ...at
    });
    return;
  }

  /* ★ PGX OFF 的新内容会从野物池撤下，但本人已付费委托/课程的确切目标仍须可打 —— 恢复清单由规则层给，不按名字猜。 */
  const recovery = state.pgxContent?.recoveryBattles?.find(r=>r.profileSource===p.loc&&pgxRegisteredEnemy(r.templateId)?.name===name);
  const beast = findBeast(p.loc, name, state.world, p) ?? (recovery ? beastByKey(recovery.templateId) : undefined);
  if (!beast) {
    /* 两种拒绝共用一句话：世上没有、或者**此地没有** —— 都是"此处见不到"。
       客户端传一个不存在的东西照样被拒（绝不"入参即真相"）。 */
    events.push({ t: 'sys', text: '此处见不到' + name + '。', ...at });
    return;
  }

  const firstEncounterEvent=events.length;
  beginEncounter(state, events, beast, 'fight');
  if(pgxRegisteredEnemy(beast.key)&&!events.slice(firstEncounterEvent).some(e=>e.t==='combat_start'))return;
  afterAction(state, events, 1);
}

registerAction('fight', (state, events, action) => {
  const before=state.player.flags.battle;
  if(handleChapter5Fight(state,events,action)){if(!before && state.player.flags.battle)afterAction(state,events,1);return;}
  if(handleChapter4Challenge(state,events,action)){if(!before && state.player.flags.battle)afterAction(state,events,1);return;}
  doFight(state, events, action.name);
});
