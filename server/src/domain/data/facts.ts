/**
 * Canon Fact Registry —— 世界的**静态事实登记表**（M5-C / T-050，架构 §9）。
 *
 * ## 什么是 WorldFact（一句话）
 *
 * **「这个世界里，这件事客观上是不是真的？」**
 *
 * 它**不属于任何 NPC，也不属于任何玩家**。所以本文件里的每一个真值判定
 * 都只有一个入参 `world`，**绝不接收观察者**。
 *
 * 反过来，下列问题**不是** WorldFact（各有各的家，别往这儿塞）：
 *
 * | 问题 | 属于谁 |
 * |---|---|
 * | 某个玩家知不知道这件事 | 玩家自己的 Knowledge（`p.flags`，M5-F） |
 * | 某个玩家满不满足主线条件 | 主线状态机（`questline.ts`） |
 * | 某个玩家有没有某件物品 | 玩家背包 |
 * | 某个玩家与某 NPC 关系如何 | `relations.ts` / `NpcState.relation` |
 * | 某个**NPC** 知不知道这件事 | `NpcState.knowledge`（见 `domain/facts.ts`） |
 *
 * ⚠️ 一旦让真值随"谁在问"变化，它就不再是**世界**事实，而是**某人的**视角 ——
 * 那正是架构 §9 反复强调要避免的（"世界真值必须稳定，不随 NPC 信念变化"）。
 * `tests/facts.test.ts` 有一条定向守卫钉着这件事：
 * `evaluateFact.length === 2`、且每个 `derive` 的参数个数 ≤ 1（多一个就变红）。
 *
 * ## 三种 kind（真值从哪来）
 *
 * | kind | 真值来源 | 落库 | 什么时候用 |
 * |---|---|---|---|
 * | `canon` | **本表登记的事实**（作者写死的世界常量） | 不需要（代码里就有） | 青云宗存在、世间有修行之法 |
 * | `derived` | `derive(world)` **从世界状态确定性求值** | 不需要（每次现算） | 黑风寨实力高不高、商路安不安全 |
 * | `stored` | `world_meta` 的 `fact:<id>` 键（少数必须跨重启的） | 要（KV，零迁移） | 补给线有没有被暴露 |
 *
 * ★ **本 TASK 不建 `world_facts` 表**（D-040 已定：先走"不加表"那条路）。
 * ★ **不引入图数据库 / 向量库 / 消息队列**。
 *
 * ## 闭集纪律（与 `data/persona.ts` 的七张词表同一条）
 *
 * `factId` **只增不减**：存量 Knowledge 里的 `{kind:'canon'}` 引用必须永远解析得到
 * （`domain/facts.ts` 的 `asKnowledge` 会拒绝未登记的 factId）。删一个 factId =
 * 让库里的知识变成非法项 = 那个 NPC 被静默地"忘掉"一条事 —— 与 §5.6 的人格快照
 * 是同一条纪律。真要删，先想清存量 Knowledge 怎么办。
 */
import type { WorldState } from '../types.ts';
import {PGX_WORLD_EVENTS} from './post-golden/world-events.ts';
import { SECTS, sectConfig } from './sects.ts';
import { dutyFactId, validSectPeer } from './sect-peers.ts';
import { routeBlockadeReady } from '../situation-rules.ts';
import { SPIRIT_VEIN_DISPUTE, SPIRIT_VEIN_READY } from './world-incidents.ts';
import { LEGACY_MARKET_SCOPE } from './sect-world-scopes.ts';
import { worldScopeValues } from '../scoped-world.ts';
import { facilitiesOf } from '../sect-construction.ts';
import { relationValue } from '../situation.ts';
import { sectClosedRefusal } from '../sect-membership.ts';

/** 真值的三种来源（见文件头表格） */
export type FactKind = 'canon' | 'derived' | 'stored';

/**
 * 事实的**暴露元数据**（不是权限系统，只是结构化标记）。
 *
 * | 值 | 含义 | 谁必须显式检查它 |
 * |---|---|---|
 * | `public` | 天下皆知（无需传播即可达，但仍过理解能力） | 传播层（T-055） |
 * | `scene` | 只有**当场在场**的人可能知道 | Observation（T-051） |
 * | `secret` | 秘密 —— **没人"默认"知道**，只有**确实持有对应 Knowledge** 的人才可引用 | QuestValidator（M5-F）/ AgentView 构造 |
 *
 * ⚠️ `secret` **不是加密**。它是一条**必须被显式检查**的标记 ——
 * 换句话说，它拦不住"忘了检查"的代码。本 TASK 只建立契约与闭集校验；
 * 真正的权限判定归 Observation / QuestValidator / Context Builder。
 */
export type FactVisibility = 'public' | 'scene' | 'secret';

/** visibility 的闭集（越界值在解析 / 登记时即被拒） */
export const FACT_VISIBILITIES: readonly FactVisibility[] = ['public', 'scene', 'secret'];

/** kind 的闭集 */
export const FACT_KINDS: readonly FactKind[] = ['canon', 'derived', 'stored'];

export interface FactDef {
  /** 唯一 id。**英文 snake_case** —— 它会进 DB 快照、被将来的 AI 当作候选集读 */
  factId: string;
  kind: FactKind;
  visibility: FactVisibility;
  /** 一句话含义。给运营 / 排查看的解释，**不承载规则** */
  desc: string;
  /**
   * `stored` 的初值（缺省 `false`）。
   * 为什么它有意义：`stored` 是"世界还没记过这件事"时该读成什么 ——
   * 对"补给线被暴露"这种**坏消息**，缺省应当是"还没发生"。
   */
  initial?: boolean;
  /**
   * ★ **仅 `derived` 使用**：`(world) => boolean`，纯函数。
   *
   * ⚠️ 只收一个参数，**不许收观察者**（见文件头）。多写一个参数会被
   * `tests/facts.test.ts` 的 arity 守卫当场抓住。
   * ⚠️ 不许是 `Math.random()` / 时间依赖 —— 命名的判据必须**可复现**
   * （同一条 `world` 必须永远给出同一个真值）。
   */
  derive?: (world: WorldState) => boolean;
}

/**
 * ★ **T-082：开场戏收束的世界真值闩**（`limubai_opening_closed`）。
 *
 * 它回答的是一个**一次性**的世界事实：「悦来酒肆角落里那位青衣客离席」**这件事发生过**。
 *
 * ## 为什么它必须是 `stored`（而不是又一次从世界状态现算）
 *
 * 收束的判据原来是状态式的（`w.tick >= 12 && st.loc === 'jiushi'`）—— 于是
 * `st.loc` 既是触发条件又是唯一的去重闩：他收束后照常可以移动（那是用户点名的口径），
 * 一旦 AI 把他带回酒肆，同一个条件再次成立 ⇒ 同一条 world 事件被写第二遍（followup F-4）。
 *
 * 判据不能建在"他现在站在哪"上（那是**可变状态**），只能建在"这件事发生过没有"上
 * （那是**一次性事实**）。所以它落成 `stored` 真值：写入即翻转、读侧 `evaluateFact`
 * 是唯一口径，且**一旦为真就永远为真**（没有任何路径把它写回 false）。
 *
 * ## 落点与三条边界
 *
 * - 落点是 `world_meta` 的 `fact:<id>` 键（**KV、零迁移、零新列**）——
 *   `world-repo` 只认登记为 `stored` 的 id，所以"登记在这一处"就是它的全部持久化契约；
 * - **不参与 parity 哈希**（`tools/parity-check.ts` 的快照里没有 `storedFacts`）；
 * - **不产生任何 NPC 知识**：世界知道 ≠ NPC 知道（`facts.ts` 的既有红线）。
 *
 * ⚠️ 它与 `limubai_departed`（`derived`）是**两件事**：那一条问的是"他耐心耗尽、真正离场了"，
 * 这一条问的是"开场戏那一幕收束了"。他收束后可以再走回酒肆，两种真值互不代替。
 */
export const LIMUBAI_OPENING_CLOSED = 'limubai_opening_closed';

/**
 * 登记表本体。**加一条 = 加一行**（不改任何调用方）。
 *
 * 词表刻意小（10 条）：Alpha 要求"小而稳定、可测试、可扩展"，
 * 不是"把世界观一次性写全"。将来主线 / Quest 需要新的稳定 factId 时，
 * 由那个 TASK 往这里加 —— 因为它正是"跨重启稳定的引用点"。
 */
export const FACTS: Record<string, FactDef> = {
  [SPIRIT_VEIN_READY]: {
    factId: SPIRIT_VEIN_READY, kind: 'derived', visibility: 'secret', desc: '两宗会勘的开局条件已齐',
    derive: w => {
      if (!w.situationOn || !w.worldEvolution || !w.situation || w.vars.zhen_prosperity < 55) return false;
      const policy = SPIRIT_VEIN_DISPUTE.regional;
      const sects = policy.participants.sects.map(sectConfig);
      if (sects.some(s => !s || sectClosedRefusal(s))) return false;
      const levels = policy.participants.sects.map(id => facilitiesOf(w,id).vein.level);
      return levels.every(level => level >= 1) && levels.some(level => level >= 2)
        && (worldScopeValues(w,`region:${LEGACY_MARKET_SCOPE}`).market_material_price ?? 0) >= 65
        && (relationValue(w,policy.relation.a,policy.relation.b) ?? Infinity) <= 0;
    }
  },
  spirit_vein_handover: {factId:'spirit_vein_handover',kind:'stored',visibility:'secret',desc:'两宗已互认封签并完成交接'},
  spirit_vein_deferred: {factId:'spirit_vein_deferred',kind:'stored',visibility:'secret',desc:'两宗仅交割已核清的材料'},
  spirit_vein_withdrawn: {factId:'spirit_vein_withdrawn',kind:'stored',visibility:'secret',desc:'争议护脉用料继续封存待核'},
  route_blockade_ready:{factId:'route_blockade_ready',kind:'derived',visibility:'secret',desc:'货队受阻的开局条件已齐',derive:routeBlockadeReady},
  route_blockade_reopened:{factId:'route_blockade_reopened',kind:'stored',visibility:'scene',desc:'滞留货队已接回'},
  route_blockade_limited:{factId:'route_blockade_limited',kind:'stored',visibility:'scene',desc:'仅有部分货队回镇'},
  route_blockade_held:{factId:'route_blockade_held',kind:'stored',visibility:'scene',desc:'滞留货队未能脱困'},
  ...Object.fromEntries(PGX_WORLD_EVENTS.flatMap(p=>[p.template.triggerFact,p.template.id+'_recovering',...Object.values(p.template.consequences).flatMap(c=>c.facts)].map(factId=>[factId,{factId,kind:'stored' as const,visibility:'public' as const,desc:'已提交的地区事务事实。',initial:false}]))),
  ch5_backed_route:{factId:'ch5_backed_route',kind:'stored',visibility:'public',desc:'云阙商路已得到通过试炼的正式援助'},
  ch5_backed_supply:{factId:'ch5_backed_supply',kind:'stored',visibility:'public',desc:'云阙灵药供给已得到通过试炼的正式援助'},
  ch5_backed_pact:{factId:'ch5_backed_pact',kind:'stored',visibility:'public',desc:'云阙宗门互助已得到通过试炼的正式援助'},
  heishui_surge_repelled:{factId:'heishui_surge_repelled',kind:'stored',visibility:'public',desc:'最近一次黑水泽妖潮被击退'},
  heishui_surge_contained:{factId:'heishui_surge_contained',kind:'stored',visibility:'public',desc:'最近一次黑水泽妖潮勉强挡住'},
  heishui_surge_overrun:{factId:'heishui_surge_overrun',kind:'stored',visibility:'public',desc:'最近一次黑水泽妖潮冲破泽岸'},
  heishui_surge_recovering:{factId:'heishui_surge_recovering',kind:'stored',visibility:'public',desc:'最近一次妖潮损伤已收到首批善后物资'},
  /* ---------------- canon：作者写死的世界常量 ---------------- */
  qingyun_sect_exists: {
    factId: 'qingyun_sect_exists',
    kind: 'canon',
    visibility: 'public',
    desc: '青云宗真实存在，山门在青云山上。'
  },
  /* ★ C2-63：愿望线的三条主线线索 —— 只有确实经手的人才能引用（`secret`：没人"默认"知道） */
  ch2_seal_funds_squeezed: {
    factId: 'ch2_seal_funds_squeezed',
    kind: 'canon',
    visibility: 'secret',
    desc: '后山采买的那笔钱，是从修封材的账上挤走的（愿望线·做主·二层）。'
  },
  ch2_backhill_lamp_ritual: {
    factId: 'ch2_backhill_lamp_ritual',
    kind: 'canon',
    visibility: 'secret',
    desc: '后山禁地边缘夜里的灯是有人在做法；报给那位师兄之后，灯再没有亮过（愿望线·看一眼·二层）。'
  },
  ch2_zhenlingsha_from_alchemy: {
    factId: 'ch2_zhenlingsha_from_alchemy',
    kind: 'canon',
    visibility: 'secret',
    desc: '有人夜里从丹房成箱提走镇灵砂，雇的是外门弟子搬（愿望线·往前走·三层）。'
  },
  /* ★ STORY-THREAD-B1（D-STORY-CANON-01）：全书作者设定四条。只登记、暂无消费者；
     secret = 没人"默认"知道，各章按 docs/story-overview-20261104/07 的阶段由规则揭示。 */
  canon_lamp_law: {
    factId: 'canon_lamp_law',
    kind: 'canon',
    visibility: 'secret',
    desc: '灯是开山祖师立封印时的"镇灵灯法"：以灯镇灵脉、标记路径；烬灯原的命灯与守灯人是它的流变，后山夜灯是有人偷用灯法借力。'
  },
  canon_seal_devourer: {
    factId: 'canon_seal_devourer',
    kind: 'canon',
    visibility: 'secret',
    desc: '封印里的是"食灵妖魄"：食灵为性、妖魄为形；元婴时联修只能暂时稳住，真正了断留到天门之后。'
  },
  canon_south_patron: {
    factId: 'canon_south_patron',
    kind: 'canon',
    visibility: 'secret',
    desc: '南边的买家是三总宗之外的第四方，被称作"南路东家"；杜行简是其经手人。幕后雇主姓名永不揭开，只揭是谁的人。'
  },
  canon_lost_swordsman: {
    factId: 'canon_lost_swordsman',
    kind: 'canon',
    visibility: 'secret',
    desc: '李慕白与屈惊鸿都曾输半招给同一位失联的剑阁出身剑修；"无鞘"是他留在旧渡口的剑。'
  },
  cultivation_exists: {
    factId: 'cultivation_exists',
    kind: 'canon',
    visibility: 'public',
    desc: '世间确有修行之法，凡人亦可入道。'
  },
  blackwind_fort_exists: {
    factId: 'blackwind_fort_exists',
    kind: 'canon',
    visibility: 'public',
    desc: '黑风寨盘踞青云山外，劫掠官道。'
  },

  /* ---------------- derived：从世界状态确定性求值 ---------------- */
  qingyun_anomaly_high: {
    factId: 'qingyun_anomaly_high',
    kind: 'derived',
    visibility: 'scene',
    desc: '青云山异常度已高到"进山的人都会察觉"。只有到了山里才看得到。',
    derive: (w) => w.vars.qingyun_anomaly >= 60
  },
  bandit_power_high: {
    factId: 'bandit_power_high',
    kind: 'derived',
    visibility: 'public',
    desc: '黑风寨实力已强到镇上都在议论。',
    derive: (w) => w.vars.bandit_power >= 60
  },
  route_unsafe: {
    factId: 'route_unsafe',
    kind: 'derived',
    visibility: 'public',
    desc: '官道已经不安全，走镖的要加钱。',
    derive: (w) => w.vars.route_safety <= 30
  },
  zhen_safety_low: {
    factId: 'zhen_safety_low',
    kind: 'derived',
    visibility: 'public',
    desc: '青石镇夜里不太平，街上出了事。',
    derive: (w) => w.vars.zhen_safety <= 30
  },
  limubai_departed: {
    factId: 'limubai_departed',
    kind: 'derived',
    visibility: 'scene',
    desc: '那位青衣客已经离开了酒肆（只有当时在场的人会形成"他走了"这件事）。',
    derive: (w) => w.npc['limubai']?.departed === true
  },

  /* ---------------- stored：少数必须跨重启的真值（KV fact:<id>） ---------------- */
  supply_line_exposed: {
    factId: 'supply_line_exposed',
    kind: 'stored',
    visibility: 'secret',
    desc: '商路的补给线已经被人发现 —— 这是秘密，天下并不知道。',
    initial: false
  },
  bandit_leader_fallen: {
    factId: 'bandit_leader_fallen',
    kind: 'stored',
    visibility: 'secret',
    desc: '黑风寨寨主已死 —— 死讯还没传开。',
    initial: false
  },
  /*
   * ★ T-082：开场戏的收束（见 `LIMUBAI_OPENING_CLOSED` 的说明）。
   *
   * `public` 与那条收束事件的 `audience: 'world'` 同档 —— 「青衣客走了」本来就是
   * 天下皆知的那一半（它是传闻的原料）。`initial: false` = 还没收束。
   */
  [LIMUBAI_OPENING_CLOSED]: {
    factId: LIMUBAI_OPENING_CLOSED,
    kind: 'stored',
    visibility: 'public',
    desc: '开场戏已收束：悦来酒肆里那位青衣客离席那一幕已经发生过（世界事实，只成立一次）。',
    initial: false
  }
};

/**
 * 全部 factId，**排序后**。
 *
 * ★ 排序不是装饰：本仓库的确定性红线是"结果不得依赖 `Object.keys` 的插入顺序"
 * （T-073 / T-048 都踩过这条）。`FACTS` 是人手维护的表，书写顺序随时可能被调整。
 */
export const FACT_IDS: readonly string[] = [...Object.keys(FACTS), ...Object.values(SECTS).flatMap(s=>(s.peers??[])
  .filter(p=>p.canIssueInquiry && validSectPeer(s,p)).map(p=>dutyFactId(s.id,p.npcId)))].sort();

/** 按 id 取登记项；未登记 ⇒ `undefined`（调用方据此判 `'unknown'`） */
export function factDef(factId: string): FactDef | undefined {
  if(Object.prototype.hasOwnProperty.call(FACTS,factId)) return FACTS[factId];
  // Configuration-scoped closed registration; unknown identifiers never create a fact.
  for(const sect of Object.values(SECTS)) for(const p of sect.peers??[]) {
    if(!p.canIssueInquiry || !validSectPeer(sect,p) || factId!==dutyFactId(sect.id,p.npcId)) continue;
    return {factId,kind:'derived',visibility:'public',desc:'本宗同门当值问询事务',derive:(w)=>{
      const st=w.npc[p.npcId],n=st?.sectPeerNeed;
      return validSectPeer(sect,p) && !!st && !st.departed && n?.version===1 && n.sectId===sect.id && n.goal===p.dutyGoal
        && n.phase==='duty' && n.day===w.day && w.hour>=3 && w.hour<=8 && st.loc===sect.departments[p.day]
        && n.needId===[sect.id,p.npcId,p.dutyGoal,sect.roles.gardener,st.loc,w.day,'v1'].join(':')
        && st.currentGoals?.includes(p.dutyGoal)===true;
    }};
  }
  return undefined;
}

/** 这个 id 登记过吗（**闭集判定**：`asKnowledge` / `asFactRef` 都靠它） */
export function isFactId(id: unknown): id is string {
  return typeof id === 'string' && factDef(id) !== undefined;
}

/** 登记项的 visibility 闭集判定（供解析侧与将来的 QuestValidator 复用） */
export function isFactVisibility(v: unknown): v is FactVisibility {
  return typeof v === 'string' && (FACT_VISIBILITIES as readonly string[]).includes(v);
}

/** 登记项的 kind 闭集判定 */
export function isFactKind(v: unknown): v is FactKind {
  return typeof v === 'string' && (FACT_KINDS as readonly string[]).includes(v);
}
