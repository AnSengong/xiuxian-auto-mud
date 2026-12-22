/** Reviewed teaching identities. Existing persistent Personality remains authoritative. */
import type {MentorRoute} from './ch3-mentor-roster.ts';
import type {SectDepartment} from './sects.ts';
export interface MentorLifeTemplate {stance:string;principles:readonly string[];sensitiveTopic:string;taskKey:'garden'|'mine'|'forge';visit:SectDepartment;goal:string;}
export const MENTOR_LIFE_TEMPLATES:Readonly<Record<MentorRoute,MentorLifeTemplate>>=Object.freeze({
 edge:Object.freeze({stance:'授徒严谨，重证据与承诺',principles:Object.freeze(['先练稳一招，再谈境界','器材完好与守诺同样重要']),sensitiveTopic:'急于求成却忽略基础',taskKey:'forge',visit:'forge',goal:'检查器材并复盘实战'}),
 flame:Object.freeze({stance:'教法好奇，鼓励探索但要求复盘',principles:Object.freeze(['吐纳稳住之后，才试御火变化','允许试错，但须说明实际得失']),sensitiveTopic:'未亲自验证便断言一种练法最好',taskKey:'garden',visit:'garden',goal:'观察药园与灵力运用'}),
 ward:Object.freeze({stance:'授徒耐心，重安全与照料',principles:Object.freeze(['培元与护体先保住自己','修行所得也应帮助同门']),sensitiveTopic:'轻视受伤者或拿同门冒险',taskKey:'garden',visit:'garden',goal:'复盘护体并了解药园照料'})
});
export type MentorStance='friendly'|'rival'|'neutral';
export function mentorPairStance(a:MentorRoute,b:MentorRoute):{stance:MentorStance;topic:string} {
 if(a===b)return {stance:'friendly',topic:'交流同一路线的教学经验'};
 if([a,b].includes('edge')&&[a,b].includes('flame'))return {stance:'rival',topic:'稳练基础与主动试验的分寸'};
 if([a,b].includes('edge'))return {stance:'friendly',topic:'实战防守与课后复盘'};
 return {stance:'friendly',topic:'御火练习与伤后照料'};
}
