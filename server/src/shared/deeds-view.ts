/** Public rows never contain owner/source IDs. Private controls are delivered only
 * to the authenticated owner and must never be forwarded to NPC context builders.
 */
export interface DeedPublicRow { readonly kind: 'regional_tournament_champion' | 'duty_attendance' | 'seal_contribution' | 'realm_first_clear' | 'arena_champion'; readonly worldDay: number; readonly named: boolean; readonly text: string }
export interface DeedControl {
  readonly label: string; readonly enabled: boolean; readonly reason?: string; readonly confirm: string;
  readonly action: { readonly type: 'deed_name'; readonly id: string; readonly name: 'name' | 'anonymous' };
}
export interface OwnDeedRow extends DeedPublicRow {
  readonly status: string; readonly controls: readonly DeedControl[];
}
export interface DeedsView {
  readonly title: string; readonly notice: string; readonly empty: string;
  readonly public: readonly DeedPublicRow[]; readonly own: readonly OwnDeedRow[];
}
