import type { PgxHeadAuthor } from '../referral.ts';
export const DANXIA_AUTHOR:PgxHeadAuthor={id:'pgx_danxia',name:'丹霞仙宗',originSectId:'danxia',anchor:'gd_lamp_row',direction:'w',
  people:['周怀朴','苏见真','唐炼石','柳知春'],
  places:['丹霞总宗山门','济世事务处','养灵传承阁','辨药研修场','炼石器作坊','济世丹房','雾药坡','百草瘴谷口','旧炉病灶遗址','离火药台'],
  theme:'药香沿山谷起落，旧炉旁记着历代行医者接续的诊簿。',referralName:'核查灯市药材受污的源头',assessmentName:'药材辨验考核',firstCommissionName:'核验分宗药材调配清册',
  materialIds:['pgx_danxia_mat_mist_dew','pgx_danxia_mat_herb_root','pgx_danxia_mat_pure_marrow','pgx_danxia_mat_furnace_clay'],
  commonEnemyId:'pgx_danxia_enemy_vine',bossId:'pgx_danxia_enemy_heart',texts:{
    recall:'师长翻出一册旧诊簿，说如今的修为足以追查药路更深处的问题。',
    lineage:'旧诊簿以丹霞仙宗总宗开篇，随后才是本地分宗的沿革。药道相承，原有师承与宗籍仍各有其位。',
    referral:'药材污染的现场记录已核验，一封附有实查清单的引荐送往总宗。',arrival:'周怀朴把你的来历与调查清单分开登记，请你先完成辨验。',
    admitted:'辨验考核通过，准予参与总宗研修。这里的名册只记进修，不夺原有师承。',returned:'你带回药材清册及现场核对记录，分宗与总宗之间断开的药路有了新的凭据。'}};
