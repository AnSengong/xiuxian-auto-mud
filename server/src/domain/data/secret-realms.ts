/**
 * C2-83 三处秘境的简报（设定稿 docs/chapter2/SECRET-REALMS.md · D-M3P-01）。
 *
 * **加一处秘境 = 在 REALM_BRIEFS 里加一份简报**：敌人数值、节点、掉落、缺省文案由 secret-realm/generate 生成，
 * 规则代码不动。简报在 world-data 加载时过 `validateRealmBrief`（物品、地点、入口都核），坏简报启动即报。
 * 封印裂隙依赖 C2-62，届时加一份 `open: { kind: 'event', hook: 'seal_rift' }` 的简报即可。
 */
import type { ItemDef } from '../types.ts';
import { applyGauntlet, generateRealm, realmEnemyDefs } from '../secret-realm/generate.ts';
import type { PillRecipeDef, RealmBrief, RealmDef, RealmOrderDef } from '../secret-realm/types.ts';
import { generateEnemy } from './enemy-tiers.ts';

/** 入境凭证（器房按贡献兑换，见 battle-gear.GEAR_EXCHANGE） */
export const REALM_TOKEN = '秘境令';

export const REALM_BRIEFS: readonly RealmBrief[] = [
  {
    key: 'yaogu', name: '药谷幻境', entryLoc: 'qy_yaogu', levels: [1, 3], danger: 1, nodes: [6, 7],
    lore: '上古丹师于谷中炼丹失手，丹炉炸裂，药性化雾，千年不散。雾能迷人眼目，亦养草木，谷中灵草比宗门药田足足多出三分灵气。',
    enemies: {
      normal: [
        { name: '雾生藤妖', styles: ['grind'], grindMove: 'venom', element: 'wood', drop: '雾隐草' },
        { name: '噬叶灵蛛', styles: ['swift'], element: 'wood', fleeMalus: 0.05, drop: null },
        { name: '迷途幻影', styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 1, drop: null },
        /* ★ C2-88：普通怪 3 → 4 种 */
        { name: '药童残傀', styles: ['brute'], element: 'earth', defBonus: 1, drop: '基础灵草' }
      ],
      elite: { name: '灵角白鹿', styles: ['swift', 'regen'], element: 'wood', fleeMalus: 0.1, drop: '青芝' },
      boss: { name: '谷心千面蝶', styles: ['grind', 'regen'], grindMove: 'mist', element: 'water', resBonus: 1, drop: '幻蝶鳞粉' }
    },
    materials: [
      { name: '雾隐草', use: 'spirit', price: 16, desc: '药谷雾中生的细草，叶背有一层银白绒毛，放久了会自己起一层薄雾。' },
      { name: '青芝', use: 'alchemy', price: 30, desc: '色青如玉的灵芝，菌盖上有一圈圈年轮似的纹路。丹房见了会要。' },
      { name: '幻蝶鳞粉', use: 'spirit', price: 70, desc: '千面蝶翅上落下的鳞粉，对着光看，每一粒里都映着一张不同的脸。' },
      /* ★ C2-89 筑基线索 · 丹道（只给线索，不给功法；价 0 不入结算） */
      { name: '丹道残页', use: 'clue', price: 0, desc: '半张被药汁浸透的丹方，字迹大多晕开了，只剩一句还看得清：「筑基之丹，主药在谷心，君火不可过三息。」' }
    ],
    loot: { gather: ['雾隐草', '基础灵草'], chest: ['青芝', '疗伤丹', '聚气散'] },
    clue: '丹道残页',
    text: {
      enter: [
        '你将秘境令按进谷口木牌的凹槽。雾气一卷，身后的竹林便看不见了——药谷幻境里，只剩药香和雾。',
        '谷中的雾是活的，绕着你的脚踝打转。你闻见一股极淡的焦苦味，像是千年前那一炉丹，还没烧完。'
      ],
      boss: [
        '雾在谷心聚成一团，缓缓展开——是一只翅展丈许的大蝶，翅上的纹路变幻不定，每一眼看去，都是一张不同的脸。谷心千面蝶。',
        '千年药雾凝成的精怪，终于露出了真身。谷心千面蝶振翅一扇，满谷的雾都跟着它呼吸。'
      ],
      clear: [
        '千面蝶化作一蓬鳞粉落下，谷中的雾淡了许多。你第一次看清了药谷的样子：满谷灵草，静得像从没有人来过。',
        '幻蝶散去，雾气退潮般让出一条路。你背着满囊药香，走出了药谷幻境。'
      ]
    }
  },
  {
    key: 'kuangkeng', name: '旧矿坑', entryLoc: 'lz_kuangkeng', levels: [3, 6], danger: 2, nodes: [6, 8],
    lore: '柳溪镇东的老灵石矿，三十年前一夜塌方，矿工尽数埋在里头。坑底灵脉未尽，残灵渗进岩缝，养出了吃石头的东西；夜里偶有凿石声，却不见人。',
    enemies: {
      normal: [
        { name: '噬石蝠群', styles: ['swift'], element: 'metal', fleeMalus: 0.05, drop: null },
        { name: '穿岩铁甲兽', styles: ['brute'], element: 'earth', defBonus: 1, drop: '灵矿砂' },
        { name: '矿底阴魂', styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 2, drop: null },
        /* ★ C2-88：普通怪 3 → 5 种 */
        { name: '矿灯鬼火', styles: ['swift', 'grind'], grindMove: 'mist', element: 'fire', resBonus: 1, drop: null },
        { name: '岩缝毒蜈', styles: ['grind'], grindMove: 'venom', element: 'metal', drop: '灵矿砂' }
      ],
      elite: { name: '铁背矿蝎', styles: ['grind'], grindMove: 'venom', element: 'metal', defBonus: 1, drop: '炼器材料' },
      boss: { name: '镇矿石傀', styles: ['brute', 'regen'], element: 'earth', defBonus: 1, drop: '石傀灵核' }
    },
    materials: [
      { name: '灵矿砂', use: 'forge', price: 22, desc: '矿脉缝里刮下来的砂，掺着细碎的灵石屑。器房淬火时撒一把，刃口会更亮。' },
      { name: '石傀灵核', use: 'forge', price: 110, desc: '镇矿石傀胸口那块会发热的石头。当年的矿主用它镇矿，矿塌了，它还在镇。' },
      /* ★ C2-89 筑基线索 · 矿脉 */
      { name: '矿脉残图', use: 'clue', price: 0, desc: '一张画在油布上的矿脉图，灵脉走向用朱砂标着，图角写着：「脉眼在下，筑基者可借地气一冲。」后半张烧没了。' }
    ],
    loot: { gather: ['灵矿砂', '炼器材料'], chest: ['炼器材料', '疗伤丹', '灵矿砂'] },
    clue: '矿脉残图',
    text: {
      enter: [
        '木栅后面是一道向下的斜井。秘境令的光一亮，井壁上那些早已熄灭的矿灯，竟一盏接一盏地燃了起来。',
        '你顺着矿道往下走。头顶的岩层里传来细碎的响动，像是有人在很远的地方，一锤一锤地凿着石头。'
      ],
      boss: [
        '矿道尽头是一间塌了半边的石室。一尊丈高的石傀立在灵脉上，胸口嵌着的石核一明一灭——镇矿石傀，它在这里守了三十年。',
        '凿石声停了。镇矿石傀缓缓转过头来，石屑从它肩上簌簌落下。它守的不是矿，是埋在矿里的人。'
      ],
      clear: [
        '石傀胸口的光灭了。它跪下去的时候，整座矿坑都安静了下来，安静得能听见灵脉在地底流动。',
        '镇矿石傀倒下，矿灯一盏盏熄灭。你在黑暗里站了一会儿，才摸着来路走了出去。'
      ]
    }
  },
  {
    key: 'shouxue', name: '苍岭兽穴', entryLoc: 'cl_shouxue', levels: [6, 9], danger: 4, nodes: [6, 8],
    lore: '苍岭腹中的天然溶洞，地火在深处翻涌，风是热的。百年来岭上妖兽都往这里聚，传说穴底卧着一头修行有成的大妖。九层修士下穴，偶能在骨堆里翻出前人遗下的残卷。',
    enemies: {
      normal: [
        { name: '穴居火狰', styles: ['swift'], element: 'fire', fleeMalus: 0.1, drop: '妖兽精血' },
        { name: '毒脊岩蜥', styles: ['grind'], grindMove: 'venom', element: 'wood', drop: null },
        { name: '裂甲穿山兽', styles: ['brute'], element: 'earth', defBonus: 2, drop: '兽皮' },
        /* ★ C2-88：普通怪 3 → 5 种 */
        { name: '熔岩火鼬', styles: ['swift'], element: 'fire', fleeMalus: 0.1, drop: '兽皮' },
        { name: '骨堆食腐鹫', styles: ['swift', 'grind'], grindMove: 'venom', element: 'metal', drop: '兽骨' }
      ],
      elite: { name: '赤瞳妖猿', styles: ['brute', 'regen'], element: 'fire', drop: '下品妖丹' },
      boss: { name: '穴主·赤鬃狻猊', styles: ['brute', 'regen'], element: 'fire', defBonus: 1, resBonus: 1, drop: '狻猊鬃' }
    },
    materials: [
      { name: '妖兽精血', use: 'alchemy', price: 45, desc: '妖兽心头的一滴血，盛在玉瓶里还在微微发烫。' },
      { name: '狻猊鬃', use: 'forge', price: 160, desc: '赤鬃狻猊颈上的一缕长鬃，色如烈火，以凡火烧之不焦。' },
      { name: '残破兽皮卷', use: 'clue', price: 0, desc: '一卷烧得只剩一半的兽皮，上面用血写着几行字，讲的是「筑基」二字。后半截，被什么东西啃掉了。' }
    ],
    loot: { gather: ['妖兽精血', '兽皮'], chest: ['下品妖丹', '疗伤丹', '妖兽精血'], rare: { item: '残破兽皮卷', minRealm: 9, chance: 0.15 } },
    /* ★ C2-89 筑基线索 · 兽道（沿用已有的残破兽皮卷：解谜答对与宝箱稀有掉落是两条来源） */
    clue: '残破兽皮卷',
    text: {
      enter: [
        '你从守穴蟒盘过的地方走进穴口。热风迎面扑来，带着血腥和硫磺的气味——苍岭兽穴，岭上妖兽百年来的巢。',
        '秘境令在掌心发烫。洞壁上刻满了爪痕，一层叠一层，最深的那几道，比你的手臂还长。'
      ],
      boss: [
        '地火的光从穴底透上来，映出一头卧着的巨兽。赤红的鬃毛像一团烧着的火，它睁开眼，整座兽穴都跟着热了三分——穴主，赤鬃狻猊。',
        '骨堆的尽头，赤鬃狻猊缓缓站起。它打量你的样子，像在打量又一个送上门来的修士。'
      ],
      clear: [
        '赤鬃狻猊长啸一声，轰然倒地。穴底的地火暗了下去，岭上万兽，这一夜都没有出声。',
        '穴主已伏。你踏着骨堆往外走，身后的地火一点点熄了。'
      ]
    }
  }
];

/**
 * ★ C2-83b 第四秘境：封印裂隙 —— 入口是玩家**本宗**的后山（按职责查），随本宗封印档位开放（seal-rift.ts 的钩子）。
 * 推进封印档位是 C2-62 的事；档位仍是「沉寂」时裂隙照常紧闭。
 */
export const SEAL_RIFT_BRIEF: RealmBrief = {
  key: 'fengyin', name: '封印裂隙', entryDepartment: 'backhill', levels: [9, 9], danger: 5, nodes: [6, 8], daily: 1,
  open: { kind: 'event', hook: 'seal_rift' },
  lore: '后山禁地深处压着一块黑石，石下是开派祖师亲手布下的封印。封印一松，石缝里便裂开一道口子，口子那头不是山腹，是另一片天地——上古被镇下的东西，正隔着那道缝往外看。',
  enemies: {
    normal: [
      { name: '封下残魂', styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 2, drop: null },
      { name: '裂隙妖蛛', styles: ['swift'], element: 'wood', fleeMalus: 0.1, drop: '镇灵砂' },
      { name: '碎傀守卫', styles: ['brute'], element: 'earth', defBonus: 1, drop: '封材碎屑' },
      /* ★ C2-88：普通怪 3 → 4 种 */
      { name: '逆灵游丝', styles: ['grind'], grindMove: 'mist', element: 'water', resBonus: 1, drop: '封材碎屑' }
    ],
    elite: { name: '镇封古兽残影', styles: ['brute', 'regen'], element: 'earth', drop: '下品妖丹' },
    boss: { name: '封下妖魄', styles: ['grind', 'regen'], grindMove: 'mist', element: 'water', resBonus: 2, drop: '妖魄残片' }
  },
  materials: [
    { name: '镇灵砂', use: 'spirit', price: 50, desc: '封印阵眼里漏出来的砂，握在掌心是凉的。封材碎屑就是它磨碎后的样子。' },
    { name: '妖魄残片', use: 'spirit', price: 90, desc: '妖魄溃散后凝下的一片，薄如蝉翼，对着光看，里面还有东西在动。' },
    { name: '封印残文', use: 'clue', price: 0, desc: '刻在一片碎石上的几行古篆，讲的是祖师当年以何法镇压此物——也讲了，要想彻底了断，须得筑基之后。' },
    /* ★ C2-89 筑基线索 · 水泽（裂隙里灵气逆行、残魂与妖魄皆属水） */
    { name: '水泽手札', use: 'clue', price: 0, desc: '一册被水泡得发胀的手札，前人记着：「筑基须得一处水泽灵眼，逆气入泽，顺气出泽。」灵眼在何处，写到一半就断了。' }
  ],
  loot: { gather: ['镇灵砂', '封材碎屑'], chest: ['下品妖丹', '疗伤丹', '镇灵砂'], rare: { item: '封印残文', minRealm: 9, chance: 0.25 } },
  clue: '水泽手札',
  text: {
    enter: [
      '你将秘境令按在黑石的裂缝上。令牌一亮，石缝无声地张开——那头没有光，只有一股极旧的寒气扑面而来。封印裂隙。',
      '踏进裂隙的一刻，耳边响起一声极远的叹息，像是隔了千年才传到这里。四下的灵气全是逆着走的。'
    ],
    boss: [
      '裂隙深处，一团黑雾缓缓凝成人形。它没有脸，你却觉得它在笑——封下妖魄，祖师当年没能杀死的那一缕。',
      '封下妖魄自雾中探出身来。它一开口，你便听见了自己的声音：「放我出去。」'
    ],
    clear: [
      '妖魄一声长啸，散作满地黑砂。裂隙微微一颤，合拢了一寸——封印暂时稳住了，可你知道，这不是了断。',
      '黑雾散尽。你从裂隙里退出来时，后山的木栏上那几道褪色的符纸，竟又亮了一亮。'
    ]
  }
};

/** ★ C2-89：灵物辨识题用全部秘境的非线索材料出题（每处秘境题库 ≥ 30） */
const RIDDLE_ITEMS = [...REALM_BRIEFS, SEAL_RIFT_BRIEF].flatMap((b) => (b.materials ?? []).filter((m) => m.use !== 'clue').map((m) => ({ name: m.name, desc: m.desc })));
export const REALM_DEFS: readonly RealmDef[] = [...REALM_BRIEFS, SEAL_RIFT_BRIEF].map((b) => generateRealm(b, RIDDLE_ITEMS));

/**
 * ★ C2-85「秘境采集」差事池：每个勤务周期（三现实日）一份，按玩家层数从池里定（确定性），到事务堂交付。
 * 与宗门日常分开计数；酬谢含**秘境令**（秘境令的任务来源）。数值候选（下品灵石整数，D-270）。
 */
export const REALM_ORDERS: readonly RealmOrderDef[] = [
  { key: 'mist_herb', item: '雾隐草', n: 3, minRealm: 1, contribution: 12, stones: 10, tokens: 1 },
  { key: 'green_zhi', item: '青芝', n: 2, minRealm: 1, contribution: 15, stones: 12, tokens: 1 },
  { key: 'ore_sand', item: '灵矿砂', n: 3, minRealm: 3, contribution: 20, stones: 18, tokens: 1 },
  { key: 'golem_core', item: '石傀灵核', n: 1, minRealm: 3, contribution: 30, stones: 25, tokens: 2 },
  { key: 'beast_blood', item: '妖兽精血', n: 2, minRealm: 6, contribution: 30, stones: 30, tokens: 2 },
  { key: 'suanni_mane', item: '狻猊鬃', n: 1, minRealm: 6, contribution: 45, stones: 40, tokens: 2 }
];

/**
 * ★ C2-84 丹房「以材换丹」：秘境药材代替贡献，**仍计入 C2-36 同一份限购账**（同一 SKU、同一周期上限），不另开口子。
 * 只配有限购账的两档（破境丹 / 下品破境丹）；中品无零售来源、不在限购白名单，本轮不开。
 */
export const REALM_PILL_RECIPES: readonly PillRecipeDef[] = [
  { pill: '破境丹', materials: [['青芝', 1], ['雾隐草', 2]] },
  { pill: '下品破境丹', materials: [['青芝', 2], ['灵矿砂', 2], ['石傀灵核', 1]] }
];

/** 秘境敌人（并入 BEASTS 与战斗打法表；locs 为空 ⇒ 不进野外狩猎池） */
export const REALM_ENEMY_DEFS = REALM_DEFS.flatMap(realmEnemyDefs);
export const REALM_ENEMIES = REALM_ENEMY_DEFS.map((d) => applyGauntlet(generateEnemy(d)));

/** 秘境新增物品（并入 ITEMS）：秘境令 + 各秘境材料 */
export const REALM_ITEMS: Record<string, ItemDef> = {
  [REALM_TOKEN]: { key: REALM_TOKEN, type: 'mat', price: 0,
    desc: '一枚青铜令牌，正面刻「秘」，背面刻本宗印记。持令可入宗门管辖的秘境一次，入境即化。器房可按贡献兑换。' },
  ...Object.assign({}, ...REALM_DEFS.map((d) => d.items))
};
