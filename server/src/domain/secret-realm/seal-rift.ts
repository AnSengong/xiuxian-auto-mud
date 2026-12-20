/**
 * ★ C2-83b 封印裂隙的开放钩子：读玩家**本宗**的封印档位（C2-47a 按宗分账的世界状态；无则退回旧的全局章钟）。
 *
 * 档位闭集（data/chapter2-world.SEAL_PHASES）：dormant 沉寂 · loosening 松动 · worsening 加剧 · critical 危急 · resolved 已平。
 * 松动 / 加剧 / 危急 ⇒ 裂隙洞开；沉寂 / 已平 ⇒ 紧闭。**推进档位是 C2-62 的事**（domain/seal/tick.ts），本钩子只读。
 */
import type { Player, WorldState } from '../types.ts';
import type { SealPhase } from '../data/chapter2-world.ts';
import { selectedSectId } from '../sect-account.ts';
import { registerRealmOpenHook } from './open.ts';
import { sealPhaseOf } from '../seal/state.ts';

export const SEAL_RIFT_HOOK = 'seal_rift';
const OPEN_PHASES: ReadonlySet<SealPhase> = new Set(['loosening', 'worsening', 'critical']);
const PHASE_TEXT: Readonly<Record<SealPhase, string>> = {
  dormant: '封印沉寂，裂隙紧闭', loosening: '封印松动，裂隙洞开', worsening: '封印渐危，裂隙扩张',
  critical: '封印危急，裂隙中妖气翻涌', resolved: '封印已固，裂隙弥合'
};

/** 这名玩家本宗的封印档位（与 C2-62 封印模块同一读口；没有玩家 ⇒ 旧的全局章钟；都没有 ⇒ 沉寂） */
export function sealPhaseFor(w: WorldState, p?: Player): SealPhase {
  return p ? sealPhaseOf(w, selectedSectId(p)) : w.chapter2Clock?.sealPhase ?? 'dormant';
}

registerRealmOpenHook(SEAL_RIFT_HOOK, (w, p) => {
  const phase = sealPhaseFor(w, p);
  return { open: OPEN_PHASES.has(phase), text: PHASE_TEXT[phase] };
});
