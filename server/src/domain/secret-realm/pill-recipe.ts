/**
 * ★ C2-84 丹房「以材换丹」—— 秘境药材代替贡献换破境丹，**走 C2-36 同一份限购账**：
 * 同一 SKU、同一三日周期上限、同一份报价凭据（proof）与重放保护；只是付的东西从贡献换成材料。
 * 限购正式生效前（与贡献兑换同一口径）不计数；生效后两条路合计不超过上限 —— 不另开口子。
 *
 * 规则只在这里；动作壳在 actions/secret-realm.ts，面板分组由 sect-view 调 `pillRecipeGroup`。
 */
import type { GameEvent, GameState } from '../types.ts';
import type { SectControl } from '../../shared/sect-view.ts';
import { REALM_PILL_RECIPES } from '../data/secret-realms.ts';
import { REALM_PILLS } from '../data/realm-pills.ts';
import { CONTRIB_SHOP } from '../data/sect.ts';
import { limitedPillSku, SECT_SHOP_LIMIT_EFFECTIVE_WINDOW } from '../data/sect-shop-limits.ts';
import { encodeShopPurchaseProof, proposeSectShopPurchase, quoteSectShopLimit, shopLimitReasonText, shopLimitWindow } from '../sect-shop-limit.ts';
import { projectSectShopLimitView } from '../sect-shop-limit-view.ts';
import { economyEvent, economyOf, npcPresent, playerSectConfig, writableEconomy } from '../sect-economy.ts';
import { ensureSectMembership, sectRankOf } from '../sect-membership.ts';
import { addItem, itemCount, removeItem } from '../store.ts';
import type { PillRecipeDef } from './types.ts';
import { meetsQiRequirement } from '../cultivation/stage-access.ts';

export function pillRecipe(pill: string): PillRecipeDef | undefined {
  return REALM_PILL_RECIPES.find((r) => r.pill === pill);
}

const materialText = (r: PillRecipeDef) => r.materials.map(([m, n]) => m + '×' + n).join('、');

/** 限购此刻是否在计数（与贡献兑换同一判据） */
function limitActive(s: GameState): boolean {
  const t = shopLimitWindow(s.now ?? Number.NaN);
  return (!!t && t.window >= SECT_SHOP_LIMIT_EFFECTIVE_WINDOW) || economyOf(s.player).purchaseLimit !== undefined;
}

/** 资格（面板报价与提交校验共用；不含限购——限购由账本判）。空串 = 可以换 */
export function recipeRefusal(s: GameState, r: PillRecipeDef): string {
  const p = s.player, cfg = playerSectConfig(p);
  if (!cfg || !sectRankOf(p)) return '入宗之后才能在丹房办理。';
  if (p.loc !== cfg.departments.pills) return '先到丹房当面办理。';
  if (!npcPresent(s, cfg.roles.pillVendor)) return '丹房管事当前不在。';
  if (!meetsQiRequirement(p, REALM_PILLS[r.pill]?.realmPill?.minRealm ?? 99)) return '此品阶尚未开放。';
  const lack = r.materials.find(([m, n]) => itemCount(p, m) < n);
  if (lack) return '还差' + lack[0] + '×' + (lack[1] - itemCount(p, lack[0])) + '。';
  if (!shopLimitWindow(s.now ?? Number.NaN)) return '服务端时间暂不可用。';
  return '';
}

export function craftPill(s: GameState, events: GameEvent[], vendorId: string | undefined, pill: string | undefined, proofText: string | undefined): void {
  const p = s.player, cfg = playerSectConfig(p), r = pillRecipe(pill ?? '');
  if (!cfg || !r || vendorId !== cfg.roles.pillVendor) { economyEvent(s, events, '丹房没有这份配方。'); return; }
  const refusal = recipeRefusal(s, r);
  if (refusal) { economyEvent(s, events, refusal); return; }
  const sku = limitedPillSku(r.pill)!;
  const limited = limitActive(s)
    ? proposeSectShopPurchase(economyOf(p).purchaseLimit, { playerId: p.id, sectId: cfg.id, sku, nowMs: s.now!, effectiveFromWindow: SECT_SHOP_LIMIT_EFFECTIVE_WINDOW },
      proofText, CONTRIB_SHOP[r.pill]!.cost)
    : undefined;
  if (limited?.kind === 'refused') { economyEvent(s, events, shopLimitReasonText(limited.reason).replace('未扣贡献', '未收材料')); return; }
  if (limited?.kind === 'replay') { economyEvent(s, events, `这笔${r.pill}已经换过了；未重复收料、未重复给丹。`); return; }
  for (const [m, n] of r.materials) removeItem(p, m, n);
  addItem(p, r.pill, 1);
  if (limited?.kind === 'candidate') writableEconomy(p).purchaseLimit = limited.next;
  ensureSectMembership(p);
  economyEvent(s, events, `丹房收下${materialText(r)}，换给你${r.pill}一颗。${limited ? '（与贡献兑换同计限购）' : ''}`, true);
}

/** 宗门面板「丹房 · 以材换丹」分组 */
export function pillRecipeGroup(s: GameState): { key: string; title: string; lines: string[]; controls: SectControl[] } | undefined {
  const p = s.player, cfg = playerSectConfig(p);
  if (!cfg || s.now === undefined) return undefined;
  const active = limitActive(s);
  const ctx = { playerId: p.id, sectId: cfg.id, nowMs: s.now, effectiveFromWindow: SECT_SHOP_LIMIT_EFFECTIVE_WINDOW };
  const view = projectSectShopLimitView(economyOf(p).purchaseLimit, ctx);
  const controls: SectControl[] = REALM_PILL_RECIPES.map((r) => {
    const row = view.rows.find((x) => x.name === r.pill);
    const quote = active && row ? quoteSectShopLimit(economyOf(p).purchaseLimit, { ...ctx, sku: row.sku }) : undefined;
    const reason = recipeRefusal(s, r) || (active && row && row.status !== 'available' ? row.text : '');
    return {
      key: 'recipe:' + r.pill, label: `${r.pill} · ${materialText(r)}${active && row ? ' · ' + row.text : ''}`,
      enabled: !reason, ...(reason ? { reason } : {}), confirm: `确认交出${materialText(r)}，换${r.pill}一颗？`,
      action: { type: 'sect_pill_recipe', id: cfg.roles.pillVendor, name: r.pill, ...(quote?.ok ? { text: encodeShopPurchaseProof(quote.proof) } : {}) },
      npcId: cfg.roles.pillVendor
    };
  });
  return { key: 'pill_recipe', title: '丹房 · 以材换丹',
    lines: ['秘境里采来的药材可代替贡献换破境丹；与贡献兑换同计一份限购（每品每三日上限不变）。'], controls };
}
