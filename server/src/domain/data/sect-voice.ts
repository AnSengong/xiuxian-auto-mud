/** D-263 / AIQ-09. One NPC entry is an explicit capability review, never tier-wide access. */
export const SECT_TASK_SCENES = ['offered', 'active', 'ready', 'completed'] as const;
export type SectTaskScene = typeof SECT_TASK_SCENES[number];
export const SECT_VOICE: Record<string, readonly (SectTaskScene|'proactive_opening'|'facility'|'deed_retell')[]> = {
  sunboyong: Object.freeze([...SECT_TASK_SCENES, 'proactive_opening']),
  liushen: Object.freeze(['facility','proactive_opening']),
  shida: Object.freeze(['facility','proactive_opening']),
  lutie: Object.freeze(['proactive_opening']),
  qianbanliang: Object.freeze(['proactive_opening']),
  fangshouyi: Object.freeze(['proactive_opening']),
  yanlao: Object.freeze(['proactive_opening']),
  luyuanzhou: Object.freeze(['proactive_opening']),
  yezhiqiu: Object.freeze(['proactive_opening']),
  hanzhao: Object.freeze(['proactive_opening']),
  duheng: Object.freeze(['proactive_opening']),
  wenshuyao: Object.freeze(['proactive_opening']),
  guisao: Object.freeze(['proactive_opening','deed_retell']),
  qinsu: Object.freeze(['proactive_opening']),
  linmu: Object.freeze(['proactive_opening']),
  hesi: Object.freeze(['proactive_opening','deed_retell']),
  guxiaoman: Object.freeze(['proactive_opening']),
  shenqinghe: Object.freeze(['proactive_opening'])
};
const PREFIXES = ['听我说，', '你且记着，', '说到差事，', '我把话说清楚，', '慢慢来，', '不必着急，'];
const SUFFIXES = ['依面板的安排办理便好。', '有疑问便当面来问。', '照勤务面板核对即可。', '往后也按规矩办理。', '把面板看清再办。'];
/** Thirty deterministic fallback sentences per scene; core is generated only by authoritative rules. */
export const SECT_TASK_TEXT_POOLS: Readonly<Record<SectTaskScene, readonly { prefix: string; suffix: string }[]>> =
  Object.freeze(Object.fromEntries(SECT_TASK_SCENES.map(scene => [scene,
    Object.freeze(PREFIXES.flatMap(prefix => SUFFIXES.map(suffix => Object.freeze({ prefix, suffix }))))
  ])) as Record<SectTaskScene, readonly { prefix: string; suffix: string }[]>);
