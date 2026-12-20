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
