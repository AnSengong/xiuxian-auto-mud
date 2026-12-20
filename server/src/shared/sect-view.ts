/** Server supplies all rules, labels, prices and navigation. */
export interface SectControl {
  key: string; label: string; enabled: boolean; reason?: string; confirm?: string;
  npcId?: string;
  action: { type: string; id?: string; name?: string; text?: string; dir?: string };
}
export interface SectView {
  reputation?:{current:string;next:string};
  rank: string; balances: string; notice: string; receipt?: string;
  openingActive?: boolean;
  welcome?: string;
  storyNotes?: string[];
  groups: Array<{ key: string; title: string; lines: string[]; controls: SectControl[];
    /** Config-bound owner of the current opening step. */
    npcId?: string;
    supportNpcId?: string;
    /** AIQ-05: present on the daily group while an instance is in progress. */
    quest?: import('./quest-combination.ts').QuestTaskViewV1 }>;
}
