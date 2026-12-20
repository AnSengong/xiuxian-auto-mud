/** Server-selected prose and closed actions only. No unreached outcomes or private ledger. */
export interface StoryCard {
 id: string; title: string; npcId: string; text: string; echoes: string[];
 choices: { id: string; label: string; enabled: boolean; reason?: string; action: { type: 'story_choose'; id: string; name: string; text: string } }[];
}
export interface StoryVisit { id: string; title: string; npcId: string; npcName: string; locationId: string; locationName: string }
export interface StoryView {
 title: string; progress: string; cards: StoryCard[]; visits: StoryVisit[];
 closeout?: { public:string[]; actions:{label:string;action:{type:'story_closeout';id:string}}[] };
 /** Current-place, current-person private notes, including chosen paths and later echoes. */
 memories: { id: string; title: string; npcId: string; text: string; echoes: string[] }[];
}
