/** LGE B01: server-owned recipe/actions; clients only display and submit. */
export interface AlchemyAction { type: 'alchemy_learn' | 'alchemy_craft'; id: string; name: string; text: string }
export interface AlchemyView {
  npcId: string;
  title: string;
  notice: string;
  recipes: Array<{
    id: string; name: string; effect: string; learned: boolean; cost: string;
    sources: string[]; reason: string; action: AlchemyAction | null;
  }>;
  lastReceipt: string | null;
}
