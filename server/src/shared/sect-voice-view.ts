/** Text replacement only: channels have independent IDs and cursors. */
export interface SectVoiceUpdate { channel:'event'|'presentation'; id:number; text:string }
