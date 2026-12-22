import type { PgxHeadAuthor } from '../referral.ts';
export const TAIXUAN_AUTHOR:PgxHeadAuthor={id:'pgx_taixuan',name:'太玄剑宗',originSectId:'cangling_sword',anchor:'gd_lamp_row',direction:'e',
  people:['程肃川','韩听岳','孟砺秋','许澄心'],
  places:['太玄山门','行剑事务处','藏锋传承阁','问剑研修场','重锋器作坊','养锋丹房','锈剑原','沉剑隘','旧誓剑冢','断岳剑台'],
  theme:'风穿过沉剑石林，行脚弟子的旧路签仍系在亭下。',referralName:'追查行脚者失散的路签',assessmentName:'行剑路线考核',firstCommissionName:'核验分宗行装与护运路线',
  materialIds:['pgx_taixuan_mat_sword_iron','pgx_taixuan_mat_edge_shard','pgx_taixuan_mat_hidden_edge','pgx_taixuan_mat_oath_shard'],
  commonEnemyId:'pgx_taixuan_enemy_beetle',bossId:'pgx_taixuan_enemy_keeper',texts:{
    recall:'长辈看过你的修为，取出一枚旧剑签。签上指向的去处，比你走过的山路更远。',
    lineage:'剑谱旧序记着太玄剑宗与苍岭这一支的源流。留在苍岭的弟子守住了分宗，也留下了未走完的行脚路。',
    referral:'遗失路签的实查记录已核验，太玄接引处愿意接收这封引荐。',arrival:'程肃川先记下你的来处，说明试学并不要求改换门墙。',
    admitted:'行剑考核通过，太玄传承阁为你开设研修名册。原师承与正式宗籍没有改变。',returned:'你带回行装清册与路线风险记录，分宗终于知道那条远路上如今还有谁在守望。'}};
