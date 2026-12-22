import {freezePgxData} from './post-golden/gear.ts';
/** D-PGX-FORGE-01: explicit first recipe procedure; no RNG, skill or item-stat changes. */
export const FORGING_RULE=freezePgxData({version:1 as const,id:'pgx-forging-v1',phases:[
 {id:'heat',name:'调火',hint:'器谱要求匀火温养，避免骤火冲散材料灵息。',correct:'warm',choices:[{id:'warm',label:'匀火温养'},{id:'blast',label:'骤火猛炼'}]},
 {id:'shape',name:'定形',hint:'沿器谱纹路定形，强压容易损伤灵纹。',correct:'align',choices:[{id:'align',label:'循纹定形'},{id:'force',label:'强行压形'}]},
 {id:'seal',name:'收灵',hint:'缓收灵息，待器形自行稳固。',correct:'settle',choices:[{id:'settle',label:'缓收灵息'},{id:'rush',label:'骤收灵息'}]}
]});
