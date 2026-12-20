import type {Player} from './types.ts';
import {atkOf} from './store.ts';
import {defenseOf} from './combat.ts';
import {resOf,treasureOf} from './battle/attributes.ts';
import {slotOfItem,SLOT_NAMES} from './data/item-slots.ts';
import type {EquipmentComparison} from '../shared/scene-settlement.ts';
/** Same authoritative readers as actual equipment; clone only, no mutation. */
export function equipmentComparisonOf(p:Player,name:string):EquipmentComparison|undefined {
 const slot=slotOfItem(name);if(!slot||!p.items.some(i=>i.name===name&&i.n>0&&!i.quest))return;
 const candidate={...p,equip:{...p.equip,[slot]:name}};
 const readers:[string,(p:Player)=>number][]=[['攻伐',atkOf],['防御',defenseOf],['法抗',resOf],['法宝灵力加成',p=>treasureOf(p)?.mpBonus??0]];
 return {slot,slotName:SLOT_NAMES[slot],current:p.equip[slot]??null,candidate:name,stats:readers.map(([label,read])=>({label,before:read(p),after:read(candidate),delta:read(candidate)-read(p)}))};
}
