import { QUEST_ITEM_NOTICE } from './quest-items.ts';
/** T-205：只读交互投影，动作与结算沿用既有Action Gateway。 */
import { enhancementOf } from './enhancement-bonus.ts';
import type { Player } from './types.ts';
import { ITEMS } from './world-data.ts';
import { GONGFA, pendingArts, artAccessRefusal } from './data/gongfa.ts';
import { isEquipped, slotOfItem, SLOT_NAMES } from './data/item-slots.ts';
import { stageRequirementRefusal } from './cultivation/stage-access.ts';
import { KEYWORD_SILENT, KEYWORD_TOPICS } from './data/keyword-topics.ts';
import { mainlineRevealed } from './questline.ts';
import { itemGradeView } from './data/item-grades.ts';
import { recoveryOf } from './recovery-view.ts';
/* ★ MAP-COG-2：简图的"展看"标签与预计新增（服务端拼好，前端只渲染） */
import { regionMapNoteOf, regionMapPreviewOf } from './region-map.ts';
import { sectDutyTopicsOf } from './sect-duty-talk.ts';
import { configuredSectPeer } from './data/sects.ts';
import { playerSectConfig } from './sect-economy.ts';
import { sectRankOf } from './sect-membership.ts';
import { REALM_TOKEN } from './data/secret-realms.ts';
import { equipmentComparisonOf } from './equipment-comparison.ts';
import { realmEntryGuideOf } from './secret-realm/guide.ts';

const TOPIC_LABELS: Record<string, string> = {
  qingyike: '破庙那位', jiuan: '商队旧案', heifeng: '黑风寨', qingyun: '青云山',
  xiulian: '修炼', wuyi: '武艺', yao: '疗伤', yaoxiang: '药箱封条', fengfu: '封符'
};
/* ★ D-325 修订（AnSen 2026-11-03："任务没到就不该出现这些相应的案件"）：
   这些话题本质上都是《求仙》的案件线索 —— 主线还没露脸时，不把它们摆成按钮。
   求仙已完成时同样收起这组案件入口，避免在所有NPC面前反复提示旧主线。
   只收按钮，不收回答：玩家自己打出关键词，`keywordTopicOf` 照旧命中。 */
const MAINLINE_TOPIC_KEYS: ReadonlySet<string> = new Set(['qingyike', 'jiuan', 'yaoxiang', 'heifeng', 'qingyun']);
/**
 * ★ GUIDE-CLUE-02：新手期不是"没有可问的"，而是把话题换成**不剧透**的三问。
 * 问路走 `ch1ActionFactsOf` 的结构化指路（只给第一段），镇上人 / 怪事各回一句氛围话。
 * 案件细节（破庙那位、商队旧案）仍要等主线露脸 —— 三问只负责让玩家先"问得出口"。
 */
const NOVICE_TOPICS: ReadonlyArray<{ key: string; label: string; text: string }> = [
  { key: 'novice:way', label: '怎么走', text: '这附近怎么走？' },
  { key: 'novice:people', label: '镇上的人', text: '镇上都有什么人？' },
  { key: 'novice:trouble', label: '最近的怪事', text: '最近镇上有什么怪事？' }
];
export function topicsViewOf(npcId: string, p?: Player): Array<{ key: string; label: string; text: string }> {
  if (p) {
    const duty = sectDutyTopicsOf(npcId, p);
    if (duty !== undefined) return duty;
    const peer = configuredSectPeer(npcId);
    if (peer) return playerSectConfig(p)?.id === peer.sect.id && sectRankOf(p)
      ? peer.peer.keywords.map(t => ({ key: 'peer:' + t.key, label: t.words[0]!, text: t.words[0]! })) : [];
  }
  if (KEYWORD_SILENT.has(npcId) || npcId === 'limubai' || npcId === 'kaohe_zhanglao') return [];
  const gated = !!p && !mainlineRevealed(p);
  const topics = KEYWORD_TOPICS.filter(t => !t.hidden).filter(t => !p || !(
    (MAINLINE_TOPIC_KEYS.has(t.key) && (gated || (p.quests.qiuxian ?? 0) >= 11))
    || (['jiuan', 'yaoxiang'].includes(t.key) && p.flags.chapter1?.caseReported === true)
    || (t.key === 'fengfu' && p.flags.chapter1?.seal === true)
    || (t.key === 'qingyun' && (p.quests.qiuxian ?? 0) >= 11)
  )).map(t => ({ key: t.key, label: TOPIC_LABELS[t.key] ?? t.words[0]!, text: '想请教一下，' + (TOPIC_LABELS[t.key] ?? t.words[0]) + '的事。' }));
  /* ★ GUIDE-CLUE-02：主线未露脸时，把"不剧透的新手三问"排在前面（前端只显示前两个）。 */
  return gated ? [...NOVICE_TOPICS, ...topics] : topics;
}
export function inventoryViewOf(p: Player, pending:ReturnType<typeof pendingArts> = pendingArts(p)) {
  return p.items.filter(it => it.n > 0).map(it => {
    const def = ITEMS[it.name];
    const slot = slotOfItem(it.name);
    const book = Object.values(GONGFA).find(d => d.book === it.name);
    const learned = pending.find(d => d.book === it.name);
    const level = slot === 'weapon' || slot === 'armor' ? enhancementOf(p, it.name) : 0;
    const equipmentLabel = it.name + (level ? ' +' + level : '');
    const enhancementNote = level ? ` 强化+${level}：${slot === 'weapon' ? '攻伐' : '防御'}累计+${level}，装备时生效；同名共用等级。` : '';
    const equipped = it.quest === undefined && isEquipped(p, it.name);
    const recovery = recoveryOf(p, it.name);
    const mapSheet = regionMapPreviewOf(p, it.name);
    const entryNote = it.name === REALM_TOKEN && !it.quest ? ' ' + realmEntryGuideOf(p) : '';
    const actions: Array<{ label: string; disabled?: boolean; action: { type: string; name: string } }> = [];
    if (def?.type === 'use') actions.push({ label: mapSheet ? '展看' : '服用', action: { type: 'use', name: it.name } });
    if (slot) {
      /* ★ C2-98：境界不足的装备仍可查看，但不在背包里给出可点的「装备」 */
      const locked = !equipped && def?.realmReq ? stageRequirementRefusal(p, def.realmReq, def.key) : '';
      actions.push({
        label: equipped ? '卸下' : locked ? '境界不足' : '装备',
        ...(locked ? { disabled: true } : {}),
        action: { type: equipped ? 'unequip' : 'equip', name: it.name }
      });
    }
    if (learned) {
      /* ★ C2-98：灵根 / 境界不合的典籍仍可查看，但不给「参悟」的假希望 */
      const locked = artAccessRefusal(p, learned);
      actions.push({
        label: locked ? '此典籍与你无缘' : '参悟《' + learned.name + '》',
        ...(locked ? { disabled: true } : {}),
        action: { type: 'learn', name: learned.key }
      });
    }
    /* ★ AnSen 2026-10-08：丢弃（扔掉就没了）。装备中的不给这个按钮 —— 服务端也拒（`actions/drop.ts`），这里只是别让人白点 */
    if (def && !equipped) actions.push({ label: '丢弃', action: { type: 'drop', name: it.name } });
    if (it.quest) for (const a of actions) a.disabled = true;
    const key = it.quest ? JSON.stringify([it.name, it.quest.questId, it.quest.role]) : it.name;
    const custody = it.quest ? { key, custodyText: QUEST_ITEM_NOTICE, category: '任务物' } : { key };
    return { ...it, useWarning: recovery?.notice || undefined, equipmentLabel, ...(slot && !it.quest ? { comparison: equipmentComparisonOf(p, it.name) } : {}), ...(itemGradeView(it.name) ?? { grade: null, gradeName: '未知' }), desc: (def?.desc ?? book?.desc ?? '随身之物。') + enhancementNote + entryNote + (mapSheet ? ' ' + regionMapNoteOf(mapSheet) : '') + (recovery ? ' 标称恢复：' + recovery.effect + '（实际不超过上限）。' + recovery.notice : ''), category: slot ? SLOT_NAMES[slot] : def?.type === 'use' ? '消耗品' : book ? '功法书' : '材料与杂物', equipped, actions, ...custody };
  });
}
