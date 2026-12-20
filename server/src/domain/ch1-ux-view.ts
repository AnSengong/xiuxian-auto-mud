/** UX第二批：复用任务/认知/事件的只读投影，零IO、零状态写入。 */
import type { ExitDir, GameEvent, Player } from './types.ts';
import type { QuestGuidance } from './questline.ts';
import type { Ch1Affair, Ch1Navigation, Ch1RewardReceipt } from '../shared/ch1-ux.ts';
import { LOCATIONS } from './world-data.ts';
import { SIDEQUEST_LINES } from './data/sidequests.ts';
import { CHAPTER_TALKS } from './data/chapter1.ts';
import { isPlaceKnown, isRouteKnown, exitNameOf } from './map-cognition.ts';
import { visitedRoute } from './travel.ts';
import { locationRefusal } from './location-danger.ts';

const CH1_PLACES = new Set(['zhenzhong', 'jiushi', 'tiepu', 'yaopu', 'beimen', 'guandao', 'shanlin', 'pomeao',
  'shanxia', 'qingyun_men', 'qingyun_yantai', 'qingyun_shilian', 'qingyun_dian', 'dongyi', 'qinghedu', 'hewan', 'wangyunpo']);
const CH1_NPCS = new Set([...CH1_PLACES].flatMap(id => LOCATIONS[id]?.npcs ?? []));
const SIDE_LINES = new Set(SIDEQUEST_LINES.map(s => s.line));
const DIRS: readonly ExitDir[] = ['n', 'e', 's', 'w'];
const DIR_NAME: Record<ExitDir, string> = { n: '北', e: '东', s: '南', w: '西' };
interface QuestViewInput {
  id: string; issuerNpcId: string; issuerName: string; state: string; accepted: boolean;
  premise: string; objectives: Array<{ text: string; done: boolean }>;
}
export function ch1AffairsOf(guidance: readonly QuestGuidance[], quests: readonly QuestViewInput[]): Ch1Affair[] {
  const fixed = guidance.filter(g => g.line === 'qiuxian' || g.line === 'churujianghu' || SIDE_LINES.has(g.line))
    .map(g => ({ key: 'line:' + g.line, line: g.line,
      category: (g.line === 'qiuxian' ? '主线' : g.line === 'churujianghu' ? '入门线索' : '固定支线') as Ch1Affair['category'],
      title: g.title, detail: g.hint }));
  const dynamic = quests.filter(q => q.accepted && q.state === 'active' && CH1_NPCS.has(q.issuerNpcId))
    .map(q => ({ key: 'quest:' + q.id, questId: q.id, category: '动态委托' as const, title: q.issuerName + '的委托',
      detail: q.objectives.filter(o => !o.done).map(o => o.text).join('；') || q.premise }));
  return [...fixed, ...dynamic];
}

/** 只展开已知且实际存在的连接；不知道中间走法时不猜第一站。 */
export function knownFirstDir(p: Player, to: string, allowed: ReadonlySet<string> = CH1_PLACES): ExitDir | undefined {
  return knownRoute(p, to, allowed)?.[0];
}
function knownRoute(p: Player, to: string, allowed: ReadonlySet<string> = CH1_PLACES): ExitDir[] | undefined {
  const seen = new Set([p.loc]);
  const queue: Array<{ loc: string; path: ExitDir[] }> = [{ loc: p.loc, path: [] }];
  for (let i = 0; i < queue.length; i++) {
    const row = queue[i]!;
    for (const dir of DIRS) {
      const next = LOCATIONS[row.loc]?.exits[dir];
      if (!next || !allowed.has(next) || seen.has(next) || !isPlaceKnown(p, next)
        || !isRouteKnown(p, row.loc, dir) || locationRefusal(p, next)) continue;
      const path = [...row.path, dir];
      if (next === to) return path;
      seen.add(next); queue.push({ loc: next, path });
    }
  }
  return undefined;
}
export function ch1NavigationOf(p: Player): Ch1Navigation[] {
  if (!CH1_PLACES.has(p.loc)) return [];
  return [...CH1_PLACES].filter(to => to !== p.loc && isPlaceKnown(p, to)
    && !Object.values(LOCATIONS[p.loc]?.exits ?? {}).includes(to)).map(to => {
    const reason = locationRefusal(p, to);
    const oldRoute = visitedRoute(p, to); // 老档已有熟路能力保持：提示不比可执行赶路多揭示路线。
    const oldRouteOpen = oldRoute && oldRoute.every((dir, i) => {
      let at = p.loc; for (const d of oldRoute.slice(0, i + 1)) at = LOCATIONS[at]!.exits[d]!;
      return CH1_PLACES.has(at) && !locationRefusal(p, at);
    });
    const path = reason ? undefined : knownRoute(p, to) ?? (oldRouteOpen ? oldRoute! : undefined);
    const dir = path?.[0];
    const next = dir ? LOCATIONS[p.loc]?.exits[dir] : undefined;
    return { targetId: to, targetName: LOCATIONS[to]!.name,
      reason: reason || (dir ? '尚未直达，可沿已知走法先走下一站；这一步只移动到下一站。' : '知道此地，但中间走法尚未获知；可询问熟悉此路的人，或从眼前出口逐段探索。'),
      ...(dir && next ? { firstStep: { label: '先往' + DIR_NAME[dir] + '到' + exitNameOf(p, p.loc, dir), nextId: next, segments: path!.length, action: { type: 'move' as const, dir } } } : {}) };
  });
}

/** 只收已结算规则事件；不给失败/普通聊天制造奖励回执，不从UI余额差反算。 */
export function ch1RewardOf(input: {
  p: Player; events: readonly GameEvent[]; eventIds: readonly number[]; guidance: readonly QuestGuidance[]; tick: number;
}): Ch1RewardReceipt | undefined {
  const { p, events, eventIds } = input;
  const beat = events.find(e => e.actor === p.id && e.chapterBeat);
  const chapter = beat && CHAPTER_TALKS.find(c => c.key === beat.chapterBeat);
  const settled = events.filter(e => e.actor === p.id && e.outcome === 'quest_settled' && CH1_NPCS.has(e.npcId ?? ''));
  const rewards = chapter ? events.filter(e => e.actor === p.id && e.memo && e.t === 'good') : settled;
  if (!rewards.length) return undefined;
  const rewardIds = rewards.map(e => eventIds[events.indexOf(e)]).filter(id => Number.isSafeInteger(id) && id! > 0);
  if (!rewardIds.length) return undefined;
  const summary = [...new Set(rewards.map(e => e.text))];
  const canonical = chapter ? events.filter(e => e.actor === p.id && e.audience === 'self' && e.chapterScene && !e.journalOnly) : [];
  const details = canonical.flatMap(e => e.text.split('\n')).filter(text => text && !summary.includes(text));
  const next = input.guidance.find(g => g.line === chapter?.line)
    ?? input.guidance.find(g => g.line === 'churujianghu') ?? input.guidance.find(g => g.line === 'qiuxian');
  return { key: 'reward:' + rewardIds.join('-'), playerId: p.id,
    title: chapter?.label ?? '委托已办妥', locName: LOCATIONS[p.loc]?.name ?? '', tick: input.tick, summary, details,
    ...(next ? { next: { line: next.line, title: next.title, hint: next.hint } } : {}) };
}
