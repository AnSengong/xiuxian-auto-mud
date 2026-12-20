/** 切磋总开关（CH3-SPAR-01，默认关）：关闭时 `spar` 动作一律拒绝、快照不带切磋视图，对现有玩法零影响。初值取自 shared/config。 */
import { CH3_SPAR_ENABLED } from '../shared/config.ts';

let enabled = CH3_SPAR_ENABLED;
export function setSparEnabled(on: boolean): void { enabled = on === true; }
export function sparEnabled(): boolean { return enabled; }
