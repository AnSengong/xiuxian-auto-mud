/**
 * C2-87 秘境的快照视图（服务端算好、前端原样渲染 —— 铁律 6：前端不查表、不算掉落、不拼文案）。
 *
 *   · 站在入口、不在秘境里 ⇒ `entrance`（来历、层数、开放、今日次数、令牌、能不能进 + 原因）；
 *   · 在秘境里 ⇒ `run`（节点进度、本次所得、下一处的预感、深入 / 离开两个按钮）。
 * 未来的节点只透露「种类的预感」，不透露对手和收获（掷定的东西不提前给）。
 */
import type { GameState, Player } from '../types.ts';
import { ITEMS } from '../world-data.ts';
import { itemCount } from '../store.ts';
import { realmExchangeRowsOf } from '../realm-exchange.ts';
import { STAMINA_COST } from '../stamina.ts';
import { REALM_TOKEN } from '../data/secret-realms.ts';
import { realmDef } from './registry.ts';
import { realmAtPlayer } from './entry.ts';
import { realmOpenState } from './open.ts';
import { activeRun, enterRefusal, runsToday } from './rules.ts';
import type { RealmNode, RealmRun } from './types.ts';

const CN = '一二三四五六七八九';
const DANGER = ['', '尚算平和', '略有凶险', '凶险', '甚为凶险', '九死一生'];

/** ★ C2-98：守境台的一件兑换（服务端算好能不能换；前端只渲染） */
export interface RealmExchangeView {
  item: string;
  name: string;
  desc: string;
  costText: string;
  ok: boolean;
  reason?: string;
  action: { type: 'realm_exchange'; id: string; name: string };
}

export interface RealmEntranceView {
  key: string;
  name: string;
  lore: string;
  levelText: string;
  dangerText: string;
  openText: string;
  dailyText: string;
  tokenText: string;
  costText: string;
  ok: boolean;
  reason?: string;
  action: { type: 'secret_enter'; id: string };
  /** ★ C2-98：入口守境台兑换（灵石 + 本秘境材料） */
  exchange: RealmExchangeView[];
}

export interface RealmNodeView { label: string; state: 'done' | 'current' | 'ahead'; tier?: string }

export interface RealmRunView {
  id: string;
  name: string;
  at: number;
  total: number;
  nodes: RealmNodeView[];
  gotText: string;
  nextHint: string;
  inBattle: boolean;
  costText: string;
  step: { type: 'secret_step'; id: string; name: string };
  leave: { type: 'secret_leave' };
  /** ★ C2-89：当前这一处是解谜 ⇒ 题面与作答按钮（答案不下发；有它时前端以作答代替「继续深入」） */
  riddle?: {
    q: string;
    options: Array<{ label: string; action: { type: 'secret_step'; id: string; name: string; text: string } }>;
    skip: { type: 'secret_step'; id: string; name: string; text: 'skip' };
  };
}

export interface SecretRealmView { entrance?: RealmEntranceView; run?: RealmRunView }

function doneLabel(n: RealmNode): string {
  return n.kind === 'gather' ? '采集' : n.kind === 'chest' ? '遗物' : n.kind === 'spring' ? '灵泉' : n.kind === 'riddle' ? '石刻' : n.tier === 'boss' ? '秘境之主' : n.tier === 'elite' ? '强敌' : '守护兽';
}

/** 下一处的「预感」：只说种类，不说对手与收获 */
function hintOf(n: RealmNode | undefined): string {
  if (!n) return '';
  if (n.kind === 'guardian') return n.tier === 'boss' ? '最深处有一股压得人喘不过气的气息。' : n.tier === 'elite' ? '前方气机凝重，似有强敌盘踞。' : '前方有兽息，怕是要动手。';
  if (n.kind === 'spring') return '前方隐约有水声，灵气湿润。';
  if (n.kind === 'riddle') return '前方一面石壁拦住了去路，壁上刻着字。';
  return '前方似有灵物的气息。';
}

/** 当前这一处若是解谜：给题面和每个选项的动作（只有服务端知道哪个对） */
function riddleView(run: RealmRun): Pick<RealmRunView, 'riddle'> {
  const r = run.nodes[run.at]?.kind === 'riddle' ? run.nodes[run.at]!.riddle : undefined;
  if (!r) return {};
  const base = { type: 'secret_step' as const, id: run.id, name: String(run.at) };
  return { riddle: { q: r.q, options: r.options.map((label, i) => ({ label, action: { ...base, text: String(i) } })), skip: { ...base, text: 'skip' } } };
}

function runView(p: Player, run: RealmRun): RealmRunView {
  const def = realmDef(run.realm);
  return {
    id: run.id, name: def?.name ?? '秘境', at: run.at, total: run.nodes.length,
    nodes: run.nodes.map((n, i) => i < run.at
      ? { label: doneLabel(n), state: 'done', ...(n.tier ? { tier: n.tier } : {}) }
      : { label: i === run.at ? '前方' : '？', state: i === run.at ? 'current' : 'ahead' }),
    gotText: (run.got.map((g) => g.item + (g.n > 1 ? '×' + g.n : '')).concat(run.stones > 0 ? ['灵石 ' + run.stones] : [])).join('、') || '尚无',
    nextHint: hintOf(run.nodes[run.at]),
    inBattle: !!p.flags.battle,
    costText: '深入一处耗精力 ' + (STAMINA_COST.secret_step ?? 0),
    step: { type: 'secret_step', id: run.id, name: String(run.at) },
    leave: { type: 'secret_leave' },
    ...riddleView(run)
  };
}

export function secretRealmViewOf(state: GameState): SecretRealmView | null {
  const p = state.player;
  const run = activeRun(p);
  if (run) return { run: runView(p, run) };
  const def = realmAtPlayer(p);
  if (!def) return null;
  const reason = enterRefusal(state, def);
  const used = runsToday(p, def.key, state.world.day);
  return {
    entrance: {
      key: def.key, name: def.name, lore: def.lore,
      levelText: def.levels[0] === def.levels[1] ? '炼气' + CN[def.levels[0] - 1] + '层' : '炼气' + CN[def.levels[0] - 1] + '至' + CN[def.levels[1] - 1] + '层',
      dangerText: DANGER[def.danger] ?? '',
      openText: realmOpenState(def.open, state.world, p).text,
      dailyText: '今日已入 ' + used + ' / ' + def.daily + ' 次',
      tokenText: REALM_TOKEN + '：' + itemCount(p, REALM_TOKEN) + ' 枚',
      costText: '入境耗' + REALM_TOKEN + '一枚、精力 ' + (STAMINA_COST.secret_enter ?? 0),
      ok: !reason, ...(reason ? { reason } : {}),
      action: { type: 'secret_enter', id: def.key },
      exchange: realmExchangeRowsOf(state, def.key).map((row) => ({
        item: row.item, name: row.item,
        desc: ITEMS[row.item]?.desc ?? '',
        costText: row.costText, ok: row.ok, ...(row.reason ? { reason: row.reason } : {}),
        action: { type: 'realm_exchange', id: def.key, name: row.item }
      }))
    }
  };
}
