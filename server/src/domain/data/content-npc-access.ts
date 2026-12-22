/** Ordinary authored NPCs have no inherited LLM capabilities or tier promotion. */
export const DISABLED_CONTENT_NPCS = new Set<string>();
export const isContentNpc = (id: string): boolean => /^custom_npc_[a-z0-9_]{1,53}$/.test(id);
