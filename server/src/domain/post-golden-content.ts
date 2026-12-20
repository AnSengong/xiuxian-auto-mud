/** PGX content wiring. Pure import; the host explicitly publishes definitions during preparation. */
import type {AdvancedArt} from './arts.ts';
import {PGX_DUNGEON_AUTHORS,type PgxDungeonAuthor} from './data/post-golden/dungeons.ts';
import {validateAdvancedArt} from './arts.ts';
import type {PgxHeadPacket} from './sect-referral.ts';
import type {PgxCraftRecipe} from './sect-crafting.ts';
import type {PgxSupplyWiring} from './data/post-golden/supply.ts';
import type {PgxEnemyContent,PgxEnemyProfile} from './data/post-golden/enemies.ts';
import type {PgxItemContent} from './data/post-golden/gear.ts';
import {PGX_MATERIALS,PGX_GEAR,PGX_BOOKS,PGX_GEAR_ABILITIES,freezePgxData} from './data/post-golden/gear.ts';
import {PGX_ARTS} from './data/post-golden/arts.ts';
import {PGX_ENEMIES,PGX_ENEMY_PROFILES} from './data/post-golden/enemies.ts';
import {PGX_CRAFT_RECIPES} from './data/post-golden/recipes.ts';
import {ITEMS,BEASTS} from './world-data.ts';
import {GONGFA,registerGongfa} from './data/gongfa.ts';
import {ARMOR,ARMOR_DEF,registerArmor,type ArmorDef} from './data/armor.ts';
import {battleContent,registerBattleAbilities} from './battle/content.ts';
import {registerEnemyAliases,templateOf} from './battle/enemy.ts';
import {ENEMY_BATTLE} from './data/enemy-battle.ts';
import {validateContent} from './battle/engine.ts';
import {FOE_RESULTS,registerFoeResultAliases} from './combat-text.ts';

export interface PgxContentPacket {
  exploration?:readonly {locationId:string;materialId:string;fortuneSource:true;minStage:import('./sect-affiliation.ts').PgxStageReq}[];
  dungeonAuthors?:readonly PgxDungeonAuthor[];
  institutionId:string;items:readonly PgxItemContent[];arts:readonly AdvancedArt[];
  enemies:readonly PgxEnemyContent[];profiles:readonly PgxEnemyProfile[];recipes:readonly PgxCraftRecipe[];
  publicOutdoor:boolean;outdoorLocationIds:readonly string[];
}
const publicIds=['pgx_qingxuan','pgx_taixuan','pgx_danxia'];
export const PGX_CONTENT_PACKETS:readonly PgxContentPacket[]=freezePgxData([...publicIds,'pgx_wuxiang','pgx_guicang'].map(institutionId=>({
  exploration:publicIds.includes(institutionId)?['wild','depth','story','spirit'].map((part,i)=>({locationId:institutionId+'_'+part,materialId:PGX_MATERIALS.filter(m=>m.institutionId===institutionId)[[0,2,3,3][i]!]!.id,fortuneSource:true as const,minStage:([{realm:'golden',layer:1},{realm:'golden',layer:4},{realm:'nascent',layer:1},{realm:'spirit',layer:1}] as const)[i]!})):[],
  dungeonAuthors:PGX_DUNGEON_AUTHORS.filter(d=>d.institutionId===institutionId),
  institutionId,items:[...PGX_MATERIALS,...PGX_GEAR,...PGX_BOOKS].filter(x=>x.institutionId===institutionId),
  arts:PGX_ARTS.filter(x=>x.institutionId===institutionId),enemies:PGX_ENEMIES.filter(x=>x.institutionId===institutionId),
  profiles:PGX_ENEMY_PROFILES.filter(p=>PGX_ENEMIES.some(e=>e.id===p.templateId&&e.institutionId===institutionId)),
  recipes:PGX_CRAFT_RECIPES.filter(x=>x.institutionId===institutionId),publicOutdoor:publicIds.includes(institutionId),
  outdoorLocationIds:publicIds.includes(institutionId)?['wild','depth','spirit'].map(s=>institutionId+'_'+s):[]
})));
export function pgxContentPacketFor(id:string):PgxContentPacket|undefined{return PGX_CONTENT_PACKETS.find(p=>p.institutionId===id);}
/** Explicit authoring helper. Shared physical items retain their original item keys and effects. */
export function clonePgxContentPacket(base:PgxContentPacket,targetId:string):PgxContentPacket {
  if(!/^[a-z][a-z0-9_]*$/.test(targetId)||targetId===base.institutionId)throw new Error('invalid clone institution');
  const remap=(v:unknown):unknown=>typeof v==='string'?(v===base.institutionId||v.startsWith(base.institutionId+'_')?targetId+v.slice(base.institutionId.length):v):Array.isArray(v)?v.map(remap):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,remap(x)])):v;
  const copy=remap(base) as PgxContentPacket;
  copy.items.forEach((item,i)=>{item.item=base.items[i]!.item;});
  copy.enemies.forEach((enemy,i)=>{const original=base.enemies[i]!;const source=original.resultTextKey??original.id;if(FOE_RESULTS[source])enemy.resultTextKey=source;});
  return freezePgxData(copy);
}
/** Identity-only test/extension institutions need no content packet. No ancestry or prefix inference. */
export function contentFor(heads:readonly PgxHeadPacket[],extraPackets:readonly PgxContentPacket[]=[]):readonly PgxContentPacket[]{
  const all=[...extraPackets,...PGX_CONTENT_PACKETS];
  return heads.flatMap(h=>{const p=all.find(p=>p.institutionId===h.institution.id);return p?[p]:[];});
}

const arts=new Map<string,AdvancedArt>(),recipes=new Map<string,PgxCraftRecipe>(),profiles=new Map<string,PgxEnemyProfile>();
const enemies=new Map<string,PgxEnemyContent>(),items=new Map<string,PgxItemContent>();
type RegisteredBeast=(typeof BEASTS)[number];
const ownedBeasts=new Map<string,{row:RegisteredBeast;base:RegisteredBeast;publishedLocs:readonly string[]}>();
let activePackets:readonly PgxContentPacket[]=[],enabled=false;
const profileKey=(templateId:string,source:string)=>templateId+'@'+source;
export function pgxRegisteredArt(id:string):AdvancedArt|undefined{return arts.get(id);}
export function pgxRegisteredRecipe(id:string):PgxCraftRecipe|undefined{return recipes.get(id);}
export function pgxRegisteredProfile(templateId:string,source:string):PgxEnemyProfile|undefined{return profiles.get(profileKey(templateId,source));}
export function pgxRegisteredEnemy(id:string):PgxEnemyContent|undefined{return enemies.get(id);}
export function pgxRegisteredItem(id:string):PgxItemContent|undefined{return items.get(id);}
export function pgxInstitutionContentEnabled(id:string):boolean{return enabled&&activePackets.some(p=>p.publicOutdoor&&p.institutionId===id);}
export function pgxOutdoorEnabled(templateId:string,source:string):boolean{
  const e=enemies.get(templateId);return !!e&&enabled&&activePackets.some(p=>p.publicOutdoor&&p.institutionId===e.institutionId&&p.outdoorLocationIds.includes(source)&&p.profiles.some(q=>q.templateId===templateId&&q.profileSource===source));
}
export function pgxContentWiring():PgxSupplyWiring {
  const active=enabled?activePackets.filter(p=>p.publicOutdoor):[];
  return{version:1,sourceIds:[],craftIds:active.flatMap(p=>p.recipes.map(r=>r.id)),learnedArtIds:active.flatMap(p=>p.arts.map(a=>a.id)),
    enemyProfileKeys:active.flatMap(p=>p.profiles.filter(q=>p.outdoorLocationIds.includes(q.profileSource)).map(q=>profileKey(q.templateId,q.profileSource)))};
}
// Stable structural equality accepts an identical existing minimal-item registration regardless of property order.
function canonical(v:unknown):string {if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';return JSON.stringify(v);}
function same(a:unknown,b:unknown):boolean{return canonical(a)===canonical(b);}
function check<T>(table:Map<string,T>,id:string,value:T,label:string):void{const old=table.get(id);if(old){if(!same(old,value))throw new Error(label+' collision: '+id);return;}table.set(id,value);}
function armorRow(item:PgxItemContent):ArmorDef{return{name:item.itemKey,def:item.item.def??0,...(item.item.res===undefined?{}:{res:item.item.res}),price:item.item.price??0,desc:item.item.desc,from:'总宗器房按配方制作'};}

/** Pure preflight for the host: neither registries nor current source availability are changed. */
export function validatePgxContent(packets:readonly PgxContentPacket[]=PGX_CONTENT_PACKETS):void {preparePgxContent(packets,false,false);}
/** Validation precedes all publication. OFF retains owned/learned definitions, but withdraws new acquisition sources. */
export function registerPgxContent(packets:readonly PgxContentPacket[]=PGX_CONTENT_PACKETS,on=true):void {preparePgxContent(packets,on,true);}
function preparePgxContent(packets:readonly PgxContentPacket[],on:boolean,publish:boolean):void {
  for(const [key,owned]of ownedBeasts){
    const found=BEASTS.filter(b=>b.key===key);
    if(found.length!==1||found[0]!==owned.row||!same(owned.row.locs,owned.publishedLocs)||!same({...owned.row,locs:owned.base.locs},owned.base))throw new Error('owned beast collision: '+key);
  }
  const all=[...PGX_CONTENT_PACKETS,...packets],nextArts=new Map(arts),nextRecipes=new Map(recipes),nextProfiles=new Map(profiles),nextEnemies=new Map(enemies),nextItems=new Map(items);
  const itemDefs=new Map(Object.entries(ITEMS)),gongfa=new Map(Object.entries(GONGFA)),abilities=new Map(battleContent().abilities);
  const aliases=new Map<string,unknown>();
  for(const a of PGX_GEAR_ABILITIES)check(abilities,a.id,a,'ability');
  const armorRows:ArmorDef[]=[];
  for(const packet of all){
    if(!packet.institutionId||(!packet.publicOutdoor&&packet.outdoorLocationIds.length))throw new Error('invalid content packet');
    for(const i of packet.items){if(i.institutionId!==packet.institutionId||i.itemKey!==i.item.key)throw new Error('item owner mismatch');check(nextItems,i.id,i,'item metadata');check(itemDefs,i.itemKey,i.item,'item');if(i.item.slot==='armor'){const row=armorRow(i),old=ARMOR.find(a=>a.name===row.name);if(old&&!same(old,row)||Object.hasOwn(ARMOR_DEF,row.name)&&ARMOR_DEF[row.name]!==row.def)throw new Error('armor collision: '+row.name);if(!armorRows.some(a=>a.name===row.name))armorRows.push(row);}}
    for(const a of packet.arts){if(a.institutionId!==packet.institutionId||validateAdvancedArt(a,battleContent()).length)throw new Error('invalid art: '+a.id);check(nextArts,a.id,a,'art');check(gongfa,a.id,a.gongfa,'gongfa');check(abilities,a.ability.id,a.ability,'ability');}
    for(const r of packet.recipes){if(r.institutionId!==packet.institutionId)throw new Error('recipe owner mismatch');check(nextRecipes,r.id,r,'recipe');}
    for(const e of packet.enemies){if(e.institutionId!==packet.institutionId)throw new Error('enemy owner mismatch');check(nextEnemies,e.id,e,'enemy');}
    for(const p of packet.profiles){const policy=ENEMY_BATTLE[p.policyAlias];if(!packet.enemies.some(e=>e.id===p.templateId)||!policy)throw new Error('invalid enemy profile');check(nextProfiles,profileKey(p.templateId,p.profileSource),p,'profile');check(aliases,p.templateId,policy,'enemy alias');const old=templateOf(p.templateId);if(old&&!same(old,policy))throw new Error('enemy alias collision');}
  }
  const errors=validateContent({...battleContent(),abilities});if(errors.length)throw new Error('invalid abilities: '+errors.join(';'));
  const beasts:typeof BEASTS=[];
  for(const packet of all.filter(p=>p.publicOutdoor))for(const p of packet.profiles.filter(p=>packet.outdoorLocationIds.includes(p.profileSource))){
    const e=packet.enemies.find(e=>e.id===p.templateId)!;
    const row={key:e.id,name:e.name,hp:p.unit.hpMax,atk:p.unit.atk,drop:null,cult:0,locs:[p.profileSource],...(e.tier==='boss'?{tier:'elite' as const,guard:true}:e.tier==='elite'?{tier:'elite' as const}:{} )};
    const owned=ownedBeasts.get(row.key),pending=beasts.find(b=>b.key===row.key),old=BEASTS.find(b=>b.key===row.key);
    if(owned){if(!same(owned.base,row))throw new Error('beast collision: '+row.key);}
    else if(old)throw new Error('unowned beast collision: '+row.key);
    else if(pending){if(!same(pending,row))throw new Error('beast collision: '+row.key);}
    else beasts.push(row);
  }
  const resultAliases=[...nextEnemies.values()].filter(e=>e.resultTextKey).map(e=>({id:e.id,source:e.resultTextKey!}));
  registerFoeResultAliases(resultAliases,false);
  const nextActivePackets=freezePgxData(structuredClone(packets));
  if(!publish)return;
  registerFoeResultAliases(resultAliases);
  registerGongfa([...nextArts.values()].map(a=>a.gongfa).filter(a=>!Object.hasOwn(GONGFA,a.key)));registerBattleAbilities([...abilities.values()]);registerArmor(armorRows.filter(row=>!ARMOR.some(a=>a.name===row.name)));
  registerEnemyAliases([...nextProfiles.values()].map(p=>({id:p.templateId,policyAlias:p.policyAlias})));
  for(const [key,value]of itemDefs)ITEMS[key]=value;BEASTS.push(...beasts);
  for(const row of beasts)ownedBeasts.set(row.key,{row,base:freezePgxData(structuredClone(row)),publishedLocs:[...row.locs]});
  for(const [target,source]of [[arts,nextArts],[recipes,nextRecipes],[profiles,nextProfiles],[enemies,nextEnemies],[items,nextItems]] as const){target.clear();for(const [key,value]of source)(target as Map<string,unknown>).set(key,value);}
  activePackets=nextActivePackets;enabled=on;
  // Every consumer of the old BEASTS table now sees the same source availability, including ambient narration.
  // Keep the exact owned row and array order; only its published location list changes on host reconfiguration.
  for(const [key,owned]of ownedBeasts){const locs=owned.base.locs.filter(loc=>pgxOutdoorEnabled(key,loc));owned.row.locs=locs;owned.publishedLocs=[...locs];}
}
