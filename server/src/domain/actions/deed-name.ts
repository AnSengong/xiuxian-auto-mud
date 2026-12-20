import { registerAction } from '../action-kernel.ts';
import { chooseDeedName } from '../deeds.ts';
import { selectedSectId } from '../sect-account.ts';
import { isSectMember } from '../sect-membership.ts';
import { markMetaChanged } from '../persistence-change.ts';

registerAction('deed_name', (s, events, action) => {
  const receipt = (text: string) => events.push({ t: 'sys' as const, text, actor: s.player.id, loc: s.player.loc, audience: 'self' as const });
  if (!isSectMember(s.player) || typeof action.id !== 'string' || !/^[1-9]\d*$/.test(action.id)) {
    receipt('请查看本人当前可公示的宗门事迹。'); return;
  }
  const result = chooseDeedName(s.world.sectDeeds ?? [], { id: s.player.id, sectId: selectedSectId(s.player), name: s.player.name },
    { eventId: Number(action.id), choice: action.name }, s.world.day);
  if (!result.ok) { receipt('这条事迹不属于你、已经淡出，或选择已失效；请刷新同门事迹。'); return; }
  s.world.sectDeeds = result.ledger; markMetaChanged(s.world, 'sectDeeds');
  receipt(action.name === 'name' ? '已选择在这条事迹中留名；可以随时撤回。' : '已撤回留名，这条事迹恢复匿名公示。');
});
