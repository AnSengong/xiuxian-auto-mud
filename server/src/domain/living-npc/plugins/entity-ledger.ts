/**
 * 插件 6：轻量 NPC 实体账本（entity_ledger）
 *
 * 给关键/持久 NPC 赋予真实的物质维度，并惰性落盘于 `world_meta['living_npc_entities']`：
 * - `stones`（0..500）：灵石余量与财力档位（窘迫 / 寻常 / 殷实 / 丰厚）；
 * - `injury`（0..3）：完好 / 轻伤 / 重伤 / 濒危（每世界日自然缓愈 1 级，赠疗伤丹可立愈）；
 * - `notableItems`（上限 4 件）：近期受赠、竞拍或历练所得的标志性物件；
 * - `shopStock`（0..100，仅坐商）：受 `route_safety` 与 `zhen_food_pressure` 影响的周期货源充裕度。
 *
 * 序列化唯一口径：`parseLivingNpcEntities` / `serializeLivingNpcEntities`（供 `world-repo.ts` 读写）。
 */
import type { WorldState } from '../../types.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { hashSeed, worldSeedOf } from '../../store.ts';
import { markMetaChanged } from '../../persistence-change.ts';
import type { LivingNpcPlugin, NpcEntityRecord } from '../contracts.ts';

export const LIVING_NPC_ENTITIES_META_KEY = 'living_npc_entities';
export const MAX_NOTABLE_ITEMS = 4;
const SHOP_KEEPERS = new Set(['wangzhanggui', 'chenyaoshi', 'zhaotieshan', 'chaposhi']);

function clampInt(lo: number, hi: number, v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

export function stonesTierLabelOf(stones: number): string {
  if (stones >= 260) return '颇为丰厚';
  if (stones >= 120) return '手头殷实';
  if (stones >= 40) return '寻常度日';
  return '囊中略窘';
}

export function injuryLabelOf(injury: 0 | 1 | 2 | 3): string | undefined {
  if (injury === 1) return '带些轻伤';
  if (injury === 2) return '身负重伤';
  if (injury === 3) return '伤重濒危';
  return undefined;
}

export function shopStockLabelOf(stock: number | undefined): string | undefined {
  if (stock === undefined) return undefined;
  if (stock >= 75) return '货源充裕';
  if (stock >= 40) return '货品如常';
  if (stock >= 15) return '存货渐紧';
  return '颇为紧缺';
}

/** 确定性派生一名 NPC 的初始实体账本（不落库，按需惰性写入）。 */
export function defaultEntityRecordFor(world: WorldState, npcId: string): NpcEntityRecord {
  const def = npcDefOf(world, npcId);
  const seed = hashSeed(worldSeedOf(world), 'npc-entity-v1', npcId);
  const isShop = SHOP_KEEPERS.has(npcId);
  const realm = def?.realm ?? 0;
  const baseStones = isShop ? 140 + (seed % 110) : 30 + realm * 22 + (seed % 60);
  return {
    stones: clampInt(0, 500, baseStones, 60),
    injury: 0,
    notableItems: [],
    ...(isShop ? { shopStock: 75 } : {}),
    updatedTick: world.tick
  };
}

/** 只读获取 NPC 实体记录（未写入时返回确定性默认副本）。 */
export function npcEntityOf(world: WorldState, npcId: string): NpcEntityRecord {
  const saved = world.livingNpcEntities?.[npcId];
  if (saved) {
    return {
      stones: saved.stones,
      injury: saved.injury,
      notableItems: saved.notableItems.slice(),
      ...(saved.shopStock !== undefined ? { shopStock: saved.shopStock } : {}),
      updatedTick: saved.updatedTick
    };
  }
  return defaultEntityRecordFor(world, npcId);
}

/** 唯一写入口：在内存中更新 NPC 实体账本并标记 `livingNpcEntities` 脏分区。 */
export function mutateNpcEntity(
  world: WorldState,
  npcId: string,
  mutator: (rec: NpcEntityRecord) => void
): NpcEntityRecord {
  if (!world.livingNpcEntities) world.livingNpcEntities = {};
  const rec = world.livingNpcEntities[npcId]
    ? {
        ...world.livingNpcEntities[npcId]!,
        notableItems: world.livingNpcEntities[npcId]!.notableItems.slice()
      }
    : defaultEntityRecordFor(world, npcId);
  mutator(rec);
  rec.stones = clampInt(0, 500, rec.stones, 60);
  rec.injury = clampInt(0, 3, rec.injury, 0) as 0 | 1 | 2 | 3;
  rec.notableItems = rec.notableItems
    .map(s => String(s).trim())
    .filter(Boolean)
    .slice(0, MAX_NOTABLE_ITEMS);
  if (rec.shopStock !== undefined) {
    rec.shopStock = clampInt(0, 100, rec.shopStock, 75);
  }
  rec.updatedTick = world.tick;
  world.livingNpcEntities[npcId] = rec;
  markMetaChanged(world, 'livingNpcEntities');
  return rec;
}

/** 登记 NPC 收到一件标志性物件（去重压入队首，上限 4 件）。 */
export function recordNpcNotableItem(world: WorldState, npcId: string, itemName: string, stonesDelta = 0): NpcEntityRecord {
  const clean = itemName.trim().slice(0, 20);
  return mutateNpcEntity(world, npcId, (rec) => {
    if (clean) {
      rec.notableItems = [clean, ...rec.notableItems.filter(x => x !== clean)].slice(0, MAX_NOTABLE_ITEMS);
    }
    if (stonesDelta) rec.stones += stonesDelta;
  });
}

/** 解析 world_meta 中的 `living_npc_entities`（坏项安全丢弃）。 */
export function parseLivingNpcEntities(raw: string | undefined): Record<string, NpcEntityRecord> | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const out: Record<string, NpcEntityRecord> = {};
  let count = 0;
  for (const [id, val] of Object.entries(parsed as Record<string, unknown>)) {
    if (!id || !val || typeof val !== 'object' || Array.isArray(val)) continue;
    const o = val as Record<string, unknown>;
    const items = Array.isArray(o.notableItems)
      ? o.notableItems.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, MAX_NOTABLE_ITEMS)
      : [];
    out[id] = {
      stones: clampInt(0, 500, o.stones, 60),
      injury: clampInt(0, 3, o.injury, 0) as 0 | 1 | 2 | 3,
      notableItems: items,
      ...(o.shopStock !== undefined ? { shopStock: clampInt(0, 100, o.shopStock, 75) } : {}),
      updatedTick: clampInt(0, Number.MAX_SAFE_INTEGER, o.updatedTick, 0)
    };
    count++;
  }
  return count > 0 ? out : undefined;
}

export function serializeLivingNpcEntities(map: Record<string, NpcEntityRecord> | undefined): string {
  if (!map) return '';
  const keys = Object.keys(map).sort();
  if (!keys.length) return '';
  const ordered: Record<string, NpcEntityRecord> = {};
  for (const k of keys) ordered[k] = map[k]!;
  return JSON.stringify(ordered);
}

export const entityLedgerPlugin: LivingNpcPlugin = {
  id: 'entity_ledger',
  label: '轻量实体账本',
  order: 40,
  description: '追踪 NPC 灵石档位、伤势自然缓愈、标志持有物与商铺周期供货状态',

  onWorldDay({ world }) {
    const routeSafety = world.vars.route_safety ?? 50;
    const foodPressure = world.vars.zhen_food_pressure ?? 30;
    // 1) 已有记录的受伤 NPC 自然缓愈
    if (world.livingNpcEntities) {
      for (const id of Object.keys(world.livingNpcEntities).sort()) {
        if (!isNpcAliveAt(world, id)) continue;
        const rec = world.livingNpcEntities[id]!;
        if (rec.injury > 0) {
          mutateNpcEntity(world, id, (r) => { r.injury = Math.max(0, r.injury - 1) as 0 | 1 | 2 | 3; });
        }
      }
    }
    // 2) 坐商商铺周期补货（受商路安全与粮压影响）
    const restockDelta = (routeSafety >= 50 ? 18 : 6) - (foodPressure >= 65 ? 10 : 0);
    for (const shopId of SHOP_KEEPERS) {
      if (!isNpcAliveAt(world, shopId)) continue;
      const cur = npcEntityOf(world, shopId);
      const nextStock = clampInt(10, 100, (cur.shopStock ?? 75) + restockDelta, 75);
      if (world.livingNpcEntities?.[shopId] || nextStock !== 75) {
        mutateNpcEntity(world, shopId, (r) => { r.shopStock = nextStock; });
      }
    }
  },

  onDescribeNpc({ world, npcId }) {
    const rec = npcEntityOf(world, npcId);
    const injuryLabel = injuryLabelOf(rec.injury);
    const stonesTierLabel = stonesTierLabelOf(rec.stones);
    const shopStockLabel = shopStockLabelOf(rec.shopStock);
    const cues: string[] = [];
    if (injuryLabel) cues.push(`眼下${injuryLabel}`);
    if (shopStockLabel && (rec.shopStock ?? 75) < 40) cues.push(`铺里${shopStockLabel}`);
    if (rec.notableItems.length) cues.push(`身畔留着${rec.notableItems.slice(0, 2).join('、')}`);
    return {
      injury: rec.injury,
      injuryLabel,
      stonesTierLabel,
      shopStockLabel,
      notableItems: rec.notableItems,
      cues: cues.length ? cues : undefined
    };
  }
};
