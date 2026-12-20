/**
 * FLYING-SWORD-01：第一层任务线「钓剑·寻鞘」的办理动作。
 * `sword_quest`  id = 办理的人（钓剑翁 / 无鞘），name = 哪一步（begin / draw / claim）。
 * 资格、进度与结果全由 `flying-sword-quest.ts` 按服务端状态重判；被拒不推进世界时间。
 */
import { registerAction } from '../action-kernel.ts';
import { runSwordQuest } from '../flying-sword-quest.ts';

registerAction('sword_quest', (s, events, a) => runSwordQuest(s, events, a.id ?? '', a.name ?? ''));
