import {memoInProjection} from './projection-scope.ts';
import type { Action, ExitDir, GameState, Player, WorldState } from './types.ts';
import type { SectView, SectControl } from '../shared/sect-view.ts';
import { LOCATIONS, ITEMS } from './world-data.ts';
import { SECT_RANK_NAMES, SECT_DAILIES, FACILITIES, DONATION_TIERS, TOWN_FORGER, TOWN_FORGE_LOCATION, type FacilityKey } from './data/sect-economy.ts';
import { sectRankOf, sectClosedRefusal } from './sect-membership.ts';
import { economyOf, periodOf, realDayOf, officeReady, stipendQuote, promotionMissing, playerSectConfig } from './sect-economy.ts';
import { CH2_DUAL_WINDOWS, admitDualWindow } from './chapter2-quota.ts';
import { facilitiesOf, facilityThresholds } from './sect-construction.ts';
import { stoneWalletText, stoneBalance } from './stone-wallet.ts';
import { enhancementOf, enhancementQuote } from './enhancement.ts';
import { quoteStoneConversion, stoneLabel } from './spirit-stones.ts';
import { contributionBalances } from './sect-contribution.ts';
import {reputationPanel,guiyuanQuote} from './sect-reputation.ts';
import {chapterReturnOffers} from './chapter-coupling-settlement.ts';
import {chapterCouplingEnabled} from './chapter3-personal-facts.ts';
import {chapter5Book} from './chapter5-state.ts';
import { itemCount } from './store.ts';
import { CONTRIB_SHOP } from './data/sect.ts';
import { ACCESSORIES, ACCESSORY_EXCHANGE } from './data/accessories.ts';
import { accessoryExchangeRefusal, gearExchangeRefusal } from './accessory-exchange.ts';
import { SECT_EQUIPMENT, EQUIPMENT_EXCHANGE } from './data/sect-equipment.ts';
import { GEAR_EXCHANGE } from './data/battle-gear.ts';
import { ADVANCED_EXCHANGE } from './data/advanced-gear.ts';
import { sectAtLocation } from './data/sects.ts';
import { sectWorldLines } from './scoped-world.ts';
import { sectAdmission } from './sect-membership.ts';
import { npcPresent } from './sect-economy.ts';
import { mentorExchangeRefusal } from './sect-mentor.ts';
import { SETTLEMENT_NODES } from './data/sect-settlement.ts';
import { settlementRefusal } from './sect-settlement.ts';
import { SECT_LESSONS, SECT_SPELLS } from './data/sect-lessons.ts';
import { studyRefusal } from './sect-study.ts';
import { acceptRecipeOf, listBoundCandidates, projectTaskView, validateRecipeBatch } from './quest-combination.ts';
import { QUEST_RECIPES } from './data/quest-recipes.ts';
import { taskDepartment, taskMaterials, taskQuota } from './sect-task-policy.ts';
import { openingProgressOf, openingHintOf, openingTargetOf, openingStoryNotesOf, admissionHandoffOf } from './sect-opening.ts';
import { projectSectShopLimitView } from './sect-shop-limit-view.ts';
import { staminaViewOf } from './stamina.ts';
import { quoteSectShopLimit, encodeShopPurchaseProof, shopLimitWindow } from './sect-shop-limit.ts';
import { SECT_SHOP_LIMIT_EFFECTIVE_WINDOW, SECT_SHOP_LIMIT_EFFECTIVE_TEXT } from './data/sect-shop-limits.ts';
import { pillRecipeGroup } from './secret-realm/pill-recipe.ts';
import { realmOrderGroup } from './secret-realm/sect-order.ts';
import { sealGroup } from './seal/view.ts';
import { bulletinGroup } from './sect-bulletin.ts';
import { flyingSwordEnabled, swordExchangeNames, swordExchangeRefusal, swordExchangeRow } from './flying-sword.ts';
const SECT_ROUTES = Symbol('sect-first-steps');
function firstSteps(p: Player): Map<string, ExitDir> {
  const firsts = new Map<string, ExitDir>(), queue = [p.loc], seen = new Set([p.loc]);
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    for (const [dir, to] of Object.entries(LOCATIONS[at]?.exits ?? {})) {
      if (seen.has(to)) continue;
      seen.add(to); firsts.set(to, firsts.get(at) ?? dir as ExitDir); queue.push(to);
    }
  }
  return firsts;
}
function go(p: Player, to: string): SectControl[] {
  if (p.loc === to) return [];
  const firsts = memoInProjection(p, SECT_ROUTES, () => firstSteps(p));
  if (firsts) {
    const first = firsts.get(to);
    return first ? [{key:`go:${to}`,label:`去${LOCATIONS[to]!.name} · 下一步${LOCATIONS[LOCATIONS[p.loc]!.exits[first]!]!.name}`,enabled:true,action:{type:'move',dir:first}}] : [];
  }
  if (p.loc === to) return [];
  const queue: Array<{ loc: string; first?: ExitDir }> = [{ loc: p.loc }], seen = new Set([p.loc]);
  for (let i = 0; i < queue.length; i++) {
    const step = queue[i]!;
    for (const [dir, loc] of Object.entries(LOCATIONS[step.loc]?.exits ?? {})) {
      if (seen.has(loc)) continue;
      const first = step.first ?? dir as ExitDir;
      if (loc === to) return [{ key: `go:${to}`, label: `去${LOCATIONS[to]!.name} · 下一步${LOCATIONS[LOCATIONS[p.loc]!.exits[first]!]!.name}`, enabled: true, action: { type: 'move', dir: first } }];
      seen.add(loc); queue.push({ loc, first });
    }
  }
  return [];
}
const control = (key: string, label: string, action: Action, reason = '', confirm?: string): SectControl =>
  ({ key, label, action, enabled: !reason, ...(reason ? { reason } : {}), ...(confirm ? { confirm } : {}) });
export function sectViewOf(p: Player, world: WorldState, now: number): SectView | null {
  const rank = sectRankOf(p);
  if (!rank) {
    const candidate = sectAtLocation(p.loc);
    if (!candidate || p.loc !== candidate.departments.office || !sectAdmission(p, candidate.id)) return null;
    /* EXP-SECT-01：入宗条件的说法来自本宗配置（没配 = 青云，措辞不变）；新增宗门开关关着时按钮置灰并说明 */
    const closed = sectClosedRefusal(candidate);
    return { rank: candidate.name + ' · 待登记', balances: stoneWalletText(p), notice: closed || '入宗登记不补发奖励。', groups: [
      { key: 'join', title: '入宗登记', lines: ['完成本宗入门资格后，当面登记为记名弟子。', ...(candidate.admission.text ? ['入宗条件：' + candidate.admission.text] : [])], controls: [control('join', '登记入宗', { type: 'sect_join', id: candidate.id }, closed || (npcPresent({ player: p, world, now }, candidate.roles.officer) ? '' : '事务执事当前不在。'))] }
    ] };
  }
  const cfg = playerSectConfig(p)!;
  /* EXP-SECT-01 / SC-22：新增宗门的开关关着时，已入宗的人照样看得到自己的宗籍与账目，只是暂停办理（按钮不摆出来，免得点一个失败一个） */
  const closedNow = sectClosedRefusal(cfg);
  if (closedNow) return { rank: cfg.name + ' · ' + SECT_RANK_NAMES[rank], balances: stoneWalletText(p), notice: closedNow,
    ...(reputationPanel(p)?{reputation:reputationPanel(p)}:{}),
    groups: [{ key: 'closed', title: '暂停办理', lines: [closedNow], controls: [] }] };
  const s: GameState = { player: p, world, now }, r = economyOf(p), day = realDayOf(s)!;
  const period = periodOf(day), office = officeReady(s), contribution = contributionBalances(p);
  const v: SectView = { rank: cfg.name + ' · ' + SECT_RANK_NAMES[rank], balances: stoneWalletText(p),
    ...(reputationPanel(p)?{reputation:reputationPanel(p)}:{}),
    notice: openingProgressOf(p) < 3 ? openingHintOf(p) : '入门安顿已办妥。日常、修行与建设按自己的节奏选择，山下旧识也可随时回访。',
    openingActive: openingProgressOf(p) < 3, storyNotes: openingStoryNotesOf(p),
    ...(p.loc === cfg.entry?.from && !r.settlement && openingProgressOf(p) === 0 ? { welcome: admissionHandoffOf(p) } : {}),
    ...(r.receipt ? { receipt: r.receipt } : {}), groups: [] };
  const needOffice = office ? '' : '请到事务堂当面办理。';
  const add = (key: string, title: string, lines: string[], controls: SectControl[]) => v.groups.push({ key, title, lines, controls,
    ...(key === 'study:paid' ? { npcId: cfg.roles.lecturer } : key === 'daily' ? { npcId: cfg.roles.officer } : key === 'sword' ? { npcId: cfg.roles.forger } : {}) });
  const opening = r.settlement;
  if (!opening && openingProgressOf(p) === 0) add('opening', '入门第一天', ['先核验腰牌、登记住处，再到传功堂上入门课，最后办药园交接。全程奖励30下品灵石、40贡献，分节点发放。'],
    [control('settle:start', '接下安顿事项', { type: 'sect_settle', name: 'start', text: 'new' }, settlementRefusal(s, 'start')), ...go(p, cfg.departments.office)]);
  else if (openingProgressOf(p) < 3) {
    const stage = openingProgressOf(p), node = stage === 0 ? 'badge' : stage === 1 ? 'lesson' : 'herb';
    const row = SETTLEMENT_NODES[stage]!, to = stage === 0 ? cfg.departments.office : stage === 1 ? cfg.departments.teaching : cfg.departments.garden;
    add('opening', `入门第一天 · ${row.title}`, [row.instruction, `本节点奖励${row.stones}下品灵石、${row.contribution}贡献。`],
      [control(`settle:${node}`, stage === 0 ? '核验腰牌、登记住处' : stage === 1 ? '入门课 · 精力5' : '交接基础灵草1份',
        { type: stage === 1 ? 'sect_settle_lesson' : 'sect_settle', name: node, text: String(stage) }, settlementRefusal(s, node), stage === 2 ? '确认交给药园管事基础灵草1份，完成安顿交接？' : undefined), ...go(p, to)]);
  } else add('opening', '入门第一天 · 已办妥', ['腰牌核验、入门课与药园交接都已记入本宗名册，奖励已逐节点结清。接下来可自由选择日常与修行，也可回访山下旧识。'], []);
  v.groups[0]!.npcId = openingTargetOf(p).npcId;
  for (const c of v.groups[0]!.controls) if (c.action.type !== 'move') c.npcId = v.groups[0]!.npcId;
  const returns=chapterReturnOffers(p,world);
  if(returns.length)add('chapter-returns','章节结案待领',['接案时的本宗奖励；明确领取后核销，不影响原章节收益。'],returns.map(x=>control(x.key,x.label,x.action,x.reason)));
  if (openingProgressOf(p) === 2 && itemCount(p, '基础灵草') < 1 && (r.fieldPeriod ?? -1) < period) {
    v.groups[0]!.lines.push('本周期收成尚未领取，可在药园领取基础灵草后交接，无须等待下一周期。');
    v.groups[0]!.controls.push({ ...control('harvest', '领取本周期灵草', { type: 'sect_harvest', id: String(period) }, p.loc === cfg.departments.garden ? '' : '请到药园领取。'), npcId: cfg.roles.gardener });
  }
  const q = admitDualWindow(r.quota, { worldDay: world.day, realDay: day }, CH2_DUAL_WINDOWS.dailyTask);
  if (r.task) {
    const t = r.task, row = SECT_DAILIES[t.key], steps = t.recipe?.steps ?? row.steps, quest = projectTaskView(s), work = cfg.departments[taskDepartment(t.key, t.progress)];
    const actions: SectControl[] = t.progress < steps
      ? [control('work', '完成一次工作 · 精力5', { type: 'sect_work', id: String(t.seq), text: String(t.progress) }, p.loc !== work ? '先去工作地点。' : staminaViewOf(p, now).actions?.sect_work?.reason ?? ''), ...go(p, work)]
      : [control('submit', '交付日常', { type: 'sect_task', name: 'submit', id: String(t.seq) }, needOffice), ...go(p, cfg.departments.office)];
    actions.push(control('abandon', '放弃日常', { type: 'sect_task', name: 'abandon', id: String(t.seq) }, needOffice, '放弃后本次领取额度不返还，确认放弃？'));
    add('daily', row.name, [`工作进度 ${t.progress}/${steps} · ${LOCATIONS[work]!.name}`, `交付酬谢：${row.stones}${stoneLabel()}、${row.contribution}贡献、${taskMaterials(t.key).map(m => `${m}×1`).join('、')}。`], actions);
    if (quest) v.groups[v.groups.length - 1]!.quest = quest;
  } else {
    /* AIQ-04: buttons come from registered recipes; an otherwise-open button is disabled when the legal candidate is missing. */
    const pool = office && q.ok ? listBoundCandidates({ state: s, sectId: cfg.id }) : undefined;
    const legal = new Set(pool?.ok ? pool.value.map(b => b.recipe.recipeId + ':' + b.recipe.revision) : []);
    const recipes = validateRecipeBatch(QUEST_RECIPES).recipes;
    add('daily', '宗门日常', ['每世界日最多领取3次、每现实日最多12次；按自己的节奏做，无须刷满。'],
      [...recipes.map(recipe => {
        const key = recipe.stepPoolId.slice('sect_daily:'.length) as keyof typeof SECT_DAILIES, row = SECT_DAILIES[key];
        const canonical = acceptRecipeOf(key)?.recipeId === recipe.recipeId, id = canonical ? key : recipe.recipeId;
        const reason = needOffice || (!taskQuota(r.quota, world.day, day, key).ok ? '当前领取额度不足。' : row.outer && rank !== 'outer' && rank !== 'inner' ? '进阶日常须外门资格。' : '') ||
          (legal.has(recipe.recipeId + ':' + recipe.revision) ? '' : '本宗这项差事的职责安排不完整，暂不能领取。');
        return control(`accept:${id}`, `领取${row.name}`, { type: 'sect_task', name: 'accept', id, text: String(r.seq ?? 0) }, reason, key === 'garden_forge' ? '先药园1次，再器房3次；占2次日常额度、20精力；交付得23灵石、10贡献、基础灵草和炼器材料各1份。确认领取？' : undefined);
      }), ...go(p, cfg.departments.office)]);
  }
  if (openingProgressOf(p) === 2 && itemCount(p, '基础灵草') < 1 && (r.fieldPeriod ?? -1) >= period) {
    const group = v.groups[0]!, daily = v.groups.find(g => g.key === 'daily')!;
    group.supportNpcId = cfg.roles.officer;
    group.lines.push('本周期收成已领取。药园照料在事务堂正式接取，工作后回执事处交付，得到灵草再来交接。');
    group.controls.push(...daily.controls.filter(c => r.task ? r.task.key === 'garden' && c.key !== 'abandon' : c.key === 'accept:garden')
      .map(c => ({ ...c, npcId: c.action.type === 'move' ? undefined : c.action.type === 'sect_work' ? cfg.roles.gardener : cfg.roles.officer })));
    group.controls.push(...go(p, cfg.departments.office));
    if (r.task && r.task.key !== 'garden') group.lines.push('手头另有日常差事，可先办完，再核对药园照料的领取资格。');
  }
  add('contribution', '贡献与职阶', [`可用贡献 ${contribution?.available ?? 0} · 累计贡献 ${contribution?.total ?? 0}`, `已完成日常 ${r.completed ?? 0}次。晋升须炼气一层、累计贡献100、完成3次日常。`],
    rank === 'registered' ? [control('promote', '申请晋升外门', { type: 'sect_promote' }, needOffice || promotionMissing(p))] : []);
  const quote = stipendQuote(p, s)!;
  add('stipend', '俸禄与勤务', [`今日俸禄 ${quote.amount}${stoneLabel()}，灵脉${facilitiesOf(world, cfg.id).vein.level}级已计入；每天领取一次，不补漏领。`,
    `本三日周期勤务 ${r.dutyPeriod === period ? r.dutyCount ?? 0 : 0}/5，满5次领20${stoneLabel()}、30贡献。`], [
    control('stipend', '领取今日俸禄', { type: 'sect_stipend', id: String(day) }, needOffice || ((r.stipendDay ?? -1) >= day ? '今日已领取。' : '')),
    control('duty', '领取勤务奖励', { type: 'sect_duty', id: String(period) }, needOffice || ((r.dutyClaimPeriod ?? -1) >= period ? '本周期已领取。' : r.dutyPeriod !== period || (r.dutyCount ?? 0) < 5 ? '本周期尚未完成5次日常。' : ''))
  ]);
  for (const key of Object.keys(FACILITIES) as FacilityKey[]) {
    const f = facilitiesOf(world, cfg.id)[key], def = FACILITIES[key], loc = cfg.departments[def.department];
    const benefits = key === 'training' ? `在修炼室有效闭关修为+${f.level * 2}%。` : key === 'vein' ? `俸禄+${f.level * 5}%。` : `每三现实日周期在药园领取基础灵草×${f.level}。`;
    const actions = DONATION_TIERS.map(n => control(`donate:${key}:${n}`, `捐献${n}中品 · 建设+${n * (cfg.rules?.donationPointsPerMid ?? 10)} · 贡献+${n * (cfg.rules?.donationContributionPerMid ?? 5)}`,
      { type: 'sect_donate', id: key, name: String(n), text: String(day) },
      needOffice || (f.level >= 5 ? '已满级。' : (r.donationDay ?? -1) >= day ? '今日已捐献。' : stoneBalance(p, 'mid') < n ? '中品不足，先到事务堂兑换。' : ''),
      `确认向${def.name}捐献${n}中品灵石？每日只能捐献一次。`));
    if (key === 'field') actions.push(control('harvest', '领取药田收成', { type: 'sect_harvest', id: String(period) }, (r.fieldPeriod ?? -1) >= period ? '本周期已领取。' : p.loc !== loc ? '请到药园领取。' : ''));
    actions.push(...go(p, loc));
    add(key, `${def.name} · ${f.level}级`, [f.level < 5 ? `建设进度 ${f.points}/${facilityThresholds(cfg.id)[f.level - 1]}，余额结转。` : '设施已满级。', benefits], actions);
  }
  const exchanges: SectControl[] = [];
  for (const [from, to, count] of [['low', 'mid', 100], ['low', 'mid', 200], ['low', 'mid', 400], ['mid', 'low', 1], ['mid', 'high', 100]] as const) {
    const result = quoteStoneConversion(from, to, count); if (!result.ok) continue;
    const c = result.quote;
    const canPay = stoneBalance(p, from) >= count && stoneBalance(p, 'low') + (to === 'low' ? c.outputCount : 0) - (from === 'low' ? count : 0) >= c.feeLow;
    const label = `${count}${stoneLabel(from)} → ${c.outputCount}${stoneLabel(to)} · 手续费${c.feeLow}下品`;
    exchanges.push(control(`exchange:${from}:${to}:${count}`, label, { type: 'stone_exchange', id: cfg.roles.officer, name: `${from}:${to}`, text: `${r.exchangeSeq ?? 0}:${count}` }, needOffice || (!canPay ? '余额或下品手续费不足。' : ''), `确认兑换？${label}。`));
  }
  add('wallet', '灵石兑换', ['100下品=1中品，100中品=1上品。事务执事双向收5%下品手续费；上品本章不消费。'], exchanges);
  for (const role of ['lecturer', 'librarian'] as const) {
    const npcId = cfg.roles[role], loc = cfg.departments[role === 'lecturer' ? 'teaching' : 'library'];
    const controls: SectControl[] = [];
    for (const n of [1, 2, 4, 10]) for (const [from, to, count] of [['low', 'mid', n * 100], ['mid', 'low', n]] as const) {
      const quote = quoteStoneConversion(from, to, count, 'waived'); if (!quote.ok) continue;
      const c = quote.quote, label = `${count}${stoneLabel(from)} → ${c.outputCount}${stoneLabel(to)} · 无手续费`;
      controls.push(control(`mentor:${role}:${from}:${count}`, label,
        { type: 'stone_exchange', id: npcId, name: `${from}:${to}`, text: `${r.exchangeSeq ?? 0}:${count}` },
        mentorExchangeRefusal(s, npcId, c.grossValueLow) || (stoneBalance(p, from) < count ? '兑换余额不足。' : ''), `确认请导师无损兑换？${label}。每天总共一次，两位导师共用额度。`));
    }
    add(`mentor:${role}`, `${LOCATIONS[loc]!.name} · 导师兑换`, ['与本宗导师熟识后当面办理，每人每天总共一次，最多10中品等值。交谈不会直接赠送灵石。'], [...controls, ...go(p, loc)]);
  }
  const limitContext = { playerId: p.id, sectId: cfg.id, nowMs: now, effectiveFromWindow: SECT_SHOP_LIMIT_EFFECTIVE_WINDOW };
  const limitView = projectSectShopLimitView(r.purchaseLimit, limitContext);
  const limitTime = shopLimitWindow(now), limitActive = (!!limitTime && limitTime.window >= SECT_SHOP_LIMIT_EFFECTIVE_WINDOW) || r.purchaseLimit !== undefined;
  const pillControls = Object.entries(CONTRIB_SHOP).map(([name, row]) => {
    const limit = limitView.rows.find(x => x.name === name)!;
    const quote = limitActive ? quoteSectShopLimit(r.purchaseLimit, { ...limitContext, sku: limit.sku }) : undefined;
    const quotaText = limitActive ? ` · ${limit.text}` : '';
    const refusal = p.loc !== cfg.departments.pills ? '先到丹房当面兑换。' : !npcPresent(s, cfg.roles.pillVendor) ? '正式管事当前不在。'
      : p.realm < row.minRealm ? '此品阶尚未开放。' : (contribution?.available ?? 0) < row.cost ? '可用贡献不足。'
      : !limitTime ? '服务端时间暂不可用。' : limitActive && limit.status !== 'available' ? limit.text : '';
    return control(`pill:${name}`, `${name} · ${row.cost}贡献${quotaText}`,
      { type: 'sect_exchange', id: cfg.roles.pillVendor, name, ...(quote?.ok ? { text: encodeShopPurchaseProof(quote.proof) } : {}) },
      refusal, `确认用${row.cost}贡献兑换${name}1颗？${limitActive ? limit.text : ''}`);
  });
  const chapter5=chapter5Book(p);
  if(chapterCouplingEnabled()&&chapter5&&!chapter5.sealed&&chapter5.stage==='resolved'){
    const q=guiyuanQuote(s);pillControls.push(control('pill:coupling_guiyuan','归元露×1 · 30贡献 · 每3北京现实日1份',
      {type:'sect_exchange',id:cfg.roles.pillVendor,name:'归元露',...(q.proof?{text:q.proof}:{})},q.reason,'确认用30可用贡献兑换归元露×1？本周期限1份，不影响原十种丹药的额度。'));
  }
  add('exchange', '丹房贡献兑换', ['消费只扣可用贡献，不减少累计贡献；各品阶按境界开放，中品暂无零售。',
    `每品每3北京现实日限购3颗，自${SECT_SHOP_LIMIT_EFFECTIVE_TEXT}起执行；此前按现有货单兑换。`,
    ...(limitView.lastReceipt ? [limitView.lastReceipt.text] : [])], [...pillControls, ...go(p, cfg.departments.pills)]);
  /* ★ C2-84 / C2-85（D-M3P-01）：丹房以材换丹、事务堂秘境采集 —— 分组由 secret-realm 模块算好，这里只摆 */
  const recipeGroup = pillRecipeGroup(s);
  if (recipeGroup) add(recipeGroup.key, recipeGroup.title, recipeGroup.lines, [...recipeGroup.controls, ...go(p, cfg.departments.pills)]);
  const orderGroup = realmOrderGroup(s);
  if (orderGroup) add(orderGroup.key, orderGroup.title, orderGroup.lines, [...orderGroup.controls, ...go(p, cfg.departments.office)]);
  /* ★ C2-62：后山封印（档位 / 压力 / 平息进度 / 本人出力 —— 分组由 seal 模块算好，这里只摆） */
  const sealSection = sealGroup(s);
  if (sealSection) add(sealSection.key, sealSection.title, sealSection.lines, [...sealSection.controls, ...(sealSection.controls.length ? go(p, cfg.departments.backhill) : [])]);
  /* ★ C2-46：宗门近况（每 7 世界日一期；只展示，本人所属宗） */
  const bulletin = bulletinGroup(world, cfg.id);
  if (bulletin) add(bulletin.key, bulletin.title, bulletin.lines, bulletin.controls);
  add('accessories', '器房饰品兑换', ['饰品独占一槽，可与兵器、护具同时装备；只在佩戴时增加防御。兑换只扣可用贡献，累计贡献保留。下品须炼气四层且外门，中品未开放。'],
    [...Object.entries(ACCESSORY_EXCHANGE).map(([name, row]) => control(`accessory:${name}`, `${name} · 防御+${ACCESSORIES[name]!.def} · ${row.cost}贡献`,
      { type: 'sect_exchange', id: cfg.roles.forger, name }, accessoryExchangeRefusal(s, cfg.roles.forger, name), `确认用${row.cost}贡献兑换${name}一件？兑换后需到修行装备页佩戴才生效。`)), ...go(p, cfg.departments.forge)]);
  /* ★ C2-93 / D-286：器房的战斗物品（符箓用掉即无；法宝 / 法衣要到装备页佩戴） */
  add('gear', '器房战斗物品兑换', ['符箓只在交手时用，一张用一次；法宝独占一槽，佩戴后可在交手时催动；法衣与护具同槽，挡法术不挡刀。兑换只扣可用贡献。'],
    [...Object.entries(GEAR_EXCHANGE).map(([name, row]) => control(`gear:${name}`, `${name} · ${row.cost}贡献`,
      { type: 'sect_exchange', id: cfg.roles.forger, name }, gearExchangeRefusal(s, cfg.roles.forger, name), `确认用${row.cost}贡献兑换${name}一件？`)), ...go(p, cfg.departments.forge)]);
  add('equipment', '器房兵器护具兑换', ['下品须炼气四层且外门。兑换只扣可用贡献，累计贡献保留；兑换后到修行装备页装备才生效。'],
    [...Object.entries(EQUIPMENT_EXCHANGE).map(([name, row]) => control(`equipment:${name}`, `${name} · ${SECT_EQUIPMENT[name]!.slot === 'weapon' ? '攻伐' : '防御'}+${SECT_EQUIPMENT[name]!.atk ?? SECT_EQUIPMENT[name]!.def} · ${row.cost}贡献`,
      { type: 'sect_exchange', id: cfg.roles.forger, name }, gearExchangeRefusal(s, cfg.roles.forger, name), `确认用${row.cost}贡献兑换${name}一件？装备后生效。`)), ...go(p, cfg.departments.forge)]);
  /* ★ C2-98：高阶装备与灵根典籍（贡献 + 材料）；器房负责，资格判据与提交共用 gearExchangeRefusal */
  add('advanced', '器房高阶兑换', [
    '高阶装备按境界开口：炼气四层、筑基一层、金丹一层。典籍换到后到静修处参悟，灵根或境界不合不能学。',
    `当前可用贡献 ${contribution?.available ?? 0}；材料从对应区域与秘境获取。`
  ], [...Object.entries(ADVANCED_EXCHANGE).map(([name, row]) => {
    const mats = row.materials.map(([m, n]) => `${m}×${n}`).join('、');
    return control(`advanced:${name}`, `${name} · ${row.cost}贡献 · ${mats}`,
      { type: 'sect_exchange', id: cfg.roles.forger, name }, gearExchangeRefusal(s, cfg.roles.forger, name),
      `确认用${row.cost}贡献与${mats}兑换${name}？`);
  }), ...go(p, cfg.departments.forge)]);
  /* ★ FLYING-SWORD-01：御剑术二、三层与三档飞剑（贡献 + 材料）；开关关闭 ⇒ 整节不存在，资格判据与提交共用 swordExchangeRefusal */
  if (flyingSwordEnabled()) {
    add('sword', '器房御剑兑换', [
      '御剑术分三层，依次驾驭凡铁、灵铁、精钢所铸的飞剑；第一层走任务线，不在此兑换。兑换飞剑须先习得对应层的御剑术，每档至多持有一把。',
      `当前可用贡献 ${contribution?.available ?? 0}；飞剑也可到赵记铁匠铺以灵石和材料炼制。`
    ], [...swordExchangeNames().map(name => {
      const row = swordExchangeRow(name)!, m = row.materials.map(([k, n]) => `${k}×${n}`).join('、');
      return control(`sword:${name}`, `${name} · ${row.cost}贡献 · ${m}`,
        { type: 'sect_exchange', id: cfg.roles.forger, name }, swordExchangeRefusal(s, cfg.roles.forger, name),
        `确认用${row.cost}贡献与${m}兑换${name}？`);
    }), ...go(p, cfg.departments.forge)]);
  }
  const id = p.loc === cfg.departments.forge ? cfg.roles.forger : TOWN_FORGER;
  const enhancements: SectControl[] = [];
  const lines = ['每次一级，不失败、不碎装备。同名共用等级，只有装备槽参与属性；已强化不可卖。', `炼器材料 ${itemCount(p, '炼器材料')}份；完成灵矿整理或器房备料日常可稳定获得。`, '强化+1/+2/+3分别累计增加1/2/3点攻伐或防御，只有已装备兵器、护具生效。'];
  for (const item of p.items) {
    const c = enhancementQuote(s, id, item.name);
    if (!c) { if (enhancementOf(p, item.name) === 3) lines.push(`${item.name} +3 · 已满级。`); continue; }
    enhancements.push(control(`enhance:${item.name}`, `${item.name} +${c.level}→+${c.next} · ${c.cost.count}${stoneLabel(c.cost.grade)}、材料${c.materials}`,
      { type: 'enhance', id, name: item.name, text: String(c.level) }, c.reason, `确认强化${item.name}？花费${c.cost.count}${stoneLabel(c.cost.grade)}与${c.materialPlan.some(m => m.name !== "炼器材料") ? c.materialPlan.map(m => `${m.name}×${m.n}`).join("、") : `${c.materials}份炼器材料`}。强化至+${c.next}后，该装备累计${ITEMS[item.name]!.slot === 'weapon' ? '攻伐' : '防御'}加成+${c.next}，装备时生效。`));
  }
  enhancements.push(...go(p, cfg.departments.forge), ...go(p, TOWN_FORGE_LOCATION));
  add('enhance', '装备强化', lines, enhancements);
  for (const free of [false, true]) {
    const role = free ? 'librarian' : 'lecturer', department = free ? 'library' : 'teaching';
    const id = cfg.roles[role], loc = cfg.departments[department], controls: SectControl[] = [];
    if (free && (rank === 'outer'||rank === 'inner') && r.outerDay === undefined && !r.freeLesson) controls.push(control('study:register', '登记免费研习资格 · 明日起可选',
      { type: 'sect_study', id, name: 'register_free', text: String(r.lessonSeq ?? 0) }, studyRefusal(s, id, 'register_free', true)));
    /* ★ C2-93：法术只在传功堂缴费研习，不进免费选一部 */
    for (const [key, row] of [...Object.entries(SECT_LESSONS), ...(free ? [] : Object.entries(SECT_SPELLS))]) {
      if (p.arts.includes(key) || itemCount(p, row.book) > 0) continue;
      controls.push(control(`study:${free ? 'free' : 'paid'}:${key}`, `${row.name} · ${free ? '免费选一部' : row.cost + '下品灵石研习费'}`,
        { type: 'sect_study', id, name: key, text: String(r.lessonSeq ?? 0) }, studyRefusal(s, id, key, free),
        `确认${free ? '使用本宗一次免费选择' : '缴纳' + row.cost + '下品灵石研习费'}领取${row.book}？领取后还需到静修处参悟，不会自动更换主修。`));
    }
    const pending = [...Object.entries(SECT_LESSONS), ...Object.entries(SECT_SPELLS)].filter(([key, row]) => !p.arts.includes(key) && itemCount(p, row.book) > 0);
    for (const [key, row] of pending) controls.push(control(`study:learn:${key}`, `参悟${row.name} · 到修行功法页办理`, { type: 'learn', name: key },
      p.loc !== cfg.departments.training ? '先到本宗修炼室静修。' : ''));
    add(free ? 'study:free' : 'study:paid', free ? '藏经阁 · 外门免费选取' : '传功堂 · 基础功法',
      [free ? (r.freeLesson ? '本宗免费选择已使用。' : '外门晋升或旧档资格登记后的下一现实日起，免费选一部；不会退还以前的研习费。') : '记名与外门弟子可当面缴费领取讲义，再到静修处参悟。已学或已有讲义的不重复收费。',
        ...pending.map(([, row]) => row.book + '已在背包，尚未参悟。')], [...controls, ...go(p, loc), ...go(p, cfg.departments.training)]);
  }
  v.groups.push({ key: 'world_state', title: '宗门近况', lines: sectWorldLines(world, cfg.id), controls: [] });
  return v;
}
