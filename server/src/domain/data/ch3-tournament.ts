/** G6-DATA. Author data and read-only projections only; importing registers nothing. */
import type { SectConfig } from './sects.ts';
import type { VisitorActivityConfig } from './ch3-visitor.ts';
import type { PublicClinicConfig } from './ch3-danxia-visitor.ts';
import type { ExitDir } from '../types.ts';
import { ARENA_INTERVAL_DAYS } from './sect-arena.ts';
import { GOLDEN_TOURNAMENT_DIVISIONS, type GoldenTournamentDivision } from './ch3-golden-tournament.ts';

export type TournamentDivisionId = 'qi_early' | 'qi_middle' | 'qi_late'
  | 'foundation_early' | 'foundation_middle' | 'foundation_late' | GoldenTournamentDivision;
export const TOURNAMENT_DIVISIONS = Object.freeze([
  Object.freeze({ id: 'qi_early' as const, title: '炼气初期', minRank: 1, maxRank: 3 }),
  Object.freeze({ id: 'qi_middle' as const, title: '炼气中期', minRank: 4, maxRank: 6 }),
  Object.freeze({ id: 'qi_late' as const, title: '炼气后期', minRank: 7, maxRank: 9 }),
  Object.freeze({ id: 'foundation_early' as const, title: '筑基初期', minRank: 10, maxRank: 12 }),
  Object.freeze({ id: 'foundation_middle' as const, title: '筑基中期', minRank: 13, maxRank: 15 }),
  Object.freeze({ id: 'foundation_late' as const, title: '筑基后期', minRank: 16, maxRank: 18 })
]);
export type TournamentDuty = 'registration' | 'referee' | 'medical' | 'records';
export interface TournamentVenue {
  readonly id: string; readonly name: string; readonly desc: string;
  readonly zone: 'yunji'; readonly anchor: { readonly locationId: string; readonly dir: ExitDir };
  readonly returnDir: ExitDir;
}
export interface TournamentOfficial {
  readonly duty: TournamentDuty; readonly sponsorId: string; readonly npcId: string;
  readonly homeLocationId: string; readonly description: string;
}
export interface TournamentOpponent {
  readonly slot: string; readonly sponsorId: string; readonly npcId: string;
  readonly divisionId: TournamentDivisionId;
  readonly entryKind: 'entrant' | 'reserve';
  readonly voice: 'plain' | 'blunt';
}
export type TournamentOutcome = 'npc_won' | 'npc_lost' | 'draw'
  | 'npc_forfeited' | 'opponent_forfeited' | 'not_started';
export interface TournamentVoice {
  readonly outcomes: Readonly<Record<TournamentOutcome, string>>;
  readonly lossToWin: string; readonly winToLoss: string; readonly twoSeasons: string;
  readonly single: string; readonly noHistory: string;
}
export interface TournamentConfig {
  readonly version: 1; readonly id: string; readonly title: string; readonly cycleDays: 7;
  /** Absent on all legacy snapshots. Never infer this from the current global registry. */
  readonly rules?: 'golden_v2';
  readonly goldenReferee?: TournamentOfficial;
  readonly venue: TournamentVenue;
  readonly sponsors: readonly { readonly id: string; readonly name: string; readonly authority: 'sect' | 'public_service' }[];
  readonly officials: readonly TournamentOfficial[];
  readonly opponents: readonly TournamentOpponent[];
  readonly voices: Readonly<Record<'plain' | 'blunt', TournamentVoice>>;
}
export function tournamentDivisions(c: Pick<TournamentConfig,'rules'>) {
  if(c.rules!==undefined&&c.rules!=='golden_v2')throw Error('unknown_tournament_rules');
  return c.rules==='golden_v2' ? [...TOURNAMENT_DIVISIONS,...GOLDEN_TOURNAMENT_DIVISIONS] : [...TOURNAMENT_DIVISIONS];
}

export const REGIONAL_TOURNAMENT_VENUE: TournamentVenue = freeze({
  id: 'ch3_regional_arena', name: '云集试会场', zone: 'yunji',
  anchor: { locationId: 'yj_shangdao', dir: 'w' }, returnDir: 'e',
  desc: '商道西侧的平场划着比试界线，登记与赛果分册记在场边。东路回坊市郊商道；参会不授宗籍，未报名也可看公开赛果。'
});
const VOICES: TournamentConfig['voices'] = freeze({
  plain: {
    outcomes: { npc_won: '第{seasonNo}届试会，我赢下了与你的那一对。', npc_lost: '第{seasonNo}届试会，我败给了你。',
      draw: '第{seasonNo}届试会，我们那一对未分胜负。', npc_forfeited: '第{seasonNo}届试会，是我弃权，不能算作打过。',
      opponent_forfeited: '第{seasonNo}届试会，你未完成那一对，我不把它说成胜过你。',
      not_started: '第{seasonNo}届试会，我们没有实际交手。' },
    lossToWin: '上次的败处记着，这回补上了一些；下回若都参会，再比过。',
    winToLoss: '上次赢过也不能大意，这回是你更稳；我得再练。',
    twoSeasons: '两届的记录都在，下一届如何，还要真正交手才知道。',
    single: '这一届的得失先记在这里，下届还未发生。', noHistory: '没有能核对的赛果，便不说谁赢谁输。'
  },
  blunt: {
    outcomes: { npc_won: '第{seasonNo}届，那一对是我赢。', npc_lost: '第{seasonNo}届输给你，这笔我认。',
      draw: '第{seasonNo}届没分胜负，谁也别说赢了。', npc_forfeited: '第{seasonNo}届我弃权了，没打完就是没打完。',
      opponent_forfeited: '第{seasonNo}届你没打完；我不拿这个说自己打赢了。', not_started: '第{seasonNo}届没交过手，别替我编胜负。' },
    lossToWin: '先输后赢，两笔都认；你若下回还来，再看招。',
    winToLoss: '先赢后输，输的这笔也抹不掉。我回去练。',
    twoSeasons: '两届各有各的结果，谁也别把旧账改了。',
    single: '只说打过的这一届；下一届还早。', noHistory: '没赛果可核对，就别说我赢过谁。'
  }
});

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
const validId = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_-]{0,95}$/.test(x);
const nonempty = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 1000;
const nonnegative = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const reverse: Record<ExitDir, ExitDir> = { n: 's', s: 'n', e: 'w', w: 'e' };
const outcomes: readonly TournamentOutcome[] = ['npc_won', 'npc_lost', 'draw', 'npc_forfeited', 'opponent_forfeited', 'not_started'];

/** Reuse authors' actual bindings. Missing bindings fail; no new NPC or realm is invented. */
export function makeRegionalTournament(sect: SectConfig, sword: VisitorActivityConfig, clinic: PublicClinicConfig,
  identity: { id: string; venue: TournamentVenue } = { id: 'qinglan_regional_trial', venue: REGIONAL_TOURNAMENT_VENUE }): TournamentConfig {
  const castId = (key: string): string => {
    const bindings = (sect.publicCast ?? []).filter(b => b.castKey === key);
    if (bindings.length !== 1) throw Error('tournament_missing_cast:' + key);
    return bindings[0]!.npcId;
  };
  const arena = sect.arena?.foes;
  if (!arena || arena.length < 2 || arena[0]!.npcId === arena[1]!.npcId) throw Error('tournament_missing_arena_roster');
  const officer = sect.roles.officer, librarian = sect.roles.librarian;
  if (!sect.npcs[officer] || !sect.npcs[librarian]) throw Error('tournament_missing_role');
  const bindings = [
    { slot: 'arena_first', npcId: arena[0]!.npcId, divisionId: 'qi_early' as const, voice: 'blunt' as const },
    { slot: 'arena_second', npcId: arena[1]!.npcId, divisionId: 'qi_early' as const, voice: 'plain' as const },
    { slot: 'mountain_guard', npcId: castId('linmu'), divisionId: 'qi_middle' as const, voice: 'plain' as const },
    { slot: 'discipline_peer', npcId: castId('qinsu'), divisionId: 'qi_late' as const, voice: 'plain' as const },
    { slot: 'inner_peer', npcId: castId('hanzhao'), divisionId: 'foundation_early' as const, voice: 'plain' as const },
    { slot: 'core_peer', npcId: castId('wenshuyao'), divisionId: 'foundation_middle' as const, voice: 'plain' as const },
    { slot: 'archive_teacher', npcId: librarian, divisionId: 'foundation_late' as const, voice: 'plain' as const }
  ];
  if (bindings.some(b => !sect.npcs[b.npcId])) throw Error('tournament_unknown_bound_npc');
  const config: TournamentConfig = {
    version: 1, id: identity.id, title: '青岚郡地区试会', cycleDays: ARENA_INTERVAL_DAYS, venue: structuredClone(identity.venue),
    sponsors: [{ id: sect.id, name: sect.name, authority: 'sect' },
      { id: sword.hostSectId, name: sword.title, authority: 'public_service' },
      { id: clinic.hostSectId, name: clinic.title, authority: 'public_service' }],
    officials: [
      { duty: 'registration', sponsorId: sect.id, npcId: officer, homeLocationId: sect.departments.office, description: '核对报名与公开分档；不授宗籍。' },
      { duty: 'referee', sponsorId: sword.hostSectId, npcId: sword.attendant.id, homeLocationId: sword.outer.id, description: '沿用访客试剑的收手职责；不得凭台词判赛果。' },
      { duty: 'medical', sponsorId: clinic.hostSectId, npcId: clinic.staff.medical.id, homeLocationId: clinic.service.id, description: '说明赛后状态与医务安排；不声称已治疗，不发物品。' },
      { duty: 'records', sponsorId: clinic.hostSectId, npcId: clinic.staff.herbs.id, homeLocationId: clinic.service.id, description: '核对公开赛果的出处；不转述私人库存或教学。' }
    ],
    opponents: bindings.map(b => ({ ...b, sponsorId: sect.id, entryKind: 'entrant' })), voices: structuredClone(VOICES)
  };
  validateTournamentConfig(config);
  return freeze(config);
}

/** Pure author validation. Runtime presence/permissions still require G6-RULE/I guards. */
export function validateTournamentConfig(c: TournamentConfig): void {
  const bad = (): never => { throw Error('invalid_tournament_configuration'); };
  const divisions=tournamentDivisions(c);
  if (c.version !== 1 || c.cycleDays !== 7 || !validId(c.id) || !nonempty(c.title)
    || !validId(c.venue.id) || !nonempty(c.venue.name) || !nonempty(c.venue.desc) || c.venue.zone !== 'yunji'
    || !validId(c.venue.anchor.locationId) || c.venue.id === c.venue.anchor.locationId
    || !Object.hasOwn(reverse, c.venue.anchor.dir) || reverse[c.venue.anchor.dir] !== c.venue.returnDir
    || !Array.isArray(c.sponsors) || !c.sponsors.length || c.sponsors.length > 8) bad();
  const sponsors = new Set(c.sponsors.map(s => s.id));
  if (sponsors.size !== c.sponsors.length || c.sponsors.some(s => !validId(s.id) || !nonempty(s.name) || !['sect', 'public_service'].includes(s.authority))) bad();
  const duties: TournamentDuty[] = ['registration', 'referee', 'medical', 'records'];
  if (!Array.isArray(c.officials) || c.officials.length !== duties.length || new Set(c.officials.map(o => o.duty)).size !== duties.length
    || c.officials.some(o => !duties.includes(o.duty) || !sponsors.has(o.sponsorId) || !validId(o.npcId) || !validId(o.homeLocationId) || !nonempty(o.description))
    || new Set(c.officials.map(o => o.npcId)).size !== c.officials.length) bad();
  if(c.rules==='golden_v2'){
    const r=c.goldenReferee;
    if(!r||r.duty!=='referee'||!sponsors.has(r.sponsorId)||!validId(r.npcId)||!validId(r.homeLocationId)||!nonempty(r.description)
      ||c.officials.some(o=>o.npcId===r.npcId))bad();
  }else if(c.goldenReferee!==undefined)bad();
  if (!Array.isArray(c.opponents) || !c.opponents.length || c.opponents.length > 32
    || new Set(c.opponents.map(o => o.slot)).size !== c.opponents.length
    || new Set(c.opponents.map(o => o.npcId)).size !== c.opponents.length
    || c.opponents.some(o => !validId(o.slot) || !validId(o.npcId) || !sponsors.has(o.sponsorId)
      || !divisions.some(d => d.id === o.divisionId) || !['entrant', 'reserve'].includes(o.entryKind)
      || !['plain', 'blunt'].includes(o.voice) || c.officials.some(f => f.npcId === o.npcId)||c.goldenReferee?.npcId===o.npcId)
    || divisions.some(d => !c.opponents.some(o => o.divisionId === d.id))) bad();
  for (const v of ['plain', 'blunt'] as const) {
    const voice = c.voices[v];
    if (!voice || Object.keys(voice.outcomes).length !== outcomes.length || outcomes.some(o => !nonempty(voice.outcomes[o])
      || !voice.outcomes[o].includes('{seasonNo}') || /\{(?!seasonNo\})/.test(voice.outcomes[o]))
      || ![voice.lossToWin, voice.winToLoss, voice.twoSeasons, voice.single, voice.noHistory].every(nonempty)) bad();
  }
}

/** Host supplies actual npcDefOf/world data and existing npcRankOf conversion. */
export interface TournamentNpcSnapshot {
  readonly npcId: string; readonly name: string; readonly rank: number; readonly available: boolean;
}
export function tournamentRosterPreview(c: TournamentConfig, snapshot: ReadonlyMap<string, TournamentNpcSnapshot>) {
  validateTournamentConfig(c);
  const divisions = tournamentDivisions(c).map(d => ({ ...d,
    opponents: c.opponents.filter(o => o.divisionId === d.id).flatMap(o => {
      const npc = snapshot.get(o.npcId);
      return npc?.npcId === o.npcId && nonempty(npc.name) && npc.available === true && nonnegative(npc.rank)
        && npc.rank >= d.minRank && npc.rank <= d.maxRank ? [{ ...o, name: npc.name, rank: npc.rank, occupiesRank: o.entryKind === 'entrant' }] : [];
    }) }));
  const officials = [...c.officials,...(c.goldenReferee?[c.goldenReferee]:[])].map(o => ({ ...o, available: snapshot.get(o.npcId)?.npcId === o.npcId
    && snapshot.get(o.npcId)?.available === true && nonempty(snapshot.get(o.npcId)?.name) }));
  return { ready: divisions.every(d => d.opponents.length > 0) && officials.every(o => o.available), divisions, officials };
}

export interface TournamentHistoryRow {
  readonly worldId: string; readonly tournamentId: string; readonly seasonNo: number;
  readonly matchId: string; readonly npcId: string; readonly opponentId: string;
  readonly divisionId: TournamentDivisionId; readonly outcome: TournamentOutcome; readonly sourceEventId: number;
}
export interface TournamentHistorySource extends TournamentHistoryRow {
  readonly committed: true;
  readonly audience: { readonly kind: 'public' } | { readonly kind: 'private'; readonly viewerIds: readonly string[] };
}
/** No persistent writes. A host-owned resolver must supply canonical committed source payloads. */
export function tournamentRevisit(c: TournamentConfig, npcId: string, viewerId: string,
  context: { worldId: string; currentSeasonNo: number }, rows: readonly TournamentHistoryRow[],
  source: (worldId: string, eventId: number) => TournamentHistorySource | undefined):
  { kind: 'unknown' | 'single' | 'two_seasons'; text: string; sourceEventIds: number[]; nextTopic: 'none' | 'review' | 'rematch' } {
  validateTournamentConfig(c);
  const binding = c.opponents.find(o => o.npcId === npcId);
  const voice = c.voices[binding?.voice ?? 'plain'];
  const unknown = () => ({ kind: 'unknown' as const, text: voice.noHistory, sourceEventIds: [], nextTopic: 'none' as const });
  if (!binding || !validId(context.worldId) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(viewerId) || !nonnegative(context.currentSeasonNo) || rows.length > 64) return unknown();
  const valid = new Map<number, TournamentHistoryRow>();
  const signature = (r: TournamentHistoryRow) => JSON.stringify([r.worldId, r.tournamentId, r.seasonNo, r.matchId, r.npcId, r.opponentId, r.divisionId, r.outcome, r.sourceEventId]);
  try {
    for (const row of rows) {
      if (row.worldId !== context.worldId || row.tournamentId !== c.id || row.npcId !== npcId || row.opponentId !== viewerId
        || !nonnegative(row.seasonNo) || row.seasonNo > context.currentSeasonNo || !validId(row.matchId)
        || !nonnegative(row.sourceEventId) || row.sourceEventId === 0 || !outcomes.includes(row.outcome)
        || !tournamentDivisions(c).some(d => d.id === row.divisionId)) continue;
      const truth = source(context.worldId, row.sourceEventId);
      if (!truth || truth.committed !== true || signature(truth) !== signature(row)
        || !(truth.audience.kind === 'public' || (truth.audience.kind === 'private' && truth.audience.viewerIds.includes(viewerId)))) continue;
      const prev = valid.get(row.seasonNo);
      if (prev && signature(prev) !== signature(row)) return unknown();
      valid.set(row.seasonNo, row);
    }
  } catch { return unknown(); }
  const history = [...valid.values()].sort((a, b) => a.seasonNo - b.seasonNo).slice(-2);
  if (!history.length) return unknown();
  const a = history[0]!, b = history[1];
  const reversal = b && ((a.outcome === 'npc_lost' && b.outcome === 'npc_won') || (a.outcome === 'npc_won' && b.outcome === 'npc_lost'));
  const suffix = !b ? voice.single : a.outcome === 'npc_lost' && b.outcome === 'npc_won' ? voice.lossToWin
    : a.outcome === 'npc_won' && b.outcome === 'npc_lost' ? voice.winToLoss : voice.twoSeasons;
  return { kind: b ? 'two_seasons' : 'single',
    text: history.map(r => voice.outcomes[r.outcome].replaceAll('{seasonNo}', String(r.seasonNo))).join(' ') + ' ' + suffix,
    sourceEventIds: history.map(r => r.sourceEventId), nextTopic: reversal ? 'rematch' : 'review' };
}
