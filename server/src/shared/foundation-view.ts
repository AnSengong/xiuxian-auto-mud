/** Independent server projection; no client-side rule inputs or private save fields. */
export interface FoundationSubmitAction { readonly type: 'breakthrough'; readonly id: string; /** 结丹渡劫的选择（JSON：pills / talismans / treasure / array），服务端逐项校验 */ readonly text?: string }
/** 结丹物品的一条获取途径（服务端算好可用性与理由；前端只显示并原样回传 action） */
export interface AcquisitionEntryView {
  key: string; via: 'craft' | 'exchange'; item: string; owned: number; place: string; cost: string;
  status: 'available' | 'blocked'; reason?: string;
  action: { type: 'golden_craft' | 'golden_exchange'; id: string; name: string };
}
/** 护法 / 报备的一条条目（服务端算好可用性；前端只显示并原样回传 action） */
export interface GuardianEntryView {
  key: string; npcId: string; name: string; place: string; fee: string; done: boolean;
  status: 'available' | 'blocked' | 'done'; reason?: string;
  action: { type: 'golden_guardian' | 'golden_permit'; id: string; text: string };
}
/** 结丹渡劫可选项（服务端按背包与所在地生成；前端只展示与回传选择，不计算成败） */
export interface TribulationOptionsView {
  bolts: number;
  pills: Array<{ name: string; owned: number; healPct: number }>;
  talismans: { owned: number; max: number };
  treasure: { name: string; owned: number };
  array: { name: string; owned: number; atPlatform: boolean };
  guardian: string;
}
export interface FoundationPreparationView {
  receiptText?: string;
  sources?: string[];
  title: string;
  stageLabel: string;
  status: 'ready' | 'blocked' | 'unavailable';
  message: string;
  conditions: Array<{ key: string; label: string; detail: string; satisfied: boolean; item?: string; sources?: string[] }>;
  action?: { label: string; value: FoundationSubmitAction };
  /** 仅结丹准备面板（筑基九层）有 */
  tribulation?: TribulationOptionsView;
  /** 仅结丹准备面板有：陈药师炼制 / 本宗丹房兑换 */
  acquisition?: AcquisitionEntryView[];
  /** 仅结丹准备面板有：向宗主报备（渡劫台前提）与请人护法 */
  permit?: GuardianEntryView | null;
  guardians?: GuardianEntryView[];
}
