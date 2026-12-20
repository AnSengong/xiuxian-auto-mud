/**
 * ★ **T-191 / D-210：机缘自述的上下文** —— 载荷渲染（唯一实现）· 视图 · 回答净化。
 *
 * 载荷只放「讲这件事要用到的」：他是谁、性情 / 说话方式 / 秉性（AnSen：「要按着人物的性格情况来」）、
 * 过往三样（旧行当 / 身世 / 口头禅，T-192）、这桩机缘（种类 / 地点 / 结果 —— 唯一事实）、规则兜底台词。
 * **不放**：知识、记忆、关系、别人的事、世界全量、玩家背包与 token。约 200 token 输入。
 */
import type { FortuneTale, Player, WorldState } from '../domain/types.ts';
import { npcViewOf, playerViewOf, type FortuneTaleView } from '../domain/ai-view.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { personalityOf } from '../domain/npc-identity.ts';
import { pastOf } from '../domain/npc-past.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { SPEECH_STYLE_LABEL, TEMPERAMENT_LABEL, truncateText } from './dialogue-context.ts';
import { guardPolishedText } from './presenter.ts';

/** 回答上限（字）。比闲聊（60）宽一点：这是讲一件事，不是接一句话 */
export const FORTUNE_TALE_MAX_CHARS = 80;

/** 秉性（`TRAIT_POOL` 闭集）的中文叫法 —— 必须覆盖整张表（有断言），表外的值不下发 */
export const TRAIT_LABEL: Readonly<Record<string, string>> = {
  cautious: '谨慎', bold: '胆大', patient: '有耐性', suspicious: '多疑', curious: '好奇',
  stubborn: '固执', diligent: '勤勉', indolent: '懒散', generous: '慷慨', frugal: '惜财',
  honest: '老实', shrewd: '精明', timid: '胆小', proud: '心气高', humble: '谦和',
  gossipy: '嘴碎', taciturn: '寡言', sentimental: '念旧', pragmatic: '务实', reckless: '莽撞',
  superstitious: '信鬼神', chivalrous: '仗义', grudging: '记仇', carefree: '乐天', melancholy: '多愁'
};

/** 机缘种类 → 一句事实描述（与 `npc-fortune.FORTUNE_KINDS` 的 key 一一对应） */
const FORTUNE_KIND_FACT: Readonly<Record<string, string>> = {
  herb: '在野地的草丛里撞见一株生着淡光的草，吃了下去',
  stranger: '遇上一位过路的异人，得了几句指点',
  insight: '夜里忽然坐起身，到天亮都没再躺下，像是想通了什么'
};

/** 载荷（JSON 字符串，键序固定 ⇒ 同输入同字节） */
export function renderFortunePayload(world: WorldState, tale: FortuneTale, ruleReply: string, listener: string): string | null {
  const def = npcDefOf(world, tale.npcId);
  const fact = FORTUNE_KIND_FACT[tale.kind];
  if (!def || !fact) return null;
  const p = personalityOf(world, tale.npcId);
  const past = pastOf(world, tale.npcId);
  const payload: Record<string, unknown> = {
    who: def.name,
    ...(p ? {
      temperament: TEMPERAMENT_LABEL[p.temperament] ?? undefined,
      speech_style: SPEECH_STYLE_LABEL[p.speechStyle] ?? undefined,
      traits: p.traits.map((t) => TRAIT_LABEL[t]).filter((x): x is string => typeof x === 'string')
    } : {}),
    ...(past ? { past: { former: past.former, bio: past.bio, catchphrase: past.catchphrase } } : {}),
    fortune: {
      what: fact,
      place: LOCATIONS[tale.loc]?.name ?? '野地',
      result: tale.realm <= 1 ? '从此身上轻了、气也顺了，像是摸到了修行的门槛' : '修为又往上走了一层'
    },
    listener,
    fallback_reply: ruleReply,
    max_chars: FORTUNE_TALE_MAX_CHARS
  };
  return JSON.stringify(payload);
}

/** 视图（派发那一刻同步构造；异步段一个字节都不读世界） */
export function fortuneTaleViewOf(
  world: WorldState, player: Player, tale: FortuneTale, ruleReply: string
): FortuneTaleView | null {
  const def = npcDefOf(world, tale.npcId);
  const ruleText = renderFortunePayload(world, tale, ruleReply, player.name);
  if (!def || !ruleText) return null;
  return Object.freeze({
    kind: 'npc_fortune_tale' as const,
    ruleText,
    npc: npcViewOf({ key: def.id, name: def.name, tier: def.tier }),
    player: playerViewOf(player),
    loc: tale.loc
  });
}

/**
 * 回答净化：单行、去包裹引号、≤80 字；**不许出现兜底台词里没有的数字**（`guardPolishedText`，
 * 与事件润色同一道闸）。不合格 ⇒ `null`（调用方用规则台词）。
 */
export function sanitizeFortuneTale(raw: unknown, ruleReply: string): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(/\s+/g, ' ').trim().replace(/^["“「『]+|["”」』]+$/g, '').trim();
  if (!s) return null;
  s = truncateText(s, FORTUNE_TALE_MAX_CHARS);
  const guarded = guardPolishedText(ruleReply, s);
  return guarded ? '"' + guarded + '"' : null;
}
