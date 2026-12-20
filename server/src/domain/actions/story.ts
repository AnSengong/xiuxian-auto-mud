import { registerAction, afterAction } from '../action-kernel.ts';
import { chooseChapter2Story } from '../chapter2-story.ts';
import { sectConfig } from '../data/sects.ts';
import { selectedSectId } from '../sect-account.ts';
import { rememberStoryChoice, requestStoryCloseout } from '../story-closeout.ts';
import type { GameEvent } from '../types.ts';
import { rememberReceiptSource } from '../chapter-coupling-record.ts';
registerAction('story_choose',(s,out,a)=>{
 const text=chooseChapter2Story(s,a.id??'',a.name??'',a.text??'');
 if(text===null){out.push({t:'sys',text:'这件事眼下不能这样处理。请核对眼前的人和事，再作选择。',audience:'self',actor:s.player.id,loc:s.player.loc});return;}
 // Rule prose uses sys rather than NPC say: no ambient/dialogue/polish authority or AI call.
 const event:GameEvent={t:'sys',text,audience:'self',actor:s.player.id,loc:s.player.loc};
 const cfg=sectConfig(selectedSectId(s.player));if(cfg)rememberStoryChoice(s.world,event,s.player,cfg,a.id!,a.name==='submit_receipt'?'receipt':a.name!);
 rememberReceiptSource(s.player,event);
 out.push(event);afterAction(s,out);
});
registerAction('story_closeout',(s,out,a)=>{
 if(!requestStoryCloseout(s,a.id??'',out)){out.push({t:'sys',text:'请到相应负责人处核对自己的旁证、查问和平息凭据。',audience:'self',actor:s.player.id,loc:s.player.loc});return;}
 afterAction(s,out);
});
