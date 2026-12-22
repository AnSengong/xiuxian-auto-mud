import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
import type { NpcDef, NpcPast } from '../types.ts';
import type { SectDepartment, SectConfig } from './sects.ts';

/** Author data only. Departments and people are resolved through the owning sect. */
export interface SectPeerConfig {
  growthProfile?: import('./sect-peer-growth.ts').PeerGrowthProfile;
  npcId: string;
  temperament: 'warm' | 'cheerful' | 'quiet';
  openingPriority?:number;
  day: SectDepartment;
  evening: SectDepartment;
  home: SectDepartment;
  dutyGoal: 'duty_inquiry' | 'tidy_shared_tools' | 'sort_public_scrolls';
  canIssueInquiry: boolean;
  occupation: string;
  /** C2-48b：事迹转述的声线 key（data/deed-retell.RETELL_VOICES）；没有 ⇒ 不转述。复制出来的第二宗沿用同一个 key */
  retellVoice?: string;
  strangerLabel: string;
  dutyText: string;
  closingText: string;
  past: Omit<NpcPast, 'suite'>;
  keywords: readonly { key: string; words: readonly string[]; line: string }[];
}
export const QINGYUN_PEERS: readonly SectPeerConfig[] = [
  { npcId:'hesi', temperament:'warm',openingPriority:20,day:'chores',evening:'canteen',home:'chores',dutyGoal:'duty_inquiry',growthProfile:'duty_inquiry',canIssueInquiry:true,
    occupation:'外门同门·当值交接',retellVoice:'hesi',strangerLabel:'袖口整齐、拿着名单的同门',dutyText:'核对公开当值名单，等药园管事确认今日安排',closingText:'收尾当值名单，准备歇手',
    past:{former:'宗门杂役',bio:'三十多岁才从杂役进了外门，熟悉日常当值，愿意让同门少跑冤枉路。',oldEvent:'做杂役时常核对当值的时辰与去处，入了外门仍保留这个习惯。',tell:'“我从杂役做起，当值的路走熟了，能少让人跑一趟便少跑一趟。”',catchphrase:'“这事吧，我听说……”',quirk:'用指节逐行点过名单。'},
    keywords:[{key:'duty',words:['当值','忙什么'],line:'“我在核公开当值名单，药园今日的安排还得向管事确认。”'}, {key:'help',words:['帮忙','什么事'],line:'“想搭把手，先把托付听清；愿不愿意接，听完再说。”'}, {key:'past',words:['从前','以前'],line:'“我从杂役做起，进外门晚些，日常当值的路倒走熟了。”'}] },
  { npcId:'guxiaoman',temperament:'cheerful',openingPriority:10,day:'chores',evening:'canteen',home:'chores',dutyGoal:'tidy_shared_tools',growthProfile:'tidy_shared_tools',canIssueInquiry:false,
    occupation:'外门同门·杂物归置',strangerLabel:'利落归置杂物的女弟子',dutyText:'整理共用杂物，免得同门误了当值',closingText:'收好杂物，歇手吃饭',
    past:{former:'初入门的弟子',bio:'入门后常替同伴搭把手，做事急，却肯顾着同门。',oldEvent:'整理共用杂物时总先腾出路，方便旁人取用。',tell:'“同门手上忙，我搭一把就是了。”',catchphrase:'“这事我管了。”',quirk:'说着话又把手边的杂物归到一处。'},
    keywords:[{key:'busy',words:['忙什么','杂物'],line:'“在收共用杂物。东西归好，谁用都好找。”'}, {key:'duty',words:['当值'],line:'“当值安排问核名单的同门；药园的事，问本宗药园管事。”'}, {key:'peers',words:['同门'],line:'“同门手上忙，能搭一把便搭一把。”'}] },
  { npcId:'shenqinghe',temperament:'quiet',openingPriority:30,day:'library',evening:'chores',home:'chores',dutyGoal:'sort_public_scrolls',growthProfile:'sort_public_scrolls',canIssueInquiry:false,
    occupation:'外门同门·卷册整理',strangerLabel:'抚着书脊的安静女弟子',dutyText:'整理外间公开卷册，核对卷册次序',closingText:'收好今日翻过的卷册',
    past:{former:'读书的弟子',bio:'入门后常来外间读卷，话少，记性好，留心卷册的次序。',oldEvent:'每回看完公开卷册，都按原来的次序放回去。',tell:'“从前也爱看书。如今还是。”',catchphrase:'“我只是看看。”',quirk:'看一眼书脊，再把卷册放齐。'},
    keywords:[{key:'scrolls',words:['书卷','读书'],line:'“外间公开的卷册可以研习。看完放回原处。”'}, {key:'busy',words:['忙什么'],line:'“整理公开卷册。次序不能乱。”'}, {key:'past',words:['从前','以前'],line:'“从前也爱看书。我只是看看。”'}] }
];
export const QINGYUN_PEER_NPCS: Record<string,NpcDef> = Object.fromEntries(QINGYUN_PEERS.map((p,i)=>[p.npcId,{
  key:p.npcId,name:['何四','顾小满','沈青禾'][i]!,tier:2,loc:p.day==='library'?'sect_library':'sect_chores',home:'sect_chores',
  ...npcRealmBaselineFields(p.dutyGoal),faction0:'青云宗',occupation0:'外门同门',anchored:true,age0:i===0?36:20,gender:i===0?'男':'女',origin:p.past.former,
  desc:['三十多岁，衣袖收得整齐，手里拿着一份当值名单；说话憨厚，眼里却有分寸。','衣摆利落，手边的杂物随拿随放，回头说话也带着一股急劲。','站在卷架旁，手指轻轻抚过书脊，听人说话时只抬一下眼。'][i]!,lines:[p.past.catchphrase],
  personality:{traits:i===0?['honest','shrewd']:i===1?['bold','chivalrous']:['taciturn','diligent'],values:i===2?['knowledge','duty']:['friendship','duty'],
    tendencies:i===2?['meticulous']:['helpful'],temperament:i===0?'warm':i===1?'cheerful':'calm',speechStyle:i===0?'rustic':i===1?'blunt':'concise',
    coreDrives:['pursue_cultivation'],coreFears:['disgrace'],generatorVersion:2}
}]));

/** Reject incomplete/copied-with-stale-IDs configurations before granting any capability. */
export function validSectPeer(cfg:SectConfig,p:SectPeerConfig):boolean {
  const def=cfg.npcs[p.npcId];
  return /^[a-z][a-z0-9_]*$/.test(cfg.id) && /^[a-z][a-z0-9_]*$/.test(p.npcId)
    && !!def && def.key===p.npcId && def.tier===2 && def.home===cfg.departments[p.home]
    && [p.day,p.evening,p.home].every(d=>!!cfg.locations[cfg.departments[d]])
    && ['duty_inquiry','tidy_shared_tools','sort_public_scrolls'].includes(p.dutyGoal)
    && (p.openingPriority===undefined||(Number.isSafeInteger(p.openingPriority)&&p.openingPriority>=0))
    && (!p.canIssueInquiry || (p.dutyGoal==='duty_inquiry' && !!cfg.npcs[cfg.roles.gardener] && !!cfg.locations[cfg.departments.garden]));
}
/** Both parts may contain underscores, so their lengths make the encoding unambiguous. */
export const dutyFactId=(sectId:string,npcId:string)=>'sect_duty_inquiry_'+sectId.length+'_'+sectId+'_'+npcId.length+'_'+npcId;
