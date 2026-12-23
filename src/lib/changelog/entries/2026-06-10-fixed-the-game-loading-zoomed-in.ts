import type { ChangelogEntry } from '..';

export default {
  date: '2026-06-10',
  order: 10,
  text: 'Fixed the game loading zoomed-in/off-center (you only saw the tiles north of you) — the screen now re-measures itself after iOS settles.',
} satisfies ChangelogEntry;
