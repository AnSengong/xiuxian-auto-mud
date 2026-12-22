/** C2-40b/c approved public author content. No secret/source rows, Knowledge or AI grants. */
import type { NpcPast } from '../types.ts';
import type { SectRole } from './sects.ts';
import { ZONE_NAMES } from './zone-names.ts';
export const CH2_PUBLIC_PASTS: Readonly<Record<string, Omit<NpcPast, 'suite'>>> = {
  "luyuanzhou": {
    "former": "独自练习的外门弟子",
    "bio": "入外门后把空闲大多用在修习上，不爱拿进境与人攀谈。",
    "oldEvent": "练习时总把没做顺的一式留到最后重来。",
    "tell": "“从前练不顺的地方，我就多做几遍。如今也一样。”",
    "catchphrase": "“别耽误我修炼。”",
    "quirk": "停下交谈前，先把手里的架势收完。"
  },
  "yezhiqiu": {
    "former": ZONE_NAMES.neighbor + "叶家子弟",
    "bio": "出自" + ZONE_NAMES.neighbor + "叶家，入外门后说话仍带着几分不肯服输的劲。",
    "oldEvent": "遇到旁人拿家世说事，便把话题转回眼前的本事。",
    "tell": "“家里的名头带上山也不能替我修炼，问这些做什么。”",
    "catchphrase": "“你也配？”",
    "quirk": "被问到家里时抿一下嘴，随即抬起下巴。"
  },
  "hanzhao": {
    "former": "入门修习的弟子",
    "bio": "从弟子一路修习至内门，待新来的同门总保留几分礼数。",
    "oldEvent": "有人急着问事时，往往先请对方把来意说完。",
    "tell": "“我也有初上山的时候。师弟有事，慢慢说。”",
    "catchphrase": "“师弟有心了。”",
    "quirk": "听完来意后微微点头，才接着说话。"
  },
  "duheng": {
    "former": "内门弟子",
    "bio": "习惯先把手边的事做完，答话简短，不爱把帮人的事挂在嘴上。",
    "oldEvent": "遇到有人搬不动杂物，会先搭手，再让对方让开路。",
    "tell": "“从前的事没什么好说。眼前的事做妥当。”",
    "catchphrase": "“少打听。”",
    "quirk": "说完别人的事，仍低头把手边东西摆正。"
  },
  "wenshuyao": {
    "former": "留在主峰修习的弟子",
    "bio": "平日少露面，习惯把交谈留给确有其事的人。",
    "oldEvent": "曾为读完一段难解的文字，把来客的话听完后逐句记下再答。",
    "tell": "“从前也是这样，一件事未理清，不急着换下一件。”",
    "catchphrase": "“不必多礼。”",
    "quirk": "答话前稍作停顿，目光仍落在手边的书页。"
  },
  "guisao": {
    "former": "灶上帮手",
    "bio": "早年跟着灶上做事，后来照看膳堂，见不得同门饿着肚子赶路。",
    "oldEvent": "收锅前总会再看一眼门口，怕忙迟的人赶不上热饭。",
    "tell": "“灶上的活就是把饭照看好。人忙了一天，别叫人吃口冷的。”",
    "catchphrase": "“吃饭最要紧。”",
    "quirk": "边说话边把碗口朝同一边摆好。"
  },
  "qinsu": {
    "former": "学着核对记录的弟子",
    "bio": "做事一板一眼，习惯把来由、经过与结论分开写。",
    "oldEvent": "有人把听来的话混进记录时，会将那一处划开重新核对。",
    "tell": "“记得清，才查得清。从前如此，现在也如此。”",
    "catchphrase": "“门规第三条……”",
    "quirk": "说完一条，便用手指压住纸页一角。"
  },
  "linmu": {
    "former": "初学值守的弟子",
    "bio": "接下守山差事后反复认路，遇到不明动静先停步听清。",
    "oldEvent": "头几回值守时，把来回的岔路在心里过了一遍又一遍。",
    "tell": "“路不熟就慢些走，我也是这样记下来的。”",
    "catchphrase": "“别往里走了。”",
    "quirk": "话说到一半，先朝边界那头听一听。"
  },
  "huzhanggui": {
    "former": "外地来做买卖的人",
    "bio": "带着外地口音在坊市照看铺面，见人先笑，谈价时仍要把货验清。",
    "oldEvent": "遇到拿不准成色的货，会将买卖缓一缓，重新验过再谈。",
    "tell": "“走到哪儿，做买卖都先认货，再讲价。”",
    "catchphrase": "“好货不等人。”",
    "quirk": "把货转向亮处看一眼，再笑着开口。"
  },
  "laoge": {
    "former": "走山路的采药人",
    "bio": "靠认草与认路过活，遇到天气变坏便早点收手，心里敬着山神。",
    "oldEvent": "有回雾气起来，宁肯空着药篓回去，也没摸黑往深处走。",
    "tell": "“先认路，再认草。我走山路这些年，最怕人只顾低头找东西。”",
    "catchphrase": "“山里的东西，拿够就行。”",
    "quirk": "说到深山便握一握药篓背带。"
  }
};
export const CH2_EXTRA_PUBLIC_TOPICS: Readonly<Record<string, { key: string; label: string; words: readonly string[]; line: string }>> = {
  "luyuanzhou": {
    "key": "public-habit",
    "label": "练习习惯",
    "words": [
      "练习",
      "习惯"
    ],
    "line": "“我习惯先把一套练完，再回头找错。你有事，等我歇手再说。”"
  },
  "yezhiqiu": {
    "key": "public-habit",
    "label": "出身",
    "words": [
      "从前",
      "家乡"
    ],
    "line": "“" + ZONE_NAMES.neighbor + "叶家出来的，到了山上也得自己做事。别总问我家里。”"
  },
  "hanzhao": {
    "key": "public-habit",
    "label": "为人处事",
    "words": [
      "相处",
      "规矩"
    ],
    "line": "“同门往来，先把事情说清。能不能办，还得看规矩。”"
  },
  "duheng": {
    "key": "public-habit",
    "label": "帮手分寸",
    "words": [
      "帮忙",
      "手头"
    ],
    "line": "“手头做不过来，就把差在哪说清。别拿一句帮忙打发我。”"
  },
  "wenshuyao": {
    "key": "public-habit",
    "label": "清静",
    "words": [
      "清静",
      "打扰"
    ],
    "line": "“有事便说事，无事各自修习。”"
  },
  "guisao": {
    "key": "public-habit",
    "label": "灶上过往",
    "words": [
      "从前",
      "灶上"
    ],
    "line": "“灶上的活就是把饭照看好。人忙了一天，别叫人吃口冷的。”"
  },
  "qinsu": {
    "key": "public-habit",
    "label": "办事习惯",
    "words": [
      "记录",
      "核对"
    ],
    "line": "“问过什么、答过什么，先各自核对清楚。没核实的别写成定论。”"
  },
  "linmu": {
    "key": "public-habit",
    "label": "值守习惯",
    "words": [
      "值守",
      "记路"
    ],
    "line": "“先把能走的路记熟。有人越过边界，我就劝回来。”"
  },
  "huzhanggui": {
    "key": "public-habit",
    "label": "识货习惯",
    "words": [
      "成色",
      "验货"
    ],
    "line": "“笑脸迎客归笑脸迎客，东西还得上手看。没验过，我不替人保成色。”"
  },
  "laoge": {
    "key": "public-habit",
    "label": "山里旧路",
    "words": [
      "从前",
      "认路"
    ],
    "line": "“先认路，再认草。我走山路这些年，最怕人只顾低头找东西。”"
  }
};
export interface DutyPublicTopic { key: string; label: string; words: readonly string[]; line?: string }
export const CH2_DUTY_PUBLIC_TOPICS: Readonly<Record<SectRole, readonly DutyPublicTopic[]>> = {
  "officer": [
    {
      "key": "duty",
      "label": "任务",
      "words": [
        "任务",
        "差事"
      ]
    },
    {
      "key": "detail",
      "label": "贡献与晋升",
      "words": [
        "贡献",
        "晋升"
      ]
    },
    {
      "key": "past",
      "label": "从前",
      "words": [
        "以前",
        "账房"
      ],
      "line": "“年轻时替铺子抄账，后来上山管勤务。账要记清，才不委屈做事的人。”"
    }
  ],
  "gardener": [
    {
      "key": "duty",
      "label": "药田收成",
      "words": [
        "药田",
        "收成"
      ]
    },
    {
      "key": "detail",
      "label": "照料",
      "words": [
        "照料",
        "差事"
      ],
      "line": "“照料差事先向本宗事务执事领取，再来做工，别踩着苗。”"
    },
    {
      "key": "past",
      "label": "从前",
      "words": [
        "以前",
        "药圃"
      ],
      "line": "“我从松土浇水做起。苗小的时候，最禁不起糟践。”"
    }
  ],
  "miner": [
    {
      "key": "duty",
      "label": "灵矿整理",
      "words": [
        "灵矿",
        "整理"
      ],
      "line": "“先在本宗事务堂领整理差事，再来拣料；做了多少照账核。”"
    },
    {
      "key": "detail",
      "label": "灵脉与俸禄",
      "words": [
        "灵脉",
        "俸禄"
      ]
    },
    {
      "key": "past",
      "label": "从前",
      "words": [
        "以前",
        "搬料"
      ],
      "line": "“早年我也替矿上搬料。活要干，人也要顾着。”"
    }
  ],
  "forger": [
    {
      "key": "duty",
      "label": "强化",
      "words": [
        "强化",
        "兵器"
      ]
    },
    {
      "key": "detail",
      "label": "饰品",
      "words": [
        "饰品",
        "兑换"
      ]
    },
    {
      "key": "past",
      "label": "手艺过往",
      "words": [
        "以前",
        "师傅"
      ],
      "line": "“跟着师傅看火色，后来才独自守炉。手上的事，糊弄不了。”"
    }
  ],
  "pillVendor": [
    {
      "key": "duty",
      "label": "丹药兑换",
      "words": [
        "丹药",
        "兑换"
      ]
    },
    {
      "key": "detail",
      "label": "数目与账",
      "words": [
        "数目",
        "累计贡献"
      ],
      "line": "“该扣多少便扣多少。可用贡献和累计贡献是两本账，别混了。”"
    },
    {
      "key": "past",
      "label": "从前",
      "words": [
        "以前",
        "药铺"
      ],
      "line": "“以前在药铺包药，交出去前总要逐个数过。一颗也不能少。”"
    }
  ],
  "lecturer": [
    {
      "key": "duty",
      "label": "修炼与冲关",
      "words": [
        "修炼",
        "冲关"
      ]
    },
    {
      "key": "detail",
      "label": "功法讲义",
      "words": [
        "功法",
        "讲义"
      ]
    },
    {
      "key": "past",
      "label": "教书过往",
      "words": [
        "以前",
        "教书"
      ],
      "line": "“以前在乡塾教人认字。急着听完，未必真听懂。慢慢问。”"
    }
  ],
  "librarian": [
    {
      "key": "duty",
      "label": "读卷",
      "words": [
        "读书",
        "卷册"
      ]
    },
    {
      "key": "detail",
      "label": "破境心性",
      "words": [
        "感悟",
        "心魔"
      ]
    },
    {
      "key": "past",
      "label": "抄经往事",
      "words": [
        "以前",
        "抄经"
      ],
      "line": "“年轻时替人抄经，后来留下守阁。书破了能补，有些折痕却补不平。”"
    }
  ]
};
