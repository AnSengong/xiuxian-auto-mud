/**
 * EXP-SECT-03：丹霞谷的入宗前置——任务线 `danxia_service`（丹霞问药）。
 *
 * 只有一级：先向外坊接待、再向济人棚的医务执事了解过当日接待。判据读玩家自己存档里的"谈过话"（`flags.talked`）——
 * 公共诊疗（CH3-G5）只在诊疗开启、人在对的地方、对方在岗时才会写下这个标记，所以它**只能**在真实走完这段路之后出现；
 * 协助回执本身是世界级的当日账，没有可供这里读取的"某人协助过"的持久记录，所以这一级不读它，也不改诊疗代码。
 * 公共诊疗照旧"不授宗籍、不发奖励"——这一级只是把"了解过接待"记成一个能被入宗条件引用的事实，宗籍由谷务堂另办（`sect_join`）。
 *
 * 静悄悄推进（`quiet`）且叙述不提宗名：开关关着（`LGE_SECT_EXPANSION` 默认关）时，来问路的人不会因此在日志里看到一个尚未开放的宗门。
 */
import type { QuestLineDef } from '../questline.ts';
import type { Player } from '../types.ts';
import { DANXIA_VISITOR } from './ch3-danxia-visitor.ts';

export const DANXIA_SERVICE_LINE_KEY = 'danxia_service';

const talkedTo = (p: Player, id: string): boolean => (p.flags?.talked?.[id] ?? 0) > 0;
/** 先后向外坊接待、济人棚医务执事都谈过话（顺序由地点保证：接待在外坊，医务在济人棚，外坊在前） */
export function clinicBriefed(p: Player): boolean {
  return talkedTo(p, DANXIA_VISITOR.staff.reception.id) && talkedTo(p, DANXIA_VISITOR.staff.medical.id);
}

export const DANXIA_SERVICE_LINE: QuestLineDef = {
  line: DANXIA_SERVICE_LINE_KEY, title: '丹霞问药',
  stages: [{
    stage: 1, title: '了解接待', quiet: true,
    hint: '到泽边渡口北侧的丹霞谷外坊问路，再去济人棚向医务执事了解当日接待。',
    reached: ({ player }) => clinicBriefed(player),
    enter: () => [{ t: 'epic', text: '【丹霞问药】向外坊接待和济人棚的医务执事都了解过了当日接待。' }]
  }]
};
