/** NPC-LIFE-SEMANTIC-01: duties resolve from sect configuration; this module only reads rules. */
import type { GameState } from '../types.ts';
import { SECTS, type SectConfig, type SectRole } from '../data/sects.ts';
import { configuredChapter2Cast, chapter2CastReply, chapter2CastRefusal } from '../chapter2-cast.ts';
import { sectDutyReplyFor } from '../sect-duty-talk.ts';
import { playerSectConfig } from '../sect-economy.ts';
import { sectRankOf } from '../sect-membership.ts';
import { CH2_DUTY_PUBLIC_TOPICS, CH2_EXTRA_PUBLIC_TOPICS } from '../data/ch2-cast-public-extension.ts';
import { CHAPTER2_NPC_PUBLIC_CONTENT } from '../data/ch2-npc-public-content.ts';
import type { DutyIntentId, DutyProfile, IntentId } from './catalog.ts';

interface DutyBinding { profile: DutyProfile; cfg: SectConfig }
function dutyBinding(npc: string): DutyBinding | undefined {
  const bound = Object.values(SECTS).filter(cfg => Object.values(cfg.roles).includes(npc));
  if (bound.length > 1) return;
  if (bound.length === 1) {
    const cfg = bound[0]!;
    // Keep the authoritative duty reader's precedence when two roles share one person.
    const order: SectRole[] = ['lecturer', 'librarian', 'officer', 'gardener', 'miner', 'forger', 'pillVendor'];
    const role = order.find(key => cfg.roles[key] === npc);
    if (role === 'lecturer' || role === 'gardener' || role === 'miner') return { profile: role, cfg };
    return;
  }
  const cast = configuredChapter2Cast(npc);
  if (cast?.scope === 'sect' && cast.castKey === 'guisao') {
    const cfg = SECTS[cast.ownerId];
    if (cfg) return { profile: 'canteen', cfg };
  }
}
export function npcDutyIntentProfile(npc: string): DutyProfile | undefined { return dutyBinding(npc)?.profile; }
export function isDutyProfile(profile: string): profile is DutyProfile {
  return profile === 'gardener' || profile === 'miner' || profile === 'lecturer' || profile === 'canteen';
}
/** Existing topic buttons and literal public keywords retain their original routing and bytes. */
export function isLegacyNpcDutyTopic(npc: string, text: string): boolean {
  const binding = dutyBinding(npc);
  if (!binding) return false;
  const literal = text.trim().replace(/[。!！?？]+$/u, '');
  if (!literal) return false;
  if (binding.profile === 'canteen') {
    const content = CHAPTER2_NPC_PUBLIC_CONTENT.find(row => row.castKey === 'guisao');
    const extra = CH2_EXTRA_PUBLIC_TOPICS.guisao;
    return !!content?.topics.some(topic => topic.label === literal || topic.words.includes(literal))
      || !!extra && (extra.label === literal || extra.words.includes(literal));
  }
  return CH2_DUTY_PUBLIC_TOPICS[binding.profile].some(topic => topic.label === literal || topic.words.includes(literal))
    // This is an existing shared facility topic, including when addressed to the other facility worker.
    || (binding.profile === 'gardener' || binding.profile === 'miner')
      && /^(?:药田|灵矿|灵脉)(?:建设|等级)?$/.test(literal);
}
const CANONICAL: Readonly<Record<DutyIntentId, { profile: DutyProfile; text: string; route?: string }>> = {
  garden_harvest: { profile: 'gardener', text: '药田', route: '「药田」' },
  garden_work: { profile: 'gardener', text: '照料', route: '「宗门日常」' },
  mine_work: { profile: 'miner', text: '灵矿', route: '「宗门日常」' },
  mine_stipend: { profile: 'miner', text: '灵脉', route: '「俸禄与勤务」' },
  lecture_intro: { profile: 'lecturer', text: '入门', route: '「入门第一天」' },
  lecture_study: { profile: 'lecturer', text: '功法', route: '「传功堂 · 基础功法」' },
  canteen_duty: { profile: 'canteen', text: '膳堂' },
};
export function npcDutyIntentReply(s: GameState, npc: string, intent: IntentId, text: string): string | null {
  const row = CANONICAL[intent as DutyIntentId], binding = dutyBinding(npc), present = s.world.npc[npc];
  if (!row || !binding || row.profile !== binding.profile || !present || present.departed || present.loc !== s.player.loc) return null;
  if (playerSectConfig(s.player)?.id !== binding.cfg.id || !sectRankOf(s.player))
    return '“宗门事务须先核对本宗身份。合资格的新人可在事务堂办理登记。”';
  if (binding.profile === 'canteen') {
    if (chapter2CastRefusal(s.world, s.player, npc)) return null;
    const legacy = isLegacyNpcDutyTopic(npc, text);
    const line = chapter2CastReply(s.world, s.player, npc, legacy ? text : row.text);
    // One closed consultation intent: retain its limitation across rule-context follow-ups.
    return line ? line + (legacy ? '' : ' 眼下没有领取饭食的办理入口。') : null;
  }
  if (isLegacyNpcDutyTopic(npc, text)) return sectDutyReplyFor(s, npc, text);
  const line = sectDutyReplyFor(s, npc, row.text);
  if (!line) return null;
  return line + ' 打开「手记」→「宗门事务」→' + row.route
    + '查看现有办理入口；领取、交付或消耗须由你确认，再按原规则核对。';
}
