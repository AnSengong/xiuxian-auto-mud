import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../../shared/config.ts';
import { onlyQuestItem, QUEST_ITEM_NOTICE } from '../quest-items.ts';
import { pillScene } from '../chapter-story.ts';
/**
 * USE —— 服用丹药 / 干粮。**0 耗时**（口径见 ARCHITECTURE 第六节）。
 * 函数体迁移自 domain/actions.ts，逻辑一字未改。
 *
 * 注意这里是唯一「消耗物品但不动世界时钟」的动作之一，所以**没有** afterAction。
 *
 * ★ **M7-02 追加一支：冲关丹（引气丹）**。
 *   它是「凡人 → 炼气一层」的**唯一**入口（境界 0 的修为会封顶，见 `store.gainCult`）。
 *   三件事必须按这个顺序读，否则就会出现"扣了丹却没破境"这类最坏的坏法：
 *
 *   ```
 *   ① 先问 breakThroughWithPill()  —— 三条判据**只在 store 里实现一处**，它要么写状态、要么给理由
 *   ② 有理由 ⇒ 按理由给提示，**不扣物**、立即返回
 *   ③ 没理由（= 破了）⇒ 才 removeItem() —— 于是"破境成功"与"扣掉一颗"是同一次动作的两面
 *   ```
 *
 *   ★ 判据**不在这里重复**：第一版把三条条件又抄了一遍，结果是"删掉 store 里那条功法判断"
 *   这个变异**打不红任何测试**（探针实测）。现在这里只剩"把理由翻成人话"这一件事 ——
 *   中间任何一条判据被删，定向套件都会当场变红。
 *
 *   判据一律是**结构化字段**（`ItemDef.gate` + store 的规则），没有一条是"看物品名字"。
 *   详见规格 `docs/M7-CHAPTER1-SPEC.md` §2.2。
 */
import type { GameEvent, GameState } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { breakThroughWithPill, itemCount, realmGainText, removeItem, statSnap } from '../store.ts';
import type { BreakthroughRejection } from '../store.ts';
import { text } from '../ai.ts';
import { registerAction } from '../action-kernel.ts';
import { mpNameOf } from '../data/foundation.ts';
import { foundationEntryText } from '../foundation-view.ts';
import { applyRealmPill } from '../breakthrough.ts';
import { recoveryOf } from '../recovery-view.ts';
import { applyRegionMap, regionMapNothingNewTextOf, regionMapPreviewOf, regionMapReceiptOf } from '../region-map.ts';
import { advancePlayerEventMonths, applyLongevityPill, lifespanBreakthroughNote, longevityPillOf, playerAgeViewOf } from '../age-lifespan.ts';

/**
 * 冲关被拒时的**文案**（规则在 store，人话在这里）。
 *
 * `not_full` 要带上具体进度（`10/30`）—— 玩家看到的是"还差多少"，
 * 而不是"条件不满足"这种什么都没说的句子。
 */
const GATE_REJECT: Record<BreakthroughRejection, {
  t: 'sys' | 'bad';
  text: (p: { cult: number; cultNeed: number }) => string;
}> = {
  not_mortal: { t: 'sys', text: () => '你已入了炼气，此丹于你无用。' },
  no_art: { t: 'bad', text: () => '你还不会引气之法，丹丸下去也冲不开那道门。' },
  not_full: {
    t: 'sys',
    text: (p) => '气尚未蓄满（' + p.cult + '/' + p.cultNeed + '）。再坐几日，等它满了再说。'
  }
};

function doUse(state: GameState, events: GameEvent[], name: string, replace = false): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  if (name && onlyQuestItem(p, name)) { events.push({ t: 'bad', text: QUEST_ITEM_NOTICE, ...at }); return; }
  const def = ITEMS[name];
  if (!def || def.type !== 'use') {
    events.push({ t: 'sys', text: '此物不可用。', ...at });
    return;
  }
  if (!itemCount(p, name)) {
    events.push({ t: 'bad', text: '你身上没有' + name + '。', ...at });
    return;
  }

  if (def.realmPill) {
    events.push({ t: 'sys', text: applyRealmPill(p, name, replace), ...at, audience: 'self', memo: true });
    return;
  }
  if (longevityPillOf(name)) {
    const res = applyLongevityPill(p, state.world.day, name);
    if (!res.ok) {
      events.push({
        t: 'sys',
        text: `药力已尽（已借凡丹延寿满 ${res.cap} 年），再服${name}亦难续命，唯破境方可再延天年；此次未消耗丹药。`,
        ...at, audience: 'self'
      });
      return;
    }
    removeItem(p, name, 1);
    events.push({
      t: 'good',
      text: `你服下${name}，只觉一股温润生机沉入肺腑。寿元增加 ${res.granted} 年（${res.before.lifespanMax}→${res.after.lifespanMax} 岁，余寿 ${res.after.remainingYears} 年）；剩余 ${itemCount(p, name)} 份。`,
      ...at, audience: 'self', memo: true
    });
    return;
  }
  /* ---- ★ M7-02：冲关丹（引气丹）---- */
  if (def.gate === 'qi') {
    /* ★ 顺序不可换：**先问能不能破**（三条判据只在 store 里实现一处），
       有理由就只给提示、**不扣物**、立刻返回；没理由才是"破了"，那时才扣丹。 */
    const before = statSnap(p);
    const beforeAge = playerAgeViewOf(p, state.world.day);
    const rejected = breakThroughWithPill(p, state.now ?? state.world.tick);
    if (rejected) {
      const msg = GATE_REJECT[rejected];
      events.push({ t: msg.t, text: msg.text(p), ...at });
      return;
    }
    removeItem(p, name, 1);

    events.push({ t: 'sys', text: '你服下' + name + '，药力直沉丹田。', ...at, journalOnly: true });
    advancePlayerEventMonths(p, state.world.day, 3);
    const lifeNote = lifespanBreakthroughNote(beforeAge, p, state.world.day);
    events.push({ t: 'epic', text: storyEnabled ? pillScene(p) + '\n\n' + foundationEntryText(p) : '丹药生效，境界提升至炼气一层。', ...at, memo: true, chapterScene: true });
    events.push({
      t: 'good', text: realmGainText(before, p) + (lifeNote ? '；' + lifeNote : ''), ...at, memo: true   /* ★ T-176：说出长了多少 */
    });
    /*
     * ★ T-089（F-1）的可见性口径在这里同样成立：**破境是公共可见的高信号行为** ——
     * 与 `actions/cultivate.ts` 的破境补同一条**第三人称**目击事件 + `semantic`。
     * 破境的**原因**（坐上去的 / 吃丹过去的）是玩家私事，不必让旁观者知道；
     * 但"有人在破境"这件事，同地点的 NPC 应当看得懂。
     */
    events.push({
      t: 'epic',
      text: p.name + '周身忽然鼓荡起一股气，隔着老远也觉得发闷。',
      loc: p.loc,
      actor: p.id,
      audience: 'scene',
      othersOnly: true,          /* ★ T-173：写给旁人看的；本人已有「（境界提升）」那两条 */
      semantic: { kind: 'breakthrough' }
    });
    return;
  }

  /* ---- ★ MAP-COG-2：区域简图（**先算新增、再决定扣不扣**）----
     顺序与冲关丹同一条纪律：①先问图上还有多少没记下的；②已尽知 ⇒ 只回一句话、**不扣物**、
     立刻返回；③有新增才写认知 + 扣掉一张。于是"扣了图没展开"与"展开了没扣图"都进不去。 */
  if (def.regionMap) {
    const preview = regionMapPreviewOf(p, name);
    if (!preview || preview.none) {
      events.push({ t: 'sys', text: regionMapNothingNewTextOf(name), ...at });
      return;
    }
    applyRegionMap(p, name);
    removeItem(p, name, 1);
    events.push({
      t: 'good',
      text: regionMapReceiptOf(preview) + '（新增 ' + preview.places.length + ' 处地点、'
        + preview.roads + ' 段路；余 ' + itemCount(p, name) + ' 份。）',
      ...at, memo: true
    });
    return;
  }

  const beforeHp = p.hp, beforeMp = p.mp;
  const recovery = recoveryOf(p, name);
  removeItem(p, name, 1);
  if (recovery) {
    p.hp = Math.min(p.hpMax, p.hp + recovery.hp);
    p.mp = Math.min(p.mpMax, p.mp + recovery.mp);
    const changes = [recovery.hp ? '气血 +' + (p.hp - beforeHp) + '（' + beforeHp + '→' + p.hp + '）' : '',
      recovery.mp ? mpNameOf(p) + ' +' + (p.mp - beforeMp) + '（' + beforeMp + '→' + p.mp + '）' : ''].filter(Boolean).join('，');
    events.push({ t: 'good', text: (def.food ? '你啃了' + name + '，肚子不叫了。' : '你服下' + name + '。') + '本次' + changes + '；剩余 ' + itemCount(p, name) + ' 份。', ...at });
  }
}

registerAction('use', (state, events, action) => doUse(state, events, action.name ?? '', action.text === 'replace'));
