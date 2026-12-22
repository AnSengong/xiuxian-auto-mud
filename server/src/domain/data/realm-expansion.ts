/**
 * REALM-04：元婴 / 化神已有成长实现，MAP-03 按用户确认默认开放新准入。
 * 玩家存档、既有属性与回执读取不依赖开关；配置门槛、新成长入口受开关控制。
 * 旧四境界的数值、层数、先后和强度阶均保持原值。炼虚及以上仍只保留名字。
 */
export const EXPANDED_REALMS = ['nascent', 'spirit'] as const;
export type ExpandedRealm = (typeof EXPANDED_REALMS)[number];
export const EXPANDED_REALM_NAMES: Readonly<Record<ExpandedRealm, string>> = Object.freeze({ nascent: '元婴', spirit: '化神' });

/** 炼虚 / 合体 / 大乘 / 渡劫：只占名字，让配置将来能兼容；现在一律明确拒绝，不当作"未知"含糊过去 */
export const RESERVED_REALM_NAMES: Readonly<Record<string, string>> = Object.freeze({ void: '炼虚', unity: '合体', mahayana: '大乘', tribulation: '渡劫' });

/**
 * 已实现能力，与新准入开关分开。存档读取不依赖运行开关。
 */
export const EXPANDED_PLAYABLE: Readonly<Record<ExpandedRealm, boolean>> = Object.freeze({ nascent: true, spirit: true });

// Shared stage types are checked by H5 too; a Node global is optional here.
const environment = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
// Unset means the approved default; malformed explicit values fail closed.
let open = !!environment && (environment.LGE_REALM_EXPANSION === undefined || environment.LGE_REALM_EXPANSION === '1');
/** 测试 / 装配用：运行中改变开关位置（与 `LGE_SECT_EXPANSION` 同一做法）。生产只读环境变量。 */
export function configureRealmExpansion(enabled: boolean): void { open = enabled; }
export const realmExpansionOpen = (): boolean => open;
/** 新准入需要开关及实现；不能用此函数决定已有存档是否可读。 */
export const expandedRealmPlayable = (id: ExpandedRealm): boolean => open && EXPANDED_PLAYABLE[id];
export const isExpandedRealm = (id: unknown): id is ExpandedRealm => typeof id === 'string' && (EXPANDED_REALMS as readonly string[]).includes(id);
export const isReservedRealm = (id: unknown): boolean => typeof id === 'string' && Object.hasOwn(RESERVED_REALM_NAMES, id);
