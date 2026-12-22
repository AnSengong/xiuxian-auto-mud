import { npcRealmBaselineFields } from './npc-realm-baselines.ts';
import type { LocationDef, NpcDef, ItemDef } from '../types.ts';
import { SECT_EQUIPMENT } from './sect-equipment.ts';
import { ACCESSORIES } from './accessories.ts';
export const SECT_LOCATIONS: Record<string, LocationDef> = {
  sect_office: { key: 'sect_office', name: '外门事务堂', tag: '界', desc: '案上摆着算盘，日常差事、勤务簿和俸禄账分开放着。', exits: { s: 'qingyun_dian', n: 'sect_training', w: 'sect_garden', e: 'sect_forge' }, npcs: ['sunboyong'] },
  sect_garden: { key: 'sect_garden', name: '药园', tag: '界', desc: '药畦间留着窄窄的土路，苗旁搁着松土的小锄。', exits: { e: 'sect_office', n: 'sect_mine', s: 'sect_chores', w: 'sect_arena' }, npcs: ['liushen'] },
  sect_mine: { key: 'sect_mine', name: '灵矿', tag: '界', desc: '矿料堆放整齐，旁边留着拣选碎石的空地。', exits: { s: 'sect_garden', e: 'sect_training', n: 'sect_library', w: 'sect_backhill' }, npcs: ['shida'] },
  sect_training: { key: 'sect_training', name: '修炼室', tag: '界', desc: '洗剑池边的石室收得住风，适合闭关运气。', exits: { s: 'sect_office', w: 'sect_mine', e: 'sect_pills', n: 'sect_teaching' }, npcs: [] },
  sect_forge: { key: 'sect_forge', name: '宗门器房', tag: '界', desc: '炉边摆着钳锤与成捆的材料。外门弟子可向器房师傅请教兵器与护具的逐级强化。', exits: { w: 'sect_office', n: 'sect_pills', s: 'sect_canteen' }, npcs: ['lutie'] },
  sect_pills: { key: 'sect_pills', name: '丹房', tag: '界', desc: '丹瓶分格摆在架上，柜边摊着逐颗登记的兑换账册。', exits: { s: 'sect_forge', w: 'sect_training' }, npcs: ['qianbanliang'] },
  sect_teaching: { key: 'sect_teaching', name: '传功堂', tag: '界', desc: '窗边挂着经络图，图旁搁着讲课用的竹签，案上摊着运气入门的讲义。', exits: { s: 'sect_training', w: 'sect_library', n: 'sect_discipline' }, npcs: ['fangshouyi'] },
  sect_library: { key: 'sect_library', name: '藏经阁外间', tag: '界', desc: '旧卷按架摆着，借阅簿旁压着一张纸条：轻翻书页，莫折书角。', exits: { e: 'sect_teaching', s: 'sect_mine', n: 'sect_archive' }, npcs: ['yanlao', 'shenqinghe'] },
  /* ★ C2-28 / D-298：内门片（第二章只到执法堂门口；其余凭职阶或剧情放行）与后山（禁地深处随剧情开放）。门禁在 location-danger 按职责配置 */
  sect_archive: { key: 'sect_archive', name: '藏经阁里间', tag: '界', desc: '一道木栅隔开外间与里间，栅上挂着铜锁。里间的书架更高，卷轴都用黄绫包着，借阅簿上记的全是内门弟子的名字。', exits: { s: 'sect_library' }, npcs: [] },
  sect_discipline: { key: 'sect_discipline', name: '执法堂', tag: '界', desc: '黑漆大门半掩，门楣悬着「执法」二字。门口立着一块门规碑，第三条被人摸得发亮。堂里不许外人进，有事只能在门口说。', exits: { s: 'sect_teaching', n: 'sect_hall', e: 'sect_quarters' }, npcs: [] },
  sect_hall: { key: 'sect_hall', name: '主峰大殿', tag: '界', desc: '主峰顶上的大殿，殿门终年只开一扇。殿后一条石阶通往闭关的洞府，台阶上落满了松针，像是很久没人走过。', exits: { s: 'sect_discipline' }, npcs: [] },
  sect_quarters: { key: 'sect_quarters', name: '内门居所', tag: '界', desc: '一排青瓦小院，院门口各挂着名牌。院里静得很，偶尔有人推门出来，看你一眼，又把门带上了。', exits: { w: 'sect_discipline' }, npcs: [] },
  sect_backhill: { key: 'sect_backhill', name: '后山禁地边缘', tag: '界', desc: '灵矿往西，山路越走越窄，尽头拦着一道木栏，栏上缠着褪了色的符纸。守山的弟子说，夜里常看见里头亮着一盏灯。', exits: { e: 'sect_mine', n: 'sect_cliff', w: 'sect_forbidden' }, npcs: [] },
  sect_cliff: { key: 'sect_cliff', name: '思过崖', tag: '界', desc: '光秃秃的崖顶，只有一块蒲团大小的平石。犯了门规的弟子在这里面壁，山风大得人站不稳。', exits: { s: 'sect_backhill' }, npcs: [] },
  /* ★ C2-21 / D-305：外门片补齐。洗剑池即修炼室（中庭 8 处已齐），不另建 */
  sect_chores: { key: 'sect_chores', name: '杂役院', tag: '界', desc: '几排通铺挨着柴房，檐下晾着洗得发白的外门短褂。白天人都出去干活了，夜里这里最热闹。', exits: { n: 'sect_garden' }, npcs: ['hesi', 'guxiaoman'] },
  sect_canteen: { key: 'sect_canteen', name: '外门膳堂', tag: '界', desc: '长条木桌一排排摆开，灶上的大锅从早冒气到晚。谁几时来吃饭、谁好几天没来，掌勺的人心里都有数。', exits: { n: 'sect_forge' }, npcs: [] },
  sect_arena: { key: 'sect_arena', name: '外门小比场', tag: '界', desc: '一块夯实的方场，四角立着记名的木牌。外门小比时这里围满了人，平日只有几个弟子在场边对着木桩比划。', exits: { e: 'sect_garden' }, npcs: [] },
  sect_forbidden: { key: 'sect_forbidden', name: '禁地深处', tag: '界', desc: '石阶上落着封条。再往里，地上刻着一圈套一圈看不懂的纹路，正中压着一块黑石，四下里静得发沉。', exits: { e: 'sect_backhill' }, npcs: [] }
};
const npc = (key: string, name: string, loc: string, desc: string, line: string): NpcDef =>
  ({ key, name, loc, desc, tier: 1, gold: 0, anchored: true, occupation0: '宗门管事', lines: [line] });
export const SECT_NPCS: Record<string, NpcDef> = {
  fangshouyi: { ...npc('fangshouyi', '方守一', 'sect_teaching', '爱讲故事的传功堂讲师，手里常拿着竹签。', '“修行如开渠。灵根管修炼快慢，冲关还要看感悟与心神；修为未满硬冲，伤得更重。”'), ...npcRealmBaselineFields('lecturer') },
  yanlao: { ...npc('yanlao', '严老', 'sect_library', '守阁的老人，说话慢，耳背有时像是装的。', '“看书别折角。先攒感悟，心魔未清莫急着冲关。”'), ...npcRealmBaselineFields('librarian') },
  sunboyong: { ...npc('sunboyong', '孙伯庸', 'sect_office', '算盘不离手的事务堂执事，怕麻烦，守规矩。', '“规矩是规矩。差事做完，回来交付；贡献、勤务与俸禄都在这里算。”'), ...npcRealmBaselineFields('officer') },
  liushen: { ...npc('liushen', '柳婶', 'sect_garden', '管药园的妇人，见不得药苗受委屈。', '“照料差事在事务堂领，别踩着苗。药田的收成另按三日周期记。”'), ...npcRealmBaselineFields('gardener') },
  shida: { ...npc('shida', '石大', 'sect_mine', '嗓门粗，却肯护着干活的人。', '“干活干活。先领灵矿整理的差事，再来拣料。”'), ...npcRealmBaselineFields('miner') },
  lutie: { ...npc('lutie', '鲁铁', 'sect_forge', '闷声做事的器房师傅。', '“手艺不会骗人。强化要外门资格，也要把灵石和材料带齐。”'), ...npcRealmBaselineFields('forger') },
  qianbanliang: { ...npc('qianbanliang', '钱半两', 'sect_pills', '丹房管事，精细得一颗也不肯算错。', '“一颗也不能少。下品丹药用贡献换，中品还没开放。”'), ...npcRealmBaselineFields('pillVendor') }
};
export const SECT_ITEMS: Record<string, ItemDef> = {
  ...SECT_EQUIPMENT,
  ...ACCESSORIES,
  '宗门腰牌': { key: '宗门腰牌', type: 'mat', price: 0, desc: '入宗身份的腰牌，事务执事核验后登记住处；没有腰牌可在安顿登记时补领。归属以本宗名册为准，不能买卖。' },
  '基础灵草': { key: '基础灵草', type: 'mat', price: 0, desc: '药田定期收成或药园日常所得的基础材料。' },
  '炼器材料': { key: '炼器材料', type: 'mat', price: 0, desc: '灵矿整理与器房备料日常交付后所得；强化每级需要1、2、3份。' },
};
/** Reviewed accessories and lower-grade weapon/armor are live; middle grades remain reserved. */
export const SECT_EQUIPMENT_PREVIEW: Record<string, Omit<ItemDef, 'slot'> & { slot: 'weapon' | 'armor' | 'accessory' }> = {
  ...ACCESSORIES,
  '青玉佩·中品': { key: '青玉佩·中品', grade: 'mid', type: 'mat', slot: 'accessory', def: 3, price: 0, desc: '章末/后续预留，不开放零售。' },
  ...SECT_EQUIPMENT,
  '青纹法剑·中品': { key: '青纹法剑·中品', grade: 'mid', type: 'weapon', slot: 'weapon', atk: 10, price: 0, desc: '中品法剑，章末/后续奖励预留，当前没有零售货源。' },

  '青布道袍·中品': { key: '青布道袍·中品', grade: 'mid', type: 'mat', slot: 'armor', def: 4, price: 0, desc: '中品道袍，章末/后续奖励预留，当前没有零售货源。' }
};
