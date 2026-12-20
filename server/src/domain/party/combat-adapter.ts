/** Instance-owned team state. Numeric resolution is exclusively battle/engine. */
import { createBattle, planEnemyIntent, resolveTeamRound } from '../battle/engine.ts';
import { battleCommandOk, battleRulesOk, battleUnitOk } from '../battle/session.ts';
import type { BattleContent, BattleRules, TeamBattleState, TeamCommand, Unit } from '../battle/types.ts';

export function createTeamBattle(members: readonly Unit[], enemy: Unit, rules: BattleRules, seed: number, content: BattleContent): TeamBattleState {
  if (members.length < 2 || members.length > 4 || members.some(u => u.side !== 'player')
    || new Set([...members, enemy].map(u => u.id)).size !== members.length + 1) throw new Error('party_combat_roster');
  const state = { ...createBattle(members[0]!, enemy, rules, seed), allies: members.slice(1).map(u => structuredClone(u)) };
  return planEnemyIntent(state, content) as TeamBattleState;
}
export const resolvePartyCombat = (s: TeamBattleState, commands: readonly TeamCommand[], content: BattleContent) => resolveTeamRound(s, commands, content);

type Obj = Record<string, unknown>;
function keys(x: unknown, required: string[], optional: string[] = []): x is Obj {
  return !!x && typeof x === 'object' && !Array.isArray(x) && required.every(k => Object.hasOwn(x, k))
    && Object.keys(x).every(k => required.includes(k) || optional.includes(k));
}
function numberMap(x: unknown): boolean {
  return !!x && typeof x === 'object' && !Array.isArray(x) && Object.entries(x).every(([k, v]) =>
    !['__proto__', 'constructor', 'prototype'].includes(k) && Number.isSafeInteger(v) && Number(v) >= 0);
}
function strictCommand(x: unknown): boolean {
  return battleCommandOk(x) && keys(x, ['t'], ['id']) && (x.t === 'ability' ? typeof x.id === 'string' : x.id === undefined) && x.t !== 'auto';
}
function strictUnit(x: unknown, side: 'player' | 'enemy'): x is Unit {
  const required = ['id','side','name','hp','hpMax','mp','mpMax','atk','magic','def','res','acc','eva','dmg','flee','affinity','abilities','items','cooldowns','statuses','shields','immuneUntil','auto'];
  if (!keys(x, required, ['element','pillBonus','lastCommand']) || !battleUnitOk(x, side)) return false;
  if (typeof x.id !== 'string' || !x.id || x.id.length > 128 || typeof x.name !== 'string' || x.name.length > 128) return false;
  if (!['hp','hpMax','mp','mpMax','atk','magic','def','res'].every(k => Number(x[k]) >= 0) || Number(x.hpMax) <= 0 || Number(x.hp) > Number(x.hpMax) || Number(x.mp) > Number(x.mpMax)) return false;
  if (!keys(x.dmg, ['variance','bias','min']) || Number(x.dmg.variance) < 0 || Number(x.dmg.min) < 0) return false;
  if (!numberMap(x.items) || !numberMap(x.cooldowns) || !numberMap(x.immuneUntil)) return false;
  if (!(x.statuses as unknown[]).every(y => keys(y, ['id','left','appliedRound']) && Number(y.left) >= 0 && Number(y.appliedRound) >= 0)) return false;
  if (!(x.shields as unknown[]).every(y => keys(y, ['kind','amount','left','appliedRound']) && Number(y.amount) >= 0 && Number(y.left) >= 0 && Number(y.appliedRound) >= 0)) return false;
  if (x.pillBonus !== undefined && (typeof x.pillBonus !== 'number' || !Number.isFinite(x.pillBonus))) return false;
  return x.lastCommand === undefined || strictCommand(x.lastCommand);
}
/** Reject unknown/nested fields, malformed allies and impossible identities at the durable boundary. */
export function parseTeamBattle(raw: unknown): TeamBattleState | null {
  if (!keys(raw, ['v','round','rng','rules','player','enemy','allies'], ['enemyIntent','ended']) || raw.v !== 1
    || !Number.isSafeInteger(raw.round) || Number(raw.round) < 1 || !Number.isSafeInteger(raw.rng) || Number(raw.rng) < 0 || Number(raw.rng) > 0xffffffff) return null;
  if (!keys(raw.rules, ['lethal','allowFlee'], ['maxRounds']) || !battleRulesOk(raw.rules)
    || !strictUnit(raw.player, 'player') || !strictUnit(raw.enemy, 'enemy') || !Array.isArray(raw.allies)
    || raw.allies.length < 1 || raw.allies.length > 3 || !raw.allies.every(u => strictUnit(u, 'player'))) return null;
  const units = [raw.player, ...raw.allies, raw.enemy] as Unit[];
  if (new Set(units.map(u => u.id)).size !== units.length) return null;
  if (raw.enemyIntent !== undefined && !strictCommand(raw.enemyIntent)) return null;
  if (raw.ended !== undefined && !['player_won','player_lost','player_fled','enemy_fled','round_limit'].includes(String(raw.ended))) return null;
  return structuredClone(raw) as unknown as TeamBattleState;
}
