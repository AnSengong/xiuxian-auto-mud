import type {LifeRoutine} from '../../npc-simulation/routines.ts';

/** Reusable profession content; no NPC identifiers, tier, AI grants or executor code. */
export const PROFESSION_ROUTINES:Readonly<Record<string,readonly LifeRoutine[]>>={
  smith:[
    {id:'morning',hours:[3,4,5],place:'work',texts:[
      '放下手中的活计，起身活动肩背，在空处扎稳马步，缓缓打完一套拳才收势。',
      '走到炉旁的空处，屈膝沉肩，练了几遍进退步法，收拳时长长吐出一口气。']},
    {id:'afternoon',hours:[8,9],place:'work',texts:[
      '拨了拨炉里的炭火，把火钳和铁锤归到顺手的位置，擦去额头的汗。',
      '俯身察看炉火，又将砧边散落的工具逐件摆齐，拍了拍手上的灰。']},
  ],
  innkeeper:[
    {id:'morning',hours:[3,4,5],place:'work',texts:[
      '挽起袖子，沿着桌边细细擦了一圈，又把歪着的凳子摆正。',
      '掸去柜台上的浮灰，将空碗叠齐，顺手抹净桌角。']},
    {id:'afternoon',hours:[7,8],place:'work',texts:[
      '提壶温了温茶盏，把茶具摆在桌上，热气在面前慢慢散开。',
      '揭开茶壶看了看，将杯盏依次摆好，拎起抹布擦干壶底。']},
  ],
  grocer:[
    {id:'morning',hours:[3,4,5],place:'work',texts:[
      '将摊上的货品一件件摆齐，把容易受潮的小包往里挪了挪。',
      '掸了掸摊布，把零散货包按大小排好，又压住翘起的布角。']},
    {id:'afternoon',hours:[7,8],place:'work',texts:[
      '低头清点摊上的货包，拨了几下算盘，在旧账簿上核对起来。',
      '翻开账簿，沿着货架逐项核看，确认后将算盘收回手边。']},
  ],
  villager:[
    {id:'morning',hours:[3,4,5],place:'work',texts:[
      '拿起扫帚，把脚边的落叶拢到一处，又扫净墙角的碎土。',
      '弯腰拾起路边的枯枝，靠墙放好，拍去衣摆上的灰。']},
    {id:'afternoon',hours:[7,8],place:'social',texts:[
      '找了个靠边的位置坐下，舒展酸麻的双腿，静静歇了一会儿。',
      '在凳边放下随身的杂物，揉了揉肩膀，望着门外来往的人歇脚。']},
  ],
  patrol:[
    {id:'morning',hours:[3,4,5],place:'work',texts:[
      '停下来紧了紧腰带，检查随身行装，抖落靴上的浮土。',
      '理好衣襟和绑腿，仔细检查随身佩具，又抬头望向前路。']},
    {id:'afternoon',hours:[7,8],place:'work',texts:[
      '在路旁停步，俯身察看地面的足迹，又朝远处张望了一会儿。',
      '放慢脚步，沿路边细看了一圈，拨开挡住视线的枝叶察看前方。']},
  ],
};
