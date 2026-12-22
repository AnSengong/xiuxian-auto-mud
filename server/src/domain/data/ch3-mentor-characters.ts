/** Character projections from an already verified persistent mentor; no recipe changes. */
import type { MentorProfile } from '../ch3-mentor-profile.ts';
import type { NpcPast } from '../types.ts';
import type { SocialProfile } from './social.ts';
import { SOCIAL_PROFILES } from './social.ts';
import { STRANGER_LABELS } from './acquaintance.ts';
import { FIXED_CAST_PASTS } from './npc-past.ts';

const DETAILS = {
  edge: { label: '手持木剑的授业修士', duty: '指导凝锋与步法', former: '山门值守修士',
    oldEvent: '值守时见过握柄不稳导致失手，此后授课总从站稳与收手讲起。', tell: '“从前守山门，越忙越得把脚步站稳。”', catchphrase: '“先稳住这一招。”', quirk: '说话间以木剑点出脚步的位置。' },
  flame: { label: '翻着吐纳笔记的授业修士', duty: '指导吐纳与御火', former: '吐纳笔记整理人',
    oldEvent: '整理练习记录时发现气息接续与御火得失有关，此后讲授总让人先复盘。', tell: '“以前整理笔记，总得分清试过的与猜想的。”', catchphrase: '“先说气息如何接上。”', quirk: '翻到笔记页边，轻点一处旧批注。' },
  ward: { label: '在卷页旁批注的授业修士', duty: '指导培元与护体', former: '护体练习记录人',
    oldEvent: '曾逐条记下护体练习的得失，渐渐养成让弟子复述判断的习惯。', tell: '“从前记练习得失，写得明白才知道下回如何应对。”', catchphrase: '“先护住自己，再说得失。”', quirk: '把卷页抚平，留出一处空白待记。' }
} as const;

/** Called beside actual NPC registration, so disabled/unborn mentors add no phantom cast. */
export function registerMentorCharacter(profile: MentorProfile): void {
  const id = profile.binding.npcId, d = DETAILS[profile.binding.route];
  const social: SocialProfile = { role: 'official', duty: d.duty, busy: 0, departs: false };
  const past: Omit<NpcPast, 'suite'> = { former: d.former, bio: profile.binding.biography,
    oldEvent: d.oldEvent, tell: d.tell, catchphrase: d.catchphrase, quirk: d.quirk };
  Object.assign(SOCIAL_PROFILES, { [id]: social });
  Object.assign(STRANGER_LABELS, { [id]: d.label });
  Object.assign(FIXED_CAST_PASTS, { [id]: past });
}
