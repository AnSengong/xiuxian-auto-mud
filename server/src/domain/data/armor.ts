/**
 * 护具与减伤口径（T-029 —— D-021 明确留在 M4 的那个口子）。
 *
 * ## 这个文件为什么存在
 * `combat.ts` 的 `defenseOf()` 从 T-018 起就**恒返回 0**，而且当时是对的：
 * `ItemDef` 里根本没有 `def` 字段，凭空调一个系数出来会让「防御」变成没人认领的口径
 * （那句话写在 `defenseOf` 的注释里，也登记在 STATUS 的已知缺口）。
 * T-024 先预置了 `ItemDef.def`（契约落地），本文件补上**数值与口径** ——
 * 于是 `armor` 槽不再是死的，而引擎一行都不用改（它的 `- d.def` 分支早就有定向测试）。
 *
 * ## 分工（别把数值抄两遍）
 *   · **数值的家在本文件**（`ARMOR`）：def / price / desc 都从这里出；
 *   · `world-data.ts` 的 `ITEMS` 条目**从本文件取 def**，于是只有一个来源；
 *   · `item-slots.ts` 负责「能不能装备」（认 `ItemDef.slot === 'armor'`，见 `slotOfItem`）；
 *   · `combat.ts` 的 `defenseOf()` 只做一件事：把 `wornArmorDef` 转出去。
 * 抄两份数值的下场见 RB-09（前后端各存一份"可用物品"表，加一件要改两处）。
 *
 * ## 减伤口径（引擎的，不是本文件发明的）
 * `rollDamage = atk + floor(rng*variance) + bias - def`，再夹到该 profile 的下限。
 * 即 **def 是对每一次伤害的直接减免**，不是百分比。
 * 野物 profile 的下限是 0，所以堆护具到一定程度会让小兽「咬不动你」——
 * 那是设计意图（穿了甲的凡人本来就该不怕野犬），不是缺陷。
 *
 * ## 数值是怎么定的（不是随手写的）
 * 现有野物的单次伤害（`BEASTS` atk / variance 3 / bias -2）：
 *   野犬 atk4 → 2~4（期望 3）· 山狼 atk6 → 4~6（期望 5）· 野猪 atk9 → 7~9（期望 8）
 * 凡人气血 54~113。两件护具分别压掉约 10~15% 与 20~25% 的承伤，
 * **刻意不做出「穿上就无敌」**：Alpha 阶段护具是"敢往山里多走两步"，不是换一套玩法。
 * 价格对着获取难度定：兽皮卖 6 灵石/张，软甲 40 ≈ 攒七八张皮；
 * 铁叶甲 110 是中期目标。
 */
import type { ItemDef, Player } from '../types.ts';

export interface ArmorDef {
  name: string;
  /** 减伤值：每挨一次伤害直接减免这么多 */
  def: number;
  /** ★ C2-93 / D-286：法抗（法衣用；只减法术伤害）。缺省 0 */
  res?: number;
  /** 标价。有标价才走得通 buy / sell（`sellPriceOf` = 一半，至少 1） */
  price: number;
  desc: string;
  /**
   * 玩家怎么得到它。**写在数据里而不是注释里**，
   * 是为了让「护具要能被买到 / 拾到 / 装备」这条要求**可被守卫核对**
   * （见 `tests/equip-armor.test.ts`：每条 from 都要能指到一个真实途径）。
   */
  from: string;
}

/**
 * 护具表 —— **减伤数值的唯一来源**。
 *
 * 加一件护具 = 在这里加一条 + 在 `world-data.ITEMS` 加一条**引用它的**条目。
 * 忘了后者会被守卫抓住（"表里的护具必须在 ITEMS 里真实存在"）。
 */
export const ARMOR: ArmorDef[] = [
  {
    name: '夹棉护衣',
    def: 1,
    price: 30,
    desc: '粗布夹棉，胸背缝有密密针脚。能缓冲些许冲撞，仍须避开锋刃与重击。',
    from: '铁匠铺可买'
  },
  {
    name: '软甲',
    def: 1,
    price: 40,
    desc: '硝制兽皮缝成，护住胸背。能减轻擦伤与抓伤，受了重击仍会伤身。',
    from: '铁匠铺可买；山林细搜也可能翻出'
  },
  {
    name: '铁叶甲',
    def: 2,
    price: 110,
    desc: '铁片缀在皮底上，走动时轻响。甲片护住躯干，接缝与未覆盖处仍是薄弱之处。',
    from: '铁匠铺可买'
  },
  {
    /* ★ M7-04：入门护具 —— 第 11 级（入宗）的静态奖励，铁匠铺也可买。
       def 与铁叶甲同为 2：入门装备**不该强过中期目标**，它只是"穿上能往山里多走两步"。 */
    name: '青布道袍',
    def: 2,
    price: 70,
    desc: '厚青布缝制，肩背夹有衬层。能缓冲些许冲撞，布料终究不是铁甲。',
    from: '铁匠铺可买；入宗时由宗门发放'
  },
  {
    /* ★ C2-93 / D-286：法衣 —— 与护具同槽二选一：挡法术不挡刀（数值候选，C2-96 定稿） */
    name: '素纹法衣',
    def: 0,
    res: 3,
    price: 50,
    desc: '织进了避法的暗纹，挡不住刀，却能化去几分法术。',
    from: '本宗器房以贡献兑换（炼气二层起）'
  },
  { name: '青布道袍·下品', def: 3, price: 105, desc: '下品道袍。装备后防御+3，可逐级强化。', from: '炼气四层且外门后，本宗器房以210贡献兑换' },
  /* ★ C2-98：筑基 / 金丹护具 —— 数值的唯一来源仍在本表；兑换品 price 0（不零售） */
  { name: '云纹法袍', def: 5, res: 3, price: 220, desc: '袍面织着云纹，针脚里藏了避法符线。装备后防御+5、法抗+3；与护具同槽。', from: '本宗器房高阶兑换；苍岭兽穴守境台' },
  { name: '紫金法袍', def: 12, res: 7, price: 450, desc: '紫金线织就的法袍，水火不侵。装备后防御+12、法抗+7；与护具同槽。', from: '本宗器房高阶兑换（金丹一层起）' }
];

/** 名字 -> 减伤值。世界上没有的护具一律 0（不抛异常：静默退化比崩掉好） */
export const ARMOR_DEF: Record<string, number> = Object.fromEntries(
  ARMOR.map((a) => [a.name, a.def])
);

/** Keep both legacy lookup tables aligned when the host registers new content. */
export function registerArmor(defs:readonly ArmorDef[]):void {
  for(const def of defs){const old=ARMOR.find(a=>a.name===def.name);if(old&&JSON.stringify(old)!==JSON.stringify(def))throw new Error('armor collision: '+def.name);}
  for(const def of defs){if(!ARMOR.some(a=>a.name===def.name))ARMOR.push(def);ARMOR_DEF[def.name]=def.def;}
}

/** 某件护具的减伤值。非护具 / 不存在的名字返回 0 */
export function armorDefOf(name: string | null | undefined): number {
  if (!name) return 0;
  return ARMOR_DEF[name] ?? 0;
}

/** 某件护具的完整定义（查不到返回 null） */
export function armorOf(name: string | null | undefined): ArmorDef | null {
  if (!name) return null;
  return ARMOR.find((a) => a.name === name) ?? null;
}

/**
 * 玩家当前**已佩护具**提供的减伤。
 *
 * 判据只有一个：`p.equip.armor` 指着谁 —— 与 `store.atkOf` 对武器的口径完全对称
 * （T-016 的 P0 修正：只算已装备槽，绝不累加背包）。
 * 存量玩家可能没有 `equip` 字段，兜底为 0。
 */
export function wornArmorDef(p: Player, item?: ItemDef): number {
  // Content-defined armor uses the same ItemDef value as its tooltip. Legacy entries retain the table fallback.
  if (item?.key === p.equip?.armor && item?.slot === 'armor' && typeof item.def === 'number' && Number.isFinite(item.def) && item.def >= 0) return item.def;
  return armorDefOf(p.equip?.armor);
}
