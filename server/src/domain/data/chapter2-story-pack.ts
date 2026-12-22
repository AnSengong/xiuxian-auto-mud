/** C2-60a: approved narrative content, not an active quest line.
 * Runtime adoption requires source/scope/choice persistence and Gateway adapters.
 * Original design-v1 remains read-only. Author changes live here. */
import type { StoryPack } from '../story-pack.ts';
export const CHAPTER2_STORY_PACK = {
  "id": "chapter2_entry",
  "version": 1,
  "title": "第二章《入门》",
  "actors": {
    "officer": {
      "name": "孙伯庸",
      "binding": "role:officer"
    },
    "gardener": {
      "name": "柳婶",
      "binding": "role:gardener"
    },
    "miner": {
      "name": "石大",
      "binding": "role:miner"
    },
    "forger": {
      "name": "鲁铁",
      "binding": "role:forger"
    },
    "librarian": {
      "name": "严老",
      "binding": "role:librarian"
    },
    "lecturer": {
      "name": "方守一",
      "binding": "role:lecturer"
    },
    "helper": {
      "name": "何四",
      "binding": "peer:hesi"
    },
    "reader": {
      "name": "沈青禾",
      "binding": "peer:shenqinghe"
    },
    "rival": {
      "name": "陆远舟",
      "binding": "cast:luyuanzhou"
    },
    "guide": {
      "name": "叶知秋",
      "binding": "cast:yezhiqiu"
    },
    "cook": {
      "name": "桂嫂",
      "binding": "cast:guisao"
    },
    "guard": {
      "name": "林木",
      "binding": "cast:linmu"
    },
    "discipline": {
      "name": "秦肃",
      "binding": "cast:qinsu"
    },
    "han": {
      "name": "韩照",
      "binding": "cast:hanzhao"
    },
    "ning": {
      "name": "宁守拙",
      "binding": "legacy:ning"
    },
    "li": {
      "name": "李慕白",
      "binding": "legacy:li"
    },
    "market": {
      "name": "胡掌柜",
      "binding": "region:huzhanggui"
    },
    "herbalist": {
      "name": "老葛",
      "binding": "region:laoge"
    }
  },
  "places": {
    "chores": {
      "name": "杂役院",
      "binding": "department:chores"
    },
    "canteen": {
      "name": "膳堂",
      "binding": "department:canteen"
    },
    "garden": {
      "name": "药园",
      "binding": "department:garden"
    },
    "mine": {
      "name": "灵矿",
      "binding": "department:mine"
    },
    "training": {
      "name": "洗剑池",
      "binding": "department:training"
    },
    "library": {
      "name": "藏经阁外间",
      "binding": "department:library"
    },
    "office": {
      "name": "事务堂",
      "binding": "department:office"
    },
    "forge": {
      "name": "器房",
      "binding": "department:forge"
    },
    "backhill": {
      "name": "后山禁地边缘",
      "binding": "department:backhill"
    },
    "arena": {
      "name": "演武台",
      "binding": "department:arena"
    },
    "town": {
      "name": "青石镇",
      "binding": "region:town"
    },
    "market": {
      "name": "云集坊市",
      "binding": "region:market"
    },
    "ridge": {
      "name": "苍岭山脚",
      "binding": "region:ridge"
    },
    "yaogu": {
      "name": "药谷幻境",
      "binding": "realm:yaogu"
    },
    "oldmine": {
      "name": "旧矿坑",
      "binding": "realm:kuangkeng"
    },
    "beast": {
      "name": "苍岭兽穴",
      "binding": "realm:shouxue"
    },
    "rift": {
      "name": "封印裂隙",
      "binding": "realm:fengyin"
    },
    "entryhall": {
      "name": "问心殿",
      "binding": "host:ning"
    },
    "quarters": {
      "name": "弟子居所",
      "binding": "department:quarters"
    },
    "discipline": {
      "name": "执法堂",
      "binding": "department:discipline"
    },
    "li_visit": {
      "name": "山脚访客处",
      "binding": "host:li"
    },
    "li_temple": {
      "name": "破庙访客处",
      "binding": "host:li_temple"
    },
    "li_inn": {
      "name": "酒肆访客处",
      "binding": "host:li_inn"
    },
    "li_town": {
      "name": "镇中心访客处",
      "binding": "host:li_town"
    }
  },
  "facts": {
    "garden_decline": {
      "text": "山上药苗与山下药草的生长状况不同。",
      "scope": "personal"
    },
    "mine_decline": {
      "text": "灵矿新样中的灵性比旧样淡。",
      "scope": "personal"
    },
    "pool_decline": {
      "text": "洗剑池的变化不只影响一个人的修炼。",
      "scope": "personal"
    },
    "supply_link": {
      "text": "旧案中的封材用于后山维护。",
      "scope": "personal"
    },
    "market_link": {
      "text": "坊市收货与宗门内部的需求有关。",
      "scope": "personal"
    },
    "blue_shoes": {
      "text": "坊市见闻里出现了青布鞋，尚不能据此认定是同一个人。",
      "scope": "personal"
    },
    "ning_support": {
      "text": "宁守拙一直在勉力维持封印，尚未查明参与截留的人。",
      "scope": "personal"
    },
    "repair_trace": {
      "text": "近期外围修补痕迹与韩照私下领取的材料吻合。",
      "scope": "personal"
    },
    "repair_failure": {
      "text": "韩照的私下补救没有阻止异常加重。",
      "scope": "personal"
    },
    "han_admission": {
      "text": "韩照承认知情参与截留封材，曾相信能控制借力风险。",
      "scope": "personal"
    },
    "two_views": {
      "text": "两派都想保住宗门，但对加固与寻找新出路有分歧。",
      "scope": "personal"
    },
    "borrowed_power": {
      "text": "封印里的东西会消耗灵气，有人试图借用它的力量；其本体仍未知。",
      "scope": "personal"
    },
    "shared_resolution": {
      "text": "本宗封印已经平息。",
      "scope": "sect_public"
    },
    "han_accountability": {
      "text": "韩照撤去相关差事、接受查问，留宗参与加固。",
      "scope": "sect_public"
    },
    "maintenance_public": {
      "text": "宁守拙开始公开维护消息，禁地门禁仍在。",
      "scope": "sect_public"
    },
    "south_hint": {
      "text": "坊市有人收走退货信，青布鞋背影的身份仍未知。",
      "scope": "personal"
    }
  },
  "stages": [
    {
      "id": 1,
      "title": "山门之内",
      "minRealm": 1,
      "complete": {
        "kind": "opening"
      },
      "events": [
        "leaking_roof",
        "handover_bundle",
        "saved_meal"
      ],
      "milestone": "复用入门三节点，旧档不补奖励。"
    },
    {
      "id": 2,
      "title": "不是你一个人",
      "minRealm": 1,
      "complete": {
        "kind": "at_least",
        "count": 2,
        "items": [
          {
            "kind": "fact",
            "id": "garden_decline"
          },
          {
            "kind": "fact",
            "id": "mine_decline"
          },
          {
            "kind": "fact",
            "id": "pool_decline"
          }
        ]
      },
      "events": [
        "garden_samples",
        "mine_samples",
        "slow_training"
      ],
      "milestone": "取得两处独立异常旁证。"
    },
    {
      "id": 3,
      "title": "山下旧事，山上旧账",
      "minRealm": 3,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "realm",
            "level": 3
          },
          {
            "kind": "fact",
            "id": "supply_link"
          }
        ]
      },
      "events": [
        "old_map",
        "waybill_question",
        "town_ledger"
      ],
      "milestone": "三层境界事件与封材用途线索。"
    },
    {
      "id": 4,
      "title": "坊市里的大主顾",
      "minRealm": 4,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "fact",
            "id": "market_link"
          },
          {
            "kind": "fact",
            "id": "blue_shoes"
          }
        ]
      },
      "events": [
        "mixed_cargo",
        "family_letter",
        "blue_shoe_sighting"
      ],
      "milestone": "查到宗门联系，未锁定雇主。"
    },
    {
      "id": 5,
      "title": "他究竟在拦什么",
      "minRealm": 6,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "realm",
            "level": 6
          },
          {
            "kind": "fact",
            "id": "ning_support"
          }
        ]
      },
      "events": [
        "night_patrol",
        "ning_truth",
        "discipline_check"
      ],
      "milestone": "六层境界事件与宁守拙维持封印旁证。"
    },
    {
      "id": 6,
      "title": "夜里补上的那一道",
      "minRealm": 6,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "fact",
            "id": "repair_trace"
          },
          {
            "kind": "fact",
            "id": "repair_failure"
          }
        ]
      },
      "events": [
        "repair_bundle",
        "late_light",
        "failed_material"
      ],
      "milestone": "实际查到韩照补救痕迹与失败。"
    },
    {
      "id": 7,
      "title": "我以为收得住",
      "minRealm": 6,
      "complete": {
        "kind": "fact",
        "id": "han_admission"
      },
      "events": [
        "han_cleanup",
        "han_confession",
        "respectful_question"
      ],
      "milestone": "韩照坦白与三选处理。"
    },
    {
      "id": 8,
      "title": "各自想保住的东西",
      "minRealm": 7,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "fact",
            "id": "two_views"
          },
          {
            "kind": "fact",
            "id": "borrowed_power"
          }
        ]
      },
      "events": [
        "emergency_handover",
        "two_sides",
        "li_purpose",
        "power_records"
      ],
      "milestone": "听清两派并知道食灵现象。"
    },
    {
      "id": 9,
      "title": "众人掌下的纹路",
      "minRealm": 9,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "realm",
            "level": 9
          },
          {
            "kind": "seal_resolved"
          },
          {
            "kind": "participation"
          }
        ]
      },
      "events": [
        "shared_support",
        "later_maintenance",
        "nine_layer_letter"
      ],
      "milestone": "真实平息、本人参与或后续维护回执及九层境界事件。"
    },
    {
      "id": 10,
      "title": "告示上的名字",
      "minRealm": 9,
      "complete": {
        "kind": "all",
        "items": [
          {
            "kind": "fact",
            "id": "maintenance_public"
          },
          {
            "kind": "fact",
            "id": "han_accountability"
          },
          {
            "kind": "fact",
            "id": "south_hint"
          }
        ]
      },
      "events": [
        "reader_return",
        "rival_return",
        "maintenance_notice",
        "han_aftercare",
        "south_silhouette"
      ],
      "milestone": "责任结果、公开维护与第三章背影钩子。"
    }
  ],
  "events": [
    {
      "id": "leaking_roof",
      "stage": 1,
      "title": "漏雨的住处",
      "actor": "helper",
      "place": "chores",
      "requires": [],
      "scene": {
        "before": "雨水顺着新住处的窗沿往里渗。{actor:helper}抱着两块木板，肩头湿了一片，问你这边缺不缺。",
        "inquiry": "雨下了一夜。{actor:helper}抱着木板过来，说话压着嗓子，像怕吵醒谁。",
        "resolved": "雨停了三天，窗沿上还留着水痕。{actor:helper}抱着木板，说上回的榫口松了，顺路来看看。"
      },
      "choices": [
        {
          "id": "self",
          "label": "先修自己的窗",
          "outcome": {
            "before": "你照着何四指的榫口修好窗框，把剩下的木料放回公用架上。",
            "inquiry": "你照着何四指的榫口修好窗框，把剩下的木料放回公用架上。",
            "resolved": "你照着何四指的榫口修好窗框，把剩下的木料放回公用架上。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "neighbor",
          "label": "顺手帮邻屋也修",
          "outcome": {
            "before": "你们一起把邻屋松掉的窗框补好。何四记下了这回共事。",
            "inquiry": "你们一起把邻屋松掉的窗框补好。何四记下了这回共事。",
            "resolved": "你们一起把邻屋松掉的窗框补好。何四记下了这回共事。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "ask",
          "label": "请他教自己修",
          "outcome": {
            "before": "何四示范了一遍，你接着做完。他说：“不会就问，这有什么。”",
            "inquiry": "何四示范了一遍，你接着做完。他说：“不会就问，这有什么。”",
            "resolved": "何四示范了一遍，你接着做完。他说：“不会就问，这有什么。”"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "reader_return",
      "stage": 10,
      "title": "把残图的记录补完",
      "actor": "reader",
      "place": "library",
      "requires": [
        {
          "kind": "seal_resolved"
        }
      ],
      "scene": {
        "before": "沈青禾在补全残图记录。她问你哪些是亲历，哪些仍只听人说。",
        "inquiry": "沈青禾在补全残图记录。她问你哪些是亲历，哪些仍只听人说。",
        "resolved": "沈青禾在补全残图记录。她问你哪些是亲历，哪些仍只听人说。"
      },
      "choices": [
        {
          "id": "facts",
          "label": "把亲历写清",
          "outcome": {
            "before": "你们只补入可以核对的经历，不替未知底牌作结论。",
            "inquiry": "你们只补入可以核对的经历，不替未知底牌作结论。",
            "resolved": "你们只补入可以核对的经历，不替未知底牌作结论。"
          },
          "grants": [],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "thanks",
          "label": "谢谢她认真核对",
          "outcome": {
            "before": "你感谢她一直分清见闻与猜测，她把共同核对的经过记下。",
            "inquiry": "你感谢她一直分清见闻与猜测，她把共同核对的经过记下。",
            "resolved": "你感谢她一直分清见闻与猜测，她把共同核对的经过记下。"
          },
          "grants": [],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "future",
          "label": "留一页给未解疑问",
          "outcome": {
            "before": "你们把尚无答案的问题另页保存，不用猜测填满它。",
            "inquiry": "你们把尚无答案的问题另页保存，不用猜测填满它。",
            "resolved": "你们把尚无答案的问题另页保存，不用猜测填满它。"
          },
          "grants": [],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": [
        {
          "event": "old_map",
          "choice": "copy",
          "text": "沈青禾记得你们一起对照旧卷。这回仍先核实，再落笔。"
        }
      ]
    },
    {
      "id": "handover_bundle",
      "stage": 1,
      "title": "交接物件放在哪",
      "actor": "helper",
      "place": "garden",
      "alternatePlaces": [
        "chores"
      ],
      "requires": [],
      "scene": {
        "before": "{actor:helper}刚交完药园工具，一册交接簿却没找到。他请你帮忙核对经过的几处架子。",
        "inquiry": "{actor:helper}刚交完药园工具，一册交接簿却没找到。他请你帮忙核对经过的几处架子。",
        "resolved": "{actor:helper}刚交完药园工具，一册交接簿却没找到。他请你帮忙核对经过的几处架子。"
      },
      "choices": [
        {
          "id": "search",
          "label": "按交接顺序一起找",
          "outcome": {
            "before": "你们在留样架旁找到了交接簿，也把位置重新说清。",
            "inquiry": "你们在留样架旁找到了交接簿，也把位置重新说清。",
            "resolved": "你们在留样架旁找到了交接簿，也把位置重新说清。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "check",
          "label": "先问是否有人接走",
          "outcome": {
            "before": "你先核对接手的人，免得把误会算在谁头上，随后找回了簿子。",
            "inquiry": "你先核对接手的人，免得把误会算在谁头上，随后找回了簿子。",
            "resolved": "你先核对接手的人，免得把误会算在谁头上，随后找回了簿子。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "mark",
          "label": "帮他整理存放标记",
          "outcome": {
            "before": "找回簿子后，你把共用架的标记理顺，省了下一回寻找的工夫。",
            "inquiry": "找回簿子后，你把共用架的标记理顺，省了下一回寻找的工夫。",
            "resolved": "找回簿子后，你把共用架的标记理顺，省了下一回寻找的工夫。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "garden_samples",
      "stage": 2,
      "title": "山上与山下的药苗",
      "actor": "gardener",
      "place": "garden",
      "requires": [],
      "scene": {
        "before": "{actor:gardener}摆出山上旧留样和新采来的山下药草，让你帮着比一比。",
        "inquiry": "{actor:gardener}摆出山上旧留样和新采来的山下药草，让你帮着比一比。",
        "resolved": "{actor:gardener}把那阵异常时留下的药草和采样记录摊开：“事情过去了，留样还是得仔细核对。”"
      },
      "choices": [
        {
          "id": "record",
          "label": "把差别逐项记下",
          "outcome": {
            "before": "你把叶色和药气的差别记下。柳婶提醒，这些差别还需同别处核对。",
            "inquiry": "你把叶色和药气的差别记下。柳婶提醒，这些差别还需同别处核对。",
            "resolved": "你把叶色和药气的差别记下。柳婶提醒，这些差别还需同别处核对。"
          },
          "grants": [
            "garden_decline"
          ],
          "attitude": {
            "actor": "gardener",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "help",
          "label": "先帮忙照料，再比样",
          "outcome": {
            "before": "你先搭手照料病苗，再一起比对留样。她感谢你，也没有把照料说成已经治好了药苗。",
            "inquiry": "你先搭手照料病苗，再一起比对留样。她感谢你，也没有把照料说成已经治好了药苗。",
            "resolved": "你先搭手照料病苗，再一起比对留样。她感谢你，也没有把照料说成已经治好了药苗。"
          },
          "grants": [
            "garden_decline"
          ],
          "attitude": {
            "actor": "gardener",
            "axis": "affinity",
            "direction": "up"
          }
        },
        {
          "id": "source",
          "label": "先核实样本来源",
          "outcome": {
            "before": "你们核对采样时间和来处，确认差别不能简单归咎于照料。",
            "inquiry": "你们核对采样时间和来处，确认差别不能简单归咎于照料。",
            "resolved": "你们核对采样时间和来处，确认差别不能简单归咎于照料。"
          },
          "grants": [
            "garden_decline"
          ],
          "attitude": {
            "actor": "gardener",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "bridgeEchoes": [
        {
          "bridge": "bridge_dead_herbs",
          "text": "你提起官道弃车里那撮枯成灰的药，柳婶手上顿了一下，把土按实了些：“药枯得这样干净，不像虫咬。你留心着，下回再见着，先别沾手。”"
        }
      ],
      "echoes": []
    },
    {
      "id": "mine_samples",
      "stage": 2,
      "title": "石大留着的旧矿样",
      "actor": "miner",
      "place": "mine",
      "requires": [],
      "scene": {
        "before": "{actor:miner}拿出旧样，又敲下一小块新样：“同一处脉，怎么会差这么多？”",
        "inquiry": "{actor:miner}拿出旧样，又敲下一小块新样：“同一处脉，怎么会差这么多？”",
        "resolved": "{actor:miner}取出异常期间封存的矿样，让你同旧样比对。如今核实的是那时的记录，不是让矿脉重新变坏。"
      },
      "choices": [
        {
          "id": "compare",
          "label": "与旧样认真比对",
          "outcome": {
            "before": "你比对两份矿样，记下灵性变淡的现象，尚未判断原因。",
            "inquiry": "你比对两份矿样，记下灵性变淡的现象，尚未判断原因。",
            "resolved": "你比对两份矿样，记下灵性变淡的现象，尚未判断原因。"
          },
          "grants": [
            "mine_decline"
          ],
          "attitude": {
            "actor": "miner",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "garden",
          "label": "拿药园记录交叉核对",
          "requires": [
            {
              "kind": "fact",
              "id": "garden_decline"
            }
          ],
          "lockedText": "请先在药园核对样本，再带着记录来。",
          "outcome": {
            "before": "你把药园现象与矿样放在一起核对，石大愿意继续留样给你看。",
            "inquiry": "你把药园现象与矿样放在一起核对，石大愿意继续留样给你看。",
            "resolved": "你把药园现象与矿样放在一起核对，石大愿意继续留样给你看。"
          },
          "grants": [
            "mine_decline"
          ],
          "attitude": {
            "actor": "miner",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "route",
          "label": "问取样点有没有变",
          "outcome": {
            "before": "核实取样路线后，石大确认这次并非换了矿层。",
            "inquiry": "核实取样路线后，石大确认这次并非换了矿层。",
            "resolved": "核实取样路线后，石大确认这次并非换了矿层。"
          },
          "grants": [
            "mine_decline"
          ],
          "attitude": {
            "actor": "miner",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "slow_training",
      "stage": 2,
      "title": "陆远舟的那口气",
      "actor": "rival",
      "place": "training",
      "alternatePlaces": [
        "arena"
      ],
      "requires": [],
      "scene": {
        "before": "{actor:rival}收功很早，嘴上仍说自己只是练得不够。他问你，别处是不是也如此。",
        "inquiry": "{actor:rival}收功很早，嘴上仍说自己只是练得不够。他问你，别处是不是也如此。",
        "resolved": "{actor:rival}谈起那阵子练功迟滞的情形。他知道过去的异变已平息，仍想与你核对当时见过的事。"
      },
      "choices": [
        {
          "id": "comfort",
          "label": "先听他说困境",
          "outcome": {
            "before": "你没有急着下结论。他终于说起自己几次运气迟滞的经历。",
            "inquiry": "你没有急着下结论。他终于说起自己几次运气迟滞的经历。",
            "resolved": "你没有急着下结论。他终于说起自己几次运气迟滞的经历。"
          },
          "grants": [
            "pool_decline"
          ],
          "attitude": {
            "actor": "rival",
            "axis": "affinity",
            "direction": "up"
          }
        },
        {
          "id": "verify",
          "label": "一起核实修炼条件",
          "outcome": {
            "before": "你们核对同门的实际体验，确认迟滞不只发生在他身上。",
            "inquiry": "你们核对同门的实际体验，确认迟滞不只发生在他身上。",
            "resolved": "你们核对同门的实际体验，确认迟滞不只发生在他身上。"
          },
          "grants": [
            "pool_decline"
          ],
          "attitude": {
            "actor": "rival",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "later",
          "label": "记下情况，查清再回来",
          "outcome": {
            "before": "你把他的经历记下，也答应有旁证再来解释；没有随口把责任推给功法。",
            "inquiry": "你把他的经历记下，也答应有旁证再来解释；没有随口把责任推给功法。",
            "resolved": "你把他的经历记下，也答应有旁证再来解释；没有随口把责任推给功法。"
          },
          "grants": [
            "pool_decline"
          ],
          "attitude": {
            "actor": "rival",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "old_map",
      "stage": 3,
      "title": "残图上的旧地名",
      "actor": "reader",
      "place": "library",
      "requires": [],
      "scene": {
        "before": "{actor:reader}把一页残图摊在外间。图上写着旧运材路，末端通向后山维护处。",
        "inquiry": "{actor:reader}把一页残图摊在外间。图上写着旧运材路，末端通向后山维护处。",
        "resolved": "{actor:reader}把一页残图摊在外间。图上写着旧运材路，末端通向后山维护处。"
      },
      "choices": [
        {
          "id": "copy",
          "label": "陪她对照旧卷抄图",
          "outcome": {
            "before": "你们核对不同卷本，抄下能互相印证的运材用途。",
            "inquiry": "你们核对不同卷本，抄下能互相印证的运材用途。",
            "resolved": "你们核对不同卷本，抄下能互相印证的运材用途。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "elder",
          "label": "请她一起向严老求证",
          "witnesses": [
            "librarian"
          ],
          "lockedText": "请等{actor:librarian}在藏经阁当值时，再一起求证。",
          "outcome": {
            "before": "你们在公开借阅范围内请严老核对旧称，他只确认路线用途，没有替谁作证。",
            "inquiry": "你们在公开借阅范围内请严老核对旧称，他只确认路线用途，没有替谁作证。",
            "resolved": "你们在公开借阅范围内请严老核对旧称，他只确认路线用途，没有替谁作证。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "route",
          "label": "约好分头核对旧路线",
          "outcome": {
            "before": "沈青禾继续查卷，你准备核对公开路线。残图能证明封材用途，不能证明谁截了货。",
            "inquiry": "沈青禾继续查卷，你准备核对公开路线。残图能证明封材用途，不能证明谁截了货。",
            "resolved": "沈青禾继续查卷，你准备核对公开路线。残图能证明封材用途，不能证明谁截了货。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "waybill_question",
      "stage": 3,
      "title": "签收单为什么在他手里",
      "actor": "ning",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "supply_link"
        }
      ],
      "scene": {
        "before": "{actor:ning}听见你提签收单，先问你在山下究竟见过什么。",
        "inquiry": "{actor:ning}听见你提签收单，先问你在山下究竟见过什么。",
        "resolved": "{actor:ning}听见你提签收单，先问你在山下究竟见过什么。"
      },
      "choices": [
        {
          "id": "direct",
          "label": "直问签收单的来历",
          "outcome": {
            "before": "他承认自己负责后山维护，仍没有说封材去了哪里：“没查明的事，不要替人定罪。”",
            "inquiry": "他承认自己负责后山维护，仍没有说封材去了哪里：“没查明的事，不要替人定罪。”",
            "resolved": "他承认自己负责后山维护，仍没有说封材去了哪里：“没查明的事，不要替人定罪。”"
          },
          "grants": []
        },
        {
          "id": "explain",
          "label": "先讲自己核实过的经历",
          "outcome": {
            "before": "你把亲历与听闻分开讲，他认真听完，让你把可核对的部分留下。",
            "inquiry": "你把亲历与听闻分开讲，他认真听完，让你把可核对的部分留下。",
            "resolved": "你把亲历与听闻分开讲，他认真听完，让你把可核对的部分留下。"
          },
          "grants": [],
          "attitude": {
            "actor": "ning",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "reserve",
          "label": "不逼问，保留疑点继续查",
          "outcome": {
            "before": "你没有把沉默当成认罪，准备从其他公开线索核对。",
            "inquiry": "你没有把沉默当成认罪，准备从其他公开线索核对。",
            "resolved": "你没有把沉默当成认罪，准备从其他公开线索核对。"
          },
          "grants": [],
          "attitude": {
            "actor": "ning",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "entryhall"
      ]
    },
    {
      "id": "town_ledger",
      "stage": 3,
      "title": "山下的交货旧路",
      "actor": "guide",
      "place": "market",
      "requires": [],
      "scene": {
        "before": "{actor:guide}取出随身留存的交货账页，指给你看商队旧路线与可公开核对的交接处。",
        "inquiry": "{actor:guide}取出随身留存的交货账页，指给你看商队旧路线与可公开核对的交接处。",
        "resolved": "{actor:guide}取出随身留存的交货账页，指给你看商队旧路线与可公开核对的交接处。"
      },
      "choices": [
        {
          "id": "company",
          "label": "请他陪你一起核对账页",
          "outcome": {
            "before": "你们核对留存账页的来处和交接点，确认旧货确为后山封材；账面仍缺去向。",
            "inquiry": "你们核对留存账页的来处和交接点，确认旧货确为后山封材；账面仍缺去向。",
            "resolved": "你们核对留存账页的来处和交接点，确认旧货确为后山封材；账面仍缺去向。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "independent",
          "label": "自己对照公开抄本",
          "outcome": {
            "before": "你不借他的名头压人，独自对照公开抄本，再把能互相印证的部分指出。他对你改了些看法。",
            "inquiry": "你不借他的名头压人，独自对照公开抄本，再把能互相印证的部分指出。他对你改了些看法。",
            "resolved": "你不借他的名头压人，独自对照公开抄本，再把能互相印证的部分指出。他对你改了些看法。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "separate",
          "label": "他查货名，你查旧路线",
          "outcome": {
            "before": "你们分头检查货名和路线，再当面汇总，把猜测与已经确认的部分分别记下。",
            "inquiry": "你们分头检查货名和路线，再当面汇总，把猜测与已经确认的部分分别记下。",
            "resolved": "你们分头检查货名和路线，再当面汇总，把猜测与已经确认的部分分别记下。"
          },
          "grants": [
            "supply_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "arena"
      ]
    },
    {
      "id": "mixed_cargo",
      "stage": 4,
      "title": "混装的灵性材料",
      "actor": "market",
      "place": "market",
      "requires": [],
      "scene": {
        "before": "{actor:market}请你看一批混装货。几张收货单上的用途，都指向山上的同一类需求。",
        "inquiry": "{actor:market}请你看一批混装货。几张收货单上的用途，都指向山上的同一类需求。",
        "resolved": "{actor:market}请你看一批混装货。几张收货单上的用途，都指向山上的同一类需求。"
      },
      "choices": [
        {
          "id": "sort",
          "label": "先分清货物再问",
          "outcome": {
            "before": "你帮着分清货物，查到宗门内部有人持续收这一类灵材；买家姓名仍无可靠依据。",
            "inquiry": "你帮着分清货物，查到宗门内部有人持续收这一类灵材；买家姓名仍无可靠依据。",
            "resolved": "你帮着分清货物，查到宗门内部有人持续收这一类灵材；买家姓名仍无可靠依据。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "market",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "receipt",
          "label": "先核对公开收货凭据",
          "outcome": {
            "before": "你从能公开核对的凭据中找到了宗门联系，没有要求掌柜泄露无关客人的私事。",
            "inquiry": "你从能公开核对的凭据中找到了宗门联系，没有要求掌柜泄露无关客人的私事。",
            "resolved": "你从能公开核对的凭据中找到了宗门联系，没有要求掌柜泄露无关客人的私事。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "market",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "wait",
          "label": "问等货的人在等什么",
          "outcome": {
            "before": "你听了货主的交货经历，掌柜核对后确认这批货与山上需求有关。",
            "inquiry": "你听了货主的交货经历，掌柜核对后确认这批货与山上需求有关。",
            "resolved": "你听了货主的交货经历，掌柜核对后确认这批货与山上需求有关。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "market",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "bridgeEchoes": [
        {
          "bridge": "bridge_sealed_warehouse",
          "text": "你说起云集废货栈门上那张新封条，对面的人手上一顿：“封条这东西，货上也有人用——可商号的封法，不长那个样子。”"
        }
      ],
      "echoes": []
    },
    {
      "id": "family_letter",
      "stage": 4,
      "title": "叶家来信",
      "actor": "guide",
      "place": "market",
      "requires": [],
      "scene": {
        "before": "{actor:guide}收起家书，仍说坊市的门路没什么难懂。谈到山上买家时，他停了一下。",
        "inquiry": "{actor:guide}收起家书，仍说坊市的门路没什么难懂。谈到山上买家时，他停了一下。",
        "resolved": "{actor:guide}收起家书，仍说坊市的门路没什么难懂。谈到山上买家时，他停了一下。"
      },
      "choices": [
        {
          "id": "respect",
          "label": "不看家书，只问可核实的事",
          "outcome": {
            "before": "你尊重他的私事，他愿意把自己知道的收货联系说清，也承认不知道全部安排。",
            "inquiry": "你尊重他的私事，他愿意把自己知道的收货联系说清，也承认不知道全部安排。",
            "resolved": "你尊重他的私事，他愿意把自己知道的收货联系说清，也承认不知道全部安排。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "challenge",
          "label": "指出他也有不知道的部分",
          "outcome": {
            "before": "你拿出已经核实的凭据，他嘴硬了一阵，终于同意分清知道和猜到的事。",
            "inquiry": "你拿出已经核实的凭据，他嘴硬了一阵，终于同意分清知道和猜到的事。",
            "resolved": "你拿出已经核实的凭据，他嘴硬了一阵，终于同意分清知道和猜到的事。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "trust",
            "direction": "up"
          },
          "requires": [
            {
              "kind": "fact",
              "id": "supply_link"
            }
          ],
          "lockedText": "先核实封材用途，再拿凭据与他核对。"
        },
        {
          "id": "assist",
          "label": "一起整理买卖线索",
          "outcome": {
            "before": "你们把家里来信与公开交易分开，只记录可以核对的宗门联系。",
            "inquiry": "你们把家里来信与公开交易分开，只记录可以核对的宗门联系。",
            "resolved": "你们把家里来信与公开交易分开，只记录可以核对的宗门联系。"
          },
          "grants": [
            "market_link"
          ],
          "attitude": {
            "actor": "guide",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "arena"
      ]
    },
    {
      "id": "blue_shoe_sighting",
      "stage": 4,
      "title": "青布鞋的见闻",
      "actor": "market",
      "place": "market",
      "requires": [],
      "scene": {
        "before": "{actor:market}回想起收货人的装束：“青布鞋，底上没多少泥。”",
        "inquiry": "{actor:market}回想起收货人的装束：“青布鞋，底上没多少泥。”",
        "resolved": "{actor:market}回想起收货人的装束：“青布鞋，底上没多少泥。”"
      },
      "choices": [
        {
          "id": "ask",
          "label": "追问亲眼见到的细节",
          "outcome": {
            "before": "你记下时间、地点和装束，只把它当成待核实的联系。",
            "inquiry": "你记下时间、地点和装束，只把它当成待核实的联系。",
            "resolved": "你记下时间、地点和装束，只把它当成待核实的联系。"
          },
          "grants": [
            "blue_shoes"
          ]
        },
        {
          "id": "compare",
          "label": "与已核实的封材线索对照",
          "outcome": {
            "before": "你把装束、收货时间与已核实的封材用途分开对照，没有据此认定来人身份，更没有把不同见闻中的人当作同一人。",
            "inquiry": "你把装束、收货时间与已核实的封材用途分开对照，没有据此认定来人身份，更没有把不同见闻中的人当作同一人。",
            "resolved": "你把装束、收货时间与已核实的封材用途分开对照，没有据此认定来人身份，更没有把不同见闻中的人当作同一人。"
          },
          "grants": [
            "blue_shoes"
          ],
          "requires": [
            {
              "kind": "fact",
              "id": "supply_link"
            }
          ],
          "lockedText": "先核实封材用途，再对照这条见闻。"
        },
        {
          "id": "record",
          "label": "留在调查记录里",
          "outcome": {
            "before": "你把见闻单独记下，不把猜测传成已经查明的身份。",
            "inquiry": "你把见闻单独记下，不把猜测传成已经查明的身份。",
            "resolved": "你把见闻单独记下，不把猜测传成已经查明的身份。"
          },
          "grants": [
            "blue_shoes"
          ],
          "attitude": {
            "actor": "market",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "night_patrol",
      "stage": 5,
      "title": "挪动的旧路标",
      "actor": "guard",
      "place": "backhill",
      "requires": [],
      "scene": {
        "before": "{actor:guard}蹲在外围的路标前，指给你看：石桩被人往里挪了半尺。维护的人这阵子一直走一条更短的路。",
        "inquiry": "{actor:guard}把那块路标拨回原位，看了一眼，没吭声。查问已经开始，他不想多一句嘴，只把那条更短的路指给你看。",
        "resolved": "{actor:guard}把挪动过的路标重新钉回原位，桩根的土还是新的。那条更短的路已经封了，他每晚还是绕过去看一遍。"
      },
      "choices": [
        {
          "id": "restore",
          "label": "先协助恢复路标",
          "outcome": {
            "before": "你们恢复外围路标，再核对维护路线；仍遵守禁地门禁。",
            "inquiry": "你们恢复外围路标，再核对维护路线；仍遵守禁地门禁。",
            "resolved": "你们恢复外围路标，再核对维护路线；仍遵守禁地门禁。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "guard",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "log",
          "label": "核对公开值守记录",
          "outcome": {
            "before": "值守记录与临时维护交接相符，你发现长老一直在补维护缺口。",
            "inquiry": "值守记录与临时维护交接相符，你发现长老一直在补维护缺口。",
            "resolved": "值守记录与临时维护交接相符，你发现长老一直在补维护缺口。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "guard",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "ask",
          "label": "请他指出安全调查范围",
          "outcome": {
            "before": "林木划清安全边界，在可到达处说明维护人员连续值守的情况。",
            "inquiry": "林木划清安全边界，在可到达处说明维护人员连续值守的情况。",
            "resolved": "林木划清安全边界，在可到达处说明维护人员连续值守的情况。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "guard",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "ning_truth",
      "stage": 5,
      "title": "他究竟在撑什么",
      "actor": "ning",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "supply_link"
        }
      ],
      "scene": {
        "before": "你把已经核实的维护旁证放在桌上。{actor:ning}终于说，封材没有按期到，他一直在撑着，也还没查清是谁参与。",
        "inquiry": "你把已经核实的维护旁证放在桌上。{actor:ning}终于说，封材没有按期到，他一直在撑着，也还没查清是谁参与。",
        "resolved": "你核对维护记录，向宁守拙询问当时的艰难。他说明封材未到时自己如何维持、为何尚未查明参与者。"
      },
      "choices": [
        {
          "id": "time",
          "label": "先问还能撑多久",
          "outcome": {
            "before": "他说明眼前的危险与维护缺口，没有向你保证还能撑多少天。",
            "inquiry": "他说明眼前的危险与维护缺口，没有向你保证还能撑多少天。",
            "resolved": "他说明眼前的危险与维护缺口，没有向你保证还能撑多少天。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "ning",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "help",
          "label": "问自己能做什么",
          "outcome": {
            "before": "他给出可参与的安全维护事项，不把封印的责任全交给一个弟子。",
            "inquiry": "他给出可参与的安全维护事项，不把封印的责任全交给一个弟子。",
            "resolved": "他给出可参与的安全维护事项，不把封印的责任全交给一个弟子。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "ning",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "question",
          "label": "质问为什么一直隐瞒",
          "outcome": {
            "before": "他沉默片刻，承认你有理由问，却没有长篇辩解。眼前的情况仍向你说清。",
            "inquiry": "他沉默片刻，承认你有理由问，却没有长篇辩解。眼前的情况仍向你说清。",
            "resolved": "他沉默片刻，承认你有理由问，却没有长篇辩解。眼前的情况仍向你说清。"
          },
          "grants": [
            "ning_support"
          ]
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "entryhall"
      ]
    },
    {
      "id": "discipline_check",
      "stage": 5,
      "title": "没有查清，便不能定罪",
      "actor": "discipline",
      "place": "office",
      "requires": [],
      "scene": {
        "before": "{actor:discipline}正在核对出入和交接记录。他提醒你，异常与罪责不是同一份证据。",
        "inquiry": "{actor:discipline}正在核对出入和交接记录。他提醒你，异常与罪责不是同一份证据。",
        "resolved": "{actor:discipline}正在核对出入和交接记录。他提醒你，异常与罪责不是同一份证据。"
      },
      "choices": [
        {
          "id": "verify",
          "label": "帮助核对记录差异",
          "outcome": {
            "before": "你把亲历的部分补入核对，确认宁守拙持续维护，却没有查明截留者。",
            "inquiry": "你把亲历的部分补入核对，确认宁守拙持续维护，却没有查明截留者。",
            "resolved": "你把亲历的部分补入核对，确认宁守拙持续维护，却没有查明截留者。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "discipline",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "clarify",
          "label": "替被误认的弟子核实",
          "outcome": {
            "before": "你帮助排除一处误认，让调查不至于沿着闲话走偏。",
            "inquiry": "你帮助排除一处误认，让调查不至于沿着闲话走偏。",
            "resolved": "你帮助排除一处误认，让调查不至于沿着闲话走偏。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "discipline",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "reserve",
          "label": "保留不一致之处继续查",
          "outcome": {
            "before": "你将尚无解释的差异留作疑点，没有对外点名。",
            "inquiry": "你将尚无解释的差异留作疑点，没有对外点名。",
            "resolved": "你将尚无解释的差异留作疑点，没有对外点名。"
          },
          "grants": [
            "ning_support"
          ],
          "attitude": {
            "actor": "discipline",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "discipline"
      ]
    },
    {
      "id": "repair_bundle",
      "stage": 6,
      "title": "何四认得那种装法",
      "actor": "helper",
      "place": "garden",
      "requires": [],
      "scene": {
        "before": "{actor:helper}认出你描述的修补材料装法，想起韩照曾急着核对过同类材料的来处。",
        "inquiry": "{actor:helper}认出你描述的修补材料装法，想起韩照曾急着核对过同类材料的来处。",
        "resolved": "{actor:helper}认出你描述的修补材料装法，想起韩照曾急着核对过同类材料的来处。"
      },
      "choices": [
        {
          "id": "details",
          "label": "请他分清亲见与听闻",
          "outcome": {
            "before": "他把实际见过的交接说清，材料线索指向韩照，动机尚待当面求证。",
            "inquiry": "他把实际见过的交接说清，材料线索指向韩照，动机尚待当面求证。",
            "resolved": "他把实际见过的交接说清，材料线索指向韩照，动机尚待当面求证。"
          },
          "grants": [
            "repair_trace"
          ],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "together",
          "label": "约他一同核实记录",
          "outcome": {
            "before": "你们核对材料规格与临时领取记录，把指向韩照的旁证记下。",
            "inquiry": "你们核对材料规格与临时领取记录，把指向韩照的旁证记下。",
            "resolved": "你们核对材料规格与临时领取记录，把指向韩照的旁证记下。"
          },
          "grants": [
            "repair_trace"
          ],
          "attitude": {
            "actor": "helper",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "quiet",
          "label": "先记录，不传播姓名",
          "outcome": {
            "before": "何四赞同先核实。他愿意把自己亲见的部分单独作说明。",
            "inquiry": "何四赞同先核实。他愿意把自己亲见的部分单独作说明。",
            "resolved": "何四赞同先核实。他愿意把自己亲见的部分单独作说明。"
          },
          "grants": [
            "repair_trace"
          ],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": [
        {
          "event": "leaking_roof",
          "choice": "neighbor",
          "text": "何四记得你帮邻屋修窗：“先把事情做稳，再说别的。你那回就是这么办的。”"
        }
      ],
      "alternatePlaces": [
        "chores"
      ]
    },
    {
      "id": "late_light",
      "stage": 6,
      "title": "沈青禾记下的灯",
      "actor": "reader",
      "place": "library",
      "requires": [],
      "scene": {
        "before": "{actor:reader}保存着外围灯光出现的时辰。那几次灯亮之后，异常仍在加重。",
        "inquiry": "{actor:reader}保存着外围灯光出现的时辰。那几次灯亮之后，异常仍在加重。",
        "resolved": "{actor:reader}保存着外围灯光出现的时辰。那几次灯亮之后，异常仍在加重。"
      },
      "choices": [
        {
          "id": "timeline",
          "label": "一起排出前后顺序",
          "outcome": {
            "before": "你们确认那些行动发生在异常加重之后，而且没有阻止后续恶化。",
            "inquiry": "你们确认那些行动发生在异常加重之后，而且没有阻止后续恶化。",
            "resolved": "你们确认那些行动发生在异常加重之后，而且没有阻止后续恶化。"
          },
          "grants": [
            "repair_failure"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "scope",
          "label": "只核实她亲眼见到的部分",
          "outcome": {
            "before": "你没有替她补出未见的人影，仍能确认私下补救没有奏效。",
            "inquiry": "你没有替她补出未见的人影，仍能确认私下补救没有奏效。",
            "resolved": "你没有替她补出未见的人影，仍能确认私下补救没有奏效。"
          },
          "grants": [
            "repair_failure"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "company",
          "label": "请她陪同核对",
          "outcome": {
            "before": "她愿意说明自己的见闻，提醒你灯光只能证明有人做过事，不能单独定罪。",
            "inquiry": "她愿意说明自己的见闻，提醒你灯光只能证明有人做过事，不能单独定罪。",
            "resolved": "她愿意说明自己的见闻，提醒你灯光只能证明有人做过事，不能单独定罪。"
          },
          "grants": [
            "repair_failure"
          ],
          "attitude": {
            "actor": "reader",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "echoes": []
    },
    {
      "id": "failed_material",
      "stage": 6,
      "title": "器房留样与临时领材",
      "actor": "forger",
      "place": "forge",
      "requires": [],
      "scene": {
        "before": "{actor:forger}拿出临时领材记录和退回留样。规格吻合韩照试过的修补办法，效果却不如所想。",
        "inquiry": "{actor:forger}拿出临时领材记录和退回留样。规格吻合韩照试过的修补办法，效果却不如所想。",
        "resolved": "{actor:forger}拿出临时领材记录和退回留样。规格吻合韩照试过的修补办法，效果却不如所想。"
      },
      "choices": [
        {
          "id": "method",
          "label": "问材料为什么失效",
          "outcome": {
            "before": "你了解修补办法的问题，记录表明韩照领取了同类材料，而补救没能稳住局面。",
            "inquiry": "你了解修补办法的问题，记录表明韩照领取了同类材料，而补救没能稳住局面。",
            "resolved": "你了解修补办法的问题，记录表明韩照领取了同类材料，而补救没能稳住局面。"
          },
          "grants": [
            "repair_trace",
            "repair_failure"
          ],
          "attitude": {
            "actor": "forger",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "record",
          "label": "把领取与退回记录对照",
          "outcome": {
            "before": "两份记录补齐了行动经过，没有替韩照推定动机。",
            "inquiry": "两份记录补齐了行动经过，没有替韩照推定动机。",
            "resolved": "两份记录补齐了行动经过，没有替韩照推定动机。"
          },
          "grants": [
            "repair_trace",
            "repair_failure"
          ],
          "attitude": {
            "actor": "forger",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "witness",
          "label": "请师傅核实可作证的部分",
          "outcome": {
            "before": "他只确认材料与记录中的事实，同意你去找韩照听解释。",
            "inquiry": "他只确认材料与记录中的事实，同意你去找韩照听解释。",
            "resolved": "他只确认材料与记录中的事实，同意你去找韩照听解释。"
          },
          "grants": [
            "repair_trace",
            "repair_failure"
          ],
          "attitude": {
            "actor": "forger",
            "axis": "familiarity",
            "direction": "up"
          }
        }
      ],
      "bridgeEchoes": [
        {
          "bridge": "bridge_sealed_box",
          "text": "你把破庙石匣上那道封纹描给鲁铁看。他盯着留样看了半晌：“这路纹，不是镇上铁匠打得出来的。”"
        }
      ],
      "echoes": []
    },
    {
      "id": "han_cleanup",
      "stage": 7,
      "title": "说清楚，再收拾",
      "actor": "han",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "repair_trace"
        },
        {
          "kind": "fact",
          "id": "repair_failure"
        }
      ],
      "scene": {
        "before": "{actor:han}正在整理失效材料。你已经查到领取记录与补救失败的经过，他不能再只说是寻常差事。",
        "inquiry": "{actor:han}正在整理失效材料。你已经查到领取记录与补救失败的经过，他不能再只说是寻常差事。",
        "resolved": "你带着补救记录来核对。韩照仍须向你解释当时的判断与失败；封印平息不代替责任查问。"
      },
      "choices": [
        {
          "id": "help",
          "label": "搭手收拾，再听解释",
          "outcome": {
            "before": "你帮他把材料理清，没有答应替他瞒住参与截留的责任。",
            "inquiry": "你帮他把材料理清，没有答应替他瞒住参与截留的责任。",
            "resolved": "你帮他把材料理清，没有答应替他瞒住参与截留的责任。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "affinity",
            "direction": "up"
          }
        },
        {
          "id": "first",
          "label": "要求先说清楚",
          "outcome": {
            "before": "你请他先把知情与参与的部分讲清，收拾材料可以稍后。",
            "inquiry": "你请他先把知情与参与的部分讲清，收拾材料可以稍后。",
            "resolved": "你请他先把知情与参与的部分讲清，收拾材料可以稍后。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "witness",
          "label": "让知情同门核实旁证",
          "outcome": {
            "before": "你只请同门核实亲历部分，把承认责任的话留给韩照自己说。",
            "inquiry": "你只请同门核实亲历部分，把承认责任的话留给韩照自己说。",
            "resolved": "你只请同门核实亲历部分，把承认责任的话留给韩照自己说。"
          },
          "grants": []
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "quarters"
      ]
    },
    {
      "id": "han_confession",
      "stage": 7,
      "title": "我以为收得住",
      "actor": "han",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "repair_trace"
        },
        {
          "kind": "fact",
          "id": "repair_failure"
        }
      ],
      "scene": {
        "before": "{actor:han}不再编借口：“封材被留下，我知道。后山会松动，我也知道。可我以为还能收得住……后来那几趟，我不是去借力，是去堵住它。没堵住。”",
        "inquiry": "查问已经开始，韩照仍向你亲口承认知情参与与补救失败。",
        "resolved": "韩照向你说明当时知情参与、独自补救失败的经过，没有把已经完成的平息说成正在发生。"
      },
      "choices": [
        {
          "id": "accompany",
          "label": "这话不该只对我说，我陪你去",
          "outcome": {
            "before": "你决定陪韩照亲自说明，由他承担解释与承认责任的事。",
            "inquiry": "查问已经开始，你愿意陪他把尚未说明的部分说清。",
            "resolved": "你愿意陪韩照补充当时的经过；封印已平息，责任仍须由宗门正式查问。"
          },
          "grants": [
            "han_admission"
          ],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          },
          "sharedRequest": "inquiry"
        },
        {
          "id": "report",
          "label": "我不能替你瞒，由我报告",
          "outcome": {
            "before": "你决定将核实过的证据正式交给宁守拙，不替韩照承担隐瞒。",
            "inquiry": "你决定将证据补入正在进行的查问，亲历与听闻分开记录。",
            "resolved": "你决定将新核实的旁证交给宁守拙；宗门查问与处置须分别核实，不因封印平息而推定已经完成。"
          },
          "grants": [
            "han_admission"
          ],
          "sharedRequest": "inquiry"
        },
        {
          "id": "urgent",
          "label": "先压住眼前的险，之后说清",
          "outcome": {
            "before": "你愿意先参与救急，但明确要求事后正式交代，韩照答应了。",
            "inquiry": "你愿意先补应急缺口，也明确已有查问不能因此搁置。",
            "resolved": "眼前危局已经过去，你愿意参与维护，同时要求韩照完成责任交代。"
          },
          "grants": [
            "han_admission"
          ],
          "attitude": {
            "actor": "han",
            "axis": "affinity",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "quarters"
      ]
    },
    {
      "id": "rival_return",
      "stage": 10,
      "title": "下一回练功",
      "actor": "rival",
      "place": "training",
      "alternatePlaces": ["arena"],
      "requires": [
        {
          "kind": "seal_resolved"
        }
      ],
      "scene": {
        "before": "陆远舟重新安排练功。他知道山上的异常不是一个人不够用功，也想把自己的路走稳。",
        "inquiry": "陆远舟重新安排练功。他知道山上的异常不是一个人不够用功，也想把自己的路走稳。",
        "resolved": "陆远舟重新安排练功。他知道山上的异常不是一个人不够用功，也想把自己的路走稳。"
      },
      "choices": [
        {
          "id": "practice",
          "label": "约好下一回一起练",
          "outcome": {
            "before": "你答应下回一起练功，陆远舟与你约好了相见的地方。",
            "inquiry": "你答应下回一起练功，陆远舟与你约好了相见的地方。",
            "resolved": "你答应下回一起练功，陆远舟与你约好了相见的地方。"
          },
          "grants": []
        },
        {
          "id": "facts",
          "label": "分享已核实的维护消息",
          "outcome": {
            "before": "你只分享公开维护状况，没有替他包办修炼。",
            "inquiry": "你只分享公开维护状况，没有替他包办修炼。",
            "resolved": "你只分享公开维护状况，没有替他包办修炼。"
          },
          "grants": []
        },
        {
          "id": "distance",
          "label": "道声平安，仍各自修行",
          "outcome": {
            "before": "你尊重他的修行节奏，没有许下不打算履行的约定。",
            "inquiry": "你尊重他的修行节奏，没有许下不打算履行的约定。",
            "resolved": "你尊重他的修行节奏，没有许下不打算履行的约定。"
          },
          "grants": []
        }
      ],
      "echoes": [
        {
          "event": "slow_training",
          "choice": "comfort",
          "text": "陆远舟记得你曾先听他把难处说完。"
        }
      ]
    },
    {
      "id": "emergency_handover",
      "stage": 8,
      "title": "应急交接的缺口",
      "actor": "helper",
      "place": "garden",
      "requires": [],
      "scene": {
        "before": "{actor:helper}核对药园和膳堂的交接，问你愿不愿意帮着把遗漏之处对清。",
        "inquiry": "{actor:helper}核对药园和膳堂的交接，眼睛时不时往事务堂那边瞟，问你愿不愿意帮着把遗漏之处对清。",
        "resolved": "封印已平，何四在核对后续维护交接。你可以补上遗漏，不必假装再做一场救急。"
      },
      "choices": [
        {
          "id": "supplies",
          "label": "协助核对补给去向",
          "outcome": {
            "before": "你答应协助核对补给去向，何四将需要核对的交接处逐一告诉你。",
            "inquiry": "你答应协助核对补给去向，何四将需要核对的交接处逐一告诉你。",
            "resolved": "你答应协助核对补给去向，何四将需要核对的交接处逐一告诉你。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "patrol",
          "label": "约好协助外围巡查",
          "outcome": {
            "before": "你明确愿意承担安全范围内的巡查，何四把可核对的交接处告诉你。",
            "inquiry": "你明确愿意承担安全范围内的巡查，何四把可核对的交接处告诉你。",
            "resolved": "你明确愿意承担安全范围内的巡查，何四把可核对的交接处告诉你。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "people",
          "label": "帮忙联系缺席的接手人",
          "outcome": {
            "before": "你协助把接手安排说清，不替别的弟子接任务或承诺完成。",
            "inquiry": "你协助把接手安排说清，不替别的弟子接任务或承诺完成。",
            "resolved": "你协助把接手安排说清，不替别的弟子接任务或承诺完成。"
          },
          "grants": [],
          "attitude": {
            "actor": "helper",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "chores"
      ]
    },
    {
      "id": "two_sides",
      "stage": 8,
      "title": "各自想保住的东西",
      "actor": "ning",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "han_admission"
        }
      ],
      "scene": {
        "before": "你听清了两派分歧：照旧加固能够稳住眼前，寻找新出路则需要让风险由众人知情承担。",
        "inquiry": "你听清了两派的分歧。{actor:ning}把话说得很慢，像每一句都先掂过：照旧加固能稳住眼前，另寻出路，就得让风险由众人知情去担。",
        "resolved": "眼前危局已过，你与宁守拙谈的是今后的维护与研究如何安排。"
      },
      "choices": [
        {
          "id": "maintain",
          "label": "先支持照旧加固",
          "outcome": {
            "before": "你表达支持眼前维护的立场，宁守拙记下你的态度。",
            "inquiry": "你表达支持眼前维护的立场，宁守拙记下你的态度。",
            "resolved": "你表达支持眼前维护的立场，宁守拙记下你的态度。"
          },
          "grants": [
            "two_views"
          ],
          "attitude": {
            "actor": "ning",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "research",
          "label": "以后应公开研究新办法",
          "outcome": {
            "before": "你主张公开核实再谈新办法，没有替韩照擅自借力背书。",
            "inquiry": "你主张公开核实再谈新办法，没有替韩照擅自借力背书。",
            "resolved": "你主张公开核实再谈新办法，没有替韩照擅自借力背书。"
          },
          "grants": [
            "two_views"
          ]
        },
        {
          "id": "neutral",
          "label": "暂不站队，先处理危险",
          "outcome": {
            "before": "你愿意按实际需要做事，不把救急等同于加入某一派。",
            "inquiry": "你愿意按实际需要做事，不把救急等同于加入某一派。",
            "resolved": "你愿意按实际需要做事，不把救急等同于加入某一派。"
          },
          "grants": [
            "two_views"
          ]
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "entryhall"
      ]
    },
    {
      "id": "li_purpose",
      "stage": 8,
      "title": "李慕白追查的方向",
      "actor": "li",
      "place": "backhill",
      "requires": [],
      "scene": {
        "before": "{actor:li}核对后山痕迹，确认封印中的东西会消耗灵气。他一直在追查松动的原因。",
        "inquiry": "{actor:li}蹲在后山的痕迹前，指尖按进土里。封印中的东西会消耗灵气，这一点他现在敢说了；松动的缘由，他还在查。查问进行中，他说得比平时更谨慎。",
        "resolved": "李慕白核对平息后的痕迹，说明自己当时追查的方向：它会消耗灵气，本体仍未揭开。"
      },
      "choices": [
        {
          "id": "evidence",
          "label": "只问证据支持到哪里",
          "outcome": {
            "before": "他确认食灵现象，仍不解释本体；你没有拿推测当答案。",
            "inquiry": "他确认食灵现象，仍不解释本体；你没有拿推测当答案。",
            "resolved": "他确认食灵现象，仍不解释本体；你没有拿推测当答案。"
          },
          "grants": [
            "borrowed_power"
          ]
        },
        {
          "id": "purpose",
          "label": "问他为何追查此事",
          "outcome": {
            "before": "他承认自己在追查封印，只带过一句：“那一招我输得不冤。”半招的详情仍未透露。",
            "inquiry": "他承认自己在追查封印，只带过一句：“那一招我输得不冤。”半招的详情仍未透露。",
            "resolved": "他承认自己在追查封印，只带过一句：“那一招我输得不冤。”半招的详情仍未透露。"
          },
          "grants": [
            "borrowed_power"
          ]
        },
        {
          "id": "support",
          "label": "说明自己的亲历供他核对",
          "outcome": {
            "before": "你把亲历交给他核对，他承认玩家的实际参与，没有编出未做过的事。",
            "inquiry": "你把亲历交给他核对，他承认玩家的实际参与，没有编出未做过的事。",
            "resolved": "你把亲历交给他核对，他承认玩家的实际参与，没有编出未做过的事。"
          },
          "grants": [
            "borrowed_power"
          ],
          "attitude": {
            "actor": "li",
            "axis": "trust",
            "direction": "up"
          },
          "requires": [
            {
              "kind": "participation"
            }
          ]
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "li_visit",
        "li_temple",
        "li_inn",
        "li_town"
      ]
    },
    {
      "id": "shared_support",
      "stage": 9,
      "title": "众人各有一份出力",
      "actor": "rival",
      "place": "arena",
      "requires": [],
      "scene": {
        "before": "{actor:rival}准备承担自己的差事，问你这回打算怎样参与。",
        "inquiry": "{actor:rival}准备承担自己的差事，把木剑往肩上一扛，问你这回打算怎样参与。查问的事他一个字没提，神情却比平日沉。",
        "resolved": "陆远舟问你是否愿意参加后续维护。“那一夜已经过去，往后的轮值还得有人来。”"
      },
      "choices": [
        {
          "id": "suppress",
          "label": "按资格去压封印",
          "outcome": {
            "before": "你选择直接参与压封印；实际出力、胜负与贡献必须来自后山真实结算。",
            "inquiry": "你选择直接参与压封印；实际出力、胜负与贡献必须来自后山真实结算。",
            "resolved": "你选择直接参与压封印；实际出力、胜负与贡献必须来自后山真实结算。"
          },
          "grants": [],
          "attitude": {
            "actor": "rival",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "materials",
          "label": "承担维护材料交接",
          "outcome": {
            "before": "你答应承担材料交接，准备先去问清所缺物料和送交地点。",
            "inquiry": "你答应承担材料交接，准备先去问清所缺物料和送交地点。",
            "resolved": "你答应承担材料交接，准备先去问清所缺物料和送交地点。"
          },
          "grants": [],
          "attitude": {
            "actor": "rival",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "outside",
          "label": "承担外围支援",
          "outcome": {
            "before": "你答应在外围支援，先去确认巡查范围与交接的人。",
            "inquiry": "你答应在外围支援，先去确认巡查范围与交接的人。",
            "resolved": "你答应在外围支援，先去确认巡查范围与交接的人。"
          },
          "grants": [],
          "attitude": {
            "actor": "rival",
            "axis": "trust",
            "direction": "up"
          }
        }
      ],
      "echoes": [
        {
          "event": "slow_training",
          "choice": "comfort",
          "text": "陆远舟说：“那回你听我把话说完。这回我也听你说，咱们各做一份。”"
        }
      ]
    },
    {
      "id": "later_maintenance",
      "stage": 9,
      "title": "平息后仍要维护",
      "actor": "han",
      "place": "office",
      "requires": [
        {
          "kind": "seal_resolved"
        },
        {
          "kind": "fact",
          "id": "han_admission"
        }
      ],
      "scene": {
        "before": "{actor:han}还在整理维护安排。他承认瞒着众人冒险是自己的错，愿意承担补救与查问。",
        "inquiry": "{actor:han}还在整理维护安排，手边压着执法堂的问话单。他承认瞒着众人冒险是自己的错，愿意承担补救与查问。",
        "resolved": "韩照已被撤去相关差事，仍在参与加固与接受查问。你可以决定与他的往来方式。"
      },
      "choices": [
        {
          "id": "work",
          "label": "愿意与他一同做后续维护",
          "outcome": {
            "before": "你愿意共同做事，但没有替他免去已经确定的责任。",
            "inquiry": "你愿意共同做事，但没有替他免去已经确定的责任。",
            "resolved": "你愿意共同做事，但没有替他免去已经确定的责任。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "affinity",
            "direction": "up"
          }
        },
        {
          "id": "account",
          "label": "先要求交代与记录完整",
          "outcome": {
            "before": "你要求亲历、物资去向和补救失败分别记录，韩照答应核实。",
            "inquiry": "你要求亲历、物资去向和补救失败分别记录，韩照答应核实。",
            "resolved": "你要求亲历、物资去向和补救失败分别记录，韩照答应核实。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "separate",
          "label": "各做各的，保持距离",
          "outcome": {
            "before": "你愿意维护宗门，却不承诺继续与他同行。",
            "inquiry": "你愿意维护宗门，却不承诺继续与他同行。",
            "resolved": "你愿意维护宗门，却不承诺继续与他同行。"
          },
          "grants": []
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "quarters"
      ]
    },
    {
      "id": "nine_layer_letter",
      "stage": 9,
      "title": "筑基前夜的线索委托",
      "actor": "guide",
      "place": "market",
      "requires": [],
      "scene": {
        "before": "{actor:guide}替你核对一份筑基材料的线索记录，坦言它只能指路，不能替你走完筑基。",
        "inquiry": "{actor:guide}替你核对一份筑基材料的线索记录，坦言它只能指路，不能替你走完筑基。他说话比平日慢，像在掂量哪些话眼下能说。",
        "resolved": "封印已平，叶知秋与你核对筑基前夜的线索。新的修行仍在眼前，这份记录没有替你突破。"
      },
      "choices": [
        {
          "id": "verify",
          "label": "先核实材料线索",
          "outcome": {
            "before": "你核对了公开记录中的材料来处，准备沿这条线索继续查问。",
            "inquiry": "你核对了公开记录中的材料来处，准备沿这条线索继续查问。",
            "resolved": "你核对了公开记录中的材料来处，准备沿这条线索继续查问。"
          },
          "grants": [],
          "attitude": {
            "actor": "guide",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "joint",
          "label": "和他分头核对",
          "outcome": {
            "before": "你们约定核对不同来源，再把可靠部分汇总，不许诺凭这一份记录就能筑基。",
            "inquiry": "你们约定核对不同来源，再把可靠部分汇总，不许诺凭这一份记录就能筑基。",
            "resolved": "你们约定核对不同来源，再把可靠部分汇总，不许诺凭这一份记录就能筑基。"
          },
          "grants": [],
          "attitude": {
            "actor": "guide",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "reserve",
          "label": "先把待核实部分记清",
          "outcome": {
            "before": "你把可用线索与待核实部分分开，九层的境界事件仍需亲自完成。",
            "inquiry": "你把可用线索与待核实部分分开，九层的境界事件仍需亲自完成。",
            "resolved": "你把可用线索与待核实部分分开，九层的境界事件仍需亲自完成。"
          },
          "grants": []
        }
      ],
      "echoes": [
        {
          "event": "family_letter",
          "choice": "respect",
          "text": "叶知秋记得你没有追问家书私事，这回主动把知道和不知道的部分分开。"
        }
      ],
      "alternatePlaces": [
        "arena"
      ]
    },
    {
      "id": "maintenance_notice",
      "stage": 10,
      "title": "告示上的落款",
      "actor": "ning",
      "place": "office",
      "alternatePlaces": ["entryhall"],
      "requires": [
        {
          "kind": "seal_resolved"
        }
      ],
      "scene": {
        "before": "事务堂贴出维护告示，列清封印状况、封材缺口和维护安排，落款是{actor:ning}。",
        "inquiry": "事务堂贴出的维护告示添了一栏：查问进行中，责任另行公示。落款仍是{actor:ning}，笔画比往常重。",
        "resolved": "事务堂贴出维护告示，眼前的危局已不在榜上，只列封材缺口和往后的轮值安排，落款是{actor:ning}。"
      },
      "choices": [
        {
          "id": "read",
          "label": "认真核对公开维护消息",
          "outcome": {
            "before": "你看清维护状况与安全范围，知道宁守拙开始让弟子知情；禁地门禁仍在。",
            "inquiry": "你看清维护状况与安全范围，知道宁守拙开始让弟子知情；禁地门禁仍在。",
            "resolved": "你看清维护状况与安全范围，知道宁守拙开始让弟子知情；禁地门禁仍在。"
          },
          "grants": [
            "shared_resolution",
            "maintenance_public"
          ]
        },
        {
          "id": "clarify",
          "label": "询问轮值与安全边界",
          "outcome": {
            "before": "宁守拙简短答清谁负责说明、哪里可以参与，让实际安排代替长篇解释。",
            "inquiry": "宁守拙简短答清谁负责说明、哪里可以参与，让实际安排代替长篇解释。",
            "resolved": "宁守拙简短答清谁负责说明、哪里可以参与，让实际安排代替长篇解释。"
          },
          "grants": [
            "shared_resolution",
            "maintenance_public"
          ],
          "attitude": {
            "actor": "ning",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "record",
          "label": "把公开变化记在手记里",
          "outcome": {
            "before": "你记下告示的实际变化，没有把未公开的宗主底牌写进自己的推测。",
            "inquiry": "你记下告示的实际变化，没有把未公开的宗主底牌写进自己的推测。",
            "resolved": "你记下告示的实际变化，没有把未公开的宗主底牌写进自己的推测。"
          },
          "grants": [
            "shared_resolution",
            "maintenance_public"
          ]
        }
      ],
      "echoes": [
        {
          "event": "ning_truth",
          "choice": "question",
          "text": "你想起当初问过的那句话。如今维护告示把能公开的危险写清了。"
        }
      ]
    },
    {
      "id": "han_aftercare",
      "stage": 10,
      "title": "补上的那一份责任",
      "actor": "han",
      "place": "office",
      "requires": [
        {
          "kind": "seal_resolved"
        },
        {
          "kind": "fact",
          "id": "han_admission"
        }
      ],
      "scene": {
        "before": "{actor:han}被撤去相关差事、接受查问，仍留宗参与加固：“这回是我错了。该说的，我会说清；该补的，我会补上。可往后的路，我还是想找——下次不会再瞒着你们。”",
        "inquiry": "{actor:han}被撤去相关差事、正在接受查问，仍留宗参与加固：“该说的，我会说清；该补的，我会补上。”他顿了顿，“往后的路……等查问完了再说。”",
        "resolved": "{actor:han}被撤去相关差事、查问已毕，仍留宗参与加固：“这回是我错了。该说的，我已说清；该补的，我在补。可往后的路，我还是想找——下次不会再瞒着你们。”"
      },
      "choices": [
        {
          "id": "listen",
          "label": "以后愿意听，但须把风险说清",
          "outcome": {
            "before": "你愿意继续听他的想法，要求知情与核实先行；这不是替他撤销责任。",
            "inquiry": "你愿意继续听他的想法，要求知情与核实先行；这不是替他撤销责任。",
            "resolved": "你愿意继续听他的想法，要求知情与核实先行；这不是替他撤销责任。"
          },
          "grants": [
            "han_accountability"
          ],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "repair",
          "label": "先把这回责任补完",
          "outcome": {
            "before": "你要求他先落实查问与加固，再谈下一条路。他答应不把新想法当借口。",
            "inquiry": "你要求他先落实查问与加固，再谈下一条路。他答应不把新想法当借口。",
            "resolved": "你要求他先落实查问与加固，再谈下一条路。他答应不把新想法当借口。"
          },
          "grants": [
            "han_accountability"
          ],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "distance",
          "label": "听到认错，仍保持距离",
          "outcome": {
            "before": "你接受他应承担责任的事实，没有承诺恢复原来的亲近。",
            "inquiry": "你接受他应承担责任的事实，没有承诺恢复原来的亲近。",
            "resolved": "你接受他应承担责任的事实，没有承诺恢复原来的亲近。"
          },
          "grants": [
            "han_accountability"
          ]
        }
      ],
      "echoes": [
        {
          "event": "han_confession",
          "choice": "accompany",
          "text": "韩照记得是你陪他亲口说明：“你没替我说，我该认的自己认了。”"
        },
        {
          "event": "han_confession",
          "choice": "report",
          "text": "韩照起初难堪，后来承认：“你没有替我瞒的义务。”"
        },
        {
          "event": "han_confession",
          "choice": "urgent",
          "text": "韩照说：“救急归救急。答应你事后说清，我不会拿一起做过事来抵。”"
        },
        {
          "event": "two_sides",
          "choice": "research",
          "text": "韩照回应你的立场：“想新办法可以，但得让人知情。这回我把这一步省了。”"
        }
      ]
    },
    {
      "id": "south_silhouette",
      "stage": 10,
      "title": "青布鞋与退货信",
      "actor": "market",
      "place": "market",
      "requires": [
        {
          "kind": "seal_resolved"
        }
      ],
      "scene": {
        "before": "一人从坊市收走退货信。你只看见青布鞋和离开的背影，听见一句：“山上的买卖停了。人还会来。”",
        "inquiry": "一人从坊市收走退货信。你只看见青布鞋和离开的背影，听见一句：“山上的买卖停了。人还会来。”",
        "resolved": "一人从坊市收走退货信。你只看见青布鞋和离开的背影，听见一句：“山上的买卖停了。人还会来。”"
      },
      "choices": [
        {
          "id": "observe",
          "label": "记下亲眼所见",
          "outcome": {
            "before": "你记下信件交接与背影，没有据装束认定身份。",
            "inquiry": "你记下信件交接与背影，没有据装束认定身份。",
            "resolved": "你记下信件交接与背影，没有据装束认定身份。"
          },
          "grants": [
            "south_hint"
          ]
        },
        {
          "id": "ask",
          "label": "问掌柜能核实的部分",
          "outcome": {
            "before": "掌柜只确认有人取走退货信，不替你揭开来人的姓名。",
            "inquiry": "掌柜只确认有人取走退货信，不替你揭开来人的姓名。",
            "resolved": "掌柜只确认有人取走退货信，不替你揭开来人的姓名。"
          },
          "grants": [
            "south_hint"
          ],
          "attitude": {
            "actor": "market",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "leave",
          "label": "带着疑问回山",
          "outcome": {
            "before": "你把这一幕与旧案并列，仍将未知身份留作后面的疑问。",
            "inquiry": "你把这一幕与旧案并列，仍将未知身份留作后面的疑问。",
            "resolved": "你把这一幕与旧案并列，仍将未知身份留作后面的疑问。"
          },
          "grants": [
            "south_hint"
          ]
        }
      ],
      "echoes": []
    },
    {
      "id": "saved_meal",
      "stage": 1,
      "title": "留下的一碗饭",
      "actor": "cook",
      "place": "canteen",
      "requires": [],
      "scene": {
        "before": "你来得晚，灶上仍温着饭。桂嫂问你是不是还不认得路。",
        "inquiry": "你来得晚，灶上仍温着饭。桂嫂问你是不是还不认得路。",
        "resolved": "你来得晚，灶上仍温着饭。桂嫂问你是不是还不认得路。"
      },
      "choices": [
        {
          "id": "explain",
          "label": "说明忙乱",
          "outcome": {
            "before": "你讲清缘由，她告诉你膳堂时辰。",
            "inquiry": "你讲清缘由，她告诉你膳堂时辰。",
            "resolved": "你讲清缘由，她告诉你膳堂时辰。"
          },
          "grants": [],
          "attitude": {
            "actor": "cook",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "tidy",
          "label": "吃完帮着收拾",
          "outcome": {
            "before": "你把碗盏收齐，她记下了这次帮忙。",
            "inquiry": "你把碗盏收齐，她记下了这次帮忙。",
            "resolved": "你把碗盏收齐，她记下了这次帮忙。"
          },
          "grants": [],
          "attitude": {
            "actor": "cook",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "thank",
          "label": "道谢，明日早些来",
          "outcome": {
            "before": "你认真道谢，没有随口许诺。",
            "inquiry": "你认真道谢，没有随口许诺。",
            "resolved": "你认真道谢，没有随口许诺。"
          },
          "grants": []
        }
      ],
      "echoes": []
    },
    {
      "id": "respectful_question",
      "stage": 7,
      "title": "你究竟知道多少",
      "actor": "han",
      "place": "office",
      "requires": [
        {
          "kind": "fact",
          "id": "han_admission"
        }
      ],
      "scene": {
        "before": "韩照承认自己的参与，也承认不知道完整的南边交易安排。",
        "inquiry": "韩照承认自己的参与，也承认不知道完整的南边交易安排。",
        "resolved": "韩照承认自己的参与，也承认不知道完整的南边交易安排。"
      },
      "choices": [
        {
          "id": "bounds",
          "label": "问清所知界限",
          "outcome": {
            "before": "他说清知道与不知道的部分，不点名未查明的雇主。",
            "inquiry": "他说清知道与不知道的部分，不点名未查明的雇主。",
            "resolved": "他说清知道与不知道的部分，不点名未查明的雇主。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "trust",
            "direction": "up"
          }
        },
        {
          "id": "motive",
          "label": "问为什么仍相信借力",
          "outcome": {
            "before": "他仍相信新出路，承认这不能成为隐瞒风险的理由。",
            "inquiry": "他仍相信新出路，承认这不能成为隐瞒风险的理由。",
            "resolved": "他仍相信新出路，承认这不能成为隐瞒风险的理由。"
          },
          "grants": [],
          "attitude": {
            "actor": "han",
            "axis": "familiarity",
            "direction": "up"
          }
        },
        {
          "id": "distance",
          "label": "保留自己的判断",
          "outcome": {
            "before": "你听完解释，没有许诺原谅。",
            "inquiry": "你听完解释，没有许诺原谅。",
            "resolved": "你听完解释，没有许诺原谅。"
          },
          "grants": []
        }
      ],
      "echoes": [],
      "alternatePlaces": [
        "quarters"
      ]
    },
    {
      "id": "power_records",
      "stage": 8,
      "title": "公开留样里的食灵现象",
      "actor": "librarian",
      "place": "library",
      "requires": [
        {
          "kind": "fact",
          "id": "han_admission"
        }
      ],
      "scene": {
        "before": "{actor:librarian}取出可公开核对的维护留样记录。记录说明封印内的变化会消耗灵气，不能据此认定其本体或雇主。",
        "inquiry": "{actor:librarian}取出可公开核对的维护留样记录。记录说明封印内的变化会消耗灵气，不能据此认定其本体或雇主。",
        "resolved": "{actor:librarian}取出可公开核对的维护留样记录。记录说明封印内的变化会消耗灵气，不能据此认定其本体或雇主。"
      },
      "choices": [
        {
          "id": "samples",
          "label": "核对留样前后变化",
          "outcome": {
            "before": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "inquiry": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "resolved": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。"
          },
          "grants": [
            "borrowed_power"
          ]
        },
        {
          "id": "scope",
          "label": "问清记录能证明什么",
          "outcome": {
            "before": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "inquiry": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "resolved": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。"
          },
          "grants": [
            "borrowed_power"
          ]
        },
        {
          "id": "separate",
          "label": "分开记录现象与猜测",
          "outcome": {
            "before": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "inquiry": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。",
            "resolved": "你当面核对公开留样与记录，确认食灵现象以及曾有人尝试借力；封印之物的本体与雇主仍未知。"
          },
          "grants": [
            "borrowed_power"
          ]
        }
      ],
      "echoes": []
    }
  ],
  "arcs": [
    {
      "actor": "helper",
      "events": [
        "leaking_roof",
        "repair_bundle",
        "emergency_handover"
      ],
      "summary": "共修住处→交接旁证→应急或维护联络"
    },
    {
      "actor": "reader",
      "events": [
        "old_map",
        "late_light",
        "reader_return"
      ],
      "summary": "查残图→核对夜灯→平息后补全记录"
    },
    {
      "actor": "rival",
      "events": [
        "slow_training",
        "shared_support",
        "rival_return"
      ],
      "summary": "听困境→参与支援→回访修炼"
    },
    {
      "actor": "guide",
      "events": [
        "town_ledger",
        "family_letter",
        "nine_layer_letter"
      ],
      "summary": "坊市引路→来信与立场→筑基前夜线索"
    },
    {
      "actor": "han",
      "events": [
        "han_cleanup",
        "han_confession",
        "han_aftercare"
      ],
      "summary": "真实帮忙与补救→坦白→承担后果"
    },
    {
      "actor": "ning",
      "events": [
        "waybill_question",
        "ning_truth",
        "maintenance_notice"
      ],
      "summary": "寡言拒绝→说明危险→公开维护"
    }
  ],
  "ending": {
    "aftercare": [
      "{actor:han}撤去相关差事、接受宗门查问，留宗参与加固；仍认为宗门需要新出路，承认隐瞒和擅自冒险是自己的错。",
      "{actor:ning}公开维护消息，以行动表现改变；不取消禁地门禁。",
      "声势只改变评价措辞，维护与责任结果不翻转。"
    ],
    "hook": "青布鞋、退货信和“山上的买卖停了。人还会来。”；只联想到旧案，不确认身份。",
    "forbiddenReveals": [
      "封印本体",
      "幕后雇主姓名",
      "宗主闭关原因",
      "四年前半招详情",
      "南边来人身份"
    ]
  }
} as const satisfies StoryPack;
