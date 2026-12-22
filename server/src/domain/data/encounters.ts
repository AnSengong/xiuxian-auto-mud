/**
 * ★ **T-121：奇遇 · 第一批内容**（规则在 `domain/encounter.ts`）。
 *
 * 来源：仙途（whouare-dot/xiantu，MIT）`src/data/encounters.js` @ `2a57f0917b9c`，
 * 取舍与换算全部按 `docs/reference/XIANTU-MAPPING.md`（T-120 / D-148）。许可见 `THIRD_PARTY_NOTICES.md`。
 *
 * ## 这张表只装"内容"，不装规则
 *
 * - 文字取上游原文，只改专名、地名与我方没有的东西（每条的 `source.note` 写明改了什么）；
 * - 数值已按对照表 §3 换算（气血 × 0.7 · 灵石 × 0.3 · 修为 × 1/15）；
 * - 效果只有四种（`EncounterEffect`）；要打的仗用 `fight` 指向 `BEASTS` 里 **`locs: []`** 或已有的野物，
 *   胜负由战斗本身决定（`runEncounter`），不再按上游的"结果权重"预定输赢。
 *
 * ## `ignore`：玩家没拿主意就去做别的事
 *
 * 奇遇**不卡人**：有待选奇遇时去做别的耗时动作，就按 `ignore` 了结 —— 指向一个"被动"的选项
 * （不采 / 绕道 / 破财买路 / 燃火驱狼 …），或只给一句话。**永远不会自动替玩家打一场**（有定向断言）。
 */
/* ★ T-183：测试环境的玩家侧时间加速（缺省 1 ⇒ 原值） */
import { playerTimeScaled } from '../stamina.ts';

/** 效果闭集（对照表 §3）：数量按 [min, max] 取整；负数 = 扣 */
export type EncounterEffect =
  | { kind: 'stones'; min: number; max: number }
  | { kind: 'item'; name: string; min: number; max: number }
  | { kind: 'hp'; min: number; max: number }
  | { kind: 'cult'; min: number; max: number }
  /*
   * ★ **T-123：口头传功（授予「已得授」资格）** —— 方案 A 的随机入口。
   *
   * 它是**资格**而不是数值：写 `p.flags.taught`（与向王掌柜交代旧案后的李慕白交谈**同一件事**），
   * 于是"学功法"那一步（`learn`）一个字没改 —— 变的只是"资格从哪来"。
   *
   * ⚠️ 只有 `source: 'oral'` 的功法走得通（载本功法读的是背包里的书，
   * 见 `data/gongfa.ts` 的 `granted()`）；指到别的功法上，规则层会静默不动手
   * 并如实告诉玩家一句 —— 不给数值、也不报错崩掉（有定向断言）。
   *
   * ⚠️ 它**不参与数值结算**（没有 `min` / `max`）：授予与否只由这条结果本身决定。
   */
  | { kind: 'teach'; gongfa: string };

export interface EncounterOutcome {
  /** 权重（只在"不打仗"的选项里用） */
  weight: number;
  log: string;
  effects: EncounterEffect[];
  /**
   * ★ STORY-THREAD-B2：这个结果额外产出一条主线线头（`data/story-bridges.ts` 的桥 id）。
   * 放在结果上而不是 `effects` 里：既有的效果扫描（min/max 形状）一个字不动；缺省 = 没有线头。
   * 真正写账的是 `grantBridge`（只收登记为 live、且来源 `encounter:<奇遇id>` 在桥登记里的）。
   */
  lead?: string;
}

export interface EncounterFight {
  /** `BEASTS` 的 key */
  foe: string;
  /** 这一场里它叫什么（例如独眼山狼充作"头狼"）；缺省 = 野物本名 */
  name?: string;
  /** 打赢 */
  win: EncounterOutcome;
  /** 抽身 / 打输（战斗本身的伤害已经扣过，这里不再扣气血） */
  lose: EncounterOutcome;
}

export interface EncounterChoice {
  text: string;
  hint: string;
  /** 不打仗的选项：按权重抽一个结果 */
  outcomes?: EncounterOutcome[];
  /** 要打仗的选项 */
  fight?: EncounterFight;
}

export interface EncounterSource {
  repo: string;
  commit: string;
  path: string;
  id: string;
  license: string;
  /** 相对上游改了什么（空 = 只换了数值） */
  note: string;
}

export interface EncounterDef {
  id: string;
  title: string;
  desc: string;
  /** 只在这个地点触发（必须是可探索的野外地点） */
  loc: string;
  /** `explore` = 探索与细搜都可能遇上；`search` = 只有细搜才会翻出来 */
  trigger: 'explore' | 'search';
  /** 只在夜里（亥子丑寅）触发 */
  night?: boolean;
  /** 我方境界下标（0 凡人 … 9 炼气九层） */
  minRealm: number;
  maxRealm: number;
  weight: number;
  /**
   * ★ **T-123**：只在玩家**还没得授**时才是候选（已得授 ⇒ 这条奇遇不进池子）。
   *
   * 声明式判据（数据层只写一个 `true`，解释权在规则层 `encounterCandidates`）——
   * 与 `minRealm` / `night` 同一形状：**数据不携带函数**，于是
   * "内容合法"可以在数据层被逐条断言（见 `tests/encounter.test.ts` A①）。
   */
  requireNotTaught?: true;
  /**
   * ★ STORY-THREAD-B2：按**境界段**限定（筑基以后 `legacyContentRealmOf` 一律是 9，下标区分不出段）。
   * 缺省 = 不限（既有 21 条都不写这个键，逐字节不变）。仅 `data/encounters-late.ts` 使用。
   */
  stage?: { realmId: string; minLayer: number; maxLayer: number };
  choices: EncounterChoice[];
  /** 没拿主意就去做别的事：按哪个选项了结，或者只给一句话（`choice` 与 `log` 二选一） */
  ignore: { choice: number } | { log: string };
  source: EncounterSource;
}

/** 每次探索 / 细搜遇上奇遇的概率（再受"每人每世界日至多一次"与冷却约束） */
export const ENCOUNTER_CHANCE = 0.2;
/** 同一个奇遇，同一名玩家隔多少个世界日才会再遇上 */
export const ENCOUNTER_REPEAT_DAYS = 3;
/**
 * ★ T-175（AnSen 2026-10-01 同意）：生产路径（注入了墙钟）里，两次奇遇之间至少隔这么久的**真实时间**，
 * 取代「每人每世界日至多一次」—— 一世界日改成 30 分钟后，按世界日算会让满精力打量二十多次才可能碰上一次。
 * 与世界钟脱钩：以后再调一天多长，奇遇的节奏不跟着变。确定性驱动（parity / 规则测试）仍按世界日。
 */
export const ENCOUNTER_GAP_MS = playerTimeScaled(10 * 60 * 1000);   /* ★ T-183：测试环境可加速（缺省原值） */

const SRC = (id: string, note = ''): EncounterSource => ({
  repo: 'https://github.com/whouare-dot/xiantu',
  commit: '2a57f0917b9ce7842eda7902dbca36c2a5a6bfcb',
  path: 'src/data/encounters.js',
  id,
  license: 'MIT',
  note
});

/**
 * ★ **T-123：自有内容的来源标记**。
 *
 * 为什么需要它：`EncounterSource` 原先只有"从上游搬来的"这一种形态，于是
 * "每条奇遇都钉在上游提交 `2a57f09`"是一条可断言的强约束。T-123 的新条目是
 * **本仓库原创**的 —— 给它编一个上游提交就等于**伪造来源**，而来源与许可的诚实性
 * 是这个仓库的硬纪律（`THIRD_PARTY_NOTICES.md` 与 T-120 的对照表都建立在这上面）。
 *
 * 所以来源分两类，用 `repo` 区分：
 *   · `repo === LOCAL_SOURCE_REPO`（`'local'`）⇒ **自有内容**，其余字段是占位；
 *   · 其余 ⇒ 上游内容，必须逐字钉在 `SRC()` 的固定提交上。
 * 两类都有定向断言（`tests/encounter.test.ts` 的 A②），"混着写"当场变红。
 */
export const LOCAL_SOURCE_REPO = 'local';
const LOCAL_SRC = (id: string, note = ''): EncounterSource => ({
  repo: LOCAL_SOURCE_REPO, commit: '-', path: '-', id, license: 'own', note
});

export const ENCOUNTERS: readonly EncounterDef[] = [
  {
    id: 'enc_wild_herb', title: '荒径灵草', loc: 'qingyun_men', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 12,
    desc: '山道塌了半边，绕行时见崖缝里生着一丛灵芝草，叶背泛着淡淡青气。风一过，草叶轻颤，崖顶碎石簌簌落下。再往里还藏着一株更大的，只是那片岩壁已经裂了纹。',
    choices: [
      {
        text: '尽数采下', hint: '收益丰厚，但崖壁将塌',
        outcomes: [
          { weight: 65, log: '你攀上崖缝，连根采下三株灵芝，指缝间尽是清苦药香，青气久久不散。',
            effects: [{ kind: 'item', name: '灵芝草', min: 2, max: 3 }, { kind: 'stones', min: 10, max: 25 }] },
          { weight: 35, log: '最后一株刚离土，崖壁轰然塌下。你护住灵草滚落坡底，衣衫尽破，所幸药没丢。',
            effects: [{ kind: 'item', name: '灵芝草', min: 1, max: 1 }, { kind: 'hp', min: -18, max: -7 }] }
        ]
      },
      {
        text: '只取近处两株', hint: '稳妥，收益略薄',
        outcomes: [{ weight: 100, log: '你只采了手边两株，方才退开，崖壁果然落石如雨。够用便好，何必与山争。',
          effects: [{ kind: 'item', name: '灵芝草', min: 1, max: 2 }] }]
      },
      {
        text: '不采，赶路要紧', hint: '无风险，也无所得',
        outcomes: [{ weight: 100, log: '你看了那丛灵草一眼，转身而去。山中灵物，自有其主。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_wild_herb')
  },
  {
    id: 'enc_bandit_ambush', title: '山道劫匪', loc: 'guandao', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 12,
    desc: '隘口两侧忽然滚下乱石，七八个蒙面汉子堵住去路，为首者腰间挂着黑风寨的木牌，掂着刀：“上回官道那趟，雇主钱给得爽快，货却一样没要。”旁边的人扯了他一下。他闭了嘴，只说：留下。你身后，退路也被一块巨石封死了。',
    choices: [
      {
        text: '拔剑迎战', hint: '以命相搏，胜则尽得',
        fight: {
          foe: 'heifeng_bandit', name: '黑风寨匪首',
          win: { weight: 1, log: '匪首一倒，余众作鸟兽散。你搜了他的身，倒有些散碎灵石。',
            effects: [{ kind: 'stones', min: 12, max: 36 }] },
          lose: { weight: 1, log: '一场混战下来，你身上添了几道口子，怀中的灵石也被抢了大半。',
            effects: [{ kind: 'stones', min: -18, max: -6 }] }
        }
      },
      {
        text: '破财买路', hint: '损失灵石，保全自身',
        outcomes: [{ weight: 100, log: '你解下钱袋，与匪首交涉一番，才得以脱身。走出隘口时，你手心全是冷汗。',
          effects: [{ kind: 'stones', min: -24, max: -12 }] }]
      },
      {
        text: '趁乱夺路而逃', hint: '赌一把脚力',
        outcomes: [
          { weight: 55, log: '你矮身从滚石缝里钻了出去，一路狂奔。身后骂声渐远 —— 你只丢了一只鞋。',
            effects: [{ kind: 'hp', min: -18, max: -7 }] },
          { weight: 45, log: '你跑出没几步便被石绊倒，被人揪着领子拖了回来，身上值钱的都被搜刮一空。',
            effects: [{ kind: 'hp', min: -56, max: -28 }, { kind: 'stones', min: -36, max: -18 }] }
        ]
      }
    ],
    ignore: { choice: 1 },
    source: SRC('enc_bandit_ambush', '为首者写明是黑风寨的人（canon：黑风寨劫掠官道）；胜后"搜了匪巢"改为"搜了他的身"；敌人换成我方的黑风寨匪首（heifeng_bandit），胜负由战斗决定')
  },
  {
    id: 'enc_poison_mist', title: '瘴气毒雾', loc: 'shanlin', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 10,
    desc: '谷口浮着一层青紫色的雾，草木在雾中枯黄卷曲，却有药香隐隐从深处飘来。风向不稳，雾时进时退，像在试探着往外爬。',
    choices: [
      {
        text: '屏息冲进去', hint: '雾中有药，但毒性极烈',
        outcomes: [
          { weight: 50, log: '你在雾中摸到几株药材，回来时嘴唇发紫，调息了整整一日才缓过来。',
            effects: [{ kind: 'hp', min: -49, max: -28 }, { kind: 'item', name: '紫玉兰', min: 1, max: 2 }] },
          { weight: 50, log: '雾比你想的更浓。你被呛得咳个不停，什么也没摸着便退了出来，五脏六腑像被火燎过一般。',
            effects: [{ kind: 'hp', min: -63, max: -35 }] }
        ]
      },
      {
        text: '采草搓绳探路', hint: '费时，但能减轻毒性',
        outcomes: [{ weight: 100, log: '你以药草浸湿布巾蒙住口鼻，又用长绳探路，只入了数丈便退。虽未得宝，毒气却也伤不深。',
          effects: [{ kind: 'hp', min: -18, max: -7 }] }]
      },
      {
        text: '绕道而行', hint: '多走远路，安然无恙',
        outcomes: [{ weight: 100, log: '你退回谷口另寻他路，多走了大半日。回首望去，那层毒雾仍在原地缓缓盘旋。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_poison_mist')
  },
  {
    id: 'enc_snake_nest', title: '蛇窟', loc: 'shanxia', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 9,
    desc: '岩洞口的石缝里，密密麻麻盘着数十条青蛇，蛇尾扫过的地方草木尽枯。洞底深处，似乎压着一窝蛇卵，泛着幽幽的青光。',
    choices: [
      {
        text: '火攻取卵', hint: '蛋可入药，但蛇群凶悍',
        outcomes: [
          { weight: 55, log: '你以火折引燃枯草，浓烟驱散了大半蛇群，抢出两枚蛇卵。手上被咬了一口，麻了许久。',
            effects: [{ kind: 'hp', min: -35, max: -18 }, { kind: 'item', name: '蛇卵', min: 2, max: 2 }] },
          { weight: 45, log: '火未燃起，蛇群反被激怒。你被追出半里地，小腿上留下两排渗血的牙印。',
            effects: [{ kind: 'hp', min: -63, max: -35 }] }
        ]
      },
      {
        text: '烟熏逼退', hint: '不出手，慢慢来',
        outcomes: [{ weight: 100, log: '你采湿草堆在洞口，熏了整整一个时辰。蛇群退入深处，你在洞口收了半囊还带着腥气的蛇血便走。',
          effects: [{ kind: 'item', name: '妖血', min: 1, max: 2 }, { kind: 'hp', min: -11, max: -4 }] }]
      },
      {
        text: '退开，另寻他路', hint: '不惹蛇群',
        outcomes: [{ weight: 100, log: '你退开数丈，绕山而行。回头时，洞底那点青光仍幽幽亮着，像一只不眠的眼。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_snake_nest', '上游"抢出两枚蛇卵"给的是妖丹（价 340，与文字不符）⇒ 改为我方自拟的蛇卵 ×2；"捡了几条蛇蜕"给的是妖血 ⇒ 文字改为"收了半囊蛇血"')
  },
  {
    id: 'enc_sealed_box', title: '封灵石匣', loc: 'pomeao', trigger: 'search',
    minRealm: 0, maxRealm: 9, weight: 10,
    desc: '供桌底座下压着一只石匣，通体无纹，入手沉重得反常，摇晃时里面没有半点声响。匣缝里渗出的灵气时有时无，像是被封着，又像是快压不住了。',
    choices: [
      {
        text: '强行破开', hint: '豪赌，福祸难料',
        outcomes: [
          { weight: 45, log: '匣盖内有一道残留的封纹。一开盖，一团精纯灵气扑面而来 —— 匣中竟卧着一枚品相极佳的丹药。',
            effects: [{ kind: 'item', name: '聚气散', min: 1, max: 2 }, { kind: 'cult', min: 7, max: 20 }], lead: 'bridge_sealed_box' },
          { weight: 55, log: '匣盖内有一道残留的封纹。匣开的一瞬，封存的煞气轰然炸开。你被震得气血翻涌，匣底却只躺着一块寻常矿石。',
            effects: [{ kind: 'hp', min: -56, max: -21 }, { kind: 'item', name: '玄铁矿', min: 1, max: 1 }], lead: 'bridge_sealed_box' }
        ]
      },
      {
        text: '背回镇上脱手', hint: '落袋为安',
        outcomes: [{ weight: 100, log: '你把石匣背回镇上，转手给了识货之人。那人看见匣底的封纹，忽然变了脸色，压低声音：“这是封压用的，别再问来处。”出价不高不低。你无心赌这一把，收了灵石便走。',
          effects: [{ kind: 'stones', min: 18, max: 54 }], lead: 'bridge_sealed_box' }]
      },
      {
        text: '原样埋回土里', hint: '不碰不知之物',
        outcomes: [{ weight: 100, log: '你把石匣重新埋好，覆上浮土。走出很远，仍觉那东西在原地一下一下地搏动，如一颗沉睡的心。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_sealed_box', '补一句"供桌底座下压着"交代出处（破庙细搜）；"拿去坊市出售"改为"背回镇上脱手"（我方没有坊市，也不点名 NPC）；删去"半卷残图"（没有对应物品）；聚气丹映射为已有的聚气散')
  },
  {
    id: 'enc_night_wolf', title: '荒村狼群', loc: 'guandao', trigger: 'explore', night: true,
    minRealm: 0, maxRealm: 9, weight: 8,
    desc: '官道旁一处废村，没有人，只有一地干涸的暗褐痕迹。夜色里，十几点幽绿的光在村口聚拢，低低的呜咽声由远及近，绕着圈子。',
    choices: [
      {
        text: '守屋死战', hint: '借地利，但难免血光',
        fight: {
          foe: 'wolf_eyed', name: '头狼',
          win: { weight: 1, log: '你背靠断墙，一直撑到天色发白。头狼一倒，狼群四散，你脚边横着几具狼尸，自己也已遍体鳞伤。',
            effects: [{ kind: 'item', name: '兽骨', min: 1, max: 2 }] },
          lose: { weight: 1, log: '墙塌了一角，你被扑倒咬住肩头，好不容易才挣脱。狼群叼着你的包裹逃进了林子。',
            effects: [{ kind: 'stones', min: -15, max: -6 }] }
        }
      },
      {
        text: '燃火驱狼', hint: '耗材，但少受伤',
        outcomes: [{ weight: 100, log: '你拆了半间破屋燃起大火，狼群绕着火光转了半夜，终究散去。天亮时，你满身烟灰。',
          effects: [{ kind: 'hp', min: -18, max: -7 }] }]
      },
      {
        text: '学狼嚎周旋', hint: '赌狼群认不认你',
        outcomes: [
          { weight: 40, log: '你压着嗓子嚎了两声，狼群竟真犹疑了片刻，你趁隙翻墙遁走。',
            effects: [{ kind: 'hp', min: -14, max: -6 }] },
          { weight: 60, log: '狼群非但没退，反而听出了破绽，一拥而上。你在乱咬中逃出村子，丢了半条命。',
            effects: [{ kind: 'hp', min: -70, max: -42 }] }
        ]
      }
    ],
    ignore: { choice: 1 },
    source: SRC('enc_night_wolf', '"破败的村子"写成"官道旁一处废村"；只在夜里触发；头狼由独眼山狼（wolf_eyed）充作，胜负由战斗决定；"学狼嚎"成功那条删去气运')
  },
  {
    id: 'enc_abandoned_cart', title: '道旁弃车', loc: 'guandao', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 8,
    desc: '道旁翻着一辆散货小车，货箱摔开了，散落一地布帛与杂物。又一辆车。散药也有枯成灰的，像是同一种怪事还在继续。车辕上有几道新鲜的砍痕，车夫却不见踪影，四周静得反常。',
    choices: [
      {
        text: '翻检有用之物', hint: '或有收获，或有惊吓',
        outcomes: [
          { weight: 55, log: '你在布帛底下翻出几味尚可用的药材，还有一小袋灵石。箱角却留着一撮枯药，干得像被抽去了药性。这事，还没完。',
            effects: [{ kind: 'stones', min: 9, max: 27 }, { kind: 'item', name: '灵芝草', min: 1, max: 1 }], lead: 'bridge_dead_herbs' },
          { weight: 45, log: '你刚掀开布帛，便见车底压着一只干瘪的兽尸，旁边药材也枯成了灰。你后退几步，什么也没拿。这事，还没完。',
            effects: [{ kind: 'hp', min: -14, max: -4 }], lead: 'bridge_dead_herbs' }
        ]
      },
      {
        text: '不加理会，快走', hint: '不惹麻烦',
        outcomes: [{ weight: 100, log: '你加快脚步越过弃车。一阵风卷起一块布帛，又轻轻放下。', effects: [] }]
      }
    ],
    ignore: { choice: 1 },
    source: SRC('enc_abandoned_cart', '删去"查看车辙预警"（要求神识 ≥ 25，我方没有神识）；"惊吓"那条删去神识；T-143 明示与主线商队旧案不同车')
  },
  {
    id: 'enc_old_hunter', title: '山中猎户', loc: 'shanlin', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 9,
    desc: '山坳里躺着个面生的猎户，腿断了，弓弦还绷着，箭头上沾着黑血。他说追一头白毛野物，反被扑下了坡，那东西就伏在不远的灌木里，喘息声很重。',
    choices: [
      {
        text: '替他驱走野物', hint: '要动手，胜则重谢',
        fight: {
          foe: 'wolf_eyed', name: '白毛野物',
          win: { weight: 1, log: '你护在猎户身前，与那白毛畜生周旋了一场，终于撂倒了它。猎户解下腰间皮囊相赠。',
            effects: [{ kind: 'item', name: '兽骨', min: 1, max: 2 }, { kind: 'item', name: '妖血', min: 1, max: 2 }] },
          lose: { weight: 1, log: '野物比想象中凶悍，你肩头被抓出几道血口。猎户拄着断弓挪过来，帮你接了小半囊兽血。',
            effects: [{ kind: 'item', name: '妖血', min: 1, max: 1 }] }
        }
      },
      {
        text: '背他下山求医', hint: '舍半日脚程，换一份因果',
        outcomes: [{ weight: 100, log: '你背他走了三十里山路。临别时猎户什么也没给，只深深看了你一眼。你心头却莫名一松，似卸下了什么。', effects: [] }]
      },
      {
        text: '取弓便走', hint: '得物，但心有挂碍',
        outcomes: [{ weight: 100, log: '你解下那张旧弓，转手换了几块灵石。猎户没有拦你，只盯着你的背影。那道目光，跟了你一路。',
          effects: [{ kind: 'stones', min: 6, max: 18 }] }]
      }
    ],
    ignore: { log: '你没有停步。身后那声呻吟，渐渐散在了山风里。' },
    source: SRC('enc_old_hunter', '"断了腿的猎户"写作"面生的猎户"——不绑定周大眼（我方没有 NPC 伤病状态，见对照表 §4.1）；白毛野物由独眼山狼充作，胜负由战斗决定；"背他下山"原效果是道心、气运（我方没有）⇒ 只留文字；"取弓便走"补一句"转手换了几块灵石"对上灵石奖励')
  },
  /*
   * ★ **T-123：引气诀的随机入口**（方案 A 的一半；另一半是主线保底 —— 向王掌柜交代旧案后的李慕白交谈）。
   *
   * 为什么挂在破庙、为什么是"人"而不是书：`data/gongfa.ts` 写死了引气诀
   * 「不载于纸，只在人口中传」⇒ 授业者必须是**人**，捡一本残卷学不来它
   * （能捡的是《抱元诀》，那是另一条门）。而破庙是他此次下山暂歇的地方——也是玩家已经会去的地方。
   *
   * 这位老人**不是李慕白**，也不与他的因果线发生任何关系：`requireNotTaught` 保证
   * 这条路只在"你还没得授"的时候才出现，两条路不会互相抢戏、也不会重复给。
   *
   * 期望频率：遇上奇遇 20%（T-121）× 这条选项成功 40% ⇒ 一次探索约 8%；
   * 另有"每人每世界日至多一次奇遇"与"同一奇遇 3 日冷却"两道闸。
   * **主线保底一个字没动**（D-137 / D-138 的教训：引气诀不能成死路）。
   */
  {
    id: 'enc_pomeao_elder', title: '庙里的老人', loc: 'pomeao', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 9,
    requireNotTaught: true,
    desc: '倒了的神像后面还坐着个人。一个老人，眼睛半阖，手指在膝上一下一下地敲 —— 敲的不是节拍，倒像在数什么。香炉里的香是新添的。',
    choices: [
      {
        text: '上前请教', hint: '听他念几句，成不成看缘分',
        outcomes: [
          {
            weight: 40,
            log: '老人抬起眼皮扫了你一眼，念了四句。声音很轻，你却在心里听清了 —— 那口气原来不是吸进来的。',
            effects: [{ kind: 'teach', gongfa: 'yin_qi_jue' }]
          },
          {
            weight: 60,
            log: '老人念了半晌，字句含混不清。你只听出"气"与"丹田"两个词，余下的都被穿堂风卷走了。',
            effects: [{ kind: 'cult', min: 2, max: 6 }]
          }
        ]
      },
      {
        text: '不打扰，退出去', hint: '无所得，也无风险',
        outcomes: [{
          weight: 100,
          log: '你退到庙门口。回头时，老人仍在一下一下地敲着膝头，仿佛他本就是庙里摆着的一件旧物。',
          effects: []
        }]
      }
    ],
    ignore: { choice: 1 },
    source: LOCAL_SRC('enc_pomeao_elder', '本仓库原创（T-123）：引气诀的随机口授入口；授业者是庙里的老人，与李慕白的因果线无关')
  },
  /*
   * ★ **T-127：第二批 3 个**（T-120 对照表 §7 当时"延后"的那三条 —— 理由是"贴合镇 / 界，而镇与界不可探索"；
   * T-127 给「界」里的三处开了探索表，它们就有地方挂了）。换算口径不变（气血 × 0.7 · 灵石 × 0.3 · 修为 × 1/15）。
   */
  {
    id: 'enc_herb_patch', title: '药圃人家', loc: 'wangyunpo', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 9,
    desc: '坡腰背风处有一户药农，院里正晒着药，见你走得辛苦，招呼你进来讨碗水喝。竹匾里是几味寻常草药，只是最里侧那只，盖着一块洗得发白的旧布。',
    choices: [
      {
        text: '讨水歇脚', hint: '安稳，或有小赠',
        outcomes: [
          { weight: 70, log: '老者与你闲话半晌，临行塞给你一小包晒干的药材，说山里人家，没什么好相送的。',
            effects: [{ kind: 'hp', min: 7, max: 18 }, { kind: 'item', name: '灵芝草', min: 1, max: 1 }] },
          { weight: 30, log: '你与老者投缘，他掀开那块旧布，里面竟是一株品相极好的血参，说是祖上留的，分你一点须子。',
            effects: [{ kind: 'item', name: '血参', min: 1, max: 1 }] }
        ]
      },
      {
        text: '道谢便走', hint: '不欠人情',
        outcomes: [{ weight: 100, log: '你饮罢清水，道一声谢，继续赶路。老者在身后扬声叮嘱："山路小心。"',
          effects: [{ kind: 'hp', min: 4, max: 8 }] }]
      }
    ],
    ignore: { log: '你没进院子。药农在身后吆喝了一声，山风太大，没能听清。' },
    source: SRC('enc_herb_patch', '"山脚一户药农"改为"坡腰背风处有一户药农"（绑定望云坡）；删去"出钱收药"（我方选项不能以"身上有足够灵石"为前提 ⇒ 没钱也照样拿药，会变成白拿）；血参那支删去气运、须子按文字取 1；没拿主意只给一句话（"讨水"是要进院子的，不能替玩家做）')
  },
  {
    id: 'enc_swamp_sink', title: '泥沼陷足', loc: 'qinghedu', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 8,
    desc: '滩边看似坚硬的泥地，一脚踩下去便陷了半条腿，泥浆咕嘟咕嘟往上冒。四周的青蒲都长在浮土上，根须悬空，像一张张等着人的网。',
    choices: [
      {
        text: '挣扎拔腿', hint: '越急越糟',
        outcomes: [
          { weight: 45, log: '你猛地一挣，腿是拔出来了，靴子却陷在了泥里，人也摔得满身泥浆。',
            effects: [{ kind: 'hp', min: -28, max: -14 }] },
          { weight: 55, log: '越动陷得越深，泥浆没到腰际。你慌忙抱住一丛青蒲，才勉强爬了出来。',
            effects: [{ kind: 'hp', min: -56, max: -28 }, { kind: 'cult', min: -7, max: -2 }] }
        ]
      },
      {
        text: '卸力平躺呼救', hint: '冷静，可减损',
        outcomes: [{ weight: 100, log: '你强迫自己放松，仰面浮在泥上，一点点蹭到硬地。虽狼狈，却没伤到根本。',
          effects: [{ kind: 'hp', min: -18, max: -7 }] }]
      },
      {
        text: '原路退回去', hint: '放弃此行',
        outcomes: [{ weight: 100, log: '你小心翼翼，踩着来时的脚印退回，再不敢往前半步。那片浮土上，还在缓缓冒着气泡。',
          effects: [{ kind: 'hp', min: -7, max: -2 }] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_swamp_sink', '"草木"改为"青蒲"、"浮草"改为"一丛青蒲"（绑定青蒲渡的浅滩）；上游是"厄运"类，三个选项都扣气血 —— 照原样保留（扣血留 1、不致死）')
  },
  {
    id: 'enc_river_ferry', title: '野渡无人', loc: 'qinghedu', trigger: 'explore',
    minRealm: 0, maxRealm: 9, weight: 9,
    desc: '下游的滩上另横着一条渡船，船夫是个佝偻老者，船钱只要一块灵石。对岸隐在雾里，水面暗得照不出人影，竹篙探下去，深不见底。',
    choices: [
      {
        text: '付灵石渡河', hint: '花钱省事',
        outcomes: [{ weight: 100, log: '船到中流，老者忽然开口，说：“商队出事那夜，河上的雾是从南边倒着往北走的。”你听着听着，心竟静了下来。船靠岸时你才发觉 —— 他又把你撑回了这一边。',
          effects: [{ kind: 'stones', min: -1, max: -1 }] }]
      },
      {
        text: '替老人撑船', hint: '出力，或另有缘法',
        outcomes: [
          { weight: 70, log: '你接过竹篙撑了半程，双臂酸麻。靠岸时，老者从舱底摸出个小瓷瓶塞给你。',
            effects: [{ kind: 'hp', min: -6, max: -2 }, { kind: 'item', name: '聚气散', min: 1, max: 1 }] },
          { weight: 30, log: '你撑到一半，水下似有巨物擦过船底。老者只淡淡说了句"莫看"，你便不敢再问。',
            effects: [{ kind: 'hp', min: -8, max: -4 }, { kind: 'cult', min: 3, max: 8 }] }
        ]
      },
      {
        text: '沿岸走，不渡了', hint: '稳妥，多费脚力',
        outcomes: [{ weight: 100, log: '你沿着河岸走了好一阵。再回头时，滩上那条船已不知去向。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: SRC('enc_river_ferry', '"暮色里""对岸灯火""照不出星子"改成不带时辰的写法（本条不限夜里）；"一条渡船"写成"下游的滩上另横着一条"（青蒲渡本有渡夫沈泊，这位老者不是他、也不点名他）；我方渡河不换地点 ⇒ "付灵石渡河"补一句"又把你撑回了这一边"；删去道心；回气丹映射为已有的聚气散（同 T-120 对聚气丹的映射）；"沿岸走"删去"灯笼越缩越小"改为"船已经不在滩上"')
  },
  /*
   * ★ **C2-58a / D-CH2-M5-AI-CONTENT-01：第二章外部五区的宗门外奇遇（自有内容）**。
   *
   * 三处口径，写在这里免得下一个人再猜：
   *   1. **境界三段**（AnSen 2026-10-08 定）：低 1~3 层 / 中 3~5 层 / 高 6~9 层 —— 与各区域的推荐层数对齐
   *      （青云山野外 1~3、云集 2~4、柳溪 3~5、黑水泽 4~7、苍岭 6~9）。段之间有重叠，由 `weight` 平分。
   *   2. **地点必须已有探索表**（C2-58a 同批开的 15 处）—— 规则层的判据仍是 `tableOf`，本文件不另立第二套。
   *   3. **本条不含 AI**：白描与选项都是静态原文。AI 只改文案是 **C2-58b** 的事，
   *      走专用 kind + 名单 + 每人每现实日 2 次 + 失败整句回退（规格 docs/CH2-M5-AI-CONTENT-SPEC.md）。
   *
   * 效果仍只有既有闭集（灵石 / 物品 / 气血 / 修为）；本批**不用 `fight`**（连战与档位留给秘境与野物），
   * 物品一律取既有 `ITEMS` 键，不新增物品。
   */
  {
    id: 'enc_bamboo_rustle', title: '竹林里的响动', loc: 'qy_zhulin', trigger: 'explore',
    minRealm: 1, maxRealm: 3, weight: 10,
    desc: '竹林深处传来一阵窸窣，像有什么东西贴着落叶滑过去。你停下，那声音也停了；再走两步，它又响起来，始终隔着三四十步远。',
    choices: [
      {
        text: '拨开竹子追过去', hint: '也许能看清是什么',
        outcomes: [
          { weight: 45, log: '你追出十来丈，只踩着半截湿痕 —— 那东西拐进一处塌了的竹丛，再没动静。丛底下压着半张兽皮。',
            effects: [{ kind: 'item', name: '兽皮', min: 1, max: 1 }] },
          { weight: 55, log: '竹枝劈头盖脸抽过来，你护着脸退回去，脖颈上留下两道红痕。',
            effects: [{ kind: 'hp', min: -18, max: -7 }] }
        ]
      },
      {
        text: '砍两竿竹子就走', hint: '不追，只取眼前',
        outcomes: [{ weight: 100, log: '你挑了两竿直的削去枝杈，扛起来往回走。身后的窸窣声，不远不近地跟了一段。', effects: [] }]
      },
      {
        text: '出声喝问', hint: '试试对方怕不怕人',
        outcomes: [
          { weight: 60, log: '你喝了一声。竹林里静了一瞬，随即一片竹叶簌簌落下 —— 那点动静朝更深处去了。', effects: [] },
          { weight: 40, log: '你喝了一声，回应你的却是更近的一声窸窣。你按住刀柄，慢慢退出了林子。',
            effects: [{ kind: 'hp', min: -12, max: -5 }] }
        ]
      }
    ],
    ignore: { choice: 1 },
    source: LOCAL_SRC('enc_bamboo_rustle', '本仓库原创（C2-58a）：青云山野外·竹林小径，低段 1~3 层')
  },
  {
    id: 'enc_road_caravan', title: '没雇护卫的车队', loc: 'yj_shangdao', trigger: 'explore',
    minRealm: 1, maxRealm: 3, weight: 10,
    desc: '两辆货车停在道边，车夫正把绳子往轮轴上缠。前头那辆车辕裂了，货箱压得歪着。赶车的老汉抬头看了你一眼，又低下去 —— 这条道上，问价和问命是一样的。',
    choices: [
      {
        text: '搭手把车辕绑牢', hint: '出力，或有谢礼',
        outcomes: [
          { weight: 70, log: '你和车夫一起把车辕绑牢。老汉从怀里摸出几枚灵石塞给你，说什么也不肯收回。',
            effects: [{ kind: 'stones', min: 8, max: 18 }] },
          { weight: 30, log: '绳子绷断的当口，车辕弹起来擦过肩膀。车是修好了，你的膀子却抬不起来。',
            effects: [{ kind: 'stones', min: 5, max: 10 }, { kind: 'hp', min: -22, max: -9 }] }
        ]
      },
      {
        text: '问清去向后引一段路', hint: '熟路也值钱',
        outcomes: [{ weight: 100, log: '你把他们送到岔路口，指明云集的方向。老汉点点头，什么也没说，只是多看了你两眼。',
          effects: [{ kind: 'cult', min: 1, max: 3 }] }]
      },
      {
        text: '不掺和，绕开走', hint: '多一事不如少一事',
        outcomes: [{ weight: 100, log: '你从车边绕过去。走出很远，还听见那边绳子绷紧又松开的声音。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_road_caravan', '本仓库原创（C2-58a）：云集坊市郊商道，低段 1~3 层；不点名任何 NPC')
  },
  {
    id: 'enc_sealed_warehouse', title: '新封条的货栈', loc: 'yj_huozhan', trigger: 'explore',
    minRealm: 1, maxRealm: 3, weight: 9,
    desc: '废货栈的门上新贴了封条，纸还没黄。院里那口裂了的木箱漏着微亮的砂，昨天的雨在门口积了一小汪，没有脚印进出。',
    choices: [
      {
        text: '翻墙进去看一眼', hint: '封得越新，越想知道里面是什么',
        outcomes: [
          { weight: 55, log: '你翻进去，把箱底那层砂扫了一把揣进怀里。出来时褂子挂破一道，倒没别的损失。',
            effects: [{ kind: 'item', name: '灵矿砂', min: 1, max: 1 }] },
          { weight: 45, log: '脚刚落地，门外的狗就叫了起来。你翻回去拔腿就跑，蹭掉了半条裤腿。',
            effects: [{ kind: 'hp', min: -14, max: -6 }] }
        ]
      },
      {
        text: '站在门外辨认封条', hint: '不动手，只看',
        outcomes: [{ weight: 100, log: '封条上的印模糊不清，只认得出一个偏旁。你把这事记在心里 —— 这货栈，有人管着。',
          effects: [{ kind: 'cult', min: 1, max: 2 }], lead: 'bridge_sealed_warehouse' }]
      },
      {
        text: '走开', hint: '不碰不知来路的东西',
        outcomes: [{ weight: 100, log: '你绕到街对面回头看了一眼。封条在风里翘着一角，没人来管。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_sealed_warehouse', '本仓库原创（C2-58a）：云集坊市·废货栈，低段 1~3 层；不揭设定，只留"有人管着"的一句话')
  },
  {
    id: 'enc_village_dogs', title: '守院的狗', loc: 'lz_huangcun', trigger: 'explore',
    minRealm: 3, maxRealm: 5, weight: 10,
    desc: '荒村最里头那间院子还锁着门。三条黄狗卧在门槛边，见你走近，齐刷刷站起来 —— 不叫，也不退，只是把门口堵得严严实实。',
    choices: [
      {
        text: '绕去后院翻墙', hint: '从狗看着的地方以外进去',
        outcomes: [
          { weight: 50, log: '后院墙头松了半截砖，你踩着翻进去。屋里家什都在，灶是冷的 —— 只有井台边那几块砖是活的。',
            effects: [{ kind: 'item', name: '铜钱串', min: 1, max: 1 }] },
          { weight: 50, log: '你刚攀上墙头，第一条狗就到了墙根。你摔下来的时候，它咬住了你的裤脚。',
            effects: [{ kind: 'hp', min: -26, max: -12 }] }
        ]
      },
      {
        text: '蹲下把干粮分出去', hint: '先交个朋友',
        outcomes: [{ weight: 100, log: '你把干粮掰开扔过去。狗吃了，仍不肯让路，只是不再盯着你 —— 你退出去的时候，它们没有跟。', effects: [] }]
      },
      {
        text: '退走', hint: '不值得为一间空屋动气',
        outcomes: [{ weight: 100, log: '你退出院子。狗重新卧下，像刚才什么也没发生。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_village_dogs', '本仓库原创（C2-58a）：柳溪镇·荒村，中段 3~5 层；与既有"荒村野犬"敌人的地点一致')
  },
  {
    id: 'enc_old_ferry', title: '旧渡口的水声', loc: 'lz_jiudu', trigger: 'explore',
    minRealm: 3, maxRealm: 5, weight: 9,
    desc: '旧渡口的木桩上盘着一团东西，颜色和水一样。水面无风自动，一道细纹从桩子底下绕出来，又沉下去。',
    choices: [
      {
        text: '拿竹竿去拨', hint: '看清楚它是什么',
        outcomes: [
          { weight: 55, log: '竹竿刚碰到它，水面一炸 —— 那条东西窜进深水。你丢了竹竿，掌心里还沾着一点腥。',
            effects: [{ kind: 'item', name: '妖血', min: 1, max: 1 }, { kind: 'hp', min: -26, max: -12 }] },
          { weight: 45, log: '竿子被什么东西顶着往回弹，虎口一麻，竿子脱手落进水里。',
            effects: [{ kind: 'hp', min: -16, max: -7 }] }
        ]
      },
      {
        text: '在岸边投石试水', hint: '不动手，试探深浅',
        outcomes: [{ weight: 100, log: '石头落下去，水声闷得反常 —— 桩子底下是空的。你把方位记下来，没再动它。',
          effects: [{ kind: 'cult', min: 1, max: 3 }] }]
      },
      {
        text: '沿旧路绕过去', hint: '不渡水，也不惹它',
        outcomes: [{ weight: 100, log: '你沿着塌了的船棚绕过去。回头看时，木桩上那团东西已经不见了。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_old_ferry', '本仓库原创（C2-58a）：柳溪镇·旧渡口，中段 3~5 层；与"旧渡水蛇"的地点一致，但不判定敌人')
  },
  {
    id: 'enc_reed_voices', title: '芦荡里的说话声', loc: 'hs_ludang', trigger: 'explore',
    minRealm: 3, maxRealm: 5, weight: 10,
    desc: '芦苇深处有人说话的动静，一高一低，听不清字句。风一停，声音也停了；你侧耳再听，它又续上，像是从来没有断过。',
    choices: [
      {
        text: '循声拨开芦苇', hint: '是人？是别的什么？',
        outcomes: [
          { weight: 50, log: '你拨了十几步，声音忽然断了。地上蹲着个收拢的旧包袱，里头是一小丛吸饱灵气的青苔。',
            effects: [{ kind: 'item', name: '泽灵苔', min: 1, max: 2 }], lead: 'bridge_eye_water' },
          { weight: 50, log: '芦苇里一阵乱响，什么擦着你的手臂过去。你退回来时，袖子上多了三道细口子。',
            effects: [{ kind: 'hp', min: -22, max: -10 }], lead: 'bridge_eye_water' }
        ]
      },
      {
        text: '在芦荡边上坐着听完', hint: '不进去，只记下听到的东西',
        outcomes: [{ weight: 100, log: '你坐在岸沿听了一炷香的工夫。那声音始终一高一低，从不打断对方 —— 像是商量，又像是在等谁先松口。',
          effects: [{ kind: 'cult', min: 2, max: 5 }], lead: 'bridge_eye_water' }]
      },
      {
        text: '原路退回', hint: '不接这茬',
        outcomes: [{ weight: 100, log: '你退回官道。身后的声音远了，却仍旧没有停。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_reed_voices', '本仓库原创（C2-58a）：黑水泽·泽边芦荡，中段 3~5 层；只留"像在商量"的悬念，不给结论')
  },
  {
    id: 'enc_ridge_trail', title: '石板上拖过的痕', loc: 'cl_gudao', trigger: 'explore',
    minRealm: 6, maxRealm: 9, weight: 10,
    desc: '苍岭古道的石板横着一道白痕，宽得像整扇兽皮拖过去。痕子两侧的草都倒了，一路往北，尽头是更密的林子。',
    choices: [
      {
        text: '顺着痕子追过去', hint: '看它拖的是什么',
        outcomes: [
          { weight: 45, log: '你追了半里地，在一处转弯找到被丢弃的半扇兽皮。拖痕在那里折向东，进了林子。',
            effects: [{ kind: 'item', name: '兽皮', min: 1, max: 1 }, { kind: 'item', name: '妖血', min: 1, max: 1 }], lead: 'bridge_eye_beast' },
          { weight: 55, log: '林子深处传来一声低而不散的吼。你退回路上的时候，手心全是汗。',
            effects: [{ kind: 'hp', min: -34, max: -16 }], lead: 'bridge_eye_beast' }
        ]
      },
      {
        text: '生火守一夜，看它回不回来', hint: '耗时辰，但能看清方向',
        outcomes: [{ weight: 100, log: '你在石板上生了一堆火。天将亮时，北面林线动了一动 —— 那东西没有靠近，只是隔着林子看了你很久。',
          effects: [{ kind: 'hp', min: -10, max: -4 }, { kind: 'cult', min: 2, max: 5 }], lead: 'bridge_eye_beast' }]
      },
      {
        text: '记下方向，绕道走', hint: '古道不只这一条',
        outcomes: [{ weight: 100, log: '你从南侧的碎石坡绕过去。回头看，那道白痕在日头底下像一条没有血色的口子。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_ridge_trail', '本仓库原创（C2-58a）：苍岭·苍岭古道，高段 6~9 层；不用 fight，不新增敌人')
  },
  {
    id: 'enc_eagle_cliff', title: '鹰愁涧的崖壁', loc: 'cl_yingchou', trigger: 'explore',
    minRealm: 6, maxRealm: 9, weight: 9,
    desc: '对岸崖壁上全是鹰巢，却没有一只鹰在天上。涧底往上翻着热风，雾被吹成一线，贴着石壁往上爬。',
    choices: [
      {
        text: '贴着崖根攀上去掏巢', hint: '要徒手过那一段石壁',
        outcomes: [
          { weight: 45, log: '你攀到第三道石缝，够着一只空巢 —— 巢底垫着的翎羽还是整的，顺手取了一把。',
            effects: [{ kind: 'item', name: '鹰羽', min: 1, max: 3 }, { kind: 'hp', min: -34, max: -14 }], lead: 'bridge_eye_beast' },
          { weight: 55, log: '石片从你脚下脱落。你抓着藤条荡回来，落地时后背火辣辣一片。',
            effects: [{ kind: 'hp', min: -46, max: -22 }], lead: 'bridge_eye_beast' }
        ]
      },
      {
        text: '在涧边等一等', hint: '等一只鹰回来',
        outcomes: [{ weight: 100, log: '你等到日头偏西，仍没有一只鹰回来。只有涧底的雾，一直往上爬。',
          effects: [{ kind: 'cult', min: 1, max: 3 }], lead: 'bridge_eye_beast' }]
      },
      {
        text: '绕行上山的另一条路', hint: '不碰这段崖',
        outcomes: [{ weight: 100, log: '你从东侧的坡地绕过去。鹰巢始终没有动静，安静得不像有活物。', effects: [] }]
      }
    ],
    ignore: { choice: 1 },
    source: LOCAL_SRC('enc_eagle_cliff', '本仓库原创（C2-58a）：苍岭·鹰愁涧，高段 6~9 层；沿用地点已有的"鹰巢/热风"描述')
  },
  {
    id: 'enc_sunken_boat', title: '船底的灵气', loc: 'hs_chenchuan', trigger: 'explore',
    minRealm: 6, maxRealm: 9, weight: 10,
    desc: '泽心那艘沉船斜插在水里，灵气像漏斗一样往船底漏。船板上的雾比别处都浓 —— 你走近三步，雾就跟着你转三步。',
    choices: [
      {
        text: '潜进后舱翻一翻', hint: '里头也许还留着东西',
        outcomes: [
          { weight: 50, log: '你在后舱摸到一处暗格，格底积着一层泛微光的细砂 —— 扫起来揣进怀里，指缝都是凉的。',
            effects: [{ kind: 'item', name: '封材碎屑', min: 1, max: 1 }, { kind: 'hp', min: -28, max: -12 }], lead: 'bridge_eye_water' },
          { weight: 50, log: '舱里一股滞气兜头压下来。你呛着水退出来，趴在船板上咳了半天。',
            effects: [{ kind: 'hp', min: -42, max: -20 }], lead: 'bridge_eye_water' }
        ]
      },
      {
        text: '在船沿记下灵气漏的方位', hint: '不动船，先弄明白它在往哪儿漏',
        outcomes: [{ weight: 100, log: '你绕着船走了两圈，把漏气的方位对上了岸上的两处地标 —— 这事值得回去说一声。',
          effects: [{ kind: 'cult', min: 3, max: 6 }], lead: 'bridge_eye_water' }]
      },
      {
        text: '退开，不上这条船', hint: '不碰不识之物',
        outcomes: [{ weight: 100, log: '你退回芦荡这头。回头看，那艘船的雾仍然只在船身一圈打转。', effects: [] }]
      }
    ],
    ignore: { choice: 2 },
    source: LOCAL_SRC('enc_sunken_boat', '本仓库原创（C2-58a）：黑水泽·泽心沉船，高段 6~9 层；沿用地点已有的"灵气往船底漏"描述')
  }
];

/** 按 id 取（待选状态里存的是 id） */
export function encounterById(id: string): EncounterDef | undefined {
  return ENCOUNTERS.find((e) => e.id === id);
}
