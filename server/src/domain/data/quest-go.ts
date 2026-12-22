/**
 * 线索的「去哪」—— 每一级引导要玩家**去的那个地点**（T-163 / D-186）。
 *
 * 引导 hint 是给人读的自由文本（「先到青云山脚……」）；界面要给一个「前往」按钮，
 * 就得有一个**结构化**的目标。做成一张独立的表而不是往每个 `QuestStage` 字面量里塞字段，
 * 是因为：线表（主线 / 新手线 / 五条支线）已经很长，且 hint 文案不断在改 —— 这里只登记"去哪"，
 * 一处一行，改文案不动这张表，改目的地不动线表。
 *
 * ## 登记的原则
 *
 * · **只登记 hint 明确指向一个固定地点的级**。「找周大眼」（他全图走）、「打坐到修为满」（哪儿都行）
 *   这类不登记 —— 宁可不给按钮，也不给一个会指错地方的按钮。
 * · 「找某个坐商」登记他的**归属地**（药铺 / 铁匠铺 / 酒肆）；他若出门，按钮到了地方发现人不在，
 *   与 hint 里那句"他若出门，可按去向找他"是同一回事。
 * · 主线第 5 级的目标随世界变（青衣客会离场），不在这张表里 —— 见 `questline.stage5Go`。
 *
 * ## 守卫
 *
 * `tests/t163-travel.test.ts` E 组：表里的每个地点都必须是真实地点；每个 (线, 级) 必须真的存在于线表里
 * （线表改了级数而这里忘了改 ⇒ 红）。前端**不**据此做任何判断：它只把 `go` 当成"这一级该去的地点"，
 * 能不能走、走几段都是服务端的事（`map[].near` / `map[].route`）。
 */
export const STAGE_GO: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  /* 主线《求仙》（第 5 级动态，不在此表；第 2 级 = 玄清子的归属地酒肆，T-241） */
  qiuxian: { 1: 'jiushi', 2: 'jiushi', 3: 'shanlin', 4: 'guandao', 7: 'shanxia', 8: 'qingyun_yantai', 9: 'qingyun_shilian', 10: 'qingyun_dian', 11: 'qingyun_dian' },
  /* 《初入江湖》新手线：酒肆 → 铁匠铺 → 铁匠铺 → 官道 */
  churujianghu: { 1: 'jiushi', 2: 'tiepu', 3: 'tiepu', 4: 'guandao' },
  /* 回春堂的药单：药铺 → 青云山脚 → 药铺 → 青云山门 → 药铺 */
  sq_huichun: { 1: 'yaopu', 2: 'shanxia', 3: 'yaopu', 4: 'qingyun_men', 5: 'yaopu' },
  /* 赵铁山的旧账：铁匠铺 → 山林 → 山林 → 铁匠铺 */
  sq_tiepu: { 1: 'tiepu', 2: 'shanlin', 3: 'shanlin', 4: 'tiepu' },
  /* 周大眼的账本：（找周大眼：不登记）→ 青云山脚 → 青云山门 →（回话：不登记） */
  sq_zhangben: { 2: 'shanxia', 3: 'qingyun_men' },
  /* 渡口的河灯：青蒲渡 → 河湾村 → 河湾村 → 青蒲渡 */
  sq_hewan: { 1: 'qinghedu', 2: 'hewan', 3: 'hewan', 4: 'qinghedu' },
  /* 老道士的酒：酒肆 → 山林 → 酒肆 */
  sq_daoshi: { 1: 'jiushi', 2: 'shanlin', 3: 'jiushi' }
};
