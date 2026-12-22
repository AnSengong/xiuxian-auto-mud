import type { SectRole } from './sects.ts';

/** Author bindings use duties, never a runtime NPC/location ID. No AI capability. */
export type SectProactiveBinding = {
  temperament: 'warm' | 'cheerful' | 'quiet';
  line: string;
} & ({ role: SectRole; castKey?: never } | { castKey: string; role?: never });

export const DEFAULT_SECT_PROACTIVE: readonly SectProactiveBinding[] = [
  {role:'officer',temperament:'warm',line:'“来了？当值的事可在这里问。”'},
  {role:'gardener',temperament:'warm',line:'“过来了？药园的活计可向我问。”'},
  {role:'miner',temperament:'quiet',line:'“来矿场了？做活前先听清安排。”'},
  {role:'forger',temperament:'quiet',line:'“来了便留心炉火，器房的事可问我。”'},
  {role:'pillVendor',temperament:'warm',line:'“来了？丹药的品目先看清。”'},
  {role:'lecturer',temperament:'quiet',line:'“来了便静下心，修行上的疑问可问。”'},
  {role:'librarian',temperament:'quiet',line:'“卷册在此，看完请放回原处。”'},
  {castKey:'luyuanzhou',temperament:'quiet',line:'“也来练功？别耽误我修炼。”'},
  {castKey:'yezhiqiu',temperament:'quiet',line:'“又来练功了？先站稳再说。”'},
  {castKey:'hanzhao',temperament:'warm',line:'“师弟来了，有心了。”'},
  {castKey:'duheng',temperament:'quiet',line:'“来了便办正事，少打听。”'},
  {castKey:'wenshuyao',temperament:'quiet',line:'“来了？不必多礼。”'},
  {castKey:'guisao',temperament:'warm',line:'“到膳堂来了？吃饭最要紧。”'},
  {castKey:'qinsu',temperament:'quiet',line:'“来此办事，先记着门规。”'},
  {castKey:'linmu',temperament:'quiet',line:'“到山边了？别往里走。”'},
];
