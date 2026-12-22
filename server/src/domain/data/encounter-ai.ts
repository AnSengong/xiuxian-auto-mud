/**
 * ★ **C2-58b / D-CH2-M5-AI-CONTENT-01：奇遇白描 AI 文案的「显式名单 + 口径」**（数据层，纯常量）。
 *
 * 一行 = 一次评审（与 `AMBIENT_CHAT_NPCS` / `SECT_VOICE` / `FRONTIER_EXPLORABLE` 同一种做法）：
 * **只有名单里的地点**才允许把「奇遇白描」交给 AIGateway `event_polish` 的个人子模板
 * `enc_brief` 换一种说法；名单外（宗门内 18 处、镇 / 界、三个秘境入口）一律走规则原文。
 *
 * 为什么名单是地点而不是 NPC：奇遇没有发布者 —— 它挂在**地点**上（`EncounterDef.loc`），
 * 所以"哪些地方允许改措辞"就是这张表要回答的唯一问题。
 *
 * 本文件**不含**任何 AI 调用、不写任何状态、不做预算；预算与派发在接线处（见 TASKS 的 C2-58b）。
 *
 * ⚠️ 本文件是 **data 叶子**：不 import `world-data`（值环纪律，同 `explore-tables.ts`）。
 * 「名单里的键必须真的存在」由定向套件承担（`c2-58b-guard.test.ts` 的 A 组）。
 */

/**
 * 允许改措辞的地点（AnSen 2026-10-08：**尽量只在宗门外**）。
 *
 * 两批合一：
 *   · 第一章既有的 7 处野外点（12 条老奇遇挂在那里，直接受益，零结构改动）；
 *   · C2-58a 新开表的五区 15 处野外点（名单与 `explore-tables` 的评审名单同一批）。
 */
export const ENCOUNTER_AI_LOCATIONS: readonly string[] = Object.freeze([
  /* 第一章（既有） */
  'qingyun_men', 'guandao', 'shanlin', 'shanxia', 'pomeao', 'wangyunpo', 'qinghedu',
  /* 五区（C2-58a 开表的那 15 处） */
  'qy_zhulin', 'qy_qiaojing', 'qy_songlin',
  'yj_shangdao', 'yj_huozhan',
  'lz_huangcun', 'lz_tiangeng', 'lz_jiudu',
  'hs_ludang', 'hs_waiyan', 'hs_wulin', 'hs_chenchuan',
  'cl_kou', 'cl_gudao', 'cl_yingchou'
]);

/** 白描的长度上限（含标题；原文最长的那条也在这之内 —— 有定向断言） */
export const ENCOUNTER_AI_MAX_CHARS = 160;

/** 每人每**现实日**的改写次数（AnSen 2026-10-08 定：2 次）；执行处是预算表的同值行 */
export const ENCOUNTER_AI_PER_DAY = 2;

/** 子模板名（预算表 `POLISH_SUBTEMPLATES` 与 `accounting.subtemplate` 两侧必须同名） */
export const ENCOUNTER_AI_SUBTEMPLATE = 'enc_brief';

/**
 * 这个地点允不允许改措辞。
 *
 * ⚠️ 名单**不是**"地图上存在就允许"：地点必须在名单里；拼错一个键 = 静默失效，
 * 所以「名单里的键真的存在」由定向套件逐键断言（`c2-58b-guard.test.ts` 的 A 组）。
 */
export function encounterAiAllowed(loc: string | undefined): boolean {
  return typeof loc === 'string' && ENCOUNTER_AI_LOCATIONS.includes(loc);
}
