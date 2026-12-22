/** C2-40b/c public identity and approved public biography; no secret or numeric biography. */
import type { NpcPast } from '../types.ts';
import type { SocialProfile } from './social.ts';
import { CHAPTER2_REMAINING_CAST } from './ch2-npcs.ts';
import { CH2_PUBLIC_PASTS } from './ch2-cast-public-extension.ts';
interface PublicDetail { strangerLabel: string; desc: string; past: Omit<NpcPast, 'suite'>; social: SocialProfile }
const OBSERVATIONS: Record<string, readonly [label: string, biography: string, role: SocialProfile['role'], duty: string]> = {
  luyuanzhou: ['专心用功的外门弟子', '外门弟子，用功而少言。', 'recluse', '用功修炼'],
  yezhiqiu: ['说话嘴硬的外门弟子', '外门弟子，说话骄傲嘴硬。', 'laborer', '外门修习'],
  hanzhao: ['温和有礼的内门师兄', '内门师兄，待人温和有礼。', 'official', '内门修习'],
  duheng: ['不愿多话的内门师兄', '内门师兄，嘴硬心软。', 'official', '内门修习'],
  wenshuyao: ['少露面的核心弟子', '主峰核心弟子，性情清冷，少露面。', 'recluse', '主峰修习'],
  guisao: ['热心的膳堂厨娘', '膳堂厨娘，热心话多。', 'laborer', '照看膳堂'],
  qinsu: ['一板一眼的执法堂弟子', '执法堂弟子，做事一板一眼。', 'official', '执法堂当值'],
  linmu: ['谨慎的守山弟子', '守山弟子，说话谨慎。', 'official', '在本宗后山边缘守望'],
  huzhanggui: ['笑脸迎人的坊市掌柜', '坊市掌柜，带着外地口音，笑脸迎人。', 'shopkeeper', '照看坊市买卖'],
  laoge: ['老实的采药人', '采药人，老实，信山神。', 'laborer', '采药']
};
export const CHAPTER2_CAST_DETAILS: Readonly<Record<string, PublicDetail>> = Object.fromEntries(CHAPTER2_REMAINING_CAST.map(b => {
  const [strangerLabel, bio, role, duty] = OBSERVATIONS[b.key]!;
  return [b.key, { strangerLabel, desc: bio, social: { role, duty, busy: 0, departs: role !== 'shopkeeper' },
    past: CH2_PUBLIC_PASTS[b.key]! }];
}));
/** Install the same author content under configuration-selected IDs; never infer content from an arbitrary NPC ID. */
export function chapter2ConfiguredDetails(configs: Record<string, { publicCast?: readonly { castKey: string; npcId: string }[] }>,
  regional: readonly { castKey: string; npcId: string }[]): Array<[string, PublicDetail]> {
  return [...Object.values(configs).flatMap(c => c.publicCast ?? []), ...regional].map(b => {
    const d = CHAPTER2_CAST_DETAILS[b.castKey]; if (!d) throw new Error('Unknown public cast details'); return [b.npcId, d];
  });
}
