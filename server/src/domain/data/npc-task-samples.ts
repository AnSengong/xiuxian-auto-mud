/** Reusable conversation and fieldwork presets, independently of NPC identities.
 * Actual targets, deadlines and reward budgets still come from the existing publisher.
 */
import type { NpcTaskProfile, TaskInteractionTemplate } from './task-interaction-contracts.ts';

export const NPC_TASK_SAMPLE_TEMPLATES: readonly TaskInteractionTemplate[] = [{
  id: 'message_return', revision: 1, objective: 'talk', combinationFamily: 'npc_commission', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约寻人，回来交差',
    explanation: '与指定人物交谈后，回来向发布者回报；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约寻人问话，回来向我回报。', completed: '“人找到了，话也带回来了。这桩事办得稳妥，约定的回报你收好。”', worldEffects: []
  }, {
    id: 'favor', label: '帮个忙，不取任务回报',
    explanation: '仍须与指定人物交谈，并回来回报；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，替我寻人问话后又回来交代。', completed: '“你专程找人问过，又回来把话交代清楚，还不取回报。这份人情，我记下了。”', worldEffects: []
  }]
}, {
  id: 'field_report', revision: 1, objective: 'go', combinationFamily: 'field_inquiry', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约调查，回来回报',
    explanation: '前往指定地点细搜，再回来向发布者回报；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约到实地查探，回来向我回报。', completed: '“实地查过，回来也交代明白了。约定的回报你收好。”', worldEffects: []
  }, {
    id: 'favor', label: '义务查探，不取任务回报',
    explanation: '仍须前往指定地点细搜，并回来回报；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，到实地查探后又回来交代。', completed: '“你亲自去查过，又回来把见闻说清楚，还不取回报。这份人情，我记下了。”', worldEffects: []
  }]
}, {
  /**
   * ★ **C2-52c：野外除害**（`field_hunt`）。
   *
   * 与另两个预设的三处不同：objective 是 `defeat`（打掉一头祸害）、`combinationFamily` 是
   * `field_hunt`、**没有 `incidentBound`** —— 完成判定按「**本人击杀该种怪**」认（批内 `beastKey`），
   * **不走世界事件那条**（AnSen 2026-10-08）。
   *
   * ⚠️ 因此两条选择都**不挂 `worldEffects`**：那需要 incident-bound 的 `defeat`（校验器硬闸），
   * 而本族刻意不绑实例。要让"除害"改世界变量，得先有实例 —— 那是另一件事，别在这里偷偷加。
   */
  id: 'wild_hunt', revision: 1, objective: 'defeat', combinationFamily: 'field_hunt', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约除害，回来交差',
    explanation: '到指定野地击杀那头祸害，再回来向发布者回报；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约到野地里除掉了那头祸害，回来向我回报。', completed: '“那东西是你收拾的吧？爪印我去看过了。约定的回报你收好。”', worldEffects: []
  }, {
    id: 'favor', label: '义助除患，不取任务回报',
    explanation: '仍须到指定野地击杀那头祸害，并回来回报；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，替我除掉了那头祸害。', completed: '“你连回报也不要。这份人情，掌柜我记下了。”', worldEffects: []
  }]
}, {
  /**
   * ★ **C2-52c：送物**（`item_delivery`）。objective 仍是 `talk` —— 玩家做的那一步就是「与人交接」；
   * 托付物由**配方行**绑定（accept 时发布者当场交给你，交到目标手里即扣除），判据在 `markCommissionProgress`。
   */
  id: 'item_errand', revision: 1, objective: 'talk', combinationFamily: 'item_delivery', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约送件，回来交差',
    explanation: '把托付的东西交到指定人物手里，再回来向发布者回报；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约把那件东西送给了指定的人，回来向我回报。', completed: '“东西送到了，话也带回来了。约定的回报你收好。”', worldEffects: []
  }, {
    id: 'favor', label: '顺手捎去，不取任务回报',
    explanation: '仍须把托付的东西交到指定人物手里，并回来回报；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，替我把东西送到了。', completed: '“你连回报也不要，这份人情我记下了。”', worldEffects: []
  }]
}, {
  /**
   * ★ **C2-52c：取物**（`item_fetch`）—— 送物的镜像：**从目标手里取来**，回来那一步**交给发布者**（送达即扣除）。
   */
  id: 'item_fetch_errand', revision: 1, objective: 'talk', combinationFamily: 'item_fetch', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约取件，回来交差',
    explanation: '到指定人物处把东西取来，再回来交给发布者；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约替我取回了那件东西。', completed: '“东西取回来了，辛苦你跑一趟。约定的回报收好。”', worldEffects: []
  }, {
    id: 'favor', label: '替你取来，不取任务回报',
    explanation: '仍须到指定人物处取来东西，并回来交给发布者；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，替我跑腿取回了那件东西。', completed: '“你连回报也不取。这份人情，我记着。”', worldEffects: []
  }]
}, {
  /**
   * ★ **C2-52c：护送（会合弱化版）**。objective 是 `go` —— 玩家做的那一步就是「去到约定地点会合」，
   * 到了即算第一步完成（**没有跟随**：真同行要新增移动意图 / 途中遇敌 / 途中失败，那是大改）。
   */
  id: 'escort_meet', revision: 1, objective: 'go', combinationFamily: 'escort_meet', defaultChoice: 'paid',
  choices: [{
    id: 'paid', label: '按约过去会合，回来交差',
    explanation: '到约定地点会合，再回来向发布者回报；领取约定回报，完成时信任增加2、亲近增加1。',
    keepRewards: true, relation: { familiarity: 1, trust: 2, affinity: 1, score: 2 },
    memory: '他按约到约定地点露了面，回来向我回报。', completed: '“人到了，话也带回来了。约定的回报你收好。”', worldEffects: []
  }, {
    id: 'favor', label: '顺路赴约，不取任务回报',
    explanation: '仍须到约定地点会合，并回来回报；不领取这件任务的回报，完成时信任和亲近各增加3。',
    keepRewards: false, relation: { familiarity: 1, trust: 3, affinity: 3, score: 3 },
    memory: '他不要回报，替我跑了一趟会合。', completed: '“你连回报也不取，这份人情我记下了。”', worldEffects: []
  }]
}];

/** Adding another qualified NPC requires only a configuration row referencing a preset. */
export const NPC_TASK_SAMPLE_PROFILES: Readonly<Record<string, NpcTaskProfile>> = {
  /* ★ AIQ-13 宗门差事：三位同门 + 四位职事（寻人回话 / 会合）；加人只加一行，规则代码不动 */
  hesi: {
    thanks: "“话带到了，辛苦你跑这一趟。往后当值，我也替你留心。”",
    minorThanks: "“小事一桩，你办妥了，多谢。”",
    lapsed: "“约好的期限过了。往后应下之前，先看看自己抽不抽得开身。”"
  },
  guxiaoman: {
    thanks: "“办得利落！这份情我记着，下回有事还找你。”",
    minorThanks: "“这点小事你也肯跑，多谢啦。”",
    lapsed: "“说好的日子过了呀……下回先掂量掂量再应我。”"
  },
  shenqinghe: {
    thanks: "“你办妥了。多谢，我记下了。”",
    minorThanks: "“有劳你跑一趟，多谢。”",
    lapsed: "“期限已过。下回应下之前，请先想想能否办到。”"
  },
  sunboyong: {
    thanks: "“差事办妥，规矩上也算你一笔。往后有事，我还是先想到你。”",
    minorThanks: "“办得干净，多谢。”",
    lapsed: "“期限过了。差事应下就是账，下回量力而行。”"
  },
  liushen: {
    thanks: "“好孩子，办得稳当，柳婶记着你的好。”",
    minorThanks: "“这趟小事，有劳你了。”",
    lapsed: "“说好的事过了期限啦。下回先想想办不办得成再应。”"
  },
  shida: {
    thanks: "“嗯，办得痛快。这份情，石大记下了。”",
    minorThanks: "“跑一趟不容易，谢了。”",
    lapsed: "“误了日子了。下回应下就得办，别含糊。”"
  },
  guisao: {
    thanks: "“哎呀办妥啦！桂嫂记着你的好，回头给你留碗热的。”",
    minorThanks: "“这点小事你也肯帮忙，多谢啦。”",
    lapsed: "“说好的事过了期限喽。下回有把握再应。”"
  },
  /* ★ C2-52c：王掌柜是本批**唯一没占掉 `defeat` 槽**的发布者（周大眼与玄清子都挂着事件型 `beast_hunt`，
     而一个 NPC 每种 objective 只能挂一个模板）⇒ 除害挂在掌柜名下（"掌柜出悬赏除害"也顺） */
  wangzhanggui: {
    templates: ['message_return', 'wild_hunt'],
    thanks: '“人找到了，回话也带来了。多谢你这份周全，掌柜我答应的回报不会少。”',
    minorThanks: '“捎话这趟辛苦了，掌柜我记着。”',
    lapsed: '“那桩托你问的话，等过期限了。下回接事，先盘算好路程。”'
  },
  /* ★ C2-52c：玄清子的 `talk` 槽空着（他的 defeat 槽是事件型 beast_hunt、go 槽是 field_report）⇒ 挂送物 */
  xuanqingzi: {
    template: 'beast_hunt', templates: ['field_report', 'item_errand'],
    thanks: '“你替贫道办成了事。这份人情，记下了。”',
    minorThanks: '“劳烦跑这一趟，贫道记下了。”',
    lapsed: '“应下的事，还是得有个着落。下回量力而行。”'
  }
};
