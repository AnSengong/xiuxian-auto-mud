import type { SectDepartment, SectRole } from './sects.ts';
/** World hours; existing night window is 0..2. Departments and roles, never runtime IDs. */
export type SectDutyShift = {
  duty: SectDepartment;
  rest: SectDepartment;
  hours: readonly number[];
} & ({role:SectRole;castKey?:never}|{castKey:string;role?:never});
export const DAY_DUTY_HOURS:readonly number[]=[3,4,5,6,7,8,9,10,11];
/** Existing role work sites remain their resting sites until separate homes are authored. */
export const DEFAULT_SECT_DUTIES: readonly SectDutyShift[] = [
  {role:'officer',duty:'office',rest:'office',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'gardener',duty:'garden',rest:'garden',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'miner',duty:'mine',rest:'mine',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'forger',duty:'forge',rest:'forge',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'pillVendor',duty:'pills',rest:'pills',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'lecturer',duty:'teaching',rest:'teaching',hours:[3,4,5,6,7,8,9,10,11]},
  {role:'librarian',duty:'library',rest:'library',hours:[3,4,5,6,7,8,9,10,11]},
  // Authored public-cast binding keys, resolved separately in every sect configuration.
  {castKey:'luyuanzhou',duty:'arena',rest:'chores',hours:DAY_DUTY_HOURS},
  {castKey:'yezhiqiu',duty:'arena',rest:'chores',hours:DAY_DUTY_HOURS},
  // Office to quarters takes four hops. Leave at10, reach home at1; return at2, reach office at5.
  {castKey:'hanzhao',duty:'office',rest:'quarters',hours:[2,3,4,5,6,7,8,9]},
  {castKey:'duheng',duty:'quarters',rest:'quarters',hours:DAY_DUTY_HOURS},
  {castKey:'wenshuyao',duty:'hall',rest:'hall',hours:DAY_DUTY_HOURS},
  {castKey:'guisao',duty:'canteen',rest:'canteen',hours:DAY_DUTY_HOURS},
  {castKey:'qinsu',duty:'discipline',rest:'discipline',hours:DAY_DUTY_HOURS},
  {castKey:'linmu',duty:'backhill',rest:'backhill',hours:DAY_DUTY_HOURS},
];
