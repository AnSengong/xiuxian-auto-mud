/** NPC-CN-INTENT-01: public Chinese examples only. No story answers or game state. */
export type LegacyIntentId = 'sect_process' | 'case' | 'commission' | 'heal' | 'medicine' | 'sect_task' | 'sect_account';
export type DutyIntentId = 'garden_harvest' | 'garden_work' | 'mine_work' | 'mine_stipend' | 'lecture_intro' | 'lecture_study' | 'canteen_duty';
export type IntentId = LegacyIntentId | DutyIntentId;
export type LegacyProfile = 'admission' | 'merchant' | 'doctor' | 'officer';
export type DutyProfile = 'gardener' | 'miner' | 'lecturer' | 'canteen';
export type Profile = LegacyProfile | DutyProfile;
/** Explicit, rule-only P0 profile; deliberately absent from duty intents and encoder policies. */
export const COMPANION_PROFILE = Object.freeze({ id: 'companion', intent: 'accompany' } as const);
export interface IntentDefinition {
  id: IntentId; label: string; profiles: readonly Profile[];
  patterns: readonly RegExp[]; examples: readonly string[];
}
export const INTENTS: readonly IntentDefinition[] = [
  { id: 'sect_process', label: '入门考核', profiles: ['admission'],
    patterns: [/入山门|入宗|入门|拜入|拜师|收徒|收人|收弟子|当弟子|加入.*宗|报名|报个名|考核|试炼|石傀|领剑|配给|问心|上台|山门|法剑/, /(?:哪|何处|怎么|如何).{0,5}考|剑.{0,4}领|领.{0,4}剑/, /(?:成为|做|当).{0,8}(?:弟子|一员)|(?:接纳|接收|收下).{0,6}(?:我|新人|弟子)|(?:进|投).{0,5}(?:宗门|门派)|修道.{0,8}(?:第一步|怎么|如何)/],
    examples: ['我想拜入山门', '你们还招收弟子吗', '怎样报名参加考核', '试炼接下来该怎么办', '兵器应该去哪里领取', '我怎样才能成为宗门弟子'] },
  { id: 'case', label: '商队旧案', profiles: ['merchant', 'doctor'],
    patterns: [/旧案|商队|劫货|货箱|失货|遇劫|被劫|货账|药箱|封条|枯药|丢.*货|货.*丢|运货.*出事/, /(?:货|运货|镖).{0,12}(?:抢|劫|失踪|下落)|(?:抢|劫).{0,8}货|押镖|镖队/],
    examples: ['运货的人出了什么事', '那批货为什么不见了', '我想打听商队遇袭的事', '药箱里的药怎么坏了'] },
  { id: 'commission', label: '委托与帮忙', profiles: ['merchant'],
    patterns: [/委托|任务|差事|帮忙|搭把手|捎话|托我|交差|回报.*事|替你.*办|有什么.*能做|需要.*帮/, /跑腿|托付|交代.{0,8}事|活(?:儿|计)?.{0,8}(?:干|做|办|领|交)|(?:有|找|接|领).{0,8}活|(?:替你|帮你).{0,8}(?:事|做|办)/],
    examples: ['有没有需要我搭把手的事情', '你托我的事情怎么继续', '我来问问交差的办法', '有什么活可以干'] },
  { id: 'heal', label: '疗伤与买药', profiles: ['doctor'],
    patterns: [/疗伤|治伤|受伤|伤口|伤势|掉血|补血|回血|血.*不够|买药|抓药|看病|求医|治病|看.*伤|伤.*怎么办|伤.*治|快死|救救我/, /医治|(?:身上|浑身|一身).{0,4}伤|气血.{0,5}(?:见底|不足|没|少|低)|(?:挨|被).{0,6}(?:打|揍)|恢复身体/],
    examples: ['我受伤了该如何处理', '能帮我看看伤势吗', '血不多了怎样补回来', '我想买些治伤的药'] },
  { id: 'medicine', label: '药品用途', profiles: ['doctor'],
    patterns: [/疗伤丹|聚气散|药.*(用途|作用|干嘛|干吗|怎么用|怎么吃|有什么用|功效|恢复)|这[个瓶包颗份]*药/, /(?:丹丸|散剂|药粉).{0,16}(?:用|吃|服|效果|帮助|功效|恢复)|^(?:用途|作用|功效)(?:是什么|呢|如何)?$/],
    examples: ['这个药有什么用', '聚气散是用来做什么的', '疗伤丹该怎么使用', '两种药有什么区别'] },
  { id: 'sect_task', label: '宗门差事', profiles: ['officer'],
    patterns: [/任务|差事|交差|交付|勤务|俸禄|建设|干活|找活|做点事|能做什么|帮忙|安顿|腰牌|住处|入门/, /日常.{0,8}(?:入口|任务|差事|哪|领)/, /活(?:儿|计)?.{0,8}(?:干|做|办|领|交)|(?:有|找|接|领).{0,8}活|工作|酬劳|出点力|打.{0,2}下手/],
    examples: ['我想为宗门做点事情', '差事做完了去哪里交', '有什么活可以领', '刚来这里该先办什么'] },
  { id: 'sect_account', label: '贡献与晋升', profiles: ['officer'],
    patterns: [/贡献|晋升|升职|升.*外门|成为.*外门|外门.*条件|外门.*资格|升到.*外门/, /功劳|提阶|提升身份|职阶|外门.{0,8}(?:缺|欠|差)/],
    examples: ['我还差什么才能成为外门弟子', '帮宗门干活攒了多少贡献', '怎样提升我的宗门职阶', '晋升的条件满足了吗'] }
];
/** NPC-LIFE-SEMANTIC-01: separately reviewed consultation vocabulary; no action or reward capability. */
export const DUTY_INTENTS: readonly IntentDefinition[] = [
  { id: 'garden_harvest', label: '药田收成', profiles: ['gardener'],
    patterns: [/^(?:药田|药田收成|收成|领收成|领取收成)[。!！?？]*$/, /(?:药田|药园|收成|这[一]?茬|灵草).{0,12}(?:领|采收|收获|多久|何时|什么时候|几天|周期|额度)/, /(?:领|领取|收取|采收).{0,8}(?:灵草|收成)/],
    examples: ['这一茬草啥时候能领', '药田多久领一次收成', '帮我把收成领了', '本周期的灵草在哪里领取'] },
  { id: 'garden_work', label: '药园照料差事', profiles: ['gardener'],
    patterns: [/照料|浇水|松土|除草|药园差事/, /(?:有|找|接|领|安排).{0,10}(?:活|差事|工作)|(?:活|差事|工作).{0,8}(?:干|做|接|领|交)|帮忙|搭把手|打下手/],
    examples: ['我想来药园搭把手', '照料药苗的活要先找谁接', '药园有没有能做的差事', '浇水做完以后去哪里交差'] },
  { id: 'mine_work', label: '灵矿整理差事', profiles: ['miner'],
    patterns: [/灵矿整理|拣料|整理差事/, /(?:矿里|矿上|矿口|灵矿).{0,12}(?:干活|差事|帮忙|搭把手|工作)/, /(?:有|找|接|领|安排).{0,10}(?:活|差事|工作)|(?:活|差事|工作).{0,8}(?:干|做|接|领|交)|帮忙|搭把手|打下手/],
    examples: ['矿里有没有能搭把手的活', '我想接灵矿整理的差事', '拣料之前要到哪里领差事', '整理完矿石以后怎么交差'] },
  { id: 'mine_stipend', label: '灵脉与俸禄', profiles: ['miner'],
    patterns: [/俸禄|灵脉.{0,8}(?:级|等级|加成|影响|多少)|(?:等级|加成).{0,8}灵脉/],
    examples: ['灵脉等级对俸禄有什么影响', '我想了解矿上的俸禄加成', '今天的俸禄到哪里领', '灵脉现在是几级'] },
  { id: 'lecture_intro', label: '入门课与修炼', profiles: ['lecturer'],
    patterns: [/(?:第一堂|第一节|入门|安顿).{0,8}(?:课|修习|学习|教|上)|(?:课|修习).{0,8}(?:怎么上|如何上|第一步)|修炼|冲关|破境|感悟|心魔|经络/],
    examples: ['刚上山第一堂课怎么上', '我来正式上入门课', '修炼和冲关有什么不同', '想请教破境前应注意什么'] },
  { id: 'lecture_study', label: '功法与讲义', profiles: ['lecturer'],
    patterns: [/功法|讲义|研习|授艺|学本事|学招式|学法术|学习法术/],
    examples: ['怎样领取基础功法的讲义', '想跟你学点本事需要什么条件', '研习功法要去哪里缴费', '领了讲义以后怎样参悟'] },
  { id: 'canteen_duty', label: '膳堂与用饭', profiles: ['canteen'],
    patterns: [/膳堂|吃饭|用饭|开饭|饭菜|领饭|发饭|饭食|掌勺|做饭|要吃的|肚子饿|饿了|给.{0,6}(?:饭|吃的)/],
    examples: ['这里是用饭的地方吗', '我饿了想要点吃的', '能不能给我领一份饭', '膳堂有没有领取饭食的入口'] },
];
export const ALL_INTENTS: readonly IntentDefinition[] = Object.freeze([...INTENTS, ...DUTY_INTENTS]);
export const INTENT_POLICY = Object.freeze({ contextMs: 5 * 60_000, contextTicks: 12, maxChars: 240,
  semanticThreshold: 0.86, semanticMargin: 0.06 });
/** Frozen calibration candidate; explicit test-server trial authorized in DEPLOY-SEMANTIC-V0217.
 * Quality gate remains failed (one known rule false acceptance); not a new pass criterion. */
export const SEMANTIC_PROFILE_POLICY = Object.freeze({
  admission: Object.freeze({ threshold: 0.95, margin: 0.16 }),
  merchant: Object.freeze({ threshold: 0.52, margin: 0.08 }),
  doctor: Object.freeze({ threshold: 0.53, margin: 0.10 }),
  officer: Object.freeze({ threshold: 0.57, margin: 0.10 }),
} satisfies Record<LegacyProfile, { threshold: number; margin: number }>);
/** New duties use the original conservative default; existing calibration is unchanged. */
export const DUTY_PROFILE_POLICY = Object.freeze(Object.fromEntries(
  (['gardener', 'miner', 'lecturer', 'canteen'] as const).map(profile => [profile,
    Object.freeze({ threshold: INTENT_POLICY.semanticThreshold, margin: INTENT_POLICY.semanticMargin })])
) as Record<DutyProfile, Readonly<{ threshold: number; margin: number }>>);
export function semanticPolicyFor(profile: Profile): Readonly<{ threshold: number; margin: number }> {
  return profile in SEMANTIC_PROFILE_POLICY
    ? SEMANTIC_PROFILE_POLICY[profile as LegacyProfile] : DUTY_PROFILE_POLICY[profile as DutyProfile];
}
/** Phrase families, scoped by the NPC's existing role. No story facts or action commands. */
export const CHINESE_EXPRESSIONS: Readonly<Record<IntentId, readonly RegExp[]>> = {
  sect_process: [/(?:想|愿|求).{0,16}(?:学艺|修行|修道|师承)/, /(?:想|愿).{0,8}(?:在这|跟你).{0,6}学本事/, /跟着.{0,8}(?:宗里|宗门|贵派).{0,6}学/,
    /学本事.{0,16}(?:开始|第一步)|弟子衣服.{0,12}(?:哪|怎么|如何)/,
    /报(?:上|个)?名|试炼.{0,8}剑|石头傀儡.{0,8}(?:挑战|打|考)/,
    /(?:愿|想|求).{0,10}(?:修习|求学|一份子)|求学|投奔|进宗|不考了/],
  case: [/(?:路上|途中).{0,8}丢.{0,8}(?:东西|物品)|货.{0,8}(?:没了|失踪|丢失)/,
    /送货.{0,8}(?:没回来|失联)|生意.{0,6}(?:岔子|变故)|截走.{0,6}箱/,
    /运货途中.{0,8}(?:发生|怎么|什么)/,
    /(?:运货|运输|药材运输|运送药材|送货).{0,14}(?:音信|消息|出事|失踪|变故|案)|(?:损失|失踪|丢失).{0,5}货|货.{0,8}没的/],
  commission: [/(?:替你|帮你).{0,6}分担|事情.{0,8}托给我|需要.{0,6}带给.{0,6}话/,
    /(?:替你|帮你).{0,12}(?:走一趟|跑一趟|解决|办事)|代办|差遣|吩咐.{0,10}(?:事|办)|复命/],
  heal: [/没血|血条.{0,6}(?:剩|少|低)|伤得.{0,6}(?:重|不轻)|开药|包药/,
    /受(?:了|过)?伤|(?:身上|身体|胳膊|腿).{0,5}疼|补气血|血量.{0,5}(?:低|少|不够)|拱伤|求个医|伤.{0,8}(?:处理|医治)|不治了/],
  medicine: [/药.{0,8}(?:区别|差别)|这(?:两|几)(?:种|包|瓶|颗|份)药|(?:它|这个|那包|这瓶)的(?:用途|作用|功效)/],
  sect_task: [/效劳|(?:宗里|宗门).{0,8}尽一份力|轮到我.{0,5}做.{0,5}(?:事|什么)/,
    /(?:宗门|大家).{0,10}(?:出力|杂事)|差遣|复命|活.{0,6}(?:跑完|做完)|分配活/],
  sect_account: [/记名弟子.{0,8}(?:升|提高)|外门.{0,6}门槛|身份.{0,10}提升|升阶/],
  garden_harvest: [/(?:这|那)(?:一)?茬.{0,6}草.{0,8}(?:时候|何时|领|收)/],
  garden_work: [/(?:替你|帮你).{0,8}(?:照看|照料|浇|松土|分担)|照料差事/],
  mine_work: [/(?:替你|帮你).{0,8}(?:搬|拣|分担)|整理.{0,6}(?:矿石|矿料)|(?:矿石|矿料)整理/,
    /(?:矿石|矿料).{0,12}(?:分拣|拣选|挑出|挑拣|筛选|筛出|筛掉|分选)/,
    /(?:分拣|拣选|挑拣|筛选|筛出|筛掉|分选).{0,8}(?:矿石|矿料)/],
  mine_stipend: [/灵脉.{0,12}(?:酬劳|工钱|加成)|(?:领|领取).{0,8}俸禄/],
  lecture_intro: [/(?:初来|刚来|刚上山).{0,12}(?:第一堂|第一节|上课)|入门课/,
    /(?:不|别)上课/,
    /(?:想|要|来|准备|打算|先|请教|问|怎么|如何).{0,6}上课|上课.{0,8}(?:流程|条件|入口|要求|怎么|如何|哪)/],
  lecture_study: [/(?:跟你|向你).{0,8}学.{0,6}(?:本事|功夫|法术)|讲义.{0,10}(?:参悟|缴费|领取)/],
  canteen_duty: [/(?:早饭|午饭|晚饭).{0,8}(?:领|吃|有|哪)|(?:想|要|能).{0,6}吃点/],
};
export function intentsFor(profile: Profile): readonly IntentDefinition[] { return ALL_INTENTS.filter(i => i.profiles.includes(profile)); }
