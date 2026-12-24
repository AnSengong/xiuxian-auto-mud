/**
 * 受限宏观世界变局原语（`world_shift` · 纯规则模块，零 IO）。
 *
 * 纪律：
 * 1. 按当前地点所属区域严格限定允许改动的公开世界变量白名单，模型只能选 `target`（`<varKey>:up|down`）与 `magnitude`（`small|medium|large`），永不填具体数值；
 * 2. 单步硬限幅 ±1 / ±2 / ±3，结果经 `clampVar` 钳制在 `0..100`；单玩家单世界日累计变动硬上限 `WORLD_SHIFT_DAILY_CAP = 6`；
 * 3. 对外叙事严守铁律 6（零原始数字），并按 `evolution-receipt.ts` 契约在跨档或黑风寨势力变动时构造可追溯的 `WorldEvolutionTrace`。
 */
import type { WorldEvolutionTrace, WorldState, WorldVarKey } from './types.ts';
import { LOCATIONS } from './world-data.ts';
import { WORLD_VAR_META, clampVar } from './data/world-vars.ts';
import { coreSectIdForLocation } from './dynamic-sects.ts';
import { EVOLUTION_PERIOD, REGIONS, bandOf } from './world-evolution.ts';

export type WorldShiftDir = 'up' | 'down';
export type WorldShiftMagnitude = 'small' | 'medium' | 'large';

/** 单步变动绝对值（严格可控反推：±1 / ±2 / ±3） */
export const WORLD_SHIFT_STEP: Readonly<Record<WorldShiftMagnitude, number>> = Object.freeze({
  small: 1,
  medium: 2,
  large: 3
});

/** 单名玩家每个世界日通过奇遇推动宏观世界的累计绝对变动上限（防刷爆世界） */
export const WORLD_SHIFT_DAILY_CAP = 6;

export interface WorldShiftOption {
  readonly target: string;
  readonly varKey: WorldVarKey;
  readonly dir: WorldShiftDir;
  readonly label: string;
}

const DIRECTION_LABELS: Readonly<Record<WorldVarKey, { up: string; down: string }>> = Object.freeze({
  zhen_safety: { up: '镇中治安转安', down: '镇中治安转紧' },
  zhen_prosperity: { up: '镇市商贸转旺', down: '镇市商贸转淡' },
  zhen_food_pressure: { up: '镇中粮价吃紧', down: '镇中粮价趋缓' },
  market_material_price: { up: '坊市灵材看涨', down: '坊市灵材回落' },
  route_safety: { up: '商路风声转安', down: '商路风声转紧' },
  bandit_power: { up: '黑风寨势头见涨', down: '黑风寨势头受挫' },
  bandit_morale: { up: '山寨人心见振', down: '山寨人心动摇' },
  bandit_men: { up: '山寨人马添丁', down: '山寨人马折损' },
  bandit_supply: { up: '山寨补给充裕', down: '山寨补给吃紧' },
  qingyun_anomaly: { up: '山中异动渐浓', down: '山中异动渐平' },
  qingyun_spirit: { up: '青云灵气见盛', down: '青云灵气见薄' },
  sect_faction_balance: { up: '宗门求变声势增', down: '宗门守成声势增' }
});

/** 按地点所属区域返回合法可改动的公开世界变量白名单（不含私有/无关变量）。 */
export function allowedWorldShiftVarsForLocation(loc: string): readonly WorldVarKey[] {
  const def = LOCATIONS[loc];
  if (!def) return [];
  if (loc.startsWith('yj_')) {
    return ['market_material_price', 'zhen_prosperity', 'route_safety'];
  }
  if (coreSectIdForLocation(loc) !== null || def.tag === '山') {
    return ['qingyun_spirit', 'qingyun_anomaly', 'sect_faction_balance'];
  }
  if (def.tag === '镇') {
    return ['zhen_safety', 'zhen_prosperity', 'zhen_food_pressure', 'market_material_price'];
  }
  if (def.tag === '界' || def.tag === '野') {
    return ['route_safety', 'bandit_power', 'bandit_morale', 'qingyun_anomaly'];
  }
  return ['route_safety', 'market_material_price'];
}

export function worldShiftOptionsForLocation(loc: string): WorldShiftOption[] {
  const vars = allowedWorldShiftVarsForLocation(loc);
  const out: WorldShiftOption[] = [];
  for (const varKey of vars) {
    const labels = DIRECTION_LABELS[varKey];
    out.push({ target: `${varKey}:up`, varKey, dir: 'up', label: labels.up });
    out.push({ target: `${varKey}:down`, varKey, dir: 'down', label: labels.down });
  }
  return out;
}

export function parseWorldShiftTarget(target: unknown): { varKey: WorldVarKey; dir: WorldShiftDir } | null {
  if (typeof target !== 'string') return null;
  const idx = target.indexOf(':');
  if (idx <= 0) return null;
  const varKey = target.slice(0, idx) as WorldVarKey;
  const dir = target.slice(idx + 1);
  if (!Object.hasOwn(WORLD_VAR_META, varKey)) return null;
  if (dir !== 'up' && dir !== 'down') return null;
  return { varKey, dir };
}

export function isAllowedWorldShiftTarget(loc: string, target: unknown): boolean {
  const parsed = parseWorldShiftTarget(target);
  if (!parsed) return false;
  return allowedWorldShiftVarsForLocation(loc).includes(parsed.varKey);
}

export function worldShiftTargetLabel(target: string): string {
  const parsed = parseWorldShiftTarget(target);
  if (!parsed) return '世局微澜';
  return DIRECTION_LABELS[parsed.varKey][parsed.dir];
}

/** 计算本步受限且夹紧后的实际世界变量变化（纯函数）。 */
export function computeWorldShiftDelta(input: {
  before: number;
  dir: WorldShiftDir;
  magnitude: WorldShiftMagnitude;
  usedToday: number;
}): { after: number; actualDelta: number; capped: boolean } {
  const remaining = Math.max(0, WORLD_SHIFT_DAILY_CAP - Math.max(0, Math.trunc(input.usedToday)));
  const wanted = WORLD_SHIFT_STEP[input.magnitude];
  const allowedStep = Math.min(wanted, remaining);
  if (allowedStep <= 0) {
    return { after: clampVar(input.before), actualDelta: 0, capped: true };
  }
  const signed = input.dir === 'up' ? allowedStep : -allowedStep;
  const after = clampVar(input.before + signed);
  return { after, actualDelta: after - clampVar(input.before), capped: allowedStep < wanted };
}

/** 面向玩家/公共事件流的定性中文白描（零数字，符合防幻觉与铁律 6）。 */
export function worldShiftPublicNarrative(locName: string, varKey: WorldVarKey, dir: WorldShiftDir): string {
  const map: Record<WorldVarKey, { up: string; down: string }> = {
    zhen_safety: {
      up: `${locName}一带传开这桩见闻，入夜后的街面比前些日子安稳了些。`,
      down: `${locName}一带风声暗紧，入夜后不少铺面早早上了门板。`
    },
    zhen_prosperity: {
      up: `${locName}近来人气略旺，沿街商旅往来比先前热络了几分。`,
      down: `${locName}市井风声偏冷，铺面里的客流比先前清淡了些。`
    },
    zhen_food_pressure: {
      up: `受近日风声牵动，${locName}粮米市价隐隐透出吃紧的势头。`,
      down: `${locName}米粮周转顺畅了些，街坊紧绷的心气稍稍松缓。`
    },
    market_material_price: {
      up: `坊间议论渐起，${locName}一带常用灵材的行情悄然看涨。`,
      down: `${locName}一带灵材货色见宽，摊前喊价渐渐缓和下来。`
    },
    route_safety: {
      up: `${locName}近来的消息传到路上，过往商队与行脚客胆气略壮。`,
      down: `${locName}传出不太平的动静，南来北往的脚夫都放慢了脚程。`
    },
    bandit_power: {
      up: `道上传言黑风寨借着这番风声又添了几分嚣张气焰。`,
      down: `${locName}这桩变故传开后，黑风寨在官道上的气焰收敛了些。`
    },
    bandit_morale: {
      up: `山野间私语不断，黑风寨一伙近来显得愈发张扬。`,
      down: `山道间风声流转，黑风寨一众喽啰的士气暗中低落了几分。`
    },
    bandit_men: {
      up: `黑风寨近来又聚拢了些亡命徒，山道暗影愈发难测。`,
      down: `黑风寨近来折损了些人手，山道上露面的眼线少了几分。`
    },
    bandit_supply: {
      up: `传闻黑风寨近来得了一批外路补给，营寨烟火更盛。`,
      down: `传闻黑风寨近日补给受阻，山中用度显得捉襟见肘。`
    },
    qingyun_anomaly: {
      up: `${locName}传出几缕难以言说的异象，上山修士眉间多添了几分戒备。`,
      down: `${locName}一带浮躁的山气渐归沉静，先前的异动缓和了些许。`
    },
    qingyun_spirit: {
      up: `${locName}周遭灵机隐隐流转，山间清气比往日更见充沛。`,
      down: `${locName}一带灵气略显驳杂清减，吐纳时须更费几分心神。`
    },
    sect_faction_balance: {
      up: `山门内外议论四起，宗中主张变通求进的声音渐渐响亮。`,
      down: `此事传回山门，宗中看重旧法守成的声音稳住了阵脚。`
    }
  };
  return map[varKey][dir];
}

const EVOLUTION_REGION_OF_VAR: Partial<Record<WorldVarKey, 'blackwind' | 'zhen'>> = {
  bandit_supply: 'blackwind',
  bandit_morale: 'blackwind',
  bandit_men: 'blackwind',
  bandit_power: 'blackwind',
  route_safety: 'blackwind',
  zhen_food_pressure: 'zhen',
  zhen_prosperity: 'zhen'
};

/**
 * 若本次 `world_shift` 触发了既有世界演化体系的跨档（`world.threshold`）或黑风寨势力变动，
 * 严格按 `evolution-receipt.ts` 契约构造权威演化事件描述，供 `persistBatch` 自动沉淀回执与世界机会。
 */
export function worldShiftEvolutionEvent(
  w: WorldState,
  varKey: WorldVarKey,
  before: number,
  after: number,
  causeEventId: number
): { loc: string; trace: WorldEvolutionTrace; text: string; causeEventId: number } | null {
  if (w.worldEvolution !== true || before === after) return null;
  const region = EVOLUTION_REGION_OF_VAR[varKey];
  if (!region) return null;
  const anchor = REGIONS[region];
  if (!anchor) return null;

  const cycle = Math.floor(w.tick / EVOLUTION_PERIOD);
  const fromBand = bandOf(varKey, before, undefined);
  const toBand = bandOf(varKey, after, fromBand);
  const dir: WorldShiftDir = after > before ? 'up' : 'down';

  if (fromBand !== toBand) {
    return {
      loc: anchor.loc,
      causeEventId,
      text: worldShiftPublicNarrative(LOCATIONS[anchor.loc]?.name ?? anchor.name, varKey, dir),
      trace: {
        ruleId: 'world.threshold',
        cycle,
        region,
        reason: 'band_crossed',
        delta: {},
        transition: { key: varKey, from: before, to: after, fromBand, toBand }
      }
    };
  }

  // 非跨档演化回执在 evolution-receipt.ts 中要求 cycle >= 1
  if (cycle >= 1 && (varKey === 'bandit_power' || varKey === 'bandit_morale')) {
    const delta = after - before;
    const trace: WorldEvolutionTrace = varKey === 'bandit_power'
      ? { ruleId: 'blackwind.strength', cycle, region: 'blackwind', reason: 'power_approach', delta: { bandit_power: delta } }
      : {
          ruleId: 'blackwind.morale',
          cycle,
          region: 'blackwind',
          reason: delta > 0 ? 'morale_supplied' : 'morale_shortage',
          delta: { bandit_morale: delta }
        };
    return {
      loc: anchor.loc,
      causeEventId,
      text: worldShiftPublicNarrative(LOCATIONS[anchor.loc]?.name ?? anchor.name, varKey, dir),
      trace
    };
  }
  return null;
}

/** 供 Prompt 快照使用的当前定性档位（绝不暴露原始数值）。 */
export function qualitativeBandOfVar(w: WorldState, varKey: WorldVarKey): string {
  const v = w.vars[varKey];
  if (v < 30) return '偏低';
  if (v > 70) return '偏高';
  return '平稳';
}
