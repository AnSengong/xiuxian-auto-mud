/** D-263③: neutral address/connective phrases, no new world statement or promise.
 * All three rule contexts share this pool (6 x 5 = 30). Core is byte-for-byte intact. */
const PREFIXES = ['同门，', '且听我说，', '你且听听，', '说起这事，', '容我说句话，', '我说一句，'];
const SUFFIXES = ['话便说到这里。', '你听听便好。', '且把话听明白。', '这话与你说说。', '我便如此说了。'];
export const SECT_PEER_OPENING_POOL = Object.freeze(PREFIXES.flatMap(prefix => SUFFIXES.map(suffix => Object.freeze({prefix,suffix}))));
export function peerWordingCandidates(core:string):readonly string[] {
 return Object.freeze(SECT_PEER_OPENING_POOL.map(x=>x.prefix+core+x.suffix));
}
export function peerRuleWording(core:string,index:number):string {
 return peerWordingCandidates(core)[(index>>>0)%SECT_PEER_OPENING_POOL.length]!;
}
