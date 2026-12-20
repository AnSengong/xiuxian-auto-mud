/**
 * ★ **SOC · 社会场景对白的上下文与确定性上界**（T-157）。
 *
 * ## 它与 `ambient-context.ts` / `dialogue-context.ts` 的关系（**只复用，不改动**）
 *
 * 底层纯函数一律复用（`truncateText` / `voiceOf` / `knownItemOf` / `relevantKnownFor`）——
 * 两条对话链路**一行都不用改**，而"有界"是同一个实现保证的。
 * 本文件只多两样东西：
 *   ① **两位** NPC 的身份 / 口吻 / 知识（各 ≤1 条）；
 *   ② **`lines` 形状的净化**（speaker 必须在场者里、2~4 句、每句 ≤ `SOCIAL_SCENE_LINE_MAX_CHARS`）。
 *
 * ## 四条上界（全部只写在这里一处）
 *
 * | 常量 | 值 | 管什么 |
 * |---|---|---|
 * | `SOCIAL_SCENE_MIN_LINES` / `SOCIAL_SCENE_MAX_LINES` | 2 / 4 | 这段戏几句（**用户口径 2~4 句**） |
 * | `SOCIAL_SCENE_LINE_MAX_CHARS` | 60 | 每句字符上限（写入时就截断） |
 * | `SOCIAL_SCENE_MAX_KNOWN_FACTS` | 1 | **每位在场者**能带进 prompt 的知识条数 |
 * | `SOCIAL_SCENE_FACT_MAX_CHARS` | 80 | 每条知识 / 事实的字符上限 |
 *
 * 最坏情况字节数可算：事实 80 + 两人 × (身份 ~40 + 知识 80 + 兜底 3 句 × 60) ≈ 700 字符
 * ⇒ 中文按 UTF-8 最多 3 字节 ≈ 2.1 KB（上限取 4 KB，留足键名与转义的余量）。
 *
 * ## 三条纪律
 *
 * 1. **AI 只能改"怎么说"，不能改"发生了什么"**：唯一事实来源是 `fact`（来源事件原文），
 *    system 指令与净化函数两侧都把它写死。
 * 2. **查看者是看戏的玩家**（`viewerId`）：知识只经唯一读口 `knowledgeVisibleTo`，
 *    "别人的事迹"一个字都进不来（T-092 的隐私口径）。
 * 3. **绝不写世界**：本模块只**读**世界（同步装配视图），异步段一个字节都不读。
 */
import type { Player, SocialScene, SocialSceneTrigger, WorldState } from '../domain/types.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { sceneScriptOf } from '../domain/social-scene.ts';
import { dutyOf } from '../domain/social.ts';
import { playerViewOf, npcViewOf } from '../domain/ai-view.ts';
import type { SocialSceneView } from '../domain/ai-view.ts';
import { knowledgeVisibleTo } from '../domain/facts.ts';
import { selectRelevantKnowledge, knownItemOf, truncateText, voiceOf } from './dialogue-context.ts';

/* ============================================================================
 * 一、上界（唯一处）
 * ========================================================================== */

export const SOCIAL_SCENE_MIN_LINES = 2;
export const SOCIAL_SCENE_MAX_LINES = 4;
export const SOCIAL_SCENE_LINE_MAX_CHARS = 60;
export const SOCIAL_SCENE_MAX_KNOWN_FACTS = 1;
export const SOCIAL_SCENE_FACT_MAX_CHARS = 80;
/** 载荷字节上限（`Buffer.byteLength`；上面那些上界共同保证远小于它） */
export const SOCIAL_SCENE_PAYLOAD_MAX_BYTES = 4096;

/* ============================================================================
 * 二、纯函数：净化（AI 输出 → 可上屏的几句）
 * ========================================================================== */

/** 一句可上屏的话 */
export interface SceneLine {
  speaker: string;
  text: string;
}

/** 逐项校验一次 AI 输出（**坏项丢弃**，不是整段作废）；返回 null ⇒ 调用方用规则兜底 */
export function asSceneLines(raw: unknown, allowedSpeakers: readonly string[]): SceneLine[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const arr = (raw as { lines?: unknown }).lines;
  if (!Array.isArray(arr)) return null;
  const allowed = new Set(allowedSpeakers);
  const out: SceneLine[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const o = item as Record<string, unknown>;
    const speaker = o['speaker'];
    const text = o['text'];
    if (typeof speaker !== 'string' || !allowed.has(speaker)) continue;     /* 不许第三人开口 */
    if (typeof text !== 'string') continue;
    const body = truncateText(text.replace(/\s+/g, ' ').trim(), SOCIAL_SCENE_LINE_MAX_CHARS);
    if (!body) continue;
    const last = out[out.length - 1];
    if (last && last.speaker === speaker && last.text === body) continue;    /* 连说同一句 ⇒ 去掉 */
    out.push({ speaker, text: body });
    if (out.length >= SOCIAL_SCENE_MAX_LINES) break;
  }
  if (out.length < SOCIAL_SCENE_MIN_LINES) return null;
  /* 至少**两位**都开过口 —— 否则那不是"两个人之间"，是独白（用户口径：NPC↔NPC） */
  if (new Set(out.map((l) => l.speaker)).size < 2) return null;
  return out;
}

/**
 * 把对端输出收敛成"这段戏能上屏的几句"（`json` 优先、否则把 `text` 当 JSON 解析）。
 *
 * 与 `ambient-context.sanitizeAmbientReply` 同一条纪律：**任何一步不成立 ⇒ 规则兜底**，
 * 绝不半吞半吐（半段 AI + 半段规则读起来像两个人在抢话）。
 */
export function sanitizeSceneLines(raw: unknown, allowedSpeakers: readonly string[]): SceneLine[] | null {
  return asSceneLines(raw, allowedSpeakers);
}

/* ============================================================================
 * 三、载荷渲染（**唯一实现**；加字段必须来这里加）
 * ========================================================================== */

export interface SceneActorView {
  name: string;
  duty: string;
  voice: Record<string, string>;
}

export interface SocialScenePayloadInput {
  at: string;
  trigger: SocialSceneTrigger;
  fact: string;
  actors: readonly SceneActorView[];
  /** 每位在场者**能被听到**的知识（≤ `SOCIAL_SCENE_MAX_KNOWN_FACTS` 条） */
  known: Array<{ speaker: string; items: Array<Record<string, string>> }>;
  /** 规则兜底台词（AI 失败 / 超时 / 形状不合时，玩家看到的就是它） */
  fallbackLines: readonly SceneLine[];
}

/**
 * 把白名单字段确定性装配成**一段 JSON 文本**（作为 `ruleText` 交给传输层）。
 *
 * ⚠️ 键名就是与对端的约定，**加字段必须显式来这里加**。
 * ⚠️ **绝不含**：`WorldState` 任何字段、别人的知识 / 记忆 / 关系、玩家的背包 / 灵石 / token。
 */
export function renderSocialScenePayload(f: SocialScenePayloadInput): string {
  return JSON.stringify({
    task: 'social_scene',
    at: f.at,
    trigger: f.trigger,
    fact: truncateText(f.fact, SOCIAL_SCENE_FACT_MAX_CHARS),
    speakers: f.actors.map((a) => a.name),
    who: f.actors.map((a) => ({ name: a.name, duty: truncateText(a.duty, 12), voice: a.voice })),
    known: f.known.map((k) => ({ speaker: k.speaker, items: k.items })),
    min_lines: SOCIAL_SCENE_MIN_LINES,
    max_lines: SOCIAL_SCENE_MAX_LINES,
    max_chars: SOCIAL_SCENE_LINE_MAX_CHARS,
    fallback_lines: f.fallbackLines.map((l) => ({ speaker: l.speaker, text: l.text })),
    rules: '只说 fact 里的事；speaker 只能取自 speakers；每句短；不新增数字 / 物品 / 地点 / 人物；at是交谈所在地，fact中的地点是事发地，不得混用或省略事发地；转述消息，不冒充亲眼目击'
  });
}

/** 载荷的 UTF-8 字节数（诊断 / 断言用；纯函数） */
export function scenePayloadBytesOf(payload: string): number {
  return Buffer.byteLength(payload, 'utf8');
}

/* ============================================================================
 * 四、视图装配（**同步**在派发那一刻完成 —— 异步段不读世界）
 * ========================================================================== */

export interface SocialSceneContextInput {
  scene: SocialScene;
  /** 看戏的玩家（知识读口的查看者；只给"任何人都能听"的和"他自己的事迹"） */
  playerId: string;
  playerName: string;
}

/**
 * ★ 把一场社会场景装配成只读视图（**同步、纯读世界**）。
 *
 * 返回 `null` ⇒ **不发请求**（场景不在世 / 在场者解析不出来）——
 * "没有上下文就不该有一次调用"，也**不记账**（调用没有发生）。
 */
export function socialSceneViewOf(
  world: WorldState,
  player: Player,
  input: SocialSceneContextInput
): SocialSceneView | null {
  const scene = input.scene;
  if (!scene.loc) return null;
  const actors: SceneActorView[] = [];
  const names: string[] = [];
  for (const id of scene.actors) {
    const def = npcDefOf(world, id);
    if (!def) return null;
    names.push(def.name);
    actors.push({
      name: def.name,
      duty: dutyOf(world, id).duty,
      voice: { ...voiceOf(world, id) as unknown as Record<string, string> }
    });
  }
  if (actors.length < 2) return null;

  /* 每位在场者的知识：**先权限（knowledgeVisibleTo）→ 再按这件事挑 → 最后截断** */
  const known: Array<{ speaker: string; items: Array<Record<string, string>> }> = [];
  for (const id of scene.actors) {
    const pick = selectRelevantKnowledge(
      knowledgeVisibleTo(world, id, input.playerId),
      scene.factText,
      {
        loc: scene.loc,
        /* 这场戏里没有"多透露"的决策：只挑与这件事相关的，没有就不带 */
        reveal: false,
        limit: SOCIAL_SCENE_MAX_KNOWN_FACTS,
        speakerId: id
      }
    );
    const items = pick.known.map((k) => knownItemOf(k, SOCIAL_SCENE_FACT_MAX_CHARS) as unknown as Record<string, string>);
    known.push({ speaker: npcDefOf(world, id)?.name ?? id, items });
  }

  const script = sceneScriptOf(world, scene);
  const ruleText = renderSocialScenePayload({
    at: scene.loc,
    trigger: scene.trigger,
    fact: scene.factText,
    actors,
    known,
    fallbackLines: script.lines
  });

  return Object.freeze({
    kind: 'social_scene' as const,
    ruleText,
    npc: npcViewOf({ key: scene.actors[0]!, name: names[0]!, tier: npcDefOf(world, scene.actors[0]!)?.tier ?? 0 }),
    player: playerViewOf(player),
    loc: scene.loc
  });
}
