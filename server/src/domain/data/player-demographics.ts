import type { PlayerFlags } from '../types.ts';

/** 入世资料，纯展示；年龄冻结，不参与寿命或属性结算。 */
export const BIRTH_AGE_MIN = 18;
export const BIRTH_AGE_MAX = 35;
type Demographics = NonNullable<PlayerFlags['demographics']>;

export function playerDemographicsFromSeed(seed: number): Demographics {
  const value = seed >>> 0;
  return { gender: (value & 1) === 0 ? '男' : '女', age: BIRTH_AGE_MIN + ((value >>> 1) % (BIRTH_AGE_MAX - BIRTH_AGE_MIN + 1)) };
}

export function parsePlayerDemographics(value: unknown): Demographics | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const data = value as Record<string, unknown>;
  if ((data.gender !== '男' && data.gender !== '女') || typeof data.age !== 'number' || !Number.isInteger(data.age) || data.age < BIRTH_AGE_MIN || data.age > BIRTH_AGE_MAX) return undefined;
  return { gender: data.gender, age: data.age };
}

export function demographicsViewOf(value: unknown): (Demographics & { ageLabel: string }) | undefined {
  const data = parsePlayerDemographics(value);
  return data ? { ...data, ageLabel: `${data.age}岁` } : undefined;
}
