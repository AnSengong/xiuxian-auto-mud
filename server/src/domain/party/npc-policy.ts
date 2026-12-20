/** Rule-only teammate policy: bounded choices, own resources, explicit friendly target. */
import { teamCommandBlock, teamStanding } from '../battle/engine.ts';
import type { BattleContent, TeamBattleState, TeamCommand } from '../battle/types.ts';
import type { PartyNpcRole } from './contracts.ts';

export function partyNpcCommand(s: TeamBattleState, unitId: string, role: PartyNpcRole, content: BattleContent): TeamCommand {
  const members = [s.player, ...s.allies], actor = members.find(u => u.id === unitId);
  if (!actor || !teamStanding(s, actor)) throw new Error('party_npc_not_standing');
  const live = members.filter(u => teamStanding(s, u));
  const injured = [...live].sort((a,b) => a.hp/a.hpMax - b.hp/b.hpMax)[0]!;
  const available = [...content.abilities.values()];
  const pick = (effect: 'heal'|'shield'|'restore_mp', targetId: string): TeamCommand | undefined => {
    for (const a of available) if (a.target === 'self' && a.effects.some(e => e.t === effect)) {
      const command: TeamCommand = { unitId, cmd: { t: 'ability', id: a.id }, targetId };
      if (!teamCommandBlock(s, command, content)) return command;
    }
    return undefined;
  };
  if (injured.hp < injured.hpMax * (role === 'support' ? 0.7 : 0.35)) {
    const heal = pick('heal', injured.id); if (heal) return heal;
  }
  if (actor.mp < actor.mpMax * 0.2) { const restore = pick('restore_mp', actor.id); if (restore) return restore; }
  const threatened = live[0]!;
  if ((role === 'support' || role === 'formation') && !threatened.shields.length) {
    const protect = pick('shield', threatened.id); if (protect) return protect;
  }
  for (const id of actor.abilities) {
    const a = content.abilities.get(id), command: TeamCommand = { unitId, cmd: { t: 'ability', id } };
    if (a?.target === 'enemy' && !teamCommandBlock(s, command, content)) return command;
  }
  return { unitId, cmd: { t: 'attack' } };
}
