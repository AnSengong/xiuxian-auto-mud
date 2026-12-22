/** Approved nascent/deity enemies: descriptions only; no settlement or new RNG. */
export const EXPANDED_FOE_RESULTS = {
 ns_tide_crab:{win:['潮纹石蟹伏在湿砂里，举起的双螯缓缓垂下。'],lose:['潮纹石蟹仍据着水道，你只能退回芦丛外。']},
 ns_reed_eel:{win:['芦影鳗滑入浅水，挣动几下便静了下来。'],lose:['芦影鳗又钻进芦影，你没能截住它。']},
 ns_tide_warden:{win:['滩心蟹将的重甲沉入泥滩，再也挡不住去路。'],lose:['滩心蟹将仍横在潮口，你尚未破开它的守势。']},
 ns_lamp_moth:{win:['噬灯蛾盘旋的身影落下，翅上微光渐渐熄了。'],lose:['噬灯蛾仍绕着灯影扑动，你不得不先退开。']},
 ns_moss_spirit:{win:['夜苔灵散回石隙，摇动的苔丝终于伏下。'],lose:['夜苔灵重新聚在坡上，挡住了你前行的路。']},
 ns_hollow_lizard:{win:['空鸣蜥伏倒在崖石间，喉间的回响停了。'],lose:['空鸣蜥仍贴着崖石游走，你没能压住它的攻势。']},
 ns_crag_warden:{win:['鸣崖石灵的石身失去支撑，崖间回音随之散去。'],lose:['鸣崖石灵依旧守着深崖，你只得退回稳固处。']},
 dy_glint_crab:{win:['回光甲兽缩起的甲片松开，伏在滩石上不再动弹。'],lose:['回光甲兽仍踏着浅滩，你没能突破它的甲壳。']},
 dy_sand_gull:{win:['碎砂鸥坠在砂地，扬起的双翼终于收拢。'],lose:['碎砂鸥重新振翅升起，你只能避开它盘旋的水面。']},
 dy_marsh_warden:{win:['滩心晶甲的步伐停下，沉重的甲身陷入湿砂。'],lose:['滩心晶甲仍封着滩心，你尚未将它逼退。']},
 dy_wind_mantis:{win:['剪风螳的前肢垂下，身形倒在风台边。'],lose:['剪风螳仍借风逼近，你不得不退出它的攻势。']},
 dy_leaf_spirit:{win:['伏叶灵散成一地落叶，贴地疾行的影子消失了。'],lose:['伏叶灵又聚起叶影，你没能将它驱散。']},
 dy_thunder_lizard:{win:['雷纹蜥伏在山石上，背上的细光逐渐暗去。'],lose:['雷纹蜥仍守着山径，你没能越过它。']},
 dy_peak_warden:{win:['寂雷石灵缓缓倾倒，峰顶震动随之平息。'],lose:['寂雷石灵仍立在峰顶，这一场你尚未取胜。']}
};
export const EXPANDED_FOE_SHAPE:Readonly<Record<string,'bird'|'plain'>>=Object.fromEntries(
 Object.keys(EXPANDED_FOE_RESULTS).map(key=>[key,key==='dy_sand_gull'?'bird':'plain']));
