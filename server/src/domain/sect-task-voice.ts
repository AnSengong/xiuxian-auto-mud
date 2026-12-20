import type { GameState, WorldState } from './types.ts';
import { SECT_VOICE, SECT_TASK_TEXT_POOLS, type SectTaskScene } from './data/sect-voice.ts';
import { SECT_DAILIES, type SectDailyKey } from './data/sect-economy.ts';
import { playerSectConfig, economyOf } from './sect-economy.ts';
import { SECTS } from './data/sects.ts';
import { taskDepartment, taskMaterials } from './sect-task-policy.ts';
import { hashSeed, worldSeedOf } from './store.ts';
import { npcDefOf } from './npc-registry.ts';
export interface SectTaskVoicePending { scene: SectTaskScene; sectId: string; facts: readonly string[] }
export function sectTaskVoiceAllowed(world: WorldState, npcId: string, pending: SectTaskVoicePending): boolean {
  return Object.hasOwn(SECT_VOICE, npcId) && SECT_VOICE[npcId]!.includes(pending.scene) &&
    SECTS[pending.sectId]?.roles.officer === npcId && !!npcDefOf(world, npcId);
}
/** No model input/decision: four scenes and their protected facts are selected by rules. */
export function sectTaskVoiceOf(s: GameState, id: string, completed?: SectDailyKey): { text: string; pending: SectTaskVoicePending } | null {
  const cfg = playerSectConfig(s.player); if (!cfg || cfg.roles.officer !== id) return null;
  const r = economyOf(s.player), task = r.task;
  const key = completed ?? task?.key, row = key && SECT_DAILIES[key];
  const total = completed ? row!.steps : task?.recipe?.steps ?? row?.steps ?? 0;
  const scene: SectTaskScene = completed ? 'completed' : !task ? 'offered' : task.progress >= total ? 'ready' : 'active';
  const facts = [cfg.name, ...(row ? [row.name] : [])]; let core: string;
  if (!row || !key) { facts.push('眼下没有领着的差事', '宗门事务面板'); core = `${cfg.name}眼下没有领着的差事；请在宗门事务面板选择日常。`; }
  else {
    const rewards = [`${row.stones}下品灵石`, `${row.contribution}贡献`, ...taskMaterials(key).map(m => `${m}×1`)];
    facts.push(...rewards);
    if (scene === 'completed') { facts.push('已交付'); core = `${cfg.name}的${row.name}已交付，酬谢已记账：${rewards.join('、')}。`; }
    else if (scene === 'ready') { facts.push('宗门事务面板', '当面交付'); core = `${cfg.name}的${row.name}做完了，请在宗门事务面板当面交付；酬谢：${rewards.join('、')}。`; }
    else {
      const loc = cfg.departments[taskDepartment(key, task!.progress)], name = cfg.locations[loc]!.name;
      const count = `${task!.progress}/${total}次工作`; facts.push(count, name, '当面交付');
      core = `${cfg.name}的${row.name}目前${count}，下一步去${name}；做完后当面交付，酬谢：${rewards.join('、')}。`;
    }
  }
  const pending = { scene, sectId: cfg.id, facts };
  if (!sectTaskVoiceAllowed(s.world, id, pending)) return null;
  const pool = SECT_TASK_TEXT_POOLS[scene], index = (hashSeed(worldSeedOf(s.world), s.world.tick, s.player.id, id, scene, task?.seq ?? 0) >>> 0) % pool.length;
  return { text: `“${pool[index]!.prefix}${core}${pool[index]!.suffix}”`, pending };
}
