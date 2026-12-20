/** Pure mentor creation/projection. Saved world profiles, never AI text, own these initial facts. */
import type { NpcDef } from './types.ts';
import type { SectConfig } from './data/sects.ts';
import { isStudyKey, studyRowOf, type StudyKey } from './data/sect-lessons.ts';
import { MENTOR_TEMPLATES_V1, MENTOR_STYLES, type MentorBinding, type MentorRoster,
  type MentorRoute, type TeachingStyle } from './data/ch3-mentor-roster.ts';
import { TREASURES } from './data/battle-gear.ts';
import { ITEMS } from './world-data.ts';
import { createHash } from 'node:crypto';
import {mentorViewReadPair} from './ch3-mentor-view-read.ts';

export interface MentorWorld { id: string; seed: number }
export interface MentorProfile {
  version: 1; generatorVersion: 1; templateVersion: 1;
  worldId: string; worldSeed: number; seed: number; sectId: string; sectName: string;
  rosterRevision: number; createdTick: number;
  binding: MentorBinding; home: string; tier: 2; realm0: number; age0: number;
  affinity: 'metal' | 'fire' | 'earth'; primary: StudyKey; known: StudyKey[]; teachable: StudyKey[];
  teaching: { style: TeachingStyle; clarity: number; patience: number; application: number };
  aidOptions: { medicine: string[]; treasures: string[] };
}
const id = (x: unknown): x is string => typeof x === 'string' && /^[a-z][a-z0-9_-]{0,95}$/.test(x);
const text = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= max && !/[\x00-\x1f\x7f]/.test(x);
const uint = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 0xffffffff;
const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const keys = (x: Record<string, unknown>, expected: string[]) => Object.keys(x).sort().join('|') === expected.sort().join('|');
export const mentorCanonical = (v: unknown): string => mentorViewReadPair('mentorCanonical',v,()=>JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));
/** Full immutable snapshot reference, not a client-supplied capability or authorization token. */
export function mentorProfileRef(raw: MentorProfile): string {
  const p = parseMentorProfile(raw); if (!p) throw Error('invalid_mentor_profile');
  return 'profile:v1:' + createHash('sha256').update(mentorCanonical(p)).digest('hex');
}
/** Versioned FNV-1a over unambiguous JSON tuples; independent salts do not consume world RNG. */
function hash(parts: unknown[]): number {
  const s = JSON.stringify(parts); let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function validBinding(b: unknown): b is MentorBinding {
  return record(b) && keys(b, ['slot','npcId','name','department','route','biography']) &&
    id(b.slot) && id(b.npcId) && text(b.name, 40) && text(b.biography, 300) &&
    ['training','teaching','library'].includes(String(b.department)) &&
    typeof b.route === 'string' && Object.hasOwn(MENTOR_TEMPLATES_V1, b.route);
}
export function validateMentorRoster(c: SectConfig): MentorRoster {
  const r = c.mentors;
  if (!id(c.id) || !text(c.name, 60) || !r || !keys(r as unknown as Record<string, unknown>, ['version','revision','members']) ||
      r.version !== 1 || !Number.isSafeInteger(r.revision) || r.revision < 1 ||
      !Array.isArray(r.members) || !r.members.length || r.members.length > 8 ||
      new Set(r.members.map(b => b.slot)).size !== r.members.length || new Set(r.members.map(b => b.npcId)).size !== r.members.length)
    throw Error('invalid_mentor_roster');
  for (const b of r.members) {
    if (!validBinding(b) || Object.hasOwn(c.npcs, b.npcId) || !id(c.departments[b.department]) ||
        !Object.hasOwn(c.locations, c.departments[b.department])) throw Error('invalid_mentor_binding');
    const t = MENTOR_TEMPLATES_V1[b.route];
    if (![t.primary, ...t.required, ...t.optional].every(isStudyKey) ||
        t.medicine.some(k => ITEMS[k]?.type !== 'use' || !(ITEMS[k].heal || ITEMS[k].mp)) ||
        t.treasures.some(k => TREASURES[k]?.slot !== 'treasure'))
      throw Error('invalid_mentor_template');
  }
  return r;
}
function generated(world: MentorWorld, sectId: string, sectName: string, rosterRevision: number,
    b: MentorBinding, home: string, tick: number): MentorProfile {
  const seed = hash(['mentor-profile-v1', world.id, world.seed, sectId, b.slot, b.npcId]);
  const pick = (salt: string, n: number) => hash([seed, salt]) % n;
  const t = MENTOR_TEMPLATES_V1[b.route];
  const known = [t.primary, ...t.required, t.optional[pick('secondary', t.optional.length)]!];
  return { version: 1, generatorVersion: 1, templateVersion: 1,
    worldId: world.id, worldSeed: world.seed, seed, sectId, sectName, rosterRevision, createdTick: tick,
    binding: { ...b }, home, tier: 2, realm0: 10 + pick('realm', 3), age0: 42 + pick('age', 39),
    affinity: t.affinity, primary: t.primary, known, teachable: [...known],
    teaching: { style: MENTOR_STYLES[pick('style', MENTOR_STYLES.length)]!, clarity: 3 + pick('clarity', 3),
      patience: 2 + pick('patience', 4), application: 3 + pick('application', 3) },
    aidOptions: { medicine: [...t.medicine], treasures: [...t.treasures] } };
}
export function createMentorProfile(world: MentorWorld, c: SectConfig, slot: string, tick: number): MentorProfile {
  const r = validateMentorRoster(c), b = r.members.find(x => x.slot === slot);
  if (!id(world.id) || !uint(world.seed) || !Number.isSafeInteger(tick) || tick < 0 || !b) throw Error('invalid_mentor_creation');
  return generated(world, c.id, c.name, r.revision, b, c.departments[b.department], tick);
}
/** Strict closed fields plus original deterministic recipe: corrupted facts cannot silently reroll. */
export function parseMentorProfile(raw: unknown): MentorProfile | undefined {
  return mentorViewReadPair('parseMentorProfile',raw,()=>{
    const parsed=readMentorProfile(raw);
    if(parsed)mentorViewReadPair('parseMentorProfile',parsed,()=>parsed);
    return parsed;
  });
}
function readMentorProfile(raw: unknown): MentorProfile | undefined {
  try {
    if (!record(raw) || !keys(raw, ['version','generatorVersion','templateVersion','worldId','worldSeed','seed','sectId','sectName',
      'rosterRevision','createdTick','binding','home','tier','realm0','age0','affinity','primary','known','teachable','teaching','aidOptions']) ||
      raw.version !== 1 || raw.generatorVersion !== 1 || raw.templateVersion !== 1 || !id(raw.worldId) || !uint(raw.worldSeed) ||
      !id(raw.sectId) || !text(raw.sectName,60) || !id(raw.home) || !validBinding(raw.binding) ||
      !Number.isSafeInteger(raw.rosterRevision) || (raw.rosterRevision as number) < 1 ||
      !Number.isSafeInteger(raw.createdTick) || (raw.createdTick as number) < 0) return;
    const p = generated({ id: raw.worldId, seed: raw.worldSeed }, raw.sectId, raw.sectName,
      raw.rosterRevision as number, raw.binding, raw.home, raw.createdTick as number);
    return mentorCanonical(p) === mentorCanonical(raw) ? p : undefined;
  } catch { return; }
}
export function mentorNpcDefinition(raw: MentorProfile): NpcDef {
  const p = parseMentorProfile(raw); if (!p) throw Error('invalid_mentor_profile');
  return { key: p.binding.npcId, name: p.binding.name, tier: 2, loc: p.home, home: p.home, anchored: true,
    age0: p.age0, realm0: p.realm0,
    realmBaseline: { version: 1, previousRealm0: 0, growthPolicy: 'story_hold' },
    faction0: p.sectName, occupation0: '内门导师', origin: p.binding.biography,
    desc: p.binding.biography + '主修' + studyRowOf(p.primary).name + '。',
    lines: ['“先把' + studyRowOf(p.primary).name + '练稳，再谈下一步。”'] };
}
export interface MentorPublicView {
  npcId: string; name: string; sectId: string; home: string; route: MentorRoute;
  primary: { key: StudyKey; name: string }; teachable: { key: StudyKey; name: string }[];
  teaching: MentorProfile['teaching']; aidOptions: MentorProfile['aidOptions'];
}
/** Public capability candidates, not a promise of unearned items or a player's private progress. */
export function mentorPublicView(raw: MentorProfile): MentorPublicView {
  const p = parseMentorProfile(raw); if (!p) throw Error('invalid_mentor_profile');
  return { npcId: p.binding.npcId, name: p.binding.name, sectId: p.sectId, home: p.home, route: p.binding.route,
    primary: { key: p.primary, name: studyRowOf(p.primary).name },
    teachable: p.teachable.map(key => ({ key, name: studyRowOf(key).name })),
    teaching: { ...p.teaching }, aidOptions: { medicine: [...p.aidOptions.medicine], treasures: [...p.aidOptions.treasures] } };
}
