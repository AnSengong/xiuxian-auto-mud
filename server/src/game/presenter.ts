/**
 * Presentation Polish —— 「规则先落库，AI 异步增强同一条事件」（M5-A / T-041）。
 *
 * ## 它在整条链路里的位置
 *
 * ```
 * 玩家动作 / 世界演化（**同步**，domain，零 IO）
 *   └─ GameEvent[]（规则文本，玩家立刻看得到）
 *        └─ runtime.persistBatch()  ← 事件落库，拿到真实 id
 *             └─ ★ polishBatch()（**带外异步，不 await**）← 本文件
 *                  └─ requestAi(kind='npc_dialogue' | 'event_polish')
 *                       └─ applyPresentation(id, 润色文本)   ← 只 UPDATE 同一行
 * ```
 *
 * ## 三条边界（都对应已拍板的决策，不是本文件自己定的）
 *
 * 1. **绝不新增第二条事件**（D-044 决策三）。润色走 `applyPresentation`，
 *    它只 `UPDATE world_events.polish_text` —— 事件行数在任何时候都不因润色变化。
 * 2. **绝不阻塞**（D-046 决策七）。本文件只被 `void …` 调用；
 *    返回 Promise 但调用方**不 await**，失败一律吞掉 —— AI 挂了不能让玩法中断。
 * 3. **绝不改事实**（铁律 3）。润色只产出文本，且要过 `guardPolishedText`
 *    这一道**结构化**检查（见下）。
 *
 * ## 两条润色线
 *
 * | 线 | 事件来源 | kind | 门槛 |
 * |---|---|---|---|
 * | NPC 对话润色 | `t === 'say'` 且带 `npcId` | `npc_dialogue` | `canRemote(world, npcId)`（**当前** tier ≥ 2，铁律 8） |
 * | 事件叙述润色 | `audience === 'world'` 或 `t === 'epic'` | `event_polish` | 无 NPC，不受 tier 限 |
 *
 * tier0 / tier1 的台词**永不**进入第一条线 —— 与 `npc-action.ts` 不 import `ai.ts`
 * 是同一类结构性保证：这里是显式门槛，可被定向测试钉住。
 *
 * ★ **T-049：tier 判据改读「当前值」（world-aware）**。改之前这里用的是 `staticNpcDef`，
 * 于是动态 NPC 一律不够格、运行时 tier 覆盖一律看不见（D-050 决策七 / D-051 登记过的真实边界）。
 * 现在 world 顺着 `polishBatch → selectPolishTargets → polishKindOf` 一路传下来，
 * 台词视图里的 `npc.tier` 也来自**注册表解析出的当前 tier** ——
 * `identity.tier0` / `staticNpcDef().tier` 从此不再是任何 AI 门槛的依据。
 *
 * ## 为什么"AI 只改措辞"要有一道代码检查
 *
 * 结构化输出（NpcIntent / QuestProposal）有各自的 schema Validator（M5-E / M5-F）。
 * 润色是**自由文本**，没有 schema 可校验 —— 但有一条**可判定**的红线：
 * **润色不得引入原文里没有的数字**。
 * "拒绝透露破庙之事" → "垂下眼帘，只道此事现在不宜多问"（合规）；
 * 若回来的是"他给了你 3 块灵石"，数字 3 在原文里不存在 ⇒ 直接丢弃、保留规则文本。
 *
 * ⚠️ 诚实边界：`guardPolishedText` 只能挡住**带数字**的事实新增
 * （数量、层数、钱数、时刻）。像"送你一本功法"这种没有数字的凭空赠送，
 * **代码挡不住** —— 那要靠对端的 prompt 约束。本条不掩饰，登记在 T-041 的 known_gap。
 */
import { sectRumorMarkerOf } from '../domain/sect-rumor.ts';
import type { GameEvent, WorldState } from '../domain/types.ts';
import { canRemote } from '../domain/ai.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { npcViewOf, type AgentView } from '../domain/ai-view.ts';
import { requestAi, isAiEnabled, aiBudget, type AiKind } from './ai-gateway.ts';
import type { AiAccounting } from './ai-budget.ts';
import { sectTaskVoiceAllowed } from '../domain/sect-task-voice.ts';
import { guardSectTaskVoice } from './sect-task-voice-text.ts';
/* ★ C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描（名单一行 = 一次评审；审核不过 ⇒ 整句回退规则原文） */
import { encounterAiAllowed, ENCOUNTER_AI_SUBTEMPLATE } from '../domain/data/encounter-ai.ts';
import { encounterBriefPrompt, guardEncounterBrief } from './encounter-brief-guard.ts';
/* ★ C2-59b：山下旧识专线的开场台词（名单见 data/reunion-voice.ts；与内容池同源） */
import { reunionVoiceAllowed, REUNION_VOICE_SUBTEMPLATE } from '../domain/data/reunion-voice.ts';
import { guardReunionVoice, reunionVoicePrompt } from './reunion-voice-guard.ts';

/**
 * 单批最多润色几条。
 *
 * 为什么要有上界：一次 `rest`（3 tick）或开局播种可能一口气产出十几条事件，
 * 全发出去就是一个**事件洪水**（成本与对端压力都不可控）。
 * 3 条的取法：一次玩家动作通常只有 1~2 条值得润色（自己的动作 + 一条世界级事实），
 * 留一点余量即可。**宁可少润色，也不要为了"润得更全"把成本打满。**
 */
export const MAX_POLISH_PER_BATCH = 3;

/** 太短的句子不值得润色（"你往北走。"润色不出什么，白花一次调用） */
export const MIN_POLISH_LEN = 12;

/** 一个待润色目标：事件 id + 用途 + 交给 Provider 的**只读视图**（T-042：按 kind 分开） */
export interface PolishTarget {
  id: number;
  kind: AiKind;
  view: AgentView;
  accounting?: AiAccounting;
  /**
   * ★ **T-057：展示线目标**（有它 ⇒ 这条不是 `world_events` 里的行，而是展示通道里的一项）。
   *
   * `id` 在这条支路上**无意义**（展示项没有权威 eventId），回写走 `applyPresentation`
   * （见 `PolishDeps.applyPresentation`）。两条线分开是裁决 2 的直接后果：
   * 展示事件不占号，所以它也就不该有"事件 id"这个回写句柄。
   */
  presentation?: { loc: string; pid: number };
  /**
   * ★ **C2-58b：专用审核**。奇遇白描的基准必须是**规则原文** ——
   * 发给模型的底稿（`encounterBriefPrompt`）里另有字数与"原文："前缀，
   * 拿底稿当基准会把标题判丢、把上限里的数字当成"新增数字"。有它就说明这是奇遇白描。
   */
  polishGuard?: { kind: 'encounter_brief' | 'reunion_voice'; original: string };
}

/** Public facts are shared even when a player caused them. Private/scene epic belongs to its actor. */
function accountingOf(e: GameEvent): AiAccounting {
  /*
   * ★ **C2-59b**：旧识专线的开场台词是 `say` / `scene`（说话人是 NPC，事件天生不带 `actor`），
   * 但它**点名说给这一名玩家听**，按 AnSen 的口径要记**个人**档（每人每现实日 2 次）。
   * 所以 owner 由领域层（`actions/talk.ts`）从玩家对象带进标记 —— 服务端可信，
   * 不是客户端输入；缺它就不按个人档记账（宁可退到 shared，也不冒名扣别人的额度）。
   */
  const owned = e.reunionVoice?.ownerId;
  const personal = (typeof owned === 'string' && owned.length > 0)
    || (e.audience !== 'world' && typeof e.actor === 'string' && e.actor.length > 0);
  const owner = typeof owned === 'string' && owned.length > 0 ? owned : e.actor;
  /* C2-04b / D-265：不再带世界日 —— 预算的日子只由网关的现实日钟给 */
  return {
    scope: personal ? 'personal' : 'shared',
    ...(personal ? { playerId: owner! } : {}),
    ...(e.sectTaskVoice ? { subtemplate: `sect_task_${e.sectTaskVoice.scene}` as const } : {}),
    /* ★ C2-58b：奇遇白描走自己的个人子模板（每人每现实日 2 次；名单见 data/encounter-ai.ts） */
    ...(e.encounterBrief ? { subtemplate: ENCOUNTER_AI_SUBTEMPLATE } : {}),
    /* ★ C2-59b：旧识专线台词同理（名单见 data/reunion-voice.ts） */
    ...(e.reunionVoice ? { subtemplate: REUNION_VOICE_SUBTEMPLATE } : {})
  };
}

/**
 * ★ T-057：一条**展示事件**与它的 pid 的配对（由 `runtime.persistBatch` 产出）。
 *
 * 为什么需要配对而不是只传 pid：`polishKindOf` 的判据吃的是 `GameEvent`
 * （`say` 看 `npcId`、叙述看 `audience`/`t`），而 pid 只回答"回写到哪儿"。
 */
export interface PresentationPolishInput {
  event: GameEvent;
  loc: string;
  pid: number;
}

/** 展示线的回写与调度（`polishBatch` 的第 5 个参数） */
export interface PresentationPolish {
  targets: readonly PresentationPolishInput[];
  /** 写回展示通道里的那一项（`presentation.applyPresentationText`） */
  apply: (pid: number, text: string) => boolean;
}

/**
 * 这条事件该不该润色、用哪个 kind。
 * 返回 null = 不润色（绝大多数事件走这一支）。
 */
export function polishKindOf(e: GameEvent, world: WorldState): AiKind | null {
  if (e.dialogueFinal) return null;
  if (e.sectVoice || sectRumorMarkerOf(e) || e.sectPeerOpening || e.sectPeerRuleReply || e.sectPeerNotice) return null;
  /*
   * ★ **C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描**。
   *
   * 它是 `sys` / `audience:'self'`，本来掉在最后那句 `return null` 上（不润色）。
   * 这里**显式放行**，但只在两件事同时成立时：领域层挂了 `encounterBrief` 标记，且
   * `loc` 在名单里（宗门外 22 处；宗门内 / 镇 / 界 / 秘境入口一律原文）。
   * 选项提示那条事件**不带标记** ⇒ 永远不会被改写（按钮文字仍是规则原文）。
   */
  if (e.encounterBrief) return encounterAiAllowed(e.loc) ? 'event_polish' : null;
  /*
   * ★ **C2-59b：山下旧识专线的开场台词**。它虽然是 `say`，但**不借用 `npc_dialogue`** ——
   * 那条线只看 tier（王掌柜是 tier1，按铁律 8 永远不会被润色），而 AnSen 已把
   * 「这三位 × 专线台词」显式写进 D-CH2-M5-AI-CONTENT-01 的名单（`data/reunion-voice.ts`）。
   * 名单外的旧识**不带标记** ⇒ 落到下面既有的 `say` 判定，行为一个字不改。
   */
  if (e.reunionVoice) return reunionVoiceAllowed(e.reunionVoice.npcId) ? 'event_polish' : null;
  /*
   * `say` 是「**某人开口**」——它的润色语义由**说话者**决定，所以它只走 NPC 台词线：
   * 点了名且那个 NPC 允许走远端（tier ≥ 2）才润色，否则**一律不润色**。
   *
   * ⚠️ 这一条是刻意从叙述线里**摘出来**的（第一版没摘，测试立刻抓到）：
   * 一个 `say` 事件若 audience 恰好是 world，就会掉进叙述线被当成"世界事实"润色 ——
   * 而它其实是一句**台词**。两条线的门槛不同（台词要看 tier，叙述不看），
   * 混在一支里就等于把 tier 门槛绕过去了。
   */
  if (e.t === 'say') {
    if (e.sectTaskVoice) return e.npcId && e.actor && e.audience === 'self' && sectTaskVoiceAllowed(world, e.npcId, e.sectTaskVoice) ? 'sect_task_voice' : null;
    return e.npcId && canRemote(world, e.npcId) ? 'npc_dialogue' : null;
  }
  /* 事件叙述：天下皆知的事（world）或重头戏（epic） */
  if (e.audience === 'world' || e.t === 'epic') {
    /* 闲聊与进出不该被润色（它们是流水，润了只是浪费 + 噪声） */
    if (e.t === 'chat' || e.t === 'join' || e.t === 'leave') return null;
    return 'event_polish';
  }
  return null;
}

/**
 * 从本批事件里挑出待润色目标。**纯函数**：无 IO、不取随机数、可单测。
 *
 * `ids[i]` 是 `events[i]` 落库后的真实 id（由 `appendEventsWithIds` 给出）。
 * id 取不到（越界 / 非法）的目标**直接丢掉** —— 没有 id 就没法写回同一条事件，
 * 而写不回就只能新增一条，那正是被禁止的做法。
 */
export function selectPolishTargets(
  events: readonly GameEvent[],
  ids: readonly number[],
  world: WorldState,
  limit: number = MAX_POLISH_PER_BATCH
): PolishTarget[] {
  const out: PolishTarget[] = [];
  for (let i = 0; i < events.length && out.length < limit; i++) {
    const e = events[i]!;
    const id = ids[i];
    if (!Number.isInteger(id) || (id ?? 0) <= 0) continue;

    const text = (e.text ?? '').trim();
    if (text.length < MIN_POLISH_LEN) continue;

    const kind = polishKindOf(e, world);
    if (!kind) continue;

    /*
     * T-042：视图**按 kind 分开造**，不是塞进一个万能对象。
     * 这里刻意只放这条事件真正需要的东西 ——
     * 玩家的背包 / 任务 / 全量世界状态**一个字段都不给**（用户点名要求）。
     */
    let view: AgentView;
    if (kind === 'sect_task_voice') {
      const def = npcDefOf(world, e.npcId!); if (!def || !e.sectTaskVoice) continue;
      const facts = Object.freeze([...e.sectTaskVoice.facts]);
      view = Object.freeze({ kind, ruleText: JSON.stringify({ task: 'sect_task_voice', scene: e.sectTaskVoice.scene,
        text, facts, instruction: '只改这句职责台词措辞；facts必须原样出现。不得新增数字、人物、物品、奖励或事件；只输出台词正文，最多240字。' }),
        npc: npcViewOf({ key: def.id, name: def.name, tier: def.tier }), protectedFacts: facts });
    } else if (kind === 'npc_dialogue') {
      /* T-049：经注册表解析（world-aware）—— 动态 NPC 与运行时 tier 覆盖都能看到。
         解析不出来（谁都不认识这个 id）就跳过：不润色最省事。 */
      const def = npcDefOf(world, e.npcId!);
      if (!def) continue;
      view = Object.freeze({
        kind, ruleText: text,
        npc: npcViewOf({ key: def.id, name: def.name, tier: def.tier }),
        ...(e.loc !== undefined ? { loc: e.loc } : {})
      });
    } else if (e.encounterBrief) {
      /* ★ C2-58b：底稿 = 规则口径 + 原文整段；审核基准另存 `polishGuard.original`（规则原文） */
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: encounterBriefPrompt(text),
        audience: 'self' as const,
        ...(e.loc !== undefined ? { loc: e.loc } : {})
      });
    } else if (e.reunionVoice) {
      /* ★ C2-59b：同理 —— 台词底稿只带本子模板口径，审核基准是规则台词原文 */
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: reunionVoicePrompt(text),
        audience: 'scene' as const,
        ...(e.loc !== undefined ? { loc: e.loc } : {})
      });
    } else {
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: text,
        audience: e.audience ?? 'world',
        ...(e.loc !== undefined ? { loc: e.loc } : {})
      });
    }

    out.push({
      id: id!, kind, view, accounting: accountingOf(e),
      ...(e.encounterBrief ? { polishGuard: { kind: 'encounter_brief' as const, original: text } } : {}),
      ...(e.reunionVoice ? { polishGuard: { kind: 'reunion_voice' as const, original: text } } : {})
    });
  }
  return out;
}

/**
 * ★ **T-057：展示线的润色目标**。
 *
 * 展示事件没有权威 eventId（裁决 2），所以它**不能**走 `selectPolishTargets`
 * —— 那里要求 `ids[i]` 是正整数。这条函数处理另一半：
 *
 * - 判据与 `selectPolishTargets` **逐条一致**（`polishKindOf` + `MIN_POLISH_LEN`）；
 * - 目标带 `presentation: { loc, pid }`，回写走 `deps.applyPresentation`；
 * - `id` 填 `-1`（哨兵）：展示项没有事件 id，而 `PolishTarget.id` 是必填字段。
 *   它**绝不会**被拿去写库 —— `polishAll` 见 `presentation` 就只走展示回写。
 *
 * 为什么必须有它：现有三类展示事件里，环境白描与走动白描本来就不够格
 * （`polishKindOf` 对 `sys`/`self`、`sys`/`scene` 返回 null），
 * 唯一够格的是因果线那句 `epic` 现场一幕 —— 而用户裁决 3 恰恰把"因果转换的
 * 权威载体"与"这句展示"分了家。若不做这条线，那句展示就**再也不会被润色**，
 * 那是可以避免的功能回退，不是"设计取舍"。
 */
export function selectPresentationPolishTargets(
  inputs: readonly PresentationPolishInput[],
  world: WorldState,
  limit: number = MAX_POLISH_PER_BATCH
): PolishTarget[] {
  const out: PolishTarget[] = [];
  for (const { event: e, loc, pid } of inputs) {
    if (out.length >= limit) break;
    const text = (e.text ?? '').trim();
    if (text.length < MIN_POLISH_LEN) continue;
    const kind = polishKindOf(e, world);
    if (!kind) continue;
    if (kind === 'sect_task_voice') continue; // Requires its stable authoritative rule event id.

    let view: AgentView;
    if (kind === 'npc_dialogue') {
      const def = npcDefOf(world, e.npcId!);
      if (!def) continue;
      view = Object.freeze({
        kind, ruleText: text,
        npc: npcViewOf({ key: def.id, name: def.name, tier: def.tier }),
        loc
      });
    } else if (e.encounterBrief) {
      /* ★ C2-58b：展示线也要用**同一份**底稿与审核（判据不许两处各判一次） */
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: encounterBriefPrompt(text),
        audience: 'self' as const,
        loc
      });
    } else if (e.reunionVoice) {
      /*
       * ★ **C2-59b：旧识专线的开场台词走的就是这一条**（`talk.ts` 推它时带 `presentation: true`
       * ⇒ 它进**展示通道**，不占权威事件号）。这里必须和权威线用同一份底稿与判定 ——
       * 上一版只接了权威线，展示线会漏掉专用口径与审核（浏览器准备阶段抓到的真缺口）。
       */
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: reunionVoicePrompt(text),
        audience: 'scene' as const,
        loc
      });
    } else {
      view = Object.freeze({
        kind: 'event_polish' as const,
        ruleText: text,
        audience: e.audience ?? 'scene',
        loc
      });
    }
    out.push({
      id: -1, kind, view, presentation: { loc, pid }, accounting: accountingOf(e),
      ...(e.encounterBrief ? { polishGuard: { kind: 'encounter_brief' as const, original: text } } : {}),
      ...(e.reunionVoice ? { polishGuard: { kind: 'reunion_voice' as const, original: text } } : {})
    });
  }
  return out;
}

/** 抽出文本里出现的全部数字串（用于"润色不得新增数字"的结构化判据） */
function numbersIn(s: string): Set<string> {
  const out = new Set<string>();
  const m = s.match(/\d+/g);
  if (m) for (const x of m) out.add(x);
  return out;
}

/**
 * 独立项目：语境敏感的中文数量词提取。
 * 硬拦：灵石/修为/气血/灵力/丹药/道具等资源数量、点数、境界层数；
 * 豁免：时间/距离/氛围/修辞量词（如 三息、一缕、十丈、万籁、两道、一炷香、三日、一层薄雾）。
 */
const CN_NUM_SRC = '[零一二两三四五六七八九十百千万亿]+';
const CN_HARD_RESOURCE_RE = new RegExp(
  `(${CN_NUM_SRC})\\s*(?:块|枚|颗|粒|瓶|株|份|袋|盒|灵石|修为|功德|贡献|灵草|丹药?|法宝|银两|铜钱|气血|灵力|法力|法抗|攻伐|防御|伤害|寿元|丹毒|心魔|因果|业力|神魂|神识|精力)`,
  'g'
);
const CN_STAT_POINT_RE = new RegExp(
  `(?:修为|气血|灵力|法力|法抗|攻伐|防御|伤害|寿元|丹毒|心魔|神识|精力|贡献|功德)[^，。；;！？!?\\n]{0,10}?(${CN_NUM_SRC})\\s*点`,
  'g'
);
const CN_LAYER_OR_FRACTION_RE = new RegExp(`(${CN_NUM_SRC})\\s*(层|重|阶|成)`, 'g');
const CULTIVATION_CUE_RE = /(?:境界|修为|炼气|筑基|金丹|元婴|化神|炼虚|合体|大乘|渡劫|突破|破境|功法|层数|丹|法宝)/;
const FRACTION_CUE_RE = /(?:伤害|修为|气血|灵力|法力|法抗|攻伐|防御|成功率|效果|威力|折|价|属性|神识|精力)/;
const CN_GENERIC_ITEM_RE = new RegExp(
  `(${CN_NUM_SRC})\\s*(个|次|名|件|把|柄|张|封|只|头|条|段|步|日|年|岁)\\s*[\\u4e00-\\u9fff]{0,2}(?:法宝|灵草|丹药?|灵石|灵器|符箓?|阵盘|法器|飞剑|长剑|短刀|剑|刀|枪|护甲|道袍)`,
  'g'
);

export function chineseNumbersIn(s: string): Set<string> {
  const out = new Set<string>();
  const add = (x: string) => out.add(x.replace(/\s+/g, ''));
  for (const m of s.matchAll(CN_HARD_RESOURCE_RE)) add(m[0]);
  for (const m of s.matchAll(CN_STAT_POINT_RE)) add(m[0]!.match(new RegExp(`${CN_NUM_SRC}\\s*点`))?.[0] ?? m[0]);
  for (const m of s.matchAll(CN_GENERIC_ITEM_RE)) add(m[0]);
  for (const m of s.matchAll(CN_LAYER_OR_FRACTION_RE)) {
    const unit = m[2]!;
    const idx = m.index ?? 0;
    const context = s.slice(Math.max(0, idx - 10), Math.min(s.length, idx + m[0].length + 10));
    if (unit === '成') {
      if (FRACTION_CUE_RE.test(context)) add(m[0]);
    } else if (CULTIVATION_CUE_RE.test(context)) {
      add(m[0]);
    }
    /* 其它 层/重/阶 无修仙数值语境：视为“一层薄雾/九重云”等修辞，不拦 */
  }
  return out;
}

/** 独立项目：无依据强状态动词（声称获得/斩杀/突破等，但规则事实里没有对应动作）。 */
const STRONG_CLAIM_RE = /(获得|得到|拾取|捡到|摸出|收下|斩杀|击杀|杀死|诛杀|陨落|身死|突破|破境|晋升|升到|拜入|入宗|结为道侣|白给|赠送|赠予)/g;

export type GuardReason =
  | 'empty' | 'too_long' | 'new_number' | 'new_quantity' | 'new_percent' | 'unfounded_claim';
export type GuardResult =
  | { ok: true; text: string }
  | { ok: false; reason: GuardReason; detail?: string };

/** 带命中原因的闸门 D（供日志/冒烟/测试做误杀分析；业务仍用 guardPolishedText）。 */
export function guardPolishedTextReason(ruleText: string, polished: string, facts?: string): GuardResult {
  const p = (polished ?? '').trim();
  if (!p) return { ok: false, reason: 'empty' };
  /* 长度突变也不接受：润色不该把一句话变成一段文（那多半是模型跑偏了） */
  if (p.length > Math.max(80, ruleText.length * 3)) return { ok: false, reason: 'too_long', detail: `len=${p.length}` };

  const factText = facts ?? ruleText;
  const allowed = numbersIn(factText);
  for (const n of numbersIn(p)) {
    if (!allowed.has(n)) return { ok: false, reason: 'new_number', detail: n };
  }
  /* 语境敏感中文数量词：资源/点数/境界层数硬拦；常见时间距离氛围修辞豁免 */
  const allowedCn = chineseNumbersIn(factText);
  for (const n of chineseNumbersIn(p)) {
    if (!allowedCn.has(n)) return { ok: false, reason: 'new_quantity', detail: n };
  }
  /* 百分比同样属于数值承诺 */
  if (/[%％]/.test(p) && !/[%％]/.test(factText)) return { ok: false, reason: 'new_percent' };
  /* 强状态动词必须有已结算事实依据（回退到规则原文） */
  for (const m of p.matchAll(STRONG_CLAIM_RE)) {
    const verb = m[1]!;
    if (!factText.includes(verb)) return { ok: false, reason: 'unfounded_claim', detail: verb };
  }
  return { ok: true, text: p };
}

/**
 * 润色文本是否安全（可以写回展示）。
 * 判据：润色后不得出现事实里没有的数字（ASCII/中文资源数量/百分比），不得无依据声称强状态动作。
 * 不安全的返回 null，调用方保留规则原文。
 */
export function guardPolishedText(ruleText: string, polished: string, facts?: string): string | null {
  const r = guardPolishedTextReason(ruleText, polished, facts);
  return r.ok ? r.text : null;
}

/** 依赖注入：把"发请求"与"写回"分开，测试里两个都可以是假的 */
export interface PolishDeps {
  /** 发一次请求（默认走 Gateway）。失败必须返回 ok:false，不许抛 */
  request?: typeof requestAi;
  /** 写回同一条事件（默认 event-repo.applyPresentation）。返回是否真的写入 */
  apply: (eventId: number, text: string) => boolean;
  /**
   * ★ T-057：写回**展示通道**里的那一项（默认不提供 ⇒ 展示线只润色不落盘）。
   * 判据只有一条：调用方给了它才走展示回写，否则展示目标被**跳过**（不是报错）。
   */
  applyPresentation?: (pid: number, text: string) => boolean;
}

/**
 * 逐个润色目标。**永不抛异常**，返回值只用于日志与测试（业务不看它）。
 *
 * 顺序执行而不是并发：一次玩家动作最多 3 条，串行更能压住瞬时压力，
 * 也免得同一批里几条润色同时回来把对端打满。
 */
export async function polishAll(
  targets: readonly PolishTarget[],
  deps: PolishDeps
): Promise<{ polished: number; applied: number }> {
  const ask = deps.request ?? requestAi;
  let polished = 0;
  let applied = 0;

  for (const t of targets) {
    try {
      const r = await ask({
        kind: t.kind,
        view: t.view,
        ...(t.accounting ? { accounting: t.accounting } : {}),
        /*
         * ★ **2026-09-26：两条润色线一起关思考**（与 Ambient / 支线 / 自由应答同一个 `'off'`）。
         *
         * 实测（本仓探针 `tools/probe-lms-matrix.mts`，本地真模型，每格 5 次；原始输出见
         * `tools/probe-lms-matrix-result.txt`）：
         *
         * | 这条线 | 思考开 p50 | 关思考 p50 | 正文长度 |
         * |---|---|---|---|
         * | 事件叙述 `event_polish` | **6248ms** | **358ms** | 22~29 字（不变） |
         * | NPC 台词 `npc_dialogue` | 243ms | 240ms | 12~16 字（不变） |
         *
         * **事件叙述是唯一"每次都在琢磨"的一条**：输出 400~670 token **全是思考**，最终正文只有
         * 二十几个字 ⇒ 关掉即省 **17 倍**；台词润色本来就不想，关它零代价（两条线共用这一处预算，
         * 所以一起关，而不是只关一条）。
         *
         * ## 为什么不改超时（这才是线上"20s 撞上限"的主因）
         *
         * 让线上失败的**不是单条慢，是并发**：同一批 8 条同时打，思考开 **24.4s**、关掉 **1.1s**
         * （对端一次约并行 4 条，其余排队）。⇒ **加超时只会让玩家多等排队时间，救不回来**；
         * 本条线的 `AI_TIMEOUT_MS` 因此**不动**（20s 对 0.36s 是 50 倍余量）。
         *
         * ## 为什么 cognition 不在其中
         *
         * 实测认知**本来就不思考**（p50 343ms、输出 23 token、5/5 合法 JSON）⇒ 给它关思考**零收益**，
         * 而它是决策类、动它要重新验收输出质量 —— 不加，保持字节级不变。
         *
         * ⚠️ 请求体的变化**恰好一个键**（`AI_REASONING_OFF`，默认 `reasoning_effort=none`），
         * 且只在 Chat Completions 兼容线生效（自家代理契约线一个字节都不加）；
         * 原始响应可证对端真的采纳：`reasoning_tokens` 854 → 0。
         */
        budget: aiBudget('light', undefined, 'off')
      });
      if (!r.ok || !r.text) continue;
      polished++;

      /*
       * ★ C2-58b：奇遇白描用**自己的审核**（基准 = `polishGuard.original` 规则原文；
       * 底稿里另有字数与"原文："前缀，拿它当基准会把标题判丢）。过不了 ⇒ 保留规则原文。
       */
      const safe = t.polishGuard?.kind === 'encounter_brief' ? guardEncounterBrief(t.polishGuard.original, r.text)
        : t.polishGuard?.kind === 'reunion_voice' ? guardReunionVoice(t.polishGuard.original, r.text)
          : t.view.kind === 'sect_task_voice' ? guardSectTaskVoice(t.view.ruleText, r.text, t.view.protectedFacts)
            : guardPolishedText(t.view.ruleText, r.text);
      if (!safe) continue;

      /*
       * ★ T-057：回写分两路 —— 展示项走 `applyPresentation`（内存通道），
       * 权威项走 `apply`（`world_events.polish_text`）。
       * 两条线**绝不互换**：把展示文本写进某条真实事件，等于凭 AI 一句话改了世界事实的表述。
       */
      if (t.presentation) {
        if (deps.applyPresentation && deps.applyPresentation(t.presentation.pid, safe)) applied++;
        continue;
      }
      if (deps.apply(t.id, safe)) applied++;
    } catch {
      /* 单条失败不影响其余 —— 也不影响玩法（调用方本就不 await） */
    }
  }
  return { polished, applied };
}

/**
 * 运行时的入口：本批事件里挑出目标并**带外**润色。
 *
 * ⚠️ 刻意返回 `void` 而不是 Promise：**让"忘了 await"这件事写不出来**。
 * 与 `presence(): void`、`npc-action.ts` 不 import `ai.ts` 是同一招 ——
 * 把纪律做成结构，而不是写成注释提醒。
 */
export function polishBatch(
  world: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[],
  apply: (eventId: number, text: string) => boolean,
  presentation?: PresentationPolish
): void {
  /* AI 关闭时**连任务都不调度**（测试环境走这一支：零副作用、无悬挂 promise） */
  if (!isAiEnabled()) return;

  /*
   * ★ T-057：两类目标**先权威后展示**，且共用同一条 `MAX_POLISH_PER_BATCH` 预算 ——
   * 展示线不能靠"另开一个预算"把单批成本翻倍（D-041 的成本纪律）。
   */
  const targets = selectPolishTargets(events, ids, world);
  const presTargets = presentation
    ? selectPresentationPolishTargets(
        presentation.targets,
        world,
        Math.max(0, MAX_POLISH_PER_BATCH - targets.length)
      )
    : [];
  if (!targets.length && !presTargets.length) return;

  void polishAll([...targets, ...presTargets], {
    apply,
    ...(presentation ? { applyPresentation: presentation.apply } : {})
  }).catch(() => { /* 兜底：绝不让润色浮出水面 */ });
}
