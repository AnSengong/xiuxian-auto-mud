/**
 * 世界事件提案的合法选项表：效果枚举、可用怪物/物品池、临时原型 NPC 与可选效果上限。
 * 供 free-encounter 的 Validator 与 settlement 共用，纯规则只读。
 */
import { EVENT_ARCHETYPES, eventCast } from '../domain/data/event-archetypes.ts';
import { BEASTS, ITEMS, LOCATIONS } from '../domain/world-data.ts';
import { pgxRegisteredEnemy } from '../domain/post-golden-content.ts';
import { huntPoolAt } from '../domain/actions/fight.ts';
import { worldShiftOptionsForLocation } from '../domain/world-shift.ts';
import { world } from './runtime.ts';
import type { Player } from '../domain/types.ts';
import { playerAgeViewOf } from '../domain/age-lifespan.ts';
import type { ActiveChain } from '../db/repositories/llm-world-state-repo.ts';
import type { FrontierContext } from './dynamic-map-service.ts';

export const WORLD_EFFECTS=['cult_gain','stones_gain','mp_cost','hp_damage','item_roll','status_add',
  'relation_delta','rumor_add','clue_add','trigger_battle','start_chain','retreat','lifespan_cost','lifespan_gain','world_shift','discover_place'] as const;

export function beastPool(p:Player) {
  return huntPoolAt(p.loc,world()).filter(b=>BEASTS.some(def=>def.key===b.key) &&
    !pgxRegisteredEnemy(b.key) && b.tier!=='elite' && b.atk<=8+Math.min(12,p.realm)*5);
}

export function itemPool(p:Player) {
  const materials=['灵芝草'];
  if(LOCATIONS[p.loc]?.tag==='野') {
    materials.push('兽皮');
    if(p.realm>=1) materials.push(...beastPool(p).map(b=>b.drop??''));
  }
  return [...new Set(materials)].filter(k=>ITEMS[k]?.type==='mat');
}

export function limitsFor(p:Player,active:ActiveChain|null,continuing:boolean,people:number,clueCount:number,frontier?:FrontierContext) {
  const cast=continuing && active?.archetype_id
    ? EVENT_ARCHETYPES.filter(a=>a.id===active.archetype_id) : eventCast(p.loc,LOCATIONS[p.loc]!.tag,p.realm);
  const names=Object.fromEntries(cast.map(a=>[a.id,continuing && active?.archetype_id
    ? (active.name ? [active.name] : []) : [...a.names]]));
  const lockedArchetypeName = continuing && active?.archetype_id && active.name ? active.name : undefined;
  const beasts=beastPool(p).map(b=>b.key);
  const items=itemPool(p);
  const worldShifts=worldShiftOptionsForLocation(p.loc);
  const canDiscoverPlace = frontier?.canDiscoverNew === true;
  const effects=WORLD_EFFECTS.filter(type=>{
    switch(type) {
      case 'start_chain':return !active || (continuing && active.step<2);
      case 'clue_add':return clueCount<12;
      case 'item_roll':return items.length>0;
      case 'relation_delta':return people>0;
      case 'trigger_battle':return beasts.length>0 && p.hp>0;
      case 'lifespan_cost':return playerAgeViewOf(p,world().day).remainingYears>5;
      case 'lifespan_gain':return true;
      case 'world_shift':return worldShifts.length>0;
      case 'discover_place':return canDiscoverPlace;
      default:return true;
    }
  });
  return {effects,beasts,items,names,cast,lockedArchetypeName,worldShifts,canDiscoverPlace};
}
