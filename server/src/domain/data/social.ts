import { DEITY_NPC_DETAILS } from './deity-npcs.ts';
import { NASCENT_NPC_DETAILS } from './nascent-npcs.ts';
import { VISITOR_ACTIVITY_CONFIGS } from './ch3-visitor.ts';
import { PUBLIC_CLINIC_CHARACTERS } from './ch3-danxia-visitor.ts';
/**
 * ★ **M8 · NPC Social Life v1 的数据表** —— 本职档案 + 有界台词模板（**纯数据**，不含任何判据）。
 *
 * 判据全部在 `domain/social.ts`；本文件只回答两件事：
 *   ① **他是干什么的**（`SOCIAL_PROFILES`）：角色类别 / 本职 / 忙碌底数 / 谈完会不会动身；
 *   ② **他怎么说**（下面几张模板表）：收尾、碰壁、不耐烦、岔开、婉拒、反问、认出你、提起旧事、离场。
 *
 * 为什么台词写死在这里（而不是交给 AI）：
 *   · 收尾 / 离场是**规则层的确定性宣告**（与 T-087 的 `AMBIENT_CLOSING_LINE` 同一条理由）——
 *     AI 挂了、超时了、关了，它都必须照样出现，否则"什么时候结束"就变成 AI 说了算；
 *   · 每张表都是**有界闭集**（每格 1~3 句），选句用确定性哈希（`social.ts` 的 `pickLine`），
 *     **不碰 `Math.random`**（否则 parity 的随机序列会被一次交谈整条错位）。
 *
 * 口径：
 *   · `（…）` 里是动作白描，`"…"` 里才是他说的话 —— 与既有 `NpcDef.lines` 同一种写法；
 *   · `{name}` / `{dir}` 是仅有的两个占位符（由 `social.ts` 替换）；
 *   · **不新增任何事实**：模板只说"要走了 / 不想谈 / 认得你"，不说"山上出了什么事"
 *     （那是 Knowledge 的事 —— 关系再好也不能凭空知道，见 D-127 §5）。
 */
import type { NpcTier } from '../types.ts';
import { SECTS } from './sects.ts';
import { CHAPTER2_REGION_CAST } from './ch2-cast-bindings.ts';
import { chapter2ConfiguredDetails } from './ch2-cast-details.ts';
import { GOLDEN_NPC_DETAILS } from './ch3-golden-npcs.ts';

/* ============================================================================
 * 一、本职档案
 * ========================================================================== */

/** 角色类别（闭集）—— 决定收尾 / 不耐烦 / 离场的措辞 */
export const SOCIAL_ROLES = [
  'shopkeeper',   /* 坐商 / 守铺子 */
  'craftsman',    /* 手艺人（铁匠） */
  'laborer',      /* 干力气活的 */
  'traveler',     /* 赶路的 / 行商 / 驿卒 */
  'wanderer',     /* 游民 / 乞儿 */
  'hunter',       /* 猎户 */
  'recluse',      /* 闲散的修道人 */
  'official',     /* 当差的（宗门执事、接引） */
  'local'         /* 兜底：说不清是干什么的 */
] as const;
export type SocialRole = (typeof SOCIAL_ROLES)[number];

export interface SocialProfile {
  role: SocialRole;
  /** 此刻的本职（短词）—— 进 AI 载荷的 `social.duty`，也是"他忙什么"的唯一说法 */
  duty: string;
  /**
   * 本职的忙碌底数：0 平常（守着铺子也算平常）· 1 手上的活停不下来（打铁、赶路、砍柴）。
   * 忙时（`busyHours`）与心里挂着事（`currentGoals`）再各 +1，封顶 2（见 `social.dutyOf`）。
   */
  busy: 0 | 1;
  /** 这几个时辰**更忙**（`SHICHEN` 下标：0 子 … 11 亥）—— 饭点的酒肆、早茶的茶摊 */
  busyHours?: readonly number[];
  /**
   * 谈完之后**会不会动身**（只是"可能"；真正走不走由 `social.shouldDepartAfterConversation` 判）。
   * 坐商恒 `false` —— 他谈完了还在铺子里，这正是"结束谈话 ≠ 离开地点"。
   */
  departs: boolean;
  /**
   * ★ T-111（D-141）：**说话习惯提示**（可选）—— 只写这一行当的称呼、用词与句式，
   * **不写**剧情事实、秘密、当前处境或与玩家的关系（那些各有权威来源，不能在这里偷渡）。
   * 只进 AI 载荷的 `voice.hint`（≤ `VOICE_HINT_MAX_CHARS` 字），不参与任何规则判定；
   * 不覆盖人格（`personalityOf` 照旧是性情 / 说话方式的来源）。
   */
  speechHint?: string;
}

/**
 * 固定卡司的本职档案（**只列 tier ≤ 2 且不走脚本的人**）。
 *
 * 不在表里的：李慕白（tier3，脚本）· 考核长老（脚本，M7-08）—— 两人在 `talk` 里
 * **先于**社交层返回，本表对他们没有意义。随机路人走 `fallbackProfile`（按 `roam` 兜底）。
 */
export const SOCIAL_PROFILES: Readonly<Record<string, SocialProfile>> = {
  ...Object.fromEntries(Object.entries(PUBLIC_CLINIC_CHARACTERS).map(([id, d]) => [id, d.profile])),
  ...Object.fromEntries(VISITOR_ACTIVITY_CONFIGS.map(c => [c.attendant.id, c.attendant.profile])),
  ...Object.fromEntries(chapter2ConfiguredDetails(SECTS, CHAPTER2_REGION_CAST).map(([id, d]) => [id, d.social])),
  ...Object.fromEntries(Object.values(SECTS).flatMap(sect=>(sect.peers??[]).map(peer=>[peer.npcId,{role:'local' as const,duty:peer.dutyText,busy:0 as const,departs:false}]))),
  ...Object.fromEntries(Object.values(SECTS).flatMap(sect => Object.entries(sect.people ?? {}).map(([id, p]) => [id, p.profile]))),
  ...Object.fromEntries(Object.entries(GOLDEN_NPC_DETAILS).map(([id, d]) => [id, d.social])),
  ...Object.fromEntries(Object.entries(DEITY_NPC_DETAILS).map(([id, d]) => [id, d.social])),
  ...Object.fromEntries(Object.entries(NASCENT_NPC_DETAILS).map(([id, d]) => [id, d.social])),
  fangshouyi: { role: 'official', duty: '讲解修习门道', busy: 0, departs: false },
  yanlao: { role: 'recluse', duty: '看守旧卷', busy: 0, departs: false },
  sunboyong: { role: 'official', duty: '核对勤务与贡献账', busy: 0, departs: false },
  liushen: { role: 'laborer', duty: '照料药田', busy: 0, departs: false },
  shida: { role: 'laborer', duty: '清点矿料', busy: 0, departs: false },
  lutie: { role: 'craftsman', duty: '整理炼器材料', busy: 0, departs: false },
  qianbanliang: { role: 'shopkeeper', duty: '看守丹房', busy: 0, departs: false },
  chaposhi:     { role: 'shopkeeper', duty: '招呼茶客', busy: 0, busyHours: [4, 5, 6], departs: false },
  qier:         { role: 'wanderer',   duty: '讨口吃的', busy: 0, departs: false },
  qiaofu:       { role: 'laborer',    duty: '砍柴',     busy: 1, departs: true },
  huolang:      { role: 'traveler',   duty: '挑担卖货', busy: 1, departs: true },
  wangzhanggui: {
    role: 'shopkeeper', duty: '看店算账', busy: 0, busyHours: [6, 9, 10], departs: false,
    speechHint: '买卖人口吻：称对方"客官"，客套里带着招呼生意，话头爱往店里的营生上拐'
  },
  chenyaoshi:   { role: 'shopkeeper', duty: '抓药看铺', busy: 0, departs: false },
  zhaotieshan:  { role: 'craftsman',  duty: '打铁',     busy: 1, busyHours: [4, 5, 6, 7], departs: false },
  zhoudatyan: {
    role: 'hunter', duty: '进山打猎', busy: 1, departs: true,
    speechHint: '猎户口吻：大白话，直来直去，句子短；讲事爱讲具体（在哪、什么样），不讲大道理'
  },
  xuanqingzi: {
    role: 'recluse', duty: '喝酒', busy: 0, departs: false,
    speechHint: '修道人口吻：像在讲道理，多用短句，偶尔半文半白，爱拿一句反问点人，话不说满'
  },
  luchi:        { role: 'traveler',   duty: '传递驿报', busy: 1, departs: true },
  shenbo:       { role: 'shopkeeper', duty: '守渡口',   busy: 0, departs: false },
  menghe:       { role: 'laborer',    duty: '河边干活', busy: 0, busyHours: [3, 4, 5], departs: true },
  yinjie_dizi:  { role: 'official',   duty: '守山门',   busy: 0, departs: false },
  kaohe_zhishi: { role: 'official',   duty: '看守演武台', busy: 0, departs: false },
  /* ★ 2026-10-06 合流补登记：坊市收货掌柜（tier1 固定卡司 ⇒ 本职档案不能缺；坐商不动身） */
  cenjiu:       { role: 'shopkeeper', duty: '收坊市货', busy: 0, departs: false }
};

/** 表外的人（随机路人 / 升格的人）：按 `roam` 兜底 —— 流浪的就是在赶路，其余是本地人 */
export function fallbackProfile(roam: boolean, _tier: NpcTier): SocialProfile {
  return roam
    ? { role: 'traveler', duty: '赶路', busy: 1, departs: true }
    : { role: 'local', duty: '忙自己的事', busy: 0, departs: false };
}

/* ============================================================================
 * 二、收尾（END_CONVERSATION）—— 他说的最后一句（`say`，由规则层发出）
 * ========================================================================== */

/** 结束谈话的理由（闭集）—— 由规则层判定，决定用哪一格的收尾句 */
export const SOCIAL_END_REASONS = ['patience', 'busy', 'night', 'repeat', 'rude'] as const;
export type SocialEndReason = (typeof SOCIAL_END_REASONS)[number];

/** 与本职强相关的两类理由：按角色给句（**每角色每格 2 句**） */
export const CLOSING_BY_ROLE: Readonly<Record<SocialRole, { busy: readonly string[]; patience: readonly string[] }>> = {
  shopkeeper: {
    busy: ['（朝门口望了一眼）"来客了。您自便，我先去招呼。"', '（手里没停）"铺子里离不开人，改日再聊。"'],
    patience: ['（把抹布往肩上一搭）"话就说到这儿吧，我还得看着铺子。"', '"好了好了，该说的都说了。要买什么再叫我。"']
  },
  craftsman: {
    busy: ['（抡起锤子）"炉火要凉了，没空闲扯。"', '（头也不抬）"手上的活等不得，你自便。"'],
    patience: ['（把锤子往砧上一放）"行了，我这儿还一堆活。"', '"说够了。要打东西再来找我。"']
  },
  laborer: {
    busy: ['（把担子往肩上一耸）"天不等人，我得赶在天黑前把活干完。"', '"不跟你扯了，手里的活还没干完。"'],
    patience: ['（擦了把汗）"就这些了，我该干活去了。"', '"成了，我也没别的可说了。"']
  },
  traveler: {
    busy: ['（紧了紧行囊）"还要赶下一程，回头再说。"', '"路还长着，耽搁不起。"'],
    patience: ['"就说到这儿，我得赶路了。"', '（拍了拍身上的土）"好了，正事要紧，我走了。"']
  },
  wanderer: {
    busy: ['（缩了缩脖子）"我还得去讨口吃的……"', '"别问啦，肚子饿着呢。"'],
    patience: ['（往墙根一缩）"不说了不说了。"', '"我知道的就这么多。"']
  },
  hunter: {
    busy: ['（紧了紧腰间的弓）"日头正好，我得进山了。"', '"再晚猎物就躲起来了，回头聊。"'],
    patience: ['（拍了拍腰间的野兔）"该说的都说了，我去收套子。"', '"行了，山里还有事等着我。"']
  },
  recluse: {
    busy: ['（晃了晃酒壶）"酒还没喝完，莫扰。"', '"老道乏了。"'],
    patience: ['（闭上眼）"说多了无益。去吧。"', '（仰头灌了一口酒）"缘分到这儿，够了。"']
  },
  official: {
    busy: ['（正了正衣襟）"差事在身，恕不奉陪。"', '"我还有公事，你先忙你的。"'],
    patience: ['"该交代的都交代了。去吧。"', '（转过身去）"就这些，别耽误我办差。"']
  },
  local: {
    busy: ['"我这儿还有事，改天再说吧。"', '（看了看手里的活计）"先不聊了。"'],
    patience: ['"好了，话就说到这儿。"', '（摆了摆手）"我也该去忙了。"']
  }
};

/** 与本职无关的三类理由：通用句 */
export const CLOSING_GENERIC: Readonly<Record<'night' | 'repeat' | 'rude', readonly string[]>> = {
  night: ['（抬头看了看天色）"天不早了，该歇了。"', '"夜深了，你也早些找地方落脚吧。"'],
  repeat: ['（皱了皱眉）"这话你方才问过了。我没什么好再说的。"', '"翻来覆去就这几句，恕我不陪了。"'],
  rude: ['（脸色沉了下来）"话不投机，就此别过。"', '（冷冷看了你一眼）"……"']
};

/* ============================================================================
 * 三、结束之后又来搭话（碰壁）—— 白描（`sys`，只给本人看）
 * ========================================================================== */

export const BRUSH_OFF: Readonly<Record<'generic' | 'pester' | 'rude', readonly string[]>> = {
  generic: ['（{name}忙着自己的事，没再理你。）', '（{name}摆摆手，示意改日再说。）'],
  /* 结束后第 3 次及以后还来纠缠 */
  pester: ['（{name}干脆背过身去。）', '（{name}像是没听见。）'],
  rude: ['（{name}看都不看你一眼。）']
};

/* ============================================================================
 * 四、耐心见底前的一次提示（白描；每个会话至多一次）
 * ========================================================================== */

export const IMPATIENCE_CUE: Readonly<Record<SocialRole, string>> = {
  shopkeeper: '（{name}的眼睛又往门外瞟了一下。）',
  craftsman: '（{name}的手已经摸回了锤柄。）',
  laborer: '（{name}看了看天，又看了看手里的活计。）',
  traveler: '（{name}往路上望了一眼，像是急着赶路。）',
  wanderer: '（{name}的眼神开始往街上飘。）',
  hunter: '（{name}往山的方向望了一眼。）',
  recluse: '（{name}打了个哈欠。）',
  official: '（{name}的目光落回了手头的差事上。）',
  local: '（{name}的心思似乎已经不在这儿了。）'
};

/* ============================================================================
 * 五、岔开 / 婉拒 / 反问（他说的话）
 * ========================================================================== */

export const DEFLECT_LINES: Readonly<Record<'generic' | 'private', readonly string[]>> = {
  generic: ['"这个嘛……不好说。"', '"你问这个做什么？"', '"咱们换个话头吧。"'],
  /* 陌生人打听私事 */
  private: ['"咱们还没熟到说这个的份上。"', '"这是我自家的事，不劳挂心。"']
};

export const REFUSE_LINES: Readonly<Record<'repeat' | 'rude' | 'generic', readonly string[]>> = {
  repeat: ['"这话你方才问过了。"', '"同一件事，我不说第二遍。"'],
  rude: ['"说话客气些。"', '"你这话，我不接。"'],
  generic: ['"这我不便多说。"']
};

export const ASK_BACK_LINES: Readonly<Record<'stranger' | 'familiar', readonly string[]>> = {
  stranger: ['"看你面生，打哪儿来的？"', '"你一个人上路？"'],
  familiar: ['"这些日子忙什么呢？"', '"你呢？近来可还顺当？"', '"上回之后，你去了哪儿？"']
};

/* ============================================================================
 * 六、认出你 / 提起旧事（会话开场，关系够了才有）
 * ========================================================================== */

export const GREET_LINES: Readonly<Record<'nod' | 'warm' | 'wary', readonly string[]>> = {
  /* 白描 */
  nod: ['（{name}朝你点了点头，像是认得你。）'],
  /* 他说的话 */
  warm: ['"是你啊。"', '"哟，又见面了。"', '"来了？"'],
  /* 白描 */
  wary: ['（{name}见是你，神色冷了几分。）']
};

/**
 * 关系记忆的固定句式（`NpcMemory.what`，见 `relations.ts` 的 RULES）→ 他当面怎么提起。
 *
 * ⚠️ 只收**有指回事件**的那几种记忆；"他和我搭过话"太碎，不值得当面提（认出你就够了）。
 * ⚠️ 键必须与 `relations.ts` 的 `what` **逐字相同** —— 有一条定向断言扫这张表。
 */
export const RECALL_LINES: Readonly<Record<string, string>> = {
  '他和我做过买卖。': '"上回在我这儿买过东西的，是你吧？"',
  '他替我办成了托付的事。': '"上回那件事，多亏了你。"',
  '他与我一同经过一件大事。': '"那回的事，我到现在还记着。"',
  '他当着我的面动了手。': '"你那回动手，我可都看见了。"',
  '他在我这儿碰了壁。': '"上回的事，你别往心里去。"'
};

/**
 * REVEAL（规则态、且没有现成话题句时）：他凑近了些，说一件**他确实知道**的事。
 *
 * `{fact}` 取自他对这名玩家可见的知识（`facts.knowledgeVisibleTo`，T-092 的隐私读口）——
 * 模板只给姿态与引语，**内容一个字都不编**；他什么都不知道 ⇒ 不用这张模板（照常答话）。
 */
export const REVEAL_TEMPLATE = '（往你这边凑了凑，压低了声音）"我听人说——{fact}"';
/** 引述知识的字数上限（超出截断加"…"） */
export const REVEAL_FACT_MAX_CHARS = 40;

/* ============================================================================
 * 七、离场白描（`sys` · scene —— 位置变化是世界事实，同地点的人都看得见）
 * ========================================================================== */

export const DEPART_LINES: Readonly<Record<SocialRole | 'home', string>> = {
  home: '{name}说要回去照看，往{dir}去了。',
  shopkeeper: '{name}收了摊子上的东西，往{dir}去了。',
  craftsman: '{name}扛起家什，往{dir}去了。',
  laborer: '{name}扛起活计，往{dir}去了。',
  traveler: '{name}收拾好行装，往{dir}去了。',
  wanderer: '{name}拍拍屁股，往{dir}去了。',
  hunter: '{name}背起弓，往{dir}去了。',
  recluse: '{name}拎着酒壶，晃晃悠悠往{dir}去了。',
  official: '{name}收起东西，往{dir}去了。',
  local: '{name}往{dir}去了。'
};
