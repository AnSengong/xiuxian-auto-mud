/**
 * BATTLE_CMD —— 交手中出一招（C2-91 / D-285）。
 *
 * 规则全在 `battle/session.ts`；这里只把 Action 翻成指令、把拒绝原因说成人话。
 * 出招**不推进时辰**（一回合是一瞬间的事）；只记 `acted`，供 Gateway 照常收尾。
 */
import { registerAction } from '../action-kernel.ts';
import { BLOCK_TEXT, commandOfAction, submitCommand } from '../battle/session.ts';
import { CARRY_LIMIT, carriedAbilities, unlockedAbilities } from '../battle/attributes.ts';
import { battleContent } from '../battle/content.ts';

const REJECT: Record<'no_battle' | 'stale' | 'bad_command', string> = {
  no_battle: '眼下没有在交手。',
  stale: '那一招已经出过了，战况以眼前为准。',
  bad_command: '不识此招。'
};

registerAction('battle_cmd', (state, events, action) => {
  const p = state.player;
  const r = submitCommand(state, events, { battleId: action.battleId, turn: action.turn, cmd: commandOfAction(action) });
  if (!r.ok) {
    const text = r.reason in REJECT ? REJECT[r.reason as keyof typeof REJECT] : BLOCK_TEXT[r.reason as keyof typeof BLOCK_TEXT];
    events.push({ t: 'sys', text, loc: p.loc, actor: p.id });
    return;
  }
  state.acted = true;
});

/**
 * BATTLE_CARRY —— 战前选带哪几招（C2-93 / D-286）。name = 能力 id：没带就带上（满了拒绝），带着就取下。
 * 交手中被 Gateway 拦下（不能临阵换招）；不耗时辰、不耗精力。
 */
registerAction('battle_carry', (state, events, action) => {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const id = action.name ?? '';
  const name = battleContent().abilities.get(id)?.name ?? id;
  if (!unlockedAbilities(p).includes(id)) { events.push({ t: 'bad', text: '你还没学会「' + name + '」。', ...at }); return; }
  const cur = carriedAbilities(p);
  if (cur.includes(id)) {
    p.flags.battleCarry = cur.filter((x) => x !== id);
    events.push({ t: 'sys', text: '交手时不再带「' + name + '」。', ...at });
  } else if (cur.length >= CARRY_LIMIT) {
    events.push({ t: 'bad', text: '最多带 ' + CARRY_LIMIT + ' 招。先取下一招再换。', ...at }); return;
  } else {
    p.flags.battleCarry = [...cur, id];
    events.push({ t: 'sys', text: '交手时带上「' + name + '」。', ...at });
  }
  state.acted = true;
});

/**
 * BATTLE_MODE —— 开打方式（C2-92 / D-287）：auto 一键打完、manual 逐回合。不耗时辰、不耗精力。
 * 交手中被 Gateway 拦下（要中途交给自动，直接出「自动」那一招）。
 */
registerAction('battle_mode', (state, events, action) => {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  if (action.name !== 'auto' && action.name !== 'manual') { events.push({ t: 'sys', text: '只有「一键打完」与「逐回合」两种。', ...at }); return; }
  p.flags.battleMode = action.name;
  events.push({ t: 'sys', text: action.name === 'auto' ? '往后交手一键打完。' : '往后交手逐回合出招。', ...at });
  state.acted = true;
});
