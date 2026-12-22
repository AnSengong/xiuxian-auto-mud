/** Standard, versioned task configuration. Keep old revisions for accepted saves. */
import type { NpcTaskProfile, TaskChoice, TaskInteractionTemplate } from './task-interaction-contracts.ts';
export type { NpcTaskProfile, TaskChoice, TaskInteractionTemplate } from './task-interaction-contracts.ts';
import { NPC_TASK_SAMPLE_PROFILES, NPC_TASK_SAMPLE_TEMPLATES } from './npc-task-samples.ts';
export const TASK_INTERACTION_TEMPLATES: readonly TaskInteractionTemplate[] = [{
  id: 'beast_hunt', revision: 1, objective: 'defeat', incidentBound: true, defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约收酬，除去异兽',
    explanation: '办成后领取约定酬谢，信任与亲近各增加2；异兽被除去后，所有人都能看见山林恢复。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 2, score: 2 },
    memory: '他替我办成了托付的事。', completed: '“这件事你办得稳妥，答应你的酬谢不会少。”', worldEffects: []
  }, {
    id: 'volunteer', label: '义助除患，把酬谢留作修路',
    explanation: '办成后不领取这件委托的酬谢，战斗本身的掉落照常；信任与亲近各增加3，乡亲用留下的酬谢修路，商路安全度增加2。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要酬谢，替我办成了托付的事。', completed: '“你连酬谢也留给乡亲修路了。这份心意，我记着。”',
    worldEffects: [{ key: 'beast_road_repair', variable: 'route_safety', delta: 2,
      narration: '山林异兽已除，乡亲用留下的酬谢修整了林路，往来的脚步又多了起来。' }]
  }]
}, ...NPC_TASK_SAMPLE_TEMPLATES];

/** A new NPC uses the common fallback, or adds one profile here; never add NPC branches to rules. */
export const NPC_TASK_PROFILES: Readonly<Record<string, NpcTaskProfile>> = {
  /* ★ C2-52c：周大眼的 `talk` / `go` 槽都空着（他只挂着事件型 beast_hunt）⇒ 挂取物与护送那两张 */
  zhoudatyan: { template: 'beast_hunt', templates: ['item_fetch_errand', 'escort_meet'], thanks: '"林子里那东西，是你收拾的吧？爪印我去看过了。这份情，我周大眼记下了。"',
    minorThanks: '“你捎来的话，我记下了。多谢跑这一趟。”', lapsed: '“那件事等过了期限。往后应下之前，先想想能不能办到。”' },
  ningshouzhuo: { thanks: '“这桩事办妥了，多谢。往后有事，再与你商量。”', lapsed: '“约好的期限已经过去。下回接事，留些余地。”' },
  ...NPC_TASK_SAMPLE_PROFILES
};
export const DEFAULT_TASK_FEEDBACK = {
  thanks: '“托你的事已经办妥了，多谢。你办事，我记着。”',
  minorThanks: '“这趟小事你办妥了，多谢费心。”',
  lapsed: '“你应下的那件事，期限已经过去了。下次先掂量好，再答应。”'
};
