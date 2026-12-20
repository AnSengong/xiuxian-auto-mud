/**
 * REST —— 歇息。**3 耗时**（跨 3 个 tick，所以周期判定必须逐 tick 跑，见 kernel.afterAction）。
 * 函数体迁移自 domain/actions.ts，逻辑一字未改。
 */
import type { GameEvent, GameState } from '../types.ts';
import { LOCATIONS } from '../world-data.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { restCooldownLeftMs, restStamina } from '../stamina.ts';
import { mpNameOf } from '../data/foundation.ts';

function doRest(state: GameState, events: GameEvent[]): void {
  const p = state.player;
  const l = LOCATIONS[p.loc]!;
  const safe = l.tag === '镇';
  /* ★ T-174b：真实时间模型下歇息不再「跳过 3 个时辰」（那会把全服的世界往前推）⇒ 回血 + 回精力立刻生效，
     整次歇息带 1 分钟冷却 —— 否则连点歇息就是无限回血。冷却中 ⇒ 一句话，什么都不动、不算成立。 */
  if (state.now !== undefined) {
    const left = restCooldownLeftMs(p, state.now);
    if (left > 0) {
      events.push({ t: 'sys', text: '刚歇过一阵，再坐也缓不过来 —— 约 ' + Math.ceil(left / 1000) + ' 秒后再歇。', loc: p.loc, actor: p.id });
      return;
    }
  }
  const hp = Math.round(p.hpMax * (safe ? 0.5 : 0.3));
  const mp = Math.round(p.mpMax * (safe ? 0.5 : 0.3));

  const beforeHp = p.hp, beforeMp = p.mp;
  p.hp = Math.min(p.hpMax, p.hp + hp);
  p.mp = Math.min(p.mpMax, p.mp + mp);
  const gainedHp = p.hp - beforeHp, gainedMp = p.mp - beforeMp;

  events.push({
    t: 'sys',
    text: safe ? '你寻了处屋檐，闭眼靠着。街上人声断续。' : '你在背风处坐下，把剑横在膝上，没敢睡实。',
    loc: p.loc, actor: p.id
  });
  events.push({ t: 'good', text: '气血 +' + gainedHp + '（' + beforeHp + '→' + p.hp + '），' + mpNameOf(p) + ' +' + gainedMp + '（' + beforeMp + '→' + p.mp + '）', loc: p.loc, actor: p.id });
  /* ★ T-174a：精力生效时（runtime 注入 `now`），歇息还回一口精力 —— 带冷却，否则连点歇息就是无限精力 */
  if (state.now !== undefined) {
    const got = restStamina(p, state.now);
    events.push(got > 0
      ? { t: 'good', text: '精力 +' + got, loc: p.loc, actor: p.id }
      : { t: 'sys', text: '精力 +0（已满）。', loc: p.loc, actor: p.id });
  }
  if (!safe && Math.random() < 0.35) {
    events.push({ t: 'bad', text: '半梦半醒间，林子深处有什么东西在看你。', loc: p.loc, actor: p.id });
  }

  afterAction(state, events, 3);
}

registerAction('rest', doRest);
