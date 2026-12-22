/**
 * ★ C2-47b 世界变量的真实效果（数表来自 design-v1 §世界变量与事迹；D-C2-47B-01）。
 *
 * 效果按**当前值**生效（落在阈值哪一侧就是哪一档），不是「越线那一刻发一次」——
 * 越线那一刻的事件与机会仍由 C2-07 / C2-47a 的阈值事实负责，这里只管数字。
 * 全部按宗分账读（灵气读本宗 sect scope，坊市价读区域 scope）；第二宗只加配置。
 * 第一章不受影响：修炼效果只对已入宗的弟子生效；坊市价只作用于坊市收购商（只收第二章灵性材料）。
 */
export const SECT_WORLD_EFFECTS = Object.freeze({
  spirit: Object.freeze({
    /** design-v1：低于 50 ⇒ 修炼速度 −10%，药园减产 */
    lowBelow: 50, lowCultMul: 0.9,
    /** 药园减产三成（AnSen 2026-10-08 暂按此执行；四舍五入，至少 1 株） */
    lowHarvestMul: 0.7,
    /** design-v1：低于 30 ⇒ 洗剑池（修炼室）失去加成 */
    drainedBelow: 30,
    /** design-v1：高于 80 ⇒ 修炼速度 +5% */
    richAbove: 80, richCultMul: 1.05
  }),
  market: Object.freeze({
    /** design-v1：高于 65 ⇒ 坊市高价收灵材；低于 45 ⇒ 灵材贱卖。收购成数（%）：常价 = MARKET_BUY_PERCENT；
     *  五成 / 三成 AnSen 2026-10-08 暂按此执行 */
    highAbove: 65, highPercent: 50,
    lowBelow: 45, lowPercent: 30
  })
});

/** 回执上的原因句（挂在「修为 +N」「收成」「卖得」之后；服务端拼好，前端只显示） */
export const SECT_WORLD_EFFECT_TEXT = Object.freeze({
  cultLow: '本宗灵气稀薄，修炼慢了一成',
  cultRich: '本宗灵气充盈，修炼快了半成',
  harvestLow: '灵气稀薄，药园减产三成',
  trainingDrained: '灵脉告急，修炼室的加成失效了',
  marketHigh: '有大主顾在收灵材，收价提到五成',
  marketLow: '买家不见了，灵材只按三成收'
});

/** 宗门面板上的短句（前面已写「本宗灵气 N」，这里只列后果） */
export const SECT_WORLD_EFFECT_PANEL = Object.freeze({
  cultLow: '修炼慢一成', harvestLow: '药园减产三成', trainingDrained: '修炼室加成失效', cultRich: '修炼快半成'
});
