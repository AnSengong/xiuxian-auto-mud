<script setup lang="ts">
import PgxActivityPanel from './PgxActivityPanel.vue';
import {computed,ref,shallowRef,watch,nextTick} from 'vue';
import {useGameStore} from '../stores/game.ts';
import type {QuickAction} from '../api/types.ts';
import {sceneArt} from '../world-presentation.ts';
import SceneGlyph from './SceneGlyph.vue';
import SceneSheet from './SceneSheet.vue';
import SceneContext from './SceneContext.vue';
import SceneArrivalGreeting from './SceneArrivalGreeting.vue';
import NarrativeText from './NarrativeText.vue';
import {arrivalGreetingOf,sceneTrailOf} from '../scene-greeting.ts';
import {speakerLabelOf} from '../api/render.ts';
import {eventClock} from '../world-time.ts';
import CurrentTask from './CurrentTask.vue';
import WorldPlayPanel from './WorldPlayPanel.vue';
import JourneyBar from './JourneyBar.vue';
import ClinicPanel from './ClinicPanel.vue';
import CausalPanel from './CausalPanel.vue';
import TournamentPanel from './TournamentPanel.vue';
import CommissionBoard from './CommissionBoard.vue';
import SparPanel from './SparPanel.vue';
import StoryJournal from './StoryJournal.vue';
import TaskSubmit from './TaskSubmit.vue';
import AwayCard from './AwayCard.vue';
import FieldGear from './FieldGear.vue';
import EncounterCard from '../views/EncounterCard.vue';
import OfferCard from '../views/OfferCard.vue';
import GuestSaveHint from './GuestSaveHint.vue';
import ActionButton from './ActionButton.vue';
import ActionReceipt from './ActionReceipt.vue';
import SecretRealmPanel from './SecretRealmPanel.vue';
import GuidanceGo from './GuidanceGo.vue';
import AuctionPanel from './AuctionPanel.vue';
import FlyingSwordPanel from './FlyingSwordPanel.vue';
import PartyPanel from './PartyPanel.vue';
import WorldIncidentPanel from './WorldIncidentPanel.vue';
import Chapter4Panel from './Chapter4Panel.vue';
import Chapter5Panel from './Chapter5Panel.vue';
import HeadSectPanel from './HeadSectPanel.vue';
import {useFocusActions} from '../focus-actions.ts';
import {sectNavigationOf} from '../sect-navigation.ts';
const props=withDefaults(defineProps<{runner:(fn:()=>void|Promise<void>)=>void;active?:boolean}>(),{active:true});
const emit=defineEmits<{quick:[q:QuickAction];continue:[]}>();
const store=useGameStore(),panel=ref(''),play=ref<InstanceType<typeof WorldPlayPanel>>();
const sceneContext=ref<InstanceType<typeof SceneContext>>();
const peopleCount=computed(()=>(store.snapshot?.npcs.length??0)+(store.snapshot?.doors?.length??0));
const sleepingCount=computed(()=>store.snapshot?.doors?.length??0);
const focus=useFocusActions();
const goal=computed(()=>store.focusGuidance);
const sectNavigation=computed(()=>sectNavigationOf(store.player?.sectView));
const pgxLabel=computed(()=>{
 const sections=store.snapshot?.pgx?.sections??[];
 if(sectNavigation.value==='member'&&sections.some(s=>s.kind==='institution'))return '总宗事务';
 return sections.some(s=>s.kind==='referral')?'远行引荐':'远行事项';
});
const target=computed(()=>store.snapshot?.npcs.find(n=>n.id===goal.value?.target?.npcId));
const encounter=computed(()=>!!(store.snapshot?.encounter||store.snapshot?.offer));
/* ★ UX-D3-B1：「下一步」卡片。引导进行中由引导条落进卡片；否则主按钮走线索的前往（GuidanceGo，沿用其移动/赶路/已知路线逻辑），没有可执行去向再退回“查看当前线索”。 */
const guidedActive=computed(()=>store.guidedProgress.active);
const destination=computed(()=>goal.value?.target?.go??goal.value?.go);
const useGo=computed(()=>!encounter.value&&!target.value&&!!destination.value&&destination.value!==store.snapshot?.here.loc&&goal.value?.line!=='ch2');
const goRef=ref<{available:boolean}|null>(null);
const goReady=computed(()=>useGo.value&&!!goRef.value?.available);
const primaryLabel=computed(()=>encounter.value?'处理眼前奇遇':target.value?'找'+target.value.name+'聊聊':'查看当前线索');
const last=computed(()=>store.lastAction);
const greeting=computed(()=>arrivalGreetingOf(store.log,store.player?.id??'',store.snapshot?.here.loc??'',store.sceneArrivalFloor));
const showGreeting=computed(()=>!!greeting.value&&!encounter.value&&!store.travelling&&!store.snapshot?.battle&&!last.value?.error&&!last.value?.uncertain);
const trail=computed(()=>sceneTrailOf(store.log,showGreeting.value?greeting.value?.key:undefined,store.snapshot?.here.desc).filter(line=>line.text.replace(/^—+/,'').trim()!==store.snapshot?.here.desc.trim()).slice(-1));
/* 沿途见闻只留最近几行：人物的话要写明是谁说的，免得靠邻近的人物区去猜（文本自带“⟨名字⟩”时不重复）。 */
function trailSpeaker(line:{t:string;text:string;speaker?:string}){return line.t==='say'?speakerLabelOf(line):undefined;}
function lineClock(tick?:number){return tick!==undefined&&store.snapshot?eventClock(tick,store.snapshot.world).split(' · ').slice(0,2).join(' · '):'';}
const extras=computed(()=>store.quick.filter(q=>!['look','rest'].includes(q.action.type)));
/* ★ UX-D3-B1：服务端已在补给的 hint 里写明“当前对应状态已满，使用无恢复收益，仍会消耗一份”的，折叠到「暂不需要」里（仍可点，不删功能；文案若变则不折叠，行为不变）。 */
const idleExtras=computed(()=>extras.value.filter(q=>q.action.type==='use'&&q.usePurpose==='recovery'&&q.hint.includes('无恢复收益')));
const usefulExtras=computed(()=>extras.value.filter(q=>!idleExtras.value.includes(q)));
/* SCENE-ACTION-UI-01：只重排服务端已下发的行动；原事件仍由 MainView 处理。 */
const frequentAction=computed(()=>usefulExtras.value.find(q=>q.action.type==='explore')
 ??usefulExtras.value.find(q=>q.action.type==='learn'&&q.tone==='urge')
 ??usefulExtras.value.find(q=>['practice','cultivate'].includes(q.action.type)));
// 只突出当前跟踪线索在此地已下发的具名对手，仍由 MainView 打开原战前面板。
const targetFights=computed(()=>{
 const go=goal.value?.target?.go??goal.value?.go;
 if(go&&go!==store.snapshot?.here.loc)return [];
 return usefulExtras.value.filter(q=>q.action.type==='fight'&&goal.value?.target?.quickKeys?.includes(q.key));
});
/* UX-R2：外门小比的对手原本只在「更多行动」最底下。内门考核走小比这条路、人已在小比场、还有待战对手时，把对手的「出手」摆到场面上（仍是服务端下发的同一个行动，资格与确认不变）。 */
const arenaBouts=computed(()=>{
 const open=(store.snapshot?.school?.assessment?.steps??[]).flatMap(s=>s.foes??[]).filter(f=>f.state==='open').map(f=>f.name);
 return open.length?usefulExtras.value.filter(q=>q.action.type==='fight'&&open.some(n=>q.label.includes(n))):[];
});
const visitorActions=computed(()=>usefulExtras.value.filter(q=>q.action.type==='visitor_spar'));
const submissions=computed(()=>store.chapterTalks.filter(c=>c.submission&&!focus.ownsChapter(c)&&c.npcId!==store.selectedNpc?.id));
const sceneExtras=computed(()=>{
 const urgent=usefulExtras.value.filter(q=>q!==frequentAction.value&&q.tone==='urge').slice(0,2);
 return usefulExtras.value.filter(q=>q!==frequentAction.value&&(['search','hunt','cultivate','practice'].includes(q.action.type)||urgent.includes(q)||targetFights.value.includes(q)||arenaBouts.value.includes(q)));
});
const otherExtras=computed(()=>usefulExtras.value.filter(q=>q!==frequentAction.value&&!sceneExtras.value.includes(q)&&!visitorActions.value.includes(q)));
const trainingPlaces=computed(()=>[...new Map([...(store.snapshot?.training?.quiet.places??[]),...(store.snapshot?.training?.martial.places??[])].map(p=>[p.loc,p])).values()]);
const businessEntries=computed(()=>[
 {key:'auction',label:'坊市 · 寄售与拍卖',component:AuctionPanel,show:!!store.snapshot?.auction},
 /* ★ FLYING-SWORD-01：服务端只在与此人有关时才下发 flyingSword（开关关闭 / 炼气 / 没学没剑没任务入口 ⇒ 没有这一项） */
 {key:'sword',label:'御剑',component:FlyingSwordPanel,show:!!store.snapshot?.flyingSword},
 {key:'party',label:'同行小队',component:PartyPanel,show:!!store.snapshot?.partyUi},
 {key:'incident',label:'天下事变',component:WorldIncidentPanel,show:!!store.snapshot?.worldIncidentUi},
 {key:'chapter4',label:'第四章进展',component:Chapter4Panel,show:!!store.snapshot?.chapter4Ui},
 {key:'chapter5',label:'第五章进展',component:Chapter5Panel,show:!!store.snapshot?.chapter5Ui},
 {key:'gear',label:'就地整备',component:FieldGear,show:true},
 {key:'realm',label:'秘境',component:SecretRealmPanel,show:!!store.snapshot?.secretRealm || !!store.snapshot?.pgx?.sections.some(s=>s.kind==='dungeon')},
 {key:'clinic',label:'公共接待',component:ClinicPanel,show:!!store.snapshot?.clinic},
 {key:'causal',label:'线索往来',component:CausalPanel,show:!!store.snapshot?.causal?.enabled},
 {key:'tournament',label:'地区试会',component:TournamentPanel,show:!!store.snapshot?.tournament || !!store.snapshot?.pgx?.sections.some(s=>s.kind==='competition')},
 {key:'commission',label:'委托告示',component:CommissionBoard,show:!!store.snapshot?.commissionBoard},
 {key:'spar',label:'切磋',component:SparPanel,show:!!(store.player?.spar?.partners.length||store.player?.spar?.mirror)},
 {key:'story',label:'宗门见闻',component:StoryJournal,show:!!store.snapshot?.story},
 /* ★ PGX-UI-SECT-WIRE-01：总宗事务只在服务端真的投影出条目时出现；未交付的高阶入口不下发也就没有入口。 */
 {key:'fortune',label:'机缘行历',component:PgxActivityPanel,show:!!store.snapshot?.pgx?.sections.some(s=>s.kind==='fortune')},
 {key:'pgxworld',label:'地区事件',component:PgxActivityPanel,show:!!store.snapshot?.pgx?.sections.some(s=>s.kind==='incident')},
 {key:'headsect',label:pgxLabel.value,component:HeadSectPanel,show:!!store.snapshot?.pgx?.sections?.length || !!store.pgxPending},
].filter(item=>item.show));
/* 当地告示仅在当地下发；坊市与御剑则会有异地投影，必须用其已有的现场字段。 */
const localBusiness=computed(()=>businessEntries.value.filter(entry=>{
 if(entry.key==='auction')return !!store.snapshot?.auction?.canTrade;
 if(entry.key==='sword')return !!store.snapshot?.flyingSword?.smith||!!store.snapshot?.flyingSword?.quest.length;
 if(entry.key==='commission')return true;
 if(entry.key==='realm')return !!store.snapshot?.secretRealm?.entrance;
 if(entry.key==='chapter4')return !!store.snapshot?.chapter4Ui?.routes.some(r=>r.controls.some(c=>c.key==='combat:challenge'));
 return false;
}));
/* UX-R2-P1-6：炼丹/宗门兑换原本分别藏在药铺人物卡里和手记宗门页里。服务端已投影出可办条目时，在“此地可办”里多给一个直达入口（原入口保留，不新增动作）。 */
const alchemyEntry=computed(()=>{
 const a=store.snapshot?.alchemy;
 if(!a||!store.snapshot?.npcs.some(n=>n.id===a.npcId))return null;
 return {npcId:a.npcId,ready:a.recipes.filter(r=>!!r.action).length};
});
const sectExchange=computed(()=>{
 const keys=['exchange','gear','accessories','equipment','pill_recipe'];
 const count=(store.player?.sectView?.groups??[]).filter(x=>keys.includes(x.key)).reduce((n,g)=>n+g.controls.filter(c=>c.enabled&&!c.key.startsWith('go:')).length,0);
 return count?{count}:null;
});
const otherBusiness=computed(()=>businessEntries.value.filter(entry=>!['gear','party','incident'].includes(entry.key)&&!localBusiness.value.includes(entry)));
const business=computed(()=>businessEntries.value.find(e=>panel.value==='business:'+e.key));
const businessReturn=ref('');
const partyNotice=computed(()=>store.snapshot?.partyUi?.invitations.length?'有小队邀请':store.snapshot?.partyUi?.active?'小队试炼进行中':store.snapshot?.partyUi?.members.length?'同行小队 · '+store.snapshot.partyUi.members.length+' 人':'');
const rewardNotice=computed(()=>store.snapshot?.worldIncidentUi?.cards.some(c=>c.reward?.pending));
/* ★ FLYING-SWORD-01：提醒文案由服务端写好（flyingSword.notice），这里只加个前缀摆出来 */
const swordNotice=computed(()=>store.snapshot?.flyingSword?.notice?'御剑 · '+store.snapshot.flyingSword.notice:'');
function locateBusiness(key:string,fromMore=false){if(!businessEntries.value.some(e=>e.key===key))return;businessReturn.value=fromMore?'more':'';panel.value='business:'+key;}
/* ★ PGX：只有总宗面板发出的事才走总宗办理；其它面板的同名事件不受影响。 */
const headSectCompletion=ref(0);
async function businessAction(action:Parameters<typeof store.runPgx>[0]){
 if(business.value?.key!=='headsect')return;
 try{await store.runPgx(action);}finally{headSectCompletion.value++;}
}
function businessVerify(){if(business.value?.key==='headsect')void store.verifyPgx();}
function businessRefresh(){if(business.value?.key==='headsect')void store.refresh();}
function businessClose(){if(['headsect','realm','tournament','fortune','pgxworld'].includes(business.value?.key??''))panel.value='';}
const checkedReceipt=shallowRef<typeof store.lastAction>(null),rechecking=ref(false),recheckFailed=ref(false);
const locked=computed(()=>store.busy||store.travelling||rechecking.value||!!last.value?.uncertain&&checkedReceipt.value!==last.value);
async function recheck(){
 if(rechecking.value)return;
 const receipt=last.value,before=store.snapshot,player=store.player?.id;
 rechecking.value=true;recheckFailed.value=false;
 try{
  await store.refresh();
  // A fresh snapshot permits a new deliberate action, but does not prove the
  // unknown original request succeeded. Never clear or replay that receipt.
  if(store.snapshot!==before&&store.player?.id===player&&last.value===receipt)checkedReceipt.value=receipt;else if(store.snapshot===before)recheckFailed.value=true;
 }finally{rechecking.value=false;}
}
/* 结果未确认时把核对块带到视野里（手机上它在“此刻行事”之上、常在折叠线下），并把焦点放到按钮上。 */
watch(()=>last.value?.uncertain?last.value:null,async receipt=>{
 if(!receipt)return;
 await nextTick();
 const box=document.querySelector<HTMLElement>('[data-uncertain-recheck]');
 box?.scrollIntoView({block:'center',behavior:'smooth'});
 box?.querySelector<HTMLElement>('button')?.focus({preventScroll:true});
});
function primary(){if(encounter.value)panel.value='encounter';else if(target.value)store.selectNpc(target.value.id);else panel.value='clue';}
function quick(q:QuickAction){panel.value='';emit('quick',q);}
function simple(type:string){const q=store.quick.find(a=>a.action.type===type);if(q)emit('quick',q);}
function unavailable(type:string){return store.snapshot?.stamina?.actions?.[type]?.allowed===false?store.snapshot.stamina.actions[type]?.reason:'';}
async function history(chat=false,id=''){panel.value='records';await nextTick();if(chat)store.chatTarget=id?'p:'+id:'';await play.value?.openPane(chat?'chat':'events');}
// Compare the three scalar values separately. A new /world snapshot alone must
// not close the sheet while the player is reading or choosing an action.
watch([()=>store.snapshot?.here.loc,()=>store.selectedNpc?.id,()=>store.tab,()=>props.active],()=>{panel.value='';});
// 引导主动回到场景时，先关闭已有弹层，避免定位到其背后不可点击的外露行动。
watch(()=>store.mainGuidanceRequest,()=>{panel.value='';});
// Once the server consumes a decision, return to its scene and the real receipt.
watch(encounter,hasDecision=>{if(!hasDecision&&panel.value==='encounter')panel.value='';});
function choose(line:string){store.trackGuidance(line);panel.value='';}
function continueLine(){panel.value='';emit('continue');}
</script>
<template>
  <div v-if="store.snapshot" class="scene-stage scene-narrative" data-scene-stage>
    <div v-if="partyNotice||rewardNotice||swordNotice" class="scene-alerts" aria-label="待办提醒"><button v-if="partyNotice" @click="locateBusiness('party')">{{ partyNotice }} ›</button><button v-if="rewardNotice" @click="locateBusiness('incident')">事变奖励待领取 ›</button><button v-if="swordNotice" data-sword-notice @click="locateBusiness('sword')">{{ swordNotice }} ›</button></div>
    <article class="scene-main-paper">
      <button class="scene-desktop-place" :aria-label="'打开地图：'+store.snapshot.here.name" @click="store.tab='map'"><SceneGlyph kind="place"/>{{ store.snapshot.here.name }}<span aria-hidden="true">⌄</span></button>
      <img class="scene-painting" :src="sceneArt(store.snapshot.here.loc)" :alt="store.snapshot.here.name+' · 场景插画'" fetchpriority="high"/>
      <section class="next-card" :class="{'next-card-guided':guidedActive}" aria-label="下一步" data-next-card>
        <div class="next-card-tag"><span class="next-card-pill">{{ encounter?'待选奇遇':guidedActive?'新手引导':'下一步' }}</span><span v-if="goal&&!encounter&&!guidedActive" class="next-card-stage">{{ goal.stageTitle }}</span><button class="scene-clue next-card-detail" :aria-expanded="panel==='clue'||panel==='encounter'" :aria-label="encounter?'待选奇遇详情':'当前线索详情'" @click="panel=encounter?'encounter':'clue'">{{ encounter?'去处理 ›':'线索详情 ›' }}</button></div>
        <div class="next-card-guide" data-guided-home></div>
        <template v-if="!guidedActive">
          <h2 class="next-card-title">{{ encounter?'眼前有一桩待选奇遇':goal?goal.title:'四下看看' }}</h2>
          <p v-if="goal&&!encounter&&goal.hint" class="next-card-hint">{{ goal.hint }}</p>
          <div class="next-card-do">
            <GuidanceGo v-if="useGo" ref="goRef" primary :go="destination" :runner="runner"/>
            <button v-if="!goReady" class="scene-primary" @click="primary"><SceneGlyph :kind="target&&!encounter?'talk':'sign'"/><span>{{ primaryLabel }}</span><span aria-hidden="true">›</span></button>
          </div>
        </template>
      </section>
      <section class="scene-reading-paper" aria-label="眼前见闻">
        <div class="scene-reading-heading">
          <h1><SceneGlyph kind="scene"/>眼前见闻</h1>
          <button v-if="peopleCount" class="scene-people-jump" data-scene-people :aria-label="'查看此地人物，共'+peopleCount+'位'+(sleepingCount?'，'+sleepingCount+'位睡下了':'')" @click="sceneContext?.focusPeople()"><span>此地人物 · {{ peopleCount }} <span aria-hidden="true">›</span></span><small v-if="sleepingCount">有人睡下了</small></button>
        </div>
        <p class="scene-prose">{{ store.snapshot.here.desc }}</p>
        <p v-if="store.snapshot.here.danger?.warn" class="scene-risk">{{ store.snapshot.here.danger.label }} · {{ store.snapshot.here.danger.advice }}</p>
        <JourneyBar/>
        <p v-if="store.trackingNotice" role="status">{{ store.trackingNotice }}</p>
        <SceneArrivalGreeting v-if="showGreeting&&greeting" :greeting="greeting" :blocked="locked"/>
        <div v-if="last?.uncertain" class="scene-uncertain" role="alert" data-uncertain-recheck><p>{{ checkedReceipt===last ? '当前状态已重新读取；原动作结果仍未确认，请查看记录后再决定是否继续行动。' : recheckFailed ? '还没有连上服务器，状态没有更新。检查网络后再核对一次；原动作不会自动重试。' : '上一件事的结果还没有确认，所以下面的行动暂时灰着。先核对一次当前状态；原动作不会自动重试。' }}</p><button :disabled="rechecking||store.busy" @click="recheck">{{ rechecking?'正在核对…':checkedReceipt===last?'再核对一次':'核对当前状态' }}</button></div>
        <div class="scene-action-heading"><h2>此刻行事</h2><span>常用</span></div>
        <div class="scene-controls" :class="{'has-frequent-action':!!frequentAction}">
          <button data-scene-action="look" data-key="look" :disabled="locked||!store.quick.some(q=>q.action.type==='look')||!!unavailable('look')" @click="simple('look')"><span class="scene-control-label"><SceneGlyph kind="eye"/><span>观察</span></span><small>{{ unavailable('look')||store.quick.find(q=>q.action.type==='look')?.hint }}</small></button>
          <ActionButton v-if="frequentAction" class="scene-frequent-primary" :data-key="frequentAction.key" :data-scene-action="frequentAction.action.type" :action-type="frequentAction.action.type" :label="frequentAction.label" :hint="frequentAction.hint" :disabled="locked" @run="quick(frequentAction)"/>
          <button data-scene-action="rest" data-key="rest" :disabled="locked||!store.quick.some(q=>q.action.type==='rest')||!!unavailable('rest')" @click="simple('rest')"><span class="scene-control-label"><SceneGlyph kind="rest"/><span>歇息</span></span><small>{{ unavailable('rest')||store.quick.find(q=>q.action.type==='rest')?.hint }}</small></button>
          <button data-scene-action="more" :aria-expanded="panel==='more'" @click="panel='more'"><span class="scene-control-label"><SceneGlyph kind="more"/><span>更多</span></span><small>其他行事</small></button>
        </div>
        <div v-if="sceneExtras.length" class="scene-frequent-actions" aria-label="此地常用行动"><ActionButton v-for="q in sceneExtras" :key="q.key" :data-key="q.key" :class="{'scene-action-urge':q.tone==='urge','scene-action-risk':['hunt','fight'].includes(q.action.type)}" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="locked" @run="quick(q)"/></div>
        <p v-if="store.busy||store.travelling||unavailable('rest')" class="scene-muted" role="status">{{ store.busy?'正在办理，请稍候。':store.travelling?'正在赶路，抵达或停下后再行动。':unavailable('rest') }}</p>
        <section v-if="localBusiness.length||visitorActions.length||store.snapshot.escortOffers?.length||submissions.length||alchemyEntry||sectExchange" class="scene-local-business" aria-label="此地可办"><h2>此地可办</h2><nav class="scene-local-links" aria-label="此地玩法"><button v-for="entry in localBusiness" :key="entry.key" :data-scene-local="entry.key" @click="locateBusiness(entry.key)"><span>{{ entry.key==='realm' ? store.snapshot.secretRealm?.entrance?.name : entry.key==='chapter4' ? '南去案卷 · 查看挑战' : entry.label }}</span><span aria-hidden="true">›</span></button><button v-if="alchemyEntry" data-scene-local="alchemy" @click="store.selectNpc(alchemyEntry.npcId,'services')"><span>借炉炼丹{{ alchemyEntry.ready ? ' · '+alchemyEntry.ready+' 个丹方可办' : ' · 查看丹方与材料' }}</span><span aria-hidden="true">›</span></button><button v-if="sectExchange" data-scene-local="sect-exchange" @click="store.openJournal('sect-study')"><span>宗门兑换 · {{ sectExchange.count }} 项可办</span><span aria-hidden="true">›</span></button><button v-if="visitorActions.length" data-scene-local="visitor" @click="panel='visitor'"><span>访客试剑</span><span aria-hidden="true">›</span></button><button v-if="store.snapshot.escortOffers?.length" data-scene-local="escort" @click="panel='escort'"><span>同行护送</span><span aria-hidden="true">›</span></button><button v-if="submissions.length" data-scene-local="submissions" @click="panel='submissions'"><span>任务快捷提交</span><span aria-hidden="true">›</span></button></nav></section>
        <nav class="scene-utility" aria-label="随身与天下"><button data-scene-utility="bag" @click="store.openInventory()"><SceneGlyph kind="bag"/>行囊</button><button data-scene-utility="gear" @click="locateBusiness('gear')"><SceneGlyph kind="gear"/>整备</button><button v-if="store.snapshot.partyUi" data-scene-utility="party" @click="locateBusiness('party')"><SceneGlyph kind="people"/>队伍</button><button v-if="store.snapshot.worldIncidentUi" data-scene-utility="incident" @click="locateBusiness('incident')"><SceneGlyph kind="sign"/>天下事变</button></nav>
        <div v-if="last?.uncertain||last?.error" class="scene-recent" role="status"><span>最近：</span><p>{{ last?.uncertain?'结果待核对，请核对原动作；不会自动重试。':last?.error }}</p><button aria-label="展开记录" @click="history()">展开记录 ›</button></div>
        <section v-else class="scene-trail" aria-label="沿途见闻"><header><h2>沿途见闻</h2><button aria-label="展开记录" @click="history()">完整记录 ›</button></header><ol><li v-for="(line,index) in trail" :key="line.key" :class="{'scene-trail-older':index===0&&trail.length===3}"><time>{{ lineClock(line.tick) }}</time><p><b v-if="trailSpeaker(line)" class="scene-trail-speaker">{{ trailSpeaker(line) }}：</b><NarrativeText :text="line.text"/></p></li></ol><p v-if="!trail.length" class="scene-muted">尚无行动回执。</p></section>
      </section>
    </article>
    <SceneContext ref="sceneContext" :greeting-npc="showGreeting?greeting?.npcId:undefined" @chat="id=>history(true,id)"/>
    <div class="scene-followup"><AwayCard/><GuestSaveHint/></div>
    <SceneSheet :open="panel==='clue'" title="当前线索" @close="panel=''">
      <div class="scene-tracking-list" role="group" aria-label="切换跟踪事项"><button :aria-pressed="!store.trackedLine" @click="choose('')">系统推荐</button><button v-for="g in store.guidance" :key="g.line" :aria-pressed="store.trackedLine===g.line" @click="choose(g.line)">{{ g.title }} · {{ g.stageTitle }}</button></div>
      <CurrentTask :runner="runner" @quick="quick" @continue="continueLine"/>
    </SceneSheet>
    <SceneSheet :open="panel==='encounter'" title="待选奇遇" @close="panel=''"><div class="scene-business"><EncounterCard/><OfferCard/></div></SceneSheet>
    <SceneSheet :open="panel==='visitor'" title="访客试剑" @close="panel=''"><p class="scene-muted">先看试剑规则，再决定是否继续。</p><div class="scene-extra-actions"><ActionButton v-for="q in visitorActions" :key="q.key" :data-key="q.key" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="locked" @run="quick(q)"/></div></SceneSheet>
    <SceneSheet :open="panel==='escort'" title="同行护送" @close="panel=''"><div class="scene-extra-actions"><button v-for="offer in store.snapshot.escortOffers" :key="offer.questId" data-escort-offer :disabled="locked" @click="runner(()=>store.act(offer.action))">{{ offer.label }}</button></div></SceneSheet>
    <SceneSheet :open="panel==='submissions'" title="任务快捷提交" @close="panel=''"><TaskSubmit @continue="continueLine"/></SceneSheet>
    <SceneSheet :open="panel==='more'||!!business" :title="business?.label??'更多行动'" @close="panel=''">
      <button v-if="business" class="scene-sheet-back" @click="panel=businessReturn">{{ businessReturn==='more'?'‹ 返回更多行动':'‹ 返回游历' }}</button>
      <KeepAlive><component :is="business.component" v-if="business" :key="business.key"
        v-bind="business.key==='headsect'
          ? { view: store.snapshot?.pgx ?? null, pending: store.pgxPending, busy: store.busy || store.travelling || rechecking || (locked && store.pgxPending?.status !== 'uncertain'), completion: headSectCompletion }
          : business.key==='sword' ? { active: props.active && store.tab === 'main' }
          : business.key==='fortune' ? {kind:'fortune',title:'机缘行历'} : business.key==='pgxworld' ? {kind:'incident',title:'地区事件'} : business.key==='gear' ? { expanded: true } : {}"
        @party="locateBusiness('party')"
        @action="businessAction"
        @verify="businessVerify"
        @refresh="businessRefresh"
        @close="businessClose" /></KeepAlive>
      <template v-if="panel==='more'">
      <section class="scene-business" aria-label="其他行事"><h3>其他行事</h3>
      <div v-if="otherExtras.length" class="scene-extra-actions"><ActionButton v-for="q in otherExtras" :key="q.key" :data-key="q.key" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="locked" @run="quick(q)"/></div>
      </section>
      <details v-if="idleExtras.length" class="scene-idle"><summary>暂不需要（{{ idleExtras.length }}）· 点开看原因</summary><div class="scene-extra-actions"><ActionButton v-for="q in idleExtras" :key="q.key" :data-key="q.key" :action-type="q.action.type" :label="q.label" :hint="q.hint" :disabled="locked" @run="quick(q)"/></div></details>
      <section v-if="otherBusiness.length" class="scene-business" aria-label="其他玩法"><h3>其他玩法</h3><nav class="scene-business-index" aria-label="其他玩法定位"><button v-for="entry in otherBusiness" :key="entry.key" :data-business-link="entry.key" @click="locateBusiness(entry.key,true)">{{ entry.label }} <span aria-hidden="true">›</span></button></nav></section>
      <section class="scene-shortcuts" aria-label="往来与宗门"><h3>往来与宗门</h3>
      <button @click="panel='clue'">线索详情与当前任务</button>
      <button @click="history(true)">附近聊天</button>
      <button @click="store.openJournal('sect')">{{ sectNavigation === 'member' ? '宗门事务与师承' : sectNavigation === 'admission' ? '入宗登记' : '入宗线索' }}</button>
      </section>
      <section class="scene-shortcuts" aria-label="帮助与引导"><h3>帮助与引导</h3>
      <button @click="panel='';store.openGuide()">怎么玩</button>
      <button @click="panel='';store.startGuidedPlay(store.guidedProgress.done.length===4)">{{ store.guidedProgress.done.length===4?'重新体验引导':store.guidedProgress.started?'继续新手引导':'新手引导' }}</button>
      </section>
      <details v-if="store.snapshot?.training"><summary>寻找静修 / 练武场所</summary><GuidanceGo v-for="place in trainingPlaces" :key="place.loc" :go="place.loc"/></details>
      <section v-if="store.snapshot.chapterClues?.length"><h3>已核实线索</h3><p v-for="clue in store.snapshot.chapterClues" :key="clue.title">{{ clue.title }} · {{ clue.text }}</p></section>
      </template>
    </SceneSheet>
    <SceneSheet :open="panel==='records'" title="游历记录" @close="panel=''"><ActionReceipt :types="last ? [last.body.type] : []" :next="false"/><WorldPlayPanel ref="play" :active="panel==='records'"/></SceneSheet>
  </div>
</template>

