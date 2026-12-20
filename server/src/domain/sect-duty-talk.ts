import type { GameState, Player } from './types.ts';
import { playerSectConfig, economyOf, promotionMissing } from './sect-economy.ts';
import { SECTS, type SectRole } from './data/sects.ts';
import { CH2_DUTY_PUBLIC_TOPICS } from './data/ch2-cast-public-extension.ts';
import { contributionBalances } from './sect-contribution.ts';
import { enhancementQuote } from './enhancement.ts';
import { CONTRIB_SHOP } from './data/sect.ts';
import { ACCESSORY_EXCHANGE } from './data/accessories.ts';
import { accessoryExchangeRefusal } from './accessory-exchange.ts';
import { EQUIPMENT_EXCHANGE } from './data/sect-equipment.ts';
import { SECT_DAILIES } from './data/sect-economy.ts';
import { facilitiesOf } from './sect-construction.ts';
import { sectRankOf, sectClosedRefusal } from './sect-membership.ts';
import { SETTLEMENT_NODES } from './data/sect-settlement.ts';
import { mentorExchangeRefusal } from './sect-mentor.ts';
import { openingHintOf, openingProgressOf } from './sect-opening.ts';
import { sectTaskVoiceOf } from './sect-task-voice.ts';
import { LOCATIONS } from './world-data.ts';
import { isPlaceKnown, exitNameOf } from './map-cognition.ts';
import { knownFirstDir } from './ch1-ux-view.ts';
import { locationRefusal } from './location-danger.ts';
import { flyingSwordEnabled } from './flying-sword.ts';
import { SWORD_MIN_REALM } from './data/flying-sword.ts';
import { meetsStageRequirement, stageRequirementText } from './cultivation/stage-access.ts';
/** Resolve by role, never by author NPC ID. Cross-sect bindings fail closed; shared duties keep existing precedence. */
function dutyBinding(id: string) {
  const configs = Object.values(SECTS).filter(cfg => Object.values(cfg.roles).includes(id));
  if (configs.length !== 1) return undefined;
  const cfg = configs[0]!;
  const order: SectRole[] = ['lecturer','librarian','officer','gardener','miner','forger','pillVendor'];
  return { cfg, role: order.find(role => cfg.roles[role] === id)! };
}
export function sectDutyTopicsOf(id: string, p: Player) {
  const b = dutyBinding(id);
  if (!b) return undefined;
  if (playerSectConfig(p)?.id !== b.cfg.id || !sectRankOf(p)) return [];
  return CH2_DUTY_PUBLIC_TOPICS[b.role].map(t => ({ key: 'duty:' + t.key, label: t.label, text: t.words[0]! }));
}
export function sectDutyReplyFor(s: GameState, id: string, text?: string): string | null {
  const b = dutyBinding(id);
  if (!b) return null;
  // 明确问路先查玩家已知、合法的本宗走法，不能被“刚入门/功法”等流程词抢走。
  if (text && /怎么走|怎么去|怎么到|在哪|在哪里|往哪|问路|路线|如何去|如何到/.test(text)) {
    const locations = Object.keys(LOCATIONS).filter(loc => isPlaceKnown(s.player, loc));
    const target = locations.filter(loc => text.includes(LOCATIONS[loc]?.name ?? '\u0000'))
      .sort((a, c) => text.lastIndexOf(LOCATIONS[c]!.name) - text.lastIndexOf(LOCATIONS[a]!.name))[0];
    if (!target || !isPlaceKnown(s.player, target)) return '“这处地点尚未记在你的已知地点里，我不能给你一条未经确认的走法。先按当前线索办理，或从眼前出口探索。”';
    if (target === s.player.loc) return '“这里就是' + LOCATIONS[target]!.name + '。”';
    const refusal = locationRefusal(s.player, target);
    if (refusal) return '“' + refusal + '请先按当前线索核对通行资格。”';
    const dir = knownFirstDir(s.player, target, new Set([...locations, s.player.loc]));
    if (!dir) return '“你已知道' + LOCATIONS[target]!.name + '，但从这里过去的中间走法尚未获知。可以从眼前出口逐段探索。”';
    return '“去' + LOCATIONS[target]!.name + '，先从' + LOCATIONS[s.player.loc]!.name + '往' + ({n:'北',e:'东',s:'南',w:'西'}[dir]) + '到' + exitNameOf(s.player, s.player.loc, dir) + '。这一步只到下一站，之后沿已知路线继续。”';
  }
  const topic = text ? CH2_DUTY_PUBLIC_TOPICS[b.role].find(t => t.words.some(word => text.includes(word))) : undefined;
  const swordQuestion = b.role === 'forger' && !!text && /御剑|飞剑/.test(text);
  if (!topic && !swordQuestion && text && !/任务|贡献|俸禄|勤务|建设|药田|强化|兑换|晋升|差事|安顿|腰牌|修习|破境|感悟|心魔|冲关|功法|讲义|研习|饰品|玉佩|住处|入门|灵草|帮忙|替你/.test(text)) return null;
  const binding = b.cfg;
  const cfg = playerSectConfig(s.player);
  if (cfg?.id !== binding.id || !sectRankOf(s.player)) return '“宗门事务须先核对本宗身份。合资格的新人可在事务堂办理登记。”';
  if (swordQuestion) {
    const closed = sectClosedRefusal(cfg);
    if (closed) return '“' + closed + '”';
    if (!flyingSwordEnabled()) return '“御剑事务眼下未开放，暂时不能办理。其他器房事项仍按原来的条件核对。”';
    const threshold = stageRequirementText(SWORD_MIN_REALM);
    return '“御剑至少须' + threshold + '，还要先学会对应的御剑术。'
      + (meetsStageRequirement(s.player, SWORD_MIN_REALM) ? '你的境界已到这一步；第一层御剑术要走入门任务，不在器房兑换。' : '你眼下先把境界修到这一步；第一层御剑术要走入门任务，不在器房兑换。')
      + '在我这里的「可办之事」点「查看御剑条件」，就能核对术法、飞剑、贡献和材料；查看不扣物，兑换仍须你另行确认。”';
  }
  if (topic?.line) return topic.line;
  if (b.role === 'officer' && topic?.key === 'detail') {
    const balances = contributionBalances(s.player);
    return balances ? `“本宗可用贡献${balances.available}，累计贡献${balances.total}。${promotionMissing(s.player) || '晋升条件已齐，可到宗门事务面板办理。'}”` : '“贡献账须先核实，暂不能报数。”';
  }
  if (b.role === 'librarian' && topic?.key === 'duty') return '“外间公开卷册看完放回原处，看书别折角。”';
  if (b.role === 'pillVendor' && topic?.key === 'duty') {
    const balances = contributionBalances(s.player);
    if (!balances) return '“贡献账须先核实，暂不能兑换。”';
    const goods = Object.entries(CONTRIB_SHOP).filter(([, row]) => s.player.realm >= row.minRealm);
    return `“本宗可用贡献${balances.available}。${goods.length ? '已开放：' + goods.map(([name,row]) => `${name}${row.cost}贡献`).join('、') : '当前境界尚无已开放丹药'}。未开放的品级不能兑换；只扣可用账，累计账留着。”`;
  }
  if (b.role === 'forger' && topic?.key === 'detail') return '“' + Object.entries(ACCESSORY_EXCHANGE).map(([name,row]) =>
    `${name}${row.cost}贡献：${accessoryExchangeRefusal(s, id, name) || '可当面兑换。'}`).join('；') + '饰品须佩戴到饰品槽才有收益。”';
  if (b.role === 'forger' && topic?.key === 'duty') {
    const quotes = s.player.items.filter(it => it.n > 0).map(it => ({ name: it.name, quote: enhancementQuote(s, id, it.name) })).filter(it => it.quote);
    return '“' + (quotes.length ? quotes.map(({name, quote:q}) => `${name}强化至+${q!.next}需${q!.cost.count}${q!.cost.grade === 'low' ? '下品' : '中品'}灵石、${q!.materials}炼器材料；${q!.reason || '可当面办理。'}`).join('；') : '先带兵器或护具来，我按现有装备核对强化材料与资格。')
      + '器房另有' + Object.entries(EQUIPMENT_EXCHANGE).map(([name,row]) => `${name}${row.cost}贡献`).join('、') + '，按本宗境界与职阶核对资格。”';
  }
  const r = economyOf(s.player);
  if (id === cfg.roles.lecturer || id === cfg.roles.librarian) {
    if (text && /功法|讲义|研习/.test(text)) return id === cfg.roles.lecturer ? '“记名和外门弟子都可研习基础功法。先在宗门事务面板缴费领讲义，再到静修处参悟。新学不会替你换主修，学过或已有讲义的也不重复收费。”' : '“晋升外门的次日起，可在宗门事务面板免费选一部。旧名册没记日期的，先来登记，次日再选。讲义拿回去参悟，免费名额用过就记在本宗账上。”';
    const refusal = mentorExchangeRefusal(s, id, 100);
    if (text?.includes('兑换')) return `“${refusal || '可到宗门事务面板选无损兑换，每天两位导师共用一次，最多10中品等值。'}”`;
    return id === cfg.roles.lecturer ? '“修行如开渠。灵根管修炼快慢，冲关靠感悟与心神；修为未满硬冲伤得更重。先把经络认清，再谈运气。安顿的入门课在我这里正式修习；若要学功法，另领讲义，带到静修处参悟。”' : '“看书别折角。先攒感悟，心魔未清别急着冲关。兑换要交情够了才办，每日额度还要核对。”';
  }
  if (id === cfg.roles.officer) {
    if ((!text || /安顿|腰牌|住处|入门|帮忙|替你/.test(text)) && openingProgressOf(s.player) < 3) return `“${openingHintOf(s.player)}办完了再往下走，每一步的酬谢都另记。”`;
    const voice = sectTaskVoiceOf(s, id); if (voice) return voice.text;
    if (r.task) { const row = SECT_DAILIES[r.task.key]; return r.task.progress >= row.steps ? `“${row.name}做完了。在宗门事务面板交付，贡献与材料一并记账。”` : `“你领了${row.name}，目前做了${r.task.progress}/${row.steps}次工作。做完再交付。”`; }
    return '“眼下没有领着的差事。任务、勤务、俸禄和建设都在宗门事务面板办理；日常按自己的节奏做。”';
  }
  if (id === cfg.roles.gardener) return openingProgressOf(s.player) === 2 ? '“交接要基础灵草一份。有草便正式交给我；没有，先核对本周期收成，或去事务堂领照料差事。”' : `“药田现在${facilitiesOf(s.world, cfg.id).field.level}级。每三现实日周期到这里领一次基础灵草，照料差事要先领取。”`;
  if (id === cfg.roles.miner) return `“灵脉现在${facilitiesOf(s.world, cfg.id).vein.level}级，俸禄有相应加成。领了整理差事，再来做工。”`;
  if (id === cfg.roles.forger) return '“饰品兑换在宗门事务面板办理，兑换后到修行装备页佩戴才有防御收益；下品须炼气四层且外门。外门弟子也可带灵石与炼器材料来强化兵器和护具，一次一级，不失败；兵器强化增加攻伐，护具强化增加防御，+1/+2/+3累计加1/2/3点，装备时才生效。下品法剑270贡献、道袍210贡献，须炼气四层且外门，在宗门事务面板兑换。”';
  if (id === cfg.roles.pillVendor) return '“贡献只扣可用账，累计账留着。丹药按境界开放，中品还没有零售。”';
  return null;
}
