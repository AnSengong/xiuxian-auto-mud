/** PGX-DUNGEON-CONTENT-01. Six authored trials; the host freezes this packet at
 * actual entry. No map/permission registration, inventory mutation or extra rewards.
 */
import {ABILITY_DEFS,STATUS_DEFS} from '../../battle/content.ts';
import {PGX_ABILITIES} from './arts.ts';
import {pgxEnemyProfile,pgxEnemyDropPlan} from './enemies.ts';
import {freezePgxData} from './gear.ts';
import {hashSeed} from '../../store.ts';
import type {AdvancedRealmDefinition,AdvancedNode} from '../../secret-realm/advanced-types.ts';
export interface PgxDungeonAuthor {
  id:string;institutionId:string;title:string;kind:'daily'|'story';entryLoc:string;
  enemies:readonly string[];evidenceLabel:string;evidenceFactId:string;
  choice:{label:string;right:{id:string;text:string};wrong:{id:string;text:string}}|null;
  completionFactId:string;stableSupplyId:string;recovery:string;
}
export interface PgxDungeonContent {
  version:1;policyId:'pgx-dungeon-content-v1';author:PgxDungeonAuthor;seed:number;definition:AdvancedRealmDefinition;
  nodeText:Readonly<Record<string,{title:string;text:string;choices?:Readonly<Record<string,string>>}>>;
  completion:{firstOnlyFactId:string;keyFields:readonly ['worldId','ownerId','definitionId'];extraCurrency:0;extraItems:readonly [];
    alreadyCleared:'allow_repeat_resources'|'deny_story_reentry';source:'actual_cleared_instance_receipt'};
  failure:{keepEarned:true;refundEntry:false;resetMainQuest:false;canLeave:true;retry:'next_allowed_entry';help:string};
}
const authors:PgxDungeonAuthor[]=[
  {id:'pgx_qingxuan_dungeon_daily',institutionId:'pgx_qingxuan',title:'地脉遗宫',kind:'daily',entryLoc:'pgx_qingxuan_depth',
    enemies:['mole','wisp','guardian','anchor'],evidenceLabel:'辨认地脉',evidenceFactId:'pgx_qingxuan_vein_marks',choice:null,
    completionFactId:'pgx_qingxuan_daily_cleared',stableSupplyId:'pgx_qingxuan_supply_m',recovery:'先退回遗宫入口补给；阵纹石与脉髓仍可通过常驻委托取得。'},
  {id:'pgx_taixuan_dungeon_daily',institutionId:'pgx_taixuan',title:'沉剑古冢',kind:'daily',entryLoc:'pgx_taixuan_depth',
    enemies:['beetle','hound','puppet','keeper'],evidenceLabel:'辨认剑铭',evidenceFactId:'pgx_taixuan_sword_marks',choice:null,
    completionFactId:'pgx_taixuan_daily_cleared',stableSupplyId:'pgx_taixuan_supply_m',recovery:'先退回古冢入口整备；藏锋石也可通过常驻供料委托取得。'},
  {id:'pgx_danxia_dungeon_daily',institutionId:'pgx_danxia',title:'百草瘴谷',kind:'daily',entryLoc:'pgx_danxia_depth',
    enemies:['vine','moth','scorpion','heart'],evidenceLabel:'辨认谷中药性',evidenceFactId:'pgx_danxia_herb_marks',choice:null,
    completionFactId:'pgx_danxia_daily_cleared',stableSupplyId:'pgx_danxia_supply_m',recovery:'先退回谷口救治；药髓也可通过常驻供料委托取得。'},
  {id:'pgx_qingxuan_dungeon_story',institutionId:'pgx_qingxuan',title:'旧印遗址',kind:'story',entryLoc:'pgx_qingxuan_story',
    enemies:['crab','warden','anchor'],evidenceLabel:'查验旧印证据',evidenceFactId:'pgx_qingxuan_old_seal_evidence',
    choice:{label:'决定封印方案',right:{id:'mend_old_seal',text:'按旧印顺序修补，保留原封印。'},wrong:{id:'break_old_seal',text:'强拆旧印，试图一次排尽地脉。'}},
    completionFactId:'pgx_qingxuan_old_seal_proven',stableSupplyId:'pgx_qingxuan_supply_n',recovery:'强拆会使本次试炼失败；保留原有线索，下一次允许入场时可重试，旧章与普通供料继续开放。'},
  {id:'pgx_taixuan_dungeon_story',institutionId:'pgx_taixuan',title:'旧誓剑冢',kind:'story',entryLoc:'pgx_taixuan_story',
    enemies:['shade','veteran','keeper'],evidenceLabel:'查验旧誓剑证',evidenceFactId:'pgx_taixuan_old_oath_evidence',
    choice:{label:'决定归还方式',right:{id:'return_named_sword',text:'按剑铭将旧剑归还原位，履行旧誓。'},wrong:{id:'take_oath_sword',text:'抹去剑铭，将旧剑据为己有。'}},
    completionFactId:'pgx_taixuan_old_oath_proven',stableSupplyId:'pgx_taixuan_supply_n',recovery:'违背旧誓会使本次试炼失败；不删除宗籍与原履历，普通委托和下一次重试仍开放。'},
  {id:'pgx_danxia_dungeon_story',institutionId:'pgx_danxia',title:'古炉药脉',kind:'story',entryLoc:'pgx_danxia_story',
    enemies:['shade','warden','heart'],evidenceLabel:'查验病灶药证',evidenceFactId:'pgx_danxia_old_herb_evidence',
    choice:{label:'决定药脉调配',right:{id:'stabilize_then_restore',text:'先稳病灶，再依药证逐处恢复。'},wrong:{id:'drain_main_vein',text:'集中抽取主脉，强行压过所有病灶。'}},
    completionFactId:'pgx_danxia_old_herb_proven',stableSupplyId:'pgx_danxia_supply_n',recovery:'强抽主脉会使本次试炼失败；保留证据和普通救治路径，下一次允许入场时可重试。'}
];
export const PGX_DUNGEON_AUTHORS:readonly PgxDungeonAuthor[]=freezePgxData(authors);
/** Entry seed determines each ordinary drop once. Read/refresh never rerolls it. */
export interface DungeonContentCatalog {authors:readonly PgxDungeonAuthor[];profile:typeof pgxEnemyProfile;drop:typeof pgxEnemyDropPlan}
export function buildPgxDungeon(id:string,seed:number,catalog?:DungeonContentCatalog):PgxDungeonContent|undefined {
  const author=(catalog?.authors??PGX_DUNGEON_AUTHORS).find(a=>a.id===id);if(!author)return;
  if(!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw Error('invalid_dungeon_seed');
  const org=author.institutionId,zero={stones:0,items:[]},nodes:AdvancedNode[]=[],nodeText:Record<string,{title:string;text:string;choices?:Record<string,string>}>= {};
  const add=(node:AdvancedNode,title:string,text:string,choices?:Record<string,string>)=>{nodes.push(node);nodeText[node.id]={title,text,...(choices?{choices}:{})};};
  add({id:id+'_evidence',kind:'evidence',factId:author.evidenceFactId,reward:zero},author.evidenceLabel,'先核对现场记录，再按已查明的路线前行。');
  const fight=(suffix:string,index:number)=>{const enemy=(catalog?.profile??pgxEnemyProfile)(org+'_enemy_'+suffix,id);if(!enemy)throw Error('missing_dungeon_profile:'+id+':'+suffix);
    const roll=(hashSeed(seed,'pgx-dungeon-drop-v1',id,index)>>>0)/0x100000000,drop=(catalog?.drop??pgxEnemyDropPlan)(enemy.templateId,id,roll);if(!drop)throw Error('missing_dungeon_drop');
    add({id:id+'_fight_'+index,kind:'battle',enemy:structuredClone(enemy),reward:{stones:0,items:drop.map(d=>({itemKey:d.itemKey,n:d.n}))}},enemy.unit.name,'真实交战胜出才提交本节点成果；失败不能跳过或重复领取。');};
  if(author.kind==='daily'){
    fight(author.enemies[0]!,0);fight(author.enemies[1]!,1);
    add({id:id+'_spring',kind:'spring',ratio:.35,reward:zero},'整备补给','此处按规则恢复三成五气血与法力，也可实际服用自备药品。');
    fight(author.enemies[2]!,2);fight(author.enemies[3]!,3);
  }else{
    fight(author.enemies[0]!,0);
    add({id:id+'_spring',kind:'spring',ratio:.35,reward:zero},'休整补给','保留已查明的证据，整备后选择处理方式。');
    const choice=author.choice!;
    add({id:id+'_choice',kind:'choice',reward:zero,choices:[{id:choice.right.id,cost:{stones:0,stamina:0,items:[]},outcome:'advance',factId:id+'_plan_verified'},
      {id:choice.wrong.id,cost:{stones:0,stamina:0,items:[]},outcome:'fail',factId:null}]},choice.label,'此选择会决定本次试炼能否继续；错误方案会结束本次实例。',{[choice.right.id]:choice.right.text,[choice.wrong.id]:choice.wrong.text});
    fight(author.enemies[1]!,1);fight(author.enemies[2]!,2);
  }
  const definition:AdvancedRealmDefinition={version:2,contentVersion:'pgx-dungeons-v1',id,institutionId:org,entryLoc:author.entryLoc,
    minStage:author.kind==='daily'?{realm:'golden',layer:4}:{realm:'nascent',layer:1},kind:author.kind,dailyLimit:author.kind==='daily'?2:1,
    entryCost:{stones:40,stamina:3,items:[]},stepStamina:2,maxRounds:60,nodes,
    abilities:structuredClone([...new Map([...ABILITY_DEFS,...PGX_ABILITIES].map(a=>[a.id,a])).values()]),statuses:structuredClone([...STATUS_DEFS]),
    consumables:{疗伤丹:{heal:40,mp:0},聚气散:{heal:0,mp:30}}};
  return freezePgxData({version:1,policyId:'pgx-dungeon-content-v1',author:structuredClone(author),seed,definition,nodeText,
    completion:{firstOnlyFactId:author.completionFactId,keyFields:['worldId','ownerId','definitionId'],extraCurrency:0,extraItems:[],
      alreadyCleared:author.kind==='daily'?'allow_repeat_resources':'deny_story_reentry',source:'actual_cleared_instance_receipt'},
    failure:{keepEarned:true,refundEntry:false,resetMainQuest:false,canLeave:true,retry:'next_allowed_entry',help:author.recovery}});
}
