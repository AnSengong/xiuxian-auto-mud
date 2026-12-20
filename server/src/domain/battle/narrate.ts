/**
 * 引擎事件 → 日志事件（C2-91 基础渲染）。
 *
 * 只说事实（谁出了什么、掉多少血、什么状态上身）；招式与野物的仙侠文案池由 C2-94 接进来。
 * audience 口径与旧战斗相同：过程一律 self（第二人称），开打 / 结局另由入口发 scene。
 */
import type { GameEvent } from '../types.ts';
import type { BattleContent, BattleEvent, BattleState, Side } from './types.ts';

export interface NarrateCtx {
  state: BattleState;
  content: BattleContent;
  loc: string;
  actor: string;
  /** 普攻命中 / 落空的那一句（入口给，比如野物的文案池）；不给 = 事实句 */
  flavor?: (side: Side, hit: boolean) => string | undefined;
  /** 每回合开头报先手（手动时给；一键打完时不报，日志与旧战斗同形） */
  headers?: boolean;
}

const who = (c: NarrateCtx, side: Side) => (side === 'player' ? '你' : c.state.enemy.name);

function abilityName(c: NarrateCtx, id?: string): string {
  if (!id) return '';
  return c.content.abilities.get(id)?.name ?? id;
}

function statusName(c: NarrateCtx, id: string): string {
  return id === 'guard' ? '防御' : c.content.statuses.get(id)?.name ?? id;
}

export function narrate(c: NarrateCtx, evs: readonly BattleEvent[]): GameEvent[] {
  const at = { loc: c.loc, actor: c.actor, audience: 'self' as const };
  const out: GameEvent[] = [];
  const push = (t: GameEvent['t'], text: string) => out.push({ t, text, ...at });
  /* 普攻那一下的文风：act(attack) 不单独成句，留给紧跟着的命中 / 落空 */
  const swing: Record<Side, boolean> = { player: false, enemy: false };
  const flavored = (side: Side, hit: boolean): boolean => {
    if (!swing[side] || !c.flavor) return false;
    swing[side] = false;
    const line = c.flavor(side, hit);
    if (!line) return false;
    push('combat_hit', line);
    return true;
  };
  for (const e of evs) {
    switch (e.t) {
      case 'round_start':
        if (c.headers) push('combat', '—— 第 ' + e.round + ' 回合 · ' + (e.first === 'player' ? '你抢到先手' : c.state.enemy.name + '抢到先手') + ' ——');
        break;
      case 'dot':
        push('damage', who(c, e.unit) + '受「' + statusName(c, e.status) + '」所伤，' + (e.dmg > 0 ? '掉了 ' + e.dmg + ' 点气血' : '被护盾挡下') + '。');
        break;
      case 'skip':
        push('combat_hit', who(c, e.unit) + '被「' + statusName(c, e.status) + '」所制，这一回合动弹不得。');
        break;
      case 'act':
        swing[e.unit] = e.cmd === 'attack';
        if (e.cmd === 'attack' && c.flavor) break;
        if (e.cmd === 'ability') push('combat_hit', who(c, e.unit) + '施展「' + abilityName(c, e.ability) + '」。');
        else if (e.cmd === 'defend') push('combat_hit', who(c, e.unit) + '沉身守住门户。');
        else if (e.cmd === 'flee') push('combat_hit', who(c, e.unit) + '寻机抽身。');
        else push('combat_hit', who(c, e.unit) + '出手一击。');
        break;
      case 'miss':
        if (!flavored(e.unit, false)) push('combat_hit', who(c, e.unit) + '这一下落了空。');
        break;
      case 'damage':
        flavored(e.unit, true);
        push('damage', who(c, e.target) + '受到 ' + e.dmg + ' 点伤' + (e.edge ? '（五行相克）' : '') + (e.absorbed > 0 ? '（护盾挡下 ' + e.absorbed + '）' : '') + '。');
        break;
      case 'heal':
        push('good', who(c, e.target) + '回复 ' + e.amount + ' 点气血。');
        break;
      case 'mp_restore':
        if (e.target === 'player') push('good', '你回复 ' + e.amount + ' 点灵力。');
        break;
      case 'shield':
        push('good', who(c, e.target) + '身周护盾' + (e.refreshed ? '重新凝实' : '成形') + '（' + e.amount + '）。');
        break;
      case 'status_applied':
        push(e.target === 'player' ? 'bad' : 'good', who(c, e.target) + '身上多了「' + statusName(c, e.status) + '」。');
        break;
      case 'status_resisted':
        /* ★ D-COMBAT-DEPTH-01：应对成功要看得见 —— 说清是护盾吃住了（这是战报摘要里必须保留的「为什么」） */
        if (e.reason === 'shield') push('good', who(c, e.target) + '的护盾吃住了这一击，「' + statusName(c, e.status) + '」没能沾身。');
        else push('combat_hit', who(c, e.target) + '没有被「' + statusName(c, e.status) + '」制住。');
        break;
      case 'status_removed':
        if (e.status !== 'guard' && e.reason !== 'consumed') push('sys', who(c, e.unit) + '身上的「' + statusName(c, e.status) + '」' + (e.reason === 'dispel' ? '被驱散了' : '散了') + '。');
        break;
      case 'flee_failed':
        /* 「没走成」要看得见：死亡风险的可见面（2026-09-26 用户口径） */
        push('bad', e.unit === 'player' ? '你想抽身，却被对手的攻势缠住 —— 这一下没走成。' : who(c, e.unit) + '没能走脱。');
        break;
      case 'down':
        /* ⚠️ 不用 unit_died：那是**结算**发的现场事实（scene + foeKind + beastKey，T-018 / T-098）；
           这里只是过程叙述。入口有自己的结局句（flavor 在场）⇒ 不再重复。 */
        if (!c.flavor) push('combat', e.unit === 'player' ? '你撑不住了。' : c.state.enemy.name + '倒下了。');
        break;
      case 'mp_cost':
      case 'item_used':
      case 'battle_end':
        /* 数值在状态栏 / 物品栏里看得到；结局由入口的结算说 */
        break;
    }
  }
  return out;
}
