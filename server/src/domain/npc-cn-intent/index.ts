import { npcTalkText, innPriceQuestion } from '../talk-input.ts';
/** Public adapter: recognition is replaceable; answers always read authoritative rules. */
export { recognizeCompanion, nextCompanionContext } from './companion.ts';
export type { CompanionCandidate, CompanionScope, CompanionContext, CompanionRecognition } from './companion.ts';
import type { GameState } from '../types.ts';
import { SECTS } from '../data/sects.ts';
import { ITEMS } from '../world-data.ts';
import { stageOf } from '../questline.ts';
import { keywordReplyFor } from '../keyword-talk.ts';
import { ch1ActionFactsOf } from '../ch1-action-facts.ts';
import { asksPersonalLife } from '../talk-turn.ts';
import { sectDutyReplyFor } from '../sect-duty-talk.ts';
import { economyOf, playerSectConfig } from '../sect-economy.ts';
import { sectRankOf } from '../sect-membership.ts';
import { unfinishedMattersOf } from '../unfinished-matters.ts';
import { intentsFor, type Profile } from './catalog.ts';
import { recognizeChinese, isQuestion, isNonDutyChinese, type Recognition } from './recognize.ts';
import { contextFor, rememberIntent, intentHint, clearIntentContext } from './context.ts';
import { npcDutyIntentProfile, npcDutyIntentReply, isDutyProfile, isLegacyNpcDutyTopic } from './duties.ts';

export function npcIntentProfile(npc: string): Profile | undefined {
  if (npc === 'yinjie_dizi' || npc === 'kaohe_zhishi') return 'admission';
  if (npc === 'wangzhanggui') return 'merchant';
  if (npc === 'chenyaoshi') return 'doctor';
  const bindings = Object.values(SECTS).filter(c => Object.values(c.roles).includes(npc));
  if (bindings.length === 1 && bindings[0]!.roles.officer === npc) return 'officer';
  return npcDutyIntentProfile(npc);
}
export function intentRevision(s: GameState): string {
  const p = s.player;
  return JSON.stringify([p.loc, stageOf(p), p.realm, !!p.flags.chapter1?.caseReported,
    playerSectConfig(p)?.id, sectRankOf(p), economyOf(p).task]);
}
export function npcIntentAllowsKeyword(npc:string,text:string):boolean {
  return !npcIntentProfile(npc)||!isNonDutyChinese(text);
}
export function previewNpcIntent(s: GameState, npc: string, text: string): Recognition {
  text=npcTalkText(s.world,npc,text);
  if (isLegacyNpcDutyTopic(npc, text)) return { kind: 'none', blockSemantic: true };
  const profile = npcIntentProfile(npc);
  return profile ? recognizeChinese(text, profile, contextFor(s, npc, intentRevision(s))) : { kind: 'none' };
}
/** Existing four duty consultations are rule-only explanations, even when phrased as a request.
 * The whole utterance must stay in one reviewed duty; no second errand/payment is admitted. */
export function isRuleDutyRequest(s:GameState,npc:string,raw:string):boolean {
  const profile=npcDutyIntentProfile(npc),text=npcTalkText(s.world,npc,raw).trim();
  if(!profile||!isDutyProfile(profile)||previewNpcIntent(s,npc,text).kind!=='match')return false;
  const polite='(?:(?:能不能|可不可以|能否|可否|可以|麻烦|劳烦|请|能)(?:你|您)?)?';
  const request='(?:(?:帮|替|给)我)?';
  const end='(?:一下|一遍|了|吧|吗|么|呢|啊|呀|好不好|行不行)?[。！!？?]*';
  const subjects:Record<string,string>={
    gardener:'(?:把)?(?:(?:这批|我的|药田|药园)的?)?(?:收成(?:领|领取|收|收取|取|拿)?|(?:领|领取|收|收取|取|拿)(?:药田|药园)?的?收成|(?:照料|浇水|松土|除草)(?:一下)?(?:药田|药园)?)',
    miner:'(?:(?:整理|分拣|拣选|挑拣|分选)(?:一下)?(?:灵矿|矿料|矿石)|(?:灵矿|矿料|矿石)(?:整理|分拣|拣选))',
    lecturer:'(?:上|学|学习|修习|研习|领|领取)(?:一下|一堂|一节|这份)?(?:入门课|入门课程|基础功法|功法|讲义)(?:的讲义)?',
    canteen:'(?:领|领取|拿|取|盛|来|要|吃)(?:一|两)?(?:份|碗|口)?(?:饭食|饭菜|吃的|饭)'
  };
  return !!subjects[profile]&&new RegExp('^'+polite+request+subjects[profile]+end+'$').test(text);
}
/** An already answerable public rule question must not become a personal-life query
 * or wait for a classifier. Explicit duties, mixed duties and literal/negative scopes retain priority. */
export function publicActionFactsFor(s: GameState, npc: string, text: string) {
  text=npcTalkText(s.world,npc,text);
  if (npc === 'wangzhanggui' && innPriceQuestion(text)) return ch1ActionFactsOf(s.world,s.player,npc,text);
  if (!text || !npcIntentAllowsKeyword(npc, text)) return null;
  const preview = previewNpcIntent(s, npc, text);
  const facts = preview.kind === 'none' && !preview.blockSemantic ? ch1ActionFactsOf(s.world, s.player, npc, text) : null;
  return facts?.topic === 'town_now' && asksPersonalLife(text) ? null : facts;
}
/** Preserve explicit original consultations, and their follow-ups when no life fact was delivered. */
export function prefersNpcDuty(s:GameState,npc:string,text:string,hasLifeContext:boolean):boolean {
  const profile=npcIntentProfile(npc),r=previewNpcIntent(s,npc,text);
  return !!profile&&r.kind==='match'&&(r.source==='context'?!hasLifeContext:!isDutyProfile(profile));
}
export function npcIntentReply(s: GameState, npc: string, text: string): string | null {
  text=npcTalkText(s.world,npc,text);
  const profile = npcIntentProfile(npc);
  if (!profile || !text.trim()) { clearIntentContext(s); return null; }
  if (isLegacyNpcDutyTopic(npc, text)) { clearIntentContext(s); return null; }
  const revision = intentRevision(s);
  let result = recognizeChinese(text, profile, contextFor(s, npc, revision));
  if(result.kind==='none'&&result.blockSemantic){
    clearIntentContext(s);
    if (result.wrongDuty) return (!isDutyProfile(profile) ? keywordReplyFor(npc, s.player, text, s.world)?.line : null)
      ?? '“这件事不归我经手，请向负责这项事务的人当面核对。”';
    // Answer protected literal questions here so downstream duty templates cannot take over.
    if(isNonDutyChinese(text)&&isQuestion(text)) {
      if(/花纹|纹饰|雕花|颜色|画的|绘着|寓意/.test(text))
        return '“你问的是外观和花纹，具体寓意我也说不准。”';
      if(/这个词|一词|二字|两个字|读音|字义|笔画|怎么读|怎么念|怎么写/.test(text))
        return '“你问的是字词和读音，我未必说得准。”';
    }
    return null;
  }
  if (result.kind === 'none') result = intentHint(s.player, npc, text, revision) ?? result;
  if (result.kind === 'none') {
    // Keep existing public topics and free chat; unknown questions ask for a concrete subject.
    const old = keywordReplyFor(npc, s.player, text, s.world);
    if (old) { clearIntentContext(s); return null; }
    if (isQuestion(text) && (profile === 'admission' || (isDutyProfile(profile)
      ? /收成|药园差事|灵矿整理|俸禄|功法|讲义|入门课|膳堂/.test(text)
      : /办理|条件|领|考|宗门|药|伤|货|外门|任务|差事|贡献|晋升/.test(text))))
      result = { kind: 'clarify', choices: intentsFor(profile).map(d => d.id) };
  }
  if (result.kind === 'decline') {
    rememberIntent(s, npc, revision, result);
    return '“好，先不办这件事。想问别的，你慢慢说。”';
  }
  if (result.kind === 'clarify') {
    rememberIntent(s, npc, revision, result);
    const labels = result.choices.map(id => intentsFor(profile).find(d => d.id === id)?.label).filter(Boolean);
    return labels.length ? '“你想问' + labels.join('，还是') + '？先说其中一件，我再给你讲。”' : '“这番话有些长，先说你最想问的一件事。”';
  }
  if (result.kind === 'none') { clearIntentContext(s); return null; }
  let line: string | null = npcDutyIntentReply(s, npc, result.intent, text);
  switch (result.intent) {
    case 'sect_process': line = keywordReplyFor(npc, s.player, '考核下一步', s.world)?.line ?? null; break;
    case 'case': line = keywordReplyFor(npc, s.player, /药箱|封条|枯药/.test(text) ? '药箱' : '旧案', s.world)?.line ?? null; break;
    case 'heal': line = keywordReplyFor(npc, s.player, '疗伤', s.world)?.line ?? null; break;
    case 'medicine': {
      const names = result.medicine ? [result.medicine] : ['疗伤丹', '聚气散'];
      line = '“' + names.map(name => {
        const item = ITEMS[name]!;
        return name + '：' + (item.heal ? `恢复${item.heal}气血` : item.mp ? `恢复${item.mp}真气` : item.desc) + `，标价${item.price}灵石`;
      }).join('；') + '。已有的药可在背包中选用，要买药就看看货单。”'; break;
    }
    case 'commission': {
      const matters = unfinishedMattersOf(s.world, s.player, npc).filter(m => m.status === 'open' || m.status === 'done');
      line = matters.length ? '“你与我还有' + matters.map(m => m.subject + (m.status === 'done' ? '（已办妥）' : '（尚未办完）')).join('、') + '。先核对任务记录，再在人物卡选择相应的办理入口。”'
        : '“先看看我的人物卡里有没有可接的委托；已经应下的事，去任务记录核对。”'; break;
    }
    case 'sect_task': {
      line = sectDutyReplyFor(s, npc, '任务');
      // Keep the existing authoritative reply and membership guard; only add the visible UI route.
      const cfg = playerSectConfig(s.player);
      if (line && cfg?.roles.officer === npc && sectRankOf(s.player) && /入口|面板|怎么打开/.test(text))
        line = /勤务|俸禄|建设|安顿|腰牌|住处|入门/.test(text)
          ? '“打开「手记」，找到「宗门事务」，再按所问事项查看对应栏目；能否办理以面板提示为准。”'
          : '“打开「手记」，找到「宗门事务」，展开「宗门日常」；领取、查看进度和交付都在这里，能否办理以面板提示为准。”';
      break;
    }
    case 'sect_account': line = sectDutyReplyFor(s, npc, '贡献'); break;
  }
  if (line) rememberIntent(s, npc, revision, result);
  else clearIntentContext(s);
  return line;
}
