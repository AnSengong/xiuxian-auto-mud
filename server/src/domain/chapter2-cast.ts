/** C2-40b/c actual fixed-cast projection. Rule replies only; never grants facts. */
import type { Player, WorldState } from './types.ts';
import { SECTS } from './data/sects.ts';
import { CHAPTER2_REGION_CAST } from './data/ch2-cast-bindings.ts';
import { CHAPTER2_REMAINING_CAST } from './data/ch2-npcs.ts';
import { chapter2PublicContentFor } from './data/ch2-npc-public-content.ts';
import { LOCATIONS } from './world-data.ts';
import { staticNpcDef } from './npc-registry.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { locationRefusal } from './location-danger.ts';
import { tier2Count, TIER2_CAP } from './npc-tier-promotion.ts';
import { markNpcChanged } from './persistence-change.ts';
import { pastReplyFor } from './npc-past.ts';
import { deedRetellFor, isRetellVoice, wantsRetell } from './deed-retell.ts';
import { RETELL_TOPIC_LABEL, RETELL_WORDS } from './data/deed-retell.ts';
import { CH2_EXTRA_PUBLIC_TOPICS } from './data/ch2-cast-public-extension.ts';
import { syncMissingStaticNpcs } from './store.ts';

export function configuredChapter2Cast(npcId: string) {
  const found: Array<{ castKey: string; npcId: string; scope: 'sect' | 'region'; ownerId: string; locationId: string }> = [];
  for (const s of Object.values(SECTS)) for (const b of s.publicCast ?? []) {
    if(b.npcId!==npcId)continue;
    const def = s.npcs[b.npcId], blueprint = CHAPTER2_REMAINING_CAST.find(x => x.key === b.castKey && x.scope === 'sect');
    const loc = s.departments[b.department];
    if (b.npcId === npcId && blueprint && def?.key === npcId && def.tier === blueprint.sourceTier
      && def.name === blueprint.name && def.loc === loc && s.locations[loc] && staticNpcDef(npcId)?.name === def.name)
      found.push({ castKey: b.castKey, npcId, scope: 'sect', ownerId: s.id, locationId: loc });
  }
  for (const b of CHAPTER2_REGION_CAST) {
    if(b.npcId!==npcId)continue;
    const def = staticNpcDef(b.npcId), blueprint = CHAPTER2_REMAINING_CAST.find(x => x.key === b.castKey && x.scope === 'region');
    if (b.npcId === npcId && blueprint && def?.id === npcId && def.name === blueprint.name && def.loc === b.locationId
      && LOCATIONS[b.locationId]) found.push({ ...b, scope: 'region' });
  }
  return found.length === 1 ? found[0] : undefined;
}
/** Restore saved rows first. Missing tier2 roles are only inserted by sync, after old dynamic restoration. */
export function deferredChapter2Cast(npcId: string): boolean {
  return !!configuredChapter2Cast(npcId) && staticNpcDef(npcId)?.tier === 2;
}
const castIds = () => [...Object.values(SECTS).flatMap(s => (s.publicCast ?? []).map(b => b.npcId)), ...CHAPTER2_REGION_CAST.map(b => b.npcId)];
export function syncChapter2Cast(w: WorldState): string[] {
  const added: string[] = syncMissingStaticNpcs(w);
  for (const id of castIds()) {
    const c = configuredChapter2Cast(id), d = staticNpcDef(id);
    if (!c || !d || w.npc[id]) continue; // includes departed: never resurrect or reset existing state
    if (d.tier === 2 && tier2Count(w) >= TIER2_CAP) continue;
    w.npc[id] = { loc: c.locationId, mood: 50, last: -1, moved: 0 };
    markNpcChanged(w, id); added.push(id);
  }
  return added;
}
/** Visible at the bound public location; no hidden-area names or remote cast availability are projected. */
export function chapter2CastCapacityNote(w: WorldState, p: Player): string {
  const names = castIds().filter(id => {
    const c = configuredChapter2Cast(id);
    return c?.locationId === p.loc && !w.npc[id] && deferredChapter2Cast(id)
      && !chapter2CastRefusal(w, p, id);
  }).map(id => staticNpcDef(id)!.name);
  return names.length ? names.join('、') + '暂未到场，请稍后再来。' : '';
}
/** The server validates sect identity AND physical visibility; forged client locations do not grant access. */
export function chapter2CastRefusal(w: WorldState, p: Player, id: string): string {
  const c = configuredChapter2Cast(id);
  if (!c) return '';
  if (c.scope === 'sect' && (selectedSectId(p) !== c.ownerId || !isSectMember(p))) return '须完成本宗入宗手续，才能向本宗人物问话。';
  return locationRefusal(p, p.loc);
}
function visibleContent(w: WorldState, p: Player, id: string) {
  const c = configuredChapter2Cast(id), st = w.npc[id];
  if (!c || !st || st.departed || st.loc !== p.loc || chapter2CastRefusal(w, p, id)) return undefined;
  return chapter2PublicContentFor({ scope: c.scope, ownerId: c.ownerId, bindings: { [c.castKey]: id } },
    { scope: c.scope, ownerId: c.ownerId, npcId: id });
}
export function chapter2CastTopics(w: WorldState, p: Player, id: string) {
  const content = visibleContent(w, p, id);
  if (!content) return [];
  const topics = content.topics.map(t => ({ key: 'cast:' + t.key, label: t.label, text: t.words[0]! }));
  const extra = CH2_EXTRA_PUBLIC_TOPICS[content.castKey];
  if (extra) topics.push({ key: 'cast:' + extra.key, label: extra.label, text: extra.words[0]! });
  /* ★ C2-48b：事迹转述话题（说话人闭集见 data/deed-retell；答案由规则从事迹账公示白名单实时生成，不是静态话题） */
  if (isRetellVoice(configuredChapter2Cast(id)?.castKey)) topics.push({ key: 'cast:retell', label: RETELL_TOPIC_LABEL, text: RETELL_WORDS[0]! });
  return topics;
}
/** Subject-specific public duties. Nothing here asserts a private occurrence, person, price or schedule. */
const REPLIES: Readonly<Record<string, readonly [string, string]>> = {
  luyuanzhou: ['小比的事，到本宗小比场当面留心。场上的事，还是得自己看。', '修炼靠自己用功。别耽误我修炼。'],
  yezhiqiu: ['坊市买卖要当面问清；没亲眼见过的门路，我不替你作保。', '要收什么货，得问正在收货的人。别把一句传话当成买卖已经谈妥。'],
  hanzhao: ['日常当值的安排，请向本宗负责的人当面核对；我不代别人报排班。', '师弟有心了。同门之间，照规矩说话便是。'],
  duheng: ['人事的事，没有当面确认的，我不替人传话。', '少打听。有事就把眼前的事说明白。'],
  wenshuyao: ['这里是本宗主峰。往来还须遵守本宗的门禁。', '不必多礼。该办的事，按规矩办。'],
  guisao: ['这里是膳堂。吃饭最要紧。', '吃饭归吃饭，别人的来去时辰，我不替人传。'],
  qinsu: ['查问的事，未经公开确认，我不能替执法堂传话。', '门规须守。具体条文，以本宗公开的门规为准。'],
  linmu: ['我在本宗后山边缘守着。来往按本宗规矩。', '别往里走了。边缘能走，不等于禁地深处也能进。'],
  huzhanggui: ['好货不等人。买卖要当面看清货、问清价。', '材料买卖要认正在收货的人；价格和收货种类，问他本人。'],
  laoge: ['草药要看眼前实物；没见到的变化，我不替山里作证。', '山里的东西，拿够就行。采药先顾脚下。']
};
export function chapter2CastReply(w: WorldState, p: Player, id: string, text: string): string | undefined {
  const content = visibleContent(w, p, id), c = configuredChapter2Cast(id);
  if (!content || !c) return undefined;
  /* ★ C2-48b：打听近来的事 ⇒ 转述公示白名单里的事迹（本宗成员才走到这里；匿名就是匿名） */
  if (isRetellVoice(c.castKey) && wantsRetell(text)) { const r = deedRetellFor(w, p, c.castKey); if (r) return '“' + r.line + '”'; }
  const extra = CH2_EXTRA_PUBLIC_TOPICS[c.castKey];
  if (extra?.words.some(word => text.includes(word))) return extra.line;
  let chosen = -1, score = 0;
  content.topics.forEach((t, i) => { const n = t.words.filter(word => text.includes(word)).length;
    if (n > score) { chosen = i; score = n; } });
  if (chosen >= 0) return '“' + REPLIES[c.castKey]![chosen] + '”';
  const past = text ? pastReplyFor(w, id, text) : null;
  // Ordinary/unknown conversation stays on the existing social/fortune response path.
  return past?.line;
}
