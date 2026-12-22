import {DEITY_DUTIES} from './deity-npcs.ts';
import {generateDeityEnemy} from './deity-region.ts';
export const CHAPTER5_CHOICES=['route','supply','pact'] as const;
export type Chapter5Choice=typeof CHAPTER5_CHOICES[number];
export const CHAPTER5={title:'分野 · 云阙三方',envoy:DEITY_DUTIES.intel,trialLoc:'dy_marsh',kind:'chapter5_trial',rewardLow:120,trialLow:20,backedTrialLow:10,maxAttempts:1000,
 choices:{
  route:{label:'扶持商路',duty:DEITY_DUTIES.broker,basis:'negotiation',fact:'ch5_backed_route',foeName:'护商试炼·晶甲',detail:'云阙跨州车资对所有旅人减1下品，本人商路信物再减1；方砚信任+2、纪蘅信任-1。'},
  supply:{label:'保灵药供给',duty:DEITY_DUTIES.clinic,basis:'investigation',fact:'ch5_backed_supply',foeName:'护药试炼·沙鸥',detail:'地区供给由紧缺转为稳定；本人获2份灵药配额，有调查旁证再加1份。供给稳定后所有已结案者另有1份。'},
  pact:{label:'结宗门互助',duty:DEITY_DUTIES.quartermaster,basis:'combat',fact:'ch5_backed_pact',foeName:'互助试炼·石卫',detail:'各已登记宗门事务执事信任+1；本人获互助印信，可向程屿一次兑换归元露×1。'}
 } as const};
export const CHAPTER5_FOES=Object.fromEntries(CHAPTER5_CHOICES.map((c,i)=>[c,{...generateDeityEnemy({key:'dy_ch5_'+c,name:CHAPTER5.choices[c].foeName,layer:1,locationId:'dy_marsh',drop:'回光砂',tier:'normal'}).beast,drop:null,cult:0}])) as Record<Chapter5Choice,ReturnType<typeof generateDeityEnemy>['beast']>;
