/**
 * AI Gateway（领域层实现）—— Alpha 第一阶段。
 *
 * 设计要点：
 *  1. **规则优先**：Alpha 绝大多数文本由规则库产出 —— 离线、零成本、确定性、可测。
 *  2. **本层不做网络 IO**：远端调用由外层 provider 注入，domain 保持 IO-free 便于单测。
 *  3. **AI 只产文本**：返回值永远只进日志，绝不参与数值结算（架构铁律 3）。
 *  4. **Usage 必须留痕**：每次调用记录 kind / chars / ok，供日后对账（铁律 7）。
 *  5. tier0/tier1 NPC **默认永不调 LLM**；仅 tier>=2 允许远端润色。
 *     ★ 唯一的例外是 T-087 的 Ambient Chat（显式名单 + `npc_ambient_chat`，D-098）——
 *     它**不经过本文件的 `textAsync`**，所以下面这条门在它那条路上仍然完整。
 */
import type { Player, WorldState } from './types.ts';
import { pick } from './store.ts';
import { fightResultText } from './combat-text.ts';
import { REALMS, LOCATIONS, rootDef } from './world-data.ts';
/* ★ T-049：tier 门槛改问注册表（"当前值只有一个真相"）—— 不再用静态子集 */
import { npcDefOf } from './npc-registry.ts';
import type { AgentView } from './ai-view.ts';

/*
 * T-042：`AiContext` 这个名字**故意不保留**。
 * 留一个别名只会让"它还能收完整 Player"的印象继续流通；
 * 让调用方**编译不过**才是这次改动的目的（用户明列：不得为了兼容而重新接受 Player）。
 */

/* ================= Usage 记录 ================= */

export interface UsageRecord {
  kind: string;
  source: 'rule' | 'remote';
  chars: number;
  ok: boolean;
  at: number;
}

const usage: UsageRecord[] = [];
let callCount = 0;

export function usageLog(): readonly UsageRecord[] {
  return usage;
}
export function usageCount(): number {
  return callCount;
}
export function resetUsage(): void {
  usage.length = 0;
  callCount = 0;
}

function record(
  kind: string,
  source: 'rule' | 'remote',
  chars: number,
  ok = true,
  extra?: { latencyMs?: number; npcId?: string; playerId?: string }
): void {
  callCount++;
  usage.push({ kind, source, chars, ok, at: Date.now() });
  /* 铁律 7：只有**真实远端调用**才落库。
     规则文本是本地确定性代码，不是 AI 调用 —— 记进成本台账只会污染数据。
     所以 AI 未启用时 ai_usage 为空是**正确状态**，不是"没实现"。 */
  if (source === 'remote' && usageSink) {
    try {
      usageSink({
        kind, source, chars, ok,
        ...(extra?.latencyMs !== undefined ? { latencyMs: extra.latencyMs } : {}),
        ...(extra?.npcId !== undefined ? { npcId: extra.npcId } : {}),
        ...(extra?.playerId !== undefined ? { playerId: extra.playerId } : {})
      });
    } catch { /* 记账失败不能影响玩法 */ }
  }
}

/* ---------------- Usage 落库回调（由运行时注入，domain 不碰数据库） ---------------- */

interface SinkRecord {
  kind: string;
  source: 'rule' | 'remote';
  chars: number;
  ok: boolean;
  latencyMs?: number;
  npcId?: string;
  playerId?: string;
}

export type UsageSink = (r: SinkRecord) => void;

let usageSink: UsageSink | null = null;

export function setUsageSink(fn: UsageSink | null): void {
  usageSink = fn;
}

/* ================= 远端 provider（Alpha 默认不接） =================
   外部如需接入，调用 setRemoteProvider 注入。返回 null 表示"不处理"，
   此时一律回退到规则文本 —— AI 挂了绝不能让玩法中断。
================================================================= */

/**
 * 远端 provider 的签名（T-042 收窄）。
 *
 * ⚠️ **第三个参数是 `AgentView | null`，不是 `AiTextContext`** —— 这一条是 T-042 的核心：
 * 修之前它收的是 `AiContext`（里面含**完整 `Player`**，含 `token`），
 * 于是"把玩家整个发上网"只需要在 provider 里写一行 `ctx.player`，
 * 而且不会有任何测试变红（D-040 冲突 C4）。
 *
 * 现在 provider **拿不到** `AiTextContext` —— 规则文本生成需要的东西（含 Player）
 * 留在被调用方内部，只有本文件构造好的只读视图才会被传出去。
 */
export type RemoteProvider = (
  kind: string,
  ruleText: string,
  view: AgentView | null
) => Promise<string | null>;

let remoteProvider: RemoteProvider | null = null;
let remoteEnabled = false;

export function setRemoteProvider(p: RemoteProvider | null): void {
  remoteProvider = p;
}
export function setRemoteEnabled(on: boolean): void {
  remoteEnabled = on;
}
export function isRemoteEnabled(): boolean {
  return remoteEnabled && remoteProvider !== null;
}

/**
 * 分层门槛：只有**当前** tier≥2 才允许走远端。
 *
 * 为什么 tier0/tier1 **默认永不调 LLM**（是设计，不是"暂时还没接"）：
 *  ① 成本模型：他们数量最多、台词最不关键，为此花一次调用换不来玩家能感知的收益；
 *  ② 铁律 8 要求背景 NPC 不进入 AI 通路。这里只是**第二道**门槛 ——
 *     第一道是结构性的：tier0/tier1 的规则路径（`npc-action.ts` 等）**不 import `ai.ts`**，
 *     所以"忘了判 tier"这件事在那里根本写不出来。
 * M5-B 引入随机 NPC 后同一条门槛继续适用：**新 NPC 默认按 tier0 对待**，
 * 想让它够格必须先显式升格（而不是先接上 AI 再补门槛）。
 *
 * ## ★ T-049：这个函数以前是 `canRemote(npcId)`，只认静态表 —— 那是一处**真实缺陷**
 *
 * 原实现是 `staticNpcDef(npcId).tier`，于是：
 *   · **动态 NPC 一律 `false`**（不管你给它的运行时 tier 抬到多高）；
 *   · **运行时 tier 覆盖看不见** —— 一个被降到 tier0 的固定卡司**照样**够格走远端。
 * 它在 T-071/D-051 就被登记为"当前的真实边界"，并且**留了一枚钉子**
 * （`tests/npc-registry.test.ts`："哪天有人把运行时 tier 接进 AI eligibility，这条会红"）。
 * T-049 正是那一天：promote 与运行时 tier 开始在真实数据里出现，所以本函数与
 * `game/presenter` 一并改成 **world-aware**，钉子也换成了新的定向断言。
 *
 * ★ 现在的判据只有一个来源：**注册表解析出来的当前 tier**（`npcDefOf`）。
 * `identity.tier0` 是**出身值**，`staticNpcDef().tier` 是**静态表里的出身值** —— 两者都**不是**当前档位，
 * 拿它们判 AI eligibility 会得到一个"永远按出生算"的人（D-053 决策三记过同一个陷阱）。
 */
export function canRemote(world: WorldState, npcId: string): boolean {
  const def = npcDefOf(world, npcId);
  return !!def && def.tier >= 2;
}

/* ================= 上下文 ================= */

/**
 * **规则文本生成**的输入（T-042 起改叫 AiTextContext）。
 *
 * ⚠️ 它**只被本地规则文本库使用**（`RULES` 的措辞分支），
 * **永远不会被传给远端 provider** —— 那个通路只认 `AgentView`（见 `RemoteProvider`）。
 *
 * 为什么仍持有完整 `Player`：规则文本是**本地确定性代码**（铁律 3 里"数值由规则层算"的一部分），
 * 它要在本机读 `root` / `realm` 来决定措辞。它不出网，所以不违反任何隐私口径。
 * 判据是**结构**的：本类型不在 `ai-provider.ts` / `ai-gateway.ts` 的可见签名里。
 *
 * ⚠️ 已移除 `npcId`：它现在只能经 `AgentView`（`DialogueView.npc`）到达 provider，
 * 免得出现"同一件事两个入口，其中一个忘了做 tier 门槛"。
 */
export interface AiTextContext {
  player?: Player;
  loc?: string;
  win?: boolean;
  foeKey?: string;
  foeName?: string;
  realm?: number;
}

/* ================= 规则文本库 ================= */

const RULES: Record<string, (ctx: AiTextContext) => string> = {

  /** 修炼过程白描 */
  cultivate(ctx: AiTextContext): string {
    const p = ctx.player;
    const pool = [
      '你盘膝而坐，引一缕微凉的气息入丹田。',
      '耳畔先是有风声，后来风声也没了。',
      '这一口气走过十二重楼，走得极慢。',
      '丹田深处像有人点了一盏小灯。',
      '你数着自己的心跳，数到第四十九下，忘了数。',
      '有极细的暖流从尾椎爬上来，爬到一半散掉了。'
    ];
    let s = pick(pool);
    if (!p) return s;
    /* ROLL-EXPANSION-01：按修炼倍率判断快慢，不再写死灵根名单（新灵根自动覆盖；旧五种结论不变） */
    const cult = rootDef(p.root).cult;
    const fast = cult >= 1.15;
    const slow = cult < 0.8;
    if (fast) s += '你的灵根天生亲气，这速度已是常人难及。';
    else if (slow) s += '你的根骨太杂，气行处处遇滞。';
    return s;
  },

  /** 突破 */
  breakthrough(ctx: AiTextContext): string {
    const r = REALMS[ctx.realm ?? 0] ?? '新境';
    return pick([
      '轰的一声闷响在丹田炸开——你只觉四肢百骸一轻，' + r + '的门槛，就这么过去了。',
      '一层无形的膜被捅破。你听见自己骨头在响，然后是不属于你的静。境界：' + r + '。',
      '气满自溢。你没做什么，只是坐着，' + r + '便来了。'
    ]);
  },

  /**
   * ★ T-173：**服丹冲关**的突破白描。上面那三句里有「你没做什么，只是坐着」——
   * 写的是打坐自然破境；服了引气丹之后还这么说，就和上一行「你服下引气丹」打架（审查 P0-4）。
   */
  breakthrough_pill(ctx: AiTextContext): string {
    const r = REALMS[ctx.realm ?? 0] ?? '新境';
    return pick([
      '药力在丹田里化开，推着那口气撞上去 —— ' + r + '的门槛，应声而开。',
      '一股热流从丹田漫开，替你把最后那一层推了过去。境界：' + r + '。'
    ]);
  },

  /** 战斗结果 */
  fight(ctx: AiTextContext): string {
    return fightResultText(ctx.foeKey, ctx.foeName, ctx.win === true);
  },

  /** 环境白描（附加在 LOOK 之后） */
  look(ctx: AiTextContext): string {
    const pool: Record<string, string[]> = {
      '镇': ['远处有孩子哭了两声，被人捂住了。', '灶烟从屋顶爬上来，一条一条的。', '石板缝里长着极细的青苔。'],
      '野': ['有鸟被惊起来，飞得很急。', '风从树梢上过去，叶子翻了个面。', '地上有新断的枝，断口是白的。'],
      '山': ['云在半山腰停着，一动不动。', '石阶上有一小块黑，像是干了的血。', '你听见上面有钟声，只有一声。'],
      '界': ['门洞里穿堂风很硬。', '地上有车辙，很深。']
    };
    const tag = LOCATIONS[ctx.loc ?? '']?.tag ?? '野';
    return pick(pool[tag] ?? pool['野']!);
  },

  /*
   * ⚠️ 这里原本有一条 `rumor()` —— 从两组词里各抽一个拼成"传闻"。
   * T-026 把它**删掉**了，理由不是"没人用"，而是它的存在本身在鼓励违规：
   * 它产出的文本与"世界上发生过什么"**毫无关系**，正是 PRD §24 明令禁止的凭空叙事。
   * 传闻现在由 `domain/rumor.ts` 从**已发生的事件**里提纯，措辞直接取自事件本身。
   *
   * 若 M5 要给传闻加"润色"，入口也**不是**这种生成器，而是
   * `textAsync('rumor', { 把事件原文放进 ctx })` —— 输入必须是既成事实，
   * AI 只能改写措辞，不能新增事实（铁律 3）。
   */

  fallback(): string {
    return '（四野无声。）';
  }
};

/* ================= 对外唯一入口 ================= */

/** 同步取规则文本（确定性，不产生网络开销）。**只在本地跑，不出网。** */
export function text(kind: string, ctx: AiTextContext = {}): string {
  const gen = RULES[kind] ?? RULES['fallback']!;
  const out = gen(ctx);
  record(kind, 'rule', out.length);
  return out;
}

/**
 * 取文本（可能润色）。有远端 provider 且 kind 允许时异步润色，失败静默回退规则文本。
 *
 * ⚠️ **T-042 收窄后的契约**：`ctx`（含 `Player`）**不出网** ——
 * 传出去的只有 `view`。`view === null` 时**根本不调用 provider**（没有可发的上下文，
 * 就不该发请求），直接返回规则文本。这条比"空视图也发一次"更严，也更省。
 *
 * tier 门槛改从 `view` 判定（`DialogueView.npc.id`）：npcId 不再经 `ctx` 流通，
 * 免得出现两个入口而其中一个忘了做门槛。
 */
export async function textAsync(
  kind: string,
  ctx: AiTextContext = {},
  view: AgentView | null = null,
  world: WorldState | null = null
): Promise<string> {
  const ruleText = text(kind, ctx);
  if (!isRemoteEnabled() || !remoteProvider) return ruleText;
  /* 没有视图就没有可发的上下文 —— 不发请求（也**不记账**：没有调用就没有成本） */
  if (!view) return ruleText;
  /*
   * 铁律 8 的 tier 门槛：台词视图必须过 `canRemote`。
   *
   * ⚠️ T-049 起 `canRemote` 是 **world-aware** 的（读当前 tier）。这条老路径（只被测试用到）
   * 没有 world 时**一律不发** —— 保守方向是"少润色一次"，而不是"拿着出身的 tier 放行"。
   * 宁可退化成规则文本，也不要在信息不足时按下 AI 的开关。
   */
  if (view.kind === 'npc_dialogue') {
    if (!world || !canRemote(world, view.npc.id)) return ruleText;
  }

  const t0 = Date.now();
  try {
    const refined = await remoteProvider(kind, ruleText, view);
    if (refined && refined.trim()) {
      record(kind, 'remote', refined.length, true, {
        latencyMs: Date.now() - t0,
        ...(view.kind === 'npc_dialogue' ? { npcId: view.npc.id } : {})
      });
      return refined.trim();
    }
    record(kind, 'remote', 0, false, { latencyMs: Date.now() - t0 });
    return ruleText;
  } catch {
    /* 远端失败一律静默回退：AI 挂了不能让玩法中断 */
    record(kind, 'remote', 0, false, { latencyMs: Date.now() - t0 });
    return ruleText;
  }
}
