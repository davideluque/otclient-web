import type { SettingsFact } from './settingsPane';

/** Keep the package day independent of the player's time zone. */
export function buildLine(stamp: string = import.meta.env.BUILD_STAMP): string {
  if (!stamp) return 'Development version';
  const [day, commit] = stamp.split('-');
  const date = new Date(day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6));
  const when = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return 'Version ' + when + (commit ? ' · ' + commit.slice(0, 7) : '');
}

export const buildFact: SettingsFact = { section: 'Advanced', text: buildLine };
