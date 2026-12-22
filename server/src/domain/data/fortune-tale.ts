/**
 * ★ **T-191 / D-210：机缘自述的规则台词** —— 三种机缘 × 三种口吻。
 *
 * AnSen 2026-10-02：「接着做 T-191（机缘自述），要按着人物的性格情况来。」
 * ⇒ 同一桩机缘，爽朗的人逢人就讲、谨慎的人只说半句、其余的人平平说一句。
 * 口吻只由**人格**决定（`toneOf`），不掷骰子；AI 开着时这句是底稿，AI 关着 / 失败时就是答话。
 *
 * 占位：`{loc}` = 撞上机缘的地点名。不写修为数值（只说「身上不一样了」这类体感）。
 */
import type { NpcPersonality } from '../types.ts';

export type FortuneTone = 'open' | 'plain' | 'guarded';

/** 他这一桩机缘、这种口吻，第一人称怎么说 */
export const FORTUNE_TALE_LINES: Readonly<Record<string, Readonly<Record<FortuneTone, string>>>> = {
  herb: {
    open: '"跟你说个稀罕事！前些日子在{loc}的草丛里撞见一株会发光的草，我一嚼就咽了 —— 打那天起，身上就不一样了。"',
    plain: '"前些日子在{loc}吃了一株会发光的草。说不上来，就是觉得身上轻了些。"',
    guarded: '"……{loc}那边的草，别乱吃。我吃过一回。别的，不提了。"'
  },
  stranger: {
    open: '"前几日遇着一位过路的，就说了几句话 —— 你别笑，那几句话我琢磨到现在，越琢磨越通。"',
    plain: '"前些天有个过路的人指点了我几句。人走了，话还在。"',
    guarded: '"有个过路的人跟我说过几句话。说了什么？……你就当我没提。"'
  },
  insight: {
    open: '"那天夜里我忽然就醒了，一直坐到天亮 —— 像是有扇门开了条缝。你说怪不怪？"',
    plain: '"有天夜里睡不着，坐到天亮，像是想通了一件事。"',
    guarded: '"夜里睡不着罢了。……想通了点事，跟你说不清。"'
  }
};

/** 领域层占位白描（AI 路径：唯一的回答随后由 runner 补上） */
export const FORTUNE_TALE_PLACEHOLDER = '（他像是想起了什么，顿了顿。）';

/** 账上最多留几桩机缘（D-198：全世界 ≤3 人 × 每人 ≤2 层 = 6；多留两格兜底） */
export const FORTUNE_TALE_MAX = 8;
/** 每桩机缘记多少位听过的玩家（十人局，留足余量） */
export const FORTUNE_TALE_HEARD_MAX = 64;

const OPEN_TEMPERAMENTS: ReadonlySet<string> = new Set(['warm', 'cheerful']);
const GUARDED_TEMPERAMENTS: ReadonlySet<string> = new Set(['cold', 'sly', 'gloomy', 'haughty']);

/**
 * 人格 → 口吻。**先判守口**（有一样藏得住话的特质就只说半句），再判敞亮，其余平说。
 * 没有人格（理论上不会）⇒ 平说。
 */
export function toneOf(p: NpcPersonality | null): FortuneTone {
  if (!p) return 'plain';
  if (GUARDED_TEMPERAMENTS.has(p.temperament)
    || p.tendencies.includes('secretive')
    || p.traits.includes('taciturn')) return 'guarded';
  if (OPEN_TEMPERAMENTS.has(p.temperament)
    || p.tendencies.includes('talebearer') || p.tendencies.includes('boastful')
    || p.traits.includes('gossipy')) return 'open';
  return 'plain';
}
