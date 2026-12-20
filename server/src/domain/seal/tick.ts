/**
 * ★ C2-62 封印推进（世界日结算；只由权威世界时钟调用，玩家动作不推）。
 *
 * 每个宗门各一份（按 C2-47a 的 sect scope 逐个结算；第二宗只加配置）：
 *   沉寂 / 松动 / 加剧：每过一个世界日压力 +rise（两派声势偏求变 ⇒ 涨得快，偏守成 ⇒ 涨得慢）；
 *                      压力满 pressureMax ⇒ 推入下一档、压力归零、发一条全宗大事。
 *   危急：压力不再涨，改看全宗平息进度（压封印时累计，满了在动作里当场平息 —— 唯一结局点在 suppress.ts）。
 *   平息：终局，不再推进。
 *
 * 零随机、不看玩家、不碰 IO。首见锚定当日不补算；世界日倒退 ⇒ 只重锚、不结算（与 C2-47a 同口径）。
 */
import type { GameEvent, WorldState } from '../types.ts';
import type { SealPhase } from '../data/chapter2-world.ts';
import { SEAL_RULES, SEAL_TEXT } from '../data/seal.ts';
import { SECTS, DEFAULT_SECT_ID, type SectConfig } from '../data/sects.ts';
import { updateWorldScope, worldScopeValues } from '../scoped-world.ts';
import { worldScopeDefinitions, type WorldScopeDefinitions } from '../data/sect-world-scopes.ts';
import { markMetaChanged, markVarChanged } from '../persistence-change.ts';
import { clampVar } from '../data/world-vars.ts';
import { sealPhaseOf, sectSeal } from './state.ts';

const NEXT: Partial<Record<SealPhase, SealPhase>> = { dormant: 'loosening', loosening: 'worsening', worsening: 'critical' };

/** 这一档、这样的两派声势下，一个世界日涨多少压力（危急 / 平息 ⇒ 0） */
export function dailyRise(phase: SealPhase, factionBalance: number): number {
  if (phase !== 'dormant' && phase !== 'loosening' && phase !== 'worsening') return 0;
  const base = SEAL_RULES.rise[phase], f = SEAL_RULES.faction;
  if (factionBalance >= f.fastAt) return base + f.extra;
  if (factionBalance <= f.slowAt) return Math.max(1, base - f.less);
  return base;
}

export function fillSect(text: string, cfg: Pick<SectConfig, 'name'>): string {
  return text.replaceAll('{sect}', cfg.name);
}

/** 封印动静牵动青云山的「异常度」（第一章山林异兽按它出事；见 data/incidents）。夹在 0~100，规则写入并标脏 */
export function nudgeAnomaly(w: WorldState, delta: number): void {
  const before = w.vars.qingyun_anomaly ?? 0, after = clampVar(before + delta);
  if (after === before) return;
  w.vars.qingyun_anomaly = after;
  markVarChanged(w, 'qingyun_anomaly');
}

/**
 * `qingyun_anomaly` 是青云的世界变量（青云是旧章世界变量的历史拥有者，同 sect-world-scopes 的 legacyOwner = DEFAULT_SECT_ID）：
 * 别宗的封印动静**不得**牵动它——否则每多一个带封印的宗，青云山林的异兽就多被推高一份（EXP-SECT 金丝雀实验发现）。
 * 别宗要有自己的异常度，须另立按宗的变量，而不是共用这一个。
 */
export function nudgeLegacyAnomaly(w: WorldState, cfg: Pick<SectConfig, 'id'>, delta: number): void {
  if (cfg.id !== DEFAULT_SECT_ID) return;
  nudgeAnomaly(w, delta);
}

/** 把宗门推入下一档：档位写进按宗分账（唯一真相），压力归零，发全宗大事 */
function advance(w: WorldState, cfg: SectConfig, to: SealPhase, events: GameEvent[], defs: WorldScopeDefinitions): void {
  updateWorldScope(w, `sect:${cfg.id}`, {}, to, defs);
  nudgeLegacyAnomaly(w, cfg, SEAL_RULES.anomaly.advance);
  const text = SEAL_TEXT.advance[to as keyof typeof SEAL_TEXT.advance];
  if (text) events.push({ t: 'epic', text: fillSect(text, cfg), audience: 'world', delivery:{kind:'sect',id:cfg.id}, loc: cfg.departments.backhill });
}

export function tickSeal(w: WorldState, events: GameEvent[], sects: Readonly<Record<string, SectConfig>> = SECTS): void {
  const defs = worldScopeDefinitions(sects);
  for (const cfg of Object.values(sects)) {
    const key = `sect:${cfg.id}` as const;
    if (!defs[key]) continue;
    const st = sectSeal(w, cfg.id);
    if (st.throughDay > w.day) { st.throughDay = w.day; st.phaseDay = Math.min(st.phaseDay, w.day); markMetaChanged(w, 'seal'); continue; }
    const days = w.day - st.throughDay;
    if (days <= 0) continue;
    /* 声势在世界日结算里才变；一次补算多日时取当刻值（与 C2-07 的「先观察、再结算」同一层精度） */
    const balance = worldScopeValues(w, key, defs).sect_faction_balance ?? 50;
    let phase = sealPhaseOf(w, cfg.id);
    for (let i = 0; i < Math.min(days, 1000); i++) {
      const rise = dailyRise(phase, balance);
      if (rise <= 0) break;
      st.pressure += rise;
      if (st.pressure >= SEAL_RULES.pressureMax) {
        const to = NEXT[phase]!;
        st.pressure = 0;
        st.phaseDay = st.throughDay + i + 1;
        advance(w, cfg, to, events, defs);
        phase = to;
      }
    }
    st.throughDay = w.day;
    markMetaChanged(w, 'seal');
  }
}
