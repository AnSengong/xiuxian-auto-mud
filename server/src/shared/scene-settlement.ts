/** Read-only UI contracts; never a new settlement capability. */
export interface EquipmentComparison { slot:string;slotName:string;current:string|null;candidate:string;stats:Array<{label:string;before:number;after:number;delta:number}> }
export interface SceneSettlement {
 key:string;title:string;state:'settled'|'refused'|'recorded';eventIds:number[];originalKey?:string;
 cost:Array<{text:string;item?:string}>;gain:Array<{text:string;item?:string;note?:string}>;
 progress:string[];details:string[];inventoryItem?:string;
}
