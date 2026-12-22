/**
 * 第二章敌人登记表（C2-25c · D-290 / D-292）—— 按 docs/chapter2/ENEMIES-DRAFT.md 起草稿录入（AnSen 2026-10-06：按起草来）。
 *
 * 一行一只，数值由 enemy-tiers.generateEnemy 按档位 / 等级 / 危险度推出；生成结果追加到 world-data BEASTS 末尾
 * （旧地点的狩猎池内容与顺序不变 ⇒ 第一章零差异）。名字 / 描述 / 掉落都是候选，改定只改这张表。
 * 首领不在这里（只放秘境与封印，D-290）。
 */
import { generateEnemy, type EnemyDef } from './enemy-tiers.ts';

type Row = Omit<EnemyDef, 'tier' | 'danger'>;
const zone = (danger: number, rows: { normal: Row[]; elite: Row; guard?: Row }): EnemyDef[] => [
  ...rows.normal.map((r) => ({ ...r, tier: 'normal' as const, danger })),
  { ...rows.elite, tier: 'elite' as const, danger },
  ...(rows.guard ? [{ ...rows.guard, tier: 'elite' as const, danger, guard: true }] : [])
];

export const CH2_ENEMY_DEFS: readonly EnemyDef[] = [
  /* 青云山野外 · 1~3 层 · 危险度 1 */
  ...zone(1, {
    normal: [
      { key: 'qy_bamboo_snake', name: '竹林青蛇', level: 1, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '蛇胆', locs: ['qy_zhulin'] },
      { key: 'qy_monkey', name: '山道野猴', level: 2, styles: ['swift'], element: 'metal', fleeMalus: 0.05, drop: null, locs: ['qy_zhulin', 'qy_qiaojing'] },
      { key: 'qy_boar', name: '躁性山猪', level: 2, styles: ['brute'], element: 'earth', drop: '兽皮', locs: ['qy_qiaojing'] },
      { key: 'qy_owl', name: '夜鸮', level: 3, styles: ['swift'], element: 'water', fleeMalus: 0.05, drop: '鹰羽', locs: ['qy_songlin'] }
    ],
    elite: { key: 'qy_bobtail_wolf', name: '断尾灰狼', level: 3, styles: ['swift', 'regen'], element: 'metal', fleeMalus: 0.1, defBonus: 3, drop: '兽皮', locs: ['qy_qiaojing', 'qy_songlin'] }
  }),
  /* 云集坊市郊 · 2~4 层 · 危险度 2 */
  ...zone(2, {
    normal: [
      { key: 'yj_highwayman', name: '劫道散修', level: 2, styles: ['brute'], element: 'fire', drop: '铜钱串', locs: ['yj_shangdao'] },
      { key: 'yj_rat', name: '货栈硕鼠', level: 2, styles: ['swift'], element: 'earth', drop: null, locs: ['yj_shangdao', 'yj_huozhan'] },
      { key: 'yj_dog_leader', name: '野狗群首', level: 3, styles: ['swift'], element: 'metal', fleeMalus: 0.05, drop: '兽皮', locs: ['yj_shangdao'] },
      { key: 'yj_thug', name: '雇来的打手', level: 4, styles: ['brute', 'regen'], element: 'fire', drop: '封材碎屑', locs: ['yj_huozhan'] }
    ],
    elite: { key: 'yj_collector', name: '黑衣收货人', level: 4, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 1, drop: '灵性材料收据', locs: ['yj_shangdao'] },
    guard: { key: 'yj_warden', name: '废货栈护院', level: 4, styles: ['brute'], element: 'earth', defBonus: 1, drop: '炼器材料', locs: ['yj_huozhan'] }
  }),
  /* 柳溪镇周边（key neighbor）· 3~5 层 · 危险度 2 */
  ...zone(2, {
    normal: [
      { key: 'lz_stray_dog', name: '荒村野犬', level: 3, styles: ['swift'], element: 'metal', fleeMalus: 0.05, drop: null, locs: ['lz_huangcun'] },
      { key: 'lz_water_snake', name: '旧渡水蛇', level: 4, styles: ['grind'], grindMove: 'venom', element: 'water', drop: '蛇胆', locs: ['lz_jiudu'] },
      { key: 'lz_outcast', name: '落魄散修', level: 4, styles: ['grind'], grindMove: 'mist', element: 'fire', drop: '铜钱串', locs: ['lz_huangcun', 'lz_tiangeng'] },
      { key: 'lz_hedgehog', name: '田埂刺猬妖', level: 5, styles: ['brute'], element: 'wood', defBonus: 1, drop: '妖刺', locs: ['lz_tiangeng'] }
    ],
    elite: { key: 'lz_swordsman', name: '渡口无名剑客', level: 5, styles: ['swift', 'brute'], element: 'metal', fleeMalus: 0.1, drop: '残剑', locs: ['lz_jiudu'] }
  }),
  /* 黑水泽 · 4~7 层 · 危险度 3 */
  ...zone(3, {
    normal: [
      { key: 'hs_leech', name: '泽地水蛭', level: 4, styles: ['grind', 'regen'], grindMove: 'venom', element: 'water', drop: '泽灵苔', locs: ['hs_ludang', 'hs_waiyan'] },
      { key: 'hs_wisp', name: '雾中鬼火', level: 5, styles: ['grind'], grindMove: 'mist', element: 'fire', resBonus: 2, drop: '磷火珠', locs: ['hs_wulin'] },
      { key: 'hs_croc', name: '黑鳞鳄', level: 6, styles: ['brute'], element: 'water', defBonus: 2, drop: '兽皮', locs: ['hs_waiyan'] },
      { key: 'hs_toad', name: '毒瘴蟾', level: 6, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '泽灵苔', locs: ['hs_wulin', 'hs_waiyan'] }
    ],
    elite: { key: 'hs_old_turtle', name: '泽底老鳖', level: 7, styles: ['brute', 'regen'], element: 'water', defBonus: 1, drop: '老鳖甲', locs: ['hs_waiyan'] },
    guard: { key: 'hs_wreck_wraith', name: '沉船上的雾妖', level: 7, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 3, drop: '磷火珠', locs: ['hs_chenchuan'] }
  }),
  /* 苍岭 · 6~9 层 · 危险度 4 */
  ...zone(4, {
    normal: [
      { key: 'cl_wolf_pack', name: '苍岭狼群', level: 6, styles: ['swift'], element: 'metal', fleeMalus: 0.1, drop: '兽皮', locs: ['cl_kou', 'cl_gudao'] },
      { key: 'cl_rock_bear', name: '岭上岩熊', level: 7, styles: ['brute'], element: 'earth', drop: '熊胆', locs: ['cl_gudao'] },
      { key: 'cl_red_hawk', name: '赤羽鹰', level: 8, styles: ['swift'], element: 'fire', fleeMalus: 0.15, drop: '鹰羽', locs: ['cl_yingchou'] },
      { key: 'cl_demon_imp', name: '妖化山魈', level: 8, styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 3, drop: '下品妖丹', locs: ['cl_gudao', 'cl_yingchou'] }
    ],
    elite: { key: 'cl_horned_rhino', name: '独角岭兕', level: 9, styles: ['brute'], element: 'earth', defBonus: 1, drop: '兕角', locs: ['cl_gudao'] },
    guard: { key: 'cl_den_python', name: '兽穴门前的守穴蟒', level: 9, styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '下品妖丹', locs: ['cl_shouxue'] }
  })
];

/** 生成结果（world-data 追加进 BEASTS；enemy-battle 合入打法模板） */
export const CH2_ENEMIES = CH2_ENEMY_DEFS.map(generateEnemy);
