/** T-216：经入门礼结算后调用的公开摘要。没有玩家原话、愿望或章节上下文入口。 */
import type { GameEvent, Player } from './types.ts';
import { stageOf } from './questline.ts';
import {SECTS,DEFAULT_SECT_ID} from './data/sects.ts';

/** 公开摘要的固定句尾（`sectAdmissionEvent` 与 `admissionAboutListener` 共用这一处） */
const ADMITTED_TAIL = '拜入了青云宗。';

export function sectAdmissionEvent(p: Pick<Player, 'id' | 'name'> & Partial<Pick<Player,'loc'>>): GameEvent {
  return {
    t: 'epic', text: p.name + ADMITTED_TAIL, actor: p.id,
    audience: 'world', othersOnly: true,
    loc:p.loc??SECTS[DEFAULT_SECT_ID]!.departments.office,delivery:{kind:'sect',id:DEFAULT_SECT_ID},
    knowledgeSource: 'sect_admission', topic: 'sect_admission'
  };
}

/**
 * ★ T-225：这条入宗消息说的是不是**眼前这名玩家本人**。
 *
 * 公开摘要是第三人称、不带 `aboutPlayer`（谁都能听），于是 NPC 会对白无常说「听说白无常拜入青云宗了」。
 * 只认摘要原句（姓名 + 固定句尾），且要求他本人确实已入宗 —— 重名的别人入宗、他自己还没入，都不算。
 */
export function admissionAboutListener(perceived: string, p: Player): boolean {
  const name = (p.name ?? '').trim();
  return name !== '' && stageOf(p) >= 11 && perceived === name + ADMITTED_TAIL;
}
