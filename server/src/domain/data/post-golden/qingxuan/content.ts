import type { PgxHeadAuthor } from '../referral.ts';
export const QINGXUAN_AUTHOR:PgxHeadAuthor={id:'pgx_qingxuan',name:'青玄道宗',originSectId:'qingyun',anchor:'gd_ash_vale',direction:'n',
  people:['谢闻舟','陆照微','梁守砚','沈素问'],
  places:['青玄山门','承脉事务处','镇脉传承阁','观阵研修场','稳脉器作坊','清脉丹房','循脉坡','地脉裂隙','旧封印遗址','离脉天台'],
  theme:'山间阵纹沿地脉明灭，旧碑上还能认出分宗先辈的名字。',referralName:'查清灰谷灵脉异动',assessmentName:'镇脉实录考核',firstCommissionName:'核验分宗封印器材',
  materialIds:['pgx_qingxuan_mat_pulse_sand','pgx_qingxuan_mat_ward_stone','pgx_qingxuan_mat_vein_core','pgx_qingxuan_mat_seal_shard'],
  commonEnemyId:'pgx_qingxuan_enemy_mole',bossId:'pgx_qingxuan_enemy_anchor',texts:{
    recall:'你的金丹气息已稳。长辈提起一封旧函，说门中的地脉之学尚有更远的源流。',
    lineage:'宗谱末页写着青云这一脉的来处：青玄道宗。当年留下的人在此立下分宗，师承与宗籍并不因此改写。',
    referral:'灰谷的实勘记录核验无误，通往青玄的引荐函已署名。',arrival:'谢闻舟登记了你的来历，先请你以客籍参加实录考核。',
    admitted:'实录考核已过，准予在青玄研修。你的原宗籍与师父仍照旧。',returned:'你把核验封印器材的经过带回原处，旧宗的名字与远处的总宗终于接成了一条线。'}};
