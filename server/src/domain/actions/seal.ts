/**
 * C2-62 封印的动作 —— 只是一层壳，规则全在 seal/。
 *   seal_suppress（无参数：宗门、地点、档位、对手全由服务端定）
 */
import { registerAction } from '../action-kernel.ts';
import { beginSuppress } from '../seal/suppress.ts';

registerAction('seal_suppress', (state, events) => beginSuppress(state, events));
