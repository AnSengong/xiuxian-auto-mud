/**
 * 永不枯竭的 NPC 随机生活引擎（规则为骨，零 LLM 也能持续运转）。
 *
 * 设计目标：
 * 1. 纯规则 + 确定性子种子（`lod.draw`），永不调用 `Math.random()`，不依赖在线人数；
 * 2. 覆盖全图所有存活且清醒的 NPC（固定卡司、生面孔路人、奇遇落户活人），绝不因固定脚本耗尽而静止；
 * 3. 按职业/身份/境界/时辰/所在地点生成单人随机生活态、同地双人随机互动（推进 `ties`）、
 *    以及每个世界日 1 条已发生的随机生活风闻（`world` 级事实，不与当前位置冲突）；
 * 4. 将当前正在做的活计写入既有 `NpcState.activity`（由 `world-repo` 自动持久化，零迁移），
 *    供场景卡片与对话上下文实时展示。
 *
 * 开关：`WorldState.npcRandomLife`（仅由装配层注入，不落库、`newWorld()` 不预置）。
 */
import type { GameEvent, Player, TickState, WorldState } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { npcDefOf, type ResolvedNpc } from './npc-registry.ts';
import { isNpcAliveAt } from './personality.ts';
import { isAsleep, headingHome } from './npc-schedule.ts';
import { isEscorted } from './escort.ts';
import { partyNpcReserved } from './party/reservation.ts';
import { socialActorReserved } from './living-world/social-reservation.ts';
import { dailyReservations } from './npc-daily-rules.ts';
import { recordTie } from './npc-ties.ts';
import { draw, evolutionSeqOf } from './lod.ts';
import { markNpcChanged } from './persistence-change.ts';

export type RandomLifeCategory = 'merchant' | 'wanderer' | 'cultivator' | 'outlaw';
export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

interface SoloActivityEntry {
  /** 挂在人物卡上的当下正在忙活的状态短语 */
  activity: string;
  /** 落入场景事件流的事实句（支持 `{name}` / `{loc}` 占位） */
  eventText: string;
}

interface PairInteractionEntry {
  /** 落入场景事件流的事实句（支持 `{a}` / `{b}` / `{loc}`） */
  eventText: string;
  /** A 视角的状态短语（支持 `{other}`） */
  activityA: string;
  /** B 视角的状态短语（支持 `{other}`） */
  activityB: string;
  /** 对双方交情（ties）的微调 */
  famDelta: number;
  trustDelta: number;
  /** 仅限修士间的切磋/论道 */
  cultivatorOnly?: boolean;
}

/** 每次世界演化，至多更新几位 NPC 的单人随机生活态（控密防刷屏） */
export const RANDOM_LIFE_MAX_SOLO_PER_STEP = 2;
/** 每次世界演化，触发单人生活事件的概率 */
export const RANDOM_LIFE_SOLO_CHANCE = 0.55;
/** 每次世界演化，同地双人随机小互动的触发概率 */
export const RANDOM_LIFE_PAIR_CHANCE = 0.35;
/** 每日生活风闻触发的固定时辰（午时 = 6） */
export const RANDOM_LIFE_RUMOR_HOUR = 6;

export function dayPhaseOf(hour: number): DayPhase {
  if (hour >= 3 && hour <= 5) return 'dawn';
  if (hour >= 6 && hour <= 8) return 'day';
  if (hour >= 9 && hour <= 11) return 'dusk';
  return 'night';
}

const MERCHANT_IDS = new Set(['wangzhanggui', 'chenyaoshi', 'zhaotieshan', 'chaposhi']);

export function randomLifeCategoryOf(def: ResolvedNpc): RandomLifeCategory {
  if (MERCHANT_IDS.has(def.id)) return 'merchant';
  const occ = `${def.currentOccupation} ${def.occupation0} ${def.name}`;
  if (/邪修|山贼|劫修|匪/.test(occ)) return 'outlaw';
  if (/掌柜|铁匠|药师|茶博士|游商|行商|货郎|商/.test(occ)) return 'merchant';
  if (def.realm >= 1 || /散修|修士|道士|长老|执事|弟子|剑客|使者/.test(occ)) return 'cultivator';
  return 'wanderer';
}

const SOLO_POOL: Readonly<Record<RandomLifeCategory, Readonly<Record<DayPhase, readonly SoloActivityEntry[]>>>> = {
  merchant: {
    dawn: [
      { activity: '清点早市货架，顺手掸去尘灰', eventText: '{name}在{loc}卸下门板，逐样清点今早的货物。' },
      { activity: '烧旺炭炉，预备一天的营生', eventText: '{name}往{loc}的炭炉里添了几块干柴，青烟慢慢升起。' },
      { activity: '站在门前看了看天色与街面', eventText: '{name}站在{loc}门口抬头望了望晨雾，捋了捋袖口。' },
      { activity: '把昨夜记下的旧账重新核了一遍', eventText: '{name}在{loc}翻开泛黄的账本，算珠轻响了几声。' }
    ],
    day: [
      { activity: '一边照看营生，一边留神街上风声', eventText: '{name}在{loc}手脚麻利地打理着铺面，时不时望一眼街口。' },
      { activity: '把零碎物件分门别类码齐', eventText: '{name}在{loc}把零散的器物一一摆正，顺手擦净台面。' },
      { activity: '泡了壶粗茶，趁闲歇口气', eventText: '{name}在{loc}倒了碗热茶，吹散浮沫抿了一口。' },
      { activity: '试了试手边器具的成色与分量', eventText: '{name}在{loc}拿起一件旧货端详片刻，轻轻点了点头。' }
    ],
    dusk: [
      { activity: '拢齐本日账目，慢慢收拾摊面', eventText: '日影西斜，{name}在{loc}把摊开的物件逐一收回柜里。' },
      { activity: '趁着暮色查点门闩与灯油', eventText: '{name}在{loc}添满油灯，又试了试门栓牢不牢靠。' },
      { activity: '靠在门框边，看晚归的行人走过', eventText: '{name}倚在{loc}门边歇气，目光跟着晚归的脚步缓缓挪动。' },
      { activity: '把明日要用的料子提前备在案边', eventText: '{name}在{loc}将明早要动手的料子码在案角，拍了拍手上的灰。' }
    ],
    night: [
      { activity: '挑灯核对今夜未完的细务', eventText: '夜色已深，{name}在{loc}灯下低头理着零碎物件。' },
      { activity: '听着夜风，静静守着灯火', eventText: '{name}在{loc}拨亮灯芯，屋里映出一小片暖黄。' }
    ]
  },
  wanderer: {
    dawn: [
      { activity: '整顿行囊，准备趁早赶路或谋生', eventText: '{name}在{loc}勒紧鞋带与包裹，朝路口张望了一阵。' },
      { activity: '蹲在路边啃了半块干粮', eventText: '{name}在{loc}靠着石墩坐下，就着冷水咽了几口干粮。' },
      { activity: '观察清晨露水与林间足迹', eventText: '{name}在{loc}低头端详着新踩出的泥印，若有所思。' },
      { activity: '把背篓和绳索重新绑紧', eventText: '{name}在{loc}把松了的麻绳重系了一道，试着掂了掂分量。' }
    ],
    day: [
      { activity: '在街角歇脚，听来往行人闲谈', eventText: '{name}在{loc}找了处阴凉歇脚，耳朵竖着听过路人说话。' },
      { activity: '低头修补磨损的草鞋与器具', eventText: '{name}在{loc}掏出麻线，慢条斯理地补着磨破的边角。' },
      { activity: '四下张望，留意可换些铜板的行当', eventText: '{name}在{loc}转了半圈，打量着各处铺面的动静。' },
      { activity: '翻检随身杂物，挑出还能用的物件', eventText: '{name}在{loc}解开包袱清点了一遍，又小心收好。' }
    ],
    dusk: [
      { activity: '趁天未全黑，盘算今夜的落脚处', eventText: '暮色渐沉，{name}在{loc}望了望天边晚霞，收拢了行囊。' },
      { activity: '拂去衣摆尘土，慢步走回街口', eventText: '{name}在{loc}拍打着裤脚的山泥，长长舒了口气。' },
      { activity: '找块避风的墙根坐下歇气', eventText: '{name}在{loc}找了处背风的地方坐下，揉了揉发酸的肩背。' },
      { activity: '默数着今日攒下的微薄收获', eventText: '{name}在{loc}攥紧袖袋，神色比白日里松快了些。' }
    ],
    night: [
      { activity: '借着月色留神周围动静', eventText: '{name}在{loc}的暗影里停了停脚步，侧耳辨着远处的风声。' },
      { activity: '蜷在背风处闭目养神', eventText: '{name}在{loc}裹紧旧衣，半眯着眼听更鼓声从远处传来。' }
    ]
  },
  cultivator: {
    dawn: [
      { activity: '趁晨曦紫气，静坐吐纳调息', eventText: '{name}在{loc}面向东方静坐片刻，吐纳间气息绵长。' },
      { activity: '细细擦拭随身法器与剑锋', eventText: '{name}在{loc}取出布巾擦过随身器物，寒光微敛。' },
      { activity: '辨认周边灵气流动与山势变化', eventText: '{name}在{loc}立定凝神，似在感应这一带微弱的灵机。' },
      { activity: '翻阅随身玉简或旧录，默记心得', eventText: '{name}在{loc}低头翻看一卷旧札，指尖在纸页上轻叩。' }
    ],
    day: [
      { activity: '分拣晒干的灵草与符纸', eventText: '{name}在{loc}整理着随身药囊与符纸，神情专注。' },
      { activity: '缓步踱行，推演一招半式的心法', eventText: '{name}在{loc}负手缓行，指节随心念微微比划。' },
      { activity: '留神打听附近坊市与山野传闻', eventText: '{name}在{loc}驻足片刻，静听旁人议论近日山中异动。' },
      { activity: '调匀气息，化解先前行路的疲乏', eventText: '{name}在{loc}闭目调息了一阵，眉间倦意散去几分。' }
    ],
    dusk: [
      { activity: '借着晚风静立，复盘今日修行', eventText: '{name}在{loc}迎着晚风静立良久，似乎想通了一处关节。' },
      { activity: '收拢随身符箓与丹瓶，以备夜行', eventText: '{name}在{loc}检查了一遍腰间储物袋，将丹瓶挪到顺手处。' },
      { activity: '观望云气变幻，暗自卜算吉凶', eventText: '{name}在{loc}仰头看着归云，神色沉静无波。' },
      { activity: '于静处打坐半柱香，固本培元', eventText: '{name}在{loc}择一净石盘膝而坐，呼吸渐归平缓。' }
    ],
    night: [
      { activity: '夜深人静，独自引气入脉', eventText: '夜凉如水，{name}在{loc}静坐引气，周身尘埃微动。' },
      { activity: '仰望星斗，静思大道前路', eventText: '{name}在{loc}立于夜色之中，抬头望了许久星辰。' }
    ]
  },
  outlaw: {
    dawn: [
      { activity: '在岔道暗处察看往来行人脚印', eventText: '{name}在{loc}的阴影里瞥了眼路上的新辙，很快隐回暗处。' },
      { activity: '磨拭暗器与短刃，神色冷淡', eventText: '{name}在{loc}低头用磨石蹭过刃口，声响极轻。' }
    ],
    day: [
      { activity: '压低斗笠，不动声色地打量过客', eventText: '{name}在{loc}抱臂冷眼看着来往行人，半步未挪。' },
      { activity: '清点随身干粮与隐蔽退路', eventText: '{name}在{loc}环顾了一圈地势，心里记下几条小道。' }
    ],
    dusk: [
      { activity: '借暮色遮掩行迹，静待夜幕降临', eventText: '天色暗下来，{name}在{loc}往屋檐阴影里退了半步。' },
      { activity: '把包袱系紧，随时准备抽身离去', eventText: '{name}在{loc}把行囊束在背上，眼神警惕地扫过四周。' }
    ],
    night: [
      { activity: '趁夜风在林影与街角间悄声巡视', eventText: '夜色浓重，{name}在{loc}边缘掠过一眼，脚步几近无声。' },
      { activity: '在暗处调息，压低周身气息', eventText: '{name}在{loc}隐去身形，连呼吸都放得极缓。' }
    ]
  }
};

const PAIR_POOL: readonly PairInteractionEntry[] = [
  {
    eventText: '{loc}里，{a}与{b}碰了面，低声寒暄了几句近来的营生与路况。',
    activityA: '刚与{other}寒暄过几句',
    activityB: '刚与{other}闲谈了片刻',
    famDelta: 1,
    trustDelta: 0
  },
  {
    eventText: '{a}在{loc}同{b}互换了一点随身零碎，各自点点头收进了袖袋。',
    activityA: '刚与{other}换了些寻常物件',
    activityB: '刚同{other}互通了些有无',
    famDelta: 1,
    trustDelta: 1
  },
  {
    eventText: '{loc}一角，{a}向{b}打听起北山与官道的风声，两人说了好一会儿。',
    activityA: '刚向{other}打听完近来风声',
    activityB: '刚与{other}聊起官道见闻',
    famDelta: 1,
    trustDelta: 0
  },
  {
    eventText: '{a}与{b}在{loc}因一桩旧价钱拌了两句嘴，末了各自撇开脸忙自己的事。',
    activityA: '方才同{other}拌了两句嘴',
    activityB: '方才与{other}起了点小争执',
    famDelta: 1,
    trustDelta: -1
  },
  {
    eventText: '{loc}里，{a}递给{b}半碗热茶歇脚，两人并肩坐了小半个时辰。',
    activityA: '刚同{other}喝了碗歇脚茶',
    activityB: '刚承{other}请了半碗热茶',
    famDelta: 1,
    trustDelta: 1
  },
  {
    eventText: '{loc}空处，{a}与{b}各自拆了两招心法与步法，点到即止，互道了一声受教。',
    activityA: '刚与{other}切磋印证了两招',
    activityB: '刚同{other}论道拆招片刻',
    famDelta: 2,
    trustDelta: 1,
    cultivatorOnly: true
  },
  {
    eventText: '{a}与{b}在{loc}低声印证起吐纳行气的门道，说到会心处俱是颔首。',
    activityA: '刚与{other}交流过吐纳心得',
    activityB: '刚同{other}细谈了修行法门',
    famDelta: 1,
    trustDelta: 1,
    cultivatorOnly: true
  }
];

const DAILY_RUMOR_TEMPLATES: Readonly<Record<RandomLifeCategory, readonly string[]>> = {
  merchant: [
    '听说{name}前日又理了一回货栈，把积灰的旧件全翻出来晒了晒。',
    '镇上人提起{name}，说这几日门前常有熟客逗留，打听山外行情。',
    '有人见{name}托过路脚夫捎去一封书信，似在问南边新货的成色。',
    '听说{name}这两日手气不错，收了件成色颇佳的旧物件，却不急着出手。'
  ],
  wanderer: [
    '听说{name}前两日在官道边避过一场急雨，顺道听来几桩南边轶事。',
    '有人说{name}近来脚步勤快得很，清早就沿着青石路走了个来回。',
    '镇口茶摊里有人聊起{name}，说他前阵子在林边捡到几味耐放的山货。',
    '听说{name}把旧行囊缝补了一番，像是还打算在这片地界多待些日子。'
  ],
  cultivator: [
    '听说{name}前夜静坐悟出一丝灵机，连神色都比往日沉静了几分。',
    '有人见{name}在山脚远眺良久，似在推算近来灵脉微澜的来处。',
    '坊间传言{name}前日整理过一批符草旧录，正在寻合适时机试手。',
    '听说{name}近日常在镇郊缓行调息，与过路散修交换了不少山野见闻。'
  ],
  outlaw: [
    '有人低声提起{name}，说近来夜里常能在官道阴影外瞥见那道身影。',
    '听说{name}前两日在荒径边留过暗记，行踪越发捉摸不定。',
    '过路脚夫私下议论{name}，劝夜行的人莫要独自偏离大路。'
  ]
};

function isEligibleForRandomLife(
  w: WorldState,
  id: string,
  movedThisTick: ReadonlySet<string>,
  dailyHeld: ReadonlySet<string>
): ResolvedNpc | null {
  const st = w.npc[id];
  if (!st || st.departed || !isNpcAliveAt(w, id)) return null;
  if (movedThisTick.has(id)) return null;
  if (isAsleep(w, id) || headingHome(w, id)) return null;
  if (isEscorted(w, id) || partyNpcReserved(w, id) || socialActorReserved(w, id) || dailyHeld.has(id)) return null;
  const def = npcDefOf(w, id);
  if (!def || def.tier === 3) return null;
  return def;
}

function pickFrom<T>(pool: readonly T[], r: number): T {
  const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(r * pool.length)));
  return pool[idx]!;
}

/**
 * 每次世界演化执行一次的随机生活节拍（由 `worldTick` 调用）。
 *
 * 返回本次更新了生活态的 NPC ID 列表（供测试/诊断观测）。
 */
export function tickNpcRandomLife(
  state: TickState,
  events: GameEvent[],
  movedThisTick: ReadonlySet<string> = new Set()
): string[] {
  const w = state.world;
  if (w.npcRandomLife !== true) return [];

  const seq = evolutionSeqOf(w);
  const phase = dayPhaseOf(w.hour);
  const dailyHeld = dailyReservations(w);
  const eligible: Array<{ id: string; def: ResolvedNpc; loc: string }> = [];

  for (const id of Object.keys(w.npc).sort()) {
    const def = isEligibleForRandomLife(w, id, movedThisTick, dailyHeld);
    if (!def) continue;
    const loc = w.npc[id]!.loc;
    if (!LOCATIONS[loc]) continue;
    eligible.push({ id, def, loc });
  }
  if (!eligible.length) return [];

  const touched: string[] = [];
  const busyNow = new Set<string>();

  // 1) 同地双人随机小互动（优先给活世界制造人物间化学反应）
  const byLoc = new Map<string, Array<{ id: string; def: ResolvedNpc }>>();
  for (const item of eligible) {
    const list = byLoc.get(item.loc) ?? [];
    list.push({ id: item.id, def: item.def });
    byLoc.set(item.loc, list);
  }
  const pairLocs = [...byLoc.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  if (pairLocs.length > 0 && draw(w, 'world-event', 'random-life-pair', seq, 'gate') < RANDOM_LIFE_PAIR_CHANCE) {
    const [locId, members] = pickFrom(pairLocs, draw(w, 'world-event', 'random-life-pair', seq, 'loc'));
    const ranked = members
      .map(m => ({ m, r: draw(w, 'world-event', m.id, seq, 'pair-pick') }))
      .sort((x, y) => x.r - y.r || (x.m.id < y.m.id ? -1 : 1));
    const a = ranked[0]!.m;
    const b = ranked[1]!.m;
    const bothCultivators = randomLifeCategoryOf(a.def) === 'cultivator' && randomLifeCategoryOf(b.def) === 'cultivator';
    const pairPool = PAIR_POOL.filter(entry => !entry.cultivatorOnly || bothCultivators);
    const chosen = pickFrom(pairPool, draw(w, 'world-event', `${a.id}|${b.id}`, seq, 'pair-entry'));
    const locName = LOCATIONS[locId]?.name ?? locId;
    const text = chosen.eventText
      .replaceAll('{loc}', locName)
      .replaceAll('{a}', a.def.name)
      .replaceAll('{b}', b.def.name);

    w.npc[a.id]!.activity = chosen.activityA.replaceAll('{other}', b.def.name);
    w.npc[b.id]!.activity = chosen.activityB.replaceAll('{other}', a.def.name);
    markNpcChanged(w, a.id);
    markNpcChanged(w, b.id);
    recordTie(w, a.id, b.id, { fam: chosen.famDelta, trust: chosen.trustDelta }, w.tick);
    events.push({
      t: 'sys',
      text,
      loc: locId,
      audience: 'scene',
      npcId: a.id,
      knowledgeSource: 'world_daily'
    });
    busyNow.add(a.id);
    busyNow.add(b.id);
    touched.push(a.id, b.id);
  }

  // 2) 单人随机生活更新（至多 RANDOM_LIFE_MAX_SOLO_PER_STEP 位）
  if (draw(w, 'world-event', 'random-life-solo', seq, 'gate') < RANDOM_LIFE_SOLO_CHANCE) {
    const soloCandidates = eligible
      .filter(item => !busyNow.has(item.id))
      .map(item => ({ item, r: draw(w, 'world-event', item.id, seq, 'solo-pick') }))
      .sort((x, y) => x.r - y.r || (x.item.id < y.item.id ? -1 : 1))
      .slice(0, RANDOM_LIFE_MAX_SOLO_PER_STEP);

    for (const { item } of soloCandidates) {
      const cat = randomLifeCategoryOf(item.def);
      const pool = SOLO_POOL[cat][phase];
      const entry = pickFrom(pool, draw(w, 'world-event', item.id, seq, 'solo-entry'));
      const locName = LOCATIONS[item.loc]?.name ?? item.loc;
      const st = w.npc[item.id]!;
      // 若连续两次抽到相同状态短语，换池里的下一条，避免复读机观感
      let picked = entry;
      if (st.activity === entry.activity && pool.length > 1) {
        const nextIdx = (pool.indexOf(entry) + 1) % pool.length;
        picked = pool[nextIdx]!;
      }
      st.activity = picked.activity;
      markNpcChanged(w, item.id);
      touched.push(item.id);

      // 控制场景事件流密度：首位一定落 scene 事件，第二位 50% 静默更新状态（不刷屏）
      if (touched.length <= 2 || draw(w, 'world-event', item.id, seq, 'solo-emit') < 0.5) {
        events.push({
          t: 'sys',
          text: picked.eventText.replaceAll('{name}', item.def.name).replaceAll('{loc}', locName),
          loc: item.loc,
          audience: 'scene',
          npcId: item.id,
          knowledgeSource: 'world_daily'
        });
      }
    }
  }

  return touched;
}

/**
 * 每日一条随机生活风闻（挂 `tickClock`，每个世界日午时判定一次，不随 `rest(3)` 跳过）。
 * 只写已经发生、不会被当下位置推翻的事，提纯进传闻与 NPC 知识。
 */
export function tickNpcRandomLifeRumor(state: TickState, events: GameEvent[]): string | null {
  const w = state.world;
  if (w.npcRandomLife !== true) return null;
  if (w.hour !== RANDOM_LIFE_RUMOR_HOUR) return null;

  const candidates = Object.keys(w.npc)
    .sort()
    .map(id => ({ id, st: w.npc[id]!, def: npcDefOf(w, id) }))
    .filter((x): x is { id: string; st: NonNullable<WorldState['npc'][string]>; def: ResolvedNpc } =>
      !!x.def && !x.st.departed && isNpcAliveAt(w, x.id) && x.def.tier !== 3 && !!LOCATIONS[x.st.loc]);
  if (!candidates.length) return null;

  const picked = pickFrom(candidates, draw(w, 'world-event', 'random-life-rumor', w.day, 'who'));
  const cat = randomLifeCategoryOf(picked.def);
  const pool = DAILY_RUMOR_TEMPLATES[cat];
  const tmpl = pickFrom(pool, draw(w, 'world-event', picked.id, w.day, 'line'));

  events.push({
    t: 'sys',
    text: tmpl.replaceAll('{name}', picked.def.name),
    loc: picked.st.loc,
    audience: 'world',
    npcId: picked.id,
    knowledgeSource: 'world_daily'
  });
  return picked.id;
}

/** 供视图与对话安全读取某位 NPC 当前的随机生活态。 */
export function randomLifeActivityOf(w: WorldState, npcId: string): string | undefined {
  const st = w.npc[npcId];
  if (!st || st.departed || !isNpcAliveAt(w, npcId) || isAsleep(w, npcId)) return undefined;
  return typeof st.activity === 'string' && st.activity.trim() ? st.activity.trim() : undefined;
}

const RANDOM_LIFE_QUESTION_RE = /(?:现在|眼下|这会儿|此刻|近来|最近|方才|刚才|在此地|在这儿|在这边)?(?:在|都)?(?:忙些什么|忙什么|做什么|干什么|干些什么|忙啥|干啥|忙活什么|忙活啥|过得怎么样|近来如何|近来可好)/;
const NON_LIFE_INTENT_RE = /买|卖|购|换取|任务|委托|交付|拜师|入宗|价钱|多少钱|切磋|交易|疗伤丹|聚气散|延寿/;

/**
 * 任何活人（含奇遇落户活人 enc_*、生面孔路人 t_* 与常规固定 NPC）被问「在忙什么 / 近来如何」时，
 * 优先结合当下真实的 `NpcState.activity` 给出自然答复，避免回落成冰冷的「这事我不清楚」。
 * 绝不抢占买卖、委托、拜师、切磋等功能性意图。
 */
export function randomLifeReplyFor(w: WorldState, p: Player, npcId: string, raw: string): string | undefined {
  if (w.npcRandomLife !== true) return undefined;
  const st = w.npc[npcId];
  if (!st || st.departed || st.loc !== p.loc || !isNpcAliveAt(w, npcId)) return undefined;
  const trimmed = raw.trim().replace(/[？?。！!]+$/, '');
  if (!trimmed || trimmed.length > 32) return undefined;
  if (NON_LIFE_INTENT_RE.test(trimmed)) return undefined;
  if (!RANDOM_LIFE_QUESTION_RE.test(trimmed)) return undefined;

  if (isAsleep(w, npcId)) return '“这会儿本在歇息，有话天亮再说吧。”';
  const def = npcDefOf(w, npcId);
  if (!def) return undefined;
  const cat = randomLifeCategoryOf(def);
  const act = randomLifeActivityOf(w, npcId);
  const locName = LOCATIONS[p.loc]?.name ?? '这儿';

  if (!act) {
    if (cat === 'cultivator') return `“刚路过${locName}歇歇脚，顺便感应下周遭灵气罢了。”`;
    if (cat === 'merchant') return `“刚在${locName}喘口气，盘算着下一趟营生。”`;
    if (cat === 'outlaw') return `“在${locName}随便转转，别多管闲事。”`;
    return `“刚到${locName}歇脚，四处看看罢了。”`;
  }

  const clean = act.replace(/[。！!]+$/, '');
  if (clean.startsWith('刚') || clean.startsWith('方才')) {
    if (cat === 'cultivator') return `“倒也没什么要紧事，${clean}。道友这一路可还顺当？”`;
    if (cat === 'merchant') return `“还是老样子，${clean}。客官若有闲，不妨多坐会儿。”`;
    if (cat === 'outlaw') return `“${clean}。少打听旁人的事。”`;
    return `“还能忙些什么，${clean}。”`;
  }
  const body = clean.replace(/^(?:眼下|这会儿|此刻)?(?:正在|正)/, '');
  if (cat === 'cultivator') return `“眼下正在${body}，顺便留意些山外风声。”`;
  if (cat === 'merchant') return `“这会儿正${body}，手里活计总做不完。”`;
  if (cat === 'outlaw') return `“眼下正${body}，没事别往跟前凑。”`;
  return `“这会儿正${body}，讨口饭吃罢了。”`;
}
