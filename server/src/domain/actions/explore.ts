import { LEGACY_STORY_TEXT_ENABLED as storyEnabled } from '../../shared/config.ts';
import { incidentExploreChance } from '../world-incident/consequences.ts';
import { handleChapter4Search } from '../chapter4-investigation.ts';
import { shadowScene } from '../chapter-story.ts';
/**
 * EXPLORE / SEARCH —— 探索与细搜。**explore 1 耗时 / search 2 耗时**。
 *
 * 两者的差别不是"多一点收益"，而是**方式不同**：
 *   explore 放慢脚步四下打量 —— 一次25%机会，只有摆在明面上的东西。
 *   search  蹲下身一寸寸翻过去 —— 两次独立35%机会，**且能翻出 `deep` 条目**
 *           （藏在树根下、香炉底座里的那些），另外附送一句环境线索。
 *
 * 镇 / 界与无表的去处会被**明确拒绝**且不推进时间 ——
 * "这里没什么可找的"是一句诚实的回答，比给一地鸡毛的随机产出要好。
 *
 * 衰减规则见 data/explore-tables.ts 的文件头（同物随身上限，零新状态）。
 *
 * audience 一律 `self`：翻出来的东西是我自己的发现，
 * 同地点的人不该看到"你从车辙里抠出几枚铜钱"这种第二人称句子。
 */
import type { GameEvent, GameState } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { addItem, itemCount, pick } from '../store.ts';
import { FIND_CAP, LOCATION_CLUES, tableOf } from '../data/explore-tables.ts';
import type { ExploreEntry } from '../data/explore-tables.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { maybeTriggerEncounter } from '../encounter.ts';
/* ★ 首期地图认知：观察/探索的"额外发现"（数据在 `data/map-knowledge.ts`；这里只负责落定与回执） */
import { commitDiscovery, discoverOnExplore } from '../map-cognition.ts';
import { isQuestExpired } from '../quest-proposal.ts';

/** 按权重抽一条。权重只影响手感，不影响任何数值结算 */
function pickWeighted(list: ExploreEntry[]): ExploreEntry {
  let total = 0;
  for (const e of list) total += e.weight;
  let r = Math.random() * total;
  for (const e of list) {
    r -= e.weight;
    if (r <= 0) return e;
  }
  return list[list.length - 1]!;
}

function doExplore(state: GameState, events: GameEvent[], deep: boolean): void {
  const survey=state.pgxSurvey;
  if(deep&&survey&&survey.ownerId===state.player.id&&survey.locationId===state.player.loc){
    events.push({t:'explore',text:'你依照本次课题逐处核查，完成了这里的实地调查。',actor:state.player.id,loc:state.player.loc,audience:'self',
      pgxObjective:{jobId:survey.jobId,objectiveId:survey.objectiveId},pgxDisclosure:{version:1,contentIds:survey.contentIds,ownerId:state.player.id,scope:'self'}});
    afterAction(state,events,2);return;
  }
  if (deep) {
    const investigation = handleChapter4Search(state, events);
    if (investigation !== undefined) {
      if (investigation) afterAction(state, events, 2);
      return;
    }
  }
  const p = state.player;
  const l = LOCATIONS[p.loc]!;
  const at = { loc: p.loc, actor: p.id, audience: 'self' as const };

  const table = tableOf(p.loc);
  if (!table) {
    /* 镇 / 界 / 未知地点：明确拒绝，**不推进时间** */
    events.push({
      t: 'sys',
      text: l.tag === '镇'
        ? '这条街你从小走到大，连墙根哪几块砖是活的都清楚。没什么可探的。'
        : '四下空空，翻不出什么。',
      ...at
    });
    return;
  }

  events.push({
    t: 'sys',
    text: deep ? '你蹲下身，一寸一寸地翻过去。' : '你放慢脚步，四下打量。',
    ...at
  });

  state.pgxExploration={branch:'ordinary',tableSize:table.length,spentTime:deep?2:1};
  const times = deep ? 2 : 1;
  let got = 0;

  for (let i = 0; i < times; i++) {
    /* 候选 = 还没带满的、且（细搜 或 明面上就有）的条目 */
    const cand = table.filter((e) => (!e.deep || deep) && itemCount(p, e.name) < FIND_CAP);
    if (!cand.length) break;
    if (Math.random() >= incidentExploreChance(state.world,p.loc,deep)) continue;

    const e = pickWeighted(cand);
    addItem(p, e.name, 1);
    got++;

    events.push({ t: 'explore', text: e.text, ...at });
    events.push({ t: 'good', text: '（得：' + e.name + '）', ...at, memo: true });
  }

  if (!got) {
    events.push({
      t: 'sys',
      text: table.some(e => (!e.deep || deep) && itemCount(p, e.name) < FIND_CAP)
        ? '你查过这一带，没有发现可带走的东西。'
        : '你把这一带翻遍了，随身已有的这些东西够多了，暂不再拾取。',
      ...at
    });
  }

  /* 细搜才附送线索：它不产物品、也不计入衰减 —— 因为线索读几遍都还是那几句话 */
  if (deep) {
    const clues = LOCATION_CLUES[p.loc];
    if (clues && clues.length) {
      events.push({ t: 'sys', text: pick(clues), ...at });
    }
  }

  /* ★ 首期地图认知：这一处配了「观察后发现」⇒ 第一次观察给一条明确回执；
     之后目标地点与连接都已知道 ⇒ 一个字都不再加（幂等；不掷随机数，刷新 / 连点都刷不出第二次）。 */
  const found = discoverOnExplore(p, p.loc, deep);
  if (found) events.push({ t: 'explore', text: commitDiscovery(p, found), ...at, memo: true });

  /* ★ T-121：奇遇（追加在本次所得之后；只用哈希抽签 ⇒ 上面的随机流一次都不多耗） */
  maybeTriggerEncounter(state, events, deep ? 'search' : 'explore');
  // T-220：真实调查可以发现任务痕迹，主线不依赖随机物品掉落。
  const stage = p.quests.qiuxian ?? 0;
  const ready = stage >= 2 || (!!p.flags.talked.wangzhanggui && !!p.flags.talked.xuanqingzi);
  if (storyEnabled && ((ready && stage < 3 && p.loc === 'shanlin') || (stage === 3 && p.loc === 'guandao' && deep))) {
    events.push({ t: 'explore', text: p.loc === 'shanlin' ? '你在林中辨出了旧案留下的拖行痕迹。' : '你拨开官道边的荒草，查到了旧货箱旁的断绳。', ...at });
  } else if (storyEnabled && (p.quests.churujianghu ?? 0) === 3) {
    events.push({ t: 'explore', text: '你查过周围的地形与足迹，记下了这次出镇探路的见闻。', ...at });
  }
  if (ready && stage < 11) {
    if (p.loc === 'shanlin') p.flags.chapter1 = { ...p.flags.chapter1, mainBeasts: true };
    if (p.loc === 'guandao' && deep && (p.quests.qiuxian ?? 0) >= 3) p.flags.chapter1 = { ...p.flags.chapter1, mainBox: true };
  }
  shadowScene(state, events, deep);

  if (deep) for (const q of p.flags.questLog ?? []) {
    if (q.combination?.family === 'field_inquiry' && q.combination.stage === 0 && q.combination.targetId === p.loc &&
        q.acceptedTick !== undefined && q.settledTick === undefined && q.expiredTick === undefined && q.closedTick === undefined && !isQuestExpired(state.world, q)) {
      events.push({ t: 'explore', text: `你在${l.name}完成了这份短程调查所需的细搜。`, ...at,
        questInvestigation: { questId: q.id, locId: p.loc } });
    }
  }

  afterAction(state, events, deep ? 2 : 1);
}

registerAction('explore', (state, events) => doExplore(state, events, false));
registerAction('search', (state, events) => doExplore(state, events, true));
