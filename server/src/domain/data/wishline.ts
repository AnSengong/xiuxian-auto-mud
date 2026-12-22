/**
 * C2-63 愿望线（3×3）—— **作者内容**：三条线各绑一位同门，炼气一 / 二 / 三层各一个节点，
 * 每节点一个场景 + 三个带代价的选项（共 9 场景 27 选项）。
 *
 * 设计与归属（`docs/chapter2/design-v1.md:71-103`）：
 *   · 三条线与第一章问心的三个愿望一一对应：**做主 guard** / **看一眼 see** / **往前走 path**；
 *   · 与问心愿望相同的那条线，第三节点末尾多一句呼应（`WISHLINE_RECALL`）；
 *   · 每条线往主线送一条线索（`factId`，登记在 `data/facts.ts`，写进玩家知识）；
 *   · 同门下次见面会提到你上次的选择（`echo` + `domain/wishline.ts` 的回响管道，模板句；AI 措辞另批）。
 *
 * ## 三条纪律
 *   1. **文案不写死 NPC 名字**（只写「他 / 她」；要称呼时由规则层 `npcDefOf` 当场取）——
 *      这样同一份内容能挂在任一宗门的同门身上（D-275：加宗门只改配置）。
 *   2. **`others` 用角色 / 卡司键寻址**（`role:officer` / `cast:qinsu`），由 `domain/wishline.ts`
 *      按本宗配置解析；解析不到 ⇒ 跳过该连带（绝不落到错的人头上）。
 *   3. 数值代价（精力 / 灵石 / 贡献 / 物品 / 熟练 / 修为）都在这里**写死**，由规则层一次执行；
 *      「连续几天精力 −」（设计稿）按**一次性扣除**实现。
 *
 * ⚠️ 设计稿的两处点名与本表的差异（登记在 DECISIONS）：
 *   · 「把自己的破境丹分给他」——物品表**没有**破境丹（新增物品要牵动使用语义），
 *     取既有的**引气丹**（60 灵石，低阶弟子冲关用），语义对等；
 *   · 「陪练：守身三式熟练度 +」——没学过守身三式的人拿不到熟练，改给一点修为（对练所得）。
 */
import type { MemoryLayer } from '../types.ts';

/** 一条关系增量（NPC 视角的记忆句；与 `relations.RelationRule` 同形，但由本表逐选项给） */
export interface WishlineRelationNote {
  familiarity?: number;
  trust?: number;
  affinity?: number;
  /** 总分增量（必填；关系分档看它） */
  score: number;
  /** 记忆句（第三人称、NPC 视角：如「他没站出来替同门说话。」） */
  what: string;
  layer?: MemoryLayer;
}

/** 一条选项的代价（全可选；都写在这里，由规则层**先校验后执行**） */
export interface WishlineCost {
  /** 精力（一次性扣除；`state.now` 缺失时不扣也不拦） */
  stamina?: number;
  /** 灵石（下品；`changeStones` 负值） */
  stones?: number;
  /** 宗门贡献（`spend(..., 'wish_choice', ...)`，来源早已预留） */
  contribution?: number;
  /** 交出物品 ×1（先查真有再扣） */
  item?: string;
  /** 守身三式熟练 +（学过才给） */
  martialXp?: number;
  /** 修为 +（没学守身三式时的对练所得） */
  cult?: number;
}

export interface WishlineChoiceDef {
  /** 按钮上那句话（第一人称动作或判断） */
  label: string;
  /** 代价说明（服务端拼好直接显示；无代价 = 空串） */
  costLabel: string;
  cost: WishlineCost;
  /** 选择后的结果叙述（1~3 句，可含 \n） */
  scene: string;
  /** 对该同门的关系增量（可缺省 = 只记事实不动关系） */
  relation?: WishlineRelationNote;
  /** 其他前置（`spiritThin` = 本宗灵气已跌到 50 以下；不满足 ⇒ 该选项不可点） */
  needs?: 'spiritThin';
  /** 对其他人的连带（按角色 / 卡司键寻址；解析不到就跳过） */
  others?: ReadonlyArray<{ who: string; text: string; note: WishlineRelationNote }>;
  /** 主线线索（canon factId；写进玩家知识，幂等） */
  factId?: string;
  /** 同门下次见面提的那件事（模板句；AI 措辞另批） */
  echo: string;
}

export interface WishlineNodeDef {
  sceneAfterGrowth?: string;
  key: string;
  line: 'guard' | 'see' | 'path';
  node: 1 | 2 | 3;
  /** 触发层：玩家境界 ≥ 它才开放（同线按序，见 domain/wishline.ts） */
  realm: 1 | 2 | 3;
  title: string;
  /** 开场场景（同门找你说这件事；2~4 句） */
  scene: string;
  choices: readonly [WishlineChoiceDef, WishlineChoiceDef, WishlineChoiceDef];
}

/** 三线的显示名（与第一章问心的三条愿望一一对应） */
export const WISHLINE_LINE_LABEL: Readonly<Record<'guard' | 'see' | 'path', string>> = {
  guard: '做主', see: '看一眼', path: '往前走'
};

/** 与问心愿望相同的线：第三节点末尾多一句（设计稿原文，意思不变；AI 可润色，另批） */
export const WISHLINE_RECALL: Readonly<Record<'guard' | 'see' | 'path', string>> = {
  guard: '“你当初在问心殿说要替人做主，我信了。”',
  see: '“你也想看一眼，对吧。”',
  path: '“你说过要往前走，那就别停。”'
};

export const WISHLINE_NODES: readonly WishlineNodeDef[] = [
  /* ================= 做主 · 顾小满 ================= */
  {
    key: 'wl_guard_1', line: 'guard', node: 1, realm: 1,
    title: '杂役院的月例',
    scene: '他拦下你，压着嗓子说杂役院出了事：有个杂役弟子的月例被克扣了半份，管事只说是“账上就这么记的”。\n“我想去事务堂问个明白。”他攥着袖子，“你去不去？”',
    choices: [
      {
        label: '陪他去事务堂讲理',
        costLabel: '精力 −6',
        cost: { stamina: 6 },
        scene: '你们在事务堂站了半个时辰。执事把账本翻得哗哗响，最后只说“回去等回话”。\n出门时他反倒笑了：“问过了，心里就不堵了。”',
        relation: { familiarity: 2, trust: 2, affinity: 2, score: 2, what: '他陪我替同门跑了一趟事务堂。' },
        others: [{ who: 'role:officer', text: '事务执事合上账本时，目光在你身上停了一瞬。', note: { familiarity: 1, trust: -2, score: -2, what: '他当着我的面替杂役院翻账，是个爱管事的。' } }],
        echo: '“上回那趟事务堂，没白跑。下回再有这种事，我还找你。”'
      },
      {
        label: '自己掏灵石补上',
        costLabel: '灵石 −20',
        cost: { stones: 20 },
        scene: '你把缺的那半份按月补给那个杂役弟子，只说是“账房补记的”。\n他盯着你看了半晌，没道谢，只把这事记在了心里。',
        relation: { familiarity: 1, trust: 1, score: 1, what: '他悄悄补了同门的月例，没让人声张。' },
        echo: '“月例的事，我记着。账房不认的账，认在了你身上。”'
      },
      {
        label: '劝他别管',
        costLabel: '',
        cost: {},
        scene: '你说这种事管不完。他抿着嘴没接话，转身走了。\n当天夜里，你还是听见他在杂役院那边跟人争执了几句。',
        relation: { trust: -1, affinity: -1, score: -1, what: '我替同门出头时，他没站出来。' },
        echo: '“那事我自己去了。你没拦我，也没来，就算了。”'
      }
    ]
  },
  {
    key: 'wl_guard_2', line: 'guard', node: 2, realm: 2,
    title: '后山采买的账',
    scene: '他把你拉到墙角，从怀里摸出一页账纸：“被克扣的灵石，对得上一笔‘后山采买’的账。我趁乱抄了一页。”\n账纸上，“封材”两个字被人用朱笔圈过。',
    choices: [
      {
        label: '交给执法堂核办',
        costLabel: '账纸交出',
        cost: {},
        scene: '执法堂的弟子收下账纸，随即把他也叫去问了半个时辰的话。\n回来时他脸色不好看：“问得细，账纸也收走了。图个规矩吧。”',
        relation: { familiarity: 1, trust: 1, score: 1, what: '他把账纸交到执法堂，也把我牵连着问了话。' },
        others: [{ who: 'cast:qinsu', text: '执法堂的弟子接过账纸时，多看了你一眼。', note: { familiarity: 1, trust: 1, score: 1, what: '他送来一页后山采买的账纸。' } }],
        echo: '“账纸交上去了，没下文。你说，到底谁在管这事？”'
      },
      {
        label: '交给内门师兄处置',
        costLabel: '',
        cost: {},
        scene: '师兄把账纸折好收进袖子，只说“别再声张”。\n他像在拦人，又像在保人——你分不清。',
        relation: { trust: 1, score: 1, what: '他把账纸交给我，听我的话没再声张。' },
        others: [{ who: 'cast:ningzhuozhuo', text: '内门师兄把账纸收进袖子时，只说了一句“别再声张”。', note: { familiarity: 1, trust: 1, score: 1, what: '他送来一页账纸，我让他别声张。' } }],
        echo: '“那位师兄收是收了，可你觉不觉得，他像在拦着什么？”'
      },
      {
        label: '自己留着账纸',
        costLabel: '',
        cost: {},
        scene: '你让账纸先留在自己身上。他想了想，点头：“留着也好。”\n夜里你把上面的字又看了一遍：后山采买的那笔钱，是被挤走的——从修封材的账上。',
        relation: { trust: 1, score: 1, what: '他把账纸交给我拿主意。' },
        factId: 'ch2_seal_funds_squeezed',
        echo: '“那页账纸还在你那儿吧？封材的钱，怎么就少了？”'
      }
    ]
  },
  {
    key: 'wl_guard_3', line: 'guard', node: 3, realm: 3,
    title: '灵矿的七天苦役',
    scene: '他因为强出头，被罚去灵矿做七天苦役。来的时候手上还沾着矿灰。\n“七天就七天。”他甩甩手，“就是咽不下这口气。”',
    choices: [
      {
        label: '替他顶一半苦役',
        costLabel: '精力 −8',
        cost: { stamina: 8 },
        scene: '你替他顶下三天。矿洞里的风是凉的，他每天收工都来洞口等你。\n最后一天他什么也没说，只把一块最好的矿样塞进你手里。',
        relation: { familiarity: 3, trust: 3, affinity: 3, score: 3, what: '他替我顶了灵矿的半程苦役。', layer: 'core' },
        echo: '“矿上的七天，一半是你替我熬的。这份我认。”'
      },
      {
        label: '去求内门师兄说情',
        costLabel: '欠一个人情',
        cost: {},
        scene: '师兄听完只说“我去问一句”，第二天罚期从七天减到了三天。\n出门时他低声道：“这个人情往后要还的。”',
        relation: { trust: 2, score: 2, what: '他为我去求了内门师兄说情。' },
        others: [{ who: 'cast:duheng', text: '内门师兄应下时顿了顿：“这个人情，我记着。”', note: { familiarity: 1, trust: 1, score: 1, what: '他替同门来求情；账我给他记着。' } }],
        echo: '“师兄那边的人情，你替我还着？我记着呢。”'
      },
      {
        label: '随他去把七天熬完',
        costLabel: '',
        cost: {},
        scene: '你没去说情。七天里他一声不吭，回来时黑了也瘦了。\n再见面，他还是会点头打招呼——只是不再找你议事。',
        relation: { trust: -2, affinity: -2, score: -2, what: '我在灵矿熬了七天，他没来过一次。' },
        echo: '“那七天，我自己过来的。往后我的事，你也不必费心了。”'
      }
    ]
  },

  /* ================= 看一眼 · 沈青禾 ================= */
  {
    key: 'wl_see_1', line: 'see', node: 1, realm: 1,
    title: '旧卷里的残图',
    scene: '她把一页残图摊在你面前，画的是后山的一盏灯，墨迹很旧了。\n“藏经阁的旧卷里翻到的。”她声音很轻，“夜里……我想去看看。”',
    choices: [
      {
        label: '陪她夜里去后山',
        costLabel: '精力 −6',
        cost: { stamina: 6 },
        scene: '你们绕到半路，被守山的弟子看见，赶了回来。\n一路上她没说话，回来时才小声说：“至少，看过了。”',
        relation: { familiarity: 1, trust: 1, affinity: 2, score: 2, what: '他夜里陪我去后山看过那盏灯。' },
        others: [{ who: 'cast:linmu', text: '守山的弟子举灯照了照你们，摆手让回去。', note: { familiarity: 1, score: 1, what: '他夜里带人上山，被我赶回去了。' } }],
        echo: '“上回没看到。可我夜里想起来，还是觉得那盏灯在亮。”'
      },
      {
        label: '帮她抄一份拿去问管事',
        costLabel: '精力 −4',
        cost: { stamina: 4 },
        scene: '你把残图誊了一份，拿去问藏经阁的管事。老人眯着眼看了半天，只把纸收走了，什么也没说。\n她看着空空的桌面，轻轻“嗯”了一声。',
        relation: { trust: 1, score: 1, what: '他替我把残图拿去问过管事。' },
        others: [{ who: 'role:librarian', text: '藏经阁的管事眯着眼看了半天，把誊本收走了，什么也没说。', note: { familiarity: 1, score: 1, what: '他送来一页后山残图的誊本，我收下了。' } }],
        echo: '“誊的那份，管事收了没下文。你说他到底看没看出来？”'
      },
      {
        label: '劝她别看',
        costLabel: '',
        cost: {},
        scene: '你说有些东西看了便收不回眼。她听完，把残图折好收进袖子。\n“我只是看看。”她说。当夜，她还是自己去了。',
        relation: { affinity: -1, score: -1, what: '我夜里上山时，他劝过我别去。' },
        echo: '“那天夜里我自己上的山。你不去，我也不怪你。”'
      }
    ]
  },
  {
    key: 'wl_see_2', line: 'see', node: 2, realm: 2,
    title: '禁地边缘的灯',
    scene: '她把记下的时辰递给你看：一、三、五更，灯都亮过。\n“是有人在禁地边缘做什么。”她说得很慢，“这不是灯。”',
    choices: [
      {
        label: '告诉内门师兄',
        costLabel: '',
        cost: {},
        scene: '师兄听完皱起眉，只说“你们别再去了”，转身便走。\n当夜起，后山的路多了一道巡查。',
        relation: { trust: 1, score: 1, what: '他把灯的事告诉了我，我让他们别再去了。' },
        others: [{ who: 'cast:ningzhuozhuo', text: '内门师兄眉头一皱：“你们别再去了。”', note: { familiarity: 1, trust: 1, score: 1, what: '他把后山灯的事报给了我。' } }],
        echo: '“报上去了，路也封了。可你说，封的是谁的路？”'
      },
      {
        label: '告诉他“看错了”的那个师兄',
        costLabel: '',
        cost: {},
        scene: '那位师兄笑着摆手：“师妹看错了。”话说得温和，你却没来由地记住了他笑的样子。\n从那一夜起，后山禁地边缘的灯，再也没有亮过。',
        relation: { trust: 1, score: 1, what: '他把灯的事告诉了那位师兄。' },
        others: [{ who: 'cast:hanzhao', text: '那位师兄只是笑：“师妹看错了。”笑得很温和。', note: { familiarity: 1, score: 1, what: '他来跟我提后山的灯；我说师妹看错了。' } }],
        factId: 'ch2_backhill_lamp_ritual',
        echo: '“灯不亮了。”她低声说，“是看了，还是被看着？”'
      },
      {
        label: '自己去蹲守',
        costLabel: '一场恶战',
        cost: {},
        scene: '你独自蹲到三更。禁地边缘的灯亮起来的一瞬，雾里蹿出一头野物，直奔你面门而来——\n有人在等你来。',
        relation: { trust: 2, affinity: 1, score: 2, what: '他替我去蹲守过那一夜。' },
        echo: '“你那天夜里遇上了东西？”她抬眼，“那就是不想让人看。”'
      }
    ]
  },
  {
    key: 'wl_see_3', line: 'see', node: 3, realm: 3,
    title: '下山的假',
    scene: '家里来了信。她想下山看一眼，可外门弟子请假要内门师兄担保。\n“就一天。”她说，“可我不认得几个内门的人。”',
    choices: [
      {
        label: '替她跑一趟青石镇带信',
        costLabel: '精力 −6',
        cost: { stamina: 6 },
        scene: '你替她把信送到青石镇，又把家里的话带回来。\n她听完，把信纸贴在胸口放了很久：“多谢。真的。”',
        relation: { familiarity: 2, trust: 3, affinity: 3, score: 3, what: '他替我跑了一趟青石镇，把家里的话带回来。', layer: 'core' },
        echo: '“家里的事，多亏你跑了一趟。信我收着呢。”'
      },
      {
        label: '帮她攒贡献换假',
        costLabel: '贡献 −15',
        cost: { contribution: 15 },
        scene: '你把攒下的贡献替她抵了请假的份额。管事的在簿上划了一笔，没多问。\n“这半年的活，白干了。”她顿了顿，“值。”',
        relation: { trust: 2, affinity: 2, score: 2, what: '他替我垫了请假要的贡献。' },
        echo: '“假批下来了。你垫的贡献，我一点点还你。”'
      },
      {
        label: '劝她专心修炼',
        costLabel: '',
        cost: {},
        scene: '你说境界要紧，家里的事缓缓再说。她没反驳，只把信收了起来。\n此后她仍会点头，但很少再跟你说话。',
        relation: { trust: -2, affinity: -3, score: -3, what: '我想下山看家里，他劝我别去。' },
        echo: '“……嗯。修炼要紧。”'
      }
    ]
  },

  /* ================= 往前走 · 陆远舟 ================= */
  {
    key: 'wl_path_1', line: 'path', node: 1, realm: 1,
    title: '演武台对练',
    sceneAfterGrowth: '他站在演武台边，提起自己曾卡在三层的日子：“那口气如今理顺了，旧毛病还得多练。陪我过过手。”\n说完又补一句：“……别耽误我修炼。”',
    scene: '他堵在演武台边上，语气硬邦邦的：“陪我过过手。我卡在三层，总觉得差一口气。”\n说完又补一句：“……别耽误我修炼。”',
    choices: [
      {
        label: '陪他练一场',
        costLabel: '精力 −6',
        cost: { stamina: 6, martialXp: 3, cult: 5 },
        scene: '你们在台上拆了几十个照面。他出手越来越沉，最后一式收不住，把你迫下台沿。\n他伸手拉你上来，耳根有点红：“……再来。”',
        relation: { familiarity: 2, trust: 2, score: 2, what: '他陪我在演武台拆了几十个照面。' },
        echo: '“上回那场，我回去又琢磨了两天。再来。”'
      },
      {
        label: '把自己的引气丹分给他',
        costLabel: '交出引气丹 ×1',
        cost: { item: '引气丹' },
        scene: '他把丹瓶推回来，又被你推回去。最后他收下，攥得很紧：\n“这个人情，我记下了。等我上去了，一定还。”',
        relation: { trust: 3, affinity: 2, score: 3, what: '他把自己的丹让给了我一颗。', layer: 'core' },
        echo: '“那颗丹，我还没动。等破关那天，就着你的情分用。”'
      },
      {
        label: '拒绝',
        costLabel: '',
        cost: {},
        scene: '你说没空。他“嗤”了一声，自己上了台，对着木桩打到天黑。\n“那就别耽误我。”',
        relation: { affinity: -1, score: -1, what: '我想请他搭手，他回绝了。' },
        echo: '“我自己练也行。用不着谁陪。”'
      }
    ]
  },
  {
    key: 'wl_path_2', line: 'path', node: 2, realm: 2,
    title: '洗剑池薄了',
    scene: '他从洗剑池边回来，脸色很差：“池子里的灵气，一天比一天薄。是我练得不对？”\n他盯着自己的手，像是想从掌纹里找出答案。',
    choices: [
      {
        label: '告诉他是池子的问题',
        costLabel: '需本宗灵气已薄',
        cost: {},
        needs: 'spiritThin',
        scene: '你把灵气的事说给他听。他愣了半天，长长出了一口气：\n“不是我……不是我一个人上不去。”',
        relation: { familiarity: 1, trust: 2, affinity: 1, score: 2, what: '他点破了灵气变薄的事，我才知道自己没错。' },
        echo: '“池子的事，我想明白了。往后看见什么，你也直说。”'
      },
      {
        label: '陪他去问传功堂',
        costLabel: '精力 −4',
        cost: { stamina: 4 },
        scene: '讲师听罢，含糊地说了几句“心性到了，水到渠成”，便打发你们走了。\n回来路上他闷声说：“问了个寂寞。”脚步却轻快了些。',
        relation: { familiarity: 1, trust: 1, score: 1, what: '他陪我去问过传功堂。' },
        others: [{ who: 'role:lecturer', text: '传功堂的讲师含糊地点了两句“心性”，便打发你们走了。', note: { familiarity: 1, score: 1, what: '他来问过修炼的事，我点了两句心性。' } }],
        echo: '“讲师那几句话，我回去想了半宿。也算有点用。”'
      },
      {
        label: '什么都不说',
        costLabel: '',
        cost: {},
        scene: '你没接话。他把手上的水珠甩干，转身又进了池边的静室。\n那天他修到很晚，出来时脸都白了。',
        relation: { trust: -1, score: -1, what: '我跟他说池子的事，他什么都没说。' },
        echo: '“问你也是白问。修炼这回事，终究得自己熬。”'
      }
    ]
  },
  {
    key: 'wl_path_3', line: 'path', node: 3, realm: 3,
    title: '小比前的举荐',
    scene: '外门小比将近。他半夜找到你，声音压得很低：\n“有位师兄私下许我日后入内门的举荐，换我今夜去后山替他搬一批东西。”\n他盯着地面：“你说，去不去？”',
    choices: [
      {
        label: '劝他别去',
        costLabel: '',
        cost: {},
        scene: '你只说了两个字：别去。他犹豫了很久，终于把外出的行头脱了下来。\n“听你的。”他说，“下不为例。”',
        relation: { familiarity: 1, trust: 2, score: 2, what: '我差点替人去后山搬东西，是他劝住了我。' },
        others: [{ who: 'cast:hanzhao', text: '后山那晚，你远远看见火把边站着那位师兄的身影。', note: { familiarity: 1, score: -1, what: '他坏了我一桩差事。' } }],
        echo: '“那夜我听你的，没去。后来想想，后背发凉。”'
      },
      {
        label: '陪他去看看',
        costLabel: '夜里一趟',
        cost: { stamina: 6 },
        scene: '你们远远缀在后面。后山的火把下，几个人抬着沉甸甸的箱子往外走——箱角渗出细白的粉末。\n“是镇灵砂。”他屏着气说，“从丹房提走的。”',
        relation: { trust: 2, affinity: 2, score: 2, what: '他陪我走了一趟后山，看见了那批东西。' },
        factId: 'ch2_zhenlingsha_from_alchemy',
        echo: '“那晚的镇灵砂，你也看见了。这事，没完。”'
      },
      {
        label: '随他自己拿主意',
        costLabel: '',
        cost: {},
        scene: '你说这是他的前程，他自己掂量。他看了你一眼，去了。\n第二天，执法堂的通报贴了出来：罚了他贡献，也撤了他这届小比的资格。',
        relation: { trust: -2, affinity: -1, score: -2, what: '我出事那天，他说这是我的前程。' },
        echo: '“……通报你看见了。是我自己拿的主意。”'
      }
    ]
  }
];

/** 按 key 取节点（未登记 ⇒ undefined） */
export function wishlineNodeDef(key: string): WishlineNodeDef | undefined {
  return WISHLINE_NODES.find((n) => n.key === key);
}

/** 负面机械后果登记（C2-63；AnSen 2026-10-09 批准启用）：节点 key + 选项序号 ⇒ 后果种类，读口见 domain/wishline-consequence.ts */
export type WishlineConsequenceKind = 'arena_barred' | 'finale_absent';
export const WISHLINE_CONSEQUENCES: ReadonlyArray<{ key: string; choice: 1 | 2 | 3; kind: WishlineConsequenceKind }> = [
  { key: 'wl_path_3', choice: 3, kind: 'arena_barred' },
  { key: 'wl_guard_3', choice: 3, kind: 'finale_absent' }
];
