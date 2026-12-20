/**
 * 传闻的**提纯**与开局**播种**（从 `world-tick.ts` 拆出，T-024；T-026 重写）。
 *
 * ## 这个文件在 T-026 做了什么
 *
 * 改之前：`tickRumors` 每 6 个世界刻**无条件** `text('rumor', {})` 凭空生成一条，
 * `seedWorld` 开局再凭空塞 3 条。两条路径都与"世界上发生过什么"无关，
 * 而 PRD §24 明令 **先发生事件，再产生叙事**。
 *
 * 改之后：传闻**只从已经发生的事件里提纯**。一句一句话说清：
 *   1. 原料是**事件**，不是灵感。措辞直接沿用事件原文（AI 若将来参与，也只能改写措辞）。
 *   2. 每条传闻**必须能指回它的 `causeEventId`**；指不回去就**不生成**（宁缺毋滥）。
 *   3. `self` 事件**绝不外传** —— 那是"我自己感知到的"，传出去就是把私事当传闻。
 *   4. 低价值事件不外传（见 `isRumorWorthy` 的分档）。
 *
 * ## 产量为什么明显变少，以及这是不是回归
 *
 * **是正确结果，不是回归。** 产量现在完全由"世界自己产生了多少 world 级事实"决定：
 * 期望约每个世界日 1.5 条（见 `npc-action.ts` 的 `WORLD_FACT_CHANCE`），
 * 外加 tier3 因果线与世界变量的显著变化。传闻的稀有度因此**从原料来**，
 * 而不是从"故意少生成"来 —— 后者只是把一条假规则藏进节流参数里。
 *
 * ## 与落库的边界（这里有一处必须说清的架构事实）
 *
 * 传闻要记的是 `world_events.id`，而**事件在落库之前不知道自己 id**
 * （自增主键，与 `GameEvent.causeIndex` 是同一个约束，见 D-034 决策六）。
 * 所以本模块被切成两半：
 *
 *   · `extractRumors` —— **纯函数**：从一批事件里挑出合格的原料，产出草稿
 *     （`causeIndex` = 批内下标）。无 IO，可单测。
 *   · `addRumors` —— 把草稿写成真传闻：用**本批刚落库拿到的 id 表**把下标翻译成真实 id。
 *
 * 调用点在**运行时**（`game/runtime.ts` 的 `persistBatch`，紧接 `appendEvents` 之后）——
 * 那里是全项目唯一同时握着「事件」和「它们刚拿到的 id」的地方。
 * 代价是：**纯领域（不落库）的世界不产传闻**。这是刻意的取舍，理由不是省事，
 * 而是 PRD §24 那句话的字面含义 —— 事件真正成为事实（落库）之后，才有叙事。
 */
import type { EventKind, GameEvent, Rumor, WorldState } from './types.ts';
/* ★ PERF-P1：传闻是 `world_meta` 的一个标量键（`rumors`），`seeded` 是另一个 ——
   在**真正改它们的那一行**记账，增量落库才不必每次重写全部 meta。 */
import { markMetaChanged } from './persistence-change.ts';

/** 传闻保留条数上限（超出就丢最旧的） */
export const RUMOR_KEEP = 14;

/**
 * 档位过滤：**哪些事件够得上"传闻"**。
 *
 * `self` 不在表里，而且下面还有一道独立的 `audience` 检查 —— 双保险不是冗余：
 * 表是"价值判断"（会随玩法演化），audience 是"隐私边界"（不该随玩法演化）。
 */
const RUMOR_KINDS = new Set<EventKind>(['epic', 'bad', 'good', 'combat', 'unit_died', 'sys', 'chat']);

/**
 * 这条事件配不配变成传闻。
 *
 * 判据**只用结构化字段**（audience / kind / 有没有 `actor`），不匹配文本 ——
 * 与 T-025 的世界变量规则同一条纪律：文案随时会改，拿它当判据，改一次就静默失效。
 */
/**
 * SITUATION-v2：局势类事件（世界演化跨档 / 世界变量叙述 / 势力关系跨档）是「某一片地区发生的、不指向任何具体玩家」的公共事实，
 * 可以成为传闻；传闻读出时仍按玩家能否看到这条事件过滤（`routes/game.ts`），所以只有本地区的人读得到，
 * 不会升级成全服消息。只放行区域 / 邻近投递 + 规则写的 `sys` 句，其他事件的判据一字不动。
 */
function isSituationRumor(e: GameEvent): boolean {
  if (e.t !== 'sys' || e.actor || e.audience === 'self') return false;
  if (e.knowledgeSource !== 'world_evolution' && e.knowledgeSource !== 'world_vars') return false;
  return e.delivery?.kind === 'region' || e.delivery?.kind === 'nearby';
}

export function isRumorWorthy(e: GameEvent): boolean {
  if (isSituationRumor(e)) return true;
  /* 内部行（无地点的旧 world、宗门私账等）没有任何读者，不成传闻。 */
  if (e.delivery?.kind === 'internal') return false;
  /* ① 隐私边界：私人事件绝不外传。没有"我"，就没有"我听说"。 */
  if (e.audience === 'self') return false;
  /* ② 在线状态不是传闻（"某某来了/走了"对世界不是事实） */
  if (e.t === 'join' || e.t === 'leave') return false;
  /* ③ 价值判断 */
  if (!RUMOR_KINDS.has(e.t)) return false;
  /*
   * EVENT-SCOPE-READERS-01（AnSen 2026-11-19 定）：带投递范围的公共事实（全服 / 地区 / 宗门 / 邻近 /
   * 由 world 收窄来的现场）照旧提纯成传闻，与收窄前的 world 级同一判据；谁读得到由读侧
   * `/rumors` 按源事件可见性过滤（同一条 VISIBILITY_WHERE），所以不会因成传闻而越出原投递范围。
   * 带当事人的是某个人的经历，不外传；唯一例外是入宗公报——它本就是只含名字的公开摘要
   * （与 observation.knowledgeOriginOf 对 sect_admission 的口径一致）。
   */
  if (e.delivery) return !e.actor || e.knowledgeSource === 'sect_admission';
  /*
   * ④ world 级：它的定义就是"天下皆知的事"，放行。
   */
  if (e.audience === 'world' || (e.audience === undefined && !e.loc && !e.actor)) return true;
  /*
   * ⑤ scene 级：只有"够重、且不指向某个具体玩家"的才放行。
   *    带 `actor` 的场景事件是**某个人的经历**，把它编成传闻等于替别人传私事。
   *    够重 = epic / combat / unit_died（`sys`、`good` 这些日常与寒暄不外传）。
   *
   *    ⚠️ 现实是：这条通道**目前没有产出**。T-027 的场景事件要么是日常（`sys`），
   *    要么带当事人（tier3 的现场一幕）—— 两条都不合格。
   *    保留它不是"预留接口"，而是**把边界写在代码里**：
   *    有定向测试证明"重的、无当事人的场景事实能变成传闻"，
   *    也证明"日常与私事不会"。将来若让 NPC 在无人处做事留痕，它会立刻有用。
   */
  if (e.actor) return false;
  return e.t === 'epic' || e.t === 'combat' || e.t === 'unit_died';
}

/** 提纯草稿：`causeIndex` 是**批内下标**，落库时才能翻成真实 id */
export interface RumorDraft {
  text: string;
  day: number;
  causeIndex: number;
}

/**
 * 从一批事件里提纯传闻草稿。**纯函数**：不改 `w`、不碰 IO、不取随机数。
 *
 * 去重：与**已有的**传闻文本相同则不再生成（否则同一句"铁匠铺今天没开火"
 * 会在每个世界日叠一条），这也让 `causeEventId` 保持在**最早那次**上。
 */
export function extractRumors(events: readonly GameEvent[], w: WorldState): RumorDraft[] {
  const out: RumorDraft[] = [];
  const seen = new Set(w.rumors.map((r) => r.text));

  for (let i = 0; i < events.length; i++) {
    const e = events[i]!;
    /* ★ T-057 纵深防御：纯展示事件不成传闻 —— 展示不是世界事实，而传闻必须是事实 */
    if (e.presentation === true) continue;
    if (!isRumorWorthy(e)) continue;
    const text = e.text.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);                          /* 同一批里重复的事件也只出一条 */
    out.push({ text, day: w.day, causeIndex: i });
  }
  return out;
}

/**
 * 把草稿写成真传闻 —— **这一步必须拿到本批的 id 表**。
 *
 * `ids[i]` 是 `events[i]` 落库后拿到的真实 id（由 `appendEventsWithIds` 按序给出）。
 * 下标越界 / id 取不到 ⇒ **这条草稿直接丢掉**：宁缺毋滥，
 * 一条指不回源头的传闻比没有传闻更坏（它让"每条传闻都可回查"这句话失效）。
 *
 * 返回真正写进去的条数（与 `drafts.length` 不等就说明有草稿被丢）。
 */
export function addRumors(
  w: WorldState,
  drafts: readonly RumorDraft[],
  ids: readonly number[]
): number {
  let added = 0;
  /* 倒序 unshift ⇒ 列表头是最新的，且没有随机性（顺序即事件顺序） */
  for (let k = drafts.length - 1; k >= 0; k--) {
    const d = drafts[k]!;
    const id = ids[d.causeIndex];
    if (!Number.isInteger(id) || (id ?? 0) <= 0) continue;
    w.rumors.unshift({ day: d.day, text: d.text, causeEventId: id! });
    added++;
  }
  while (w.rumors.length > RUMOR_KEEP) w.rumors.pop();
  if (added > 0) markMetaChanged(w, 'rumors');
  return added;
}

/**
 * 提纯 + 落定的合一入口：**运行时在 `appendEvents` 之后立刻调用**。
 * 分开两个函数是为了让纯规则可单测（`tests/rumor.test.ts` 用的是 `extractRumors`）。
 */
export function deriveRumors(
  w: WorldState,
  events: readonly GameEvent[],
  ids: readonly number[]
): number {
  if (!events.length) return 0;
  return addRumors(w, extractRumors(events, w), ids);
}

/* ================= 开局播种 ================= */

/**
 * 开局的世界级事实 —— **「世界早就在转」的交代，现在是真事件，不再是编的传闻**。
 *
 * 为什么这样改（T-024 拆解时登记、T-026 落地）：
 * 改之前 `seedWorld` 直接往 `w.rumors` 塞 3 条 `text('rumor')`，
 * 于是"传闻"这一层从第一秒起就掺着编造 —— 而 PRD §31「第一分钟体验」
 * 又确实要求世界看起来早就在运转。两者的交点只能是：
 * **先把这几件事作为事件写进世界历史，再由它们提纯出传闻。**
 * 于是玩家读到的是"世界里有这几件事"，而不是"系统编了三句传闻"。
 *
 * 刻意**不取随机数**（静态常量）：开局的随机消耗越少，之后的可复现性越好
 * （对 `tools/parity-check.ts` 这类探针尤其值钱）。
 *
 * 返回开局事件，由调用方（`game/runtime.ts` 的 `bootstrap` / `resetWorld`）
 * 落库并提纯 —— 本函数**不碰 IO**，也**不直接写 `w.rumors`**。
 */
const SEED_FACTS: ReadonlyArray<string> = [
  '南边来的商队前些时日在官道上出了事，人被青衣客救下，货账却没对清。如今走官道的都要结伴。',
  '黑风寨的探子前阵子在镇外露过面，被赵铁山一锤子赶了回去。',
  '有位青衣客在悦来酒肆坐了三日，谁也不理，酒却每晚都温着。'
];

export function seedWorld(w: WorldState): GameEvent[] {
  if (w.seeded) return [];
  w.seeded = true;
  markMetaChanged(w, 'seeded');       /* ★ PERF-P1 */
  /* EVENT-SCOPE-READERS-01（AnSen 2026-11-19 定）：开局事实投到青石镇（镇内地点名单），镇内玩家开局就能读到
     与提纯出的传闻；对 NPC 仍是全员的开局常识（observation.witnessRoleOf 的 world_seed 一支）。 */
  return SEED_FACTS.map((text): GameEvent => ({ t: 'sys', text, audience: 'world', knowledgeSource: 'world_seed', delivery: { kind: 'region', id: 'qingshi_town' } }));
}
