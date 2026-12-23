import type { ChangelogEntry } from '..';

export default {
  date: '2026-11-29',
  order: 12,
  text: 'Playtest mode: open the game with playtest=1 (or npm run tv:launch -- --playtest) for a checklist of fixes to try. Report each with /pt <check> ok or /pt <check> bad and what you saw.',
} satisfies ChangelogEntry;
