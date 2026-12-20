/**
 * 世界变量的**演化规则**（T-025）。
 *
 * ## 三处分工（T-024 定的，别越界）
 *   · 键清单          -> `types.ts` 的 `WORLD_VAR_KEYS`（契约）
 *   · 初值 / 上下界 / 规整 -> `domain/data/world-vars.ts`（数据）
 *   · **演化规则**     -> 本文件（规则）
 * 本文件一行契约都不动：加规则不该牵动别的 TASK 的地盘。
 *
 * ## 唯一的原则：变量的变化必须由**真实 Event** 驱动
 *
 * PRD §24 的纪律（"先发生事件，再产生叙事"）不只管文本，也管数值。
 * 「商路安全度下降了」必须能指到**是哪一次遇袭**，而不是"每 tick 掉一点"。
 * 所以本模块的写法与 `npc-move.ts` 那种概率模型**根本不同**：
 *
 *   - 它**不掷骰子**（没有 `Math.random`），完全由入参事件决定；
 *   - 没有匹配的事件，变量**一动不动**（verify 里那句"无可指事件时不得凭空变动"）；
 *   - 每次变化都留下 `causeIndex` —— 指向**同一批事件里的哪一条**引起的。
 *
 * 最后那条是关键：世界事件在落库之前**没有 id**（id 是 `world_events` 的自增主键，
 * 由 `appendEvents` 产生），所以领域层用"本批第几条"来表达因果，
 * 由 `event-repo.appendEvents` 在写库时解析成真实的 `cause_event_id`。
 * 于是"能指回真实事件"这件事在**库里**成立，而领域层仍然保持无 IO。
 *
 * ## T-035：0 耗时动作的事件也走这里
 *
 * 「买卖 → 繁荣度」这条规则一度**打不到**：buy / sell 是 0 耗时动作、不经过
 * `worldTick`，它们的事件到不了本模块。修法**不在本文件** —— 是
 * `actions.ts` 的 `performAction` 对「本动作没有推进世界 tick」的情况补跑一次
 * `tickWorldVars`（判据是硬事实，不是动作类型清单 —— 清单会漂移）。
 * 本文件新增的只有一把闸门：`oncePerPlayerPerDay`（防"买-卖"循环刷繁荣度）。
 *
 * ## 为什么用「地点标签」而不是地点名
 * 规则按 `LOCATIONS[loc].tag`（镇 / 野 / 界 / 山）分类，不写死 `guandao` / `shanlin` 这类名字。
 * 加一个新地点时规则自动覆盖它 —— 否则每加一个地点就要回来改一遍规则表，
 * 而"忘了改"的症状是**那个地点的战斗不影响任何变量**，静默且难查。
 */
import type { EventAudience, EventKind, GameEvent, KnowledgeTopic, TickState, WorldVarKey } from './types.ts';
import { WORLD_VAR_KEYS } from './types.ts';
import {WORLD_VAR_DELIVERY} from './event-delivery.ts';
import { LOCATIONS } from './world-data.ts';
import { clampVar, WORLD_VAR_META } from './data/world-vars.ts';
/* ★ PERF-P1：变量一变，`world_meta` 的 `var:<key>` 就脏了 —— 只在真正写它的那一行记账 */
import { markVarChanged } from './persistence-change.ts';

/* ================= 规则表 ================= */

interface VarRule {
  /** 中文说明。出现在台账与测试报错里 —— 让人一眼知道这条为什么存在 */
  why: string;
  /** 只对这几类事件生效 */
  kinds: EventKind[];
  /** 限定发生地的标签（镇 / 野 / 界 / 山）；省略 = 任意地点 */
  tags?: string[];
  /** 限定可见范围；省略 = 任意 */
  audience?: EventAudience;
  /** 事件文本必须匹配（用来区分同档位下的不同语义） */
  match?: RegExp;
  /** ★ T-096：事件的结构化话题必须是它（比文案匹配可靠：改文案不影响判据） */
  topic?: KnowledgeTopic;
  /** 变量 → 增量。**单步一律小幅**（±1~±4），见文件末的幅度说明 */
  delta: Partial<Record<WorldVarKey, number>>;
  /**
   * 一次性闸门（T-035 防刷）：**同一玩家每个世界日只有第一次**命中的事件计入。
   *
   * 用于「买卖 → 繁荣度」—— 不设闸门时，买 1 个干粮再卖回去可以无限刷繁荣度
   * （一趟 +2，来回就是永动机）。闸门记在 `player.flags.tradeDay`（世界日数字）；
   * 无玩家上下文时不计数（那种场合不可能有"某人的交易"）。
   */
  oncePerPlayerPerDay?: boolean;
}

/**
 * 演化规则表。
 *
 * 每条都必须是"看得见的一件事"：谁死了、在哪打起来、翻出了什么、做成了什么买卖。
 * 写规则时先问一句：**这条能不能指回一个玩家读得到的事件？** 指不回去的就不要写。
 */
const RULES: VarRule[] = [
  {
    why: '野 / 山里有东西死了 → 行商怕的不只是人，商路跟着不太平；山里也更"不对劲"',
    kinds: ['unit_died'],
    tags: ['野', '山'],
    delta: { route_safety: -2, qingyun_anomaly: 2 }
  },
  {
    why: '官道上打起来 / 出了人命 → 商路胆气大掉，山寨趁势',
    /* ⚠️ 如实说明：**现状玩法里官道（界）不可战**（hunt / fight 只在野与山开放），
       所以这条规则目前打不到。保留它是因为"官道遭遇战"是很自然的下一个内容，
       而规则表按 tag 分类，加那个玩法时不必回来改这里。
       本文件仅负责真实事件驱动；bandit_power也可经启用后的原world-evolution周期规则趋近／变化。
       两类输入独立，不把周期规则冒充事件分支命中，也不新增无因漂移。 */
    kinds: ['unit_died', 'combat_start'],
    tags: ['界'],
    delta: { route_safety: -4, bandit_power: 2 }
  },
  {
    why: '镇里死了东西 → 镇上不安（夜里没人敢出门）',
    kinds: ['unit_died'],
    tags: ['镇'],
    delta: { zhen_safety: -3 }
  },
  {
    why: '在山里 / 野地里翻出了东西 → 那地方确实有名堂',
    kinds: ['explore'],
    tags: ['山', '野'],
    delta: { qingyun_anomaly: 1 }
  },
  {
    why: '镇上做成了买卖 → 铺子有生意，繁荣度微涨（每玩家每世界日只计首笔，T-035 防刷）',
    kinds: ['good'],
    match: /你买下|卖给/,
    oncePerPlayerPerDay: true,
    delta: { zhen_prosperity: 1 }
  },
  {
    why: '天下皆知的大事（tier3 因果线）→ 镇上人心浮动',
    kinds: ['epic'],
    audience: 'world',
    delta: { zhen_safety: -1 }
  },
  {
    why: '★ T-096：山林那头异兽被人收拾了（结构化话题，不匹配文案）→ 山里的异常回落一截',
    kinds: ['epic'],
    topic: 'beast_threat_cleared',
    delta: { qingyun_anomaly: -4 }
  }
];

/* ================= 变化叙述（world 级） ================= */

/**
 * 变量变化**值得说一句**时用的文本。
 *
 * 为什么要它：变量本身是数字，玩家看不到数字（铁律 6：前端不做数值计算，
 * 也不该拿原始数值自己判断），世界的变化必须以**叙事**的形态进入事件流。
 * 于是"商路安全度掉了 4"在玩家那里读到的是一句话，
 * 而这句话**带着 `causeIndex`** —— 顺着它能查到是哪一条遇袭事件引起的。
 */
const NARRATION: Partial<Record<WorldVarKey, string>> = {
  route_safety: '官道上又出了事。走镖的把日子往后压，说等两天再看。',
  zhen_safety: '镇上出了人命。入夜以后，街上的人比往常少了一半。',
  qingyun_anomaly: '上山的人回来说，山里那点"不对劲"又浓了一分。',
  bandit_power: '有人说，黑风寨这阵子在添人添刀。',
  zhen_prosperity: '镇上的铺子这几天有了些进项，伙计的嗓门都大了些。'
};

/** 累计变化多大才值得说一句（避免每一点小变动都刷一条） */
const NARRATE_THRESHOLD = 3;

/* ================= 演化 ================= */

/** 本次演化各变量的累计变化（诊断用；也是"能指到"的载体） */
export interface VarChange {
  key: WorldVarKey;
  delta: number;
  /** 引起它的那批事件里的下标（-1 = 没有单一来源） */
  causeIndex: number;
}

/**
 * 变量演化 —— **每次世界演化调用一次**（由 `worldTick` 调用）。
 *
 * 入参 `events` 是**本次演化产出的全部事件**（玩家动作的 + 世界自己的），
 * 所以这里既能被玩家的行为驱动（他去山里翻东西），也能被世界自己的行为驱动
 * （T-027 的 NPC 行为、tier3 因果线）。这就是"由真实 Event 驱动"的全部含义。
 *
 * 参数是**可变**数组而不是 `readonly`：显著变化时它会往里追加一条叙述事件
 * （变量是数字，玩家读不到数字，世界的变化必须以叙事形态进入事件流）。
 *
 * 返回本次的变化明细，供测试与诊断核对。
 */
export function tickWorldVars(state: TickState, events: GameEvent[]): VarChange[] {
  const w = state.world;
  const acc = new Map<WorldVarKey, { delta: number; causeIndex: number }>();

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    /*
     * ★ **T-057 防御性守卫**：纯展示事件**绝不参与世界变量派生**。
     *
     * 世界变量是**权威世界状态**，而展示事件的存在与否取决于"有没有人在看" ——
     * 让它们进来，等于"玩家在不在场"可以间接改动商路安全度。
     * 这正是 T-057 第一条红线（`Player observation does not determine world truth.`）。
     *
     * ⚠️ 如实说明：**今天这条守卫是冗余的** —— 现有的三类展示事件恰好都不匹配任何规则
     * （环境白描是 `sys`/`bad`；走动白描是 `sys` 且无 actor；因果线现场一幕是 `epic`
     * 但 audience 是 `scene`，而那条规则要求 `world`）。
     * 保留它是因为"恰好不匹配"不是保证：规则表随时会长出新行（T-056 就要扩），
     * 而那时**没人会想起来**展示事件也会流到这里。这一行让那条耦合**结构上**不可能。
     */
    if (e.presentation === true) continue;
    const tag = e.loc ? LOCATIONS[e.loc]?.tag : undefined;

    for (const rule of RULES) {
      if (!rule.kinds.includes(e.t)) continue;
      if (rule.audience && e.audience !== rule.audience) continue;
      if (rule.tags && (!tag || !rule.tags.includes(tag))) continue;
      if (rule.match && !rule.match.test(e.text)) continue;
      if (rule.topic && e.topic !== rule.topic) continue;

      /* T-035 防刷闸门：同一玩家每个世界日只有第一次计入（口径见 VarRule 的说明）。
         放在"规则命中之后"：不命中的事件不该消耗当日的名额。 */
      if (rule.oncePerPlayerPerDay) {
        const p = state.player;
        if (!p) continue;                          /* 无玩家上下文：不可能是"某人的交易" */
        if (p.flags.tradeDay === w.day) continue;  /* 本日已计：交易照常执行，只是不再计入 */
        p.flags.tradeDay = w.day;
      }

      for (const k of WORLD_VAR_KEYS) {
        const d = rule.delta[k];
        if (!d) continue;
        const cur = acc.get(k);
        /* 同一批里多条事件命中同一个变量时，取**绝对值最大**的那条作为归属来源：
           它最有解释力（"哪一次最要紧"），也让"能指到"这件事有唯一答案。 */
        if (!cur || Math.abs(d) > Math.abs(cur.delta)) {
          acc.set(k, { delta: (cur?.delta ?? 0) + d, causeIndex: i });
        } else {
          acc.set(k, { delta: cur.delta + d, causeIndex: cur.causeIndex });
        }
      }
    }
  }

  const changes: VarChange[] = [];
  for (const [k, v] of acc) {
    const before = w.vars[k];
    const after = clampVar(before + v.delta);      /* 夹取在数据层，规则层不必自己防越界 */
    if (after === before) continue;                /* 已经在边界上、推不动：算没变 */
    w.vars[k] = after;
    markVarChanged(w, k);                          /* ★ PERF-P1：只有真的变了才记账 */
    changes.push({ key: k, delta: after - before, causeIndex: v.causeIndex });
  }

  /* 变化够大就说一句 —— 让世界变量以**叙事**形态进入事件流（带 causeIndex） */
  const total = changes.reduce((a, c) => a + Math.abs(c.delta), 0);
  if (total >= NARRATE_THRESHOLD) {
    for (const c of changes) {
      const text = NARRATION[c.key];
      if (!text) continue;
      if (Math.abs(c.delta) < 3) continue;         /* 只叙述显著的那几个，避免刷屏 */
      const ev: GameEvent = { t: 'sys', text, audience: 'world',delivery:WORLD_VAR_DELIVERY[c.key]??{kind:'internal'}, knowledgeSource: 'world_vars' };
      if (c.causeIndex >= 0) ev.causeIndex = c.causeIndex;
      events.push(ev);
      break;                                       /* 一次演化最多叙述一条 */
    }
  }

  return changes;
}

/* ================= 展示视图（服务端拼好，前端只渲染） ================= */

export interface WorldVarView {
  key: WorldVarKey;
  name: string;
  /** 0~100 的原始值。**只随展示视图一起下发**，不单独暴露 */
  value: number;
  /** 档位文字：玩家读的是这个，不是数字 */
  label: string;
  desc: string;
}

/**
 * 把变量转成**只差渲染**的形状（铁律 6）。
 *
 * 为什么连"档位文字"都在服务端算：档位分界是**规则**。放到前端去比大小，
 * 等于把规则抄一份到 UI 里 —— 调一次分界就要改两处（RB-09 / D-026 同一个教训）。
 *
 * ⚠️ 本函数已经就绪，但**暂不接进 snapshot / 前端**：
 * 「这 5 个变量是否对玩家可见、以什么口径可见」PRD §38 没有规定，
 * 属产品决策（T-025 的 `known_gap`），留到 T-030 收口时确认。
 * 擅自下发会造成"数值面板化"，那是产品口径而不是工程口径。
 */
export function varsView(w: TickState['world']): WorldVarView[] {
  return WORLD_VAR_KEYS.map((k) => {
    const meta = WORLD_VAR_META[k];
    const value = w.vars[k];
    return { key: k, name: meta.name, value, label: varLabel(value), desc: meta.desc };
  });
}

/** 档位分界。刻意粗（四档）—— 这是给玩家看的定性感受，不是仪表盘 */
export function varLabel(v: number): string {
  if (v >= 80) return '极盛';
  if (v >= 55) return '尚可';
  if (v >= 30) return '堪忧';
  return '危殆';
}

/**
 * ## 幅度为什么定得这么小（±1 ~ ±4）
 *
 * 单步幅度决定了"世界变得有多快"。取 4 的含义是：**要 15 次官道命案才能把
 * 商路安全度从 60 打到 0**。这个数不是拍的，是按"玩家一个世界日能打几场"倒推的：
 * 一次行动一个时辰，一个世界日 12 次行动，玩家不会每天都去官道杀三头狼。
 * 所以商路的衰败是**几十个世界日**尺度上的事 —— 与"镇子慢慢不行了"的叙事节奏一致。
 *
 * 若某天要调，请连同 `RULES` 的 delta 与这条注释一起改，并重跑
 * `tests/world-vars.test.ts` 里的"长程不越界"断言。
 */
export const MAX_STEP_DELTA = 4;
