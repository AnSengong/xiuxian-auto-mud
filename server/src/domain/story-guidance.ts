import type { QuestGuidance } from './questline.ts';
import type { StoryView } from '../shared/story-view.ts';

/** Project already-authorized story prose and visits into the authoritative guidance list. */
export function storyGuidanceOf(story: StoryView | null | undefined, settledSect: boolean): QuestGuidance | null {
  if (!settledSect || !story?.progress) return null;
  const visit = story.visits?.[0];
  return {
    line: 'ch2story', title: '宗门见闻', stage: 0, stageTitle: story.title, hint: story.progress,
    ...(visit ? { go: visit.locationId, target: { go: visit.locationId, npcId: visit.npcId } } : {})
  };
}
