/** 决策坞待确认卡片视图：任务接受/宗门差事/突破/新手请教等需要玩家拍板的事项。 */
export interface TaskConfirmationView {
  key: string; action: { type: string; id?: string; name?: string; text?: string; dir?: string }; title: string; issuerName: string; premise: string; motivation: string;
  objectives: string[]; rewardText: string; deadlineText: string;
  /** Optional explicit consumption, projected from the authoritative rule. */
  costText?: string;
  choices: Array<{ id: string; label: string; explanation: string; rewardText: string }>;
}
export function taskActionKey(a: { type: string; id?: string; name?: string; text?: string }): string {
  return JSON.stringify([a.type, a.id ?? '', a.name ?? '', a.text ?? '']);
}
