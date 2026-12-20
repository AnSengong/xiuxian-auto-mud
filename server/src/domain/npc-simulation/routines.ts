import type { ProfessionTemplate, NpcLifeBinding } from './configuration.ts';
import type { CandidateCommand } from './contracts.ts';
import { array, record, text, uint } from './shape.ts';

/** Two bounded daily slots. No items, stats, player rewards or AI output. */
export type RoutineId = 'morning' | 'afternoon';
export interface LifeRoutine {
  readonly id: RoutineId;
  readonly hours: readonly number[];
  readonly place: 'home' | 'work' | 'social' | 'office';
  /** Authored text after the canonical NPC name; never interpolates player input. */
  readonly texts: readonly string[];
}
export const isRoutineId = (v: unknown): v is RoutineId => v === 'morning' || v === 'afternoon';
export function validRoutines(v: unknown): v is readonly LifeRoutine[] {
  return array(v,2) && new Set(v.map(r => (r as LifeRoutine)?.id)).size === v.length
    && v.every(r => record(r,['id','hours','place','texts']) && isRoutineId(r.id)
      && array(r.hours,3) && r.hours.length>0 && r.hours.every(h=>uint(h,9)&&Number(h)>=3)
      && new Set(r.hours).size===r.hours.length
      && ['home','work','social','office'].includes(String(r.place))
      && array(r.texts,3) && r.texts.length>0 && r.texts.every(t=>text(t,160)&&!/[{}<>]/.test(t as string)));
}
export function routineAt(config: {profession: ProfessionTemplate; binding: NpcLifeBinding}, id: RoutineId, hour: number, location: string): LifeRoutine | undefined {
  const slot=config.profession.schedule.find(s=>s.hours.includes(hour));
  if(!slot||slot.activity==='rest')return undefined;
  return config.profession.routines?.find(r=>r.id===id&&r.hours.includes(hour)&&config.binding.places[r.place]===location);
}
export function completionActionKey(command: CandidateCommand): string {
  return command.action==='perform_routine'?'perform_routine:'+command.routineId:command.action;
}
