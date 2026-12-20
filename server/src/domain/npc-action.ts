/**
 * NPC 的**规则行为**（T-027）—— 与「走动」是两件事。
 *
 * ## 它为什么必须存在（不只是"加几句 flavour text"）
 *
 * T-024 把世界时钟接上之后，暴露出一个真空：**无人在线时，世界唯一的产出是
 * tier3 因果线那几条事件**（NPC 走动不留痕、环境感知需要玩家）。于是下游三件事全都无米下锅：
 *   · T-025 世界变量要求"变化由真实 Event 驱动，商路安全度下降要能指到哪一次遇袭"；
 *   · T-026 传闻要求"先发生事件，再产生叙事"，且每条要能指回 causeEventId；
 *   · T-028 记忆要求"记忆来自真实 Event"。
 * 本文件就是那个源头：**让世界自己在产出事实**。
 *
 * ## 两条通道（这个区分是刻意的，而且它们的调用时机不同）
 *
 * | 通道 | 函数 | audience | 什么时候判定 | 什么情况下产生 |
 * |---|---|---|---|---|
 * | 本职行为 | `tickNpcAction` | `scene` | **每次世界演化**（`worldTick`） | 随机**先掷**；**与有没有读者无关**（T-057 起，见下） |
 * | 世界级事件 | `tickWorldEvents` | `world` | **每个 tick**（`tickClock`，按世界日） | **无条件**产生，不看有没有玩家 |
 *
 * 为什么时机不同：本职行为是"随时可能发生的日常"，每次演化掷一次就对；
 * 而世界级事件是**日级**的，判据是 `tick % 12 === 0` —— 那是**周期性**条件，
 * 挂在"每次演化只跑一次"的 `worldTick` 上会被 `rest` 的整步跳过（审计 P1-1 那一类）。
 *
 * ## ★ T-057：本职行为**不再需要读者**（这是本文件最重要的一次修正）
 *
 * 旧写法是 `if (roll <= rate && atWork && hasReader && !frozen)` ——
 * `hasReader`（"该地点此刻有没有玩家"）被写进了**世界事实**的产生条件里。
 * 后果由只读实验实测过：固定 RNG、同一个 NPC 动作，
 * **有读者 → 1 条 Knowledge，无读者 → 0 条 Knowledge**。
 * 也就是说，**"谁在看"决定了 NPC 知道什么**，违反 T-057 的第一条红线
 * （`Player observation does not determine world truth.`）。
 *
 * 修法是**把两类东西分开**（用户 2026-09-21 裁决 3）：
 *
 * ```
 * 本职行为 = Domain Event（世界真实发生的事实）  ⇒ 只要掷中且在本职地，**照产**，与读者无关
 * 走动白描 = Presentation Event（"他走了过来"）  ⇒ 只在有读者时才存在，走独立展示通道
 * ```
 *
 * 于是"玩家在不在"只影响**屏幕上有几行字**，不再影响任何 NPC 的 Knowledge / Memory /
 * Relation / Promotion。
 *
 * ⚠️ 代价（如实登记）：世界无人时也会产出本职事实行 ——
 * 这是**正确语义**下的应有成本（事实本来就发生了），不是泄漏。
 *
 * ## 命名（T-045 / D-045 冲突 C1 的收口）
 *
 * 本文件产出的这一类东西叫 **世界级事件（world 级事件）**，**不叫"世界事实"**。
 * 因为它与 `Fact`（`docs/DYNAMIC_WORLD_NPC_INTELLIGENCE_ARCHITECTURE.md` §9：
 * 「世界此刻认定为什么真」的读模型）**曾经同名不同义**。
 * T-045 已把本文件的旧标识符统一改成现在的名字（纯改名，行为不变），
 * **此后「Fact」一词在本仓库只指架构 §9 的那个概念。**
 * （旧名只保留在 T-045 之前的 git 历史与 DECISIONS D-040 的留痕里，不回改。）
 *
 * ## 纪律
 *
 * - **不 import `ai.ts`**：tier0/tier1 的文本全部来自本文件的静态表。
 *   铁律 8（tier0 禁止调 LLM）因此是**结构性**成立的，不是靠运行时判断——
 *   这正是"守卫要按变异能否被抓住来审"的应用：不引它，就永远不会有它被引的风险。
 * - **tier3 不参与**：全图最多 1~3 个核心因果 NPC，他们的行为由因果线专属驱动
 *   （见 `world-tick.ts` 的 `tickCausal`），不掷骰子。
 * - **走动过的不做事**：由 `tickNpcMove` 交出本 tick 的移动集合，这里据此跳过。
 *   一个人不可能同时在路上和在铺子里打铁。
 * - ★ **T-057：随机数改走子种子**（`lod.draw`），且**没有事的槽位根本不进循环体**。
 */
import type { EventSemantic, GameEvent, NpcTier, TickState } from './types.ts';
import { BACKGROUND_EVENTS, claimBackground } from './background-events.ts';
import { socialActorReserved } from './living-world/social-reservation.ts';
import { isNpcAliveAt } from './personality.ts';
import { dailyReservations } from './npc-daily-rules.ts';
import { npcDefOf } from './npc-registry.ts';
/* ★ T-193：NPC 作息（睡下不做本职） */
import { isAsleep } from './npc-schedule.ts';
/* ★ T-057：子种子随机 + 到期判断/重排（本文件对 `lod.ts` 的依赖只有这四项） */
import {
  draw, actionDue, noteActionEvaluated, evolutionSeqOf,
  type SimulationStats
} from './lod.ts';

/** 一个 NPC 能做的一件事。全部是静态文本 —— 见文件头关于铁律 8 的说明 */
export interface NpcActionDef {
  text: string;
  /** 相对权重（不是概率） */
  weight: number;
  /**
   * ★ **结构化语义标签**（M5-C / T-052）：这件事"在世界里属于哪一类现象"。
   *
   * 为什么要它：旁观的 NPC 对同一件"眼前的事"能看懂多少，取决于他自己
   * （当前修为 / 当前职业）—— 铁匠看得出"那是在打一件器物"，伙夫只看见
   * "有人对着一块料子敲打"。判据在 `domain/data/perception.ts`，**不在文本里**
   * （文案随时会改，拿它当判据改一次就静默失效）。
   *
   * 缺省 = 这件事没有"专业内容"可被误解 ⇒ 所有目击者拿到的就是事件原文（T-051 行为）。
   */
  semantic?: EventSemantic;
}

/**
 * 各层 NPC **每次世界演化**做事的概率。
 *
 * ⚠️ 单位仍是「每次世界演化」而不是「每 tick」—— 与 `npc-move.ts` 的速率同一口径，
 * 见 D-031（把 tick 当次数算过，差 6 倍）。
 *
 * 数值取法的理由：一次玩家行动 = 一次世界演化，玩家在酒肆时同地点能触发的只有
 * 掌柜（t1）与老道士（t2），期望约 0.10 + 0.04 = 每 7 次行动看到一条。
 * 这个密度是"世界活着"，再高就变成刷屏（那会把真正的剧情淹没）。
 * tier2 比 tier1 更低：他们是"重要的人"，出场该更克制。
 */
export const ACTION_RATE: Record<NpcTier, number> = { 0: 0.06, 1: 0.10, 2: 0.04, 3: 0 };

/**
 * 世界级事件**按天结算**：每个世界日判定一次，每个 NPC 各有 1/4 概率"值得一提"。
 *
 * 为什么按天、而不是按每次世界演化：这些事本身是**日级**的
 * （"铁匠铺今天没开火""药铺进了一批药材"）。按每次演化掷，同一句话会在一天之内
 * 反复出现，读起来像复读机；按天掷，一天最多一次/人，密度也是确定的：
 * 期望 6 × 0.25 = 每个世界日 1.5 条。玩家一个世界日约 12 次行动，
 * 于是大约每 8 次行动看到一条世界级消息 —— "世界在转"但不刷屏。
 *
 * ⚠️ 这个数**直接决定 T-026 传闻的上限**：传闻的稀有度是从这里来的，
 * 不是从传闻那一步"故意少生成"来的。改它之前先想清楚传闻会变成什么样。
 */
export const FACT_PERIOD = 12;             /* 12 个时辰 = 一个世界日 */
export const WORLD_FACT_CHANCE = 0.25;

/**
 * 本职行为（`scene` 级）：这个人在自己的地方做自己的事。
 *
 * 归属地由 `NpcDef.home ?? NpcDef.loc` 决定（与走动规则同一口径）；
 * `roam: true` 的行商游民没有铺子，走到哪儿就做什么（"走到哪算哪"本身就是他们的手感）。
 */
export const NPC_ACTIONS: Record<string, NpcActionDef[]> = {
  /* ---- 坐商 / 常驻（有铺子的）---- */
  zhaotieshan: [
    /* ★ T-052：这三条是**全仓第一处真实的结构化语义产出者**（打铁 = `forge`）。
       于是铁匠铺门前那点动静，行家与外人看懂的是两回事（见 `data/perception.ts`）。
       ⚠️ 只加结构化标签，`text` 一字不改 —— 玩家看到的那句照旧。 */
    { text: '赵铁山抡起锤子，铁砧上的火星溅了一地。', weight: 3, semantic: { kind: 'forge' } },
    { text: '赵铁山把一柄打歪的剑坯扔回炉中，一言不发。', weight: 2, semantic: { kind: 'forge' } },
    { text: '铁匠铺里的风箱呼呼响了一阵，又歇了。', weight: 2, semantic: { kind: 'forge' } }
  ],
  wangzhanggui: [
    { text: '王掌柜把算盘拨得噼啪作响，头也不抬。', weight: 3 },
    { text: '王掌柜用抹布擦过桌角，顺手把歪了的凳子摆正。', weight: 2 },
    { text: '柜台后头传来斟酒的声音，不疾不徐。', weight: 2 }
  ],
  chenyaoshi: [
    { text: '陈药师把药柜一格一格拉开，又一一推回去。', weight: 3 },
    { text: '药铺里传出碾药的闷响，一下，又一下。', weight: 2 }
  ],
  chaposhi: [
    { text: '茶博士提着长嘴壶绕了两圈，没让谁的碗空着。', weight: 3 },
    { text: '茶摊的炉子添了新炭，白汽袅袅腾起。', weight: 2 }
  ],
  xuanqingzi: [
    { text: '玄清子把酒壶掂了掂，又放下了。', weight: 3 },
    { text: '老道士倚着门框，眯眼看街上人来人往，像在看一场看了许多遍的戏。', weight: 2 }
  ],
  /* ---- 行商 / 游民（没有铺子）---- */
  huolang: [
    { text: '货郎摇着拨浪鼓走过，担子两头一晃一晃。', weight: 3 },
    { text: '货郎蹲在路边，把担子里的针线重新码了一遍。', weight: 2 }
  ],
  qiaofu: [
    { text: '樵夫把柴捆往地上一杵，抹了一把汗。', weight: 3 },
    { text: '樵夫蹲下来，看地上新断的树枝。', weight: 2 }
  ],
  qier: [
    { text: '乞儿缩在墙根，眼睛却一直跟着过路人的鞋。', weight: 3 },
    { text: '乞儿把讨来的半个馍掰作两半，又小心收起一半。', weight: 2 }
  ],
  zhoudatyan: [
    { text: '周大眼把腰间的野兔往上提了提，眯着眼笑。', weight: 3 },
    { text: '猎户蹲下身，用指头比了比地上的脚印。', weight: 2 }
  ],

  /*
   * ★ **M7-04：青云山三人的本职行为**（规格 §3.7 的"+6 条静态模板"的一部分）。
   *
   * 措辞一律是**第三人称、已发生的事**，且**不含任何数值/判据** ——
   * 这几句只是"他们在那里做他们的事"，谁在主线上走到哪一步与此无关。
   */
  yinjie_dizi: [
    { text: '接引弟子把名册翻过一页，笔尖在纸边顿了顿。', weight: 3 },
    { text: '阶下有人喊了两声，接引弟子只抬手往下压了压。', weight: 2 }
  ],
  kaohe_zhishi: [
    { text: '考核执事沿台沿走了一圈，把歪掉的断旗一杆杆扶正。', weight: 3 },
    { text: '演武台上传来两声木牌相击，余音散后，又归于寂静。', weight: 2 }
  ],
  kaohe_zhanglao: [
    { text: '问心殿里，长老把三道布幡的垂绳一一理直，动作慢得像在数时辰。', weight: 3 }
  ]
};

/**
 * 世界级事件（`world` 级）：值得全服知道的事。
 *
 * 写成**已经发生的事实**（不是推测、不是预告）—— 因为下游要拿它当因果上游
 * （T-026 传闻必须能指回一条真实事件），编造与猜测在这里就断了链子。
 */
/*
 * ★ **T-173：这些句子不读世界状态，所以不许断言「此刻」**（2026-10-01 审查 P0-4）。
 *
 * 它们以 `world` 级广播给全服、会被提纯成传闻、写进 NPC 知识 —— 句子里一旦带着
 * 「某人现在在哪 / 正在干什么 / 今天下午」，就会被玩家亲眼所见当场推翻：
 *   · 旧句「铁匠铺今天没开火，赵铁山在门口坐了一下午」—— 上午就广播；去铁铺看到的是他在打铁；
 *   · 旧句「猎户…回来就病了一场」—— 周大眼同时好好地在官道上发支线；
 *   · 旧句「货郎把担子挑去了官道另一头」—— 货郎其实往北去了；
 *   · 旧句「樵夫这几天没上山」—— 樵夫正在山上转；旧句「问心殿…没人进去」—— 玩家刚进去过。
 * 改写口径：只写**已经发生、且不会被他此刻的位置 / 动作推翻**的事（一句话、一件事、不带时段）。
 */
export const WORLD_EVENT_TEMPLATES: Record<string, NpcActionDef[]> = {
  zhaotieshan: [{ text: '赵铁山新打了一批锄头，说是给北边村子预备的。', weight: 1 }],
  wangzhanggui: [{ text: '酒肆昨夜里来了几个外乡人，天没亮就走了。', weight: 1 }],
  chenyaoshi: [{ text: '药铺进了一批南边来的药材，陈药师说成色比往年差。', weight: 1 }],
  huolang: [{ text: '货郎新进了一批南边的针线和胭脂，逢人就打开担子给人看。', weight: 1 }],
  qiaofu: [{ text: '樵夫说北边林子里的鸟，这几日叫得不对劲，像是被什么惊着了。', weight: 1 }],
  zhoudatyan: [{ text: '周大眼说他在山里撞见过不是野兽的东西，再问，便不肯细讲了。', weight: 1 }],
  /* ★ M7-04：青云山方向的**日级**世界事件（全部是"已发生的事实"，下游能拿它当因果上游） */
  yinjie_dizi: [{ text: '青云山脚的名册上又添了一个名字，墨迹未干。', weight: 1 }],
  kaohe_zhishi: [{ text: '演武台今日清过场，台面的旧痕被磨平了一道。', weight: 1 }],
  kaohe_zhanglao: [{ text: '问心殿梁上换了一道新布幡，旧的那道被收进了偏殿。', weight: 1 }]
};

/**
 * 按权重抽一条 —— **纯函数，不碰 `Math.random`**。
 *
 * 抽样值由调用方掷好传进来。这不是为了"好看"，是一条真实修过的 bug：
 * 最初这里自己调 `Math.random()`，而它只在"该地点有读者"时才被调用 ——
 * 于是**有玩家在线时世界的随机消耗比没人在线时多一次**，同一份存档在两种情况下
 * 会走出两条不同的轨迹，直接违反 D-033 决策二。
 * 把随机消耗全部提到判断之前，这个类别的错就再也写不出来了
 * （由 tests/npc-action.test.ts 的「有没有玩家在线不改变世界的随机轨迹」钉住）。
 */
function pickByWeight(list: readonly NpcActionDef[], r: number): NpcActionDef {
  let total = 0;
  for (const x of list) total += x.weight;
  let acc = r * total;
  for (const x of list) {
    acc -= x.weight;
    if (acc <= 0) return x;
  }
  return list[list.length - 1]!;
}

/**
 * NPC 做事（本职行为，`scene` 级）—— **每次世界演化调用一次**（由 `worldTick` 调用）。
 *
 * `movedThisTick` 来自 `tickNpcMove` 的返回值：本 tick 走动过的人这里一律跳过。
 * 那个集合不是优化，是**不变量**：一个人不能同时在两个地方做两件事。
 *
 * ★ **T-057：产出与"有没有读者"完全无关**（见文件头）。这里产出的每一条都是
 * **Domain Event** —— 它进权威事件流、占用权威 eventId、参与 Observation/Knowledge 派生。
 * 展示侧要显示给谁，由读者的地点在**读**的时候决定，不在这里判。
 *
 * ⚠️ 若将来要把"世界级事件"也挪进来，先读 `tickWorldEvents` 的说明 ——
 * 那是日级判定，必须逐 tick，挪到这里会被 `rest` 整步跳过。
 *
 * ⚠️ `stats` 只诊断；本函数**绝不**读它的值来决定任何行为。
 *
 * ⚠️⚠️ **调用方契约（T-057）**：与 `tickNpcMove` 同一条 —— 本函数假定
 * `world.evolutionSeq` 已在调用前推进（`worldTick` 会做）。直接驱动本函数
 * 而不推进游标，会让第二次调用被正确判成"同一槽位已评估过"。
 */
export function tickNpcAction(
  state: TickState,
  events: GameEvent[],
  movedThisTick: ReadonlySet<string>,
  stats?: SimulationStats
): void {
  const w = state.world;
  const seq = evolutionSeqOf(w);

  for (const id of Object.keys(w.npc)) {
    if (!isNpcAliveAt(w, id)) continue;
    if(socialActorReserved(w,id)||dailyReservations(w).has(id))continue;
    /* ★ LOD 快路径：没到期就不解析定义、不进行为表（架构 §14.3） */
    if (!actionDue(w, id)) {
      if (stats) stats.skippedNpc++;
      continue;
    }
    /* 到期 ⇒ 这是一次**唤醒**；v1 的口径是"到期即结清"，所以 wake 与 catch-up 同数 */
    if (stats) {
      stats.evaluatedNpc++; stats.actionEvaluated++;
      stats.wakeCount++; stats.catchUpCount++;
    }

    /* 定义一律经注册表解析（T-071）：静态表之外的人也要做得了事、记得住关系 */
    const def = npcDefOf(w, id);
    const st = w.npc[id];
    if (!def || !st) { noteActionEvaluated(w, id, 0); continue; }
    if (def.tier === 3) { noteActionEvaluated(w, id, 0); continue; }  /* 核心 NPC 由因果线专属驱动 */

    const acts = NPC_ACTIONS[id];
    const rate = ACTION_RATE[def.tier];
    if (!acts || !acts.length || rate <= 0) { noteActionEvaluated(w, id, 0); continue; }
    /* ★ T-193：睡下了 ⇒ 不做本职（照常记一次评估；不掷骰子 ⇒ 别人的轨迹不受影响） */
    if (isAsleep(w, id)) { noteActionEvaluated(w, id, rate); continue; }
    if (movedThisTick.has(id)) {                       /* 走动过 → 不做事（见文件头） */
      noteActionEvaluated(w, id, rate);
      continue;
    }

    /*
     * 随机数走 `action` 域的子种子：`draw(w,'action',id,槽位,'gate'|'pick')`。
     *
     * ⚠️ 它取代了旧的"先掷 `roll`/`draw` 再判读者"—— 那条纪律当初是为了绕开
     * "有没有玩家改变随机消耗个数"这个病根；现在是**结构性**没这个病了：
     * 掷不掷与玩家上下文、与别的 NPC 有没有被执行、与遍历顺序**全都无关**。
     */
    const roam = def.roam === true;
    const home = def.home ?? def.loc;
    const atWork = roam || st.loc === home;           /* 行商走到哪儿算哪儿 */

    if (draw(w, 'action', id, seq, 'gate') <= rate && atWork) {
      const act = pickByWeight(acts, draw(w, 'action', id, seq, 'pick'));
      events.push({
        t: 'sys',
        text: act.text,
        loc: st.loc,
        audience: 'scene',
        /* ★ T-092：NPC 本职行为是规则写好的第三人称事实 ⇒ 允许形成知识（显式标记） */
        knowledgeSource: 'npc_routine',
        /* ★ T-052：把"这是哪一类现象"一起带出去（缺省不带 ⇒ 目击者看到事件原文）。
           它是**本批派生物**的输入，不落库（`world_events` 没有这一列）。 */
        ...(act.semantic !== undefined ? { semantic: act.semantic } : {})
      });
    }
    noteActionEvaluated(w, id, rate);
  }
}

/**
 * 世界级事件（`world` 级）—— **每一个 tick 都要调用**（经 `tickClock`）。
 *
 * 为什么必须逐 tick、而不是放在「每次演化一次」的 `worldTick` 里：
 * `rest` 一次推进 3 个 tick，而 `worldTick` 只跑一次 ——
 * 于是 `tick % 12 === 0` 这种**周期性**判定会被整步跳过
 * （审计 P1-1 就是这一类；`tickRumors` / `tickPatience` 也因此在 `tickClock` 里）。
 *
 * 与本职行为的分工：**无条件产生** —— 不看有没有玩家、不看有没有读者。
 * 这是"世界自己会产生事实"的唯一来源，也是 T-026 传闻提纯的合法原料
 * （PRD §24：先发生事件，再产生叙事）。没有它，下游三个 TASK 全都无米下锅。
 */
export function tickWorldEvents(
  state: TickState,
  events: GameEvent[],
  stats?: SimulationStats
): void {
  const w = state.world;
  /* 开局那一刻不算（tick 0）：`seedWorld` 已经给过"世界早就在转"的交代了 */
  if (w.tick <= 0 || w.tick % FACT_PERIOD !== 0) return;
  const tick = w.tick;

  for (const id of Object.keys(w.npc)) {
    if (!isNpcAliveAt(w, id)) continue;
    /* 定义一律经注册表解析（T-071）：静态表之外的人也要做得了事、记得住关系 */
    const def = npcDefOf(w, id);
    const st = w.npc[id];
    if (!def || !st) continue;
    if (def.tier === 3) continue;                      /* 核心 NPC 由因果线专属驱动 */

    const facts = WORLD_EVENT_TEMPLATES[id];
    if (!facts || !facts.length) continue;

    /*
     * ★ T-057：抽样改走 `world-event` 域的子种子，**逻辑槽位是 tick**（架构 §14.4：
     * "tick 规则用 tick，演化规则用 evolutionSeq"）。这条通道本来就是日级周期判定，
     * 它的频率单位是刻，所以槽位必须也按刻 —— 用演化序号会让 `rest(3)` 的三刻
     * 只掷一次，那是口径错误（D-031 那一类）。
     *
     * 命中与否依旧与"有没有人看"无关（世界级事件本来就不需要读者）。
     */
    const gate = draw(w, 'world-event', id, tick, 'gate');
    if (gate <= WORLD_FACT_CHANCE) {
      const text = pickByWeight(facts, draw(w, 'world-event', id, tick, 'pick')).text;
      const loc = def.home ?? def.loc;
      const background = BACKGROUND_EVENTS.find(c => c.npc === id && c.text === text);
      if (background && !claimBackground(w, background.kind, loc, background.interval)) continue;
      events.push({
        ...(background ? { backgroundKind: background.kind } : {}),
        t: 'sys',
        text,
        loc: def.home ?? def.loc,   /* world 事件本可无 loc；带上是为了让传闻能指出"在哪" */
        audience: 'world',
        knowledgeSource: 'world_daily'   /* ★ T-092：显式允许形成知识 */
      });
      /* 这一路**不经过** `worldTick`（挂在 tickClock）⇒ 它得自己记数 */
      if (stats) { stats.eventCount++; stats.authoritativeEvents++; }
    }
  }
}
