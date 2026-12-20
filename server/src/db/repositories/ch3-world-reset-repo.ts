/** Read-only precondition for destructive admin reset. Never retires identities or records. */
import { getDb } from '../driver.ts';

export function chapter3WorldResetBlockers(): string[] {
  const db = getDb();
  const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
    .map(row => String(row.name)).filter(name => name.startsWith('ch3_'));
  const blockers = names.filter(name => !!db.prepare('SELECT 1 FROM "' + name.replaceAll('"', '""') + '" LIMIT 1').get());
  // G6 world authors can exist before any player entry. Preserve their world/seed binding too.
  if (db.prepare('SELECT key FROM world_meta').all().some(row => String(row.key).startsWith('["ch3_'))) {
    blockers.push('world_meta:ch3');
  }
  return blockers;
}
