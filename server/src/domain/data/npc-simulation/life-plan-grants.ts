import type {CompiledConfiguration} from '../../npc-simulation/validation.ts';
import type {LifePlanAuthority,LifePrimitive} from '../../npc-simulation/life-plan.ts';
import {compileNpcSimulationLifePilot} from './life-pilot.ts';

/** D-NPC-SIM-P7-24: each row is a separate named authorization, never derived from tier. */
const REVIEWED:readonly [string,string,readonly LifePrimitive[]][]=[
  ['zhaotieshan','smith',['tidy','practice','pause','inspect']],
  ['wangzhanggui','innkeeper',['tidy','pause','inspect']],
  ['custom_npc_qingshi_grocer','grocer',['tidy','pause','inspect']],
  ['custom_npc_qingshi_villager','villager',['tidy','practice','pause']],
  ['qingyun_qingshi_patrol','patrol',['tidy','practice','pause','inspect']],
];
export const LIFE_PLAN_DOMAINS:Readonly<Record<string,string>>={
  smith:'铁铺内整理旧工具、照看炉边、舒展肩背练习步法、歇脚；不可打造物品或授艺',
  innkeeper:'酒肆内整理桌椅和茶具、擦拭柜台、歇脚；不可交易、给客人东西',
  grocer:'摊位整理现有杂货、擦拭柜台、查看账簿、歇脚；不可补货、交易或改价',
  villager:'原地清扫、整理旧物、舒展身体、歇脚；不可创建人物或任务',
  patrol:'原地整理佩具、舒展身体、察看脚下道路、歇脚；不可战斗、发现敌人或离开岗位',
};
export function createPilotLifePlanAuthority(configs:readonly CompiledConfiguration[],enabled:()=>boolean):LifePlanAuthority{
  const reviewed=compileNpcSimulationLifePilot().configurations;
  // Reusing a profession/binding with a different revision does not silently gain permission.
  const grants=REVIEWED.flatMap(([npcId,professionId,primitives])=>{
    const expected=reviewed.find(c=>c.binding.id===npcId);
    const c=configs.find(c=>c.binding.id===npcId&&c.profession.id===professionId&&c.revision===3&&c.fingerprint===expected?.fingerprint);
    return c?[Object.freeze({npcId,professionId,primitives:Object.freeze([...primitives]),fingerprint:c.fingerprint,grantId:'life_plan_p7_24_'+npcId})]:[];
  });
  return Object.freeze({enabled,grants:Object.freeze(grants)});
}
