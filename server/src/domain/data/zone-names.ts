/**
 * 外部区域名字的**唯一出处**（D-295）—— 地图分区标题、地点名、描述里提到区域名，都从这里读。
 * 改名只改这一行；key 是规则用的，永远不改。
 * 「柳溪镇」为暂定名（AnSen 2026-10-06：未定的先暂定，方便后续改）。
 */
export const ZONE_NAMES = {
  qingshi: '青石镇',
  qingyun: '青云山',
  yunji: '云集坊市',
  cangling: '苍岭',
  heishui: '黑水泽',
  neighbor: '柳溪镇',
  foundation: '断碑遗墟',
  golden: '烬灯原',
  nascent: '照夜渡',
  deity: '云阙山境'
} as const;
