/**
 * 全局世局与大事件只读脉搏（纯规则汇总，零 LLM 调用、零原始数值、严守隐私边界）。
 *
 * 作用：统一向随机奇遇（free-encounter）、周期镇志（town-gazette）、宗门风波（dynamic-sects）、
 * NPC 自由对话（dialogue-context）、久别摘要（return-summary）与托管日常（host-daily-ai）
 * 提供一致的公开全局脉搏：
 *   1. 当前活跃的本地/周边异变（domain/incident.ts）；
 *   2. 开启 LGE_WORLD_INCIDENT 时本人有权知晓的活跃大型世界事件（worldIncidentView）；
 *   3. 局势层（w.situation）的势力关系异动与最新府衙告示摘要；
 *   4. 当地当前开放的公开稀缺资源线索（不含胜者内部 ID 或评分）。
 */
import { activeIncident } from '../domain/incident.ts';
import { INCIDENTS } from '../domain/data/incidents.ts';
import { factionOf } from '../domain/data/factions.ts';
import { displayNameOf } from '../domain/acquaintance.ts';
import { npcDefOf } from '../domain/npc-registry.ts';
import { LOCATIONS } from '../domain/world-data.ts';
import { INCIDENT_KINDS, type Player, type WorldState } from '../domain/types.ts';
import {
  activeLineagesOf,
  activeTroupesOf,
  openConflictsOf,
  openFactionOpsOf,
  openGatheringsOf,
  successionsOf
} from '../domain/living-npc/index.ts';
import { worldIncidentEnabled, worldIncidentView } from './world-incident-runtime.ts';
import { listOpenScarceAtLocation } from './scarce-resources.ts';
import { activeClanCampaignSummaries } from './clan-campaigns-service.ts';

export interface ActiveIncidentPulse {
  kind: string;
  loc: string;
  locName: string;
  summary: string;
}

export interface MajorWorldIncidentPulse {
  id: string;
  title: string;
  phase: string;
}

export interface LocalScarcePulse {
  resourceId: string;
  title: string;
  mode: 'instant' | 'contested';
}

export interface GlobalWorldPulse {
  activeIncidents: ActiveIncidentPulse[];
  majorWorldIncidents: MajorWorldIncidentPulse[];
  situationHighlights: string[];
  localScarce: LocalScarcePulse[];
  livingHighlights: string[];
}

const BAND_LABEL: Readonly<Record<string, string>> = {
  hostile: '交恶对峙',
  wary: '心存戒备',
  cordial: '往来热络',
  allied: '互为声援'
};

const PHASE_LABEL: Readonly<Record<string, string>> = {
  rumor: '风声初起',
  preparation: '多方筹备',
  confrontation: '正面交锋',
  settlement: '余波收束'
};

function situationHighlightsOf(w: WorldState): string[] {
  const st = w.situation;
  if (!st) return [];
  const out: string[] = [];
  for (const key of Object.keys(st.bands).sort()) {
    const band = st.bands[key];
    if (!band || band === 'neutral') continue;
    const label = BAND_LABEL[band];
    if (!label) continue;
    const [aId, bId] = key.split('|');
    const aName = (aId && factionOf(aId)?.name) || aId;
    const bName = (bId && factionOf(bId)?.name) || bId;
    if (aName && bName) {
      out.push(`${aName}与${bName}${label}`);
      if (out.length >= 2) break;
    }
  }
  const latestYamen = st.yamen?.issues?.at(-1);
  if (latestYamen?.lines?.length) {
    const line = latestYamen.lines[0]!.replace(/[0-9]+/g, '').trim();
    if (line) out.push(`郡府告示：${line.slice(0, 36)}`);
  }
  return out.slice(0, 3);
}

function livingNameFor(w: WorldState, player: Player | undefined, npcId: string, fallback: string): string {
  if (player) return displayNameOf(w, player, npcId);
  return npcDefOf(w, npcId)?.name ?? fallback;
}

/** 汇总活世界 NPC 公开动态摘要（最多 3 条，严禁混入玩家隐私；对未相识人物按认人规则脱敏）。 */
function livingHighlightsOf(w: WorldState, player?: Player): string[] {
  if (w.livingNpcEcosystem !== true) return [];
  const out: string[] = [];

  for (const g of openGatheringsOf(w)) {
    const locName = LOCATIONS[g.loc]?.name ?? g.loc;
    out.push(`${locName}正举行「${g.title}」`);
    if (out.length >= 3) return out;
  }
  for (const op of openFactionOpsOf(w)) {
    const locName = LOCATIONS[op.loc]?.name ?? op.loc;
    out.push(`${op.factionName}在${locName}牵出「${op.title}」`);
    if (out.length >= 3) return out;
  }
  for (const c of openConflictsOf(w)) {
    const locName = LOCATIONS[c.loc]?.name ?? c.loc;
    const nameA = livingNameFor(w, player, c.npcA, c.npcA);
    const nameB = livingNameFor(w, player, c.npcB, c.npcB);
    out.push(`${locName}有${nameA}与${nameB}相争未罢`);
    if (out.length >= 3) return out;
  }
  for (const t of activeTroupesOf(w)) {
    const curLoc = w.npc[t.leaderNpcId]?.loc ?? t.currentLoc;
    const locName = LOCATIONS[curLoc]?.name ?? curLoc;
    out.push(`「${t.title}」正结伴途经${locName}`);
    if (out.length >= 3) return out;
  }
  for (const l of activeLineagesOf(w).slice().reverse()) {
    if (w.day - l.day > 2) continue;
    const locName = LOCATIONS[l.loc]?.name ?? l.loc;
    const mName = livingNameFor(w, player, l.masterNpcId, l.masterName);
    const aName = livingNameFor(w, player, l.apprenticeNpcId, l.apprenticeName);
    out.push(`${locName}的${mName}收了${aName}为记名弟子`);
    if (out.length >= 3) return out;
  }
  for (const s of successionsOf(w).slice().reverse()) {
    if (w.day - s.day > 2) continue;
    const heirName = livingNameFor(w, player, s.heirNpcId, s.heirNpcName);
    out.push(`${s.fromNpcName}离去前将旧物托付给了${heirName}`);
    if (out.length >= 3) return out;
  }
  return out;
}

/** 汇总当前公开全局大事件与世局脉搏（严格裁剪，不泄露任何他人私密数据）。 */
export function activeGlobalPulseOf(
  w: WorldState,
  opts: { loc?: string; player?: Player } = {}
): GlobalWorldPulse {
  const activeIncidents: ActiveIncidentPulse[] = [];
  for (const kind of INCIDENT_KINDS) {
    const rec = activeIncident(w, kind);
    if (!rec) continue;
    const def = INCIDENTS[kind];
    const locName = LOCATIONS[def.loc]?.name ?? def.loc;
    activeIncidents.push({
      kind,
      loc: def.loc,
      locName,
      summary: `${locName}近来有异变未平`
    });
  }

  const majorWorldIncidents: MajorWorldIncidentPulse[] = [];
  if (worldIncidentEnabled()) {
    try {
      const actorId = opts.player?.id ?? '__public__';
      const view = worldIncidentView(actorId, { world: w, nowUtc: Date.now(), worldFrozen: false }, opts.player);
      for (const inc of view.incidents) {
        if (inc.status !== 'active') continue;
        majorWorldIncidents.push({
          id: inc.id,
          title: inc.title,
          phase: PHASE_LABEL[inc.phase] ?? inc.phase
        });
        if (majorWorldIncidents.length >= 2) break;
      }
    } catch { /* 非完整库环境静默跳过 */ }
  }

  for (const camp of activeClanCampaignSummaries()) {
    if (majorWorldIncidents.length >= 3) break;
    majorWorldIncidents.push(camp);
  }

  const situationHighlights = situationHighlightsOf(w);
  const localScarce = opts.loc ? listOpenScarceAtLocation(opts.loc) : [];
  const livingHighlights = livingHighlightsOf(w, opts.player);

  return { activeIncidents, majorWorldIncidents, situationHighlights, localScarce, livingHighlights };
}

export function hasGlobalPulse(p: GlobalWorldPulse): boolean {
  return p.activeIncidents.length > 0
    || p.majorWorldIncidents.length > 0
    || p.situationHighlights.length > 0
    || p.localScarce.length > 0
    || p.livingHighlights.length > 0;
}

/** 生成至多一句简短（≤44字）的公开大事件提示，供 NPC 自由对话在预算内引用。 */
export function publicGlobalCueLine(w: WorldState, loc: string, player?: Player): string | null {
  const pulse = activeGlobalPulseOf(w, { loc, player });
  const localInc = pulse.activeIncidents.find(i => i.loc === loc) ?? pulse.activeIncidents[0];
  if (localInc) return `${localInc.summary}，往来行人多有议论`;
  if (pulse.majorWorldIncidents.length > 0) {
    const m = pulse.majorWorldIncidents[0]!;
    return `近来「${m.title}」正值${m.phase}`;
  }
  if (pulse.situationHighlights.length > 0) {
    return pulse.situationHighlights[0]!.slice(0, 44);
  }
  if (pulse.livingHighlights.length > 0) {
    return pulse.livingHighlights[0]!.slice(0, 44);
  }
  return null;
}
