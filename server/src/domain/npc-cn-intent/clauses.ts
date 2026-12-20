/** Chinese surface grammar only. No state, NPC identity, or business actions. */
export function chineseClauses(text:string):string[]{
  return text.replace(/但是|不过|而是|只是|只想|只问|先问|想了解|问的是|我是想|(?<!不)(?:是想问|是问)/g,m=>'，'+m)
    .split(/[,，;；。!?？]/).filter(Boolean);
}
export function nonDutyClause(part:string):boolean{
  return /伤心|伤感|科考|诗词|风景|日落|景色|晚霞|闲聊|聊天/.test(part)
    || /(?:这|那)?(?:几|两|三|四|五|六|[2-6])个?字.{0,10}(?:怎么写|怎么读|怎么念|几笔|笔画|字源|字义)/.test(part)
    || /(?:墙上|牌上|纸上|书上).{0,6}(?:写着|写了|印着)|(?:只是|只是在).{0,6}(?:念|朗读|转述).{0,20}(?:给|听|字|词)/.test(part)
    || /(?:医治|疗伤|晋升|修行|报名|拜师|考核|贡献|功劳|委托|任务|入宗|入门|外门|商队).{0,6}(?:这个词|一词|二字|两个字|读音|字义|字源|由来|笔画|怎么读|怎么念)/.test(part)
    || /(?:药箱|药瓶|腰牌|法剑).{0,12}(?:画的|绘着|雕花|纹饰|花纹|颜色|好看|寓意)/.test(part)
    || /(?:山门|法剑|贡献|任务|入宗|商队|药箱|委托|腰牌|外门).{0,12}(?:颜色|花纹|精致|好看|二字|名字|怎么写|这个词|笔画|字|意思)/.test(part);
}
export function uncertainNegative(part:string):boolean{return /不是不|并非不/.test(part);}
/** Distant service history is narration; recent completion may still need a next-step consultation. */
export function historicalDutyClause(part:string):boolean{
  const time='以前|从前|当年|年轻(?:时|的时候)?|小时候|早年|往年|那年|那时候|那会儿';
  const service='拜师|拜入|入宗|入门学艺|报名|考核|当弟子|差事|委托|任务|跑腿|贡献|晋升|药田|药园|收成|照料|浇水|松土|除草|灵矿|矿石|矿料|灵脉|俸禄|教书|上课|入门课|功法|讲义|膳堂|掌勺|做饭';
  // Do not suppress an explicitly current question within the same clause.
  if(/(?:现在|如今|今年|今天|这次|接下来).{0,8}(?:想|要|该|能|可以|请|问|怎么|如何)/.test(part))return false;
  return new RegExp('(?:'+time+').{0,24}(?:'+service+')|(?:'+service+').{0,12}(?:那年|那时候|那会儿)').test(part);
}
export function negativeClause(part:string):boolean{
  // Polarity questions / lack of knowledge are questions, not refusal.
  const t=part.replace(/是不是|能不能|要不要|可不可以|需不需要|愿不愿意|有没有|不知道|不清楚|不明白|没弄懂|不知/g,'');
  return /不是|并非|没有要|不想|没想|不打算|不准备|不计划|无意|不愿|不需要|不用|无需|不要|别(?:替|给|帮|为|让|急|动)|拒绝|没有.{0,8}(?:的意思|的打算)|取消|暂缓|缓一缓|缓缓|再考虑|先搁|先放|改天再|以后再|下次再|先算了|帮不上忙/.test(t)
    // "分别安排" / "个别报名" are not prohibitions.
    || /(?<![分区差告识鉴个特性离辨甄])别(?:安排|派|报|接|领|交|办|入|拜|上课|上入门课|开饭|浇水|松土|除草|分拣|整理|研习|学|吃|用饭)/.test(t)
    || /不(?:查|追查|调查|打听|谈|聊)(?:这|那|个|件|桩|起|回|一|的)*(?:旧案|商队|货箱|失货|遇劫)/.test(t)
    || /(?:暂|先|还|这次)?不(?:问|报|买|领|交|办|入|抓|接|帮|拜|做|晋升|参加|看病|求医|治|考|申请|跑腿)|没(?:受伤|报名)/.test(t);
}
/** A bounded deictic question, without an explicit subject. Caller checks named intents first. */
export function ellipticalQuestion(text:string):boolean{
  if(text.length>60)return false;
  const t=text.replace(/[,，。!?？！]/g,'');
  // A new social subject must not inherit yesterday's medicine/task topic.
  if(/天气|午饭|晚饭|早饭|爱好|家乡|(?:你|您)(?:家|住|叫|姓|几岁|多大|今年)/.test(t))return false;
  if(/^(?:能|可以|麻烦|请|可否)?再(?:说|讲)(?:一遍|一次)(?:吗|么|不|呢)?$/.test(t))return true;
  if(!/^(?:那|这个|那个|这件事|所以|另外那个|上回|接着|接下来|然后|下一步|后续|先|懂了|明白了|我还是没弄懂|可否再指点|能再告诉|麻烦|请)/.test(t))return false;
  return /哪|谁|多少|什么(?:要求|条件)|干嘛|干啥|办啥|怎么|步骤|下一步|后续/.test(t);
}
