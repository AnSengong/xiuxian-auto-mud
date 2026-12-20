/**
 * C2-80 秘境的动作 —— 只是一层壳，规则全在 secret-realm/。
 *   secret_enter { id: 秘境 key } · secret_step { id: 实例 id, name: 节点下标 } · secret_leave
 *   ★ C2-85 sect_realm_order { id: 勤务周期号 } · ★ C2-84 sect_pill_recipe { id: 丹房管事, name: 丹名, text: 限购凭据 }
 */
import { registerAction } from '../action-kernel.ts';
import { registerSectAction } from './sect-gate.ts';
import { enterRealm, leaveRealm, stepRealm } from '../secret-realm/rules.ts';
import { submitRealmOrder } from '../secret-realm/sect-order.ts';
import { craftPill } from '../secret-realm/pill-recipe.ts';

registerAction('secret_enter', (state, events, action) => enterRealm(state, events, action.id ?? ''));
registerAction('secret_step', (state, events, action) => stepRealm(state, events, action));
registerAction('secret_leave', (state, events) => leaveRealm(state, events));
registerSectAction('sect_realm_order', (state, events, action) => submitRealmOrder(state, events, action.id));
registerSectAction('sect_pill_recipe', (state, events, action) => craftPill(state, events, action.id, action.name, action.text));
