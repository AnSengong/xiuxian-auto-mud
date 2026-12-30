/**
 * 插件 11：寿终衣钵承接与旧物托付（npc_succession）
 *
 * 紧随 `lifecycle_metabolism`（order 50）之后在 `order: 55` 执行：
 * 1. 每当持久 NPC（含动态落户活人或因故退场的持久人物）进入 `dead` / `departed` 状态且尚未结算传承，
 *    自动按 `npc-ties` 亲疏（`fam` 降序 → `trust` 降序 → 同地点优先 → `id` 升序）选出一名存活继承人；
 * 2. 将逝者/远游者的标志持有物（`notableItems` 至多 2 件）转入继承人实体账本，
 *    并把「承接某某旧愿」写入继承人的 `currentGoals`，适度移交随身灵石（+15）；
 * 3. 落档 `NpcSuccessionRecord` 并发布一条 `world` 级衣钵传承事实，令世界历代人物留痕不断档。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { npcDefOf, staticNpcDef } from '../../npc-registry.ts';
import { isNpcAliveAt, npcLifeStatusOf } from '../../personality.ts';
import { famOf, trustOf } from '../../npc-ties.ts';
import { dossierOf } from '../../npc-identity.ts';
import { markNpcChanged } from '../../persistence-change.ts';
import { mutateNpcEntity, npcEntityOf, recordNpcNotableItem } from './entity-ledger.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage2State, stage2StateOf, touchStage2State } from '../stage2-store.ts';
import { apprenticesOfMaster } from './npc-mentorship.ts';
import type { LivingNpcPlugin, NpcSuccessionRecord } from '../contracts.ts';

export function successionsOf(world: WorldState): readonly NpcSuccessionRecord[] {
  return stage2StateOf(world).successions;
}

function hasSuccessionFor(world: WorldState, fromNpcId: string): boolean {
  return stage2StateOf(world).successions.some(s => s.fromNpcId === fromNpcId);
}

function pickHeirFor(world: WorldState, fromNpcId: string, fromLoc: string): string | null {
  const candidates = Object.keys(world.npc)
    .sort()
    .filter(id => {
      if (id === fromNpcId || !isNpcAliveAt(world, id)) return false;
      const def = npcDefOf(world, id);
      if (!def || def.tier === 3) return false;
      // 优先持久/静态活人承接衣钵，不交给随时回收的 transient 路人
      return def.persistence === 'persistent' || staticNpcDef(id) !== null;
    });

  if (!candidates.length) return null;
  const apprenticeIds = new Set(apprenticesOfMaster(world, fromNpcId).map(l => l.apprenticeNpcId));
  candidates.sort((a, b) => {
    const scoreA = (apprenticeIds.has(a) ? 25 : 0) + famOf(world, fromNpcId, a) * 3 + trustOf(world, fromNpcId, a) * 2 + (world.npc[a]!.loc === fromLoc ? 4 : 0);
    const scoreB = (apprenticeIds.has(b) ? 25 : 0) + famOf(world, fromNpcId, b) * 3 + trustOf(world, fromNpcId, b) * 2 + (world.npc[b]!.loc === fromLoc ? 4 : 0);
    return (scoreB - scoreA) || (a < b ? -1 : a > b ? 1 : 0);
  });
  return candidates[0] ?? null;
}

/** 为指定已故/远游 NPC 执行幂等衣钵传承。 */
export function settleNpcSuccession(
  world: WorldState,
  fromNpcId: string,
  events?: GameEvent[]
): NpcSuccessionRecord | null {
  if (hasSuccessionFor(world, fromNpcId)) return null;
  const life = npcLifeStatusOf(world, fromNpcId);
  if (life !== 'dead' && life !== 'departed') return null;
  const fromDef = npcDefOf(world, fromNpcId);
  const fromSt = world.npc[fromNpcId];
  if (!fromDef || !fromSt) return null;
  if (fromDef.persistence === 'transient' && staticNpcDef(fromNpcId) === null) return null;

  const heirId = pickHeirFor(world, fromNpcId, fromSt.loc);
  if (!heirId) return null;
  const heirDef = npcDefOf(world, heirId);
  const heirSt = world.npc[heirId];
  if (!heirDef || !heirSt) return null;

  const fromEntity = npcEntityOf(world, fromNpcId);
  const heirlooms = fromEntity.notableItems.slice(0, 2);
  if (!heirlooms.length) {
    const occ = `${fromDef.currentOccupation} ${fromDef.occupation0}`;
    heirlooms.push(/药|草|医/.test(occ) ? '旧药札' : /铁|剑|器/.test(occ) ? '旧淬火记' : '旧行脚录');
  }
  for (const item of heirlooms) {
    recordNpcNotableItem(world, heirId, item, 0);
  }
  mutateNpcEntity(world, heirId, (rec) => {
    rec.stones += Math.min(25, Math.max(10, Math.floor(fromEntity.stones / 4)));
  });

  const dossier = dossierOf(world, fromNpcId);
  const legacyGoal = dossier?.obsession
    ? `承${fromDef.name}遗志：${dossier.obsession.slice(0, 12)}`
    : `承${fromDef.name}旧愿`;
  const prevGoals = Array.isArray(heirSt.currentGoals) ? heirSt.currentGoals : [];
  heirSt.currentGoals = [legacyGoal, ...prevGoals.filter(g => g !== legacyGoal)].slice(0, 3);
  markNpcChanged(world, heirId);
  shiftNpcMood(world, heirId, life === 'dead' ? -1 : 1);

  const rec: NpcSuccessionRecord = {
    id: `suc_${world.day}_${fromNpcId}`,
    fromNpcId,
    fromNpcName: fromDef.name,
    cause: life,
    heirNpcId: heirId,
    heirNpcName: heirDef.name,
    loc: heirSt.loc,
    heirloomItems: heirlooms,
    legacyGoal,
    day: world.day,
    tick: world.tick
  };
  ensureStage2State(world).successions.push(rec);
  touchStage2State(world);

  if (events) {
    const locName = LOCATIONS[heirSt.loc]?.name ?? '旧地';
    const actText = life === 'dead' ? '临终前将旧物与未竟心愿托付给了' : '远行前将随身旧物托付给了';
    events.push({
      t: 'epic',
      text: `${fromDef.name}${actText}${locName}的${heirDef.name}（留物：${heirlooms.join('、')}）。`,
      loc: heirSt.loc,
      audience: 'world',
      npcId: heirId,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

export const npcSuccessionPlugin: LivingNpcPlugin = {
  id: 'npc_succession',
  label: '寿终衣钵承接',
  order: 55,
  description: '在持久 NPC 寿终或远游后将旧物与遗志托付给亲近继承人并留下世间传承',

  onWorldDay({ world, events }) {
    for (const id of Object.keys(world.npc).sort()) {
      const life = npcLifeStatusOf(world, id);
      if (life !== 'dead' && life !== 'departed') continue;
      if (hasSuccessionFor(world, id)) continue;
      const rec = settleNpcSuccession(world, id, events);
      if (rec) break; // 每日至多结算 1 桩传承播报，保持节奏克制
    }
  },

  onDescribeNpc({ world, npcId }) {
    const inherited = successionsOf(world).filter(s => s.heirNpcId === npcId).at(-1);
    if (!inherited) return undefined;
    return {
      cues: [`身负${inherited.fromNpcName}所托旧物（${inherited.heirloomItems.join('、')}）`]
    };
  }
};
