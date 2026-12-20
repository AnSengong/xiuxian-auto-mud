import { ALL_INTENTS, INTENT_POLICY, CHINESE_EXPRESSIONS, intentsFor, type IntentId, type Profile } from './catalog.ts';
import { chineseClauses, nonDutyClause, historicalDutyClause, negativeClause, uncertainNegative, ellipticalQuestion } from './clauses.ts';

export type Recognition =
  | { kind: 'match'; intent: IntentId; source: 'rule' | 'context' | 'semantic'; medicine?: '疗伤丹' | '聚气散' }
  | { kind: 'clarify'; choices: IntentId[]; medicine?: '疗伤丹' | '聚气散' }
  | { kind: 'decline' } | { kind: 'none'; blockSemantic?: boolean; wrongDuty?: boolean };
export interface ShortContext { intent?: IntentId; choices?: IntentId[]; medicine?: '疗伤丹' | '聚气散' }
export interface SemanticScore { intent: IntentId; score: number }
export function normalizeChinese(text: string): string {
  const variants: Record<string,string> = {氣:'气',藥:'药',門:'门',麼:'么',師:'师',傷:'伤',問:'问',領:'领',劍:'剑',貢:'贡',獻:'献',務:'务',學:'学',晉:'晋',後:'后',個:'个',嗎:'吗',裡:'里',處:'处',這:'这',幫:'帮'};
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/[氣藥門麼師傷問領劍貢獻務學晉後個嗎裡處這幫]/g,c=>variants[c]!).replace(/咋/g, '怎么').replace(/考合/g, '考核')
    .replace(/败师/g,'拜师').replace(/试练/g,'试炼').replace(/冶伤/g,'治伤')
    .replace(/报明/g,'报名').replace(/考和/g,'考核').replace(/青纹发剑/g,'青纹法剑');
}
/** A distant reminiscence can be followed by a current request without punctuation. */
function dutyClauses(text: string): string[] {
  return chineseClauses(text).flatMap(part => /以前|从前|当年|年轻时|小时候|早年|往年|那年|那时候|那会儿/.test(part)
    ? part.split(/(?=(?:现在|如今|今年|今天|这次)(?:我|想|要|该|能|可以|请|问|怎么|如何))/).filter(Boolean) : [part]);
}
/** Explicit language/appearance/feeling topics must not become duty requests via a keyword or encoder. */
export function isNonDutyChinese(text: string): boolean {
  const parts=dutyClauses(normalizeChinese(text));
  // A later word-meaning question can refer to a noun in a preceding reported phrase.
  if(parts.some(p=>/(?:这个词|这个说法|这两个字).{0,8}(?:由来|字源|读音|字义|笔画|怎么写|怎么读)/.test(p))
    &&!parts.filter(p=>!nonDutyClause(p)&&!/(?:这个词|这个说法|这两个字)/.test(p))
      .some(p=>/(?:我想|我要|我来|请|怎么|如何|哪里|哪儿|能否|可否|能不能|条件|要求|流程|步骤)/.test(p)
        &&ALL_INTENTS.some(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(r=>r.test(p)))))
    return true;
  return parts.some(p=>nonDutyClause(p)||newDutyNonActionClause(p))&&!parts.filter(p=>!nonDutyClause(p)&&!newDutyNonActionClause(p)&&!negativeClause(p))
    .some(p=>ALL_INTENTS.some(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(r=>r.test(p))));
}
/** A noun in a memory, poem or word question does not request its present-day service. */
function newDutyNonActionClause(text: string): boolean {
  return /这句话|这句台词|这段话|诗里|诗中|小说里|假如|假设/.test(text)
    || /(?:药田|药园|收成|照料|灵矿|矿石|矿料|分拣|灵脉|俸禄|入门课|上课|功法|讲义|研习|膳堂|饭菜|掌勺).{0,12}(?:这个词|一词|二字|两个字|读音|字义|笔画|怎么读|怎么念|怎么写|什么意思|颜色|花纹|好看|写诗|诗句)/.test(text)
    || /(?:写|编|念).{0,6}(?:首诗|诗句|诗词)/.test(text)
    || historicalDutyClause(text)
    || /(?:照料|浇水|松土|除草|拣料|整理|分拣|拣选|挑拣|挑出|筛选|筛出|筛掉|分选|上课|教书|膳堂|饭菜|掌勺|做饭).{0,12}(?:累|辛苦|喜欢|爱好|心情|味道|香不香|好吃|难吃)/.test(text)
    || /(?:喜欢|讨厌|爱好).{0,8}(?:浇水|松土|分拣|拣选|挑拣|挑出|筛选|筛出|筛掉|分选|教书|掌勺|做饭)/.test(text);
}
export function isFollowUp(text: string): boolean {
  const t=normalizeChinese(text);
  if(ellipticalQuestion(t))return true;
  if(t.length>40)return false;
  if(/^(?:那|所以|这个|能把|明白了[,，]?|我|请|麻烦)*(?:(?:接着|接下来)(?:该)?(?:干嘛|干啥|办啥)|先去(?:哪|哪里|哪儿)(?:一个)?地方|(?:要|该)?找谁(?:办|办理)(?:才行)?|下一步再(?:讲|说)一遍|然后(?:该)?找哪位|要多少|在哪儿(?:拿|领)|哪个才是我要找的|上回说的那个怎么弄)(?:呀|啊|呢|吧|不|吗|么|[。!?！？])*$/u.test(t))return true;
  return /^(?:那么|那|好的|好|所以|请问|请|麻烦|再|能不能|能|可以|告诉我|说一下|我|该|要)*(?:然后呢|接下来(?:该)?(?:呢|怎么办)|下一步(?:该)?(?:呢|去哪里|去哪|做什么|怎么办)?|然后怎么办|去哪|去哪里|在哪|在哪里|在哪领(?:取)?|哪里领(?:取)?|找谁|找哪个人|他在哪|她在哪|怎么做|怎么办|怎么弄|什么意思|说清楚点|这个呢|那个呢)(?:办理|呢|啊|呀|吧|吗|么|？|\?|。|!|！)*$/.test(t);
}
export function isQuestion(text: string): boolean { return /[?？]|怎么|如何|哪|谁|什么|多少|能否|可否|可愿|能不能|吗|么|咋|请教|打听|想了解|问问/.test(normalizeChinese(text)); }
export function recognizeChinese(text: string, profile: Profile, context?: ShortContext): Recognition {
  if (!text.trim()) return { kind: 'none' };
  if (Array.from(text).length > INTENT_POLICY.maxChars) return { kind: 'clarify', choices: [] };
  const t = normalizeChinese(text);
  const definitions = intentsFor(profile);
  const choices = definitions.map(d => d.id);
  const newDuty = profile === 'gardener' || profile === 'miner' || profile === 'lecturer' || profile === 'canteen';
  const explicitRefusal = (part: string) => /不要因为|别当/.test(part) && negativeClause(part) && !historicalDutyClause(part)
    && definitions.some(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(r=>r.test(part)));
  if(isNonDutyChinese(t)&&!dutyClauses(t).some(explicitRefusal))return {kind:'none',blockSemantic:true};
  const nonAction = (part: string) => (nonDutyClause(part) || newDutyNonActionClause(part)) && !explicitRefusal(part);
  const isNegative = (part: string) => negativeClause(part) || (newDuty
    && /不(?:照料|浇水|松土|除草|拣料|整理|分拣|拣选|挑拣|挑出|筛选|筛出|筛掉|分选|上课|修习|研习|学|吃饭|用饭)/.test(part.replace(/能不能|要不要|可不可以|需不需要/g, '')));
  const matches=(part:string)=>definitions.filter(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(pattern=>pattern.test(part))).map(d=>d.id);
  const parts=dutyClauses(t);
  const uncertain=parts.filter(p=>!nonAction(p)&&uncertainNegative(p)).flatMap(matches);
  if(uncertain.length)return {kind:'clarify',choices:[...new Set(uncertain)]};
  if (/^(再见|告辞|先走了|谢谢|多谢)[了啊呀!！。]*$/.test(t)) return { kind: 'none' };
  const ordinal = /^(?:第)?([一二三123])(?:个|项|件)?[。！!]?$/u.exec(t);
  if (ordinal && context?.choices) {
    const n = '一二三'.indexOf(ordinal[1]!) >= 0 ? '一二三'.indexOf(ordinal[1]!) : Number(ordinal[1]) - 1;
    const intent = context.choices[n];
    return intent && choices.includes(intent)
      ? { kind: 'match', intent, source: 'context', medicine: intent === 'medicine' ? context.medicine : undefined }
      : { kind: 'clarify', choices: context.choices, medicine: context.medicine };
  }
  const clauses=parts.filter(p=>!nonAction(p)).map(text=>({text,negative:isNegative(text),hits:matches(text),suppressed:false}));
  // A subjectless "先不办" belongs to the preceding subject, not the whole utterance.
  for(let i=1;i<clauses.length;i++){
    const clause=clauses[i]!,previous=clauses[i-1]!;
    const named=ALL_INTENTS.some(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(r=>r.test(clause.text)));
    if(clause.negative&&!named&&previous.hits.length){clause.hits=previous.hits;previous.suppressed=true;}
    if(clause.negative&&clause.hits.length){
      for(const prior of clauses.slice(0,i)){
        if(prior.negative||/问|了解|知道|哪|怎么|如何|什么|多少|条件|要求|流程|步骤|功效|用途|作用/.test(prior.text))continue;
        const kept=prior.hits.filter(id=>!clause.hits.includes(id));
        if(prior.hits.length&&!kept.length)prior.suppressed=true;
        prior.hits=kept;
      }
    }
  }
  const declined=clauses.filter(c=>c.negative),activeClauses=clauses.filter(c=>!c.negative&&!c.suppressed);
  const active=activeClauses.map(c=>c.text).join('，');
  let hits=[...new Set(activeClauses.flatMap(c=>c.hits))];
  // Only the scoped expression families bridge clauses; rejected clauses stay excluded.
  hits=[...new Set([...hits,...definitions.filter(d=>CHINESE_EXPRESSIONS[d.id].some(p=>p.test(active))).map(d=>d.id)])];
  // Refusing an action is compatible with asking about that action's conditions.
  if(!hits.length&&/(?:想知道|问|了解).{0,12}(?:条件|要求|办法|步骤|流程|位置|用途)/.test(active)
    &&!ALL_INTENTS.some(d=>[...d.patterns,...CHINESE_EXPRESSIONS[d.id]].some(p=>p.test(active)))){
    hits=[...new Set(declined.flatMap(c=>c.hits))];
  }
  if(!hits.length&&!declined.length&&isFollowUp(active||t))return context?.intent&&choices.includes(context.intent)
    ?{kind:'match',intent:context.intent,source:'context',medicine:context.medicine}:{kind:'clarify',choices};
  if(!hits.length&&declined.length){
    if(declined.some(c=>c.hits.length||/报名|买药|领剑|交差|办理|入宗|拜师/.test(c.text)))return {kind:'decline'};
    return {kind:'none',blockSemantic:true};
  }
  // A confident label for another profession cannot be rescued into this NPC's duties.
  if (!hits.length && ALL_INTENTS.some(d => !d.profiles.includes(profile)
    && [...d.patterns, ...CHINESE_EXPRESSIONS[d.id]].some(pattern => pattern.test(active))))
    return { kind: 'none', blockSemantic: true, wrongDuty: true };
  // Buying a named medicine is still a consultation about the medicine, not two different topics.
  const independentHeal = matches(active.replace(/疗伤丹|聚气散/g, '')).includes('heal');
  if (hits.includes('medicine') && hits.includes('heal')
    && !(independentHeal && /还有|另外|以及|同时|也想|还想|和|与|、/.test(active))) hits = hits.filter(i => i !== 'heal');
  // "入门修习的讲义" names one handout. A separate lesson/cultivation request still needs clarification.
  if (hits.includes('lecture_intro') && hits.includes('lecture_study')) {
    const independentLesson = activeClauses.some(c => matches(c.text.replace(
      /入门(?:课程|课|修习|修炼)?的?(?:[这那]一?|一)?(?:本|份|册)?(?:讲义|功法)/g, ''
    )).includes('lecture_intro'));
    if (!independentLesson) hits = hits.filter(i => i !== 'lecture_intro');
  }
  if (hits.length) {
    let medicines = (['疗伤丹', '聚气散'] as const).filter(name => active.includes(name));
    // A negative action can still introduce the medicine referred to by a later question.
    if(!medicines.length&&hits.includes('medicine')&&/(?:它|这个|这瓶|那包)的/.test(active))
      medicines=(['疗伤丹','聚气散'] as const).filter(name=>t.includes(name));
    const namedChoice = /^(?:我选|选|就问|先问|问)?(?:药品用途|药品|药的用途)[。！!？?]*$/.test(active);
    const medicine = !hits.includes('medicine') ? undefined : medicines.length === 1 ? medicines[0]
      : medicines.length === 0 && namedChoice && context?.choices?.includes('medicine') ? context.medicine : undefined;
    if (hits.length > 1) return { kind: 'clarify', choices: hits, medicine };
    return { kind: 'match', intent: hits[0]!, source: 'rule', medicine };
  }
  return { kind: 'none' };
}
/** The backend may propose only a closed intent ID. Never a reply, command or game state. */
export function selectSemantic(scores: readonly SemanticScore[], profile: Profile,
  threshold: number = INTENT_POLICY.semanticThreshold, margin: number = INTENT_POLICY.semanticMargin): Recognition {
  const allowed = new Set(intentsFor(profile).map(d => d.id));
  const best = new Map<IntentId, number>();
  for (const row of scores) if (allowed.has(row.intent) && Number.isFinite(row.score) && row.score >= -1 && row.score <= 1)
    best.set(row.intent, Math.max(best.get(row.intent) ?? -1, row.score));
  const ranked = [...best].sort((a, b) => b[1] - a[1]);
  if (!ranked[0] || ranked[0][1] < threshold) return { kind: 'none' };
  if (ranked[1] && ranked[0][1] - ranked[1][1] < margin) return { kind: 'clarify', choices: ranked.slice(0, 2).map(r => r[0]) };
  return { kind: 'match', intent: ranked[0][0], source: 'semantic' };
}
