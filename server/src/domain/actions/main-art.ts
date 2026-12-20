import { registerAction } from '../action-kernel.ts';
import { gongfaDef, hasArt, mainArtOf } from '../data/gongfa.ts';

/** Free choice among learned arts. Gateway supplies death/travel guards; no time or rewards. */
registerAction('main_art', (state, events, action) => {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const art = typeof action.name === 'string' ? gongfaDef(action.name) : undefined;
  if (!art || !hasArt(p, art.key)) {
    events.push({ t: 'bad', text: '只能将已经习得的功法设为主修。', ...at });
    return;
  }
  if (art.spell) {
    events.push({ t: 'bad', text: '《' + art.name + '》是法术，交手时施展，不能设为主修。', ...at });
    return;
  }
  const current = mainArtOf(p);
  p.flags.mainArt = art.key;
  events.push({ t: 'sys', text: current?.key === art.key
    ? '《' + art.name + '》已经是你的主修功法。'
    : '你将《' + art.name + '》设为主修，修炼倍率 ×' + art.cult + '。其他已学功法与属性加成保留。', ...at });
});
