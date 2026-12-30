/**
 * 插件 12：实体缺料悬赏与带料定制配方（npc_craft_service）
 *
 * 将 `entity_ledger` 的库存/伤势/财力与真实玩法闭环相连：
 * 1. **缺料悬赏**：当坐商/匠师库存偏低（`shopStock < 60`）、自身带伤（`injury >= 1`）或商路紧缺时，
 *    自动挂出真实可交付的收料悬赏单（全服同时至多 4 单，每单 4 世界日有效期）；
 * 2. **带料定制配方**：按 NPC 职业（药师炼丹 / 铁匠锻器 / 道士制符）提供确定性配方表，
 *    全部原料与成品均取自 `world-data.ts` 的权威 `ITEMS`，绝不凭空造物。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { ITEMS, LOCATIONS } from '../../world-data.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { draw } from '../../lod.ts';
import { npcEntityOf } from './entity-ledger.ts';
import { ensureStage2State, stage2StateOf, touchStage2State } from '../stage2-store.ts';
import type { LivingNpcPlugin, NpcCraftBounty } from '../contracts.ts';

export const MAX_OPEN_CRAFT_BOUNTIES = 4;
export const BOUNTY_DURATION_DAYS = 4;

export interface CraftMaterialReq {
  readonly item: string;
  readonly count: number;
}

export interface CraftRecipeSpec {
  readonly id: string;
  readonly specialty: 'alchemy' | 'forge' | 'talisman';
  readonly title: string;
  readonly outputItem: string;
  readonly outputCount: number;
  readonly materials: readonly CraftMaterialReq[];
  readonly baseFee: number;
  readonly minRelation: number;
  readonly desc: string;
}

export const CRAFT_RECIPES: readonly CraftRecipeSpec[] = Object.freeze([
  // 药师炼丹
  {
    id: 'alch_healing_pill',
    specialty: 'alchemy',
    title: '代炼 · 疗伤丹',
    outputItem: '疗伤丹',
    outputCount: 1,
    materials: [{ item: '灵芝草', count: 2 }],
    baseFee: 10,
    minRelation: 0,
    desc: '以两株灵芝草文火收丹，比直接购丹实惠。'
  },
  {
    id: 'alch_jinchuang',
    specialty: 'alchemy',
    title: '代炼 · 金疮散',
    outputItem: '金疮散',
    outputCount: 1,
    materials: [{ item: '灵芝草', count: 2 }, { item: '蛇胆', count: 1 }],
    baseFee: 16,
    minRelation: 2,
    desc: '配入蛇胆拔毒生肌，疗伤颇效。'
  },
  {
    id: 'alch_huichun',
    specialty: 'alchemy',
    title: '代炼 · 回春丹',
    outputItem: '回春丹',
    outputCount: 1,
    materials: [{ item: '青芝', count: 1 }, { item: '血参', count: 1 }],
    baseFee: 28,
    minRelation: 4,
    desc: '须熟客方肯开炉精炼的上佳回春妙丹。'
  },
  // 铁匠锻器
  {
    id: 'forge_fine_sword',
    specialty: 'forge',
    title: '带料锻造 · 优质铁剑',
    outputItem: '优质铁剑',
    outputCount: 1,
    materials: [{ item: '玄铁矿', count: 2 }],
    baseFee: 20,
    minRelation: 0,
    desc: '两块玄铁矿百锻成锋，趁手耐战。'
  },
  {
    id: 'forge_soft_armor',
    specialty: 'forge',
    title: '带料缝锻 · 软甲',
    outputItem: '软甲',
    outputCount: 1,
    materials: [{ item: '兽皮', count: 2 }, { item: '玄铁矿', count: 1 }],
    baseFee: 15,
    minRelation: 0,
    desc: '以兽皮衬玄铁片，轻便护心。'
  },
  {
    id: 'forge_iron_mail',
    specialty: 'forge',
    title: '带料精锻 · 铁叶甲',
    outputItem: '铁叶甲',
    outputCount: 1,
    materials: [{ item: '玄铁矿', count: 3 }, { item: '兽骨', count: 1 }],
    baseFee: 40,
    minRelation: 4,
    desc: '精铁叠叶护甲，须相熟匠师耗工精打。'
  },
  // 道士 / 符阵师制符
  {
    id: 'tali_fire',
    specialty: 'talisman',
    title: '代画 · 火符',
    outputItem: '火符',
    outputCount: 1,
    materials: [{ item: '鹰羽', count: 2 }],
    baseFee: 8,
    minRelation: 0,
    desc: '以鹰羽为笔引火灵落纸，临敌可发。'
  },
  {
    id: 'tali_guard',
    specialty: 'talisman',
    title: '代画 · 护身符',
    outputItem: '护身符',
    outputCount: 1,
    materials: [{ item: '灵矿砂', count: 1 }, { item: '兽骨', count: 1 }],
    baseFee: 12,
    minRelation: 2,
    desc: '借矿砂灵气刻护身微阵，能挡一击。'
  },
  {
    id: 'tali_bind',
    specialty: 'talisman',
    title: '代画 · 定身符',
    outputItem: '定身符',
    outputCount: 1,
    materials: [{ item: '青芝', count: 1 }, { item: '灵矿砂', count: 1 }],
    baseFee: 18,
    minRelation: 4,
    desc: '熟识道长方肯耗神绘就的束敌符箓。'
  }
]);

const BOUNTY_CATALOG: ReadonlyArray<{
  npcId: string;
  items: readonly { item: string; count: number; reason: string }[];
}> = [
  {
    npcId: 'chenyaoshi',
    items: [
      { item: '灵芝草', count: 2, reason: '药柜草料见底，急需新采灵芝草补炉' },
      { item: '蛇胆', count: 1, reason: '近日调配解毒金疮散缺一味鲜蛇胆' },
      { item: '雾隐草', count: 1, reason: '药铺欲试新方，正悬赏寻一株雾隐草' }
    ]
  },
  {
    npcId: 'zhaotieshan',
    items: [
      { item: '玄铁矿', count: 2, reason: '铁铺好铁告急，急收两块玄铁矿开炉' },
      { item: '兽皮', count: 2, reason: '赶制软甲衬里，缺两张结实兽皮' },
      { item: '灵矿砂', count: 1, reason: '淬锋试刃缺一包灵矿砂，愿出厚价' }
    ]
  },
  {
    npcId: 'wangzhanggui',
    items: [
      { item: '干粮', count: 3, reason: '往来客商渐多，后厨急补几份耐放干粮' },
      { item: '兽皮', count: 1, reason: '酒肆收一张完好兽皮抵过冬皮货' }
    ]
  },
  {
    npcId: 'xuanqingzi',
    items: [
      { item: '鹰羽', count: 2, reason: '近日画符缺顺手翎羽，寻两根完好鹰羽' },
      { item: '兽骨', count: 1, reason: '推演旧阵缺一块老兽骨刻铭' }
    ]
  }
];

export function craftSpecialtyOf(npcId: string, occText: string): CraftRecipeSpec['specialty'] | null {
  if (npcId === 'chenyaoshi' || /药师|丹师|医|药/.test(occText)) return 'alchemy';
  if (npcId === 'zhaotieshan' || /铁匠|器师|锻|匠/.test(occText)) return 'forge';
  if (npcId === 'xuanqingzi' || /道士|符师|阵师|道长/.test(occText)) return 'talisman';
  return null;
}

export function craftRecipesForNpc(world: WorldState, npcId: string): CraftRecipeSpec[] {
  const def = npcDefOf(world, npcId);
  if (!def || !isNpcAliveAt(world, npcId)) return [];
  const spec = craftSpecialtyOf(npcId, `${def.name} ${def.currentOccupation} ${def.occupation0} ${def.desc ?? ''}`);
  if (!spec) return [];
  return CRAFT_RECIPES.filter(r => r.specialty === spec && r.outputItem in ITEMS);
}

export function openBountiesOf(world: WorldState, filter?: { npcId?: string; loc?: string }): NpcCraftBounty[] {
  const list = stage2StateOf(world).bounties;
  return list.filter(b =>
    b.status === 'open'
    && (!filter?.npcId || b.npcId === filter.npcId)
    && (!filter?.loc || b.loc === filter.loc)
  );
}

/** 确定性为一名 NPC 挂出一单缺料悬赏（若无开放单且总数未满）。 */
export function postCraftBountyForNpc(
  world: WorldState,
  npcId: string,
  events?: GameEvent[]
): NpcCraftBounty | null {
  if (!isNpcAliveAt(world, npcId)) return null;
  const st = stage2StateOf(world);
  if (st.bounties.filter(b => b.status === 'open').length >= MAX_OPEN_CRAFT_BOUNTIES) return null;
  if (st.bounties.some(b => b.status === 'open' && b.npcId === npcId)) return null;

  const entry = BOUNTY_CATALOG.find(c => c.npcId === npcId);
  if (!entry) return null;
  const validItems = entry.items.filter(it => it.item in ITEMS);
  if (!validItems.length) return null;

  const pickIdx = Math.floor(draw(world, 'world-event', npcId, world.day, 'craft-bounty-pick') * validItems.length);
  const picked = validItems[Math.min(validItems.length - 1, pickIdx)]!;
  const unitPrice = Math.max(5, Number(ITEMS[picked.item]?.price ?? 10));
  const rewardStones = Math.max(12, Math.round(unitPrice * picked.count * 1.45));
  const loc = world.npc[npcId]!.loc;
  const def = npcDefOf(world, npcId);
  if (!def || !LOCATIONS[loc]) return null;

  const bounty: NpcCraftBounty = {
    id: `bty_${world.day}_${npcId}`,
    npcId,
    loc,
    itemName: picked.item,
    count: picked.count,
    rewardStones,
    reason: picked.reason,
    status: 'open',
    createdDay: world.day,
    expiresDay: world.day + BOUNTY_DURATION_DAYS
  };
  const mut = ensureStage2State(world);
  if (mut.bounties.some(b => b.id === bounty.id)) return null;
  mut.bounties.push(bounty);
  touchStage2State(world);

  if (events) {
    events.push({
      t: 'sys',
      text: `${def.name}在${LOCATIONS[loc]!.name}挂出收料悬赏：急求「${bounty.itemName}」×${bounty.count}（酬劳 ${bounty.rewardStones} 灵石）。`,
      loc,
      audience: 'scene',
      npcId,
      knowledgeSource: 'world_daily'
    });
  }
  return bounty;
}

export const npcCraftServicePlugin: LivingNpcPlugin = {
  id: 'npc_craft_service',
  label: '实体缺料悬赏与带料定制',
  order: 45,
  description: '依实体库存与伤势自动发布缺料悬赏，并提供药师/铁匠/道士带料定制配方',

  onWorldDay({ world, events, day }) {
    // 1) 清理过期悬赏
    const existing = world.livingNpcStage2?.bounties;
    if (existing?.length) {
      let dirty = false;
      for (const b of existing) {
        if (b.status === 'open' && day > b.expiresDay) {
          b.status = 'expired';
          dirty = true;
        }
      }
      if (dirty) touchStage2State(world);
    }

    // 2) 库存偏低、带伤、商路紧张或当前全服悬赏不足 2 单时自动补充悬赏
    for (const entry of BOUNTY_CATALOG) {
      if (openBountiesOf(world).length >= MAX_OPEN_CRAFT_BOUNTIES) break;
      if (!isNpcAliveAt(world, entry.npcId)) continue;
      if (openBountiesOf(world, { npcId: entry.npcId }).length > 0) continue;

      const entity = npcEntityOf(world, entry.npcId);
      const lowStock = entity.shopStock !== undefined && entity.shopStock < 60;
      const injured = entity.injury >= 1;
      const shortage = (world.vars.route_safety ?? 50) <= 50 || openBountiesOf(world).length < 2;
      if (!lowStock && !injured && !shortage) continue;
      if (draw(world, 'world-event', entry.npcId, day, 'bounty-post-gate') < (lowStock || injured ? 0.8 : 0.45)) {
        postCraftBountyForNpc(world, entry.npcId, events);
      }
    }
  },

  onDescribeNpc({ world, npcId }) {
    const bounty = openBountiesOf(world, { npcId })[0];
    if (!bounty) return undefined;
    return {
      cues: [`正悬赏急收「${bounty.itemName}」×${bounty.count}（酬 ${bounty.rewardStones} 灵石）`]
    };
  }
};
