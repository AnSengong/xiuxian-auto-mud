import { registerSectAction } from './sect-gate.ts';
import { studyRefusal } from '../sect-study.ts';
import { economyOf, writableEconomy, realDayOf, economyEvent, playerSectConfig } from '../sect-economy.ts';
import { isSectLessonKey, isStudyKey, studyRowOf } from '../data/sect-lessons.ts';
import { validCount } from '../sect-economy-record.ts';
import { changeStones } from '../stone-wallet.ts';
import { addItem } from '../store.ts';
import { gongfaDef } from '../data/gongfa.ts';
registerSectAction('sect_study', (s, e, a) => {
  const record = economyOf(s.player), name = a.name ?? '', provider = a.id ?? '';
  const cfg = playerSectConfig(s.player);
  const free = provider === cfg?.roles.librarian && s.player.loc === cfg?.departments.library;
  if (a.dir !== undefined || a.text !== String(record.lessonSeq ?? 0) || !validCount((record.lessonSeq ?? 0) + 1)) {
    economyEvent(s, e, '研习报价已变化，请刷新后办理。'); return;
  }
  const refusal = studyRefusal(s, provider, name, free);
  if (refusal) { economyEvent(s, e, refusal); return; }
  if (name === 'register_free' && free) {
    const out = writableEconomy(s.player); out.outerDay = realDayOf(s)!; out.lessonSeq = (out.lessonSeq ?? 0) + 1;
    economyEvent(s, e, '已登记本宗免费研习资格，明日起可在藏经阁选一部。没有发放讲义或奖励。', true); return;
  }
  if (!isStudyKey(name)) return;
  const row = studyRowOf(name);
  if (!free && !changeStones(s.player, { low: -row.cost })) { economyEvent(s, e, '余额已变化，未收研习费。'); return; }
  addItem(s.player, row.book, 1);
  const out = writableEconomy(s.player); out.lessonSeq = (out.lessonSeq ?? 0) + 1;
  if (free && isSectLessonKey(name)) out.freeLesson = name;   /* 法术到不了这里（免费拒收），类型上再收一次 */
  economyEvent(s, e, `已${free ? '免费领取' : `缴${row.cost}下品灵石研习费并领取`}${row.book}。到静修处参悟，${gongfaDef(name)?.spell ? '习成后可在交手准备中查看与携带，不能设为主修。' : '习成后可选主修。'}`, true);
});
