/** Configured, real ordinary exploration tables. Feature OFF removes only our installation. */
import {EXPLORE_TABLES,type ExploreEntry} from './data/explore-tables.ts';
import type {PgxContentPacket} from './post-golden-content.ts';
const installed=new Map<string,ExploreEntry[]>();
const scopes=new Map<string,{institutionId:string;minStage:import('./sect-affiliation.ts').PgxStageReq}>();
export const pgxExplorationScope=(loc:string)=>scopes.get(loc);
export function configurePgxExploration(packets:readonly PgxContentPacket[],enabled:boolean):void{
  for(const [id,table]of installed){if(EXPLORE_TABLES[id]!==table)throw Error('pgx_explore_collision');delete EXPLORE_TABLES[id];}installed.clear();
  scopes.clear();if(!enabled)return;
  for(const packet of packets)for(const source of packet.exploration??[]){
    if(EXPLORE_TABLES[source.locationId])throw Error('pgx_explore_collision');const item=packet.items.find(i=>i.id===source.materialId);if(!item||item.kind!=='material')throw Error('pgx_explore_material_missing');
    const table:ExploreEntry[]=[{name:item.itemKey,weight:1,text:'你依照现场纹理查验，从石隙与草根间收起一份'+item.itemKey+'。'}];EXPLORE_TABLES[source.locationId]=table;installed.set(source.locationId,table);scopes.set(source.locationId,{institutionId:packet.institutionId,minStage:source.minStage});
  }
}
