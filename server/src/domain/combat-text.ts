import {EXPANDED_FOE_RESULTS,EXPANDED_FOE_SHAPE} from './data/expanded-foe-text.ts';
/** T-222：只描述已结算的战斗，不参与数值；每次取句仍只 pick 一次。 */
import { pick } from './store.ts';
import { CH2_FOE_RESULTS, CH2_FOE_SHAPE as CH2_SHAPE } from './data/ch2-foe-text.ts';
import { CH3_FOUNDATION_FOE_RESULTS, CH3_FOUNDATION_FOE_SHAPE } from './data/ch3-foundation-foe-text.ts';
import { CH3_GOLDEN_FOE_RESULTS, CH3_GOLDEN_FOE_SHAPE } from './data/ch3-golden-foe-text.ts';
import { PGX_FOE_RESULTS } from './data/post-golden/foe-text.ts';
const CH2_FOE_SHAPE: Readonly<Record<string, 'snake' | 'bird' | 'human' | 'plain'>> = { ...CH2_SHAPE, ...CH3_FOUNDATION_FOE_SHAPE, ...CH3_GOLDEN_FOE_SHAPE, ...EXPANDED_FOE_SHAPE };

type Lines = { win: string[]; lose: string[] };
export const FOE_RESULTS: Readonly<Record<string, Lines>> = {
  ...PGX_FOE_RESULTS,
  ...EXPANDED_FOE_RESULTS,
  wolf_eyed: { win: ['独眼山狼最后一次扑击被你截住，伏倒在地，喉间的低吼停了。', '独眼山狼踉跄着想再扑来，四足却已撑不住身子。'], lose: ['独眼山狼仍挡在前方，独眼紧盯着你。这一场你没能胜过它。'] },
  wild_dog: { win: ['林中野犬的扑势断了，倒在草间，再没爬起来。', '林中野犬后退两步，终于撑不住，伏倒在地。'], lose: ['林中野犬仍在低吼，绕着你逼近。你没能压住它。'] },
  boar_spirit: { win: ['成精的野猪冲势一滞，庞大的身躯轰然倒地，獠牙犁出一道土痕。', '成精的野猪前蹄一软，重重侧倒，扬起一蓬尘土。'], lose: ['成精的野猪仍踏着地面，獠牙朝着你。这一场你没能胜过它。'] },
  snake_stone: { win: ['石阶青蛇的身躯蜷了几下，终于松开，再不动弹。', '石阶青蛇抬起的头落回石阶，盘紧的蛇身渐渐松了。'], lose: ['石阶青蛇仍昂着头，蛇信吞吐。你没能制住它。'] },
  hawk_cliff: { win: ['崖畔灰鹰坠落在地，翅膀最后扇动了一下，便收不起来了。', '崖畔灰鹰的俯冲被你截断，灰羽散落，双翼垂在地上。'], lose: ['崖畔灰鹰仍振翅盘旋，随时会再俯冲下来。你没能胜过它。'] },
  ape_guard: { win: ['守山石猿的双臂垂下，沉重的身躯倒在山道上。', '守山石猿的吼声断了，撑地的手臂一松，再没站起来。'], lose: ['守山石猿仍守着山道，双臂撑地。这一场你没能胜过它。'] },
  mountain_imp: { win: ['云雾山魈身形一晃，伏倒在地，喉间的尖啸断了。', '云雾山魈想借雾退开，脚步却乱了，终于倒在你面前。'], lose: ['云雾山魈仍在雾里移步，尖啸忽远忽近。你没能胜过它。'] },
  trial_golem: { win: ['试炼石傀的攻势被你截住，沉重的石身失去支撑。这一关，你胜了。', '你破开试炼石傀的架势，石臂垂落，再也接不住下一招。'], lose: ['试炼石傀仍立在台上，石臂横在身前。这一关，你尚未通过。'] },
  heifeng_bandit: { win: ['黑风寨喽啰再也接不住你的攻势，倒地不起。', '黑风寨喽啰踉跄着退开，终究没能再站稳。'], lose: ['黑风寨喽啰仍拦着去路。这一场你没能胜过他。'] },
  /* ★ C2-25c：第二章敌人（data/ch2-foe-text.ts） */
  ...CH2_FOE_RESULTS,
  /* ★ CH3-G2-FOUNDATION-REGIONS-01：筑基档敌人（data/ch3-foundation-foe-text.ts） */
  ...CH3_FOUNDATION_FOE_RESULTS,
  /* ★ CH3-GOLDEN-CORE-01：金丹档与借雷坡敌人（data/ch3-golden-foe-text.ts） */
  ...CH3_GOLDEN_FOE_RESULTS,
  lynx_blueeye: { win: ['青眼猞猁的跃击被你截下，伏倒在草里，再没动弹。', '青眼猞猁最后一次腾跃没能落稳，侧倒在地。'], lose: ['青眼猞猁仍伏低身子，青眼盯着你。这一场你没能胜过它。'] }
};

/** Validate aliases before publication so failed preflight does not change combat text. */
export function registerFoeResultAliases(aliases: readonly {id:string; source:string}[], publish = true): void {
  const rows = FOE_RESULTS as Record<string, Lines>;
  const pending = new Map<string, Lines>();
  for (const {id, source} of aliases) {
    const lines = rows[source];
    if (!lines) throw new Error('unknown foe result source: ' + source);
    const old = rows[id] ?? pending.get(id);
    if (old && old !== lines) throw new Error('foe result collision: ' + id);
    pending.set(id, lines);
  }
  if (publish) for (const [id, lines] of pending) rows[id] = lines;
}

export function fightResultText(key: string | undefined, name: string | undefined, win: boolean): string {
  const pool = key ? FOE_RESULTS[key] : undefined;
  return pick(pool ? (win ? pool.win : pool.lose) : win
    ? [(name ?? '对手') + '的攻势终于停了。这一场，你胜了。']
    : ['你没能胜过' + (name ?? '对手') + '。这一场的结果已经分明。']);
}

/** 特殊形态不套用爪牙/皮毛；未知敌人也只描写攻守。 */
export function shapedSwingText(key: string, side: 'a' | 'b', hit: boolean): string | null {
  let pool: string[] | undefined;
  if (key === 'trial_golem') pool = side === 'a'
    ? hit ? ['你踏进石傀的空隙，一击落在它肩侧，石屑飞散。', '你错开石臂，一击正中石傀躯干。'] : ['你这一击落空，擦过石傀抬起的石臂。']
    : hit ? ['挥下石掌，重重击中你。', '横扫石臂，撞得你脚步一乱。'] : ['石掌砸在空处，台面尘屑扬起。'];
  else if (key === 'snake_stone') pool = side === 'a'
    ? hit ? ['你看准蛇身游动的间隙，一击落在鳞甲上。'] : ['青蛇贴着石阶游开，你这一击落了空。']
    : hit ? ['昂首窜起，咬中了你。'] : ['蛇头猛地探来，却被你侧身避过。'];
  else if (key === 'hawk_cliff') pool = side === 'a'
    ? hit ? ['你迎着灰鹰俯冲的去势出手，一击打散几根灰羽。'] : ['灰鹰振翅拔高，你这一击落在空处。']
    : hit ? ['俯冲而下，鹰爪划中了你。'] : ['掠过你方才站着的地方，双翼带起一阵风。'];
  else if (key === 'heifeng_bandit') pool = side === 'a'
    ? hit ? ['你欺进半步，一击破开他的守势。'] : ['他侧身让开，你这一击落了空。']
    : hit ? ['抢步逼近，一击打中了你。'] : ['攻向你身前，却被你错步让开。'];
  /* ★ C2-25c：第二章敌人按形态取句（蛇 / 鸟 / 人形 / 无爪牙），不串爪牙皮毛 */
  else if (CH2_FOE_SHAPE[key] === 'snake') pool = side === 'a'
    ? hit ? ['你看准蛇身游动的间隙，一击落在鳞上。'] : ['蛇身一扭让开，你这一击落了空。']
    : hit ? ['昂首窜起，咬中了你。'] : ['蛇头猛地探来，却被你侧身避过。'];
  else if (CH2_FOE_SHAPE[key] === 'bird') pool = side === 'a'
    ? hit ? ['你迎着俯冲的去势出手，一击打散几根羽毛。'] : ['它振翅拔高，你这一击落在空处。']
    : hit ? ['俯冲而下，利爪划中了你。'] : ['掠过你方才站着的地方，双翼带起一阵风。'];
  else if (CH2_FOE_SHAPE[key] === 'human') pool = side === 'a'
    ? hit ? ['你欺进半步，一击破开他的守势。'] : ['他侧身让开，你这一击落了空。']
    : hit ? ['抢步逼近，一击打中了你。'] : ['攻向你身前，却被你错步让开。'];
  else if (CH2_FOE_SHAPE[key] === 'plain' || !FOE_RESULTS[key] || ['ape_guard', 'mountain_imp'].includes(key)) pool = side === 'a'
    ? hit ? ['你抓住对手换势的空隙，一击打中了。'] : ['对手换了方位，你这一击没能落到实处。']
    : hit ? ['骤然逼近，一击打中了你。'] : ['攻来时被你错步让过，扑了个空。'];
  return pool ? pick(pool) : null;
}
