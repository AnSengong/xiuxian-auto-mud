/** Delivered rule sources only. No contest, free-form text or AI capability.
 *
 * 加一种事迹来源：① 这里加一行（期限 / 匿名称呼 / 文案）；② `deeds.ts` 的 `KIND_SPECS` 加一行（存哪个字段、按什么去重）；
 * ③ 来源模块照 `sect-seal-deed-source` / `secret-realm/deed-source` 写「挂证据 + 提交时记账」，并在 `materializeSectDeeds` 加一项。
 */
export interface DeedTypeDef {
  readonly durationWorldDays: number;
  /** 匿名时的称呼 */
  readonly anonymousSubject: string;
  /** 缺省文案 = 称呼 + suffix */
  readonly suffix: string;
  /** 有它就用它（占位 {subject} 称呼或留名 · {realm} 秘境名），不用 suffix */
  readonly template?: string;
  readonly sourceAction?: string;
}
export const DEED_TYPES = Object.freeze({
  regional_tournament_champion: Object.freeze({durationWorldDays:7,anonymousSubject:'一位参会修士',suffix:'在地区试会本档规定对手中全部取胜。'}),
  duty_attendance: Object.freeze({ durationWorldDays: 7, sourceAction: 'sect_duty',
    anonymousSubject: '一位同门', suffix: '做满了本周期勤务，事务执事今儿个夸人了，少见。' }),
  seal_contribution: Object.freeze({ durationWorldDays: 7,
    anonymousSubject: '一位同门', suffix: '合力平息了后山封印，累计出力列在本宗前三。' }),
  /* ★ C2-48a 秘境首通（design-v1：「听说旧矿坑最里头，前儿个叫一个外门的给摸到了。」）：每宗每处秘境只记第一个通关的本宗弟子 */
  realm_first_clear: Object.freeze({ durationWorldDays: 7,
    anonymousSubject: '一个外门弟子', suffix: '', template: '听说{realm}最里头，前儿个叫{subject}给摸到了。' }),
  /* ★ C2-64 小比夺魁（design-v1：「这回小比……赢他的人很面生。」）：每宗每人每届一条（全胜头名才记）；
     匿名称呼里保留「面生」的意味，留名后直接读出名字 */
  arena_champion: Object.freeze({ durationWorldDays: 7,
    anonymousSubject: '一个面生的同门', suffix: '拔了本届小比的头筹。', template: '这回小比，{subject}一路赢到底，拔了头筹。' })
} satisfies Record<string, DeedTypeDef>) as Readonly<Record<'regional_tournament_champion' | 'duty_attendance' | 'seal_contribution' | 'realm_first_clear' | 'arena_champion', DeedTypeDef>>;
export type DeedKind = keyof typeof DEED_TYPES;
