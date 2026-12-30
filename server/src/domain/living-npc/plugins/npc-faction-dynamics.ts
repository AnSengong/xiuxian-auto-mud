/**
 * 插件 18：帮派势力互动与江湖立契（npc_faction_dynamics）
 *
 * 将活世界 NPC 正式接入 `domain/data/factions.ts`（云集坊市 / 青岚郡府 / 黑风寨 / 青云宗 / 散修）与
 * `world.vars` + `world.situation` 局势层：
 * 1. 全服同时至多 2 桩开放帮派互动事件（存续 3 世界日）：
 *    - `bandit_raid`（黑风寨袭扰官道 vs 青岚郡府/云集坊市）
 *    - `escort_pact`（青岚郡府 × 云集坊市 联防保商）
 *    - `market_accord`（云集坊市 × 散修 灵材共市协议）
 *    - `sect_patrol`（青云宗 × 青岚郡府 山门协查）
 * 2. 无人理会的黑风寨袭扰到期后会真实轻推 `route_safety -2` / `bandit_power +2`（严格夹取 `[0,100]`）；
 * 3. 玩家亲至事发地界可选择「助阵主方 / 居中说合 / 暗中反制」，真实改写 `world.vars`、`situation.relations`
 *    与派驻使者交情，实现帮派生态与世界大势的双向闭环。
 */
import type { GameEvent, WorldState } from '../../types.ts';
import { LOCATIONS } from '../../world-data.ts';
import { factionOf } from '../../data/factions.ts';
import { clampVar } from '../../data/world-vars.ts';
import { markVarChanged } from '../../persistence-change.ts';
import { npcDefOf } from '../../npc-registry.ts';
import { isNpcAliveAt } from '../../personality.ts';
import { draw } from '../../lod.ts';
import { shiftNpcMood } from './mood-and-goals.ts';
import { ensureStage3State, stage3StateOf, touchStage3State } from '../stage3-store.ts';
import type { LivingNpcPlugin, NpcFactionOpRecord } from '../contracts.ts';

export const MAX_OPEN_FACTION_OPS = 2;
export const FACTION_OP_DURATION_DAYS = 3;

export function openFactionOpsOf(world: WorldState, loc?: string): NpcFactionOpRecord[] {
  return (stage3StateOf(world).factionOps ?? []).filter(
    op => op.status === 'open' && (!loc || op.loc === loc)
  );
}

interface FactionOpBlueprint {
  kind: NpcFactionOpRecord['kind'];
  factionId: string;
  targetFactionId: string;
  preferredLocs: readonly string[];
  preferredEnvoys: readonly string[];
  title: string;
  summaryTemplate: string;
}

const FACTION_OP_BLUEPRINTS: readonly FactionOpBlueprint[] = [
  {
    kind: 'bandit_raid',
    factionId: 'qinglan_yamen',
    targetFactionId: 'blackwind',
    preferredLocs: ['guandao', 'beimen', 'zhenzhong'],
    preferredEnvoys: ['luchi', 'zhaotieshan', 'wangzhanggui'],
    title: '官道剿匪护商令',
    summaryTemplate: '{primary}在{loc}张贴护商急令，防备{target}人马劫道生事，{envoy}正四处邀人协防。'
  },
  {
    kind: 'escort_pact',
    factionId: 'yunji_market',
    targetFactionId: 'qinglan_yamen',
    preferredLocs: ['zhenzhong', 'yj_jie', 'jiushi'],
    preferredEnvoys: ['wangzhanggui', 'huolang', 'luchi'],
    title: '坊市与郡府联防保商契',
    summaryTemplate: '{primary}欲与{target}在{loc}议定联防保商分账之契，{envoy}正在斟酌各方利弊。'
  },
  {
    kind: 'market_accord',
    factionId: 'yunji_market',
    targetFactionId: 'sanxiu',
    preferredLocs: ['jiushi', 'yj_jie', 'zhenzhong'],
    preferredEnvoys: ['wangzhanggui', 'xuanqingzi', 'chenyaoshi'],
    title: '坊市与散修灵材共市议',
    summaryTemplate: '{primary}与往来{target}在{loc}商议灵材市价与摊位规矩，{envoy}正寻明白人居间见证。'
  },
  {
    kind: 'sect_patrol',
    factionId: 'qingyun',
    targetFactionId: 'qinglan_yamen',
    preferredLocs: ['shanxia', 'beimen', 'zhenzhong'],
    preferredEnvoys: ['yinjie_dizi', 'xuanqingzi', 'luchi'],
    title: '青云宗与郡府山门协查',
    summaryTemplate: '{primary}遣人与{target}在{loc}会哨协查近山异动，{envoy}正留意可靠人手相助。'
  }
];

function pickValidLoc(locs: readonly string[]): string {
  for (const l of locs) {
    if (LOCATIONS[l]) return l;
  }
  return 'zhenzhong';
}

function pickLivingEnvoy(world: WorldState, preferred: readonly string[]): string | null {
  for (const id of preferred) {
    if (isNpcAliveAt(world, id)) return id;
  }
  for (const id of Object.keys(world.npc).sort()) {
    if (isNpcAliveAt(world, id) && npcDefOf(world, id)?.tier !== 3) return id;
  }
  return null;
}

/** 确定性开启一桩帮派/势力互动事件（严格引用 FACTIONS 与 LOCATIONS 权威定义）。 */
export function openNpcFactionOp(
  world: WorldState,
  kind: NpcFactionOpRecord['kind'],
  events?: GameEvent[]
): NpcFactionOpRecord | null {
  const open = openFactionOpsOf(world);
  if (open.length >= MAX_OPEN_FACTION_OPS) return null;
  if (open.some(op => op.kind === kind)) return null;

  const bp = FACTION_OP_BLUEPRINTS.find(x => x.kind === kind) ?? FACTION_OP_BLUEPRINTS[0]!;
  const primary = factionOf(bp.factionId);
  const target = factionOf(bp.targetFactionId);
  const envoyNpcId = pickLivingEnvoy(world, bp.preferredEnvoys);
  if (!primary || !target || !envoyNpcId) return null;

  const loc = pickValidLoc(bp.preferredLocs);
  const id = `fop_${world.day}_${bp.kind}`;
  if ((stage3StateOf(world).factionOps ?? []).some(op => op.id === id)) return null;

  const locName = LOCATIONS[loc]?.name ?? loc;
  const envoyName = npcDefOf(world, envoyNpcId)?.name ?? envoyNpcId;
  const summary = bp.summaryTemplate
    .replace('{primary}', primary.name)
    .replace('{target}', target.name)
    .replace('{loc}', locName)
    .replace('{envoy}', envoyName);

  const rec: NpcFactionOpRecord = {
    id,
    kind: bp.kind,
    factionId: primary.id,
    factionName: primary.name,
    targetFactionId: target.id,
    targetFactionName: target.name,
    envoyNpcId,
    loc,
    title: bp.title,
    summary,
    status: 'open',
    createdDay: world.day,
    expiresDay: world.day + FACTION_OP_DURATION_DAYS
  };
  ensureStage3State(world).factionOps!.push(rec);
  touchStage3State(world);
  shiftNpcMood(world, envoyNpcId, kind === 'bandit_raid' ? -1 : 1);

  if (events) {
    events.push({
      t: 'epic',
      text: `【${rec.title}】${rec.summary}`,
      loc,
      audience: 'world',
      npcId: envoyNpcId,
      knowledgeSource: 'world_daily'
    });
  }
  return rec;
}

export const npcFactionDynamicsPlugin: LivingNpcPlugin = {
  id: 'npc_faction_dynamics',
  label: '帮派势力互动与江湖立契',
  order: 42,
  description: '联动郡府、坊市、黑风寨、宗门与散修演化实时帮派交互，玩家可助阵/说合/反制并影响世局变量',

  onWorldDay({ world, events, day }) {
    const list = world.livingNpcStage3?.factionOps;
    if (list?.length) {
      let dirty = false;
      for (const op of list) {
        if (op.status !== 'open' || day <= op.expiresDay) continue;
        op.status = 'expired';
        dirty = true;
        // 无人协防的黑风寨袭扰到期后略微恶化商路安全
        if (op.kind === 'bandit_raid') {
          world.vars.route_safety = clampVar((world.vars.route_safety ?? 55) - 2);
          world.vars.bandit_power = clampVar((world.vars.bandit_power ?? 40) + 2);
          markVarChanged(world, 'route_safety');
          markVarChanged(world, 'bandit_power');
        }
      }
      if (dirty) touchStage3State(world);
    }

    if (openFactionOpsOf(world).length >= MAX_OPEN_FACTION_OPS) return;
    const gate = draw(world, 'world-event', 'faction-op', day, 'open');
    if (gate >= 0.5) return;

    // 根据真实世界变量加权择取当前最契合的帮派互动类型
    let kind: NpcFactionOpRecord['kind'];
    if ((world.vars.bandit_power ?? 40) >= 48 || (world.vars.route_safety ?? 55) <= 45) {
      kind = 'bandit_raid';
    } else if ((world.vars.qingyun_anomaly ?? 20) >= 35) {
      kind = 'sect_patrol';
    } else if ((world.vars.zhen_prosperity ?? 50) >= 55) {
      kind = 'market_accord';
    } else {
      kind = 'escort_pact';
    }
    openNpcFactionOp(world, kind, events);
  },

  onDescribeNpc({ world, npcId }) {
    const op = openFactionOpsOf(world).find(o => o.envoyNpcId === npcId);
    if (!op) return undefined;
    return {
      cues: [`正为${op.factionName}操持【${op.title}】`]
    };
  }
};
