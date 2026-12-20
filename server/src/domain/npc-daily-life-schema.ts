/** Authored rule capability only. No model permission, fact write, or movement authority. */
export type DailyLifeTemplate = 'innkeeper' | 'herbalist' | 'smith' | 'wanderer'
  | 'gardener' | 'cook' | 'helper' | 'reader';
export type SectDailyLifeTemplate = Extract<DailyLifeTemplate, 'gardener' | 'cook' | 'helper' | 'reader'>;
export interface SectDailyLifeConfig {
  version: 1;
  profiles: readonly { castKey: string; template: SectDailyLifeTemplate }[];
}
export type DailyActivityKind = 'work' | 'closing' | 'busy';
export interface DailyLifeProfile {
  npcId: string;
  template: DailyLifeTemplate;
  scope: 'town' | 'sect';
  sectId?: string;
  work: string;
  closing: string;
  home: string;
  /** Only these existing locations can show ordinary activity; never a movement permit. */
  allowedLocations: readonly string[];
}
export interface DailyActivityView {
  npcId: string;
  kind: DailyActivityKind;
  text: string;
  /** Exact current location, only returned to an authorized same-location viewer. */
  loc: string;
}
