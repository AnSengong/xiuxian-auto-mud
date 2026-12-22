/**
 * ★★ **C2-52c：私人委托「形态」的标准化登记表**（一处登记，处处生效）。
 *
 * AnSen 2026-10-08：「做好标准化的模板，方便后期调整和新增。」—— 本文件就是那句话的落点。
 *
 * ## 加一种新形态要动的地方（**四处一起改，少一处就是"半接线的族"**）
 *
 * | 处 | 位置 | 干什么 |
 * |---|---|---|
 * | ① **本表** | `data/quest-forms.ts` | 加一行：objective / 能力 id / 步骤池 / 组合策略 / 回退文本池 / 一句话说明 |
 * | ② 类型 | `shared/quest-combination.ts` 的 `QuestFamily` · `domain/types.ts` 的存档联合 · `data/task-interaction-contracts.ts` | 让新族在**编译期**可达（少一处就落不了档） |
 * | ③ canonical builder | `data/npc-commission-recipes.ts` | 照既有的四个 builder 的样子写一个（校验器**逐字段对齐**它，所以它是"配方长什么样"的唯一真相） |
 * | ④ 发布者绑定 + 文本 | `data/npc-task-samples.ts`（模板 + profile）· 该形态自己的文本池/物品池 | 一个 NPC 每种 objective 只能挂**一个**模板（`validateNpcTaskProfiles` 会拒重） |
 *
 * ## 白名单与映射**由本表派生**
 *
 * `task-interaction.ts` 的 `COMBINATION_FAMILIES`（family 闭集 + family→objective 映射）**就是本表**——
 * 它不再单独维护，于是"加了族却忘了白名单"这种漂移在结构上写不出来。
 *
 * ⚠️ **本文件是 data 叶子**：不 import 任何领域实现（只 import 类型），所以谁都能安全地 import 它。
 * ⚠️ `sect_daily` **不在**本表里：它不走模板绑定那条线（宗门日常有自己的面板与账）。
 */

/** 私人委托形态的登记行（字段就是本表的"标准化槽位"） */
export interface PrivateQuestForm {
  /** 该族**唯一**的 objective（与 `task-interaction` 的 objective 闭集同一口径） */
  objective: 'talk' | 'go' | 'defeat' | 'get';
  /** 能力 id —— 配方行的 `capabilityId` 必须与它逐字一致 */
  capabilityId: string;
  /** 步骤池 id —— 配方行的 `stepPoolId` 与 `fallbackTextPoolId` 用它（文本池表另在配方数据文件里） */
  stepPoolId: string;
  /** 组合策略 id（同族只此一种；新形态要新策略就得先想清楚"几步、什么顺序"） */
  compositionPolicyId: string;
  /** 一句话：**玩家实际在做什么**（台账 / 文档 / 后来的人读这一行就够） */
  what: string;
}

/**
 * 私人委托的全部形态。
 *
 * 现有五族（按落地先后）：
 *   · `npc_commission` 寻人回话：找目标交谈 → 回报（14 行配方 × 7 个措辞池）
 *   · `field_inquiry`  短程调查：到某处细搜 → 回报
 *   · `field_hunt`     野外除害：**本人击杀该种野外怪** → 回报（判据是批内 `killEnemyKey`，不挂事件实例）
 *   · `item_delivery`  送物：把托付物**交到**目标手里 → 回报（交付即扣除）
 *   · `item_fetch`     取物：从目标手里**取来** → 回来交给发布者（送达即扣除；`item_delivery` 的镜像）
 */
export const PRIVATE_QUEST_FORMS = {
  npc_commission: {
    objective: 'talk', capabilityId: 'npc_talk_return_v1',
    stepPoolId: 'npc_commission:talk_return', compositionPolicyId: 'npc_talk_then_return_v1',
    what: '找目标交谈 → 回来回报'
  },
  field_inquiry: {
    objective: 'go', capabilityId: 'field_search_return_v1',
    stepPoolId: 'field_inquiry:search_return', compositionPolicyId: 'field_search_then_return_v1',
    what: '到某处细搜 → 回来回报'
  },
  field_hunt: {
    objective: 'defeat', capabilityId: 'field_hunt_v1',
    stepPoolId: 'field_hunt:kill_return', compositionPolicyId: 'field_hunt_kill_then_return_v1',
    what: '本人击杀该种野外怪 → 回来回报（不挂世界事件实例）'
  },
  item_delivery: {
    objective: 'talk', capabilityId: 'item_handover_v1',
    stepPoolId: 'item_delivery:handover_return', compositionPolicyId: 'item_delivery_then_return_v1',
    what: '把托付物交到指定人手里 → 回来回报（交付即扣除；托付物由配方行绑定，accept 时发布者当场交给你）'
  },
  item_fetch: {
    objective: 'talk', capabilityId: 'item_handover_v1',
    stepPoolId: 'item_fetch:take_return', compositionPolicyId: 'item_fetch_then_return_v1',
    what: '到指定人处取来一样东西 → 回来交给发布者（回来那一步送达即扣除；与送物同一能力、方向相反）'
  },
  escort_meet: {
    objective: 'go', capabilityId: 'escort_meet_v1',
    stepPoolId: 'escort_meet:rendezvous_return', compositionPolicyId: 'escort_meet_then_return_v1',
    what: '约在某处会合（**各自过去、到了就算**）→ 回来回报；⚠️ 真"跟随护送"不做（要新增 NPC 同行语义：移动意图 / 途中遇敌 / 途中失败）'
  }
} as const satisfies Record<string, PrivateQuestForm>;

/** 私人委托的族名（= 本表的键） */
export type PrivateQuestFamily = keyof typeof PRIVATE_QUEST_FORMS;

/**
 * **family → objective**：`task-interaction.ts` 的 `COMBINATION_FAMILIES` 直接用它 ——
 * 于是一张表同时管住了"template 的族名合法"与"该族的 objective 必须是什么"。
 */
export function combinationObjectiveOf(family: string): PrivateQuestForm['objective'] | undefined {
  return (PRIVATE_QUEST_FORMS as Record<string, PrivateQuestForm>)[family]?.objective;
}

/** family 闭集（守卫与解析用；顺序稳定 = 本表的键序） */
export const PRIVATE_QUEST_FAMILIES: readonly string[] = Object.keys(PRIVATE_QUEST_FORMS);
