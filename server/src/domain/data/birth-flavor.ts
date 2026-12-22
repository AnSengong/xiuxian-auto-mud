/**
 * ★ T-165：入世小传 / 外貌白描 / 口头禅 —— **掷命展示层的唯一数据出处**。
 *
 * 三条边界（每条都有测试钉着）：
 *   ① **纯展示**：这里只有字符串 —— 没有属性、没有概率、没有衰减。
 *      它改变「他是谁」的读法，不改变「他有多强」（数值池在 `world-data.ts`，本轮一字未动）；
 *   ② **文案自拟**：未取用任何上游内容（D-134 的导入流程：仙途可取数据但须登记许可与换算；
 *      Daoyou / CWS 只借思路）—— 本轮**不做任何第三方内容导入**；
 *   ③ **零 AI**：掷命不调 LLM（一次都不许有）。
 *
 * 生成函数接受注入的 `pickFn`（store.ts 的 `pick`）—— 刻意**不从 store import**：
 * store 要 import 本文件，反向 import 会成环；参数化顺带让测试可以传确定性抽取。
 */
import type { BirthFlavor } from '../types.ts';
import { MORE_ORIGIN_BIOS, MORE_APPEARANCES, MORE_CATCHPHRASES } from './birth-bios-more.ts';
import { NEW_ORIGIN_BIOS } from './birth-bios-origins2.ts';

/**
 * 每个出身的小传池（初版 4 出身 × 4 条；第二人称、1~2 句）。合并后的导出见下方 `ORIGIN_BIOS`。
 * ⚠️ 与 `world-data.ts` 里出身的 `desc` **不是一回事**：
 *   `desc` 说出身本身（"药铺学徒：识得百草……"），这里说**这个人**（"你在药铺碾了七年药……"）。
 */
const ORIGIN_BIOS_V1: Record<'orphan' | 'apprentice' | 'escort' | 'castout', string[]> = {
  orphan: [
    '你是喝百家粥长大的。山下的风比山上冷，你比风还硬。',
    '那年闹瘟，你在空了的村子里醒过来。此后你不怕黑，也不怕死人。',
    '你没见过爹娘的样子。名字是村口教书的先生随手取的，你用了这么多年。',
    '你记得的第一件事是饿。记住的最后一件事，是别回头看。'
  ],
  apprentice: [
    '你在药铺碾了七年药。称戥子的时候，手比坐堂的郎中还稳。',
    '师父说你心不静，握不了脉。你偏把《汤头歌》背了个滚瓜烂熟。',
    '药材的苦味浸进了你的指缝，洗也洗不掉。你无所谓。',
    '你替人熬过三年的药，见惯了生死，却没见惯离别。'
  ],
  escort: [
    '你牵过最烈的马，也挨过最狠的鞭子。镖旗倒过，你没有倒。',
    '走镖路上你学会两件事：刀要快，话要少。',
    '你替总镖头挡过一刀。那道疤，现在还在左肩上。',
    '你押过最贵的一趟货，是一箱书。你说，书比银子沉。'
  ],
  castout: [
    '师父逐你下山那天，只说了一句：少说话。你记到今天。',
    '你烧过丹炉，扫过三清殿，偏偏没学过一门正经功法。',
    '观里的经书你翻烂了半本。剩下半本，被师兄弟们撕去引了火。',
    '你见过夜里的神像睁眼。这件事，你谁都没说。'
  ]
};

/** 外貌白描（与出身 / 灵根 / 体质**互相独立**随机） */
const APPEARANCES_V1: string[] = [
  '眉目疏淡，看人的时候目光不太聚焦。',
  '左手虎口一道旧疤，是常年握刀握出来的。',
  '身量偏瘦，走路却稳，像山里的石头。',
  '眼睛很亮，笑起来却显得安静。',
  '风霜在脸上落了痕，比同龄人显老几分。',
  '头发用一根木簪束着，发尾有些枯。',
  '面容普通，丢进人堆里找不出来 —— 你自己很满意这一点。',
  '指节粗大，一双手不像修道的，倒像做活的。',
  '眉心一道浅纹，像常年蹙着眉。',
  '步子轻，落地几乎没有声音。',
  '衣裳浆洗得发白，却总穿得整整齐齐。',
  '眼底有青影，像是很久没睡过一个整觉。'
];

/** 口头禅（一句短话；孤身赶路时，你念叨的就是这个） */
const CATCHPHRASES_V1: string[] = [
  '走一步，看一步。',
  '凡事留一线。',
  '急也没用。',
  '山不转水转。',
  '欠人的，总要还。',
  '不怕慢，就怕站。',
  '天亮之前，先睡一会儿。',
  '先记在账上。',
  '莫慌。',
  '自有道理。',
  '吃一堑，长一智。',
  '路是自己走出来的。'
];

/* ★ UX-NAME-POOL-01：每池扩到 ≥90 条（AnSen 2026-10-17）—— 只追加，旧条目仍在最前；已有角色存的是原句，不受影响。 */
export const ORIGIN_BIOS: Record<string, string[]> = {
  orphan: [...ORIGIN_BIOS_V1.orphan, ...MORE_ORIGIN_BIOS.orphan],
  apprentice: [...ORIGIN_BIOS_V1.apprentice, ...MORE_ORIGIN_BIOS.apprentice],
  escort: [...ORIGIN_BIOS_V1.escort, ...MORE_ORIGIN_BIOS.escort],
  castout: [...ORIGIN_BIOS_V1.castout, ...MORE_ORIGIN_BIOS.castout],
  /* ROLL-EXPANSION-01：四个新出身 */
  hunter: [...NEW_ORIGIN_BIOS.hunter],
  scholar: [...NEW_ORIGIN_BIOS.scholar],
  fisher: [...NEW_ORIGIN_BIOS.fisher],
  peddler: [...NEW_ORIGIN_BIOS.peddler]
};
export const APPEARANCES: string[] = [...APPEARANCES_V1, ...MORE_APPEARANCES];
export const CATCHPHRASES: string[] = [...CATCHPHRASES_V1, ...MORE_CATCHPHRASES];

/** 取某出身的小传池；未知出身回落到 `orphan`（与 `originDef` 的兜底同一条纪律） */
export function bioPoolOf(originKey: string): readonly string[] {
  return ORIGIN_BIOS[originKey] ?? ORIGIN_BIOS['orphan']!;
}

/**
 * 掷命：小传（按出身）· 外貌 · 口头禅 —— 三者**互相独立**随机。
 * `pickFn` 由调用方注入（生产传 `store.pick`；测试传确定性函数）。
 */
export function rollBirthFlavor(
  originKey: string,
  pickFn: <T>(arr: readonly T[]) => T
): BirthFlavor {
  return {
    bio: pickFn(bioPoolOf(originKey)),
    appearance: pickFn(APPEARANCES),
    catchphrase: pickFn(CATCHPHRASES)
  };
}
