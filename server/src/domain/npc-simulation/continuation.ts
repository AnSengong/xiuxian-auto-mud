import type {PerceptionSnapshot,RuleCandidate} from './contracts.ts';
import type {CompiledConfiguration} from './validation.ts';

/** Revalidate a committed schedule lease at the next hour. Event/receipt facts never get refreshed.
 * Original actor, expiry, ownership, revision and permission guards still run in the host/authority. */
export function continueScheduledCandidate(config:CompiledConfiguration,c:RuleCandidate,s:PerceptionSnapshot):RuleCandidate {
  const slot=config.profession.schedule.find(x=>x.hours.includes(s.hour));
  const command=c.command;
  const compatible=!!slot&&(command.action==='stay'
    ||command.action==='rest'&&slot.activity==='rest'&&config.binding.places[slot.place]===s.actorAt
    ||command.action==='maintain_station'&&['service','closing'].includes(slot.activity)&&config.binding.places[slot.place]===s.actorAt
    ||command.action==='observe_here'&&slot.activity==='patrol'
    ||command.action==='move_to'&&config.binding.places[slot.place]===command.targetLocationId);
  return {...c,basedOnTick:s.worldTick,expiresAtTick:s.worldTick+1,sources:c.sources.map(source=>
    compatible&&source.kind==='schedule'&&source.profileId===config.binding.id&&source.configRevision===config.revision
      // A shift does not carry yesterday's work or rewards into a new day.
      &&source.worldDay===s.worldDay?{...source,hour:s.hour}:source)};
}
