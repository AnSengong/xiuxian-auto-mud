import {freezePgxData} from '../post-golden/gear.ts';
import {PUBLISHED_CRAFT_POLICIES} from './craft.ts';
import type {PgxHeadPacket} from '../../sect-referral.ts';
import type {PgxContentPacket} from '../../post-golden-content.ts';
import type {TeamTrialPolicy} from '../../sect-competition/team.ts';
import type {BattleContent} from '../../battle/types.ts';
/** First published topics reuse actual profiles, including copied configurations. No strength scaling. */
export function m5Topics(head:PgxHeadPacket,content:PgxContentPacket,base:BattleContent){
 const prefix=head.institution.id,profiles=content.profiles;
 const sets=[{realm:'golden',layer:4,ids:['mole','wisp','guardian'],contexts:['dungeon_daily','dungeon_daily','dungeon_daily']},
 {realm:'nascent',layer:1,ids:['crab','warden','anchor'],contexts:['dungeon_story','dungeon_story','dungeon_story']},
 {realm:'spirit',layer:1,ids:['owl','anchor','heart'],contexts:['spirit','spirit','spirit']}];
 // Species vary by authored head. Tier/context selection uses explicit profile metadata.
 const teams:TeamTrialPolicy[]=sets.map(row=>{
  const context=prefix+'_'+row.contexts[0],eligible=profiles.filter(p=>p.profileSource===context);
  const chosen=row.ids.map((id,i)=>eligible.find(p=>p.templateId===prefix+'_enemy_'+id)??eligible[i%eligible.length]);
  if(chosen.some(p=>!p))throw Error('missing_m5_topic');
  return {version:1,id:prefix+'_team_'+row.realm+'_v1',kind:'three_stage_trial',rewardPolicyId:'pgx-m5-awards-v1',minimumStage:{version:1,realmId:row.realm as 'golden'|'nascent'|'spirit',layer:row.layer},stages:chosen.map(p=>({templateId:p!.templateId,contextId:p!.profileSource})),profiles:structuredClone(chosen) as TeamTrialPolicy['profiles'],content:{abilities:[...base.abilities.values()].map(a=>structuredClone(a)),statuses:[...base.statuses.values()].map(s=>structuredClone(s))}};
 });
 return freezePgxData({craft:PUBLISHED_CRAFT_POLICIES[0]!,teams});
}
export const M5_AWARDS=freezePgxData({version:1,id:'pgx-m5-awards-v1',craft:{participation:{stones:60,contribution:12},perScore:{stones:20,contribution:4}},team:{participation:{stones:60,contribution:12},perStage:{stones:40,contribution:8},firstFull:{stones:100,contribution:20}}});
