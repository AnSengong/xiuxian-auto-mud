/**
 * C2-80 秘境 · 类型（D-M3P-01）。三层数据：
 *
 *   Brief（简报：人或 AI 写的少量信息）→ RealmDef（生成后的完整定义）→ RealmRun（一次进入，事先掷定）
 *
 * 规则代码只认 RealmDef / RealmRun；加一处秘境只写 Brief（见 docs/chapter2/SECRET-REALMS.md §四）。
 */
import type { Element } from '../battle/types.ts';
import type { EnemyStyle } from '../data/enemy-battle.ts';
import type { EnemyDef, EnemyTier } from '../data/enemy-tiers.ts';
import type { MaterialUse } from '../data/ch2-materials.ts';
import type { ItemDef } from '../types.ts';

/* ================= 简报（输入） ================= */

export interface RealmEnemyBrief {
  name: string;
  styles: EnemyStyle[];
  element: Element;
  grindMove?: 'venom' | 'mist';
  /** 胜后掉落（物品名；须是已有物品或本简报 materials 里的一项） */
  drop?: string | null;
  defBonus?: number;
  resBonus?: number;
  fleeMalus?: number;
}

export interface RealmMaterialBrief {
  name: string;
  use: MaterialUse;
  /** 下品灵石整数（D-270） */
  price: number;
  desc: string;
}

export interface RealmLootBrief {
  /** 采集点出的东西 */
  gather: string[];
  /** 宝箱出的东西 */
  chest: string[];
  /** 炼气层数达到 minRealm 的人，宝箱有 chance 的几率额外得到它（筑基线索之类） */
  rare?: { item: string; minRealm: number; chance: number };
}

/** 开放规则：常驻 / 周期（每 everyDays 个世界日开 openDays 天）/ 事件（钩子名，由别的模块登记判据） */
export type RealmOpen =
  | { kind: 'always' }
  | { kind: 'periodic'; everyDays: number; openDays: number }
  | { kind: 'event'; hook: string };

/** 文案池（占位：{realm} 秘境名 · {foe} 对手 · {item} 物品）。缺的类目用 text-library 的通用仙侠池补 */
export interface RealmTextPools {
  enter: string[];
  gather: string[];
  chest: string[];
  spring: string[];
  guardian: string[];
  elite: string[];
  boss: string[];
  clear: string[];
  defeat: string[];
  leave: string[];
}

/** ★ C2-89 一道题（答案是 options 的下标；入境时选项会洗牌，answer 随之换算） */
export interface RiddleDef {
  q: string;
  options: string[];
  answer: number;
}

export interface RealmBrief {
  key: string;
  name: string;
  /** 入口地点 id（该地点的 realmEntry 须指向本 key）。与 entryDepartment 二选一 */
  entryLoc?: string;
  /** 入口 = 玩家**本宗**的某个职责地点（如后山 backhill；按 sectId 配置查，铁律 9）。与 entryLoc 二选一 */
  entryDepartment?: string;
  /** 炼气层数 [下限, 上限]；下限拦人，上限只决定敌人等级 */
  levels: [number, number];
  /** 区域危险度 1~5 */
  danger: number;
  lore: string;
  enemies: { normal: RealmEnemyBrief[]; elite: RealmEnemyBrief; boss: RealmEnemyBrief };
  materials?: RealmMaterialBrief[];
  loot: RealmLootBrief;
  /** 节点数区间（缺省 [4, 6]，硬上下限 [4, 8]） */
  nodes?: [number, number];
  /** 每世界日可进入次数（缺省 2） */
  daily?: number;
  open?: RealmOpen;
  text?: Partial<RealmTextPools>;
  /** ★ C2-89：本秘境解谜节点答对时给的筑基线索（须是本简报 materials 里 use = 'clue' 的一样；只给线索不给功法） */
  clue?: string;
  /** ★ C2-89：简报自带的题（人或 AI 写；与通用题库合并，过 riddleProblems 自检） */
  riddles?: RiddleDef[];
}

/* ================= 定义（生成结果） ================= */

export interface RealmDef {
  key: string;
  name: string;
  entryLoc?: string;
  entryDepartment?: string;
  levels: [number, number];
  danger: number;
  lore: string;
  enemies: { normal: EnemyDef[]; elite: EnemyDef; boss: EnemyDef };
  /** 本秘境新增的物品（材料）——启动时并入 ITEMS */
  items: Record<string, ItemDef>;
  materialUse: Record<string, MaterialUse>;
  loot: RealmLootBrief;
  nodes: [number, number];
  daily: number;
  open: RealmOpen;
  text: RealmTextPools;
  /** ★ C2-89：筑基线索（可无）与本秘境的题库（通用 + 灵物辨识 + 简报自带，生成时拼好） */
  clue?: string;
  riddles: RiddleDef[];
}

/* ================= 一次进入（存档：player.flags.secretRealm） ================= */

export type RealmNodeKind = 'gather' | 'chest' | 'spring' | 'guardian' | 'riddle';

export interface RealmLoot { item: string; n: number }

export interface RealmNode {
  kind: RealmNodeKind;
  /** 守护兽才有 */
  tier?: EnemyTier;
  enemyKey?: string;
  /** 掷定的收获（守护兽 = 胜后才得） */
  loot: RealmLoot[];
  stones: number;
  /** 灵泉回复比例（0~1） */
  heal?: number;
  /** ★ C2-89 解谜节点：掷定的题（选项已洗牌、answer 已换算；答案只在服务端，视图不下发） */
  riddle?: RiddleDef;
  /** 掷定的叙述（已替换占位） */
  text: string;
}

export interface RealmRun {
  v: 1;
  id: string;
  realm: string;
  /** 入境的世界日 */
  day: number;
  /** 下一个要处理的节点下标 */
  at: number;
  nodes: RealmNode[];
  /** 本次已得（展示与离开时的回执；物品已在当场入背包） */
  got: RealmLoot[];
  stones: number;
}

export interface SecretRealmFlags {
  run?: RealmRun;
  /** 每世界日的进入次数（按秘境） */
  daily?: { day: number; runs: Record<string, number> };
  /** ★ C2-85：已交付的「秘境采集」差事（按宗门 + 勤务周期记，与宗门日常分开计数） */
  order?: { sect: string; period: number };
}

/* ================= C2-85 / C2-84 宗门接线的配置 ================= */

/** 一份「秘境采集」差事（data/secret-realms.REALM_ORDERS 的一行） */
export interface RealmOrderDef {
  key: string;
  item: string;
  n: number;
  minRealm: number;
  contribution: number;
  stones: number;
  /** 酬谢里的秘境令枚数（秘境令的任务来源） */
  tokens: number;
}

/** 丹房「以材换丹」配方：用秘境材料代替贡献，仍走 C2-36 同一份限购账 */
export interface PillRecipeDef {
  pill: string;
  materials: ReadonlyArray<readonly [string, number]>;
}

export type { EnemyTier };
