export interface StoryProfile {
 packId:string; packVersion:number; events:readonly string[];
 actors:Readonly<Record<string,{kind:'role'|'peer'|'cast'|'npc'|'host';key:string}>>;
 locations:Readonly<Record<string,string|{host:string}>>;
 hosts?:Readonly<Record<string,{npcId:string;locationId:string;scope:'sect'|'region';sectId?:string}>>;
 closeout?: { reviewer:string; subject:string; issuer:string; reviewPlace:string; noticePlace:string; suspendedDuty:string; reinforcementDuty:string };
}
/** Explicit reviewed rollout. Later secrets are not automatically enabled by pack existence. */
export const CHAPTER2_PUBLIC_STORY:StoryProfile={
 packId:'chapter2_entry',packVersion:1,
 events:['leaking_roof','handover_bundle','saved_meal','garden_samples','mine_samples','slow_training','old_map',
  'waybill_question','town_ledger','mixed_cargo','family_letter','blue_shoe_sighting',
  'night_patrol','ning_truth','discipline_check','repair_bundle','late_light','failed_material',
  'han_cleanup','han_confession','respectful_question','emergency_handover','two_sides','li_purpose','power_records',
  'shared_support','later_maintenance','nine_layer_letter','reader_return','rival_return','maintenance_notice','han_aftercare','south_silhouette'],
 closeout:{reviewer:'discipline',subject:'han',issuer:'ning',reviewPlace:'discipline',noticePlace:'entryhall',suspendedDuty:'领材与封材交接',reinforcementDuty:'公开轮值加固'},
 actors:{helper:{kind:'peer',key:'duty_inquiry'},cook:{kind:'cast',key:'guisao'},
  gardener:{kind:'role',key:'gardener'},miner:{kind:'role',key:'miner'},rival:{kind:'cast',key:'luyuanzhou'},
  reader:{kind:'peer',key:'sort_public_scrolls'},librarian:{kind:'role',key:'librarian'},
  guide:{kind:'cast',key:'yezhiqiu'},ning:{kind:'host',key:'ning'},market:{kind:'host',key:'market'},guard:{kind:'cast',key:'linmu'},discipline:{kind:'cast',key:'qinsu'},
  forger:{kind:'role',key:'forger'},han:{kind:'cast',key:'hanzhao'},li:{kind:'host',key:'li'}},
 locations:{chores:'chores',canteen:'canteen',garden:'garden',mine:'mine',training:'training',arena:'arena',library:'library',office:'office',entryhall:{host:'ning'},market:{host:'market'},backhill:'backhill',forge:'forge',quarters:'quarters',discipline:'discipline',li_visit:{host:'li'},li_temple:{host:'li_temple'},li_inn:{host:'li_inn'},li_town:{host:'li_town'}},
 hosts:{ning:{npcId:'kaohe_zhanglao',locationId:'qingyun_dian',scope:'sect',sectId:'qingyun'},
  market:{npcId:'huzhanggui',locationId:'yj_jie',scope:'region'},
  li:{npcId:'limubai',locationId:'shanxia',scope:'region'},
  li_temple:{npcId:'limubai',locationId:'pomeao',scope:'region'},li_inn:{npcId:'limubai',locationId:'jiushi',scope:'region'},li_town:{npcId:'limubai',locationId:'zhenzhong',scope:'region'}}
};
