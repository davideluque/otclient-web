import type { SettingsFact } from './settingsPane';

/** "0123456789ab · 2026-12-25T12:34:56.789Z" → the short commit, and the time where the player is. */
export function buildLine(stamp: string): string {
  const [commit, iso = ''] = stamp.split(' · '), at = new Date(iso);
  const when = Number.isNaN(at.getTime()) ? iso
    : at.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return 'Version of ' + when + ' · ' + commit.slice(0, 8);
}

/** The last line of Settings → Advanced, in builds that carry a stamp (scripts/tv-bundle.mjs). */
export function buildFact(): SettingsFact[] {
  const stamp = document.querySelector<HTMLMetaElement>('meta[name="tv-build"]')?.content;
  return stamp ? [{ section: 'Advanced', last: true, text: () => buildLine(stamp) }] : [];
}
