import {chapter4ChallengeQuick} from './chapter4-challenge.ts';
/**
 * 行事栏 —— **此刻、此地、此身能做的事**（T-162 / D-186）。
 *
 * ## 为什么由服务端给
 *
 * 此前「哪些按钮出现」散在前端各处：野外能不能狩猎看地点标签、能不能服药看 `usables`、
 * 出手的对手看 `foes`、参悟看 `pendingView`……前端每处都在做"这个能不能点"的判断，
 * 而且它们住在**不同的页面**（游历 / 修行 / 更多行事）—— 玩家在野外打一轮要来回切页。
 * 现在**一张表**：服务端把此刻可做的事排好序、写好文案下发，前端只把它们摆成一排按钮，
 * 点击时把 `action` 原样交给 Action Gateway（铁律 1 / 6）。
 *
 * ## 顺序
 *
 *   1. 「建议现在做」的（`urge`）排最前：伤重时是 疗伤丹 / 歇息，有功法待参悟时是 参悟；
 *   2. 其余按固定次序：观察 · 修炼 · 闭关 · 歇息 · 探索类 · 狩猎 · 出手 · 服用。
 *
 * ⚠️ **只提示、不代办。** `urge` 只是把按钮排前、换个颜色；从不替玩家自动去做。
 * ⚠️ 判据全部复用既有规则的**同一个来源**（`tableOf` 决定能不能探、`huntable` 的地点标签、
 *    `pendingArts`、`ITEMS` 的类型）—— 这里不另立第二套"能不能"。被拒的动作仍由动作自己回答。
 * ⚠️ 本模块**只读**：不改玩家、不改世界、不掷骰。
 */
import { visitorAt, visitorLedgerOf } from './visitor-activity.ts';
import type { Player } from './types.ts';
import { STAMINA_COST } from './stamina.ts';
import { ITEMS, LOCATIONS } from './world-data.ts';
import { pendingArts } from './data/gongfa.ts';
import { tableOf } from './data/explore-tables.ts';
import { hasMortalArt, martialXpOf } from './chapter1.ts';
import { MARTIAL_FORMS, MARTIAL_XP_MAX } from './data/chapter1.ts';
import { trainingPlaceOf } from './training-place.ts';
import { recoveryOf } from './recovery-view.ts';
import { TRIAL_LOC, TRIAL_FOE_NAME } from './sect-trial.ts';
import { TRIAL_ROUNDS } from './combat.ts';
/* ★ MAP-COG-2：简图不是"服用" —— 行事栏的标签与提示也要认图（否则会出现"服用 简图"） */
import { regionMapPreviewOf, regionMapShortNoteOf } from './region-map.ts';

/** `urge` = 建议现在做（排前、换色）；`danger` = 要动手；其余 `normal` */
type QuickTone = 'normal' | 'urge' | 'danger';

export interface QuickAction {
  /** 稳定键（前端 `v-for` 用；测试按它找） */
  key: string;
  label: string;
  /** 一句小字：耗几个时辰 / 威胁档位 / 剩几个 */
  hint: string;
  tone: QuickTone;
  /** T-227：只读用途分类，前端不按物品名称猜恢复效果。 */
  usePurpose?: 'recovery' | 'other';
  /** 点击时**原样**交给 `POST /action` 的意图 */
  action: { type: string; name?: string; id?: string; text?: string };
}

/** 伤势"重"的判据：气血不足一半 ⇒ 疗伤 / 歇息排到最前。只用于排序与配色，不影响任何结算 */
const HURT_RATIO = 0.5;

/** 闭关最长几个时辰 —— 与 `actions/meditate.ts` 共用同一个数（只写一处） */
export const MEDITATE_MAX_HOURS = 3;

export function quickActionsOf(
  p: Player,
  foes: ReadonlyArray<{ name: string; threat: string; tier?: string }>
): QuickAction[] {
  const loc = LOCATIONS[p.loc];
  const wild = loc?.tag === '野' || loc?.tag === '山';
  const hasArts = Array.isArray(p.arts) && p.arts.length > 0;
  const hurt = p.hpMax > 0 && p.hp < p.hpMax * HURT_RATIO;

  const list: QuickAction[] = [];
  /* ★ T-174a：耗精力的行事在提示里标出来（数值唯一出处 `stamina.STAMINA_COST`，这里只读不写）。
     ★ T-174b：动作不再耗世界时辰 ⇒ 小字里不再写「N 时辰」，只写精力。 */
  const sp = (t: keyof typeof STAMINA_COST): string => '精力 ' + (STAMINA_COST[t] ?? 0);
  const add = (a: QuickAction): void => { list.push(a); };

  const challenge=chapter4ChallengeQuick(p); if(challenge) add(challenge);
  const visitor = visitorAt(p.loc);
  if (visitor && !p.flags.battle) {
    add({ key: 'visitor:info', label: '试剑规则', hint: '不授宗籍或师承', tone: 'normal', action: { type: 'visitor_spar', name: 'info', id: visitor.id } });
    const ledger = visitorLedgerOf(p, visitor);
    if (p.loc === visitor.outer.id && ledger) add({ key: 'visitor:confirm', label: '确认试剑', hint: '非致死 · 10回合 · 无资源奖励', tone: 'normal', action: { type: 'visitor_spar', name: 'confirm', id: visitor.id, text: String(ledger.sequence) } });
    if (p.loc === visitor.ring.id) add({ key: 'visitor:return', label: '返回外院', hint: '不补发资源', tone: 'normal', action: { type: 'visitor_spar', name: 'return', id: visitor.id } });
  }
  add({ key: 'look', label: '观察', hint: '不耗精力', tone: 'normal', action: { type: 'look' } });
  if (trainingPlaceOf(p.loc, 'quiet')) add({
    key: 'cultivate', label: '修炼', hint: hasArts ? sp('cultivate') : '尚无功法',
    tone: 'normal', action: { type: 'cultivate' }
  });
  if (hasArts && trainingPlaceOf(p.loc, 'quiet')) {
    add({
      key: 'meditate', label: '闭关', hint: '连修 ' + MEDITATE_MAX_HOURS + ' 遍 · ' + sp('meditate') + ' · 被打扰即止',
      tone: 'normal', action: { type: 'meditate' }
    });
  }
  /* ★ T-176：练武 —— 学过守身三式、还没练满才出；伤重时照样出（点了会被拒并说明，比按钮消失更好懂） */
  if (hasMortalArt(p) && martialXpOf(p) < MARTIAL_XP_MAX && trainingPlaceOf(p.loc, 'martial')) {
    const xp = martialXpOf(p);
    const next = MARTIAL_FORMS.find((f) => f.need > xp)!;
    add({
      key: 'practice', label: '练武', hint: sp('practice') + ' · 熟练 ' + xp + ' / ' + next.need,
      tone: 'normal', action: { type: 'practice' }
    });
  }
  add({ key: 'rest', label: '歇息', hint: '回血 · 回精力', tone: hurt ? 'urge' : 'normal', action: { type: 'rest' } });

  for (const d of trainingPlaceOf(p.loc, 'quiet') ? pendingArts(p) : []) {
    add({ key: 'learn:' + d.key, label: '参悟《' + d.name + '》', hint: sp('learn'), tone: 'urge', action: { type: 'learn', name: d.key } });
  }

  if (tableOf(p.loc)) {
    add({ key: 'explore', label: '四下打量', hint: sp('explore'), tone: 'normal', action: { type: 'explore' } });
    add({ key: 'search', label: '细搜', hint: sp('search'), tone: 'normal', action: { type: 'search' } });
  }
  if (wild) {
    /* ★ T-176（审查 P0-3「狩猎不预告对手强弱」）：撞上什么是随机的，所以预告的是**此地最凶的那一种**。
       档位来自服务端 `threatOf`（闭集三档，按档位比较、不读文案）；前端只渲染这行小字。 */
    const rank: Record<string, number> = { '可欺': 0, '相当': 1, '凶险': 2 };
    /* ★ D-COMBAT-DEPTH-01：新号首战（flags.battleTeach）狩猎不抽「凶险」对手（actions/hunt.ts），预告也只说抽得到的那几种 */
    const huntFoes = p.flags.battleTeach === true && foes.some((f) => f.threat !== '凶险') ? foes.filter((f) => f.threat !== '凶险') : foes;
    const top = Math.max(0, ...huntFoes.map((f) => rank[f.threat] ?? 0));
    const worst = top > 0 ? huntFoes.filter((f) => (rank[f.threat] ?? 0) === top) : [];
    add({
      key: 'hunt', label: '狩猎',
      hint: sp('hunt') + (worst.length ? ' · 当心' + worst.map((f) => f.name).join('、') + '（' + worst[0]!.threat + '）' : ''),
      tone: 'normal', action: { type: 'hunt' }
    });
  }
  for (const f of foes) {
    const trialNotice = p.loc === TRIAL_LOC && f.name === TRIAL_FOE_NAME
      ? ` · 考核限${TRIAL_ROUNDS}回合，须在限时内击败石傀；开战后不能逃跑，手动与自动皆如此。未通过可恢复后再来。` : '';
    add({ key: 'fight:' + f.name, label: '出手 · ' + f.name + (f.tier ? '（' + f.tier + '）' : ''), hint: f.threat + ' · ' + sp('fight') + trialNotice, tone: 'danger', action: { type: 'fight', name: f.name } });
  }

  for (const it of p.items) {
    const def = ITEMS[it.name];
    if (it.quest !== undefined || !def || def.type !== 'use' || it.n <= 0) continue;
    const recovery = recoveryOf(p, it.name);
    const mapSheet = regionMapPreviewOf(p, it.name);
    add({
      key: 'use:' + it.name, label: (mapSheet ? '展看 ' : '服用 ') + it.name,
      hint: '剩 ' + it.n + (mapSheet ? ' · ' + regionMapShortNoteOf(mapSheet) : recovery ? ' · 标称' + recovery.effect + (recovery.notice ? ' · ' + recovery.notice : '') : ''),
      tone: hurt && def.heal ? 'urge' : 'normal', action: { type: 'use', name: it.name },
      usePurpose: def.heal || def.mp || def.food ? 'recovery' : 'other'
    });
  }

  /* 稳定分区：urge 在前，其余保持原序 */
  return [...list.filter((a) => a.tone === 'urge'), ...list.filter((a) => a.tone !== 'urge')];
}
