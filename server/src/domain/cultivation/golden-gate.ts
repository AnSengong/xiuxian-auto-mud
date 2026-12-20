/**
 * 金丹新入口开关（默认关闭）：控制结丹/晋升、获取/护法与区域准入，不控制合法持久境界的读取。
 * 已有金丹档在关闭态仍保留品质、属性和回执。初值取自 shared/config；测试用 setGoldenCoreEnabled 切换。
 */
import { CH3_GOLDEN_ENABLED } from '../../shared/config.ts';

let enabled = CH3_GOLDEN_ENABLED;
export function setGoldenCoreEnabled(on: boolean): void { enabled = on === true; }
export function goldenCoreEnabled(): boolean { return enabled; }
