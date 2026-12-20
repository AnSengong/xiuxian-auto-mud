/**
 * ★ C2-48b 事迹转述（读模型）：何四 / 桂嫂只转述「合法可见」的事迹 —— 即事迹账的公示白名单。
 *
 * 合法可见 = `deeds.publicDeeds(账, 本人所属宗, 世界日)`：本宗的、七世界日内的、匿名就是匿名（留名才报名字）。
 * 本模块**不读**事迹账的内部记录（事件 id / 玩家 id / 地点 / 去重记录一律碰不到），所以无论说话人是 tier1 还是 tier2，
 * 都不可能因为转述而读到别的秘密。纯读：不写账、不写 Knowledge、不调 AI、不给数值。
 * 确定性：`hashSeed(世界种子, 说话人, 听的人, 世界日, 项)`，同一人同一天问同一位永远听到同一句 ⇒ 刷新 / 重启一致。
 */
import type { Player, WorldState } from './types.ts';
import { RETELL_VOICES, RETELL_WORDS } from './data/deed-retell.ts';
import { publicDeeds } from './deeds.ts';
import type { DeedKind } from './data/deeds.ts';
import { selectedSectId } from './sect-account.ts';
import { isSectMember } from './sect-membership.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { configuredSectPeer } from './data/sects.ts';

/**
 * 声线 key（不是 NPC id）：第二宗是纯配置复制出来的，人物 id 不同，所以对话入口各自把「这个人」解析成声线 key ——
 *   固定卡司 ⇒ 卡司 key（桂嫂 = `guisao`，见 `chapter2-cast.configuredChapter2Cast(id).castKey`）；
 *   同门 ⇒ `SectPeerConfig.retellVoice`（何四 = `hesi`，由 talk 的同门分支用 `configuredSectPeer(id)?.peer.retellVoice` 解析）。
 */
export function isRetellVoice(voiceKey: string | undefined): boolean {
  return !!voiceKey && Object.hasOwn(RETELL_VOICES, voiceKey);
}
export function wantsRetell(text: string): boolean {
  return RETELL_WORDS.some((w) => text.includes(w));
}

/** 说话人转述一句（不是转述声线 / 听的人不是本宗成员 ⇒ undefined，调用方走原来的路径）。`kind` = 转述的是哪一种事迹（没有可说的 ⇒ 无） */
export function deedRetellFor(w: WorldState, viewer: Player, voiceKey: string): { line: string; kind?: DeedKind } | undefined {
  const voice = Object.hasOwn(RETELL_VOICES, voiceKey) ? RETELL_VOICES[voiceKey] : undefined;
  if (!voice || !isSectMember(viewer)) return undefined;
  const seed = worldSeedOf(w);
  const h = (item: string) => hashSeed(seed, 'deed_retell', voiceKey, viewer.id, w.day, item);
  const lead = voice.leads[h('lead') % voice.leads.length]!;
  const deeds = publicDeeds(w.sectDeeds ?? [], selectedSectId(viewer), w.day);
  if (!deeds.length) return { line: lead + voice.empty[h('empty') % voice.empty.length]! };
  const deed = deeds[h('pick') % deeds.length]!;
  return { line: lead + deed.text + voice.tails[h('tail') % voice.tails.length]!, kind: deed.kind };
}

/** 同门（何四）：本宗成员向他打听近来的事 ⇒ 转述一句；不是本宗的同门 / 没配声线 / 没问这个 ⇒ undefined，走原来的路径 */
export function peerRetellReply(w: WorldState, viewer: Player, npcId: string, text: string): string | undefined {
  const found = configuredSectPeer(npcId);
  if (!found?.peer.retellVoice || found.sect.id !== selectedSectId(viewer) || !wantsRetell(text)) return undefined;
  const r = deedRetellFor(w, viewer, found.peer.retellVoice);
  return r ? '“' + r.line + '”' : undefined;
}
