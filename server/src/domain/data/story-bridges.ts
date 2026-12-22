/**
 * STORY-THREAD-B2：全书"主线之桥"登记表（D-STORY-CANON-01；方案见 docs/story-overview-20261104/07-串联方案.md §4）。
 *
 * 桥 = 一条**个人**线头事实：随机/旁支内容（奇遇、告示、世界事件……）产出它，主线节点读取它，
 * 只给"捷径 / 多揭一层 / 免费入口 / 多一句话 / 折扣"，**永远不替代**真实战斗、出力、当面交付与境界。
 *
 * ## 三条硬纪律（`validateStoryBridges` 钉着）
 * 1. **可行动**（AnSen 2026-11-04）：每条桥必须带 `hint`——点名固定地点 + 常驻人物 + 找不到时的补救一句。
 * 2. **产出与消费成对**：`status: 'live'` 的桥必须同时有 `sources` 与 `consumers`；
 *    还没有消费者（NPC 回应、章节读取）的桥只能是 `'reserved'`——**不许玩家拿到一条没人接的线头**。
 * 3. **必有稳定路径**：`stablePath` 写明不靠随机也能拿到同等结果的那条路。
 *
 * 本文件只有数据与校验，不含玩家状态读写（见 `domain/story-bridge.ts`）。
 */

export const BRIDGE_EFFECTS = ['reach', 'layer', 'lead', 'cue', 'discount'] as const;
export type BridgeEffect = (typeof BRIDGE_EFFECTS)[number];
export type BridgeStatus = 'live' | 'reserved';

export interface BridgeHint {
  /** 拿到线头当下玩家看到的一句话：说清下一步去找谁 */
  readonly text: string;
  /** 目的地点（登记进"前往"并点亮地图认知） */
  readonly go: string;
  readonly npcId: string;
  /** 人不在 / 找不到时的补救一句 */
  readonly fallback: string;
}

export interface BridgeDef {
  readonly id: string;
  readonly effect: BridgeEffect;
  readonly status: BridgeStatus;
  /** 可产出这条线头的来源（`encounter:<id>` / `board:<id>` / `incident:<id>` / `story:<id>`…） */
  readonly sources: readonly string[];
  /** 读取这条线头的消费者（`ch4:free_entry` / `npc:<id>:<topic>` / `story:<eventId>`…） */
  readonly consumers: readonly string[];
  /** 不依赖随机也能达到同等结果的稳定路径（文字说明） */
  readonly stablePath: string;
  readonly hint: BridgeHint;
  /**
   * 提示点名的那位 NPC 见到持有线头的玩家时**主动说的一句**（每人一次；`consumers` 含 `npc:<id>:recognize` 的桥必填）。
   * 只指路、不给数值与奖励，不揭 canon 底牌（母题词汇表）。
   */
  readonly reply?: string;
}

/**
 * 当前登记：第一章三条奇遇线头已 `live`（产出 = 奇遇结果的 `lead`，消费 = 点名 NPC 的主动一句 `reply`，成对上线）；
 * 其余仍 `reserved`，等各自的产出/消费者落地后再改。
 */
export const STORY_BRIDGES: readonly BridgeDef[] = Object.freeze([
  {
    id: 'bridge_sealed_box', effect: 'lead', status: 'live',
    sources: ['encounter:enc_sealed_box'], consumers: ['npc:zhaotieshan:recognize'],
    stablePath: '第二章阶段 3「残图上的旧地名」等固定入口本就给出封材用途线索，不依赖这条奇遇',
    hint: { text: '匣底的封纹不像凡匠手艺。铁匠铺的赵铁山见多识广，或许认得是哪路手艺。', go: 'tiepu', npcId: 'zhaotieshan', fallback: '赵铁山不在铺里时，去酒肆问王掌柜他的去向。' },
    reply: '“这封纹……不是凡匠的手艺，是山上炼出来的。镇上的铁匠打不出这种活。你要想知道山上谁在用它，往后真上了青云山，多留心他们的外务堂。”'
  },
  {
    id: 'bridge_dead_herbs', effect: 'lead', status: 'live',
    sources: ['encounter:enc_abandoned_cart'], consumers: ['npc:chenyaoshi:recognize'],
    stablePath: '第一章官道细搜与回报旧案本就给出枯药佐证',
    hint: { text: '药材枯成灰，不像寻常虫害。回春药铺的陈药师能看出药性是怎么没的。', go: 'yaopu', npcId: 'chenyaoshi', fallback: '陈药师不在时，去酒肆向王掌柜打听他的去向。' },
    reply: '“药性是被抽走的，不是被虫蛀的。抽得这样干净，我只在一种地方见过——有人拿封物的法子压着灵气的时候。这话你说给王掌柜听，他正在对那批货的账。”'
  },
  {
    id: 'bridge_sealed_warehouse', effect: 'lead', status: 'live',
    sources: ['encounter:enc_sealed_warehouse'], consumers: ['npc:wangzhanggui:recognize'],
    stablePath: '第二章阶段 4「混装的灵性材料」等固定入口给出坊市与宗门的联系',
    hint: { text: '封条上残着一个偏旁。酒肆的王掌柜走南闯北，或许认得这是谁家的封法。', go: 'jiushi', npcId: 'wangzhanggui', fallback: '王掌柜不在时，酒肆里的玄清子也见过些山上的东西。' },
    reply: '“那个偏旁我见过。商号的封条不用这个，是山上的封法。云集坊市那间废货栈，有人替山上看着——你往后在坊市里碰上混着灵性材料的货，留个心眼。”'
  },
  {
    id: 'bridge_south_caravan', effect: 'lead', status: 'live',
    sources: ['story:south_caravan', 'encounter:lead_f_south_wagon'], consumers: ['ch4:free_entry', 'npc:huzhanggui:recognize'],
    stablePath: '第四章原有免费线索（south_hint / blue_shoes / supply_link）或付 20 下品情报费',
    hint: { text: '云集坊市来过一支南边的商队，货单抬头只写"东家"。胡掌柜收过他们的退货信。', go: 'yj_jie', npcId: 'huzhanggui', fallback: '胡掌柜不在时，坊市街口的告示栏下可以打听。' },
    reply: '“南边来的车？货单抬头不写店号，只写‘东家’，对不对？那种单子我收过退货信，封绳的结法同你说的一样。往后你要是走得远，到了南边，再留心这两个字。”'
  },
  {
    id: 'bridge_ledger_mismatch', effect: 'lead', status: 'live',
    sources: ['story:ledger_mismatch', 'encounter:lead_g_ledger_page'], consumers: ['ch4:free_entry', 'npc:shoudeng:recognize'],
    stablePath: '同上',
    hint: { text: '分宗每年报给总宗的封材账，数目对不上。借雷坡的守灯人见过最老的几页。', go: 'gd_thunder_slope', npcId: 'shoudeng', fallback: '守灯人不在坡上时，去渡劫台找管事褚叔夜。' },
    reply: '“这种页我见过一回。封材的数目年年一个样，不像一年一年真数出来的，倒像有人先定了数，再去凑账。我只认得灯，不认得账——别的，你去问管账的人。”'
  },
  {
    id: 'bridge_eye_water', effect: 'lead', status: 'live',
    sources: ['encounter:enc_reed_voices', 'encounter:enc_sunken_boat'], consumers: ['npc:huzhanggui:recognize'],
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）',
    hint: { text: '泽里有些说不清的动静和漏气的地方。走水路的货，胡掌柜听船夫提过不少。', go: 'yj_jie', npcId: 'huzhanggui', fallback: '胡掌柜不在时，去酒肆向王掌柜打听。' },
    reply: '“泽里那种口子，船夫提过。漏气的方位对着岸上两处地标，不像天生的，倒像有人量过。这样的地方不会只有一处——山上藏经阁的严老收着些旧手札，筑基以后他肯多给你看几页。”'
  },
  {
    id: 'bridge_eye_beast', effect: 'lead', status: 'live',
    sources: ['encounter:enc_ridge_trail', 'encounter:enc_eagle_cliff'], consumers: ['npc:jiange_guest:recognize'],
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）',
    hint: { text: '古道和崖壁上的怪事，常年走苍岭的人更清楚。剑阁外院的屈惊鸿每天都在那条道上来回。', go: 'ch3_sword_outer', npcId: 'jiange_guest', fallback: '屈惊鸿不在时，外院的试剑执事也认得那条路。' },
    reply: '“那道痕我也见过。拖的不是兽，是兽皮裹着的重物，走得很稳，是熟路。鹰愁涧上头没有鹰，也是同一回事。这样的地方不止一处，你多留个心。”'
  },
  {
    id: 'bridge_eye_taken', effect: 'lead', status: 'live',
    sources: ['encounter:lead_f_taken_eye'], consumers: ['npc:huzhanggui:recognize'],
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）',
    hint: { text: '灵脉口子边被人取过东西，取得很干净。云集胡掌柜收货见得多，或许认得这种取法。', go: 'yj_jie', npcId: 'huzhanggui', fallback: '胡掌柜不在时，去收货铺找岑九。' },
    reply: '“取得干净？那种取法我只在一种货上见过——下手前先量，量完才取，连碎屑都扫走。做这行的不是外行，也不是穷人。”'
  },
  {
    id: 'bridge_eye_valley', effect: 'lead', status: 'live',
    sources: ['encounter:lead_f_valley_prints'], consumers: ['npc:laoge:recognize'],
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）',
    hint: { text: '药谷口有串陌生的脚印。苍岭山脚的采药人老葛常在谷口附近走动。', go: 'cl_kou', npcId: 'laoge', fallback: '老葛不在时，去山脚找别的采药人问问。' },
    reply: '“谷口的脚印？靴底是菱格，鞋跟往左边磨偏。山里人没人穿那种鞋，咱们宗门的弟子也不是那个鞋样。我同人提过，没人当回事。”'
  },
  {
    id: 'bridge_eye_vein', effect: 'lead', status: 'live',
    sources: ['encounter:lead_f_gate_prints'], consumers: ['npc:cenjiu:recognize'],
    stablePath: '筑基后藏经阁严老处的旧手札（固定入口）',
    hint: { text: '石门前有人来回踱了三趟，像是在等人。云集收货铺的岑九对来路不明的灵砂最敏感。', go: 'yj_shouhuo', npcId: 'cenjiu', fallback: '岑九不在时，去街口问胡掌柜。' },
    reply: '“在门口反复踱步的，要么是送货的，要么是收货的。灵石渣还温，说明刚有人动过东西。你要查，别查人——查那批货的去处。”'
  },
  {
    id: 'bridge_lamp_stranger', effect: 'lead', status: 'live',
    sources: ['encounter:lead_g_stranger_lamp'], consumers: ['npc:shoudeng:recognize'],
    stablePath: '渡劫台褚叔夜的《借灯簿》（固定入口）',
    hint: { text: '灯阵里有盏灯点得不对。借雷坡的守灯人守灯多年，一眼就看得出。', go: 'gd_thunder_slope', npcId: 'shoudeng', fallback: '守灯人不在坡上时，去渡劫台找管事褚叔夜。' },
    reply: '“灯芯朝外？渡劫的人点灯，灯芯总是朝着自己。那盏不是。别问我是谁点的——我守灯这么些年，也想知道。”'
  },
  {
    id: 'bridge_patron_header', effect: 'lead', status: 'live',
    sources: ['encounter:lead_n_patron_header'], consumers: ['npc:ns_luheng:recognize'],
    stablePath: '第四章结案文字里本就有一句「东家」',
    hint: { text: '货单抬头只有两个字，没有店号。照夜货棚的陆衡天天验货，什么样的单子都见过。', go: 'ns_market', npcId: 'ns_luheng', fallback: '陆衡不在时，补给棚的江砾也常看货单。' },
    reply: '“抬头只写两个字的单子，南边来的货多半这样。我收货不问东家，只看封绳——封绳对得上，单子就算真的。”'
  },
  {
    id: 'bridge_seal_post', effect: 'lead', status: 'live',
    sources: ['encounter:lead_n_old_post'], consumers: ['npc:ns_wenqiao:recognize'],
    stablePath: '联修封印的世界事件（固定入口）',
    hint: { text: '守望坡的旧哨位有人动过。渡口的记事人闻桥只记亲眼核过的东西，或许有记录。', go: 'ns_crossing', npcId: 'ns_wenqiao', fallback: '闻桥不在时，渡口药庐的苏荫也常听来往的人说起。' },
    reply: '“旧哨位？每隔几年，是有人来点一次灯，点完就走，不留名。这条我没亲眼核过，不敢往簿子上写——你若见了灯，替我看一眼。”'
  },
  {
    id: 'bridge_split_goods', effect: 'lead', status: 'live',
    sources: ['encounter:lead_d_split_goods'], consumers: ['npc:dy_fangyan:recognize'],
    stablePath: '第五章三方各一句结语（固定入口）',
    hint: { text: '浅滩上有批被拆散的货。云阙货栈的方砚当面验货，最懂这种拆法。', go: 'dy_market', npcId: 'dy_fangyan', fallback: '方砚不在时，货栈旁的程屿也认得这种货。' },
    reply: '“一整批货拆成几份，卖给不同的买家，每家只拿到一块，拼不回去。这行最怕的就是这个：东西还在，可谁也说不清它原本是一整块。”'
  }
] as const);

/** 第四章可作为免费入口的桥线头（只收登记过、且声明了 `ch4:free_entry` 消费者的桥） */
export const CHAPTER4_BRIDGE_LEADS: readonly string[] = Object.freeze(
  STORY_BRIDGES.filter((b) => b.consumers.includes('ch4:free_entry')).map((b) => b.id)
);

export interface BridgeCatalog {
  locationExists(id: string): boolean;
  npcExists(id: string): boolean;
}

/** 返回违规清单（空 = 合法）。纯函数；不在模块顶层抛异常（AGENTS §八）。 */
export function validateStoryBridges(defs: readonly BridgeDef[] = STORY_BRIDGES, catalog?: BridgeCatalog): string[] {
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const d of defs) {
    if (!/^bridge_[a-z0-9_]{1,48}$/.test(d.id)) bad.push('id 不合法: ' + d.id);
    if (seen.has(d.id)) bad.push('id 重复: ' + d.id);
    seen.add(d.id);
    if (!(BRIDGE_EFFECTS as readonly string[]).includes(d.effect)) bad.push(d.id + ' 效果不在闭集');
    if (d.status !== 'live' && d.status !== 'reserved') bad.push(d.id + ' status 不合法');
    if (!d.stablePath.trim()) bad.push(d.id + ' 缺稳定路径');
    const h = d.hint;
    if (!h || !h.text.trim() || !h.go.trim() || !h.npcId.trim() || !h.fallback.trim()) bad.push(d.id + ' 提示不完整（可行动性）');
    if (d.status === 'live' && (d.sources.length < 1 || d.consumers.length < 1)) bad.push(d.id + ' live 必须同时有来源与消费者');
    if (d.consumers.some((c) => /^npc:[a-z0-9_]+:recognize$/.test(c))) {
      if (!d.reply || !d.reply.trim()) bad.push(d.id + ' NPC 认得线头却没写回应');
      if (!d.consumers.includes('npc:' + d.hint.npcId + ':recognize')) bad.push(d.id + ' 回应的人必须是提示点名的人');
    }
    if (d.effect === 'reach' && d.status === 'live' && !d.consumers.some((c) => c.startsWith('story:'))) bad.push(d.id + ' reach 只用于信息型节点');
    if (catalog && h) {
      if (!catalog.locationExists(h.go)) bad.push(d.id + ' 提示地点不存在: ' + h.go);
      if (!catalog.npcExists(h.npcId)) bad.push(d.id + ' 提示人物不存在: ' + h.npcId);
    }
  }
  return bad;
}
