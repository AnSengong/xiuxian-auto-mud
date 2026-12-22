/**
 * ★ **生活层 · 首批 19 人的表达约束**（NPC-LIFE-DEV-01-B；设计见 docs/npc-life-layer-20261101/CONTENT-PERSONAS.md）
 *
 * 这张表只管「怎么说」，**不授予任何能力**：
 *   · `hint`   → 进现有 `voice.hint`（`SocialProfile.speechHint`，≤ `VOICE_HINT_MAX_CHARS`），只写称呼、用词与句式；
 *               **不写**剧情事实、秘密、当前处境、时辰/天气/水势等即时状态（那些各有权威来源）；
 *   · `evade`  → 规则层 `DEFLECT`（岔开）时替换通用句；AI 开着时它也是 `fallback_reply`，故 AI 失败/额度耗尽仍是这一句；
 *   · `unknown`→ 追问命中不了任何已发生/可透露事实时的「不知道」句（规则层与 AI 兜底共用）。
 *
 * 不在这里的东西（刻意）：人格 `NpcDef.personality` 不改——人物表里桂嫂/方守一/柳婶的人格修订仍是
 * 「待确认」（DRAFT §8），人格是全仓唯一入口 `personalityOf`、会影响其他规则与快照，不能靠口吻改动顺带改；
 * 这三人的修订口吻只通过 `hint` 表达。
 *
 * 已有作者 speechHint 的三人（王掌柜、周大眼、玄清子）**不覆盖**：`hint` 缺省，沿用 `data/social.ts` 原文。
 *
 * 宗门人物（柳婶/桂嫂/石大/方守一/何四/顾小满/沈青禾）的这些文字只是口吻；宗门生活内容（近况、痕迹）
 * 的可见范围由 A 侧的 `lifeViewFor` 等接口负责，本表不含任何近况事实。
 */

export interface LifePersona {
  /** 口吻提示（≤ 48 字）；缺省 ⇒ 沿用原有 speechHint */
  readonly hint?: string;
  /** 回避句（规则层 DEFLECT 用；已含引号） */
  readonly evade: string;
  /** 不知道句（已含引号） */
  readonly unknown: string;
}

export const LIFE_PERSONA: Readonly<Record<string, LifePersona>> = Object.freeze({
  /* ---- 青石镇 ---- */
  wangzhanggui: { evade: '“客官，这个不好说。来，先尝尝今儿的酒。”', unknown: '“这事我没听说。我这儿只知道酒价。”' },
  chenyaoshi: {
    hint: '药铺口吻：先问身子再唠叨，土白；不说没把握的药效',
    evade: '“陈年旧事，不提了。你这脸色，夜里睡够了没有？”', unknown: '“这我不清楚。我只管看病。”'
  },
  zhaotieshan: {
    hint: '铁匠口吻：忙时短而急，含糊；旧伤旧事含糊收口，不吹嘘',
    evade: '“忙着呢。要打东西就说，不打就让让火。”', unknown: '“不知道。我这儿只听得见锤子响。”'
  },
  zhoudatyan: { evade: '“这个别问。当心点儿就是了。”', unknown: '“没见过。没见过的我不乱说。”' },
  xuanqingzi: { evade: '“你问这个做什么？……喝茶也好，喝酒也好，别问天。”', unknown: '“贫道不知。不知道的事，说了就是打诳语。”' },
  chaposhi: {
    hint: '茶摊口吻：圆滑短句，先招呼茶客；提到儿子就收住话头',
    evade: '“喝茶，喝茶。这事不说了。”', unknown: '“没听说。茶摊上听的都是闲话，这个没有。”'
  },
  qier: {
    hint: '土白，戒心重，生人前爱讨价；熟了才多接半句，不编来历',
    evade: '“问这个做什么？……行行好，要问就给个馒头。”', unknown: '“不知道。我只看得见镇中心这一块。”'
  },
  qiaofu: {
    hint: '樵夫口吻：土白，略圆滑，爱讲山里规矩，不包打听',
    evade: '“山里的事，少问。山里头，莫回头。”', unknown: '“不晓得。我只认得砍柴的那几条道。”'
  },
  huolang: {
    hint: '货郎口吻：絮叨爽朗，带吆喝；只传已知的话，不编外地新事',
    evade: '“哎哎，官面上的事，不谈不谈。看看针线？”', unknown: '“这个我还真没听说——听说了头一个告诉你。”'
  },
  luchi: {
    hint: '驿卒口吻：先说要紧的，话不说满；不提信里内容，不断言天色',
    evade: '“信里的事，不归我说。赶路记得早些落脚。”', unknown: '“这事我不清楚，不敢乱说。”'
  },
  shenbo: {
    hint: '渡口人口吻：客气、慢，谈水留分寸；不断言水势和船况',
    evade: '“那年的事……不提了。过河的事，照渡口的规矩来。”', unknown: '“这件事我不清楚，不好乱说。”'
  },
  menghe: {
    hint: '河湾村后生口吻：直冲实话，乡音；爱问外面什么样，不装修士腔',
    evade: '“这个我不说。你沿着木牌走，别绕远。”', unknown: '“不知道。我没出过远门。”'
  },
  /* ---- 青云宗外门（口吻而已；宗门生活内容的可见范围归 A 侧接口） ---- */
  liushen: {
    hint: '药园妇人口吻：客气带乡音；有人糟践苗就当面顶回去，不绕弯',
    evade: '“收成按药田的规矩算，不能凭一句话多记。”', unknown: '“这我不知道。药园外头的事，我少打听。”'
  },
  guisao: {
    hint: '膳堂厨娘口吻：絮叨家常，爱劝吃；一句常带两件事，不许诺饭食',
    evade: '“这事我不管，我只管灶上。吃了没有？”', unknown: '“没听说。膳堂里只听得见碗响。”'
  },
  shida: {
    hint: '监工口吻：嗓门大，话短，命令式；护着干活的人，不提自己',
    evade: '“少问，干活干活。”', unknown: '“不知道。矿上以外的事别问我。”'
  },
  fangshouyi: {
    hint: '讲师口吻：慢，爱打比方，常反问让人自己想；不说教，不许诺传功',
    evade: '“这个要按堂里的规矩来。你先说说，你自己怎么想？”', unknown: '“不知道。不知道的，我不拿来讲。”'
  },
  hesi: {
    hint: '杂役口吻：土白，开口先说“这事吧”；传话前先核对，不传没影的事',
    evade: '“这事吧，我还没核对，不好乱说。”', unknown: '“这事吧……我也没听说。”'
  },
  guxiaoman: {
    hint: '直冲、急，爱揽事；揽事不揽规则，偶尔说完才觉得说多了',
    evade: '“这个……我管不了，你去问执事！”', unknown: '“不知道！这事你得当面问清楚，别听我瞎说。”'
  },
  shenqinghe: {
    hint: '极简，常一句话；不确定就直说“不确定”，不把话说死',
    evade: '“不说。”', unknown: '“不知道。”'
  }
});

/** 首批名单（顺序 = 人物表顺序；测试与文档核对用） */
export const LIFE_PERSONA_IDS: readonly string[] = Object.freeze(Object.keys(LIFE_PERSONA));

/** AnSen 2026-11-02: approve only the 38 fallback lines and 16 hints, never personality values or AI capabilities. */
export const LIFE_PERSONA_APPROVED_IDS: readonly string[] = Object.freeze([
  'wangzhanggui','chenyaoshi','zhaotieshan','zhoudatyan','xuanqingzi','chaposhi','qier','qiaofu','huolang',
  'luchi','shenbo','menghe','liushen','guisao','shida','fangshouyi','hesi','guxiaoman','shenqinghe'
]);

export function lifePersonaOf(npcId: string): LifePersona | undefined {
  return LIFE_PERSONA_APPROVED_IDS.includes(npcId) ? lifePersonaDraftOf(npcId) : undefined;
}

/** Review-only access; draft text must not bypass the approval gate in gameplay. */
export function lifePersonaDraftOf(npcId: string): LifePersona | undefined {
  return Object.hasOwn(LIFE_PERSONA, npcId) ? LIFE_PERSONA[npcId] : undefined;
}

/** 回避句；不在名单里 ⇒ undefined（调用方回到通用句池） */
export function lifeEvadeLine(npcId: string): string | undefined {
  return lifePersonaOf(npcId)?.evade;
}

/** 不知道句；不在名单里 ⇒ undefined */
export function lifeUnknownLine(npcId: string): string | undefined {
  return lifePersonaOf(npcId)?.unknown;
}
