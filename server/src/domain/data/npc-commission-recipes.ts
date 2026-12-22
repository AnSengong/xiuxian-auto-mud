import type { QuestRecipeV1 } from '../../shared/quest-combination.ts';
import { sectErrandItemOfRecipe } from './sect-errands.ts';

/** Closed prose pools describe the same rule-owned talk/return facts. */
export const NPC_COMMISSION_TEXT_POOLS = Object.freeze({
  'npc_commission:talk_return': Object.freeze({ title: '寻人回话', premisePrefix: '请', targetPrefix: '', returnPrefix: '' }),
  'npc_commission:courtesy': Object.freeze({ title: '寻人回话·当面问候', premisePrefix: '若得闲，请', targetPrefix: '劳烦你，', returnPrefix: '交谈后，' }),
  'npc_commission:news': Object.freeze({ title: '寻人回话·问声近况', premisePrefix: '劳烦你，', targetPrefix: '先', returnPrefix: '随后，' }),
  'npc_commission:reply': Object.freeze({ title: '寻人回话·带个回音', premisePrefix: '方便时，请', targetPrefix: '方便时，', returnPrefix: '办妥后，' }),
  /*
   * ★ C2-52b（AnSen 2026-10-08「委托三档扩池」）：以下三池是**同一能力**（`npc_talk_return_v1`：
   * 找目标交谈 → 回来回报）的另外三种语域 —— 口信 / 问安 / 旧交。
   *
   * ⚠️ 两处边界，写在这里免得下一个人误加：
   *   ① **只能加"说话"语义**：交付物品 / 护送 / 除害是**新能力**（新的动作语义 + 存档 + 测试），
   *      不在"加一行配置"的范围内 —— 文案与规则必须一致，不许写着"把东西交给他"而规则只记一次交谈。
   *   ② **不在配置里重复分档**：境界/关系分档由引擎既有判据承担（`opportunity:relation_band` /
   *      `opportunity:knowledge_changed` 决定什么时候有需求，`powerBandOf → powerCap` 决定奖励封顶）。
   */
  'npc_commission:word': Object.freeze({ title: '寻人回话·捎个口信', premisePrefix: '顺路的话，请', targetPrefix: '先把话带到，', returnPrefix: '话带到之后，' }),
  'npc_commission:regards': Object.freeze({ title: '寻人回话·代为问安', premisePrefix: '替我，', targetPrefix: '见了面先问个安，', returnPrefix: '问过安之后，' }),
  'npc_commission:oldfriend': Object.freeze({ title: '寻人回话·旧交近况', premisePrefix: '既是旧交，请', targetPrefix: '见了面，', returnPrefix: '叙过旧之后，' })
});
export type NpcCommissionTextPoolId = keyof typeof NPC_COMMISSION_TEXT_POOLS;
export function fieldInquiryRecipe(id: string, opportunity: 'world_threshold' | 'faction_changed', revision = 1): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId: id, revision, family: 'field_inquiry', capabilityId: 'field_search_return_v1',
    bindingProfileId: 'sidequest_issuers', eligibilityPolicyId: `opportunity:${opportunity}`,
    stepPoolId: 'field_inquiry:search_return', compositionPolicyId: 'field_search_then_return_v1',
    rewardPolicyId: `opportunity:${opportunity}`, quotaPolicyId: 'sidequest_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: 'field_inquiry:search_return' };
}

/**
 * ★ **C2-52c：野外除害**（`field_hunt`）。
 *
 * 与 `fieldInquiryRecipe` 同形，两处不同：
 *   ① objective 是 **`defeat`** —— 交给玩家的那一步是"打掉某一种怪"；
 *   ② **不 incidentBound** —— 完成判定按「**本人击杀该种怪**」认（`quest-judges.killEnemyKey`，
 *      批内 `beastKey`、客户端伪造不了），**不走世界事件那条**（AnSen 2026-10-08）。
 *
 * 目标只取**野外怪**（`sidequest-context.SIDEQUEST_ENEMY_KEYS` 六种）—— 试炼石傀（`locs: []`）与
 * 秘境守关 / 压封印（非致死战斗，本就不产击杀事实）不在其中。由头复用既有机会（那一带不太平）。
 */
export function fieldHuntRecipe(id: string, opportunity: 'world_threshold' | 'faction_changed', revision = 1): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId: id, revision, family: 'field_hunt', capabilityId: 'field_hunt_v1',
    bindingProfileId: 'sidequest_issuers', eligibilityPolicyId: `opportunity:${opportunity}`,
    stepPoolId: 'field_hunt:kill_return', compositionPolicyId: 'field_hunt_kill_then_return_v1',
    rewardPolicyId: `opportunity:${opportunity}`, quotaPolicyId: 'sidequest_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: 'field_hunt:kill_return' };
}

/** AIQ-07: references existing rule opportunity/reward policies, never arbitrary scripts or amounts. */
export function npcCommissionRecipe(id: string, opportunity: 'relation_band' | 'knowledge_changed', revision = 1,
  textPool: NpcCommissionTextPoolId = 'npc_commission:talk_return'): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId: id, revision, family: 'npc_commission', capabilityId: 'npc_talk_return_v1',
    bindingProfileId: 'sidequest_issuers', eligibilityPolicyId: `opportunity:${opportunity}`,
    stepPoolId: 'npc_commission:talk_return', compositionPolicyId: 'npc_talk_then_return_v1',
    rewardPolicyId: `opportunity:${opportunity}`, quotaPolicyId: 'sidequest_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: textPool };
}

export const NPC_COMMISSION_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(npcCommissionRecipe('npc_relation_return', 'relation_band')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_return', 'knowledge_changed')),
  Object.freeze(npcCommissionRecipe('npc_relation_courtesy', 'relation_band', 1, 'npc_commission:courtesy')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_courtesy', 'knowledge_changed', 1, 'npc_commission:courtesy')),
  Object.freeze(npcCommissionRecipe('npc_relation_news', 'relation_band', 1, 'npc_commission:news')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_news', 'knowledge_changed', 1, 'npc_commission:news')),
  Object.freeze(npcCommissionRecipe('npc_relation_reply', 'relation_band', 1, 'npc_commission:reply')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_reply', 'knowledge_changed', 1, 'npc_commission:reply')),
  /* ★ C2-52b：三个新语域池 × 两类机会（口径见上面 `NPC_COMMISSION_TEXT_POOLS` 的注释） */
  Object.freeze(npcCommissionRecipe('npc_relation_word', 'relation_band', 1, 'npc_commission:word')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_word', 'knowledge_changed', 1, 'npc_commission:word')),
  Object.freeze(npcCommissionRecipe('npc_relation_regards', 'relation_band', 1, 'npc_commission:regards')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_regards', 'knowledge_changed', 1, 'npc_commission:regards')),
  Object.freeze(npcCommissionRecipe('npc_relation_oldfriend', 'relation_band', 1, 'npc_commission:oldfriend')),
  Object.freeze(npcCommissionRecipe('npc_knowledge_oldfriend', 'knowledge_changed', 1, 'npc_commission:oldfriend'))
];
export const FIELD_INQUIRY_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(fieldInquiryRecipe('field_world_search', 'world_threshold')),
  Object.freeze(fieldInquiryRecipe('field_faction_search', 'faction_changed'))
];
/* ============================================================================
 * ★ C2-52c：**托付物池**（送物 / 取物共用）+ 两族的 canonical builder
 * ========================================================================== */

/**
 * 一行 = 一样**已经在 `ITEMS` 里**的物品 + 它的三段措辞（标题 / 交付前 / 交付后）。
 *
 * 加一样只需加一行；「物品真的存在」由定向套件逐键断言（本文件是 data 叶子，不 import 世界表 ——
 * 与 `explore-tables` 同一条值环纪律）。
 */
export interface HandoverItemPool {
  /** 物品名（必须与 `ITEMS` 的**名字**一致） */
  item: string;
  title: string;
  premisePrefix: string;
  targetPrefix: string;
  returnPrefix: string;
}

/** 池名用**裸名**，配方行里再前缀族名（`item_delivery:parcel_material`）—— 照 `sect_daily:<key>` 的做法 */
export const HANDOVER_ITEM_POOLS = Object.freeze({
  parcel_material: Object.freeze({
    item: '灵矿砂', title: '捎个包裹',
    premisePrefix: '有劳，请', targetPrefix: '把这个交给他，', returnPrefix: '交了之后，'
  }),
  token_note: Object.freeze({
    item: '干粮', title: '取件回话',
    premisePrefix: '劳烦你，', targetPrefix: '见了面向他取，', returnPrefix: '取到之后，'
  })
});
export type HandoverItemPoolId = keyof typeof HANDOVER_ITEM_POOLS;

/**
 * **送物 / 取物**（同一个能力的两个方向）。
 *
 * 为什么 objective 是 `talk`：玩家真正做的那一步就是「与人交接」—— 物品条件由**族的 stage 判据**
 * 管（`quest-proposal.markCommissionProgress`），**不新增 objective 种类**（闭集仍是那六个）。
 * `item_delivery`：accept 时发布者把托付物交给你 → 到目标处**交付即扣除** → 回来回报。
 * `item_fetch`（镜像）：到目标处**取来** → 回来**交给发布者**（回来那一步扣除）。
 */
export function itemHandoverRecipe(
  id: string, family: 'item_delivery' | 'item_fetch',
  opportunity: 'relation_band' | 'knowledge_changed', pool: HandoverItemPoolId, revision = 1
): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId: id, revision, family, capabilityId: 'item_handover_v1',
    bindingProfileId: 'sidequest_issuers', eligibilityPolicyId: `opportunity:${opportunity}`,
    stepPoolId: `${family}:${pool}`,
    compositionPolicyId: family === 'item_delivery' ? 'item_delivery_then_return_v1' : 'item_fetch_then_return_v1',
    rewardPolicyId: `opportunity:${opportunity}`, quotaPolicyId: 'sidequest_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: `${family}:${pool}` };
}

/**
 * **按存档里的 `recipeId` 找回那件托付物**（规则层用：判"手里有没有它"、交付时扣除哪一件）。
 *
 * 纯数据查表（不做校验 —— 校验在 `game/npc-commission.ts`，方向只有 game → domain）；
 * 找不到 ⇒ `undefined` ⇒ 调用方按"这一族的判据不成立"处理（宁可不推进，也不猜一件物品）。
 */
export function handoverItemOfRecipe(recipeId: string, raw: readonly QuestRecipeV1[] = PRIVATE_QUEST_RECIPES): string | undefined {
  /* ★ AIQ-13：宗门差事的送物 / 取物把托付物码写在配方 ID 里（`sect_errand_deliver_bell`），不在上面的私人配方表里 */
  const errandItem = sectErrandItemOfRecipe(recipeId);
  if (errandItem) return errandItem;
  const row = raw.find((r) => r.recipeId === recipeId && (r.family === 'item_delivery' || r.family === 'item_fetch'));
  if (!row) return undefined;
  const bare = row.stepPoolId.slice(row.stepPoolId.indexOf(':') + 1);
  return (HANDOVER_ITEM_POOLS as Record<string, HandoverItemPool>)[bare]?.item;
}

/** 送物：两类由头各一行（托付物 = 包裹那一池） */
export const ITEM_DELIVERY_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(itemHandoverRecipe('item_delivery_relation_parcel', 'item_delivery', 'relation_band', 'parcel_material')),
  Object.freeze(itemHandoverRecipe('item_delivery_knowledge_parcel', 'item_delivery', 'knowledge_changed', 'parcel_material'))
];
/** 取物：`item_delivery` 的镜像（回来那一步交给发布者） */
export const ITEM_FETCH_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(itemHandoverRecipe('item_fetch_relation_token', 'item_fetch', 'relation_band', 'token_note')),
  Object.freeze(itemHandoverRecipe('item_fetch_knowledge_token', 'item_fetch', 'knowledge_changed', 'token_note'))
];

/**
 * ★ **C2-52c：护送（会合弱化版）**。
 *
 * 玩家做的那一步是**到达**约定地点（objective `go` —— 与短程调查同型，但**不要求那处有可搜表**：
 * 会合地点只需是个真实、可达的地点）；到点即第一步完成，回来回报收尾。
 * ⚠️ **不做真"跟随"**：NPC 同行要新增移动意图 / 途中遇敌 / 途中失败，那是大改，须单独立口径。
 * 本族的口径就是"**约好地方、各自过去、到了就算**"。
 */
export function escortMeetRecipe(id: string, opportunity: 'world_threshold' | 'faction_changed', revision = 1): QuestRecipeV1 {
  return { schemaVersion: 1, recipeId: id, revision, family: 'escort_meet', capabilityId: 'escort_meet_v1',
    bindingProfileId: 'sidequest_issuers', eligibilityPolicyId: `opportunity:${opportunity}`,
    stepPoolId: 'escort_meet:rendezvous_return', compositionPolicyId: 'escort_meet_then_return_v1',
    rewardPolicyId: `opportunity:${opportunity}`, quotaPolicyId: 'sidequest_existing',
    expiryPolicyId: 'candidate_60s', fallbackTextPoolId: 'escort_meet:rendezvous_return' };
}

/** 护送：两类由头各一行（由头复用"那一带不太平 / 势力有变"，与调查、除害同一套机会） */
export const ESCORT_MEET_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(escortMeetRecipe('escort_meet_threshold', 'world_threshold')),
  Object.freeze(escortMeetRecipe('escort_meet_faction', 'faction_changed'))
];

export const FIELD_HUNT_RECIPES: readonly QuestRecipeV1[] = [
  Object.freeze(fieldHuntRecipe('field_hunt_wild', 'world_threshold')),
  Object.freeze(fieldHuntRecipe('field_hunt_faction', 'faction_changed'))
];
export const PRIVATE_QUEST_RECIPES: readonly QuestRecipeV1[] = [
  ...NPC_COMMISSION_RECIPES, ...FIELD_INQUIRY_RECIPES, ...FIELD_HUNT_RECIPES,
  ...ITEM_DELIVERY_RECIPES, ...ITEM_FETCH_RECIPES, ...ESCORT_MEET_RECIPES
];
