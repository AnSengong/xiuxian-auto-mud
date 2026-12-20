/**
 * LEARN —— 习练功法。**1 耗时**（要打坐参悟，不是翻书那么快）。
 *
 * 这个动作真的只是「把已得授的功法落成 `p.arts`」——
 * 它**不负责授予**。授予由规则层的两处完成，都是写 `flags.taught`：李慕白第 4 次交谈
 * （`actions/talk.ts`）与奇遇里的庙中老人（`encounter.ts` 的 `teach` 效果，T-123）。
 * 两者分开的理由见 data/gongfa.ts 顶部的说明：Action 的入参可被客户端伪造，
 * 所以资格只能看服务端已经写下的事实。
 *
 * 入参 `name` = 功法 key。三种情况都能走通，且都不会崩：
 *   - 不带 name：若恰有一部「已得授未习成」的功法，就学它（玩家不必知道 key）
 *   - 带 name 且查得到：按资格判定
 *   - 带 name 但世上没有：拒绝（**不能**因为客户端瞎传就凭空造出一部功法）
 *
 * 被拒时**不推进世界时间** —— 与 hunt 的伤重/地点不符拒绝同一惯例：
 * 没做成的事不该让世界往前走一格。
 */
import type { GameEvent, GameState } from '../types.ts';
import { gongfaDef, granted, hasArt, pendingArts, ensureMainArt, mainArtOf, artAccessRefusal } from '../data/gongfa.ts';
import { afterAction, registerAction } from '../action-kernel.ts';
import { learnMortalArt, noteFirstArt } from '../chapter1.ts';
import { MORTAL_ART } from '../data/chapter1.ts';
import { trainingRefusal, trainingPlaceOf } from '../training-place.ts';
import { cultivationAccessRefusal } from '../cultivation/stage-access.ts';
import { advancedArtAccess } from '../arts.ts';
import { battleContent } from '../battle/content.ts';
import { itemCount } from '../store.ts';
import { pgxRegisteredArt } from '../post-golden-content.ts';
import { pgxArtById } from '../data/post-golden/arts.ts';

function pgxLearnAllowed(state:GameState,key:string):boolean {
  const art=pgxRegisteredArt(key)??pgxArtById(key);if(!art)return true;
  const ctx=state.pgxContent;
  return !!ctx?.access&&advancedArtAccess({art,intent:'learn',player:state.player,access:ctx.access,
    manualCount:itemCount(state.player,art.itemKey),quiet:!trainingRefusal(state.player,'quiet'),enabled:ctx.enabled,content:battleContent()}).allowed;
}

function doLearn(state: GameState, events: GameEvent[], name?: string): void {
  const p = state.player;
  const at = { loc: p.loc, actor: p.id };
  const stageReason = cultivationAccessRefusal(p);
  if (stageReason) { events.push({ t: 'sys', text: stageReason, ...at }); return; }

  if (name === MORTAL_ART.actionName) {
    if (learnMortalArt(state, events)) afterAction(state, events, 1);
    return;
  }

  let def = name ? gongfaDef(name) : undefined;

  if (name && !def) {
    /* 客户端传了一个表里没有的 key：直接拒绝。
       绝不允许"入参即真相"—— 那等于开放了一个造功法的后门。 */
    events.push({ t: 'sys', text: '世上没有这样一门功法。', ...at });
    return;
  }

  if (!def) {
    const ready = pendingArts(p).filter(a=>pgxLearnAllowed(state,a.key));
    if (ready.length === 0) {
      events.push({ t: 'bad', text: '你两手空空，心里也没有。没人教过你什么。', ...at });
      events.push({
        t: 'sys',
        text: '功法不载于纸上，得有人亲口传你。镇上懂引气之法的，多半在山里或庙里。',
        ...at
      });
      return;
    }
    if (ready.length > 1) {
      events.push({ t: 'sys', text: '你要习哪一部？', ...at });
      return;
    }
    def = ready[0]!;
  }

  if (hasArt(p, def.key)) {
    events.push({ t: 'sys', text: '《' + def.name + '》你已经会了，再念一遍也不会更深。', ...at });
    return;
  }

  const pgxArt=pgxRegisteredArt(def.key)??pgxArtById(def.key);
  if(pgxArt&&!pgxLearnAllowed(state,def.key)){
    events.push({t:'sys',text:'尚不具备此次研习所需的资格、书册或静修条件。',...at});return;
  }
  const firstPrivateEvent=events.length;

  if (!granted(p, def)) {
    events.push({
      t: 'bad',
      text: '《' + def.name + '》你只是听过这个名字。没人教过你一句口诀。',
      ...at
    });
    events.push({ t: 'sys', text: '功法得亲口传。破庙里那位青衣客，或者镇上的老道士——去问一问。', ...at });
    return;
  }

  /* ★ C2-98：书已在手，还要看灵根与境界 —— 拒绝时不消耗书、不推进时间。 */
  const access = artAccessRefusal(p, def);
  if (access) { events.push({ t: 'bad', text: access, ...at }); return; }

  /* ---- 习成 ---- */
  const placeReason = trainingRefusal(p, 'quiet');
  if (placeReason) { events.push({ t: 'sys', text: placeReason, ...at }); return; }
  events.push({ t: 'sys', text: '你在' + trainingPlaceOf(p.loc, 'quiet')!.name + '安坐下来，收束心神。', ...at });
  noteFirstArt(p, def.key);
  ensureMainArt(p);
  p.arts.push(def.key);
  ensureMainArt(p);

  const hp = def.hp ?? 0;
  const mp = def.mp ?? 0;
  if (hp) { p.hpMax += hp; p.hp = Math.min(p.hpMax, p.hp + hp); }
  if (mp) { p.mpMax += mp; p.mp = Math.min(p.mpMax, p.mp + mp); }

  events.push({ t: 'learn', text: def.key.startsWith('sect_') ? '你依着讲义反复参悟，把讲师所授的要领走通了一遍。' : '你依着那几句话，把气自尾椎一寸一寸引上去。你头一回听见了自己的呼吸。', ...at });
  events.push({ t: 'epic', text: '（习得' + (def.spell ? '法术' : '功法') + '：' + def.name + ' · ' + def.grade + '）', ...at, memo: true });
  /*
   * ★ **T-089（F-1）**：习得功法是**公共可见**的高信号行为 —— 补一条**第三人称**目击事件，
   * 并带 `semantic`：同地点的 NPC 不只是"看见一句话"，而是能**看懂**成「那人得了一门功法」
   * （`data/perception.ts` 的 `cultivation_learn` 档；`{name}` 只填 label，`id` 永不进 perceived）。
   * ⚠️ 玩家自己看的仍是上面那条第二人称叙述 —— 两件事，两条事件（与 `move` 的范式一致）。
   */
  events.push({
    t: 'learn',
    text: p.name + '静坐了片刻，再睁眼时，神色像是得了什么好处。',
    loc: p.loc,
    actor: p.id,
    audience: 'scene',
    othersOnly: true,            /* ★ T-173：写给旁人看的；本人已有「你依着那几句话…」 */
    ...(pgxArt?{}:{semantic: { kind: 'cultivation_learn' as const, name: { id: def.key, label: def.name } }})
  });

  const bonus: string[] = [def.spell ? '法术已习得，可在交手准备中查看与携带，不能设为主修。' : mainArtOf(p)?.key === def.key
    ? '当前主修：' + def.name + ' · 修炼倍率 ×' + def.cult
    : '可在功法面板设为主修，修炼倍率 ×' + def.cult];
  if (hp) bonus.push('气血上限 +' + hp);
  if (mp) bonus.push('内力上限 +' + mp);
  if (def.atk) bonus.push('攻伐 +' + def.atk);
  if (def.flee) bonus.push('更容易从缠斗中抽身');
  events.push({ t: 'good', text: bonus.join('，'), ...at });
  events.push({ t: 'sys', text: def.desc, ...at });

  if(pgxArt)for(const event of events.slice(firstPrivateEvent)){
    const scene=event.audience==='scene';event.audience=scene?'scene':'self';
    event.pgxDisclosure={version:1,contentIds:[pgxArt.institutionId,pgxArt.id,pgxArt.bookId],ownerId:scene?null:p.id,scope:scene?'scene':'self'};
  }

  afterAction(state, events, 1);
}

registerAction('learn', (state, events, action) => doLearn(state, events, action.name));
