/** Repository enrichment of IDs selected from each participant's own visible Knowledge. */
import type { WorldState } from '../domain/types.ts';
import { knowledgeVisibleTo } from '../domain/facts.ts';
import { ruleEventRow,publicFactRow } from '../db/repositories/event-repo.ts';
import { SOCIAL_ZHAO,SOCIAL_WANG,SOCIAL_TOPIC_TEXT,type SocialSources,type SocialTopic,type SocialSource } from '../domain/living-world/social-exchange.ts';
export function socialExchangeSources(w:WorldState):SocialSources{
  const out=new Map<number,SocialSource>();
  if(!w.npcSocialExchangeEnabled||w.npcSocialExchange?.invalid)return out;
  const ids=new Set([SOCIAL_ZHAO,SOCIAL_WANG].flatMap(id=>knowledgeVisibleTo(w,id,null)
    .filter(k=>k.origin?.source==='world_daily'&&k.ref.kind==='event')
    .flatMap(k=>k.ref.kind==='event'?[k.ref.id]:[])));
  for(const id of ids){
    const row=ruleEventRow(id);
    if(!row||row.kind!=='sys'||!publicFactRow(row)||row.actor!==null)continue;
    const topic=(Object.keys(SOCIAL_TOPIC_TEXT)as SocialTopic[]).find(t=>SOCIAL_TOPIC_TEXT[t]===row.text);
    if(topic)out.set(id,{id,tick:row.tick,topic,text:row.text,audience:row.audience,actor:row.actor,kind:row.kind});
  }
  return out;
}
