import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../shared/config.ts';
import {memoInReadOnlyProjection} from './projection-scope.ts';
const questPlacesReadMemo=Symbol('quest-place-read-only');
import { mainProofText } from './chapter-story.ts';
import { guidanceTargetOf, type GuidanceTarget } from './guidance-target.ts';
import { trainingPlaceOf } from './training-place.ts';
/**
 * 主线《求仙》状态机 —— PRD §30-31，M3 验收「凡人 -> 获得功法 -> 炼气」。
 *
 * 三条设计约束，都是为了不变成第二份战斗循环那样的重复实现：
 *
 * 1. **判据只看服务端事实。**
 *    - 说过话  : `p.flags.talked[id]`（只有 talk 的实现体写它）
 *    - 探过哪  : **本次动作产出的事件**（`t === 'explore'` 且 `loc` 匹配）
 *    - 得功法 / 炼气 : `p.arts` / `p.realm`
 *    客户端伪造不了其中任何一条 —— 与 D-020（功法资格只能来自已写下的事实）同一口径。
 *    `explore` 档来自真实物品发现或任务要求的实地调查（T-220）；
 *    无掉落也能调查，但「被拒的探索」不会推进主线。
 *
 *    唯一读的入参是 `action.type`，而且只用来区分 `explore` 与 `search`。
 *    它是 Gateway **据以分发 handler** 的值 —— 伪造它等于真的执行那个动作、
 *    照样扣 2 个时辰，所以它不是一条可绕过的旁路；
 *    `name` / `text` 这类自由字段本模块**一概不读**。
 *
 * 2. **挂在事件钩子上，不碰任何动作实现体。**
 *    唯一调用点在 `actions.ts` 的 `performAction()` 里：动作跑完、事件产出之后。
 *    于是 talk / explore / learn / cultivate / hunt 全都被自动覆盖，
 *    而 TASKS.yaml 原本预留要改的 `talk.ts` / `explore.ts` **一个字都不用动**。
 *
 * 3. **只前进、不后退；每轮只检查「下一级」。**
 *    因此跨阶段不会误推进 —— 在山林里翻十次地，也不会因为包里凑巧有功法就跳到第五级。
 *    同一轮内可以连推多级：一次「细搜」若已满足三、四两级的判据，就会按顺序连着落两条；
 *    学会功法的那一刻修为往往早已够，于是「得功法 -> 炼气」也是连着两级 ——
 *    这是**有意的**，它把 D-020 遗留的「可能先被推到炼气再学功法」在**台账口径上拧回正序**：
 *    玩家读到的顺序永远是 得功法 在前、炼气 在后。
 *
 * 4. ★ **M5-F（T-067）追加的一条判据**：`stageReachedByHook()`。
 *    第 2/3/4 章**额外接受**"玩家已经知道某个 canon 事实（`PlayerFlags.knowledge`，
 *    置信度 ≥ 0.5）"作为达成条件 —— 于是动态世界里的真实经历可以成为主线的**另一种合法入口**，
 *    而主线不再只由一串固定动作构成。
 *    ⚠️ 三条边界：① **六级顺序 / 编号 / 旧判据一个字都没变**（只是 `||` 追加一条）；
 *    ② 第 1/5/6 章**没有** Hook 入口（"得功法 → 炼气"只能靠真实状态，见 `mainline.ts`）；
 *    ③ 本模块**仍然只写 `p.quests`** —— Hook 只参与"下一级成立吗"的判定，
 *       推进依旧只能由 `advanceQuests()` 在玩家动作产出事件之后做。
 *
 * **零数值副作用**：本模块只写 `p.quests` 与事件文本，不改任何属性、不给任何物品。
 * 主线奖励（若有）属后续 TASK；Alpha 阶段 PRD 给这条线的验收就是「拿到功法、走进炼气」。
 */
import type { Action, EventKind, GameEvent, GameState, Player, WorldState } from './types.ts';
/* ★ M5-F（T-067）：**追加**的一条判据 —— "玩家已经知道某件事"也算这一章达成。
 * ⚠️ 它只回答"下一级成立吗"，**不写任何东西**：推进仍然只能由本文件的 `advanceQuests()` 做。
 * ⚠️ 它只覆盖第 2/3/4 章（`mainline.STAGE_HOOKS` 是写死的闭集表），
 *    第 5/6 章"得功法 → 炼气"永远只能靠真实状态（见 `mainline.ts` 的文件头）。 */
import { stageReachedByHook } from './mainline.ts';
/*
 * ★ **M7-05：第 7~11 级的判据一律来自 M7-03 的闭集**（`quest-judges.ts`）。
 * 第 1~6 级**不**改用它（那两级要的是"真翻出东西"与"已学功法"，闭集里表达不出来）——
 * 取舍见规格 §1.2 与 DECISIONS D-109 §3。
 */
import {
  discoverLocation, hasItem, killEnemyKey, realmAtLeast, talkNpc
} from './quest-judges.ts';
/* ★ M7-06：五条固定支线的**定义**（只读数据；注册在下面 `registerQuestLine` 那一段） */
import { SIDEQUEST_LINES } from './data/sidequests.ts';
import { STAGE_GO } from './data/quest-go.ts';
/* ★ MAP-COG 首期：把"任务告诉过你的地方"交给地图认知读口（注册表在 map-cognition；
   依赖方向 questline → map-cognition 是单向的，避免 domain 之间成环）。 */
import { QUEST_MENTION_REVEALS, QUEST_ROUTE_REVEALS } from './data/map-knowledge.ts';
import { registerQuestPlaceOracle, registerQuestRouteOracle, rememberQuestReveals } from './map-cognition.ts';
import { NEWCOMER_LINE, chapterOneCoda, inWishPhase, chapterBeat } from './chapter1.ts';
import { SECT_OPENING_LINE } from './data/sect-opening-line.ts';
import { CANGLING_TRIAL_LINE } from './data/questline-cangling.ts';
import { DANXIA_SERVICE_LINE } from './data/questline-danxia.ts';
/* ★ T-198：认人（提示里不认识的人括注样子） */
import { annotateHearsayNames, unknownNamePairs } from './acquaintance.ts';
/* ★ M7-03：奖励的**唯一数值来源**是静态表（`grantOf`）与 `ITEMS` 的键，
   本模块不猜任何数值、也不算任何数值。 */
import { addItem, gainCult, realmGainText, statSnap } from './store.ts';
import { ITEMS, LOCATIONS, REALM_COST } from './world-data.ts';
import { REWARD_TAG_IDS } from './data/rewards.ts';
import type { RewardTag } from './data/canon.ts';
import { grantOf } from './progression.ts';
/* 破境文案（规则文本池，不是 AI 调用）—— 与 `actions/cultivate.ts` 同一来源 */
import { text } from './ai.ts';

/** 主线标识。`p.quests[QUEST_KEY]` = 已达成的最新阶段号；0 / 缺失 = 未开始。 */
export const QUEST_KEY = 'qiuxian';

/** 一行叙述。`t` 决定前端配色，文案本身不承载规则。 */
export interface QuestLine {
  t: EventKind;
  text: string;
}

/** 阶段判定上下文。刻意只给这三样 —— 给多了就会有人拿它去算数。 */
export interface QuestCtx {
  world?: WorldState;
  player: Player;
  /** 本次动作产出的事件（含世界 tick 推的） */
  events: readonly GameEvent[];
  /** 本次是否是「细搜」（`search`，2 耗时、能翻出 deep 条目） */
  deep: boolean;
}

/**
 * 一级完成时发的**静态奖励**（M7-03）。
 *
 * ⚠️ **只允许两种写法**（由 `questLineSelfCheck()` 逐条核对）：
 *   · `items`：只能是 `ITEMS` 里**真实存在的键**；
 *   · `tags` ：只能是 `REWARDS` 的**标签**（具体数值由 `data/rewards.ts` 的静态表给）。
 *
 * 没有任何"自定义数值"的口子 —— 与 T-066「奖励数值只来自静态表、AI 一个字都改不了」
 * 是同一条纪律，也是本作奖励系统的唯一来路。
 */
export interface StageReward {
  items?: readonly string[];
  tags?: readonly RewardTag[];
}

export interface QuestStage {
  stage: number;
  title: string;
  /**
   * ★ M7-03：**当前该做什么**（M7-09 把它下发到界面）。
   *
   * 它是**纯展示字段**：不进事件流、不参与任何判据、不改任何状态 ——
   * 所以它也不进 parity（探针快照里没有 questView）。
   * ⚠️ 前端**不许**出现任何 hint 字面量（契约守卫归 M7-09）。
   */
  hint: string;
  /** T-216：服务器给出的剧情目标，不是新条件。 */
  /**
   * ★ **可选：hint 里提到的"人去哪了"会随世界变时，用它给出当下那一句**。
   *
   * 为什么需要它（2026-09-26 真人试玩实测）：主线第 5 级的 `hint` 写死了
   * 「去破庙」找青衣客 —— 而他在**耐心归零后是离开酒肆/破庙、常驻青云山脚**的
   * （`world-tick.tickCausal` + `store.newWorld` 的开场收束；`patience` 100 × 每 10 刻 −1
   * ⇒ 世界跑到第 1000 刻之后他就不在破庙了）。世界是**持续演化**的 ⇒ 写死地点的那句话
   * 会对后进玩家撒谎："人找不到"，而主线第 5~11 级全挂在它后面。
   *
   * 四条纪律：
   *   ① **纯只读**：只读世界真值（NPC 当前 `loc`），不写世界、不产事件、不掷随机数；
   *   ② **缺省回退**：不传 `world`（老调用方 / 单测）⇒ 一律用 `hint` 那一句，
   *      于是"线表原文"仍是唯一基线（守卫 `m7-09-guidance.test.ts` 的 A/B 组据此不变）；
   *   ③ **同一份模板**：动态那一句与 `hint` 共用同一个模板串（`{loc}` 占位），
   *      不许出现两套各写一遍的文案（那是本仓最容易漂移的形状）；
   *   ④ **不碰达成判据**：它只改"怎么告诉玩家"，`reached` / 事件 / 奖励一个字不动。
   */
  hintOf?: (world: WorldState, player?: Player) => string;
  /**
   * ★ **T-130：这一级"他会主动提一句"**（**只提及，不发布**）。
   *
   * 产品口径（2026-09-28 用户）：与主线相关的事，NPC 可以**主动提**一句，
   * 但**不要直接把它变成一条委托** —— "NPC 不是任务板"。
   *
   * 三条纪律：
   *   ① **不写任务簿、不占委托名额、不进事件流**（由 `talk` 的开场通道说，见 `actions/talk.ts`）；
   *   ② **只有被点名的那位会说**（`npcId`）—— 否则"全镇都知道你在打听什么"；
   *   ③ 台词是**规则文本**（写在线表里），不经 AI、不解析任何文案。
   */
  mention?: { npcId: string; line: string };
  /** 达成条件。**只允许读服务端事实与本次产出的事件**。 */
  reached: (ctx: QuestCtx) => boolean;
  /** 进入该阶段时追加的叙述（1~3 条） */
  enter: (ctx?: QuestCtx) => QuestLine[];
  /**
   * ★ T-180：**发完这一级的奖励之后**再说的话（可选）。
   * 第一章的收束要落在奖励小结之后 —— 先是「得物」，最后一句才是「这一世才开头」。
   * 与 `enter` 同一套渲染（私人、记行迹、同次多线时只记行迹）。
   */
  outro?: (ctx: QuestCtx) => QuestLine[];
  /** 可选：进入这一级时**发放一次**的静态奖励（M7-03 起） */
  reward?: StageReward;
  /**
   * ★ T-196 / D-216：**静悄悄地推进** —— 进入叙述与奖励小结只记进行迹（`journalOnly`），不在日志里弹横幅。
   * AnSen 2026-10-02：「接收新任务（如【初入江湖·二】）时……而不是聊着聊着突然跳出来」。
   * 判据、奖励、阶段号一个字不变，只改「上不上屏」。
   */
  quiet?: boolean;
}

/* ================= 事实读取（集中一处，便于审计「判据都来自哪」） ================= */

function hasSpokenTo(p: Player, id: string): boolean {
  return (p.flags?.talked?.[id] ?? 0) > 0;
}

/** 本次动作是否在 loc 有真实发现（物品或任务调查痕迹）。 */
function exploredAt(events: readonly GameEvent[], loc: string): boolean {
  return events.some((e) => e.t === 'explore' && e.loc === loc);
}

function hasArt(p: Player): boolean {
  return (p.arts?.length ?? 0) > 0;
}

/* ============ 会随世界变的那一句 hint（今天只有主线第 5 级） ============ */

/** 青衣客·李慕白 —— 全图唯一的 tier3 核心因果 NPC（id 与 `store.newWorld` / `tickCausal` 同一个） */
const LIMUBAI_ID = 'limubai';

/**
 * 主线第 5 级 hint 的**唯一模板**（`{loc}` = 他此刻在哪）。
 *
 * 静态那一句（`hint`）与动态那一句（`hintOf`）**都从这一个串来** ——
 * 两处各写一遍文案，是"改了一处忘了另一处"的标准形状。
 */
/* ★ T-171：传功的门改成「旧案已交代」，这句只在旧案交代之后、还没得授时出现 ⇒ 不再说「多谈几次」 */
const HINT_STAGE5 = '去{loc}，找青衣客 —— 旧案已经传开，他听说了你。「此地人物」里点他就是搭话；他若肯教，到静修场所点「参悟」习得功法。';
/** ★ T-173：口诀已经得授、功法还没参悟时的第 5 级引导（读 `flags.taught`；不必再去找他） */
const HINT_STAGE5_TAUGHT = '青衣客已经把口诀教给你了 —— 点「参悟《引气诀》」习得功法。跟踪本线索时可直接使用下方按钮，不必再去找他。';

/**
 * 青衣客**此刻**所在的地点名（读世界真值；任何一步取不到 ⇒ `null`）。
 *
 * ⚠️ 它**不判"他该在哪"**，只回答"他现在在哪"。他等不到人会走
 * （`patience` 归零 ⇒ `departed = true` 且 `loc = 'shanxia'`，见 `world-tick.tickCausal`），
 * 那是**世界真值**；本函数把这份真值原样交给引导 —— 于是界面不会指着一个空地方，
 * 玩家也不会在第 5 级卡住（主线 5~11 级全挂在"找到他、谈四次"之后）。
 */
function limubaiWhere(world: WorldState): string | null {
  const st = world?.npc?.[LIMUBAI_ID];
  if (!st || typeof st.loc !== 'string') return null;
  return LOCATIONS[st.loc]?.name ?? null;
}

/**
 * ★ **T-153 / D-168：他还在不在"世上"**。
 *
 * 三种状态必须分开（用户 2026-09-30 口径）：
 *
 * | 状态 | 判据 | 引导该怎么写 |
 * |---|---|---|
 * | 在场（含离场后常驻青云山脚） | `loc` 指向一个**真实地点** | 指他此刻在的地方（`HINT_STAGE5`） |
 * | 只是暂时不在当前地点 | 同上（世界真值会变，引导跟着变） | 同上 —— **不许误报死路** |
 * | **永久不在世上** | `world.npc` 里没有他，或 `loc` **不是任何真实地点**（如 `__gone__`） | 明说「此路已断」，且**不再指任何地点** |
 *
 * 为什么用「loc 是否落在 LOCATIONS 里」当判据：`world-tick.tickCausal` 的离场是 `loc = 'shanxia'`
 * （**仍在世上**，玩家找得到，D-137 已修）；而软锁扰动 p1b 的"彻底移出世界"是 `loc = '__gone__'`
 * —— 那是**不存在的地点**，玩家永远走不到。（D-168 逐字登记的那条 B 类死路。）
 */
function limubaiInWorld(world: WorldState): boolean {
  const st = world?.npc?.[LIMUBAI_ID];
  return !!st && typeof st.loc === 'string' && !!LOCATIONS[st.loc];
}

/**
 * ★ **T-153 / D-168 的落点**：唯一传授者不在世上时的引导（D-165 §②「必须明确提示此路已断」）。
 *
 * 三条纪律：
 *   ① **明说断了**（含「此路已断」四字，界面与探针都按它判定）；
 *   ② **不再指路** —— 不出现任何地点名，也不出现 NPC 全名（玩家不会照着一条死路来回走）；
 *   ③ **不泄露内部标识** —— 没有 stage 号、flag 名、`limubai` 这类 id。
 */
const HINT_STAGE5_BROKEN = '此路已断 —— 那位青衣客已不在世上，再没人能教你引气的法子。这条问道路走到这里为止了。';

/* ================= 六个阶段 =================
   顺序即契约：酒肆传闻 -> 商人或修士 -> 山林探索 -> 商队遇袭 -> 得功法 -> 炼气。
   地理上是一圈顺路（镇中心 -> 官道 -> 山林 -> 回官道 -> 药铺 -> 破庙），
   只有一次折返，而那次折返是第三级的叙述要求的。
============================================ */

export const STAGES: QuestStage[] = [
  {
    stage: 1,
    title: '酒肆传闻',
    /* ★ T-131：hint 一律写成「剧情一句 + 点哪里一句」—— 新人卡的不是"不知道做什么"，
       是"不知道在哪点"。点名的入口名必须与界面**一字不差**，改按钮名要同步改这里
       （方向守卫见 `m7-09-guidance.test.ts` 的 E 组）。 */
    hint: '先在酒肆里问问：北边破庙那位客人，是什么来头。「此地人物」里点王掌柜的名字，就是上前搭话。',
    /* 只认**王掌柜**。这里踩过一个坑：起初一级也接受玄清子，但玄清子同时是二级
       「商人或修士」里的那位修士，于是「先跟玄清子说一句话」会在一轮里连落两级，
       把两级压成了一级。所以一级收窄到酒肆掌柜（传闻的源头），修士归二级。
       他是出生地酒肆的常驻 NPC，第一句话就该是跟他说的。
       ★ D-325 修订（AnSen 2026-11-03 实测反馈"隐藏期还弹【求仙·一】很突兀"）：
       第 1 级的达成也挂上露脸门槛 —— 新手线没收束、也没见过青衣客时，跟掌柜说话
       只推进《初入江湖》，《求仙》连同它的横幅一起等到收束那刻才开始。
       老档（新手线早已完成）行为不变。 */
    reached: (c) => hasSpokenTo(c.player, 'wangzhanggui') && mainlineRevealed(c.player),
    /* ★ T-130：他**主动提一句**（与 hint 说同一件事，但由人说出口）—— 不是委托。 */
    mention: {
      npcId: 'wangzhanggui',
      line: '北边破庙里那位，听说四年没下过山，这次却来了。你若真想打听，得自己登门去问 —— 我这儿的酒话，听一半便够了。'
    },
    enter: () => [
      { t: 'epic', text: '【求仙·一】酒肆传闻' },
      {
        t: 'sys',
        text: '酒肆里有人压低了声音，说起北边破庙那位青衣客：听说他在山上四年没下过山，如今却来了。剑横在膝上，不肯多说话。'
      },
      { t: 'sys', text: '王掌柜又提起一桩旧案：“前些时日，那趟商队在官道上出了事。人都救回来了，回来的人却不肯多说。你若路过，留心蓝线药箱和拖行的痕迹。”' }
    ]
  },
  {
    stage: 2,
    title: '商人或修士',
    /* ★ T-241：原句只列四种身份、不说在哪 —— T-139 的新手顺着「北边破庙」的传闻走到青云山门，
       在那儿问错人上百步。玄清子就坐在第 1 级刚去过的酒肆（`data/quest-go` 登记去处），先点他；其余三人照旧算数。 */
    hint: '酒肆里喝酒的老道士玄清子知道些内情 —— 在「此地人物」点他搭话。货郎、樵夫或猎户也听过些风声。要去别处，点「可去之处」里的一处就走。',
    /* PRD §30 写的是「商人 / 神秘修士」，实现上取**二者之一**：
       货郎（商人，官道）或 玄清子（修士，酒肆）。
       樵夫与猎户也算 —— 他们同样只在外围打转，说的其实是同一件事。 */
    reached: (c) =>
      hasSpokenTo(c.player, 'xuanqingzi') ||
      hasSpokenTo(c.player, 'huolang') ||
      hasSpokenTo(c.player, 'qiaofu') ||
      hasSpokenTo(c.player, 'zhoudatyan') ||
      /* ★ T-067 追加判据：知道"那位青衣客在等人"也算"有人指路" */
      stageReachedByHook(c.player, 2),
    enter: (c) => [
      { t: 'epic', text: '【求仙·二】有人指路' },
      {
        t: 'sys',
        text: c && hasSpokenTo(c.player, 'huolang') ? '货郎说：“那批箱子封边是蓝线。遇着碎布，认一认。说是药，可沉得不像药。”他只见过货，劫道之人却没亲眼见过。'
          : c && hasSpokenTo(c.player, 'qiaofu') ? '樵夫说：“断枝一面平，另一面有拖痕。你往官道那头找。林子里的野物这些天死得怪，身上都没血。”至于是谁动的手，他没看见。'
          : c && hasSpokenTo(c.player, 'zhoudatyan') ? '周大眼说：“那不是野物拖羊留下的。地上有箱角刮出来的直棱。拖到林子深处就没了。那块地方，野物都不去。青衣客等南边来的人，那只是听来的。”'
          : c && hasSpokenTo(c.player, 'xuanqingzi') ? '玄清子晃了晃酒壶：“都说他在等人。谁亲耳听他讲过？山下的事，山下了。山上的事……莫问。要查官道，先看痕迹。”'
          : '你听到了青衣客与官道旧事的些许线索。消息都指向镇后山林；至于他为何等人，单凭传闻，仍难断定。'
      },
      { t: 'sys', text: '线索连成一条路 —— 南出青石镇，循官道而行，入山林。' }
    ]
  },
  {
    stage: 3,
    title: '山林探索',
    hint: '出镇往南，走官道，进镇后山林调查痕迹。到了地方，在游历页顶部跟踪「求仙」线索后点「四下打量」，也可在下方行事栏点「细搜」，调查不要求捡到物品。',
    /* explore 与 search 都算「探过了」：先到先得，不惩罚直接细搜的人。 */
    reached: (c) => exploredAt(c.events, 'shanlin') || stageReachedByHook(c.player, 3),
    enter: (c) => [
      { t: 'epic', text: '【求仙·三】山林里的痕迹' },
      {
        t: 'sys',
        text: c && exploredAt(c.events, 'shanlin')
          ? mainProofText(c.player, 'beasts', c.world?.incidents?.shanlin_beast?.state === 'active')
          : '你得知山林里留有蓝封碎屑、拖行痕迹与齐整断枝。消息接上了商队旧案 —— 只是听闻不等于亲眼所见。'
      },
      { t: 'sys', text: '循着痕迹望去，它穿林而出，接上了南边官道。' }
    ]
  },
  {
    stage: 4,
    title: '商队遇袭',
    hint: '回官道，蹲下身细搜 —— 荒草底下的东西，只看一眼看不见。「细搜」就在游历页下方的行事栏里。',
    /* 必须**在官道细搜**。两个理由：
       ① explore 与 search 的差别本身就是 PRD §31 要的那一步 ——
          车在路边荒草底下，不蹲下去看不见；
       ② 地点选官道而不是山林，是为了跟 T-017 已经写下的官道线索对上
          （「官道的车辙比前几日深了，像是夜里走过重车」「老槐树上钉的铜钱里，
          有两枚是新的 —— 断口还没锈」）。否则两套内容会各说各话。
       代价是玩家得在官道—山林之间多走一趟；而这一趟正是三级叙述要求他走的：
       痕迹出了林子、接上官道。 */
    reached: (c) => (c.deep && exploredAt(c.events, 'guandao')) || stageReachedByHook(c.player, 4),
    enter: (c) => [
      { t: 'epic', text: '【求仙·四】商队遇袭' },
      {
        t: 'sys',
        text: c?.deep && exploredAt(c.events, 'guandao')
          ? mainProofText(c.player, 'box')
          : '你从线索中得知，官道旧车旁有蓝封货箱与被截断的绳索 —— 那是商队遇袭留下的旧迹；你并未因此亲临其地。'
      },
      {
        t: 'epic',
        text: '伤者当日已被脚夫救回镇上，伤愈后由家人接走。至于青衣客“在等一个南边来的人”的说法，也不过是伤者转述的酒话。带着这些线索回去，与王掌柜核对旧账。'
      },
      { t: 'sys', text: '旧案还牵着老槐树上两枚新断的铜钱；其余旧钱多半是行人祈愿所挂，不可混为一谈。' }
    ]
  },
  {
    stage: 5,
    title: '得功法',
    hint: HINT_STAGE5.replace('{loc}', '破庙'),
    /* ★ 2026-09-26：他**不常驻破庙** —— 耐心归零后会走（`loc = 'shanxia'`）。
       写死"去破庙"对后进玩家是**假的**（实测：世界第 136 日时他已在青云山脚，
       玩家按引导去了两次破庙都是空的）。这里改成读世界真值给当下那一句。 */
    /* ★ T-153 / D-168 的三态（**判序即语义**）：
       ① 他**不在世上** ⇒ 明说此路已断 —— 这一条**优先于**"先去交代旧案"那个子步骤：
          旧案可以交代，但交代完也换不来功法（唯一传授者没了），先告诉玩家路断了比让他白跑更重要；
       ② 他仍在世上、旧案未交代 ⇒ 指王掌柜（那一步仍然做得成，也是引气丹的来源）；
       ③ 他仍在世上、旧案已交代 ⇒ 指他**此刻真在**的地方（含离场后常驻青云山脚）——
          **只是暂时不在某处，绝不误报死路**（D-165 §② 的另一半）。 */
    /* ★ T-173：「此路已断」只对**还没得授**的人成立 —— 得授的人口诀已在身上，参悟不需要他在场。 */
    hintOf: (w, p) => !limubaiInWorld(w) && p?.flags.taught !== true
      ? HINT_STAGE5_BROKEN
      : p && !p.flags.chapter1?.caseReported
        ? '去' + (LOCATIONS[w.npc.wangzhanggui?.loc]?.name ?? '酒肆') + '，在「此地人物」找王掌柜，点「交代商队旧案」，核对线索并领取引气丹；已经学过功法也要交代。'
        /* ★ T-173：已经得授（他教过了）⇒ 下一步是参悟，不是再去找他（审查 P0-2：玩家照着引导跑去破庙，
           只换来一句沉默，而参悟在哪儿都能做）。 */
        : p?.flags.taught === true
          ? (trainingPlaceOf(p.loc, 'quiet') ? HINT_STAGE5_TAUGHT
            : '青衣客已经把口诀教给你了。此处不宜静坐参悟或修炼；先到悦来酒肆的客舍，再点「参悟《引气诀》」习得功法。')
          : w.npc.limubai?.departed === true
            ? '青衣客已离去。去' + (LOCATIONS[w.npc.xuanqingzi?.loc]?.name ?? '酒肆') + '找玄清子，在人物卡点「请教入门引气法」；也可从山门手抄参悟《抱元诀》。'
          : HINT_STAGE5.replace('{loc}', limubaiWhere(w) ?? '破庙'),
    /*
     * ★ M7-03：**引气丹的保底来源**（规格 §2.3 ①）。
     * 它是「凡人 → 炼气」那道门（M7-02）唯一的**不靠灵石**的路 ——
     * 没有它，玩家就得靠打猎攒够 60 灵石去药铺买，那会把主线卡成刷钱。
     * 只在**第一次**进入第五级时发一次（stage 只会"进入"一次 ⇒ 天然幂等）。
     */
    // T-143：这颗保底丹移到当面核对旧案，学功法本身不再重复发丹。
    /* 李慕白第 4 次交谈给出 `flags.taught`；真正「得」是 learn 成功写进 `p.arts`。
       分得清这两件事，日志里才有「你只是听过这个名字」这种中间态（D-020）。 */
    reached: (c) => hasArt(c.player) && c.player.flags.chapter1?.caseReported === true,
    enter: () => [
      { t: 'epic', text: '【求仙·五】得功法' },
      { t: 'sys', text: '那几句口诀，你终于串成了一线：气不是吸进来的，是被引着走的。你头一回听见了自己的呼吸。' }
    ]
  },
  {
    stage: 6,
    title: '炼气',
    /* 上限这个数**只有一个来源**（`REALM_COST[0]`），hint 里不另抄一份 */
    hint: '打坐到修为满（凡人上限 ' + REALM_COST[0] + '），再服下引气丹冲关。「修炼」与「服用 引气丹」都在游历页下方的行事栏里。',
    /* 这里再判一次 `hasArt` 是**冗余但有意**的：即使有一天 5 级的顺序出了问题，
       也不会出现「一门功法都不会，台账却记成炼气」这种脏状态。 */
    reached: (c) => hasArt(c.player) && c.player.realm >= 1,
    enter: () => [
      { t: 'epic', text: '【求仙·六】炼气' },
      { t: 'sys', text: '丹田里那一缕气自行绕了一周天，归来时沉了几分。你睁开眼，天地仿佛换了一重颜色。' },
      /*
       * ★ **M7-05 改了这一句的尾巴**（只这一句，`epic` 那条一字未动）。
       * 原因：M7-05 把主线从六级扩到十一级，"《求仙》已成"当场变成**假话** ——
       * 玩家刚走到一半，日志却告诉他路已经走完了。这不是文案偏好，是**事实错了**。
       * 取舍登记在 D-111。
       */
      { t: 'good', text: '凡人 -> 炼气，这一步是你自己走出来的。北望青云，路的尽头还隐在云雾里。' }
    ]
  },

  /* ==========================================================================
   * ★ **M7-05：第 7~11 级**（规格 §1.3）。
   *
   * 判据**只用 M7-03 的闭集**；每一级都挂着 `hint` 与**静态奖励**；
   * 奖励的物品 / 标签全在表内（`questLineSelfCheck()` 可断言）。
   *
   * ⚠️ 第 9/10 级判据读的是 **M7-08 才会产出的事实**（试炼对手的击杀 key、问心帖）——
   * 本 TASK 的测试用**构造数据**验证，真路径留给 M7-08 / M7-10。
   * ======================================================================== */
  {
    stage: 7,
    title: '宗门收徒',
    hint: '出镇北门往北，到青云山脚找江砚，在人物卡点「报名参加入门考核」。以前聊过不算这次报名。',
    /* 「闭集判据的组合就是写普通 TS」——这一行就是那句话的样子 */
    reached: (c) => realmAtLeast(c.player, 1) && chapterBeat(c.events, c.player, 'sect_register'),
    /* ★ T-130：接引弟子**主动提一句**（只提及，不发布委托）。 */
    mention: {
      npcId: 'yinjie_dizi',
      line: '你身上这口气……是自己练出来的？山门就在石阶尽头。去与不去，你自己拿主意。'
    },
    enter: () => [
      { t: 'epic', text: '【求仙·七】山门有名册' },
      {
        t: 'sys',
        text: '名已登记在册 —— 只是报名，尚非拜师。沿石阶上山，去演武台领取入门配给。'
      },
      { t: 'sys', text: '他抬手指向石阶：那四个大字底下，本就是留给上山之人的路。' }
    ]
  },
  {
    stage: 8,
    title: '登山入门',
    hint: '沿石阶北上，进青云山门；再往里走，到演武台见考核执事。',
    reached: (c) => c.player.loc === 'qingyun_yantai' && discoverLocation(c.player, 'qingyun_yantai'),
    /* 入门兵器由这一级发 ⇒ 试炼（下一级）在数值上**人人有得起**（规格 §4.2 的 B 档） */
    reward: { items: ['青纹法剑'] },
    enter: (c) => [
      { t: 'epic', text: '【求仙·八】演武台' },
      /* ★ T-173：旧句写的是残牌坊（那是上一格「青云山门」的景，玩家刚从那里走过来、已经读过一遍）。 */
      { t: 'sys', text: '演武台上有几个候选人：锦衣少年把玩着玉佩；一个瘦少年攥着冷硬的饼；还有一个中年汉子，一直盯着山门，像在等谁。你在值守处领取入门配给。' },
      {
        t: 'epic',
        text: c?.world?.npc.kaohe_zhishi && !c.world.npc.kaohe_zhishi.departed && c.world.npc.kaohe_zhishi.loc === c.player.loc
          ? '罗平对过名册，把一柄剑横着递过来：“新上山的，兵器先拿着。剑上青纹是宗门的配给标记，先拿稳，再上台。”'
          : '罗平眼下不在台边。你按值守处的名册，领了一柄青纹法剑；配给记在你自己名下，不必追着执事去寻。'
      }
    ]
  },
  {
    stage: 9,
    title: '试炼',
    hint: '演武台里侧是试炼台 —— 打赢那具石傀。到达后，在游历页顶部跟踪「求仙」线索，点「当前线索」里的「出手 · 试炼石傀」。',
    /*
     * ★ 判据读的是 `beastKey`（M7-03 的批内结构化字段）。
     * 而 `trial_golem` 的 `locs` 是空数组 ⇒ 它**进不了路遇池** ⇒
     * 这个事实只可能由试炼入口（M7-08）产生。
     */
    reached: (c) => killEnemyKey(c.events, c.player.id, 'trial_golem'),
    reward: { tags: ['stones_minor'] },
    enter: () => [
      { t: 'epic', text: '【求仙·九】石傀' },
      { t: 'sys', text: '石傀轰然跪倒，石纹里的灵光暗了下去。台边安静了一瞬，有人低声说：“六个照面以内。”远处一位长老收回了目光。' },
      { t: 'sys', text: '台沿外有人在看。你听不清他们说了些什么，只觉那声音里，已没了先前的轻视。' }
    ]
  },
  {
    stage: 10,
    title: '问心',
    hint: '试炼台西侧的问心殿，考核长老有话问你。',
    /* 事实由 M7-08 的问心脚本给（第二问结束发「问心牌」，第一问发「问心帖」） */
    reached: (c) => hasItem(c.player, '问心帖'),
    reward: { tags: ['knowledge_note'] },
    enter: () => [
      { t: 'epic', text: '【求仙·十】问心帖' },
      {
        t: 'sys',
        text: '案上那张素笺，写的是你方才答过的话。长老搁笔时看了你一眼，不置可否。'
      }
    ]
  },
  {
    stage: 11,
    title: '入宗',
    hint: '再与长老说一次话，行入门之礼。',
    /* ★ T-180：第二问由玩家自己答 —— 问题摆在案上时，指向人物卡里的三句回答 */
    hintOf: (_w, p) => (p && inWishPhase(p)
      ? '长老问你「你要什么？」—— 在长老的人物卡里，选一句你自己的回答。'
      : '再与长老说一次话，行入门之礼。'),
    /* 腰牌由入宗五幕现场发给（M7-08），于是"入宗只发生一次"由**事实**保证 */
    reached: (c) => hasItem(c.player, '宗门腰牌'),
    reward: { items: ['青布道袍'], tags: ['reputation_rise'] },
    enter: () => [
      { t: 'epic', text: '【求仙·十一】入宗' },
      { t: 'sys', text: '木牌上刻着你的姓氏。长老将青布囊递了过来：“自今日起，山门之内，多了一个人。”' }
    ],
    /* ★ T-180（设计稿 N11）：旧句「《求仙》到此为止」读起来是交了一张任务单。
       改成奖励之后的私人回望：最多三件确实做过的事 + 问心时自己说过的话 + 「这一世才开头」。 */
    outro: (c) => chapterOneCoda(c.player)
  }
];

/* ================= 线表（M7-03） =================
 *
 * 从"一条主线"到"多条线"的**最小改造**：不改 schema、不改快照契约 ——
 * `p.quests` 本来就是 `Record<string, number>`（键 = 线，值 = 已到第几级），
 * 原来只有一个 `qiuxian` 键，现在可以有多个（M7-06 的固定支线就走这里）。
 *
 * 顺序由 `questLines()` 固定：**主线永远第一**，其余按 key 升序 ——
 * 于是"一次动作推进多条线"时事件顺序是确定的，**不依赖模块 import 顺序**。
==================================================== */

export interface QuestLineDef {
  /** 线的 key —— 也是 `p.quests` 里的键 */
  line: string;
  /** 线名（诊断用；不是判据） */
  title: string;
  /** T-134：初入江湖从出生即指路，普通未接支线仍隐藏。 */
  showFromStart?: boolean;
  /** Admission-dependent lines remain hidden until their real eligibility holds. */
  visibleTo?: (player: Player) => boolean;
  stages: readonly QuestStage[];
}

const LINES: QuestLineDef[] = [];

/** 注册一条线（M7-06 的固定支线、以后的新主线都从这里加） */
export function registerQuestLine(def: QuestLineDef): void {
  LINES.push(def);
}

/** 已注册的线，**顺序固定**：主线第一，其余按 key 升序 */
export function questLines(): readonly QuestLineDef[] {
  const rank = (l: string): number => (l === QUEST_KEY ? 0 : 1);
  return LINES.slice().sort((a, b) =>
    (rank(a.line) - rank(b.line)) || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0));
}

/** 按 key 取一条线（给"当前该做什么"这类只读查询用） */
export function lineOf(line: string): QuestLineDef | undefined {
  return LINES.find((l) => l.line === line);
}

/* 主线自注册：**这是主线的唯一登记点**（它的判据仍然只写在 `STAGES` 里） */
registerQuestLine({ line: QUEST_KEY, title: '求仙', stages: STAGES });

/*
 * ★ **M7-06：固定支线在这里登记**（5 条，定义在 `data/sidequests.ts`）。
 *
 * 为什么注册放在**这一侧**而不是让支线自己调 `registerQuestLine()`：
 * 那样会出现 `questline ⇄ sidequests` 的**值循环**，而且注册结果会**依赖 import 顺序**
 * —— 那正是 `questLines()` 刻意消掉的隐患。现在是单向的：
 * `questline → data/sidequests → quest-judges`（支线只 `import type` 本模块）。
 *
 * ⇒ 于是**只要引用了 `questline.ts`，支线就一定已注册** ——
 * `questLineSelfCheck()` 不会"静默跳过支线"而给出假绿。
 */
for (const line of SIDEQUEST_LINES) registerQuestLine(line);
registerQuestLine(NEWCOMER_LINE);
registerQuestLine(SECT_OPENING_LINE);
/* ★ EXP-SECT-02：苍灵剑宗的入宗前置（只读访客试剑回执；静悄悄推进） */
registerQuestLine(CANGLING_TRIAL_LINE);
/* ★ EXP-SECT-03：丹霞谷的入宗前置（只读玩家自己存档里的谈话标记；静悄悄推进） */
registerQuestLine(DANXIA_SERVICE_LINE);

/* ================= 对外接口 ================= */

/**
 * 某条线当前到第几级（0 = 未开始）。
 *
 * ⚠️ 这里**刻意**写成可选链 `p.quests?.` 而不是 `p.quests[...]` ——
 * `mainline.test.ts` 的 **㉞** 用 `/p\.quests\[/g` 数"按下标访问 quests"的次数，
 * 并把上限定为 **1**（那一次必须是 `advanceQuests` 里的**写**）。
 * 于是本模块的纪律是：**读一律走本函数（`?.`），按下标写只有一处** ——
 * 读与写不会被同一个正则混起来，"唯一写入口"这句话才守得住。
 */
export function lineStageOf(p: Player, line: string): number {
  return p.quests?.[line] ?? 0;
}

/** 当前阶段号（0 = 未开始）。前端要展示进度时读它，不要在 UI 里自己推。 */
export function stageOf(p: Player): number {
  return lineStageOf(p, QUEST_KEY);
}

/**
 * ★ **M7-09：玩家引导** —— 「我现在该做什么」的一行（主线 / 已接支线各一行）。
 *
 * 它只回答**下一级**是什么（`stage` = 已达阶段 + 1），并原样带上那一级的
 * `title` 与 `hint` —— **不新写一个字的文案**：名称与 hint 都来自本文件的线表，
 * 于是"前端显示给你的"与"规则在等的那个动作"不可能各说各话。
 *
 * 三条口径：
 *   ① **纯只读**：不写 `p`、不产事件、不掷随机数 —— 所以它不进 parity；
 *   ② **支线只在"已接"之后出现**（每条支线的 L1 都是"与发布者说话"⇒ 0 级 = 还没接上）；
 *   ③ **全线走完就不再出现**：不编一句"已完成"（那会变成第二份文案，也迟早变成第二套判据）。
 */
export interface QuestGuidance {
  target?: GuidanceTarget;
  purpose?: string;
  storyTag?: string;
  /** 线的 key（= `p.quests` 的键；前端 `v-for` 的 key） */
  line: string;
  /** 线名（"求仙" / "回春堂的药单"） */
  title: string;
  /** **该做的那一级**（= 已达阶段 + 1） */
  stage: number;
  /** 该级的名称（"酒肆传闻" / "得功法"） */
  stageTitle: string;
  /**
   * 该级的 hint —— **玩家引导文案的唯一来源**。
   *
   * ⚠️ 它是**最终要显示的那一句**：某一级若声明了 `QuestStage.hintOf`（今天只有主线第 5 级），
   * 且调用方给了 `world`，这里就是那一位读世界真值后的结果（见 `guidanceOf` 的 `world` 参数）。
   * 前端只管渲染，一个字都不许拼、不许替换。
   */
  hint: string;
  /**
   * ★ **T-163：这一级要去的地点 id**（没有 ⇒ 不带这个键）。
   *
   * 界面据此给一个「前往」按钮（相邻 ⇒ 走一步；去过 ⇒ 赶路；都不是 ⇒ 不给按钮）。
   * 来源：`data/quest-go.ts` 的固定表；主线第 5 级读世界真值（`stage5Go`）。
   * 纯展示字段：不进事件流、不参与任何判据。
   */
  go?: string;
  /**
   * ★ T-240：这条线**此路已断**（今天只有主线第 5 级唯一传授者不在世上，与 `hintOf` 同一判序）。
   * 界面据此在焦点卡里单列这条提示 —— 不必等玩家去手记或手动跟踪才看见（D-165 §②）。
   * 没断 ⇒ 不带这个键。纯展示字段。
   */
  broken?: true;
}

/**
 * ★ **T-163：主线第 5 级此刻该去哪** —— 与 `hintOf` 的三态**逐态对应**（同一个判序）：
 *   ① 青衣客不在世上 ⇒ 没有去处（此路已断，不再指任何地点）；
 *   ② 旧案还没交代 ⇒ 王掌柜此刻所在的地方；
 *   ③ 其余 ⇒ 青衣客此刻所在的地方（含离场后常驻青云山脚）。
 * 一致性守卫：`tests/t163-travel.test.ts` E 组逐态断言「去处的地名出现在 hint 里」。
 */
function stage5Go(world: WorldState, player?: Player): string | undefined {
  if (!limubaiInWorld(world)) return undefined;
  if (player && !player.flags.chapter1?.caseReported) {
    const loc = world.npc.wangzhanggui?.loc;
    return loc && LOCATIONS[loc] ? loc : 'jiushi';
  }
  if (world.npc[LIMUBAI_ID]?.departed && player?.flags.taught !== true && !player?.arts.length) {
    const loc = world.npc.xuanqingzi?.loc;
    return loc && LOCATIONS[loc] ? loc : 'jiushi';
  }
  const at = world.npc[LIMUBAI_ID]?.loc;
  return at && LOCATIONS[at] ? at : undefined;
}

/**
 * ★ D-325：主线《求仙》什么时候才**露脸**。
 *
 * 口径（AnSen 2026-11-03）：先把《初入江湖》走完，让玩家从问路、学艺、出镇的
 * 蛛丝马迹里先知道"有这么个青衣客"，再从官道那趟商队的线索把人交到主线手上 ——
 * **不是一进游戏就把主线摆在眼前**。两条旁路：
 *   ① 新手线四步走完（含在官道调查，或与货郎 / 周大眼 / 樵夫问过商队的货）；
 *   ② 玩家已经当面跟青衣客说过话 —— 自己找上他了，不必再藏。
 *
 * ⚠️ 纯只读，且**不改任何 reached 判据**：主线照常推进、事件照常出，
 * 本函数只决定"显不显示"。隐藏期间做过的事不会丢，露脸时按当前进度呈现。
 */
export function mainlineRevealed(p: Player): boolean {
  return lineStageOf(p, NEWCOMER_LINE.line) >= NEWCOMER_LINE.stages.length
    || hasSpokenTo(p, LIMUBAI_ID);
}

/**
 * 「我现在该做什么」—— 按 `questLines()` 的固定顺序（**主线第一**）返回。
 *
 * `lines` 可传参的理由与 `advanceLines` / `questLineSelfCheck` **逐字相同**：
 * 定向测试要拿合成线验"已接 / 未接""走完就不出现""多条线互不干扰"，
 * 却不许往全局注册表里塞 —— 那些线会泄漏到别的用例（连同它们的 hint 与奖励）。
 *
 * `world` 可传参的理由（2026-09-26 加之）：**有一句 hint 提到了"人会去哪"**，
 * 而那件事属于世界真值（青衣客耐心归零后会离开破庙）。给了 `world` ⇒ 那一级走它的
 * `hintOf`；不给 ⇒ 一律回退到线表原文（老调用方与纯单测因此逐字节不变）。
 * 两条纪律不变：**只读**（不写世界 / 不写玩家 / 不产事件 / 不掷随机数）、
 * **不编"已完成"**（走完的线照旧不出现）。
 */
export function guidanceOf(
  p: Player,
  lines: readonly QuestLineDef[] = questLines(),
  world?: WorldState
): QuestGuidance[] {
  const out: QuestGuidance[] = [];
  if (!storyEnabled) return out;
  let names: ReturnType<typeof unknownNamePairs> | undefined;
  for (const def of lines) {
    const reached = lineStageOf(p, def.line);
    if (def.visibleTo && !def.visibleTo(p)) continue;
    /* 支线必须**已接**（0 级 = 还没跟发布者说过话）。 */
    if (def.line !== QUEST_KEY && !def.showFromStart && reached < 1) continue;
    /* ★ D-325：主线不再"永远指路" —— 新手线没走完、也没当面见过青衣客时先不露脸；
       主线自身照常推进（reached 不变），这里只管显示。 */
    if (def.line === QUEST_KEY && !mainlineRevealed(p)) continue;
    const next = def.stages.find((s) => s.stage === reached + 1);
    /* 走完了就没有"该做什么" —— 空数组是**正常结果**，不是错误（与 `questView` 的空同性质）。 */
    if (!next) continue;
    const entry: QuestGuidance = {
      line: def.line,
      title: def.title,
      stage: next.stage,
      stageTitle: next.title,
      hint: world && next.hintOf ? next.hintOf(world, p) : next.hint
    };
    /* ★ T-198：提示里点了名、这名玩家还不认识的人 ⇒ 名字后括注他的样子（人物列表里认得出来）。
       与 hintOf 同一条口径：只在给了 world 时做（老调用方 / 纯单测逐字节不变），线表原文不动。 */
    if (world) entry.hint = annotateHearsayNames(entry.hint, names ??= unknownNamePairs(world, p));
    /* ★ T-163：去处 —— 第 5 级读世界真值（与 hintOf 同一个判序），其余查固定表；没有就**不带键** */
    const go = def.line === QUEST_KEY && next.stage === 5
      ? (world ? stage5Go(world, p) : 'pomeao')
      : STAGE_GO[def.line]?.[next.stage];
    if (go) entry.go = go;
    entry.target = guidanceTargetOf(p, def.line, next.stage, world);
    // 已得口诀等子步骤的去处优先；手记与实操不能各指一个地点。
    if (entry.target.go) entry.go = entry.target.go;
    /* ★ T-240：断路判据与第 5 级 hintOf 逐字同序；断了就不再挂「弄清商队」这类 purpose（它暗示路还通） */
    const broken = def.line === QUEST_KEY && next.stage === 5 && !!world && !limubaiInWorld(world) && p.flags.taught !== true;
    if (broken) entry.broken = true;
    else if (def.line === QUEST_KEY) entry.purpose = p.flags.chapter1?.caseReported ? '上山，问个明白。' : '弄清那趟商队到底出了什么事。';
    const tags: Record<string, string> = { sq_hewan: '故人', sq_huichun: '引气丹 · 线索', sq_daoshi: '线索 · 可与旧账同办', sq_tiepu: '软甲 · 可与酒线同办', sq_zhangben: '备选功法' };
    if (tags[def.line]) entry.storyTag = tags[def.line];
    out.push(entry);
  }
  return out;
}

/**
 * ★ GUIDE-CLUE-04：第一次走到某条线索指的地方时，给一行私有回声。
 *
 * 复用当前引导的最终 hint（包括人物去向），不另编第二份；"首次到访"由 move 判定。
 * 纯只读：不写玩家、不产事件、不掷随机数 —— 事件由动作层照常发。
 */
export function clueEchoAt(p: Player, loc: string, world?: WorldState): string | null {
  const g = guidanceOf(p, undefined, world).find((x) => x.go === loc && !x.broken);
  return g ? '你想起' + g.title + '里那句：' + g.hint : null;
}

/**
 * ★ T-177 / D-196：**游历页只挂一条线索**（AnSen：「引导只留一条」）—— 挑哪一条由服务端定。
 *
 * 口径：新手线《初入江湖》没走完 ⇒ 它（四步，教问路 / 学武 / 出镇，T-176 之后学武是凡人变强的路）；
 * 否则线表顺序里的第一条（主线永远第一）。其余照旧在手记里（`guidance` 列表本身**不改顺序**）。
 */
export function guidanceFocusOf(list: readonly QuestGuidance[]): string | undefined {
  return (list.find((g) => g.line === SECT_OPENING_LINE.line) ?? list.find((g) => g.line === NEWCOMER_LINE.line) ?? list[0])?.line;
}

/**
 * ★ **T-130：这位 NPC 此刻有没有一句"该提的话"**（纯读；没有 ⇒ `null`）。
 *
 * 口径与 `guidanceOf` **逐字相同**：同一条线的"该做的那一级" = `lineStageOf + 1`；
 * 支线必须**已接**（`reached >= 1`），主线永远算（0 级 ⇒ 指第 1 级）。
 * 差别只有一处：这里只在那一级声明了 `mention` **且点名到他**时给一句话。
 *
 * ⚠️ 它**不是发布**：调用方（`talk` 的开场通道）只把这句说出来 ——
 * 不写任务簿、不占委托名额、不进事件流（"NPC 不是任务板"）。
 * 与 `guidanceOf` 一样**绝不编"已完成"**：走完的线照旧不出现。
 */
export function mentionLineOf(
  p: Player,
  npcId: string,
  lines: readonly QuestLineDef[] = questLines()
): string | null {
  if (!storyEnabled) return null;
  for (const def of lines) {
    const reached = lineStageOf(p, def.line);
    /* ★ T-169：与 `guidanceOf` 唯一的口径差 —— 支线**未接**（0 级）时，第 1 级的提及照样说。
       提及不是发布：它是"第一次搭话时他心里挂着的事"，第二次搭话才由 `talkNpc(…, 2)` 正式接下。 */
    const next = def.stages.find((s) => s.stage === reached + 1);
    if (!next?.mention) continue;
    if (next.mention.npcId === npcId) return next.mention.line;
  }
  return null;
}

/* ============================================================================
 * ★ MAP-COG 首期：**任务口径的"这个地方已经告诉过你了"**
 * ========================================================================== */

/**
 * 这条线 / 这份委托，已经把哪个地名告诉过玩家？
 *
 * 判据**只用结构化字段**（不解析任何文案）：
 *
 * | 来源 | 口径 |
 * |---|---|
 * | 固定线（本文件注册表 + `data/quest-go`） | 已到过的每一级：`去哪`目标 ∪ `QUEST_MENTION_REVEALS` 点名表；**正在引导的下一级只算 `去哪` 目标**（界面要给"前往"按钮，名字必须先可见）；支线未接（0 级）什么都不算 |
 * | 动态委托（`p.flags.questLog`） | 委托目标里带地点的（`go` / `observe`）—— 发布那一刻，面板的目标文案就写着"前往X" |
 *
 * 它**纯读**（`map-cognition.isPlaceKnown` 通过注册表查它）；把结果写实的是
 * `rememberQuestReveals`（推进 / 发布 / 接下三处调用）—— 于是任务完成、过期、被移除之后，
 * 名字仍留在 `flags.mapKnowledge` 里。
 */
function questToldPlace(p: Player, loc: string): boolean {
  const known=memoInReadOnlyProjection(p,questPlacesReadMemo,()=>{
    const ids=new Set<string>();const go=guidanceTargetOf(p,'ch2',1).go;if(go)ids.add(go);
    for(const def of questLines()){const reached=lineStageOf(p,def.line);if(def.line!==QUEST_KEY&&reached<1)continue;
      for(let stage=1;stage<=reached+1;stage++){const target=STAGE_GO[def.line]?.[stage];if(target)ids.add(target);if(stage<=reached)for(const id of QUEST_MENTION_REVEALS[def.line]?.[stage]??[])ids.add(id);}}
    for(const q of p.flags?.questLog??[])for(const o of q?.objectives??[])if(o&&(o.kind==='go'||o.kind==='observe')&&typeof o.locId==='string')ids.add(o.locId);
    return ids;
  });if(known)return known.has(loc);
  // The current admission step explicitly tells this destination, never the whole sect.
  if (guidanceTargetOf(p, 'ch2', 1).go === loc) return true;
  for (const def of questLines()) {
    const reached = lineStageOf(p, def.line);
    if (def.line !== QUEST_KEY && reached < 1) continue;
    for (let s = 1; s <= reached + 1; s++) {
      if (STAGE_GO[def.line]?.[s] === loc) return true;
      if (s <= reached && QUEST_MENTION_REVEALS[def.line]?.[s]?.includes(loc)) return true;
    }
  }
  for (const q of p.flags?.questLog ?? []) {
    /* 委托簿是玩家侧 JSON：老档 / 夹具 / 半条脏数据都可能缺字段 —— 读口不许因此抛异常 */
    for (const o of q?.objectives ?? []) {
      if (o && (o.kind === 'go' || o.kind === 'observe') && o.locId === loc) return true;
    }
  }
  return false;
}

registerQuestPlaceOracle(questToldPlace);

/**
 * ★ T-242：这条走法，有没有哪条线的提示**逐段说过**（`QUEST_ROUTE_REVEALS`）？
 * 与 `questToldPlace` 同一个"已接 / 到第几级"口径；正在引导的那一级也算（那句话此刻就在屏幕上），
 * 级数只增不减 ⇒ 说过就一直算数。纯读，不写存档。
 */
function questToldRoute(p: Player, from: string, dir: string): boolean {
  const key = from + '>' + dir;
  for (const [line, byStage] of Object.entries(QUEST_ROUTE_REVEALS)) {
    const reached = lineStageOf(p, line);
    if (line !== QUEST_KEY && reached < 1) continue;
    for (let s = 1; s <= reached + 1; s++) if (byStage[s]?.includes(key)) return true;
  }
  return false;
}

registerQuestRouteOracle(questToldRoute);

/**
 * 推进一步（或连续几步）—— **一次动作可以推进多条线**。
 *
 * 只在「下一级」成立时前进，且**永不后退**；每进一级追加该级的叙述事件，
 * 并在**同一刻**发放该级的静态奖励（stage 只会"进入"一次 ⇒ 天然幂等）。
 * 返回**主线**推进后的阶段号（既有契约不变）。
 *
 * 事件一律 `audience: 'self'`：任务进度是我自己的事 ——
 * 同地点的人不该读到「你终于听懂了那几句口诀」这种第二人称句子。
 */
export function advanceQuests(state: GameState, events: GameEvent[], action: Action): number {
  return advanceLines(state, events, action, questLines());
}

/**
 * **推进给定的线表** —— `advanceQuests` 是它绑上注册表的薄壳。
 *
 * 为什么把"线表"做成参数（而不是只读注册表）：
 * 定向测试要验"一次动作推进多条线""两条线互不干扰"，而这需要**合成几条线**。
 * 若测试只能往全局注册表里塞，那些线会**泄漏到别的用例**（连同它们的奖励），
 * 于是"测完了"与"污染了"是同一件事 —— 那种测试比没有更坏。
 * 线表是参数 ⇒ 测试在自己的世界里造线，注册表一个字节不动。
 */
export function advanceLines(
  state: GameState,
  events: GameEvent[],
  action: Action,
  lines: readonly QuestLineDef[]
): number {
  const p = state.player;
  if (!p.quests) p.quests = {};

  const ctx: QuestCtx = { player: p, events, deep: action.type === 'search', world: state.world };

  /* ★ 固定顺序遍历**线表**（主线第一）。第 1~2 级的判据与叙述一个字没改，
     所以主线在前这件事同时保住了 parity：那两级的里程碑事件仍是第一批。 */
  /* ★ T-177 / D-196：一次动作只让**一条线**上屏（线表顺序里第一条推进的那条）；
     其余线照常推进、照常发奖，只是横幅 / 旁白 / 奖励小结打 `journalOnly`（记进行迹、不在日志里堆）。
     破境那两句不在此列 —— 境界变了必须当场说（文本与状态一致）。 */
  let onScreen: string | null = null;
  /* ★ MAP-COG：这一趟动作**真的推进了某一级**吗？只有真推进才写认知
     （被拒的动作、只查一眼的观察都可能跑进 advanceLines —— 那两条路径必须是只读的）。 */
  let advanced = false;
  for (const def of lines) {
    let stage = lineStageOf(p, def.line);
    // 普通查看保持纯展示；补做新手线只在实际行事后承认，不让 look 新增权威历史。
    if (action.type === 'look' && (def.line === NEWCOMER_LINE.line || SIDEQUEST_LINES.some(l => l.line === def.line))) continue;
    let guard = 0;

    /* guard 与 gainCult 里的写法一致：表本身有限，但循环上界要显式写死，
       免得日后有人把线表改成会互相触发时变成死循环。 */
    while (guard++ < def.stages.length + 1) {
      const next = def.stages.find((s) => s.stage === stage + 1);
      if (!next || !next.reached(ctx)) break;

      stage = next.stage;
      p.quests[def.line] = stage;
      advanced = true;

      /* 推进 = 「我的行迹」该记的事（P3）：叙述全部打 memo 标 */
      /* ★ T-196：静悄悄的一级（`quiet`）/ 在选择卡上「应下」开的第 1 级（卡上已经讲过这件事）⇒ 只记行迹、不占上屏名额 */
      const hush = next.quiet === true || (action.type === 'offer' && next.stage === 1);
      if (!hush) onScreen ??= def.line;
      const quiet = hush || onScreen !== def.line;
      if (storyEnabled) for (const line of next.enter(ctx)) {
        events.push({
          t: line.t, text: line.text, loc: p.loc, actor: p.id, audience: 'self', memo: true,
          ...(def.line === QUEST_KEY && [3, 4, 7, 11].includes(next.stage) ? { chapterScene: true as const } : {}),
          ...(quiet ? { journalOnly: true as const } : {})
        });
      }
      grantStageReward(p, events, next, quiet);
      if (storyEnabled) for (const line of next.outro?.(ctx) ?? []) {   /* ★ T-180 */
        events.push({
          t: line.t, text: line.text, loc: p.loc, actor: p.id, audience: 'self', memo: true,
          ...(quiet ? { journalOnly: true as const } : {})
        });
      }
    }
  }

  /*
   * ★ **MAP-COG 首期：把"任务已经告诉过你的地名"写实**（读时投影的持久化副本）。
   * 两个条件缺一不可：
   *   · `advanced` —— 这一趟**真的推进了某一级**（推进那一级时说的名字才落账）。
   *     被拒绝的动作、只查一眼的观察同样会跑进 advanceLines，而**拒绝路径必须逐字节只读**；
   *     已经到过的级也不会因为"每次动作都补写"而在只读路径上留下痕迹（名字仍由读时推导可见）。
   *   · `action.type !== 'look'` —— 观察是"重看眼前"（T-057 契约），不落账。
   */
  if (advanced && action.type !== 'look') rememberQuestReveals(p);

  return lineStageOf(p, QUEST_KEY);
}

/**
 * 发一级的**静态奖励**。
 *
 * 两条纪律：① **数值只来自静态表**（`grantOf` 读 `data/rewards.ts`）；
 * ② **物品只能是 `ITEMS` 的键**。这里没有任何"按名字猜数值"的分支。
 *
 * ⚠️ 修为走 `gainCult`（全仓唯一入口），破境文案与 `actions/cultivate.ts` **同源** ——
 * 于是"奖励给的修为"与"打坐给的修为"不会长出两套手感。
 */
function grantStageReward(p: Player, events: GameEvent[], st: QuestStage, quiet = false): void {
  const r = st.reward;
  if (!r) return;

  const items: string[] = [...(r.items ?? [])];
  const g = r.tags && r.tags.length
    ? grantOf(r.tags)
    : { power: 0, cult: 0, stones: 0, items: [] as string[] };
  items.push(...g.items);

  for (const nm of items) addItem(p, nm, 1);
  if (g.stones) p.stones += g.stones;

  const before = statSnap(p);
  const reached = g.cult ? gainCult(p, g.cult) : [];
  for (const realm of reached) {
    events.push({
      t: 'epic', text: text('breakthrough', { realm, player: p }),
      loc: p.loc, actor: p.id, audience: 'self', memo: true
    });
  }
  if (reached.length) {   /* ★ T-176 */
    events.push({ t: 'epic', text: realmGainText(before, p), loc: p.loc, actor: p.id, audience: 'self', memo: true });
  }

  const parts: string[] = [];
  if (g.cult) parts.push('修为 +' + g.cult);
  if (g.stones) parts.push('灵石 +' + g.stones);
  if (items.length) parts.push('得物：' + items.join('、'));
  if (!parts.length) return;

  events.push({
    t: 'good', text: '（' + st.title + '）' + parts.join(' · '),
    loc: p.loc, actor: p.id, audience: 'self', memo: true,
    ...(quiet ? { journalOnly: true as const } : {})   /* ★ T-177 */
  });
}

/**
 * 线表的**自检**（纯函数；返回问题清单，空数组 = 全部合规）。
 *
 * 它把"奖励只能写表内的键"这条纪律变成**一次可断言的东西**：
 * 定向测试只要 `eq(questLineSelfCheck().length, 0)`，
 * 而不必为每条线各写一遍遍历（M7-06 / M7-05 加线时自动被覆盖）。
 *
 * `lines` 可传参（默认 = 注册表）：这样测试能拿**合成的非法线**来验"守卫真的会抓"，
 * 而不必往全局注册表里塞脏数据（与 `advanceLines` 同一手法）。
 */
export function questLineSelfCheck(lines: readonly QuestLineDef[] = questLines()): string[] {
  const bad: string[] = [];
  for (const def of lines) {
    if (!def.line) bad.push('（匿名线）：缺少 line key');

    const nums = def.stages.map((s) => s.stage);
    for (let i = 0; i < nums.length; i++) {
      if (nums[i] !== i + 1) {
        bad.push(def.line + '：阶段号必须从 1 起连续（第 ' + (i + 1) + ' 项是 ' + nums[i] + '）');
      }
    }
    if (new Set(nums).size !== nums.length) bad.push(def.line + '：阶段号有重复');

    for (const s of def.stages) {
      if (!s.hint || !s.hint.trim()) bad.push(def.line + '#' + s.stage + '：hint 为空');
      if (!s.enter().length) bad.push(def.line + '#' + s.stage + '：没有进入叙述');
      for (const nm of s.reward?.items ?? []) {
        if (!Object.prototype.hasOwnProperty.call(ITEMS, nm)) {
          bad.push(def.line + '#' + s.stage + '：奖励物品不在 ITEMS 里 —— ' + nm);
        }
      }
      for (const tag of s.reward?.tags ?? []) {
        if (!REWARD_TAG_IDS.includes(tag)) {
          bad.push(def.line + '#' + s.stage + '：奖励标签不在 REWARDS 里 —— ' + tag);
        }
      }
    }
  }
  return bad;
}
