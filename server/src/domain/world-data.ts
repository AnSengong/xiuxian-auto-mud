import { LGE_ALCHEMY_ENABLED } from '../shared/config.ts';
import { DEITY_ITEMS, DEITY_ENEMIES, withDeityRoutes, validateDeityContent } from './data/deity-region.ts';
import { DEITY_NPCS } from './data/deity-npcs.ts';
import { NASCENT_ITEMS, NASCENT_ENEMIES, withNascentRoutes, validateNascentContent } from './data/nascent-region.ts';
import { NASCENT_NPCS } from './data/nascent-npcs.ts';
import { PUBLIC_CLINICS, withPublicClinic } from './data/ch3-danxia-visitor.ts';
import { npcRealmBaselineFields } from './data/npc-realm-baselines.ts';
import { withChapter3Routes } from './data/ch3-topology.ts';
import { withFoundationRoutes } from './data/ch3-foundation-region.ts';
import { goldenNpcDefs } from './data/ch3-golden-npcs.ts';
import { withGoldenRoutes, CH3_GOLDEN_ENEMIES, CH3_GOLDEN_ITEMS, CH3_GOLDEN_MATERIALS, validateGoldenRegion } from './data/ch3-golden-region.ts';
/**
 * 世界静态数据 —— 纯数据，无逻辑。
 * 迁移自 legacy/src/data/world.js，增量改造：为每个定义补 `key`，便于落库与序列化。
 */
import type {
  RootDef, BodyDef, OriginDef, LocationDef, NpcDef, ItemDef, ExitDir
} from './types.ts';
/* T-029：护具的减伤数值只有一个来源（data/armor.ts），
   下面的 ITEMS 条目只**引用**它 —— 抄两份迟早漂移（RB-09 的教训）。 */
import { ARMOR_DEF } from './data/armor.ts';
import { REALM_PILLS } from './data/realm-pills.ts';
import { ALCHEMY_ITEMS, ALCHEMY_SECT_ITEMS } from './data/alchemy.ts';
import { SECT_ITEMS } from './data/sect-entries.ts';
import { SECT_LESSON_ITEMS } from './data/sect-lessons.ts';
import { BATTLE_GEAR_ITEMS } from './data/battle-gear.ts';
/* ★ C2-98：各境界装备与灵根向典籍（物品登记；兑换与资格在各自规则模块） */
import { ADVANCED_GEAR } from './data/advanced-gear.ts';
import { FLYING_SWORD_ITEMS } from './data/flying-sword.ts';import { ADVANCED_BOOK_ITEMS } from './data/advanced-gongfa.ts';
import { CH2_ENEMIES, CH2_ENEMY_DEFS } from './data/ch2-enemies.ts';
import { CH3_FOUNDATION_ENEMIES, CH3_FOUNDATION_MATERIALS, validateFoundationRegion } from './data/ch3-foundation-region.ts';
import { CH2_LINKS, CH2_LOCATIONS, CH2_REALM_ENTRIES } from './data/ch2-locations.ts';
import { CH2_MATERIALS } from './data/ch2-materials.ts';
import { REALM_BRIEFS, REALM_ENEMY_DEFS, REALM_ITEMS, REALM_ORDERS, REALM_PILL_RECIPES, SEAL_RIFT_BRIEF } from './data/secret-realms.ts';
import { limitedPillSku } from './data/sect-shop-limits.ts';
import { validateRealmBrief } from './secret-realm/validate.ts';
import { VISITOR_ACTIVITY_CONFIGS, withVisitorRoutes, withVisitorNpcs } from './data/ch3-visitor.ts';
import { MARKET_NPCS } from './data/market-buyer.ts';
/* ★ MAP-COG-2：区域简图（商品 + 覆盖范围的数据表在那边；本文件只把它摊进 ITEMS） */
import { REGION_MAP_ITEMS } from './data/region-maps.ts';
import { validateEnemyDefs, type EnemyTier } from './data/enemy-tiers.ts';
import { sectLocationDefinitions, sectNpcDefinitions, SECTS } from './data/sects.ts';
import { chapter2RegionCastNpcs } from './data/ch2-cast-bindings.ts';
import { connectSectEntries, validateSectRegistry } from './data/sect-validation.ts';

/* ================= 境界 ================= */

export const REALMS: string[] = [
  '凡人', '炼气一层', '炼气二层', '炼气三层', '炼气四层', '炼气五层',
  '炼气六层', '炼气七层', '炼气八层', '炼气九层', '筑基初期'
];

/** 每个境界升级所需修为（下标 i 表示从境界 i 升到 i+1 所需） */
// C2-10 candidate: leave recovery headroom inside the two-day budget; final calibration is C2-70.
export const REALM_COST: number[] = [30, 60, 100, 160, 240, 350, 500, 680, 900, 1500];

/**
 * ★ C2-10 境界表 · 法力一列（D-282 第 8 条：与血 / 灵力 / 攻伐同表、唯一出处）。
 * 下标 = 境界（0 凡人 … 9 炼气九层，10 旧档筑基）。凡人为 0；入道起算、每层 +1~2。
 * 实际法力 = 本表 × 灵根灵力系数 + 根骨偏向（battle/attributes.magicOf）。
 * ⚠️ **候选值**：与 C2-96 战斗胜率表一起定稿，C2-10 在此之前保持 DOING。
 */
export const MAGIC_BY_REALM: readonly number[] = [0, 6, 7, 9, 10, 12, 13, 15, 16, 18, 20];

/* ================= 时辰 ================= */

export const SHICHEN: string[] = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];

export const DIRNAME: Record<ExitDir, string> = { n: '北', s: '南', e: '东', w: '西' };

/* ================= 掷命属性池 ================= */

export const ROOTS: RootDef[] = [
  { key: 'fire', name: '单灵根·火', desc: '丹田如火炉，进境极快，却易走火。', cult: 1.35, hp: 0.9, mp: 1.2 },
  { key: 'wood', name: '单灵根·木', desc: '生机绵长，伤后自愈快于常人。', cult: 1.15, hp: 1.2, mp: 1.0 },
  { key: 'water_metal', name: '双灵根·水金', desc: '攻守之间，路子最正。', cult: 1.0, hp: 1.0, mp: 1.0 },
  { key: 'mixed', name: '杂灵根·五行', desc: '进境迟缓，却百毒不侵。', cult: 0.75, hp: 1.15, mp: 0.95 },
  { key: 'crippled', name: '伪灵根·残', desc: '天弃之资。但天弃之人，往往命硬。', cult: 0.6, hp: 1.3, mp: 0.8 },
  /* ★ ROLL-EXPANSION-01（AnSen 2026-10-18 定）：只横向扩，不抬高上限 —— 新灵根的强弱都落在火灵根与伪灵根之间；
     出现概率见 data/roll-weights.ts。只追加：旧五种的数值与顺序一字未动。 */
  { key: 'metal', name: '单灵根·金', desc: '气如铁线，凝而不散，攻守都稳当。', cult: 1.15, hp: 1.05, mp: 1.05 },
  { key: 'water', name: '单灵根·水', desc: '灵力如泉，涌得多，身子却单薄些。', cult: 1.15, hp: 0.95, mp: 1.2 },
  { key: 'earth', name: '单灵根·土', desc: '厚土载物，进境不慢，筋骨尤其扛得住。', cult: 1.1, hp: 1.25, mp: 0.9 },
  { key: 'ice', name: '变异灵根·冰', desc: '水中生寒，百中无一。进境快，人却像冰一样易碎。', cult: 1.25, hp: 0.9, mp: 1.2 },
  { key: 'wood_fire', name: '双灵根·木火', desc: '木生火，气行顺遂，灵力略足。', cult: 1.05, hp: 1.0, mp: 1.1 },
  { key: 'earth_metal', name: '双灵根·土金', desc: '土生金，根基厚实，进境中规中矩。', cult: 1.0, hp: 1.15, mp: 0.95 },
  { key: 'water_wood', name: '双灵根·水木', desc: '水润木，生机绵长，伤好得快些。', cult: 1.0, hp: 1.1, mp: 1.05 },
  { key: 'trio_mwe', name: '三灵根·金水土', desc: '三系相杂，进境稍缓，样样都沾一点。', cult: 0.9, hp: 1.05, mp: 1.0 },
  { key: 'trio_wfe', name: '三灵根·木火土', desc: '三系相杂，进境稍缓，灵力比同辈略足。', cult: 0.9, hp: 1.0, mp: 1.05 }
];

export const BODIES: BodyDef[] = [
  { key: 'mortal_bone', name: '凡骨', hp: 0, mp: 0, desc: '无甚出奇。' },
  { key: 'sword_bone', name: '剑骨', hp: -10, mp: 5, desc: '肩宽指长，天生握剑的手。' },
  { key: 'heavy_marrow', name: '重髓', hp: 25, mp: -5, desc: '骨头沉，扛得住打。' },
  { key: 'jade_marrow', name: '玉髓', hp: 5, mp: 15, desc: '经脉宽阔，纳气顺遂。' },
  /* ★ ROLL-EXPANSION-01：新体质各带一个代价；入道加成见 data/foundation.ts */
  { key: 'stone_skin', name: '石肤', hp: 12, mp: -5, desc: '皮糙肉厚，挨得住打。' },
  { key: 'light_bone', name: '轻身骨', hp: -5, mp: 5, desc: '骨轻身灵，跑起来没人追得上。' },
  { key: 'spirit_eye', name: '灵眼', hp: -5, mp: 5, desc: '看东西比旁人多看出一层。' },
  { key: 'calm_vein', name: '静脉', hp: -5, mp: 10, desc: '心脉平缓，大喜大悲都难乱你的气。' },
  { key: 'pill_body', name: '药体', hp: 5, mp: 0, desc: '自小吃药吃惯了，药力在你身上化得更开。' }
];

export const ORIGINS: OriginDef[] = [
  { key: 'orphan', name: '山下孤子', stone: 10, items: ['干粮@2'], desc: '爹娘死于瘟疫，你只记得下山那天的雨。' },
  { key: 'apprentice', name: '药铺学徒', stone: 25, items: ['疗伤丹@2', '干粮@1'], desc: '识得百草，会认脉。手上常年一股苦味。' },
  { key: 'escort', name: '镖局杂役', stone: 40, items: ['粗铁剑@1'], desc: '给镖师牵过三年马，偷学过两招半式。' },
  { key: 'castout', name: '破观弃徒', stone: 5, items: ['聚气散@1'], desc: '被逐出门墙，师父临别只说了一句：少说话。' },
  /* ★ ROLL-EXPANSION-01：四个新出身，各自和第一章那车药的旧案有一条牵连（剧情见 chapter1 / chapter-story） */
  { key: 'hunter', name: '猎户之子', stone: 15, items: ['干粮@1', '兽皮@1', '短刀@1'], desc: '跟着爹在山里下过套子，认得野物的脚印。' },
  { key: 'scholar', name: '没落书香', stone: 30, items: ['干粮@1', '护身符@1'], desc: '家道中落，只剩一屋子旧书和一手好字。' },
  { key: 'fisher', name: '渔家子', stone: 12, items: ['干粮@2', '疗伤丹@1'], desc: '在渡口撑船长大，水性好，见过南来北往的人。' },
  { key: 'peddler', name: '货郎之子', stone: 60, items: ['干粮@1'], desc: '跟着爹挑担走村，会算账，也会看人眼色。' }
];

/**
 * ★ T-165：姓名池扩容（12×12=144 → 24×24=576 种组合）。
 * 只加词、**不改任何数值** —— 名字本来就不参与任何结算（掷命与展示两处）。
 */
export const SURNAMES: string[] = [
  '李', '周', '陈', '赵', '沈', '柳', '楚', '云', '秦', '苏', '谢', '温',
  '陆', '顾', '韩', '白', '姜', '许', '叶', '燕', '纪', '裴', '商', '贺'
];
export const GIVEN: string[] = [
  '无常', '青崖', '寒山', '问舟', '拂衣', '怀瑾', '照野', '知白', '孤鸿', '听雪', '长寧', '空青',
  '敬之', '慕远', '星阑', '归尘', '枕流', '见山', '洗砚', '观澜', '云舒', '望舒', '砚秋', '涉川'
];

/* ================= 地图（青石镇及东侧河湾） ================= */

export const LOCATIONS: Record<string, LocationDef> = sectLocationDefinitions({
  /* ★ C2-22 / D-292：第二章外部五区（定义在 data/ch2-locations.ts） */
  ...CH2_LOCATIONS,
  zhenzhong: {
    key: 'zhenzhong', name: '镇中心', tag: '镇',
    desc: '青石铺的老街，两排铺面。一口枯井在中央，井沿被人摸得发亮。街口立着块无字碑。',
    exits: { n: 'beimen', s: 'guandao', e: 'jiushi', w: 'yaopu' },
    npcs: ['chaposhi', 'qier']
  },
  jiushi: {
    key: 'jiushi', name: '悦来酒肆', tag: '镇',
    desc: '三张旧桌，一个烧得噼啪响的灶。墙上挂着半张残破的江湖客图，画中人脸都磨没了。',
    exits: { w: 'zhenzhong', n: 'tiepu' },
    npcs: ['wangzhanggui', 'xuanqingzi']
  },
  yaopu: {
    key: 'yaopu', name: '回春药铺', tag: '镇',
    desc: '柜台上摆着百来个抽屉，每个抽屉都贴着一张褪色的小签。空气里是熬了三十年的药味。',
    exits: { e: 'zhenzhong', n: 'pomeao' },
    npcs: ['chenyaoshi']
  },
  tiepu: {
    key: 'tiepu', name: '赵记铁匠铺', tag: '镇',
    desc: '炉火将熄未熄。砧板上摊着一柄断剑，断口很新，像是刚被人削断的。',
    exits: { s: 'jiushi', w: 'beimen' },
    npcs: ['zhaotieshan']
  },
  beimen: {
    key: 'beimen', name: '镇北门', tag: '界',
    desc: '门楼塌了半边，守门的老卒早就不知去向。再往北，就是青云山的地界。',
    exits: { s: 'zhenzhong', e: 'tiepu', n: 'shanxia' },
    npcs: ['qiaofu']
  },
  guandao: {
    key: 'guandao', name: '南去官道', tag: '野',
    desc: '车辙深陷。道旁一棵歪脖子老槐树，树上钉着七八枚生锈的铜钱。',
    exits: { n: 'zhenzhong', s: 'shanlin', e: 'dongyi' },
    npcs: ['huolang', 'luchi']
  },
  shanlin: {
    key: 'shanlin', name: '镇后山林', tag: '野',
    desc: '树密得漏不下几缕光。地上有新鲜的兽径，也有被人踩出来的、更细的小路。',
    exits: { n: 'guandao', e: 'pomeao' },
    npcs: ['zhoudatyan']
  },
  pomeao: {
    key: 'pomeao', name: '山间破庙', tag: '野',
    desc: '庙里供的不知是哪位神，泥像的头掉了，滚在供桌底下。香炉里却有新烧的香灰。',
    exits: { s: 'yaopu', w: 'shanlin' },
    npcs: ['limubai']
  },
  shanxia: {
    key: 'shanxia', name: '青云山脚', tag: '山',
    desc: '一道石阶向上，望不到头。石阶旁刻着一行小字：非请莫入。字是新凿的。',
    /* ★ M7-04：**只加一个北出口**。`desc` / `tag` / 既有出口 / 原有语义一个字没改
       （规格 §3.1 的硬约束；有定向断言逐个字段核对）。 */
    exits: { s: 'beimen', n: 'qingyun_men' },
    npcs: ['yinjie_dizi']
  },
  /*
   * ★ **M7-04：青云山四地**（规格 §3.1）。
   *
   * `tag` 是有用的：`山` 可猎可探（山门外与试炼台），`界` 是人文地景（禁猎禁探）——
   * 演武台与问心殿里出现野物会很怪，所以它们用 `界`。
   * 出口构成一条链：山脚 → 山门 → 演武台 → 试炼台 ⇄ 问心殿（**每一条都可往返**）。
   */
  qingyun_men: {
    key: 'qingyun_men', name: '青云山门', tag: '山',
    desc: '石阶在这里断成一座残牌坊。匾上只剩一个字，笔画深得能盛水。门内一片静，静得能听见自己的呼吸。',
    exits: { s: 'shanxia', n: 'qingyun_yantai' },
    npcs: []
  },
  qingyun_yantai: {
    key: 'qingyun_yantai', name: '演武台', tag: '界',
    desc: '一方青石台，四角埋着断旗。台面被踩得发亮，边沿有几道深痕 —— 像是有人在这里拆过刀。',
    exits: { s: 'qingyun_men', n: 'qingyun_shilian' },
    npcs: ['kaohe_zhishi']
  },
  qingyun_shilian: {
    key: 'qingyun_shilian', name: '试炼台', tag: '山',
    desc: '台子是整块石头削出来的，中央凹下去一块。四周的草不敢往中间长，空出一圈规矩的土。',
    exits: { s: 'qingyun_yantai', w: 'qingyun_dian' },
    npcs: []
  },
  qingyun_dian: {
    key: 'qingyun_dian', name: '问心殿', tag: '界',
    desc: '殿里没有神像，只有一张空案。梁上垂着三道褪色的布幡，风一过就轻轻响。',
    exits: { e: 'qingyun_shilian' },
    npcs: ['kaohe_zhanglao']
  },
  /* T-088：只向官道东侧延伸四个文字地点。四向出口沿用当前地图契约。 */
  dongyi: {
    key: 'dongyi', name: '东岔驿道', tag: '界',
    desc: '官道旁分出一条窄路，路面被驮货的蹄印踩得发硬。歪斜的木牌一面指向河边，一面指向坡上。',
    exits: { w: 'guandao', e: 'qinghedu', n: 'wangyunpo' },
    npcs: []
  },
  qinghedu: {
    key: 'qinghedu', name: '青蒲渡', tag: '界',
    desc: '河水在这里慢下来，露出一圈长满青蒲的浅滩。旧渡船系在木桩上，船底还滴着水。',
    exits: { w: 'dongyi', s: 'hewan' },
    npcs: ['shenbo']
  },
  hewan: {
    key: 'hewan', name: '河湾村', tag: '镇',
    desc: '十几户人家沿河筑起矮墙，屋檐下晾着渔网和草鞋。村口的石磨停着，磨盘上落了一层细灰。',
    exits: { n: 'qinghedu' },
    npcs: ['menghe']
  },
  wangyunpo: {
    key: 'wangyunpo', name: '望云坡', tag: '界',
    desc: '坡顶的风把草压向同一边。隔着几重山，云里偶尔露出整齐的屋脊；脚下只有一条回驿道的路。',
    exits: { s: 'dongyi' },
    npcs: []
  }
});

/* ================= NPC（四层分层） =================
   tier0 Background  纯规则，禁止调用 LLM
   tier1 Simulated   规则 + 模板应答
   tier2 Important   带状态记忆
   tier3 Core Causal Alpha 全图仅 1 个

   ## 走动规则（见 world-tick 的 tickNpcMove）

   默认**有归属地**（`loc` 即归属）：只在归属地与它的一跳邻居之间活动，
   且一旦离开就朝归属地走 —— 稳态下约 93% 的时间待在自家铺子。
   掌柜 / 药师 / 铁匠 / 茶博士 / 老道士都属这一类。

   标了 `roam: true` 的才是**真正流浪的**（行商 / 游民 / 猎户）：
   不受归属地约束，全图随机走。「可遇不可求」是他们的手感，不是 bug。
==================================================== */

/**
 * 青衣客·李慕白「愿意等多久」的**初值**（单位：点；`world-tick.tickPatience` 每 10 刻减 1 点）。
 *
 * ★ **2026-09-26 由 100 提到 1000**（用户口径：「李慕白降低离场率就可以」）。
 *
 * 为什么必须提：世界是**持续演化**的（无人在线也按 10 分钟 1 时辰走），
 * 100 点 = **1000 刻 ≈ 83 世界日** —— 一个开了两个月的服务器必然把他熬走，
 * 而他是全书**唯一**的功法入口（主线第 5~11 级全挂在"找到他、谈四次"之后）。
 * 实测：测试服第 136 日（tick 1626）时他早已 `departed = true` 且 `loc = 'shanxia'`，
 * 新手第一章因此成了死路（D-137 / D-138）。
 *
 * 1000 点 = **10000 刻**：仍会离场（保留「世界会变」的设计，不是取消它），
 * 但把新手第一章从"必然死路"降成"极小概率死路"。
 *
 * ⚠️ 它只是**初值**：运行时的真相是 `world.npc.limubai.patience`（世界状态，落库、跨重启保留）。
 * **已经离场的存档不会因此复活** —— 见 DECISIONS **D-138**。
 * ⚠️ 与它成对的两个数：`tickPatience` 的**周期**（`lod.CAUSAL_PATIENCE_PERIOD = 10`，**不改**，
 * 因为 LOD 的"十刻边界"闭式计算依赖它）与自述台词的闸门（`LIMUBAI_SECRET_AT`，**由本常量派生**，
 * 不许在别处再写死一个数）。
 */
export const LIMUBAI_PATIENCE = 1000;

/** 自述台词在他"已经等掉多少点"之后才说（8 点 × 10 刻 = 80 刻） */
export const LIMUBAI_SECRET_AFTER_DECAY = 8;

/** 自述台词的闸门值：耐心**降到这个数或以下**他才开口（= 初值 − 8，唯一派生处） */
export const LIMUBAI_SECRET_AT = LIMUBAI_PATIENCE - LIMUBAI_SECRET_AFTER_DECAY;

/*
 * ★ C2-22 / D-292：旧世界通往第二章五区的 4 个接口 —— 各给一个旧地点加**一个**出口，名字 / 描述 / NPC 一字不动
 * （M7 规格 §3.1 的旧地点冻结仅在这 4 处放开出口，见 tests/m7-04-content A③ / A④ 的注明）。
 */
for (const l of CH2_LINKS) {
  const from = LOCATIONS[l.from];
  if (!from || from.exits[l.dir]) throw new Error('ch2 link invalid: ' + l.from + '.' + l.dir);
  from.exits[l.dir] = l.to;
}
// Keep original chapter definitions intact while adding reciprocal public corridors.
Object.assign(LOCATIONS, withChapter3Routes(LOCATIONS));
Object.assign(LOCATIONS, withFoundationRoutes(LOCATIONS));
/* ★ CH3-GOLDEN-CORE-01：烬灯原 / 哑钟峡 / 伏蛟脊 / 借雷坡（只增不改；金丹开关关闭时没有金丹玩家，门禁一律拒绝） */
Object.assign(LOCATIONS, withGoldenRoutes(LOCATIONS));
for (const activity of VISITOR_ACTIVITY_CONFIGS) Object.assign(LOCATIONS, withVisitorRoutes(LOCATIONS, activity));

export const NPCS: Record<string, NpcDef> = sectNpcDefinitions({
  chaposhi: {
    key: 'chaposhi', name: '茶博士', tier: 0, loc: 'zhenzhong',
    lines: ['"客官，来碗粗茶解解乏？三个铜板。"', '"这两年上山求仙的人多，下得山来的，少。"'],
    desc: '提着一把长嘴铜壶，脚下比嘴上还快。'
  },
  qier: {
    key: 'qier', name: '乞儿', tier: 0, loc: 'zhenzhong', roam: true,
    lines: ['"行行好吧……赏口吃的……"', '"你莫往破庙去，那地方……不干净。"'],
    desc: '瘦得像一根枯柴，一双眼睛却亮得出奇。'
  },
  qiaofu: {
    key: 'qiaofu', name: '樵夫', tier: 0, loc: 'beimen', roam: true,
    lines: ['"北边山林里，前几日折了条人命。"', '"你要进山？先置办身好皮甲再说。"'],
    desc: '背一捆湿柴，裤脚上全是山泥。'
  },
  huolang: {
    key: 'huolang', name: '货郎', tier: 0, loc: 'guandao', roam: true,
    lines: ['"针头线脑，胭脂水粉——南来北往的稀罕物件嘞——"', '"官道这个把月不太平，半夜里净是马蹄声。"'],
    desc: '挑着货担，手里摇着个褪了色的拨浪鼓。',
    /*
     * ★ **D-211：全镇唯一嘴碎的人**（AnSen 2026-10-02「嘴碎就一个吧，就是那个卖杂货的」）。
     * 作者显式人格（`personalityOf` 优先级 ②，与考核长老同一种写法）—— 固定卡司的派生冻结在 v1 词表，
     * 里面没有「嘴碎 / 爱传话」，只能手写。与他的过往对得上（`data/npc-past.ts`）：
     * 在州府被官差冤过 ⇒ 怕官面；老娘在南边 ⇒ 护住亲眷。
     * `generatorVersion` 是字面量（理由见考核长老那一条）。
     */
    personality: {
      traits: ['gossipy', 'shrewd', 'diligent'],
      values: ['wealth', 'family'],
      tendencies: ['talebearer', 'haggling'],
      temperament: 'cheerful',
      speechStyle: 'longwinded',
      coreDrives: ['protect_family', 'seek_wealth'],
      coreFears: ['authority'],
      generatorVersion: 2
    }
  },
  wangzhanggui: {
    key: 'wangzhanggui', name: '王掌柜', tier: 1, loc: 'jiushi', gold: 60,
    lines: ['"住店五十文，酒另算。"', '"这青石镇上，也就我这儿还温着一壶热酒。"', '"近来生意难做，赊账是赊不动了。"'],
    desc: '算盘打得飞快，一双眼却总往门外瞟。'
  },
  chenyaoshi: {
    key: 'chenyaoshi', name: '陈药师', tier: 1, loc: 'yaopu', gold: 40,
    lines: ['"疗伤丹三十灵石，聚气散五十。"', '"你这脉象……虚浮得很。少些勉强，多睡几觉。"'],
    desc: '白须老者，指甲缝里嵌满了洗不掉的药渍。'
  },
  zhaotieshan: {
    key: 'zhaotieshan', name: '赵铁山', tier: 1, loc: 'tiepu', gold: 20,
    lines: ['"剑断了便别修，修好了也是一块废铁。"', '"要打一柄新的？先把灵石拿来。"'],
    desc: '赤着上身，右臂有一道从肩到腕的旧疤。早年随运铁队跑过路，懂几手护身法。'
  },
  zhoudatyan: {
    key: 'zhoudatyan', name: '猎户·周大眼', tier: 2, loc: 'shanlin', gold: 15, roam: true,
    lines: ['"我在山里见过那青衣剑客，坐了一整夜，动都没动过。"', '"当心些，山里有东西 —— 不是野兽。"'],
    desc: '眼大而圆，笑起来便眯成一条缝。腰间挂着三只野兔。'
  },
  xuanqingzi: {
    key: 'xuanqingzi', name: '老道士·玄清子', tier: 2, loc: 'jiushi', gold: 5,
    lines: [
      '"天道无常，人道有常。"',
      '"你想求道？先想想你舍不舍得下这条命。"',
      '"破庙那位，听说四年没下过山，这回来了，却不肯多说话。"'
    ],
    desc: '一身洗得发白的道袍，酒壶从不离手，醉眼里偶尔闪过一点清光。'
  },
  limubai: {
    key: 'limubai', name: '青衣剑客·李慕白', tier: 3, loc: 'pomeao', gold: 0,
    lines: [
      '（他抬眼看你，没有开口。）',
      '"……你身上有血腥气。"',
      '"剑不是用来杀人的。是拿来问一件事的。"'
    ],
    desc: '青衣，长剑无鞘，靠在肩上。听说在山上四年没下山，此番在破庙落脚，等一个南边来的人。',
    /*
     * ★ **T-123：他的活动圈** —— 开场戏收束之后，他不再钉死在破庙，而是在这四处之间
     * 按**固定顺序**轮转（★ T-128：破庙 → 酒肆 → 破庙 → 镇中心 → 破庙 → 青云山脚 —— **一半时间在破庙**）。
     *
     * ⚠️ 三条硬约束（每一条都有定向断言）：
     *   ① **顺序即行程**：`index = floor(tick / 72) % 6`，改顺序就改他的日子；
     *   ② **`trail[0]` = 开场戏收束的落点（破庙）** —— 否则 tick 24 会把他"跳"回酒肆；
     *   ③ **四个都必须是真地点**（`LOCATIONS` 里存在）—— 判据在 `tickCausalTrail` 里再兜一道。
     *
     * 用户 2026-09-27 裁决原话：「李慕白的行动轨迹~限定一下。破庙、酒肆、青云山脚、
     * 镇中心这几个地点吧。」取舍与代价（行程可推算）见 DECISIONS **D-151**。
     * ★ T-128（用户 2026-09-27 批准）：真人试玩里去了 3 次破庙只碰上 1 次 —— 每个动作推 1 个时辰，
     * 他大约每 5 分钟就换一处。改为**一半时间在破庙**（破庙在数组里出现三次）+ 周期 24 → 72 刻。见 **D-156**。
     */
    trail: ['pomeao', 'jiushi', 'pomeao', 'zhenzhong', 'pomeao', 'shanxia'],
    /* ★ 2026-09-26：耐心初值改由 `LIMUBAI_PATIENCE` 给（100 → 1000，见该常量的说明与 D-138） */
    causal: { waitingFor: '一个从南边的人', patience: LIMUBAI_PATIENCE }
  },
  /* T-088：普通固定卡司只用现有 tier、归属地与模板台词。 */
  luchi: {
    key: 'luchi', name: '驿卒·陆迟', tier: 1, loc: 'guandao', occupation0: '驿卒',
    lines: ['"往河边去的路好走些，天黑之前记得回来。"', '"坡上望得远，肯走上去的人倒不多。"'],
    desc: '袖口磨得发白，手里捏着一块刻满旧路程的木牌。'
  },
  shenbo: {
    key: 'shenbo', name: '渡夫·沈泊', tier: 1, loc: 'qinghedu', occupation0: '渡夫',
    lines: ['"船今日系着不开，对岸的水涨了。"', '"河湾村的人来得早，日头落山前便各自归家了。"'],
    desc: '靴沿沾着湿泥，掌心有常年拉缆绳留下的厚茧。'
  },
  menghe: {
    key: 'menghe', name: '村人·孟禾', tier: 0, loc: 'hewan', occupation0: '河湾村人',
    lines: ['"村口的石磨停了好几日，人都上河边忙活去了。"', '"从渡口回镇上，顺着木牌走，便不会绕远路。"'],
    desc: '背着空竹篓，鞋上沾着河滩的细沙。'
  },

  /*
   * ★ **M7-04：青云山三名固定卡司**（规格 §3.2）。
   *
   * 全部是 `tier` 规则 NPC —— **默认永不调用 LLM**（AGENTS 铁律 8 不变）。
   * 三人的职责分工是刻意的一人一件事：
   *   · 接引弟子（山脚）：**第 7 级**的发布者，也是"你还不够格"的那道门；
   *   · 考核执事（演武台）：说明试炼规矩（第 8 级）；入门剑由第 8 级的静态奖励发；
   *   · 考核长老（问心殿）：**问心脚本 + 入宗演出**（M7-08），人格**显式写死**。
   */
  yinjie_dizi: {
    key: 'yinjie_dizi', name: '接引弟子·江砚', tier: 1, loc: 'shanxia', occupation0: '接引弟子',
    lines: [
      '"山下的人，一年也比不上来几个。"',
      /* ★ T-173：原句「手上有气么？没有的话，先在台阶底下坐着 —— 上去也是白走」是轮换台词，
         对刚被他认可、已经炼气的人也会轮到（审查 P0-4）。改成两种人听着都成立的一句。 */
      '"山门收人只看一样：手上有没有气。有，就上去；没有，在这儿等也是白等。"',
      /* ★ T-128：原句「名册我记着。你上去报个名，剩下的看你自己。」是轮换台词，凡人也会轮到 ——
         听着像已经登记了，可真正的登记（主线第 7 级）要先炼气（2026-09-27 真人试玩）。登记那句只留在第 7 级。 */
      '"名册上的名字，一年也添不了几个。够格的人，自己会走到这级台阶上来。"'
    ],
    desc: '青布短打，袖口卷到手肘，怀里抱着半卷名册。站在"非请莫入"四个字旁边，像是那道门的一部分。'
  },
  kaohe_zhishi: {
    key: 'kaohe_zhishi', name: '考核执事·罗平', tier: 1, loc: 'qingyun_yantai', occupation0: '考核执事',
    lines: [
      '"规矩只有一条：台里侧那具石傀，打赢了，再来见我。"',
      '"打不赢也不丢人 —— 丢人的是背着伤硬上。"',
      /* ★ T-173：原句「新上来的，兵器先拿着。摔坏了别找我」与第 8 级进门演出逐字相同 ——
         剑已经在进门时递过了，交谈再轮到它就是同一句话说两遍（审查 P0-4）。 */
      '"台上的旧痕，都是从前上来的人留下的。你也会留一道。"'
    ],
    desc: '一身浆得发硬的青灰袍，腰间挂着一串牌子，走一步响一声。'
  },
  kaohe_zhanglao: {
    ...npcRealmBaselineFields('admission_elder'),
    key: 'kaohe_zhanglao', name: '考核长老·宁守拙', tier: 2, loc: 'qingyun_dian',
    occupation0: '考核长老',
    /* 坐镇问心殿（D-133）：问心 → 入宗是连着三次交谈的仪式，主持的人不能中途走开 */
    anchored: true,
    /*
     * ⚠️ `personality` 是**作者显式人格**（`personalityOf` 的优先级 ②），
     * 不走 `generatePersonality`。理由：问心的语气要**可复现、可评审**，
     * 而且不能让 `PERSONA_VERSION` 的词表升级悄悄换掉一个已经写好的角色。
     *
     * `generatorVersion` 是**字面量**，不能 import `data/persona.ts` 的 `PERSONA_VERSION`：
     * `persona.ts` → `store.ts` → `world-data.ts`，反向 import 会成环。
     * 两者必须相等这件事由定向测试钉住（`m7-04-content.test.ts`）。
     */
    personality: {
      traits: ['cautious', 'patient', 'diligent'],
      values: ['duty', 'knowledge'],
      tendencies: ['meticulous'],
      temperament: 'calm',
      speechStyle: 'concise',
      coreDrives: ['pursue_cultivation', 'seek_truth'],
      coreFears: ['disgrace'],
      generatorVersion: 2   /* ★ T-192：PERSONA_VERSION 1 → 2（v2 只追加取值，他的七项在 v2 里照样合法） */
    },
    lines: [
      '"问心不是问你会什么。是问你要什么。"',
      '"答不上来也别急着答 —— 急着答的，我见得多了。"',
      '"进了这道门，你姓什么还是你姓什么，只是多了个去处。"'
    ],
    desc: '瘦得像一截枯枝，坐在空案后面不动的时候，几乎和殿里的梁柱是一个颜色。'
  },
  /* ★ C2-22b / D-300：云集坊市收购行的收购商（出售认买家；放在最末 —— 既有卡司的键序不动） */
  ...MARKET_NPCS,
  ...chapter2RegionCastNpcs()
});

for (const activity of VISITOR_ACTIVITY_CONFIGS) Object.assign(NPCS, withVisitorNpcs(NPCS, activity));
/* ★ CH3-GOLDEN-CORE-01：宗主 / 金丹长老 / 借雷坡守灯人（地点取宗门配置的职责地点；key 不得与既有人物重复） */
{
  const added = goldenNpcDefs();
  if (Object.keys(added).some((id) => Object.hasOwn(NPCS, id))) throw new Error('ch3_golden_duplicate_npc');
  Object.assign(NPCS, added);
  /* 登记到各自的出生地点 */
  for (const def of Object.values(added)) {
    const at = LOCATIONS[def.loc];
    if (!at) throw new Error('ch3_golden_npc_location_missing:' + def.key);
    if (!at.npcs.includes(def.key)) at.npcs.push(def.key);   /* 原地追加：其他登记也是改这同一个对象，换副本会让后到的登记落空 */
  }
}
// Physical destinations survive disabling the service, so old saves can always return.
for(const c of PUBLIC_CLINICS){const overlay=withPublicClinic({locations:LOCATIONS,npcs:NPCS,placements:[]},c);Object.assign(LOCATIONS,overlay.locations);Object.assign(NPCS,overlay.npcs);}

/* ★ C2-22b：收购商登记到他的地点（第二章地点表本身不挂人，见 ch2-locations 文件头） */
for (const d of Object.values(MARKET_NPCS)) {
  const at = LOCATIONS[d.loc];
  if (!at || at.npcs.includes(d.key)) throw new Error('market buyer location invalid: ' + d.key + '@' + d.loc);
  at.npcs.push(d.key);
}
for (const d of [...Object.values(SECTS).flatMap(s => Object.values(s.npcs).filter(d => s.publicCast?.some(b => b.npcId === d.key))), ...Object.values(chapter2RegionCastNpcs())]) {
  const at = LOCATIONS[d.loc];
  if (at && !at.npcs.includes(d.key)) at.npcs.push(d.key);
}

// Sect anchors may be authored by any chapter or public visitor configuration above.
Object.assign(LOCATIONS, connectSectEntries(SECTS, LOCATIONS));
// Full registry validation follows all static region registrations below.

/* ================= 物品 ================= */

export const ITEMS: Record<string, ItemDef> = {
  ...SECT_ITEMS,
  ...SECT_LESSON_ITEMS,
  ...BATTLE_GEAR_ITEMS,
  ...ADVANCED_GEAR,
  ...FLYING_SWORD_ITEMS,
  ...ADVANCED_BOOK_ITEMS,
  ...CH2_MATERIALS,
  ...CH3_FOUNDATION_MATERIALS,
  ...CH3_GOLDEN_MATERIALS,
  ...CH3_GOLDEN_ITEMS,
  ...REALM_PILLS,
  ...ALCHEMY_ITEMS,
  ...ALCHEMY_SECT_ITEMS,
  ...REGION_MAP_ITEMS,
  ...REALM_ITEMS,
  '木棍': { key: '木棍', type: 'weapon', slot: 'weapon', atk: 1, price: 6, desc: '一根削去枝杈的硬木棍，握处磨平。可作简易兵器，无刃无锋。' },
  '短刀': { key: '短刀', type: 'weapon', slot: 'weapon', atk: 3, price: 14, desc: '寻常铁制短刀，单面开刃，柄上缠着粗布。刀身短，携带方便。' },
  /* T-016：补 slot（可装备）与 price（可买可卖）。
     此前无 price —— 锻造铺卖不了它、玩家也回收不了（RB-02 拿掉前端假按钮后它就成了死物）。 */
  '粗铁剑': { key: '粗铁剑', type: 'weapon', slot: 'weapon', atk: 4, price: 20, desc: '锈得厉害，但还能砍。' },
  '优质铁剑': { key: '优质铁剑', type: 'weapon', slot: 'weapon', atk: 6, price: 60, desc: '铁匠反复锻打的利剑，刃口平整；攻击 +6，比粗铁剑高2点。' },
  '疗伤丹': { key: '疗伤丹', type: 'use', heal: 40, price: 30, desc: '入喉即化，伤口发热。' },
  '聚气散': { key: '聚气散', type: 'use', mp: 30, price: 50, desc: '涩。但丹田会暖起来。' },
  /*
   * ★ **M7-02：凡人冲关的唯一道具**（规格 `docs/M7-CHAPTER1-SPEC.md` §2.2 / §2.3）。
   *
   * 它是「凡人 → 炼气一层」的**唯一**入口：修为在境界 0 会封顶（`store.gainCult`），
   * 所以气满之后**不能**靠自己坐上去，必须服它。`gate: 'qi'` 是给 `use` 看的结构化判据。
   * 三条来源（规格 §2.3）：回春药铺可买（60）· 主线第 5 级奖励 · 固定支线 SQ1。
   */
  '引气丹': {
    key: '引气丹', type: 'use', gate: 'qi', price: 60,
    desc: '蜡封的丹丸，入喉一线热。凡人气满而不得其门时，含它冲关。'
  },
  '长青灵露': {
    key: '长青灵露', type: 'use', price: 90,
    desc: '山间灵泉所凝的青碧玉露，饮之可滋养本源，延寿三年（凡丹延寿一生至多六十年）。'
  },
  '固元延寿丹': {
    key: '固元延寿丹', type: 'use', price: 180,
    desc: '凝草木生机炼成的延寿丹丸，服之可固本培元、增寿十年（凡丹延寿一生至多六十年）。'
  },
  '干粮': { key: '干粮', type: 'use', food: 30, price: 5, desc: '硬得硌牙，管饱。' },
  '兽皮': { key: '兽皮', type: 'mat', price: 12, desc: '硝得还行，能做件软甲。' },
  '铜钱串': { key: '铜钱串', type: 'mat', price: 1, desc: '七八枚，锈在一起了。' },

  /*
   * ---- T-029：护具（`armor` 槽从 M3 起就空着，这是把它填上的那一半）----
   * `def` 值刻意从 `data/armor.ts` 取，不在这里另写一个数：
   * 减伤口径与数值属于那个文件，这里只是"这件东西在世界上存在"的登记。
   *
   * `type` 用 `'mat'` 而不是新增一种类型：`ItemDef.type` 的联合是 T-014 冻结的契约，
   * 为护具单独加一档会牵动前端的物品分组。护具在现有语义里正好落进"非兵器、非消耗品"
   * 这一格 —— 且 `use` 只对 `type === 'use'` 生效，所以护具**不可能被误服掉**
   * （这条由 tests/equip-armor.test.ts 的定向断言钉住）。
   */
  '夹棉护衣': {
    key: '夹棉护衣', type: 'mat', slot: 'armor', def: ARMOR_DEF['夹棉护衣'],
    price: 30, desc: '粗布夹棉，胸背缝有密密针脚。能缓冲些许冲撞，仍须避开锋刃与重击。'
  },
  '软甲': {
    key: '软甲', type: 'mat', slot: 'armor', def: ARMOR_DEF['软甲'],
    price: 40, desc: '硝制兽皮缝成，护住胸背。能减轻擦伤与抓伤，受了重击仍会伤身。'
  },
  '铁叶甲': {
    key: '铁叶甲', type: 'mat', slot: 'armor', def: ARMOR_DEF['铁叶甲'],
    price: 110, desc: '铁片缀在皮底上，走动时轻响。甲片护住躯干，接缝与未覆盖处仍是薄弱之处。'
  },
  '青布道袍': {
    key: '青布道袍', type: 'mat', slot: 'armor', def: ARMOR_DEF['青布道袍'],
    price: 70, desc: '厚青布缝制，肩背夹有衬层。能缓冲些许冲撞，布料终究不是铁甲。'
  },

  /*
   * ★ **M7-04：A 类材料**（规格 §3.4）。全部**只能卖钱 / 交支线**，
   * 不参与任何数值结算 —— 材料类物品的价值就是"能换灵石"，那已经是可玩的闭环。
   */
  '蛇胆': { key: '蛇胆', type: 'mat', price: 16, desc: '青蛇的胆，苦得钻心。药铺肯收。' },
  '鹰羽': { key: '鹰羽', type: 'mat', price: 10, desc: '灰鹰的翎羽，硬而轻，风吹不弯。' },
  '山魈骨': { key: '山魈骨', type: 'mat', price: 24, desc: '一小截骨，敲上去有回音。' },
  '石猿心': { key: '石猿心', type: 'mat', price: 45, desc: LGE_ALCHEMY_ENABLED ? '拳头大一块，可配灵芝草按石猿心丹方炼回春丹。' : '拳头大一块，沉得压手。据说能入药。' },

  /*
   * ★ **M7-04：入门兵器** —— 第 8 级（登山）的静态奖励，铁匠铺也可买。
   * `atk 6` 对粗铁剑（4）是"明显更好，但没到换一套玩法"。
   * ⚠️ 试炼胜率的区间（规格 §4）就是按这一档算的：**别随手改它**。
   */
  '青纹法剑': {
    key: '青纹法剑', type: 'weapon', slot: 'weapon', atk: 6, price: 90,
    desc: '剑身有一道浅青的纹，是夹钢时留下的。比粗铁剑趁手得多。'
  },

  /*
   * ★ **M7-04：第二部功法的「载本」**（规格 §3.5）。
   * 它本身不是数值，是**资格**：没有它，`learn` 的第二部功法永远学不了。
   */
  '《抱元诀》': {
    key: '《抱元诀》', type: 'mat', price: 200,
    desc: '半册手抄，纸边卷得厉害。前几页被人撕去了。'
  },

  /*
   * ★ **M7-04：三件信物**（规格 §3.4）。
   *
   * `price: 0` ⇒ 买不到（`buy` 要求有价），卖也只得 1 灵石 —— 它们是**判据**，不是财货。
   * 判据只用 `has_item` 读"**持有**"，所以卖掉不会卡死主线：
   * 问心帖可以重复获得（长老会再问一遍），腰牌只影响展示、不影响任何判据的**再达成**。
   */
  '问心帖': { key: '问心帖', type: 'mat', price: 0, desc: '一方素笺，上面只写了你自己答过的那句话。' },
  '问心牌': { key: '问心牌', type: 'mat', price: 0, desc: '半枚木牌，断口磨得光滑 —— 另一半在长老那里。' },
  '宗门腰牌': { key: '宗门腰牌', type: 'mat', price: 0, desc: '青布囊里的一块木牌，刻着一个姓。' },

  /*
   * ★ **T-121：奇遇材料**（来源仙途 `src/data/materials.js`，MIT；对照表 `docs/reference/XIANTU-MAPPING.md` §5）。
   * 与 M7-04 的 A 类材料同一口径：可出售；LGE_ALCHEMY 开启时紫玉兰、蛇卵、血参也供已有炼丹规则消耗；价格不超过石猿心（45）。
   * 描述取上游原文；「蛇卵」是我方自拟（替换与文字对不上的"妖丹"）。
   */
  '灵芝草': { key: '灵芝草', type: 'mat', price: 12, desc: '常见药草，气味清苦，凝气之基。' },
  '兽骨': { key: '兽骨', type: 'mat', price: 15, desc: '妖兽残骨，可磨粉入药。' },
  '玄铁矿': { key: '玄铁矿', type: 'mat', price: 18, desc: '凡兵之骨，重而坚。' },
  '紫玉兰': { key: '紫玉兰', type: 'mat', price: 45, desc: LGE_ALCHEMY_ENABLED ? '花瓣泛紫玉之光，可按紫玉兰丹方炼聚气散。' : '花瓣泛紫玉之光，安神定魄。' },
  '妖血': { key: '妖血', type: 'mat', price: 40, desc: '妖力未散的血液，炼体佳品。' },
  '蛇卵': { key: '蛇卵', type: 'mat', price: 30, desc: LGE_ALCHEMY_ENABLED ? '青蛇的卵，可按蛇卵丹方炼疗伤丹，药铺也收。' : '青蛇的卵，壳上泛着幽幽的青光。药铺肯收。' },
  /* ★ T-127：奇遇「药圃人家」的所得（来源仙途 `materials.js` 的 `mat_xueshen`，上游价 45 = 上限，照取） */
  '血参': { key: '血参', type: 'mat', price: 45, desc: LGE_ALCHEMY_ENABLED ? '根须如血，可按血参丹方炼金疮散。' : '根须如血，生于阴湿崖壁，补气血。' }
};

/* ================= 野物 ================= */

interface BeastDef {
  /**
   * ★ **M7-03：稳定的结构化 key**（如 `'wolf_eyed'`）。
   *
   * 判据要问"我击杀的是**哪一种**敌人"，而 `name` 是**显示名** —— 拿它当判据属于
   * 文案匹配，改个名字就静默失效（T-025 / T-028 反复钉过的同一条纪律）。
   * 所以 `name` 给玩家看、`key` 给规则用，两者都能指向同一头野兽。
   *
   * ⚠️ `key` **不落库**、也不进任何存档：它只随 `unit_died` 事件的批内字段 `beastKey`
   * 参与"本次动作"的判定（见 `types.GameEvent.beastKey`）。
   */
  key: string;
  name: string;
  hp: number;
  atk: number;
  drop: string | null;
  cult: number;
  /**
   * ★ **M7-04：这种野物会出现在哪些地点**（敌人池按地点过滤的唯一依据）。
   *
   * `[]` = **不进路遇池** —— 只能由**显式入口**指定，例如试炼石傀（M7-08）。
   * 这条空数组本身就是"第 9 级的事实只可能由试炼产生"的保证（规格 §9 第 11 条）。
   */
  locs: string[];
  /** ★ C2-25a：档位（缺省 = 普通；第一章野物都没有这一项） */
  tier?: EnemyTier;
  /** ★ C2-25a：守点精英 —— 不进狩猎池，常驻「此地可出手」 */
  guard?: boolean;
}

/**
 * 既有三种野物的活动地点 = **今天所有可猎地点的全集**
 * （`tag` 为 `野` 或 `山`：官道 / 山林 / 破庙 / 青云山脚）。
 *
 * ⚠️ 三条共用同一份地点表是**刻意的**：它们在旧地点的池子里必须与 M7-04 之前**逐字节一致**
 * （同内容、同顺序、同长度）—— 否则 parity 探针的随机流向会变，
 * 而那会掩盖真正的行为变化（parity 的价值就在于"变了一定有新理由"）。
 */
const LEGACY_BEAST_LOCS: string[] = ['guandao', 'shanlin', 'pomeao', 'shanxia'];

/**
 * ★ T-176 / D-195：**成精的野猪只在镇后山林与破庙出没**（审查 P0-3：它原本在四处路遇池里各占 1/3~1/4，
 * 空手凡人撞上胜率 0%、死亡 18% —— 而四种出身里三种开局没有兵器）。
 * 官道（出镇第一站）与青云山脚（石阶青蛇的入门猎场）因此只剩狼 / 犬 / 蛇。
 * 支线「旧账」点名的是**镇后山林**的野猪，判据与去处都不受影响。
 * ⚠️ 这一改会让 parity 探针在官道 / 山脚的狩猎随机流位移（池子变短），按 D-195 归因重录。
 */
const BOAR_LOCS: string[] = ['shanlin', 'pomeao'];

/* ⚠️ **顺序即契约**：前三条（既有野物）的相对次序不许变 ——
   `beastsAt()` 按数组顺序过滤，次序一变，parity 探针的随机流向就跟着变。
   M7-04 新增的野物一律**追加在末尾**。 */
export const BEASTS: BeastDef[] = [
  { key: 'wolf_eyed', name: '独眼山狼', hp: 34, atk: 6, drop: '兽皮', cult: 8, locs: LEGACY_BEAST_LOCS },
  { key: 'wild_dog', name: '林中野犬', hp: 22, atk: 4, drop: null, cult: 4, locs: LEGACY_BEAST_LOCS },
  { key: 'boar_spirit', name: '成精的野猪', hp: 58, atk: 9, drop: '兽皮', cult: 16, locs: BOAR_LOCS },

  /* ---- ★ M7-04：青云山方向的野物（规格 §3.3，数值在那里逐条定过）---- */
  {
    /* 山脚就能遇上的入门猎场：凡人拿粗铁剑也打得过（hp 30 / atk 6） */
    key: 'snake_stone', name: '石阶青蛇', hp: 30, atk: 6, drop: '蛇胆', cult: 10,
    locs: ['shanxia']
  },
  {
    key: 'hawk_cliff', name: '崖畔灰鹰', hp: 26, atk: 7, drop: '鹰羽', cult: 9,
    locs: ['qingyun_men']
  },
  {
    /* 精英：`hp 95 / atk 13` —— 炼气一层穿入门装备也未必稳过，是"别乱碰"的示范 */
    key: 'ape_guard', name: '守山石猿', hp: 95, atk: 13, drop: '石猿心', cult: 34,
    locs: ['qingyun_men']
  },
  {
    key: 'mountain_imp', name: '云雾山魈', hp: 46, atk: 10, drop: '山魈骨', cult: 18,
    locs: ['qingyun_shilian']
  },
  {
    /*
     * ★ **试炼对手**：`locs: []` ⇒ **进不了路遇池**，只能由试炼入口显式指定（M7-08）。
     * `cult: 0` ⇒ 试炼**不给修为**（不能靠它刷）。数值 `hp 68 / atk 11` 是
     * `npm run m7:sim` 扫参定出来的（规格 §4），**改动它必须重跑推演**。
     */
    /* ★ C2-96 / D-289（AnSen 2026-10-06）：68/11 → 69/10 —— 掷骰先手后按新引擎重推，目标「60% 左右」 */
    key: 'trial_golem', name: '试炼石傀', hp: 69, atk: 10, drop: null, cult: 0,
    locs: []
  },
  {
    /*
     * ★ **T-121：奇遇「山道劫匪」的对手**（来源仙途 `en_shanzei` 拦路山贼 140 / 13，按对照表 §6 换算 × 0.31 / × 0.55）。
     * `locs: []` ⇒ 与试炼石傀一样**进不了路遇池**，只能由奇遇显式指定 —— 不改现有猎杀的随机流与 parity。
     * 它不是登记 NPC：打它的事件仍按 `foeKind: 'beast'` 发，在场 NPC 不会记成"当面动手"（D-122）。
     */
    key: 'heifeng_bandit', name: '黑风寨喽啰', hp: 43, atk: 7, drop: '玄铁矿', cult: 12,
    locs: []
  }
];

/* ★ C2-25a / D-290：第二章敌人（模板生成，配置在 data/ch2-enemies.ts）—— 一律**追加在末尾**，旧地点的池子与顺序不变 */
for (const g of CH2_ENEMIES) BEASTS.push(g.beast);
{
  const errs = validateEnemyDefs(CH2_ENEMY_DEFS, BEASTS.filter((b) => !CH2_ENEMIES.some((g) => g.beast === b)).map((b) => b.key));
  if (errs.length) throw new Error('ch2 enemies invalid: ' + errs.join('; '));
}
/* ★ CH3-G2-FOUNDATION-REGIONS-01：筑基档敌人同样追加在末尾（旧地点的池子与顺序不变） */
for (const g of CH3_FOUNDATION_ENEMIES) BEASTS.push(g.beast);
{
  const errs = validateFoundationRegion(BEASTS.filter((b) => !CH3_FOUNDATION_ENEMIES.some((g) => g.beast === b)).map((b) => b.key), ITEMS);
  if (errs.length) throw new Error('ch3 foundation region invalid: ' + errs.join('; '));
}
/* ★ CH3-GOLDEN-CORE-01：金丹档与借雷坡敌人，同样追加在末尾 */
for (const g of CH3_GOLDEN_ENEMIES) BEASTS.push(g.beast);
{
  const errs = validateGoldenRegion(BEASTS.filter((b) => !CH3_GOLDEN_ENEMIES.some((g) => g.beast === b)).map((b) => b.key), ITEMS);
  if (errs.length) throw new Error('ch3 golden region invalid: ' + errs.join('; '));
}
// MAP-02: permanent registration preserves OFF save locations, items and learned routes.
// Validate against the unmounted base, including secret identities, before adding anything.
{
  const errors = validateNascentContent({ locations: LOCATIONS, npcKeys: Object.keys(NPCS),
    enemyKeys: [...BEASTS.map(b => b.key), ...REALM_ENEMY_DEFS.map(d => d.key)], items: ITEMS });
  if (errors.length) throw new Error('nascent content invalid: ' + errors.join('; '));
  Object.assign(LOCATIONS, withNascentRoutes(LOCATIONS));
  Object.assign(NPCS, NASCENT_NPCS); Object.assign(ITEMS, NASCENT_ITEMS);
  BEASTS.push(...NASCENT_ENEMIES.map(g => g.beast));
}
{
  const errors = validateDeityContent({ locations: LOCATIONS, npcKeys: Object.keys(NPCS), enemyKeys: [...BEASTS.map(b => b.key), ...REALM_ENEMY_DEFS.map(d => d.key)], items: ITEMS });
  if (errors.length) throw new Error('deity content invalid: ' + errors.join('; '));
  Object.assign(LOCATIONS, withDeityRoutes(LOCATIONS));
  Object.assign(NPCS, DEITY_NPCS); Object.assign(ITEMS, DEITY_ITEMS);
  BEASTS.push(...DEITY_ENEMIES.map(g => g.beast));
}
validateSectRegistry(SECTS, LOCATIONS, NPCS);
/*
 * ★ C2-83 / D-M3P-01：秘境敌人**不进 BEASTS**（野物表专管野外 / 奇遇 / 试炼：狩猎池、专属胜败句、野物结算）。
 * 秘境自己按 key 查（secret-realm/registry），打法模板在 enemy-battle，结算在 secret-realm/rules —— 野外数据一个字节不动。
 * 这里只核：秘境敌人 key 不与野物重名 + 简报自检（物品 / 入口地点都核）。坏了启动即报。
 */
{
  const errs = validateEnemyDefs(REALM_ENEMY_DEFS, BEASTS.map((b) => b.key));
  for (const brief of [...REALM_BRIEFS, SEAL_RIFT_BRIEF]) {
    errs.push(...validateRealmBrief(brief, {
      itemExists: (n) => Object.hasOwn(ITEMS, n) && !Object.hasOwn(REALM_ITEMS, n),
      locationEntry: (id) => ({ exists: !!LOCATIONS[id], ...(Object.hasOwn(CH2_REALM_ENTRIES, id) ? { realmEntry: CH2_REALM_ENTRIES[id] } : {}) }),
      /* 宗门秘境的入口职责：每个已配置的宗门都得有这个职责地点（铁律 9：第二宗门同样成立） */
      departmentExists: (d) => Object.values(SECTS).every((s) => !!LOCATIONS[(s.departments as Record<string, string>)[d] ?? ''])
    }));
  }
  /* ★ C2-85 / C2-84：差事要的、配方用的都必须是真实物品；配方产出必须是有限购账的丹 */
  for (const o of REALM_ORDERS) if (!ITEMS[o.item]) errs.push('order ' + o.key + ': 未知物品 ' + o.item);
  for (const r of REALM_PILL_RECIPES) {
    if (!limitedPillSku(r.pill)) errs.push('recipe ' + r.pill + ': 不在限购白名单（以材换丹不许绕开 C2-36）');
    for (const [m] of r.materials) if (!ITEMS[m]) errs.push('recipe ' + r.pill + ': 未知材料 ' + m);
  }
  if (errs.length) throw new Error('secret realms invalid: ' + errs.join('; '));
}

/* ================= 查表辅助 ================= */

export function rootDef(key: string): RootDef {
  return ROOTS.find((r) => r.key === key) ?? ROOTS[2]!;
}
export function bodyDef(key: string): BodyDef {
  return BODIES.find((b) => b.key === key) ?? BODIES[0]!;
}
export function originDef(key: string): OriginDef {
  return ORIGINS.find((o) => o.key === key) ?? ORIGINS[0]!;
}
