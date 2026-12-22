/**
 * ★ C2-48b 事迹转述的声线与文案池（D-263 场景 ②「事迹转述」；规则版，AI 措辞版见 TASKS C2-48b 余项）。
 *
 * 转述的**内容**永远来自事迹账的公示白名单（`deeds.publicDeeds`：匿名就是匿名，留名才有名字），这里只管「谁、用什么口气说」：
 *   一句话 = 开头语（10 种）+ 公示事迹原句 + 收尾（3 种）⇒ 每个说话人 30 种说法；没有可说的事时 = 开头语 + 「没什么新鲜事」（10 × 3 = 30 种）。
 * 说话人闭集（一行 = 一次评审，同 D-263 名单口径）：加一位 = 这里加一行 + 在他的对话入口调一行 `deedRetellFor`。
 * 文案里不含数字、人名、物品名。
 */
export interface RetellVoice {
  readonly leads: readonly string[];
  readonly tails: readonly string[];
  readonly empty: readonly string[];
}
export const RETELL_VOICES: Readonly<Record<string, RetellVoice>> = Object.freeze({
  /** 桂嫂：外门膳堂的厨娘，来用饭的人什么话都往灶边说 */
  guisao: Object.freeze({
    leads: Object.freeze(['锅边听来的，', '吃饭的人都在念叨，', '我在膳堂听人说，', '灶上闲着，耳朵可没闲着，', '来用饭的同门嘴里传的，',
      '别人嚼舌根，我也听了一耳朵，', '我是个厨娘，只管听，', '饭点上说闲话的人多，', '听来用饭的人说，', '添汤的时候听见的，']),
    tails: Object.freeze(['你自个儿掂量。', '我也就是听了一耳朵。', '吃饭去吧，饭凉了。']),
    empty: Object.freeze(['近来没听说什么新鲜事，日子照旧过。', '膳堂里近来没人说什么新鲜事。', '这几日安安静静，没什么好说的。'])
  }),
  /** 何四：杂役院跑腿的同门，路上听来的比谁都多（对话入口在 talk.ts，43b 释放后接一行） */
  hesi: Object.freeze({
    leads: Object.freeze(['杂役院里传的，', '我跑腿时听人说，', '我在院里听杂役们念叨，', '我这种跑腿的，耳朵倒灵，', '我路过事务堂时听见，',
      '听同院的人说，', '搬东西的时候听见的，', '师兄们闲聊我也听了几句，', '我守着杂役院，听来的是，', '我替人传话时听来的，']),
    tails: Object.freeze(['我也只是转述。', '不作数的，你别当真。', '我就这点消息。']),
    empty: Object.freeze(['近来没听说什么新鲜事，院里照旧忙。', '杂役院近来没什么新鲜事。', '这几日没什么好传的，我也闲着。'])
  })
});
/** 玩家问到这些词，就当是在打听近来的事（只用于桂嫂等走固定卡司话题通道的说话人；按钮文案也用它的第一个词） */
export const RETELL_WORDS: readonly string[] = Object.freeze(['新鲜事', '听说', '近来', '传闻', '事迹', '最近']);
export const RETELL_TOPIC_LABEL = '近来的新鲜事';
