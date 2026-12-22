import type { DailyActivityKind, DailyLifeTemplate, SectDailyLifeConfig } from '../npc-daily-life-schema.ts';

/** Explicit four-person town configuration. Tier and existing service ownership are unchanged. */
export const TOWN_DAILY_LIFE = [
  { npcId: 'wangzhanggui', template: 'innkeeper', work: 'jiushi', closing: 'jiushi', home: 'jiushi', allowedLocations: ['jiushi'] },
  { npcId: 'chenyaoshi', template: 'herbalist', work: 'yaopu', closing: 'yaopu', home: 'yaopu', allowedLocations: ['yaopu'] },
  { npcId: 'zhaotieshan', template: 'smith', work: 'tiepu', closing: 'tiepu', home: 'tiepu', allowedLocations: ['tiepu'] },
  { npcId: 'qier', template: 'wanderer', work: 'zhenzhong', closing: 'zhenzhong', home: 'zhenzhong', allowedLocations: ['zhenzhong', 'yaopu'] },
] as const;

/** Copy the sect and change its life.cast/roles/peers/departments; this grants no AI capability. */
export const QINGYUN_DAILY_LIFE: SectDailyLifeConfig = {
  version: 1,
  profiles: [
    { castKey: 'liushen', template: 'gardener' },
    { castKey: 'guisao', template: 'cook' },
    { castKey: 'guxiaoman', template: 'helper' },
    { castKey: 'shenqinghe', template: 'reader' },
  ],
};

/** Present tense only: no completed interaction, goods, promise, reward or old story is invented. */
export const DAILY_ACTIVITY_LINES: Readonly<Record<DailyLifeTemplate, Readonly<Record<DailyActivityKind, readonly [string, string, string]>>>> = {
  innkeeper: {
    work: ['低头拨着算盘，间或抬眼看看门口。', '把手边账目摊平，指尖停在算盘上。', '在柜台后理着账，算珠轻轻碰响。'],
    closing: ['顺手拢齐柜台上的东西。', '把账目放拢，慢慢收拾台面。', '擦拭着手边的柜台，动作不紧不慢。'],
    busy: ['埋头照看手边生意，一时顾不上闲谈。', '手里的活还没放下，答话比平常短。', '忙着柜台上的事，只偶尔抬一抬眼。'],
  },
  herbalist: {
    work: ['在药铺里细细整理药材。', '翻看手边的药材，分开放妥。', '低头理药，手下动作仔细。'],
    closing: ['收拢手边药具，逐样归置。', '把铺开的药材理齐，腾出案面。', '慢慢收拾药案，碰到散落处便停手理好。'],
    busy: ['手上理药的活没停，暂且无暇闲聊。', '专注于药案上的事，只简短应声。', '低头忙着，不时查看手边药材。'],
  },
  smith: {
    work: ['在铁铺里做着手头的活。', '低头摆弄手边工具，神情专注。', '在铺子里整理工具，动作干脆。'],
    closing: ['把手边工具逐一放回顺手的位置。', '收拾着铺里的杂物，腾出做活的地方。', '放慢手里的活，整理台面。'],
    busy: ['手里活紧，顾不上多说。', '忙着铁铺里的事，回应简短。', '心思都在手上的活里，工具一刻没放下。'],
  },
  wanderer: {
    work: ['在镇中张望，留意着街上的动静。', '待在街边，眼睛随着路上的动静转。', '靠在镇中一角，时不时抬头看看。'],
    closing: ['在熟悉的街角慢慢歇下来。', '缩在街边，收回四处张望的目光。', '待在镇中一角，安静了些。'],
    busy: ['正顾着眼前的事，没急着搭话。', '心思落在手边，一时没接话。', '暂且收着话头，留神眼前。'],
  },
  gardener: {
    work: ['在药园里翻看叶背，动作细致。', '俯身理着药苗，碰到叶片便停手查看。', '沿药苗慢慢看过去，手下轻得很。'],
    closing: ['在药园收拢手边的活计。', '理齐手边用具，仍留神着药苗。', '把手边东西归置好，再低头看看苗叶。'],
    busy: ['忙着照看药苗，眼睛没离开手边。', '药园里的活还在做，只简短应声。', '手上正忙，暂时顾不上闲谈。'],
  },
  cook: {
    work: ['在膳堂里忙活，顺手归齐碗盏。', '擦着手边的碗，动作利落。', '理着膳堂台面，不时把碗放拢。'],
    closing: ['在膳堂慢慢收拾碗盏。', '擦净手边台面，把碗归到一处。', '收拢膳堂里的用具，动作比白日缓了些。'],
    busy: ['手里的膳堂活计没停，顾不上长聊。', '忙着理碗收台，只腾出空简短应声。', '低头忙碌，双手一刻也没闲着。'],
  },
  helper: {
    work: ['在杂役院归置共用杂物，先给旁人腾出路。', '把手边杂物理到一处，动作很利落。', '低头收拾共用杂物，顺手让开取用的地方。'],
    closing: ['在膳堂歇下脚，留意着身边的动静。', '到了膳堂，慢慢放松下来。', '在膳堂稍作停留，手上暂且闲下来。'],
    busy: ['正忙着杂物归置，说话也没停手。', '手头的整理还没做完，先顾着眼前。', '专心归置杂物，只抬眼简短应声。'],
  },
  reader: {
    work: ['在藏经阁外间低头看卷，神情安静。', '理着公开书卷，不时停下翻看。', '安静地看着手边书卷，翻页很轻。'],
    closing: ['回到杂役院，安静歇下脚。', '在杂役院稍作停留，话比平时还少。', '待在杂役院一侧，慢慢收回心神。'],
    busy: ['正专心理卷，一时无暇闲谈。', '手边书卷还在整理，只轻轻应声。', '低头忙着归置书卷，动作不急。'],
  },
};

/** At the herb shop this does not imply that the old learning beat has happened. */
export const QIER_AT_HERBALIST = ['在药铺一旁看着，目光落在药案上。', '站在药铺边，安静看着眼前的动静。', '留在药铺一旁，时不时看看药案。'] as const;
